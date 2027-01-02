// @vitest-environment node
/**
 * @file Core's reader through the plugin slot (ml-0vdf.9 U3): the registration, the slot's choice, and the formats reader over a strict local server
 *
 * @description
 * The reader reaches the network only through the transport it is built on,
 * so every test here reads through the runtime transport against one local
 * HTTP server over the gallery fixtures (no network), as strict as the
 * static hosts the readers exist for: an inverted range is a 416, and the
 * `gzip-copy` mode is jsDelivr's Cloudflare leg, whose range replies are cut
 * from a compressed copy without saying so while its `HEAD` and whole-file
 * replies declare the encoding. The node environment: Node's `fetch`
 * refuses jsdom's `AbortSignal`, and the transport is given its base URL.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import type { AddressInfo } from "node:net";
import { CORE_READER, CORE_VERSION, formatsReader, hostReader } from "../../src/formats/register-reader";
import { gridHostFrom } from "../../src/formats/cloud-readers";
import * as entry from "../../src/index";
import { plugin, registerPlugin, resetPluginsForTests, READER_PROTOCOL, type Registered } from "../../src/plugins";
import { createRuntimeTransport } from "../../src/renderer/transport";
import { FormatError } from "../../src/formats/errors";
import { decodeFlatGeobuf } from "../../src/renderer/cloud-sources";
import type { CapabilityPolicy } from "../../src/capabilities";
import type { Reader, ReaderPlugin, Transport } from "../../src/formats/reader";

const HERE = dirname(fileURLToPath(import.meta.url));
const ASSETS = join(HERE, "../../../../docs/public/gallery-assets");
const GRIDS = join(HERE, "../../../../examples/verification/null-earth/data");
const bytesOf = (rel: string) => readFileSync(join(ASSETS, rel));

type Mode = "ranges" | "gzip-copy" | "not-found" | "no-range";
let server: Server;
let origin = "";
const requests: { method: string; path: string; range?: string }[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const mode = (url.searchParams.get("mode") ?? "ranges") as Mode;
    const range = req.headers.range;
    requests.push({ method: req.method ?? "GET", path: url.pathname, ...(range ? { range } : {}) });
    const path = decodeURIComponent(url.pathname);
    let body: Buffer;
    try {
      if (mode === "not-found") throw new Error("not found");
      body = readFileSync(path.startsWith("/grids/") ? join(GRIDS, normalize(path.slice(7))) : join(ASSETS, normalize(path)));
    } catch {
      res.writeHead(404, { "content-type": "text/plain" }).end("not found");
      return;
    }
    const size = body.byteLength;
    // `no-range`: ignores `Range:`, as `python -m http.server` does.
    const m = mode === "no-range" ? null : /^bytes=(\d*)-(\d*)$/.exec(range ?? "");
    if (!m) {
      if (mode === "gzip-copy") {
        // The whole file, declared compressed: the platform decodes it.
        const gz = gzipSync(body);
        res.writeHead(200, { "content-encoding": "gzip", "content-length": gz.byteLength });
        res.end(req.method === "HEAD" ? undefined : gz);
        return;
      }
      res.writeHead(200, { "content-length": size });
      res.end(req.method === "HEAD" ? undefined : body);
      return;
    }
    let start: number;
    let end: number;
    if (m[1] === "") {
      start = Math.max(size - Number(m[2]), 0);
      end = size - 1;
    } else {
      start = Number(m[1]);
      end = Math.min(m[2] === "" ? size - 1 : Number(m[2]), size - 1);
      if (end < start) {
        res.writeHead(416, { "content-range": `bytes */${size}` }).end();
        return;
      }
    }
    // A part cut from a compressed copy, undeclared: the right length, the wrong bytes.
    const part = mode === "gzip-copy" ? Buffer.alloc(end - start + 1, 0x8b) : body.subarray(start, end + 1);
    res.writeHead(206, { "content-range": `bytes ${start}-${end}/${size}`, "content-length": end - start + 1 });
    res.end(part);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  requests.length = 0;
});

const at = (rel: string, mode: Mode = "ranges") => `${origin}/${rel}${mode === "ranges" ? "" : `?mode=${mode}`}`;
const policy = (allowedOrigins: string[]): CapabilityPolicy => ({ trust: "untrusted", allowedOrigins }) as CapabilityPolicy;
const transport = () => createRuntimeTransport({ baseUrl: `${origin}/` });
const reader = (t: Transport = transport()): Reader => formatsReader.createReader(t);

/** The failure a reader rejected with. */
async function failureOf(promise: Promise<unknown>) {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e
  );
  expect(error).toBeInstanceOf(FormatError);
  return (error as FormatError).failure;
}

describe("core's reader in the plugin slot", () => {
  it("is registered once core loads: the `reader` kind at READER_PROTOCOL, under core's name", () => {
    const registered = plugin<ReaderPlugin>("reader");
    expect(registered).toMatchObject({ kind: "reader", protocol: READER_PROTOCOL, name: CORE_READER, documentVersions: { min: 1 } });
    expect(registered?.impl).toBe(formatsReader);
  });

  it("carries core's package.json version (the build's define, ml-0vdf.12)", () => {
    const { version } = JSON.parse(readFileSync(join(HERE, "../../package.json"), "utf8")) as { version: string };
    expect(CORE_VERSION).toBe(version);
    expect(plugin("reader")?.version).toBe(version);
  });

  describe("with the slot emptied", () => {
    let error: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
      resetPluginsForTests();
      error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    });
    afterEach(() => {
      error.mockRestore();
      resetPluginsForTests();
      registerPlugin({ kind: "reader", protocol: READER_PROTOCOL, name: CORE_READER, version: CORE_VERSION, documentVersions: { min: 1 }, impl: formatsReader });
    });

    const foreign = (name: string, protocol = READER_PROTOCOL) => {
      const made: Reader = { probe: vi.fn(), readFeatures: vi.fn(), resolveStac: vi.fn(), decodeGrid: vi.fn() } as unknown as Reader;
      const impl: ReaderPlugin = { createReader: vi.fn(() => made) };
      const entry: Registered<ReaderPlugin> = { kind: "reader", protocol, name, version: "9.9.9", documentVersions: { min: 1 }, impl };
      return { entry, impl, made };
    };

    it("refuses a `reader` registration outside the protocol core speaks", () => {
      expect(registerPlugin(foreign("maplibre-gl-readers", READER_PROTOCOL + 1).entry)).toBe(false);
      expect(plugin("reader")).toBeUndefined();
    });

    it("builds with another package's reader when it was registered first, with the host's transport and options", () => {
      const { entry, impl, made } = foreign("maplibre-gl-readers");
      expect(registerPlugin(entry)).toBe(true);
      const t = transport();
      const options = { limits: { grid: { bytes: 7 } } };
      expect(hostReader(t, options)).toBe(made);
      expect(impl.createReader).toHaveBeenCalledWith(t, options);
    });

    it("builds with its own copy when another core bundle on the page registered first (its errors are that bundle's classes)", () => {
      const { entry, impl } = foreign(CORE_READER);
      registerPlugin(entry);
      const built = hostReader(transport());
      expect(impl.createReader).not.toHaveBeenCalled();
      expect(typeof built.probe).toBe("function");
    });

    it("builds with its own copy when the slot holds no reader", () => {
      expect(plugin("reader")).toBeUndefined();
      expect(typeof hostReader(transport()).decodeGrid).toBe("function");
    });
  });
});

describe("probe: a file's header through Transport.open", () => {
  it("FlatGeobuf: the header's facts, its CRS and columns, from the one tail read a small file needs", async () => {
    const probe = await reader().probe(at("cloud-native/districts.fgb"));
    expect(probe).toMatchObject({ format: "flatgeobuf", size: bytesOf("cloud-native/districts.fgb").byteLength, crs: "EPSG:4326" });
    expect(probe.columns?.length).toBeGreaterThan(0);
    expect(probe.header).toMatchObject({ format: "flatgeobuf", columns: probe.columns });
    expect(requests).toHaveLength(1);
  });

  it("GeoParquet: the footer's facts, from the one tail read a small file needs", async () => {
    const probe = await reader().probe(at("cloud-native/districts.parquet"));
    expect(probe).toMatchObject({ format: "geoparquet", size: bytesOf("cloud-native/districts.parquet").byteLength });
    expect(probe.columns?.length).toBeGreaterThan(0);
    expect(probe.header).toMatchObject({ format: "geoparquet" });
    expect(requests).toHaveLength(1);
  });

  it("COG: the TIFF header and its CRS, from the tail and one range read at the start", async () => {
    const probe = await reader().probe(at("cloud-native/elevation-32632.cog.tif"));
    expect(probe).toMatchObject({ format: "cog", crs: "EPSG:32632" });
    expect(probe.header).toMatchObject({ width: expect.any(Number), height: expect.any(Number) });
    expect(requests.map((r) => r.range)).toEqual(["bytes=-65536"]);
  });

  it("PMTiles: the header and the tile encoding it names", async () => {
    const probe = await reader().probe(at("cloud-native/districts.pmtiles"));
    expect(probe).toMatchObject({ format: "pmtiles", size: bytesOf("cloud-native/districts.pmtiles").byteLength, encoding: "mvt" });
    expect(probe.header).toMatchObject({ tileType: 1 });
  });

  it("the format comes from the hint when the URL names none", async () => {
    const probe = await reader().probe(at("cloud-native/districts.fgb"), { format: "flatgeobuf" });
    expect(probe.format).toBe("flatgeobuf");
  });

  it("a file that isn't the format is `not-format`; an error status is `http` with the status", async () => {
    expect(await failureOf(reader().probe(at("cloud-native/districts.parquet"), { format: "flatgeobuf" }))).toMatchObject({ code: "not-format", format: "flatgeobuf" });
    expect(await failureOf(reader().probe(at("cloud-native/districts.fgb", "not-found")))).toMatchObject({ code: "http", status: 404, format: "flatgeobuf" });
  });

  it("a host whose range replies are a compressed copy: the wrong magic, the HEAD, then one whole read the platform decodes (#363's U3 item)", async () => {
    const probe = await reader().probe(at("cloud-native/districts.fgb", "gzip-copy"));
    expect(probe).toMatchObject({ format: "flatgeobuf", size: bytesOf("cloud-native/districts.fgb").byteLength, crs: "EPSG:4326" });
    expect(requests.map((r) => `${r.method} ${r.range ?? "whole"}`)).toEqual(["GET bytes=-65536", "HEAD whole", "GET whole"]);
  });

  it("without `rangesUnreadable` the transport gives no retry: the bytes are reported as not the format", async () => {
    const { rangesUnreadable: _, ...plain } = transport();
    expect(await failureOf(reader(plain).probe(at("cloud-native/districts.fgb", "gzip-copy")))).toMatchObject({ code: "not-format" });
    expect(requests.map((r) => r.method)).toEqual(["GET"]);
  });

  it("a host that ignores ranges: the tail read finds no ranges, then one whole read under the cap", async () => {
    const probe = await reader().probe(at("cloud-native/elevation.cog.tif", "no-range"));
    expect(probe).toMatchObject({ format: "cog", size: bytesOf("cloud-native/elevation.cog.tif").byteLength });
    expect(requests.map((r) => `${r.method} ${r.range ?? "whole"}`)).toEqual(["GET bytes=-65536", "GET whole"]);
  });

  it("over the read cap, the whole-read fallbacks say why ranges failed, with the size", async () => {
    const capped = formatsReader.createReader(transport(), { limits: { read: { max: 1000 } } });
    expect(await failureOf(capped.probe(at("cloud-native/elevation.cog.tif", "no-range")))).toMatchObject({ code: "no-range", format: "cog" });
    expect(await failureOf(capped.probe(at("cloud-native/districts.fgb", "gzip-copy")))).toMatchObject({ code: "encoded-range", format: "flatgeobuf" });
  });

  it("a transport whose rangesUnreadable rejects gets no retry: the bytes are reported as not the format", async () => {
    const t = { ...transport(), rangesUnreadable: () => Promise.reject(new Error("HEAD failed")) };
    expect(await failureOf(reader(t).probe(at("cloud-native/districts.fgb", "gzip-copy")))).toMatchObject({ code: "not-format" });
  });

  it("a URL the policy refuses is refused before any request", async () => {
    const refused = createRuntimeTransport({ baseUrl: `${origin}/`, capabilities: () => policy(["https://elsewhere.org"]) });
    await expect(reader(refused).probe(at("cloud-native/districts.fgb"))).rejects.toMatchObject({ name: "OriginRefused" });
    expect(requests).toHaveLength(0);
  });
});

describe("readFeatures: a FlatGeobuf or GeoParquet file whole, under the byte cap", () => {
  it("FlatGeobuf: the same features as decoding the file's bytes", async () => {
    const data = await reader().readFeatures(at("cloud-native/districts.fgb"));
    const expected = await decodeFlatGeobuf(new Uint8Array(bytesOf("cloud-native/districts.fgb")), "districts.fgb");
    expect(data.features).toHaveLength(expected.features.length);
    expect(data.features[0]?.properties).toEqual(expected.features[0]?.properties);
    expect(requests).toHaveLength(1);
  });

  it("GeoParquet: the columns asked for", async () => {
    const all = await reader().readFeatures(at("cloud-native/districts.parquet"));
    const name = Object.keys(all.features[0]?.properties ?? {})[0]!;
    const some = await reader().readFeatures(at("cloud-native/districts.parquet"), { columns: [name] });
    expect(some.features).toHaveLength(all.features.length);
    expect(Object.keys(some.features[0]?.properties ?? {})).toEqual([name]);
  });

  it("a file over the cap is `too-large`, with the cap; by view and a tile format are not what a Reader reads", async () => {
    expect(await failureOf(reader().readFeatures(at("cloud-native/districts.fgb"), { limits: { max: 1000 } }))).toMatchObject({
      code: "too-large",
      limits: { bytes: 1000 },
      sizeIsFile: true,
    });
    expect(await failureOf(reader().readFeatures(at("cloud-native/districts.fgb"), { byView: [0, 0, 1, 1] }))).toMatchObject({ code: "read" });
    expect(await failureOf(reader().readFeatures(at("cloud-native/districts.pmtiles")))).toMatchObject({ code: "unsupported", format: "pmtiles" });
  });
});

describe("decodeGrid and resolveStac: the chunks' hosts built from the transport", () => {
  const geometry = { nx: 360, ny: 181, lo1: -180, la1: 90, dx: 1, dy: 1 };
  const wind = { encoding: "rg-uv", range: [-40, 40], grid: geometry, units: "m/s", nodata: { channel: "b", below: 128 } } as const;

  it("decodeGrid reads the file whole through the transport, under the reader's byte cap", async () => {
    const t = transport();
    const fetchWhole = vi.spyOn(t, "fetchWhole");
    const url = at("grids/2026111400-f000-wind-10m.png");
    const field = await formatsReader.createReader(t, { limits: { grid: { bytes: 5_000_000 } } }).decodeGrid(url, { spec: { ...wind, cache: { enabled: false } } as never });
    expect(field).toMatchObject({ kind: "vector", units: "m/s", nx: 360, ny: 181 });
    expect(fetchWhole).toHaveBeenCalledWith(url, expect.objectContaining({ maxBytes: 5_000_000 }));
  });

  it("decodeGrid over the cap is the chunk's `too-large`", async () => {
    const url = at("grids/2026111400-f003-wind-10m.png");
    const failure = await failureOf(formatsReader.createReader(transport(), { limits: { grid: { bytes: 100 } } }).decodeGrid(url, { spec: { ...wind, cache: { enabled: false } } as never }));
    expect(failure).toMatchObject({ code: "too-large", format: "grid", limits: { bytes: 100 } });
  });

  it("resolveStac walks the catalog through the transport, and the policy refuses a hop before it is fetched", async () => {
    const resolution = await reader().resolveStac({ href: at("stac/catalog.json"), collection: "raster/imagery", item: "r1" }, { sourceType: "raster" });
    expect(resolution.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/cloud-native\/.+\.tif$/);
    expect(resolution.format).toBe("cog");
    requests.length = 0;
    const refused = createRuntimeTransport({ baseUrl: `${origin}/`, capabilities: () => policy(["https://elsewhere.org"]) });
    // A URL the walk has not fetched yet: the chunk fetches each document once per page.
    const fresh = `${at("stac/catalog.json")}?walk=2`;
    await expect(reader(refused).resolveStac({ href: fresh, collection: "raster/imagery", item: "r1" }, { sourceType: "raster" })).rejects.toMatchObject({ name: "OriginRefused" });
    expect(requests).toHaveLength(0);
  });
});

describe("the reader's policy against the chunks' page-wide caches", () => {
  const geometry = { nx: 360, ny: 181, lo1: -180, la1: 90, dx: 1, dy: 1 };
  const wind = { encoding: "rg-uv", range: [-40, 40], grid: geometry, units: "m/s", nodata: { channel: "b", below: 128 } } as const;

  it("a catalog the page already fetched is still asked of the reader's policy (the chunk's memo is page-wide)", async () => {
    const href = `${at("stac/catalog.json")}?walk=3`;
    await reader().resolveStac({ href, collection: "raster/imagery", item: "r1" }, { sourceType: "raster" });
    requests.length = 0;
    const refused = createRuntimeTransport({ baseUrl: `${origin}/`, capabilities: () => policy(["https://elsewhere.org"]) });
    await expect(reader(refused).resolveStac({ href, collection: "raster/imagery", item: "r1" }, { sourceType: "raster" })).rejects.toMatchObject({ name: "OriginRefused" });
    expect(requests).toHaveLength(0);
  });

  it("decodeGrid asks the policy before the chunk's page-wide field cache", async () => {
    const refused = createRuntimeTransport({ baseUrl: `${origin}/`, capabilities: () => policy(["https://elsewhere.org"]) });
    await expect(reader(refused).decodeGrid(at("grids/2026111400-f000-wind-10m.png"), { spec: wind as never })).rejects.toMatchObject({ name: "OriginRefused" });
    expect(requests).toHaveLength(0);
  });

  it("the grid host keeps a URL it can't resolve as written (no page, no base)", () => {
    expect(gridHostFrom(createRuntimeTransport()).absoluteUrl("frames/f000.png")).toBe("frames/f000.png");
  });
});

describe("the package entry", () => {
  it("exports the reader interface's values and registers core's reader", () => {
    expect(entry.READER_PROTOCOL).toBe(1);
    expect(entry.FORMAT_FAILURE_CODES).toContain("no-range");
    expect(entry.plugin<ReaderPlugin>("reader")?.name).toBe(CORE_READER);
  });
});

describe("cancelling a read", () => {
  it("readFeatures rejects with the caller's abort, not a format failure", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(reader().readFeatures(at("cloud-native/districts.fgb"), { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("the runtime transport's U3 additions", () => {
  it("no finite cap is no cap", async () => {
    const bytes = await transport().fetchWhole(at("cloud-native/districts.fgb"), { maxBytes: Infinity });
    expect(bytes.byteLength).toBe(bytesOf("cloud-native/districts.fgb").byteLength);
  });

  it("rangesUnreadable: the HEAD says so; a refused URL answers false without a request", async () => {
    expect(await transport().rangesUnreadable!(at("cloud-native/districts.fgb", "gzip-copy"))).toBe(true);
    expect(await transport().rangesUnreadable!(at("cloud-native/districts.fgb"))).toBe(false);
    requests.length = 0;
    const refused = createRuntimeTransport({ baseUrl: `${origin}/`, capabilities: () => policy(["https://elsewhere.org"]) });
    expect(await refused.rangesUnreadable!(at("cloud-native/districts.fgb"))).toBe(false);
    expect(requests).toHaveLength(0);
  });
});
