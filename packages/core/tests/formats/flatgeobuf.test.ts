// @vitest-environment node
// (jsdom's fetch globals drop a `Range` request header; Node's keep it.)
/**
 * FlatGeobuf (0.9, ml-cnv.3): decoding, the whole-file vs by-view reads, the
 * size guards and the failure classes — against the committed fixtures
 * (scripts/fixtures/cloud-native.py), served by a stub `fetch` that honours
 * (or, under /norange/, ignores) HTTP ranges like the e2e server does.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import "../helpers/cloud-host";
import { openWhole } from "../../src/formats/flatgeobuf";
import {
  decodeBytes,
  probe,
  decodeStream,
  isLonLat,
  readIndexLevel,
  validNodeSize,
  readBbox,
  headerFacts,
  HEADER_ONLY,
  FlatGeobufLoader,
  loadFlatGeobufWhole,
  VIEWPORT_DEBOUNCE_MS,
  viewAround,
  useHost,
} from "../../src/formats/lib/flatgeobuf";
import { isFormatError } from "../../src/formats/errors";
import {
  cloudHost,
  decodeFlatGeobuf,
  loadModeOf,
  cloudSourceDataLoader,
  WholeFileTooLarge,
  VIEWPORT_DEFAULT_MINZOOM,
  VIEWPORT_DEFAULT_MAX_FEATURES,
} from "../../src/renderer/cloud-sources";
import { loadSourceData } from "../../src/data/source-data";

const FIXTURES = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../docs/public/gallery-assets/cloud-native"
);
const fixture = (name: string) => new Uint8Array(readFileSync(join(FIXTURES, name)));

/** A fetch over the fixtures: `/<file>`, `/norange/<file>`, `/oversize/<MB>/<file>`, 404 otherwise. */
function fixtureFetch(log: { url: string; range?: string; status: number }[] = []) {
  return vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const m = /^(?:https?:\/\/[^/]+)?(\/norange|\/oversize\/(\d+))?\/(.+)$/.exec(url)!;
    const ranges = m[1] !== "/norange";
    const padMb = m[2] ? Number(m[2]) : 0;
    let bytes: Uint8Array;
    try {
      bytes = fixture(m[3]!);
    } catch {
      log.push({ url, status: 404 });
      return new Response("not found", { status: 404, statusText: "Not Found" });
    }
    const size = Math.max(bytes.length, padMb * 1024 * 1024);
    const headers = new Headers(init?.headers ?? {});
    const range = headers.get("Range");
    const r = range && ranges ? /bytes=(\d+)-(\d+)/.exec(range) : null;
    if (r) {
      const start = Number(r[1]);
      const end = Math.min(Number(r[2]), size - 1);
      const body = new Uint8Array(end - start + 1);
      body.set(bytes.subarray(start, Math.min(bytes.length, end + 1)));
      log.push({ url, range: range!, status: 206 });
      return new Response(body, {
        status: 206,
        headers: { "content-range": `bytes ${start}-${end}/${size}`, "content-length": String(body.length) },
      });
    }
    log.push({ url, status: 200 });
    // Padded bodies are never read whole by the code under test: stream just the file.
    return new Response(bytes, { status: 200, headers: { "content-length": String(size) } });
  });
}

/** Enough of a MapLibre map for the loader: zoom, bounds, moveend. */
function fakeMap(zoom: number, bounds: [number, number, number, number]) {
  const handlers: Array<() => void> = [];
  return {
    zoom,
    bounds,
    getZoom() {
      return this.zoom;
    },
    getBounds() {
      const [w, s, e, n] = this.bounds;
      return { getWest: () => w, getSouth: () => s, getEast: () => e, getNorth: () => n };
    },
    on: (_: string, fn: () => void) => handlers.push(fn),
    off: vi.fn(),
    moveend: () => handlers.forEach((fn) => fn()),
  };
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Every position of a FeatureCollection, flattened to `[x, y]` pairs in order. */
function positions(fc: { features: { geometry: unknown }[] }): [number, number][] {
  const out: [number, number][] = [];
  const walk = (c: unknown): void => {
    if (!Array.isArray(c)) return;
    if (typeof c[0] === "number") out.push([c[0], c[1] as number]);
    else c.forEach(walk);
  };
  for (const f of fc.features) walk((f.geometry as { coordinates: unknown }).coordinates);
  return out;
}

/** Two reads of the same features, in the same order, coincide within 1e-6 degrees. */
function expectSameCoordinates(a: { features: { geometry: unknown }[] }, b: { features: { geometry: unknown }[] }) {
  const pa = positions(a);
  const pb = positions(b);
  expect(pa.length).toBe(pb.length);
  expect(pa.length).toBeGreaterThan(0);
  let worst = 0;
  for (let i = 0; i < pa.length; i++) {
    worst = Math.max(worst, Math.abs(pa[i]![0] - pb[i]![0]), Math.abs(pa[i]![1] - pb[i]![1]));
  }
  expect(worst).toBeLessThan(1e-6);
}

const REPO_ROOT_FOR_ZSTD = join(dirname(fileURLToPath(import.meta.url)), "../../../..");

describe("decodeBytes", () => {
  it("decodes every feature with its properties", async () => {
    const fc = await decodeBytes(fixture("districts.fgb"), "districts.fgb");
    expect(fc.features).toHaveLength(48);
    expect(fc.features[0]!.geometry.type).toBe("Polygon");
    expect(fc.features[0]!.properties).toMatchObject({ name: expect.stringMatching(/^District /) });
  });

  it("reprojects Web Mercator data to longitude/latitude (ml-cnv.8 U3, AE2)", async () => {
    const fc = await decodeBytes(fixture("districts-3857.fgb"), "districts-3857.fgb");
    expect(fc.features).toHaveLength(48);
    expectSameCoordinates(fc, await decodeBytes(fixture("districts.fgb"), "districts.fgb"));
  });

  it("names a Zstandard-compressed file instead of 'not a FlatGeobuf file' (ml-aot.109)", async () => {
    const zstd = new Uint8Array(readFileSync(join(REPO_ROOT_FOR_ZSTD, "examples/verification/data/districts-zstd.fgb")));
    const error = await decodeBytes(zstd, "districts-zstd.fgb").catch((e) => e);
    expect(isFormatError(error) && error.failure.code).toBe("compressed");
    expect((error as Error).message).toContain("is compressed (Zstandard)");
    expect((error as Error).message).toContain("zstd -d districts-zstd.fgb");
  });

  it("calls a web page what it is", async () => {
    const error = await decodeBytes(fixture("not-really.fgb"), "not-really.fgb").catch((e) => e);
    expect(isFormatError(error) && error.failure.code).toBe("not-format");
  });
});

describe("isLonLat: which CRS a header declares", () => {
  const head = (code: number | undefined, envelope?: [number, number, number, number]) => ({
    header: { featuresCount: 1, indexed: true, ...(envelope ? { envelope } : {}) },
    raw: code !== undefined ? { crs: { org: "EPSG", code } } : {},
  });
  const LONLAT: [number, number, number, number] = [10, 42, 10.5, 42.3];
  const METRES: [number, number, number, number] = [1113194, 5160979, 1168854, 5206000];

  it("accepts known geographic codes outside the old hard-coded list", () => {
    for (const code of [4167, 4490, 4612, 6668, 7844, 4979, 4937, 4230, 4277]) {
      const { header, raw } = head(code, LONLAT);
      expect(isLonLat(header, raw), `EPSG:${code}`).toBe(true);
    }
  });

  it("decides an unknown code by the envelope", () => {
    const inside = head(9999, LONLAT);
    expect(isLonLat(inside.header, inside.raw)).toBe(true);
    const outside = head(9999, METRES);
    expect(isLonLat(outside.header, outside.raw)).toBe(false);
  });

  it("still refuses known projected codes, even with a small extent", () => {
    for (const code of [3857, 900913, 32633, 25832]) {
      const { header, raw } = head(code, [0.1, 0.1, 0.2, 0.2]);
      expect(isLonLat(header, raw), `EPSG:${code}`).toBe(false);
    }
  });

  it("a geographic code with a projected-looking extent is refused (mislabelled file)", () => {
    const { header, raw } = head(4326, METRES);
    expect(isLonLat(header, raw)).toBe(false);
  });

  it("a projected WKT (PROJCS / PROJCRS) with no known code and no envelope is not lon/lat", () => {
    const header = { featuresCount: 1, indexed: false, nodeSize: 0 };
    for (const wkt of ['PROJCS["Island grid",GEOGCS["WGS 84"]]', 'PROJCRS["Island grid",BASEGEOGCRS["WGS 84"]]']) {
      expect(isLonLat(header, { crs: { wkt } }), wkt).toBe(false);
      expect(isLonLat(header, { crs: { org: "EPSG", code: 6565, wkt } }), wkt).toBe(false);
    }
    expect(isLonLat(header, { crs: { wkt: 'GEOGCS["WGS 84"]' } })).toBe(true);
  });
});

describe("probe / openWhole", () => {
  it("probe: ranges, size and magic in one 8-byte request", async () => {
    vi.stubGlobal("fetch", fixtureFetch());
    await expect(probe("/points.fgb")).resolves.toEqual({
      ranges: true,
      size: fixture("points.fgb").length,
    });
    await expect(probe("/norange/points.fgb")).resolves.toMatchObject({ ranges: false });
    const notFgb = await probe("/not-really.fgb").catch((e) => e);
    expect(isFormatError(notFgb) && notFgb.failure.code).toBe("not-format");
  });

  it("a 404 is thrown in the GeoJSON fetcher's shape (same notice wording)", async () => {
    vi.stubGlobal("fetch", fixtureFetch());
    const error = await openWhole("/missing.fgb").catch((e) => e);
    expect(error.message).toBe("HTTP 404: Not Found for /missing.fgb");
    expect(error.url).toBe("/missing.fgb");
  });

  it("a refused fetch (CORS / unreachable) is classified", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    const error = await openWhole("https://elsewhere.example/a.fgb").catch((e) => e);
    expect(isFormatError(error) && error.failure.code).toBe("cors");
  });

  it("decodeStream reads a whole response", async () => {
    vi.stubGlobal("fetch", fixtureFetch());
    const opened = await openWhole("/points.fgb");
    const fc = await decodeStream(opened, "/points.fgb");
    expect(fc!.features).toHaveLength(400);
  });
});

describe("the fitTo prefetch seam (data/source-data, ml-aot.75)", () => {
  const ctx = { fetcher: { fetch: vi.fn() } as never };

  it("a FlatGeobuf source read whole is loaded ahead and decoded, not fetched as JSON", async () => {
    vi.stubGlobal("fetch", fixtureFetch());
    const fc = await loadSourceData({ type: "geojson", url: "/districts.fgb" }, ctx);
    expect(fc.features).toHaveLength(48);
  });

  it("a viewport source is not loaded ahead", async () => {
    await expect(cloudSourceDataLoader({ type: "geojson", url: "/p.fgb", load: "viewport" }, ctx)).rejects.toThrow(
      /not loaded ahead/
    );
    expect(cloudSourceDataLoader({ type: "geojson", url: "/p.geojson" }, ctx)).toBeUndefined();
  });

  it("an oversized file rejects with its size, so the reader can switch to the view", async () => {
    vi.stubGlobal("fetch", fixtureFetch());
    const error = await loadFlatGeobufWhole("/oversize/60/points.fgb").catch((e) => e);
    expect(error).toBeInstanceOf(WholeFileTooLarge);
    expect(error.size).toBe(60 * 1024 * 1024);
  });
});

describe("a host that answers ranges from a compressed copy (ml-zm7)", () => {
  it("probe: bytes that aren't the file, from a host that serves it compressed, are said for what they are", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_: string, init?: RequestInit) =>
        init?.method === "HEAD"
          ? new Response(null, { status: 200, headers: { "content-encoding": "br" } })
          : new Response(new Uint8Array([27, 7, 234, 17, 213, 188, 30, 34]), {
              status: 206,
              headers: { "content-range": "bytes 0-7/13862" },
            })
      )
    );
    const error = await probe("https://cdn.example/points.fgb").catch((e) => e);
    expect(isFormatError(error) && error.failure.code).toBe("encoded-range");
    expect((error as Error).message).toContain("fastly.jsdelivr.net, not cdn.jsdelivr.net");
  });

  it("…while a web page under a .fgb name is still 'isn't a FlatGeobuf file'", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_: string, init?: RequestInit) =>
        init?.method === "HEAD"
          ? new Response(null, { status: 200 })
          : new Response(new TextEncoder().encode("<!doctype"), { status: 206 })
      )
    );
    const error = await probe("https://h.example/x.fgb").catch((e) => e);
    expect(isFormatError(error) && error.failure.code).toBe("not-format");
  });
});

describe("the whole-file guard without Content-Length (ml-cnv.19)", () => {
  /** points.fgb (60 KB) as a chunked response: 4 KB at a time, no Content-Length. */
  const chunked = () =>
    vi.fn(async () => {
      const bytes = fixture("points.fgb");
      let at = 0;
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (at >= bytes.length) return controller.close();
          controller.enqueue(bytes.slice(at, (at += 4096)));
        },
      });
      return new Response(body, { status: 200 });
    });

  it("stops once the bytes streamed pass the guard, so the reader can switch to the view", async () => {
    vi.stubGlobal("fetch", chunked());
    const error = await loadFlatGeobufWhole("/points.fgb", { limits: { warn: 10_000, max: 20_000 } }).catch((e) => e);
    expect(error).toBeInstanceOf(WholeFileTooLarge);
    expect(error.size).toBeGreaterThan(20_000);
    expect(error.size).toBeLessThan(fixture("points.fgb").length);
  });

  it("a file under the guard still decodes", async () => {
    vi.stubGlobal("fetch", chunked());
    const fc = await loadFlatGeobufWhole("/points.fgb", { limits: { warn: 1e6, max: 2e6 } });
    expect(fc!.features.length).toBeGreaterThan(100);
  });
});

describe("loadModeOf", () => {
  it("normalizes load:", () => {
    const max = VIEWPORT_DEFAULT_MAX_FEATURES;
    expect(loadModeOf({})).toEqual({ mode: "all", minzoom: VIEWPORT_DEFAULT_MINZOOM, maxFeatures: max, overviews: true });
    expect(loadModeOf({ load: "viewport" })).toEqual({ mode: "viewport", minzoom: 10, maxFeatures: max, overviews: true });
    expect(loadModeOf({ load: { mode: "viewport", minzoom: 13 } })).toEqual({
      mode: "viewport",
      minzoom: 13,
      maxFeatures: max,
      overviews: true,
      authorMinzoom: 13,
    });
    expect(loadModeOf({ load: { mode: "all" } }).mode).toBe("all");
    // The per-view budget (ml-37r.17), flat or under a v2 source's runtime:.
    expect(loadModeOf({ load: { mode: "viewport", maxFeatures: 5000 } }).maxFeatures).toBe(5000);
    expect(loadModeOf({ load: { mode: "viewport" } }).authorMaxFeatures).toBeUndefined();
    expect(loadModeOf({ runtime: { load: { mode: "viewport", maxFeatures: 7 } } }).maxFeatures).toBe(7);
    // The author's own maxFeatures, kept apart: it also raises the whole-file limit (M3).
    expect(loadModeOf({ load: { maxFeatures: 600_000 } })).toEqual({
      mode: "all",
      minzoom: 10,
      maxFeatures: 600_000,
      overviews: true,
      authorMaxFeatures: 600_000,
    });
  });

  it("records whether the author wrote minzoom, and reads overviews (0.10, ml-cnv.22)", () => {
    expect(loadModeOf({}).authorMinzoom).toBeUndefined();
    expect(loadModeOf({ load: "viewport" }).authorMinzoom).toBeUndefined();
    expect(loadModeOf({ load: { mode: "viewport", maxFeatures: 10 } }).authorMinzoom).toBeUndefined();
    expect(loadModeOf({ load: { mode: "viewport", minzoom: 10 } }).authorMinzoom).toBe(10);
    expect(loadModeOf({ load: { minzoom: 0 } }).authorMinzoom).toBe(0);
    expect(loadModeOf({ runtime: { load: { mode: "viewport", minzoom: 12 } } }).authorMinzoom).toBe(12);
    // Levels on by default; off only for an explicit false.
    expect(loadModeOf({ load: "viewport" }).overviews).toBe(true);
    expect(loadModeOf({ load: { overviews: true } }).overviews).toBe(true);
    expect(loadModeOf({ load: { overviews: false } }).overviews).toBe(false);
    expect(loadModeOf({ load: { mode: "viewport", overviews: false } })).toEqual({
      mode: "viewport",
      minzoom: VIEWPORT_DEFAULT_MINZOOM,
      maxFeatures: VIEWPORT_DEFAULT_MAX_FEATURES,
      overviews: false,
    });
    expect(loadModeOf({ runtime: { load: { overviews: false } } }).overviews).toBe(false);
    expect(loadModeOf({ load: { overviews: "no" } }).overviews).toBe(true);
  });
});

describe("FlatGeobufLoader", () => {
  const AREA: [number, number, number, number] = [10.0, 42.0, 10.4, 42.3];

  async function run(url: string, load = loadModeOf({}), map = fakeMap(12, AREA)) {
    const log: { url: string; range?: string; status: number }[] = [];
    vi.stubGlobal("fetch", fixtureFetch(log));
    const onData = vi.fn();
    const onError = vi.fn();
    const loader = new FlatGeobufLoader(map as never, url, load, { onData, onError });
    await loader.start();
    return { loader, onData, onError, log, map };
  }

  it("load: all — one whole-file GET, every feature", async () => {
    const { onData, onError, log, loader } = await run("/points.fgb");
    expect(onError).not.toHaveBeenCalled();
    expect(onData.mock.calls[0]![0].features).toHaveLength(400);
    expect(log.map((r) => r.status)).toEqual([200]);
    expect(loader.readsByView).toBe(false);
  });

  it("load: viewport — only the features in view, by range requests", async () => {
    const view: [number, number, number, number] = [10.0, 42.0, 10.1, 42.08];
    const { onData, log, loader } = await run("/points.fgb", loadModeOf({ load: "viewport" }), fakeMap(12, view));
    const fc = onData.mock.calls.at(-1)![0];
    expect(fc.features.length).toBeGreaterThan(0);
    expect(fc.features.length).toBeLessThan(400);
    for (const f of fc.features) {
      const [x, y] = f.geometry.coordinates;
      expect(x >= view[0] && x <= view[2] && y >= view[1] && y <= view[3]).toBe(true);
    }
    expect(log.every((r) => r.status === 206)).toBe(true);
    expect(loader.readsByView).toBe(true);
    // fitTo frames the whole file, from its header.
    const [[w, s], [e, n]] = loader.extent!;
    expect(w).toBeCloseTo(10.0, 1);
    expect(s).toBeCloseTo(42.0, 1);
    expect(e).toBeCloseTo(10.4, 1);
    expect(n).toBeCloseTo(42.3, 1);
  });

  it("load: viewport below minzoom — empty, and re-read when the map moves in", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const map = fakeMap(9, AREA);
      const { onData } = await run("/points.fgb", loadModeOf({ load: { mode: "viewport", minzoom: 11 } }), map);
      expect(onData.mock.calls.at(-1)![0].features).toHaveLength(0);
      map.zoom = 12;
      map.moveend();
      await vi.advanceTimersByTimeAsync(300);
      await vi.waitFor(() => expect(onData.mock.calls.at(-1)![0].features.length).toBeGreaterThan(0));
    } finally {
      vi.useRealTimers();
    }
  });

  it("below minzoom the reader is asked to zoom in, as for a view too dense to read (M1)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      vi.stubGlobal("fetch", fixtureFetch());
      const map = fakeMap(9, AREA);
      const onData = vi.fn();
      const onTooDense = vi.fn();
      const loader = new FlatGeobufLoader(map as never, "/points.fgb", loadModeOf({ load: { mode: "viewport", minzoom: 11 } }), {
        onData,
        onError: vi.fn(),
        onTooDense,
      });
      await loader.start();
      expect(loader.minzoom).toBe(11);
      expect(onData.mock.calls.at(-1)![0].features).toHaveLength(0);
      expect(onTooDense).toHaveBeenCalledTimes(1);
      expect(onTooDense).toHaveBeenLastCalledWith(true);
      // Panning out there doesn't repeat it.
      map.moveend();
      await vi.advanceTimersByTimeAsync(300);
      expect(onTooDense).toHaveBeenCalledTimes(1);
      map.zoom = 12;
      map.moveend();
      await vi.advanceTimersByTimeAsync(300);
      await vi.waitFor(() => expect(onData.mock.calls.at(-1)![0].features.length).toBeGreaterThan(0));
      expect(onTooDense).toHaveBeenLastCalledWith(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("suspended before start reads no view until resumed; a destroyed loader's in-flight read never lands (live documents, U3)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const view: [number, number, number, number] = [10.0, 42.0, 10.1, 42.08];
      vi.stubGlobal("fetch", fixtureFetch());
      const map = fakeMap(12, view);
      const onData = vi.fn();
      const loader = new FlatGeobufLoader(map as never, "/points.fgb", loadModeOf({ load: "viewport" }), { onData, onError: vi.fn() });
      // Recreated while nothing draws its source: it learns the file (header, index) but reads no view.
      loader.suspend();
      await loader.start();
      expect(loader.readsByView).toBe(true);
      expect(loader.suspended).toBe(true);
      expect(onData).not.toHaveBeenCalled();

      // A layer draws it again: the view is read now.
      loader.resume();
      await vi.waitFor(() => expect(onData).toHaveBeenCalledTimes(1));
      expect(loader.suspended).toBe(false);
      expect(onData.mock.calls[0]![0].features.length).toBeGreaterThan(0);

      // A read in flight when the loader is destroyed (replaced by a new one) never lands.
      map.moveend();
      vi.advanceTimersByTime(VIEWPORT_DEBOUNCE_MS + 10);
      loader.destroy();
      for (let i = 0; i < 5; i++) await new Promise((done) => setImmediate(done));
      expect(onData).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("destroying a loader whose reader was asked to zoom in withdraws the request (ml-cnv.32)", async () => {
    vi.stubGlobal("fetch", fixtureFetch());
    const onTooDense = vi.fn();
    const loader = new FlatGeobufLoader(fakeMap(9, AREA) as never, "/points.fgb", loadModeOf({ load: "viewport" }), {
      onData: vi.fn(),
      onError: vi.fn(),
      onTooDense,
    });
    await loader.start();
    expect(onTooDense).toHaveBeenLastCalledWith(true);
    loader.destroy();
    expect(onTooDense).toHaveBeenLastCalledWith(false);
    loader.destroy();
    expect(onTooDense).toHaveBeenCalledTimes(2);
  });

  it("suspend() stops reading by view and withdraws the zoom-in line; resume() reads again (ml-cnv.32)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      vi.stubGlobal("fetch", fixtureFetch());
      const map = fakeMap(9, AREA);
      const onData = vi.fn();
      const onTooDense = vi.fn();
      const loader = new FlatGeobufLoader(map as never, "/points.fgb", loadModeOf({ load: "viewport" }), {
        onData,
        onError: vi.fn(),
        onTooDense,
      });
      await loader.start();
      expect(onTooDense).toHaveBeenLastCalledWith(true);
      loader.suspend();
      expect(onTooDense).toHaveBeenLastCalledWith(false);
      expect(map.off).toHaveBeenCalled();
      const calls = onData.mock.calls.length;
      map.zoom = 12;
      loader.resume();
      await vi.waitFor(() => expect(onData.mock.calls.length).toBeGreaterThan(calls));
      expect(onData.mock.calls.at(-1)![0].features.length).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("load: viewport on a server without ranges reads the whole file instead", async () => {
    const { onData, onError } = await run("/norange/points.fgb", loadModeOf({ load: "viewport" }));
    expect(onError).not.toHaveBeenCalled();
    expect(onData.mock.calls[0]![0].features).toHaveLength(400);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("doesn't support range requests"));
  });

  it("too large to load whole + indexed → read by view (with a console note)", async () => {
    const { onData, onError, loader } = await run("/oversize/60/points.fgb");
    expect(onError).not.toHaveBeenCalled();
    expect(loader.readsByView).toBe(true);
    expect(onData).toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining("is 60 MB, more than a page loads whole (50 MB transferred), so only the part in view is read")
    );
  });

  it("too large to load whole + no index → refused, with the size", async () => {
    const { onError } = await run("/oversize/60/points-noindex.fgb");
    const error = onError.mock.calls[0]![0];
    expect(isFormatError(error) && error.failure).toMatchObject({ code: "too-large", size: 60 * 1024 * 1024 });
    // No console note promising a by-view read that is then refused (ml-aot.103).
    expect(console.warn).not.toHaveBeenCalledWith(expect.stringContaining("reading only the part in view"));
  });

  it("load: viewport on a file without an index → says so", async () => {
    const { onError } = await run("/points-noindex.fgb", loadModeOf({ load: "viewport" }));
    expect(isFormatError(onError.mock.calls[0]![0]) && onError.mock.calls[0]![0].failure.code).toBe("no-index");
  });

  it("reuses a whole-file load the host already started (no second request)", async () => {
    const log: { url: string; status: number }[] = [];
    vi.stubGlobal("fetch", fixtureFetch(log));
    const started = Promise.resolve({ type: "FeatureCollection" as const, features: [] });
    const onData = vi.fn();
    const loader = new FlatGeobufLoader(fakeMap(12, AREA) as never, "/points.fgb", loadModeOf({}), {
      onData,
      onError: vi.fn(),
    });
    await loader.start(started);
    expect(onData).toHaveBeenCalledWith({ type: "FeatureCollection", features: [] });
    expect(log).toEqual([]);
  });

  it("destroy() stops further reads and callbacks", async () => {
    const map = fakeMap(12, AREA);
    const { onData, loader } = await run("/points.fgb", loadModeOf({ load: "viewport" }), map);
    const calls = onData.mock.calls.length;
    loader.destroy();
    map.moveend();
    await new Promise((r) => setTimeout(r, 300));
    expect(onData.mock.calls.length).toBe(calls);
  });
});

describe("whole-file guard on the header's feature count (ml-37r.16)", () => {
  const AREA: [number, number, number, number] = [10.0, 42.0, 10.4, 42.3];

  it("a file over the feature limit isn't decoded: indexed → read by view, with the count in the note", async () => {
    vi.stubGlobal("fetch", fixtureFetch());
    const error = await loadFlatGeobufWhole("/points.fgb", { limits: { warn: 1e6, max: 2e6, maxFeatures: 100 } }).catch(
      (e) => e
    );
    expect(error).toBeInstanceOf(WholeFileTooLarge);
    expect(error.features).toBe(400);

    const onData = vi.fn();
    const onError = vi.fn();
    const loader = new FlatGeobufLoader(fakeMap(12, AREA) as never, "/points.fgb", loadModeOf({}), { onData, onError }, {
      warn: 1e6,
      max: 2e6,
      maxFeatures: 100,
    });
    await loader.start();
    expect(onError).not.toHaveBeenCalled();
    expect(loader.readsByView).toBe(true);
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining("has 400 features, more than a page loads whole (100 features), so only the part in view is read")
    );
    // The ways to change it: say so, raise maxFeatures (the count is all that is over), PMTiles.
    const note = (console.warn as unknown as { mock: { calls: string[][] } }).mock.calls.map((c) => c[0]).join("\n");
    // On the console, code spans are quoted.
    expect(note).toContain('Add "load: viewport" to the source to say so');
    expect(note).toContain('raise "load: { maxFeatures: 10000 }" (about 2 GB of browser memory');
    expect(note).toContain("tylertoo");
  });

  it("unindexed and over the feature limit → refused with the count, in plain words", async () => {
    vi.stubGlobal("fetch", fixtureFetch());
    const onError = vi.fn();
    const loader = new FlatGeobufLoader(
      fakeMap(12, AREA) as never,
      "/points-noindex.fgb",
      loadModeOf({}),
      { onData: vi.fn(), onError },
      { warn: 1e6, max: 2e6, maxFeatures: 100 }
    );
    await loader.start();
    const error = onError.mock.calls[0]![0];
    expect(isFormatError(error) && error.failure).toMatchObject({ code: "too-large", features: 400 });
    expect(error.message).toContain(
      "has 400 features, more than a page loads whole (100 features), and it can't be read by view: it has no spatial index."
    );
    expect(error.message).toContain("`ogr2ogr -f FlatGeobuf -lco SPATIAL_INDEX=YES points-noindex-indexed.fgb points-noindex.fgb`");
    expect(error.message).toContain("Or load it whole anyway with `load: { maxFeatures: 10000 }`");
    expect(error.message).toContain("convert it to PMTiles");
  });

  it("a compressed response's Content-Length isn't taken for the file's size", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("x", { headers: { "content-length": "1000", "content-encoding": "gzip" } }))
    );
    expect((await openWhole("/f.fgb")).size).toBeUndefined();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("x", { headers: { "content-length": "1000" } })));
    expect((await openWhole("/f.fgb")).size).toBe(1000);
  });
});

describe("per-view budget (ml-37r.17)", () => {
  const AREA: [number, number, number, number] = [10.0, 42.0, 10.4, 42.3];

  it("the index estimates a view's features before reading any", async () => {
    vi.stubGlobal("fetch", fixtureFetch());
    const inView = await readIndexLevel("/points.fgb", {
      featuresCount: 400,
      indexed: true,
      nodeSize: 16,
    });
    const whole = inView([9, 41, 11, 43]);
    expect(whole).toBeCloseTo(400, 0);
    // A quarter of the area holds about a quarter of the (uniform) points —
    // and exactly the ones there, since this small index is read to its leaves.
    const corner: [number, number, number, number] = [10.0, 42.0, 10.2, 42.15];
    const actual = pointCoords.filter(([x, y]) => x >= corner[0] && x <= corner[2] && y >= corner[1] && y <= corner[3]).length;
    expect(Math.round(inView(corner))).toBe(actual);
    expect(inView([0, 0, 1, 1])).toBe(0);
  });

  /** The fixture's point coordinates. */
  let pointCoords: [number, number][] = [];
  beforeEach(async () => {
    pointCoords = (await decodeBytes(fixture("points.fgb"), "points.fgb")).features.map(
      (f) => (f.geometry as { coordinates: [number, number] }).coordinates
    );
  });

  it("a view over the budget isn't read: no features, one author hint, the reader told to zoom in — until a view fits", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const log: { url: string; range?: string; status: number }[] = [];
      vi.stubGlobal("fetch", fixtureFetch(log));
      const map = fakeMap(12, AREA);
      const onData = vi.fn();
      const onHint = vi.fn();
      const onTooDense = vi.fn();
      const loader = new FlatGeobufLoader(map as never, "/points.fgb", loadModeOf({ load: { mode: "viewport", maxFeatures: 50 } }), {
        onData,
        onError: vi.fn(),
        onHint,
        onTooDense,
      });
      await loader.start();
      expect(onData.mock.calls.at(-1)![0].features).toHaveLength(0);
      expect(onTooDense).toHaveBeenLastCalledWith(true);
      expect(onHint).toHaveBeenCalledTimes(1);
      expect(onHint.mock.calls[0]![0]).toMatch(/has about 4\d\d features in view, more than one read takes \(`maxFeatures`: 50\)/);
      expect(onHint.mock.calls[0]![0]).toContain("raise `maxFeatures` to 10000 under `load:` (about 2.5 GB of browser memory");
      // The PMTiles route, through GeoParquet; no overview file for a FlatGeobuf (U5, R12).
      const dense = onHint.mock.calls[0]![0] as string;
      expect(dense).toContain(
        "convert it to PMTiles: `uvx --from geoparquet-io==1.7.0 gpio convert geoparquet points.fgb points.parquet`, then " +
          "`uv run --with tylertoo==0.8.0 python -c \"import tylertoo as t; t.overview('points.parquet', 'points-ov.parquet'"
      );
      expect(dense).not.toContain("overview file");
      expect(dense).toContain(
        "More: https://docs.maplibre-yaml.org/guides/flatgeobuf/#large-files and https://docs.maplibre-yaml.org/guides/large-data/#which-format"
      );
      expect(onHint.mock.calls[0]![1]).toBeTruthy();
      // Only the probe, the header and the index were fetched: no features.
      const fetched = log.reduce((sum, r) => {
        const m = /bytes=(\d+)-(\d+)/.exec(r.range ?? "");
        return sum + (m ? Number(m[2]) - Number(m[1]) + 1 : 0);
      }, 0);
      expect(fetched).toBeLessThan(fixture("points.fgb").length / 2);

      // Still too dense after a pan: no new hint, no new empty delivery.
      const deliveries = onData.mock.calls.length;
      map.bounds = [10.05, 42.0, 10.4, 42.3];
      map.moveend();
      await vi.advanceTimersByTimeAsync(300);
      expect(onHint).toHaveBeenCalledTimes(1);
      expect(onData.mock.calls.length).toBe(deliveries);

      // Zoomed in to a view that fits: read, and the reader's line goes away.
      map.zoom = 14;
      map.bounds = [10.0, 42.0, 10.05, 42.04];
      map.moveend();
      await vi.advanceTimersByTimeAsync(300);
      await vi.waitFor(() => expect(onData.mock.calls.at(-1)![0].features.length).toBeGreaterThan(0));
      expect(onData.mock.calls.at(-1)![0].features.length).toBeLessThanOrEqual(50);
      expect(onTooDense).toHaveBeenLastCalledWith(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("the default budget lets an ordinary view through", async () => {
    vi.stubGlobal("fetch", fixtureFetch());
    const onData = vi.fn();
    const onTooDense = vi.fn();
    const loader = new FlatGeobufLoader(fakeMap(12, AREA) as never, "/points.fgb", loadModeOf({ load: "viewport" }), {
      onData,
      onError: vi.fn(),
      onTooDense,
    });
    await loader.start();
    expect(onData.mock.calls.at(-1)![0].features).toHaveLength(400);
    expect(onTooDense).not.toHaveBeenCalled();
  });
});

describe("the per-view estimate on a malformed index header (ml-cnv.31)", () => {
  it("clamps the node size as the library does: 1 no longer loops until the tab runs out of memory", async () => {
    const log: { url: string; range?: string; status: number }[] = [];
    vi.stubGlobal("fetch", fixtureFetch(log));
    const one = await readIndexLevel("/points.fgb", { featuresCount: 400, indexed: true, nodeSize: 1 });
    expect(Number.isFinite(one([9, 41, 11, 43]))).toBe(true);
    const huge = await readIndexLevel("/points.fgb", { featuresCount: 400, indexed: true, nodeSize: 1_000_000 });
    expect(Number.isFinite(huge([9, 41, 11, 43]))).toBe(true);
    // Every read stays inside the file, and small.
    for (const r of log) expect(r.status).toBe(206);
  }, 5_000);

  it("no features: nothing in any view, nothing fetched", async () => {
    const log: { url: string; status: number }[] = [];
    vi.stubGlobal("fetch", fixtureFetch(log));
    const none = await readIndexLevel("/points.fgb", { featuresCount: 0, indexed: true, nodeSize: 16 });
    expect(none([9, 41, 11, 43])).toBe(0);
    expect(log).toEqual([]);
  });

  it("a node size readers reject is refused in plain words, not read", () => {
    expect([0, 1, 1.5, 65536].map(validNodeSize)).toEqual([false, false, false, false]);
    expect([2, 16, 65535].map(validNodeSize)).toEqual([true, true, true]);
  });
});

describe("the dense-view hint offers a raise only while the view stays usable (PR #206 verification)", () => {
  const AREA: [number, number, number, number] = [10.0, 42.0, 10.4, 42.3];
  async function hintFor(estimate: number): Promise<string> {
    vi.stubGlobal("fetch", fixtureFetch());
    const onHint = vi.fn();
    const loader = new FlatGeobufLoader(fakeMap(12, AREA) as never, "/points.fgb", loadModeOf({ load: "viewport" }), {
      onData: vi.fn(),
      onError: vi.fn(),
      onHint,
    });
    (loader as unknown as { estimate: () => number }).estimate = () => estimate;
    await loader.start();
    return onHint.mock.calls[0]![0] as string;
  }

  it("a citywide view (856,606): no raise — 800,000 by view ran at 6 fps on 5.1 GB", async () => {
    const hint = await hintFor(856_606);
    expect(hint).not.toContain("raise");
    expect(hint).toContain("That is too many to draw at once in a browser.");
    expect(hint).toContain("convert it to PMTiles");
  });

  it("a view just over the budget (180,000): the raise, with its cost", async () => {
    const hint = await hintFor(180_000);
    expect(hint).toContain(
      "To draw this view, raise `maxFeatures` to 190000 under `load:` (about 3.5 GB of browser memory for parcel-like polygons, less for points)."
    );
  });
});

describe("zoomThatFits: where fitTo opens a source read by view (PR #206 verification)", () => {
  it("the outermost quarter zoom whose view of the map's size fits maxFeatures, never below minzoom", async () => {
    vi.stubGlobal("fetch", fixtureFetch());
    const AREA: [number, number, number, number] = [10.0, 42.0, 10.4, 42.3];
    const loader = new FlatGeobufLoader(fakeMap(14, [10.19, 42.14, 10.21, 42.16]) as never, "/points.fgb", loadModeOf({ load: { mode: "viewport", minzoom: 8, maxFeatures: 60 } }), {
      onData: vi.fn(),
      onError: vi.fn(),
    });
    await loader.start();
    const center: [number, number] = [10.2, 42.15];
    const zoom = loader.zoomThatFits(center, 8, 600, 400)!;
    // At that zoom the view holds at most 60 of the 400 points; a quarter zoom out, more.
    const count = (z: number) => {
      const [w, s, e, n] = viewAround(center, z, 600, 400);
      return pointCoords.filter(([x, y]) => x >= w && x <= e && y >= s && y <= n).length;
    };
    expect(zoom).toBeGreaterThan(8);
    expect(count(zoom)).toBeLessThanOrEqual(60);
    expect(count(zoom - 0.25)).toBeGreaterThan(40);
    expect(loader.zoomThatFits(center, 15, 600, 400)).toBe(15);
    void AREA;
  });

  /** The fixture's point coordinates. */
  let pointCoords: [number, number][] = [];
  beforeEach(async () => {
    pointCoords = (await decodeBytes(fixture("points.fgb"), "points.fgb")).features.map(
      (f) => (f.geometry as { coordinates: [number, number] }).coordinates
    );
  });
});

describe("hint nits (ml-cnv.35)", () => {
  it("the 10–50 MB note gives the index command only to a file without one", async () => {
    vi.stubGlobal("fetch", fixtureFetch());
    const limits = { warn: 1_000, max: 1e8 };
    await loadFlatGeobufWhole("/points.fgb", { limits });
    await loadFlatGeobufWhole("/points-noindex.fgb", { limits });
    const [indexed, plain] = (console.warn as unknown as { mock: { calls: string[][] } }).mock.calls.map((c) => c[0]);
    expect(indexed).toContain('add "load: viewport" (it has a spatial index');
    expect(indexed).not.toContain("ogr2ogr");
    expect(plain).toContain("give it a spatial index (\"ogr2ogr -f FlatGeobuf -lco SPATIAL_INDEX=YES points-noindex-indexed.fgb points-noindex.fgb\")");
  });

  it("below minzoom, 'lower minzoom' only when this view would then be read", async () => {
    const AREA: [number, number, number, number] = [10.0, 42.0, 10.4, 42.3];
    vi.stubGlobal("fetch", fixtureFetch());
    const run = async (maxFeatures: number) => {
      (console.info as unknown as { mockClear(): void }).mockClear();
      await new FlatGeobufLoader(fakeMap(9.5, AREA) as never, "/points.fgb", loadModeOf({ load: { mode: "viewport", minzoom: 11, maxFeatures } }), {
        onData: vi.fn(),
        onError: vi.fn(),
      }).start();
      return (console.info as unknown as { mock: { calls: string[][] } }).mock.calls[0]![0];
    };
    expect(await run(1000)).toContain('To read it from here, lower "minzoom" to 9 under "load:"');
    const dense = await run(50);
    expect(dense).toContain("Further out its views hold more than \"maxFeatures\", so a lower \"minzoom\" wouldn't draw it");
    expect(dense).not.toContain("lower \"minzoom\" to");
  });
});

describe("reprojection: a projected file is drawn in longitude/latitude (ml-cnv.8 U3)", () => {
  const AREA: [number, number, number, number] = [10.0, 42.0, 10.4, 42.3];
  const VIEW: [number, number, number, number] = [10.0, 42.0, 10.1, 42.08];

  /** The lon/lat twin's points, `[x, y]` by `id`. */
  async function twinPoints(): Promise<Map<number, [number, number]>> {
    const fc = await decodeBytes(fixture("points.fgb"), "points.fgb");
    return new Map(
      fc.features.map((f) => [Number(f.properties!["id"]), (f.geometry as { coordinates: [number, number] }).coordinates])
    );
  }

  it("a UTM file read whole coincides with its lon/lat twin", async () => {
    const fc = await decodeBytes(fixture("points-32632.fgb"), "points-32632.fgb");
    // The index orders features along a curve in each file's own CRS: match by id.
    const byId = (c: typeof fc) => ({
      ...c,
      features: [...c.features].sort((a, b) => Number(a.properties!["id"]) - Number(b.properties!["id"])),
    });
    expectSameCoordinates(byId(fc), byId(await decodeBytes(fixture("points.fgb"), "points.fgb")));
  });

  it("a header carrying only its WKT (no authority code) is read by its WKT", async () => {
    const fc = await decodeBytes(fixture("districts-tmerc-wkt.fgb"), "districts-tmerc-wkt.fgb");
    expectSameCoordinates(fc, await decodeBytes(fixture("districts.fgb"), "districts.fgb"));
  });

  it("a code the bundled table doesn't hold is refused, naming the code (AE5)", async () => {
    const error = await decodeBytes(fixture("districts-unknown-crs.fgb"), "districts-unknown-crs.fgb").catch((e) => e);
    expect(isFormatError(error) && error.failure).toMatchObject({ code: "crs", format: "flatgeobuf", crs: "EPSG:3400" });
    expect((error as Error).message).toContain("EPSG:3400");
  });

  it("the Node decoder (mlym emit) reprojects too", async () => {
    const fc = await decodeFlatGeobuf(fixture("districts-3857.fgb"), "districts-3857.fgb");
    expectSameCoordinates(fc, await decodeBytes(fixture("districts.fgb"), "districts.fgb"));
  });

  it("load: all streams the file and reprojects it, with one console note naming the CRS", async () => {
    vi.stubGlobal("fetch", fixtureFetch());
    const onData = vi.fn();
    const onError = vi.fn();
    const loader = new FlatGeobufLoader(fakeMap(12, AREA) as never, "/districts-3857.fgb", loadModeOf({}), { onData, onError });
    await loader.start();
    expect(onError).not.toHaveBeenCalled();
    expectSameCoordinates(onData.mock.calls[0]![0], await decodeBytes(fixture("districts.fgb"), "districts.fgb"));
    const notes = [...vi.mocked(console.info).mock.calls, ...vi.mocked(console.warn).mock.calls]
      .map((c) => String(c[0]))
      .filter((m) => m.includes("/districts-3857.fgb") && m.includes("EPSG:3857"));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain("reprojecting it in the browser");
  });

  it("load: viewport reads through the R-tree in the file's CRS: only the features in view", async () => {
    const log: { url: string; range?: string; status: number }[] = [];
    vi.stubGlobal("fetch", fixtureFetch(log));
    const onData = vi.fn();
    const onError = vi.fn();
    const loader = new FlatGeobufLoader(fakeMap(12, VIEW) as never, "/points-32632.fgb", loadModeOf({ load: "viewport" }), {
      onData,
      onError,
    });
    await loader.start();
    expect(onError).not.toHaveBeenCalled();
    expect(loader.readsByView).toBe(true);
    const fc = onData.mock.calls.at(-1)![0];
    const twin = await twinPoints();
    const inView = [...twin].filter(([, [x, y]]) => x >= VIEW[0] && x <= VIEW[2] && y >= VIEW[1] && y <= VIEW[3]);
    expect(inView.length).toBeGreaterThan(0);
    // Every point in view is read (the view, densified into the file's CRS,
    // and padded, covers it), and few beyond it.
    const read = new Map<number, [number, number]>(
      fc.features.map((f: { properties: { id: number }; geometry: { coordinates: [number, number] } }) => [
        f.properties.id,
        f.geometry.coordinates,
      ])
    );
    for (const [id, [x, y]] of inView) {
      expect(read.get(id)?.[0]).toBeCloseTo(x, 6);
      expect(read.get(id)?.[1]).toBeCloseTo(y, 6);
    }
    expect(read.size).toBeLessThan(inView.length * 2);
    expect(log.every((r) => r.status === 206)).toBe(true);
    // fitTo frames the whole file: its header extent, in longitude/latitude.
    const [[w, s], [e, n]] = loader.extent!;
    expect(w).toBeCloseTo(10.0, 1);
    expect(s).toBeCloseTo(42.0, 1);
    expect(e).toBeCloseTo(10.4, 1);
    expect(n).toBeCloseTo(42.3, 1);
  });

  it("the per-view estimate compares the index with the view in the file's CRS", async () => {
    vi.stubGlobal("fetch", fixtureFetch());
    const onData = vi.fn();
    const onTooDense = vi.fn();
    const loader = new FlatGeobufLoader(fakeMap(12, AREA) as never, "/points-32632.fgb", loadModeOf({ load: { mode: "viewport", maxFeatures: 50 } }), {
      onData,
      onError: vi.fn(),
      onTooDense,
    });
    await loader.start();
    // The whole area holds all 400 points: over the 50 budget, so not read.
    expect(onTooDense).toHaveBeenLastCalledWith(true);
    expect(onData.mock.calls.at(-1)![0].features).toHaveLength(0);
  });

  it("the header-only probe reads no features of a projected file", async () => {
    const log: { url: string; range?: string; status: number }[] = [];
    vi.stubGlobal("fetch", fixtureFetch(log));
    const fc = await readBbox("/points-32632.fgb", HEADER_ONLY);
    expect(fc!.features).toHaveLength(0);
    const fetched = log.reduce((sum, r) => {
      const m = /bytes=(\d+)-(\d+)/.exec(r.range ?? "");
      return sum + (m ? Number(m[2]) - Number(m[1]) + 1 : 0);
    }, 0);
    expect(fetched).toBeLessThan(fixture("points-32632.fgb").length / 2);
  });

  it("a read by view started before the projection chunk arrives reads again, in the file's CRS, once it has", async () => {
    // A fresh host: nothing loaded through it yet.
    const getDecoder = vi.fn(cloudHost.getDecoder);
    useHost({ ...cloudHost, getDecoder } as typeof cloudHost);
    try {
      vi.stubGlobal("fetch", fixtureFetch());
      const fc = await readBbox("/points-32632.fgb", VIEW);
      const twin = await twinPoints();
      const inView = [...twin].filter(([, [x, y]]) => x >= VIEW[0] && x <= VIEW[2] && y >= VIEW[1] && y <= VIEW[3]);
      const ids = new Set(fc!.features.map((f) => Number(f.properties!["id"])));
      for (const [id] of inView) expect(ids.has(id)).toBe(true);
      expect(ids.size).toBeLessThan(inView.length * 2);
      expect(getDecoder.mock.calls.filter(([name]) => name === "proj")).toHaveLength(1);
    } finally {
      useHost(cloudHost);
    }
  });

  it("a lon/lat file never requests the projection chunk", async () => {
    const spy = vi.spyOn(cloudHost, "getDecoder");
    vi.stubGlobal("fetch", fixtureFetch());
    await decodeBytes(fixture("districts.fgb"), "districts.fgb");
    await readBbox("/points.fgb", VIEW);
    const loader = new FlatGeobufLoader(fakeMap(12, VIEW) as never, "/points.fgb", loadModeOf({ load: "viewport" }), {
      onData: vi.fn(),
      onError: vi.fn(),
    });
    await loader.start();
    expect(spy.mock.calls.filter(([name]) => name === "proj")).toHaveLength(0);
  });

  it("the facts name the CRS and whether it can be reprojected (for mlym prepare)", async () => {
    const buffer = (name: string) => {
      const bytes = fixture(name);
      return { byteLength: bytes.length, slice: async (a: number, b?: number) => bytes.slice(a, b).buffer };
    };
    expect(await headerFacts(buffer("districts-3857.fgb"), "districts-3857.fgb")).toMatchObject({
      crs: "EPSG:3857",
      lonLat: false,
      reprojectable: true,
    });
    expect(await headerFacts(buffer("districts-unknown-crs.fgb"), "districts-unknown-crs.fgb")).toMatchObject({
      crs: "EPSG:3400",
      lonLat: false,
      reprojectable: false,
    });
    expect(await headerFacts(buffer("districts.fgb"), "districts.fgb")).toMatchObject({ lonLat: true, reprojectable: false });
  });
});

describe("reprojection: what the header says, and doesn't (review fixes)", () => {
  /** scripts/fixtures/reprojection-edge.py */
  const edge = (name: string) =>
    new Uint8Array(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../fixtures/reprojection", name)));
  const refusal = (promise: Promise<unknown>) => promise.then(() => undefined, (error: unknown) => error);

  it("a header that says EPSG:4326 over coordinates in metres: mislabelled, not \"no definition\"", async () => {
    const error = await refusal(decodeBytes(edge("mislabelled-4326.fgb"), "mislabelled-4326.fgb"));
    expect(isFormatError(error) && error.failure).toMatchObject({ code: "crs", crs: "EPSG:4326", mislabelled: true });
    expect((error as Error).message).toBe(
      "`mislabelled-4326.fgb` declares EPSG:4326, but its coordinates run past ±180/±90; set its real CRS: " +
        "`ogr2ogr -a_srs EPSG:xxxx out.fgb mislabelled-4326.fgb`."
    );
  });

  it("a projected WKT with no code and no envelope is reprojected, not drawn as degrees", async () => {
    const fc = await decodeBytes(edge("tmerc-wkt-noindex.fgb"), "tmerc-wkt-noindex.fgb");
    const points = positions(fc);
    expect(points).toHaveLength(3);
    expect(points[0]![0]).toBeCloseTo(10.1, 6);
    expect(points[0]![1]).toBeCloseTo(42.1, 6);
  });

  it("a definition in a projection method this build doesn't include (Cassini) names the method", async () => {
    const error = await refusal(decodeBytes(edge("cassini-30200.fgb"), "cassini-30200.fgb"));
    expect(isFormatError(error) && error.failure).toMatchObject({ code: "crs", crs: "EPSG:30200", method: expect.stringMatching(/cassini/i) });
    expect((error as Error).message).toContain("which uses a projection method maplibre-yaml doesn't include (");
  });

  it("a feature with no finite image is left out, with one console note per file in the browser (none for mlym emit)", async () => {
    const node = await decodeBytes(edge("offworld-32618.fgb"), "offworld-32618.fgb");
    expect(node.features.map((f) => f.properties!["id"]).sort()).toEqual([1, 3]);
    expect(vi.mocked(console.warn).mock.calls.filter(([m]) => String(m).includes("left out"))).toHaveLength(0);
    for (let i = 0; i < 2; i++) {
      const fc = await decodeStream({ response: new Response(edge("offworld-32618.fgb")) } as never, "/offworld-32618.fgb");
      expect(fc!.features).toHaveLength(2);
      for (const [x, y] of positions(fc!)) expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
    }
    const notes = vi.mocked(console.warn).mock.calls.filter(([m]) => String(m).includes("left out"));
    expect(notes).toHaveLength(1);
    expect(notes[0]![0]).toContain("1 feature has coordinates outside where EPSG:32618 is defined, so it was left out.");
  });

  it("the projection chunk failing to download is the FlatGeobuf reader's notice, not \"the proj reader\"", async () => {
    const getDecoder = ((name: string) =>
      name === "proj"
        ? Promise.reject(cloudHost.formatError({ code: "chunk", format: "proj" as never, url: "chunks/proj.js", detail: "Failed to fetch" }))
        : cloudHost.getDecoder(name as never)) as typeof cloudHost.getDecoder;
    useHost({ ...cloudHost, getDecoder });
    try {
      const error = await refusal(decodeBytes(fixture("points-32632.fgb"), "points-32632.fgb"));
      expect(isFormatError(error) && error.failure).toMatchObject({ code: "chunk", format: "flatgeobuf", url: "chunks/proj.js" });
      expect((error as Error).message).toMatch(/^The FlatGeobuf reader \(`chunks\/proj\.js`\) couldn't be downloaded/);
    } finally {
      useHost(cloudHost);
    }
  });
});
