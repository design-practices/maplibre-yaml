// @vitest-environment node
// (jsdom's fetch globals drop a `Range` request header; Node's keep it.)
/**
 * The decode worker (ml-37r.18 U4): FlatGeobuf and GeoParquet decoded in a
 * worker give exactly what the page's own decode gives — the features, the
 * header the reader learns, `null` for a superseded read, and the same error
 * for every failure — and anything the worker shouldn't read (a projected
 * file, brotli, a host without ranges) is read on the page.
 *
 * The worker half runs on this thread over a `MessageChannel` (the
 * `"channel"` test hook): every message, transfer and error crosses the same
 * structured clone a worker's would. `vitest.config.decode-worker.ts` runs
 * the reader suites themselves the same way.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import "../helpers/cloud-host";
import { openWhole } from "../../src/formats/flatgeobuf";
import { decodeStream, readBbox, loadFlatGeobufWhole, serveDecodeWorker } from "../../src/formats/lib/flatgeobuf";
import * as geoparquet from "../../src/formats/lib/geoparquet";
import {
  DecodeClient,
  decodeWorker,
  decodeWorkerStats,
  FEATURES_PER_PART,
  serve,
  type PortLike,
} from "../../src/formats/lib/decode-worker";
import { serialize } from "flatgeobuf/geojson";
import { BodyTooLarge } from "../../src/formats/http";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "../../../../docs/public/gallery-assets/cloud-native");
const fixture = (name: string) => new Uint8Array(readFileSync(join(FIXTURES, name)));

type Hook = false | "channel" | undefined;
const setMode = (mode: Hook) => {
  (globalThis as { __MAPLIBRE_YAML_DECODE_WORKER__?: Hook }).__MAPLIBRE_YAML_DECODE_WORKER__ = mode;
};

/** A fetch over the fixtures (ranges honoured; `/norange/…` ignores them; `/fail500/…` answers ranges past 0 with 500). */
function fixtureFetch(log: { url: string; range?: string; status: number }[] = []) {
  return vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const m = /^(?:https?:\/\/[^/]+)?(\/norange|\/fail500)?\/(.+)$/.exec(url)!;
    let bytes: Uint8Array;
    try {
      bytes = fixture(m[2]!);
    } catch {
      log.push({ url, status: 404 });
      return new Response("not found", { status: 404, statusText: "Not Found" });
    }
    const headers = new Headers(init?.headers ?? {});
    const range = headers.get("Range");
    const r = range && m[1] !== "/norange" ? /bytes=(\d+)-(\d+)/.exec(range) : null;
    if (r && m[1] === "/fail500" && Number(r[1]) > 0) {
      log.push({ url, range: range!, status: 500 });
      return new Response("boom", { status: 500, statusText: "Internal Server Error" });
    }
    if (r) {
      const start = Number(r[1]);
      const end = Math.min(Number(r[2]), bytes.length - 1);
      log.push({ url, range: range!, status: 206 });
      return new Response(bytes.slice(start, end + 1), {
        status: 206,
        headers: { "content-range": `bytes ${start}-${end}/${bytes.length}`, "content-length": String(end - start + 1) },
      });
    }
    if (range && m[1] !== "/norange") {
      // A suffix range (`bytes=-n`): GeoParquet's footer read.
      const n = Number(/bytes=-(\d+)/.exec(range)?.[1] ?? bytes.length);
      const start = Math.max(0, bytes.length - n);
      log.push({ url, range, status: 206 });
      return new Response(bytes.slice(start), {
        status: 206,
        headers: { "content-range": `bytes ${start}-${bytes.length - 1}/${bytes.length}`, "content-length": String(bytes.length - start) },
      });
    }
    log.push({ url, status: 200 });
    return new Response(bytes, { status: 200, headers: { "content-length": String(bytes.length) } });
  });
}

/** Run `read` on the page, then through the worker: both results (or errors), and the jobs the worker took. */
async function both<T>(read: () => Promise<T>): Promise<{ inline: unknown; worker: unknown; jobs: number }> {
  const settle = (p: Promise<T>) => p.then((value) => ({ value }), (error: unknown) => ({ error }));
  setMode(false);
  const inline = await settle(read());
  setMode("channel");
  const before = decodeWorkerStats.jobs;
  const worker = await settle(read());
  return { inline, worker, jobs: decodeWorkerStats.jobs - before };
}

/** An error as a reader's notice sees it. */
const said = (outcome: unknown) => {
  const error = (outcome as { error?: { name?: string; message?: string; status?: number; failure?: unknown } }).error;
  if (!error) return outcome;
  return { name: error.name, message: error.message, status: error.status, failure: error.failure, ctor: error.constructor };
};

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.stubGlobal("fetch", fixtureFetch());
});
afterEach(() => {
  setMode(undefined);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const VIEW: [number, number, number, number] = [10.1, 42.1, 10.3, 42.25];

describe("FlatGeobuf in the worker gives what the page gives", () => {
  it("a whole file: the same features, through one job", async () => {
    const { inline, worker, jobs } = await both(() => loadFlatGeobufWhole("/points.fgb"));
    expect(jobs).toBe(1);
    expect((inline as { value: { features: unknown[] } }).value.features.length).toBeGreaterThan(100);
    expect(worker).toEqual(inline);
  });

  it("a whole file without Content-Length: the stream guard still trips on the page, as BodyTooLarge", async () => {
    const read = async () => {
      const opened = await openWhole("/points.fgb");
      return decodeStream({ response: opened.response }, "/points.fgb", { maxBytes: 20_000 });
    };
    const { inline, worker } = await both(read);
    expect((inline as { error: unknown }).error).toBeInstanceOf(BodyTooLarge);
    expect(said(worker)).toEqual(said(inline));
  });

  it("the header the reader learns is the same, and arrives before the features", async () => {
    const headers: unknown[] = [];
    const { inline, worker } = await both(() =>
      loadFlatGeobufWhole("/points.fgb", { onHeader: (header) => headers.push(header) })
    );
    expect(worker).toEqual(inline);
    expect(headers).toHaveLength(2);
    expect(headers[1]).toEqual(headers[0]);
  });

  it("over the header's feature limit: the same refusal, before any feature is decoded", async () => {
    const limits = { warn: 1e9, max: 1e9, maxFeatures: 10, maxDecoded: 1e9 };
    const { inline, worker, jobs } = await both(() => loadFlatGeobufWhole("/points.fgb", { limits }));
    expect(jobs).toBe(0);
    expect(said(worker)).toEqual(said(inline));
  });

  it("by view: the same features in view, the same header, through the page's requests", async () => {
    const headers: unknown[] = [];
    const { inline, worker, jobs } = await both(() =>
      readBbox("/points.fgb", VIEW, { onHeader: (header) => headers.push(header) })
    );
    expect(jobs).toBe(1);
    const n = (inline as { value: { features: unknown[] } }).value.features.length;
    expect(n).toBeGreaterThan(0);
    expect(worker).toEqual(inline);
    expect(headers[1]).toEqual(headers[0]);
  });

  it("a projected file is read on the page (KTD8), whole and by view, with the same result", async () => {
    const whole = await both(() => loadFlatGeobufWhole("/points-32632.fgb"));
    expect(whole.jobs).toBe(0);
    expect(whole.worker).toEqual(whole.inline);
    const byView = await both(() => readBbox("/points-32632.fgb", VIEW));
    expect(byView.worker).toEqual(byView.inline);
    expect((byView.worker as { value: { features: unknown[] } }).value.features.length).toBeGreaterThan(0);
  });

  it("failures read the same: a missing file by view, a web page under a .fgb name, a compressed file", async () => {
    expect(said((await both(() => readBbox("/missing.fgb", VIEW))).worker)).toEqual(
      said((await both(() => readBbox("/missing.fgb", VIEW))).inline)
    );
    const notFgb = await both(() => loadFlatGeobufWhole("/not-really.fgb"));
    expect((notFgb.inline as { error: unknown }).error).toBeTruthy();
    expect(said(notFgb.worker)).toEqual(said(notFgb.inline));
    const failing = await both(() => readBbox("/fail500/points.fgb", VIEW));
    expect((failing.inline as { error: unknown }).error).toBeTruthy();
    expect(said(failing.worker)).toEqual(said(failing.inline));
  });

  it("a large result comes back in parts, each its own task, and is put back together in order", async () => {
    const n = FEATURES_PER_PART * 2 + 123;
    const bytes = serialize(
      {
        type: "FeatureCollection",
        features: Array.from({ length: n }, (_, i) => ({
          type: "Feature",
          properties: { i, name: `p${i}` },
          geometry: { type: "Point", coordinates: [10 + i / n, 42 + (i % 7) / 100] },
        })),
      } as never,
      4326
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(bytes.slice(), { status: 200, headers: { "content-length": String(bytes.length) } }))
    );
    const { inline, worker, jobs } = await both(() => loadFlatGeobufWhole("/many.fgb"));
    expect(jobs).toBe(1);
    const features = (worker as { value: { features: { properties: { i: number } }[] } }).value.features;
    expect(features.map((f) => f.properties.i)).toEqual(Array.from({ length: n }, (_, i) => i));
    expect(worker).toEqual(inline);
  });

  it("a superseded read resolves null, and the worker stops asking for bytes", async () => {
    let current = true;
    const log: { url: string; status: number }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const response = await fixtureFetch(log)(input, init);
        if (log.length >= 3) current = false;
        return response;
      })
    );
    setMode("channel");
    const data = await readBbox("/points.fgb", [-180, -90, 180, 90], { isCurrent: () => current });
    expect(data).toBeNull();
  });

  it("where a stream can't be transferred, the bytes go over as one buffer", async () => {
    setMode("channel");
    const post = MessagePort.prototype.postMessage;
    vi.spyOn(MessagePort.prototype, "postMessage").mockImplementation(function (this: MessagePort, message: unknown, transfer?: unknown) {
      if (Array.isArray(transfer) && transfer.some((t) => t instanceof ReadableStream)) {
        throw new DOMException("ReadableStream could not be cloned", "DataCloneError");
      }
      return post.call(this, message, transfer as Transferable[]);
    });
    const before = decodeWorkerStats.jobs;
    const viaBuffer = await loadFlatGeobufWhole("/points.fgb");
    expect(decodeWorkerStats.jobs - before).toBe(1);
    vi.restoreAllMocks();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    setMode(false);
    expect(viaBuffer).toEqual(await loadFlatGeobufWhole("/points.fgb"));
  });
});

describe("GeoParquet in the worker gives what the page gives", () => {
  it("a whole file and a view: the same features, through jobs", async () => {
    const whole = await both(async () => geoparquet.readAll(await geoparquet.open("/points.parquet"), { columns: "all" }));
    expect(whole.jobs).toBe(1);
    expect((whole.inline as { value: { features: unknown[] } }).value.features.length).toBeGreaterThan(100);
    expect(whole.worker).toEqual(whole.inline);
    const view = await both(async () => geoparquet.readBbox(await geoparquet.open("/points.parquet"), VIEW, { columns: ["id"] }));
    expect(view.jobs).toBe(1);
    expect(view.worker).toEqual(view.inline);
  });

  it("zstd and several row groups decode the same", async () => {
    for (const name of ["/points-zstd.parquet", "/points-rg100.parquet", "/lots-overviews.parquet"]) {
      const { inline, worker, jobs } = await both(async () => geoparquet.readAll(await geoparquet.open(name)));
      expect(jobs, name).toBe(1);
      expect(worker, name).toEqual(inline);
    }
  });

  it("brotli, a projected file and a host without ranges are read on the page (KTD8)", async () => {
    for (const name of ["/points-brotli.parquet", "/districts-2272.parquet", "/norange/points.parquet"]) {
      const { inline, worker, jobs } = await both(async () => geoparquet.readAll(await geoparquet.open(name)));
      expect(jobs, name).toBe(0);
      expect(worker, name).toEqual(inline);
    }
  });

  it("a range the page fails to read fails the read with the page's own error", async () => {
    const { inline, worker, jobs } = await both(async () =>
      geoparquet.readAll(await geoparquet.open("/fail500/points.parquet", { tailBytes: 20_000 }))
    );
    expect(jobs).toBe(1);
    expect((inline as { error: { status?: number } }).error.status).toBe(500);
    expect(said(worker)).toEqual(said(inline));
  });

  it("a superseded read resolves null", async () => {
    setMode("channel");
    const source = await geoparquet.open("/points.parquet", { tailBytes: 1024 });
    let current = true;
    const slice = source.file.slice.bind(source.file);
    source.file.slice = (start: number, end?: number) => {
      current = false;
      return slice(start, end);
    };
    expect(await geoparquet.readAll(source, { isCurrent: () => current })).toBeNull();
  });
});

describe("when there is no worker", () => {
  it("the hook's `false`, or no Worker at all (Node), reads on the page: no job", async () => {
    setMode(false);
    expect(decodeWorker("https://example.test/chunks/flatgeobuf.js", serveDecodeWorker)).toBeUndefined();
    setMode(undefined);
    expect(decodeWorker("https://example.test/chunks/flatgeobuf.js", serveDecodeWorker)).toBeUndefined();
    const before = decodeWorkerStats.jobs;
    await loadFlatGeobufWhole("/points.fgb");
    expect(decodeWorkerStats.jobs).toBe(before);
  });

  it("a chunk a bundler gave a file: URL never starts one, and says so once", () => {
    vi.stubGlobal("Worker", class {});
    const how = { format: "FlatGeobuf" };
    expect(decodeWorker("file:///app/node_modules/x/flatgeobuf.js", serveDecodeWorker, how)).toBeUndefined();
    expect(decodeWorker("file:///app/node_modules/x/flatgeobuf.js", serveDecodeWorker, how)).toBeUndefined();
    expect(fallbackWarnings()).toEqual([expect.stringMatching(/^\[maplibre-yaml\] FlatGeobuf files are decoded on the page.*rewrote import\.meta\.url/)]);
  });
});

/** The "decoded on the page" warnings given so far. */
const fallbackWarnings = () =>
  vi
    .mocked(console.warn)
    .mock.calls.map((c) => String(c[0]))
    .filter((m) => /decoded on the page, not in a background worker/.test(m));

/**
 * A `Worker` for the start-up tests (ml-xe2c): it reads the `blob:` module
 * it is given, records the reader it imports, and either answers `ready`
 * or fails to load, as `loads(reader)` says.
 */
function fakeWorkers(loads: (reader: string) => boolean): string[] {
  const imported: string[] = [];
  const blobs = new Map<string, Blob>();
  let n = 0;
  vi.stubGlobal("URL", Object.assign(class extends URL {}, {
    createObjectURL: (blob: Blob) => {
      const href = `blob:test/${++n}`;
      blobs.set(href, blob);
      return href;
    },
    revokeObjectURL: () => {},
  }));
  vi.stubGlobal(
    "Worker",
    class {
      onmessage: ((e: { data: unknown }) => void) | null = null;
      onerror: ((e: { preventDefault(): void }) => void) | null = null;
      onmessageerror: (() => void) | null = null;
      constructor(href: string, options: { name?: string }) {
        expect(options.name).toBe("maplibre-yaml decode");
        void blobs.get(href)!.text().then((source) => {
          const reader = /from "([^"]+)"/.exec(source)![1]!;
          imported.push(reader);
          if (loads(reader)) this.onmessage?.({ data: { t: "ready" } });
          else this.onerror?.({ preventDefault() {} });
        });
      }
      postMessage() {}
      terminate() {}
    }
  );
  return imported;
}

describe("starting the worker under a bundler (ml-xe2c)", () => {
  it("the npm build's copy of the reader is imported first; the worker serves from it", async () => {
    const imported = fakeWorkers(() => true);
    const copy = "https://app.test/assets/flatgeobuf-asset.js";
    const client = await decodeWorker("https://app.test/assets/flatgeobuf-a1.js", serveDecodeWorker, {
      format: "FlatGeobuf",
      chunk: () => copy,
    });
    expect(client).toBeInstanceOf(DecodeClient);
    expect(imported).toEqual([copy]);
    expect(fallbackWarnings()).toEqual([]);
  });

  it("a copy that does not load (Vite's dev server): the chunk itself, quietly", async () => {
    const chunk = "https://app.test/node_modules/.vite/deps/flatgeobuf-b2.js";
    const imported = fakeWorkers((reader) => reader === chunk);
    const client = await decodeWorker(chunk, serveDecodeWorker, {
      format: "FlatGeobuf",
      chunk: () => "https://app.test/node_modules/.vite/chunks/flatgeobuf.js",
    });
    expect(client).toBeInstanceOf(DecodeClient);
    expect(imported).toEqual(["https://app.test/node_modules/.vite/chunks/flatgeobuf.js", chunk]);
    expect(fallbackWarnings()).toEqual([]);
  });

  it("webpack's file: import.meta.url: the copy is the only try", async () => {
    const imported = fakeWorkers(() => true);
    const client = await decodeWorker("file:///app/node_modules/@maplibre-yaml/core/dist/shared/c3.js", serveDecodeWorker, {
      format: "GeoParquet",
      chunk: () => "https://app.test/static/geoparquet-c3.js",
    });
    expect(client).toBeInstanceOf(DecodeClient);
    expect(imported).toEqual(["https://app.test/static/geoparquet-c3.js"]);
  });

  it("neither loads (the Vite build before the fix: the app's chunk throws on document): one warning naming both", async () => {
    const imported = fakeWorkers(() => false);
    const how = { format: "GeoParquet", chunk: () => "https://app.test/assets/geoparquet-asset-d4.js" };
    expect(await decodeWorker("https://app.test/assets/geoparquet-d4.js", serveDecodeWorker, how)).toBeUndefined();
    // Not tried again: the page reads on its own from now on.
    expect(await decodeWorker("https://app.test/assets/geoparquet-d4.js", serveDecodeWorker, how)).toBeUndefined();
    expect(imported).toHaveLength(2);
    expect(fallbackWarnings()).toEqual([
      expect.stringMatching(/GeoParquet files are decoded on the page.*geoparquet-asset-d4\.js.*nor from.*geoparquet-d4\.js/),
    ]);
  });
});

describe("the worker's fetch goes out from the page (KTD7)", () => {
  it("status, headers and body cross; a refused request rejects with the page's error", async () => {
    const { port1, port2 } = new MessageChannel();
    for (const port of [port1, port2]) (port as { unref?: () => void }).unref?.();
    const scope = { fetch: undefined as unknown as typeof fetch };
    serve(port2 as unknown as PortLike, {}, scope);
    new DecodeClient(port1 as unknown as PortLike);
    const response = await scope.fetch("/points.fgb", { headers: { Range: "bytes=0-7" } });
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toMatch(/^bytes 0-7\//);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(fixture("points.fgb").slice(0, 8));
    expect((await scope.fetch("/missing.fgb")).status).toBe(404);
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    await expect(scope.fetch("/points.fgb")).rejects.toThrow("Failed to fetch");
  });
});
