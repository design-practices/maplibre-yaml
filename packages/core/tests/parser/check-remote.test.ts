// @vitest-environment node
/**
 * @file `checkRemote(document, reader)`, the checked phase of validation (ml-0vdf.9 U4)
 *
 * @description
 * Core's formats reader on the runtime transport, against one local server
 * over the gallery fixtures and the null-earth grids (no network), strict
 * as a static host: an inverted range is a 416. The node environment:
 * Node's `fetch` refuses jsdom's `AbortSignal`.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { formatsReader } from "../../src/formats/register-reader";
import { createRuntimeTransport } from "../../src/renderer/transport";
import { mltNotice } from "../../src/formats/pmtiles";
import { checkRemote, NOT_CHECKED_NO_READER, REMOTE_CHECKS } from "../../src/parser/check-remote";
import * as entry from "../../src/index";
import type { Reader } from "../../src/formats/reader";

const HERE = dirname(fileURLToPath(import.meta.url));
const ASSETS = join(HERE, "../../../../docs/public/gallery-assets");
const GRIDS = join(HERE, "../../../../examples/verification/null-earth/data");

let server: Server;
let origin = "";
const requests: string[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    requests.push(path);
    let body: Buffer;
    try {
      body = readFileSync(path.startsWith("/grids/") ? join(GRIDS, normalize(path.slice(7))) : join(ASSETS, normalize(path)));
    } catch {
      res.writeHead(404, { "content-type": "text/plain" }).end("not found");
      return;
    }
    const size = body.byteLength;
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
    const type = path.endsWith(".json") ? { "content-type": "application/json" } : {};
    if (!m) {
      res.writeHead(200, { ...type, "content-length": size }).end(req.method === "HEAD" ? undefined : body);
      return;
    }
    const start = m[1] === "" ? Math.max(size - Number(m[2]), 0) : Number(m[1]);
    const end = m[1] === "" ? size - 1 : Math.min(m[2] === "" ? size - 1 : Number(m[2]), size - 1);
    if (end < start) {
      res.writeHead(416, { "content-range": `bytes */${size}` }).end();
      return;
    }
    res.writeHead(206, { "content-range": `bytes ${start}-${end}/${size}`, "content-length": end - start + 1 });
    res.end(body.subarray(start, end + 1));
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

const reader = (): Reader => formatsReader.createReader(createRuntimeTransport({ baseUrl: `${origin}/` }));
const at = (rel: string) => `${origin}/${rel}`;

/** A v1 map with these sources (and a layer on each). */
const map = (sources: Record<string, unknown>) => ({
  type: "map",
  id: "m",
  config: { center: [0, 0], zoom: 1 },
  sources,
  layers: Object.keys(sources).map((id) => ({ id: `l-${id}`, type: "fill", source: id })),
});

const geometry = { nx: 360, ny: 181, lo1: -180, la1: 90, dx: 1, dy: 1 };
const wind = { type: "grid", encoding: "rg-uv", range: [-40, 40], grid: geometry, units: "m/s", nodata: { channel: "b", below: 128 } };

describe("checkRemote without a reader", () => {
  it("says once per check, at the first place it would read, that it didn't; nothing else", async () => {
    const doc = map({
      a: { type: "raster", url: "https://x.org/a.cog.tif" },
      b: { type: "raster", url: "https://x.org/b.cog.tif" },
      c: { type: "vector", url: "pmtiles://https://x.org/c.pmtiles" },
      d: { type: "geojson", stac: "https://x.org/collection.json" },
      e: { type: "geojson", stac: "https://x.org/other.json" },
      f: { ...wind, url: "https://x.org/wind.png" },
      g: { type: "geojson", url: "https://x.org/g.parquet", columns: ["name"] },
    });
    expect(await checkRemote(doc, undefined)).toEqual({
      errors: [],
      warnings: [
        { check: "stac", path: "sources.d.stac", message: NOT_CHECKED_NO_READER, kind: "note" },
        { check: "cog", path: "sources.a.url", message: NOT_CHECKED_NO_READER, kind: "note" },
        { check: "pmtiles", path: "sources.c.url", message: NOT_CHECKED_NO_READER, kind: "note" },
        { check: "grid", path: "sources.f.url", message: NOT_CHECKED_NO_READER, kind: "note" },
        { check: "columns", path: "sources.g.columns", message: NOT_CHECKED_NO_READER, kind: "note" },
      ],
    });
    expect(NOT_CHECKED_NO_READER).toBe("not checked: no reader");
  });

  it("is silent for a document with nothing to read, and for checks not selected", async () => {
    expect(await checkRemote(map({ a: { type: "geojson", data: { type: "FeatureCollection", features: [] } } }), undefined)).toEqual({ errors: [], warnings: [] });
    const doc = map({ a: { type: "raster", url: "https://x.org/a.cog.tif" }, d: { type: "geojson", stac: "https://x.org/c.json" } });
    expect((await checkRemote(doc, undefined, { checks: ["stac"] })).warnings.map((w) => w.check)).toEqual(["stac"]);
    expect(await checkRemote(doc, undefined, { checks: [] })).toEqual({ errors: [], warnings: [] });
    expect(await checkRemote("not a document", undefined)).toEqual({ errors: [], warnings: [] });
  });
});

describe("checkRemote with core's reader", () => {
  it("stac: a missing asset is an error at the stac key, in the resolver's words; a good one is quiet", async () => {
    const collection = at("stac/boundaries/districts/collection.json");
    const { errors, warnings } = await checkRemote(
      map({ ok: { type: "geojson", stac: collection }, bad: { type: "geojson", stac: { href: collection, asset: "nope" } } }),
      reader()
    );
    expect(warnings).toEqual([]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ check: "stac", path: "sources.bad.stac" });
    expect(errors[0]!.message).toContain("has no asset `nope`");
  });

  it("stac: format v2 and inline sources are reported where the CLI has always put them", async () => {
    const collection = at("stac/boundaries/districts/collection.json");
    const v2 = {
      type: "map",
      version: 2,
      id: "m",
      runtime: { map: { center: [0, 0], zoom: 1 } },
      style: {
        sources: { a: { type: "geojson", runtime: { stac: { href: collection, asset: "nope" } } } },
        layers: [
          { id: "x", type: "fill", source: "a" },
          { id: "y", type: "fill", source: { type: "geojson", stac: { href: collection, asset: "nope" } } },
        ],
      },
    };
    const { errors } = await checkRemote(v2, reader());
    expect(errors.map((e) => e.path)).toEqual(["style.sources.a.runtime.stac", "style.layers.1.source.stac"]);
  });

  it("cog: a cloud-optimized GeoTIFF is quiet; a plain TIFF and a file that isn't one are reported in the map's words", async () => {
    const { errors, warnings } = await checkRemote(
      map({
        good: { type: "raster", url: `cog://${at("cloud-native/imagery.cog.tif")}` },
        plain: { type: "raster", url: at("cloud-native/imagery-plain.tif") },
        fake: { type: "raster", url: at("cloud-native/not-really.tif") },
      }),
      reader()
    );
    expect(errors).toEqual([
      { check: "cog", path: "sources.fake.url", message: expect.stringContaining("not-really.tif` isn't a Cloud Optimized GeoTIFF (COG) file.") },
    ]);
    expect(warnings).toEqual([
      { check: "cog", path: "sources.plain.url", message: expect.stringContaining("imagery-plain.tif` is a GeoTIFF but not a Cloud Optimized one") },
    ]);
  });

  it("cog: what the header says the map's preflight refuses, by its rule", async () => {
    const withHeader = (header: object): Reader => ({ ...reader(), probe: async () => ({ format: "cog", header, cloudOptimized: true }) });
    const one = async (header: object) => (await checkRemote(map({ a: { type: "raster", url: "https://x.org/a.tif" } }), withHeader(header))).errors;
    // No GeoKeys at all: a plain TIFF.
    expect(await one({ webMercator: false })).toEqual([
      { check: "cog", path: "sources.a.url", message: expect.stringContaining("`https://x.org/a.tif` has no map coordinates (a plain TIFF image, not a GeoTIFF)") },
    ]);
    // Longitude/latitude past ±180/±90: the CRS is wrong.
    expect((await one({ crs: "EPSG:4326", webMercator: false, mislabelled: true }))[0]!.message).toMatch(/EPSG:4326/);
    // A rotated grid can't be projected, whatever its definitions.
    expect(await one({ crs: "EPSG:32632", webMercator: false, definitions: ["EPSG:32632"], rotated: true })).toHaveLength(1);
    // Geographic without an extent, and a user-defined CRS nothing resolves: refused.
    expect(await one({ crs: "EPSG:4326", webMercator: false, geographic: true })).toHaveLength(1);
    expect((await one({ crs: "user-defined", webMercator: false, datum: "WGS 84" }))[0]!.message).toContain("a user-defined projection on WGS 84");
    // What the map draws: Web Mercator, geographic with bounds, a projected file with definitions (the projection chunk's call).
    expect(await one({ crs: "EPSG:3857", webMercator: true })).toEqual([]);
    expect(await one({ crs: "EPSG:3857", webMercator: true, rotated: true })).toEqual([]);
    expect(await one({ crs: "EPSG:4326", webMercator: false, geographic: true, bounds: [0, 0, 1, 1] })).toEqual([]);
    expect(await one({ crs: "EPSG:32632", webMercator: false, definitions: ["EPSG:32632"] })).toEqual([]);
  });

  it("cog: the probe reports a COG's layout as the preflight judges it", async () => {
    expect((await reader().probe(at("cloud-native/imagery.cog.tif"))).cloudOptimized).toBe(true);
    expect((await reader().probe(at("cloud-native/imagery-plain.tif"))).cloudOptimized).toBe(false);
    expect((await reader().probe(at("cloud-native/districts.parquet"))).cloudOptimized).toBeUndefined();
  });

  it("pmtiles: MLT tiles against the map's maplibre-gl version", async () => {
    const url = at("cloud-native/lots-mlt.pmtiles");
    const doc = map({ lots: { type: "vector", url: `pmtiles://${url}` } });
    const old = await checkRemote(doc, reader(), { maplibreVersion: "5.24.0" });
    expect(old.errors).toEqual([]);
    // The map's own notice, word for word (it lives in the reader chunk until U5 moves the wording).
    expect(old.warnings).toEqual([{ check: "pmtiles", path: "sources.lots.url", message: await mltNotice(url, "5.24.0") }]);
    expect(old.warnings[0]!.message).toContain("lots-mlt.pmtiles` holds MLT tiles, which maplibre-gl draws from version 6; this page runs 5.24.0.");

    const belowFloor = await checkRemote(doc, reader(), { maplibreVersion: "6.10.0" });
    expect(belowFloor.warnings).toHaveLength(1);
    expect(belowFloor.warnings[0]).toMatchObject({ check: "pmtiles", kind: "note" });
    expect(belowFloor.warnings[0]!.message).toContain("6.21");

    expect(await checkRemote(doc, reader(), { maplibreVersion: "6.21.0" })).toEqual({ errors: [], warnings: [] });
    expect(await checkRemote(doc, reader())).toEqual({ errors: [], warnings: [] });
    expect(await checkRemote(map({ v: { type: "vector", url: `pmtiles://${at("cloud-native/districts.pmtiles")}` } }), reader(), { maplibreVersion: "5.0.0" })).toEqual({ errors: [], warnings: [] });
  });

  it("pmtiles: a file that isn't an archive is an error at its url", async () => {
    const { errors } = await checkRemote(map({ x: { type: "vector", url: `pmtiles://${at("cloud-native/not-really.pmtiles")}` } }), reader());
    expect(errors).toEqual([{ check: "pmtiles", path: "sources.x.url", message: expect.stringContaining("not-really.pmtiles` isn't a PMTiles file.") }]);
  });

  it("columns: a listed column the GeoParquet file doesn't have is a warning at that entry", async () => {
    const url = at("cloud-native/districts.parquet");
    const v1 = await checkRemote(map({ d: { type: "geojson", url, columns: ["name", "nope", "population"] } }), reader());
    expect(v1).toEqual({
      errors: [],
      warnings: [
        {
          check: "columns",
          path: "sources.d.columns.1",
          message: `"nope" is not a column of \`${url}\`, so columns: reads nothing for it; its columns are: name, category, population.`,
        },
      ],
    });
    expect(await checkRemote(map({ d: { type: "geojson", url, columns: "all" } }), reader())).toEqual({ errors: [], warnings: [] });
    const v2 = {
      type: "map",
      version: 2,
      id: "m",
      runtime: { map: { center: [0, 0], zoom: 1 } },
      style: { sources: { d: { type: "geojson", url, runtime: { columns: ["nope"] } } }, layers: [{ id: "x", type: "fill", source: "d" }] },
    };
    expect((await checkRemote(v2, reader())).warnings.map((w) => w.path)).toEqual(["style.sources.d.runtime.columns.0"]);
  });

  it("grid: a grid that decodes as described is quiet; a wrong geometry is the grid reader's error", async () => {
    const url = at("grids/2026111400-f000-wind-10m.png");
    expect(await checkRemote(map({ w: { ...wind, url } }), reader(), { checks: ["grid"] })).toEqual({ errors: [], warnings: [] });
    const bad = at("grids/2026111400-f006-wind-10m.png");
    const { errors } = await checkRemote(map({ w: { ...wind, url: bad, grid: { ...geometry, nx: 100 } } }), reader(), { checks: ["grid"] });
    expect(errors).toEqual([
      { check: "grid", path: "sources.w.url", message: `\`${bad}\` is 360 × 181 pixels, but \`grid:\` declares nx: 100, ny: 181. The declared grid must match the image: check \`nx\` and \`ny\`, or use \`bounds: [west, south, east, north]\`, which takes the counts from the image.` },
    ]);
  });

  it("resolves a relative url against baseUrl", async () => {
    const { errors } = await checkRemote(map({ x: { type: "raster", url: "cloud-native/not-really.tif" } }), reader(), { baseUrl: `${origin}/` });
    expect(errors).toHaveLength(1);
    expect(requests).toContain("/cloud-native/not-really.tif");
  });

  it("a relative url goes to the reader's transport without a baseUrl", async () => {
    const { errors } = await checkRemote(map({ x: { type: "raster", url: "cloud-native/not-really.tif" } }), reader());
    expect(errors[0]!.message).toContain("isn't a Cloud Optimized GeoTIFF");
    expect(requests).toContain("/cloud-native/not-really.tif");
  });

  it("stac: a relative href resolves against baseUrl, not the transport's own base", async () => {
    const elsewhere = formatsReader.createReader(createRuntimeTransport({ baseUrl: "https://elsewhere.invalid/" }));
    const doc = map({ d: { type: "geojson", stac: { href: "stac/boundaries/districts/collection.json?base=1", asset: "nope" } } });
    const { errors } = await checkRemote(doc, elsewhere, { baseUrl: `${origin}/`, checks: ["stac"] });
    expect(errors).toEqual([{ check: "stac", path: "sources.d.stac", message: expect.stringContaining("has no asset `nope`") }]);
    expect(requests).toContain("/stac/boundaries/districts/collection.json");
  });

  it("passes its signal to the probe, and the probe to the transport", async () => {
    const transport = createRuntimeTransport({ baseUrl: `${origin}/` });
    const open = vi.spyOn(transport, "open");
    const controller = new AbortController();
    await checkRemote(map({ a: { type: "raster", url: at("cloud-native/imagery.cog.tif") } }), formatsReader.createReader(transport), { signal: controller.signal });
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0]![1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("rejects with the reason when the signal aborts, and starts no other read", async () => {
    const controller = new AbortController();
    const started: string[] = [];
    const slow: Reader = {
      ...reader(),
      probe: (url, hint) => {
        started.push(url);
        return new Promise((_, reject) => hint?.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
      },
    };
    const sources = Object.fromEntries(["a", "b", "c"].map((id) => [id, { type: "raster", url: `https://x.org/${id}.cog.tif` }]));
    const pending = checkRemote(map(sources), slow, { signal: controller.signal, concurrency: 1 });
    await vi.waitFor(() => expect(started).toHaveLength(1));
    controller.abort(new Error("stop"));
    await expect(pending).rejects.toThrow("stop");
    expect(started).toEqual(["https://x.org/a.cog.tif"]);
  });

  it("a file that doesn't answer in time is a warning that it wasn't checked; the rest still are", async () => {
    const hung: Reader = {
      ...reader(),
      probe: (url, hint) =>
        url.includes("hung")
          ? new Promise((_, reject) => hint?.signal?.addEventListener("abort", () => reject(new Error("aborted"))))
          : Promise.reject(new Error("not a COG")),
    };
    const result = await checkRemote(
      map({ h: { type: "raster", url: "https://x.org/hung.cog.tif" }, n: { type: "raster", url: "https://x.org/no.cog.tif" } }),
      hung,
      { timeoutMs: 100 }
    );
    expect(result).toEqual({
      errors: [{ check: "cog", path: "sources.n.url", message: "not a COG" }],
      warnings: [{ check: "cog", path: "sources.h.url", message: "`https://x.org/hung.cog.tif` didn't answer within 0.1 s, so it wasn't checked." }],
    });
  });

  it("a concurrency that isn't a positive number runs with the default, not with none", async () => {
    const odd: Reader = { ...reader(), probe: () => Promise.reject(new Error("read")) };
    for (const concurrency of [Number.NaN, 0, -2]) {
      expect((await checkRemote(map({ a: { type: "raster", url: "https://x.org/a.cog.tif" } }), odd, { concurrency })).errors).toHaveLength(1);
    }
  });

  it("a reader that throws something other than an Error is still one error", async () => {
    const odd: Reader = { ...reader(), probe: () => Promise.reject("boom") };
    expect((await checkRemote(map({ a: { type: "raster", url: "https://x.org/a.cog.tif" } }), odd)).errors).toEqual([{ check: "cog", path: "sources.a.url", message: "boom" }]);
  });
});

describe("the package entry", () => {
  it("exports checkRemote and its constants", () => {
    expect(entry.checkRemote).toBe(checkRemote);
    expect(entry.REMOTE_CHECKS).toEqual(["stac", "pmtiles", "cog", "columns", "grid"]);
    expect(REMOTE_CHECKS).toBe(entry.REMOTE_CHECKS);
    expect(entry.NOT_CHECKED_NO_READER).toBe(NOT_CHECKED_NO_READER);
  });
});
