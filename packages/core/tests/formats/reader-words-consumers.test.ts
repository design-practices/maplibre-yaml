// @vitest-environment node
// (jsdom's fetch globals drop a `Range` request header; Node's keep it.)
/**
 * What a consumer of the readers reads, word for word (reader U5, ml-0vdf.9):
 * every failure's message and every author note (hint and console line) the
 * FlatGeobuf, GeoParquet, PMTiles and decode-worker code gives, for the
 * committed fixtures (scripts/fixtures/cloud-native.py).
 *
 * U5 moved the words out of the reader chunks to the document side (the
 * chunks now raise codes and notes; formats/wording/ words them). This test
 * calls only what both wirings expose — the loaders, the whole-file reads,
 * the seam, `FormatError`, the MLT notice — and compares with a snapshot
 * recorded on the wiring before U5 (kept byte-identical since), so it is the
 * proof that the move changed no message.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import "../helpers/cloud-host";
import { decodeStream, FlatGeobufLoader, loadFlatGeobufWhole, serveDecodeWorker } from "../../src/formats/lib/flatgeobuf";
import { GeoParquetLoader, loadGeoParquetWhole, open, readAll } from "../../src/formats/lib/geoparquet";
import { decodeWorker } from "../../src/formats/lib/decode-worker";
import { mltNotice } from "../../src/formats/pmtiles";
import { loadModeOf } from "../../src/renderer/cloud-sources";
import { describeFormatFailure } from "../../src/components/student-messages";
import type { FormatFailure } from "../../src/formats/errors";
import { FORMAT_FAILURE_CODES } from "../../src/formats/reader";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "../../../../docs/public/gallery-assets/cloud-native");
/** scripts/fixtures/reprojection-edge.py */
const EDGE = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/reprojection");
const SNAPSHOT = "./__snapshots__/reader-words-consumers.json";
/** Files served in place of (or beside) the fixtures, by name. */
const overrides = new Map<string, Uint8Array>();
const fixture = (name: string) => overrides.get(name) ?? new Uint8Array(readFileSync(join(FIXTURES, name)));

/**
 * A fetch over the fixtures, honouring HTTP ranges (suffix ranges too):
 * `/norange/<file>` ignores `Range`; `/oversize/<MB>/<file>` says the file
 * is that large (its body is the fixture's). `HEAD` answers with the size.
 */
function fixtureFetch() {
  return vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const m = /^(?:https?:\/\/[^/]+)?(\/norange)?(?:\/oversize\/(\d+))?\/(.+)$/.exec(url)!;
    const ranges = m[1] === undefined;
    let bytes: Uint8Array;
    try {
      bytes = fixture(m[3]!);
    } catch {
      return new Response("not found", { status: 404, statusText: "Not Found" });
    }
    const size = Math.max(bytes.length, Number(m[2] ?? 0) * 1024 * 1024);
    if (init?.method === "HEAD") return new Response(null, { status: 200, headers: { "content-length": String(size) } });
    const range = new Headers(init?.headers ?? {}).get("Range");
    const r = range && ranges ? /bytes=(\d*)-(\d*)/.exec(range) : null;
    if (r) {
      const start = r[1] === "" ? Math.max(0, size - Number(r[2])) : Number(r[1]);
      const end = r[1] === "" || r[2] === "" ? size - 1 : Math.min(Number(r[2]), size - 1);
      const body = new Uint8Array(end - start + 1);
      body.set(bytes.subarray(start, Math.min(bytes.length, end + 1)));
      return new Response(body, {
        status: 206,
        headers: { "content-range": `bytes ${start}-${end}/${size}`, "content-length": String(body.length) },
      });
    }
    return new Response(bytes, { status: 200, headers: { "content-length": String(size) } });
  });
}

/** Enough of a MapLibre map for the loaders: zoom, bounds, moveend. */
function fakeMap(zoom: number, bounds: [number, number, number, number]) {
  return {
    getZoom: () => zoom,
    getBounds: () => {
      const [w, s, e, n] = bounds;
      return { getWest: () => w, getSouth: () => s, getEast: () => e, getNorth: () => n };
    },
    on: () => undefined,
    off: () => undefined,
  };
}

const AREA: [number, number, number, number] = [10.0, 42.0, 10.4, 42.3];

/** What one scenario said, in order: console lines, hints (with their once-key), failures. */
type Line = [kind: "warn" | "info" | "hint" | "error", text: string, once?: string];
let lines: Line[] = [];

beforeEach(() => {
  lines = [];
  vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => void lines.push(["warn", args.map(String).join(" ")]));
  vi.spyOn(console, "info").mockImplementation((...args: unknown[]) => void lines.push(["info", args.map(String).join(" ")]));
  vi.stubGlobal("fetch", fixtureFetch());
});
afterEach(() => {
  overrides.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The callbacks a data provider reports through, writing to {@link lines}. */
function callbacks(withHints = true) {
  return {
    onData: () => undefined,
    onError: (error: Error) => void lines.push(["error", error.message]),
    ...(withHints ? { onHint: (text: string, once?: string) => void lines.push(["hint", text, ...(once === undefined ? [] : [once])] as Line) } : {}),
  };
}

type Limits = { warn: number; max: number; maxFeatures?: number };

async function fgb(url: string, load: object, options: { zoom?: number; view?: [number, number, number, number]; limits?: Limits; hints?: boolean } = {}) {
  const loader = new FlatGeobufLoader(fakeMap(options.zoom ?? 12, options.view ?? AREA) as never, url, loadModeOf(load), callbacks(options.hints), options.limits);
  await loader.start();
  return loader;
}

async function gp(url: string, load: object, options: { zoom?: number; view?: [number, number, number, number]; limits?: Limits; hints?: boolean; columns?: readonly string[] | "all" } = {}) {
  const loader = new GeoParquetLoader(
    fakeMap(options.zoom ?? 12, options.view ?? AREA) as never,
    url,
    loadModeOf(load),
    options.columns ?? "all",
    callbacks(options.hints),
    options.limits
  );
  await loader.start();
  return loader;
}

/** The notes scenarios: each runs with a fresh {@link lines} and returns them. */
const SCENARIOS: Record<string, () => Promise<unknown>> = {
  // FlatGeobuf
  "fgb: viewport on a host without ranges": () => fgb("/norange/points.fgb", { load: "viewport" }, { hints: false }),
  "fgb: too large by bytes, indexed: read by view": () => fgb("/oversize/60/points.fgb", {}, { hints: false }),
  "fgb: too large by bytes, no index: refused": () => fgb("/oversize/60/points-noindex.fgb", {}),
  "fgb: too large by count, indexed: read by view": () => fgb("/points.fgb", {}, { hints: false, limits: { warn: 1e6, max: 2e6, maxFeatures: 100 } }),
  "fgb: too large by count, no index: refused": () => fgb("/points-noindex.fgb", {}, { limits: { warn: 1e6, max: 2e6, maxFeatures: 100 } }),
  "fgb: a view over maxFeatures (hint)": () => fgb("/points.fgb", { load: { mode: "viewport", maxFeatures: 50 } }),
  "fgb: a view over maxFeatures (console)": () => fgb("/points.fgb", { load: { mode: "viewport", maxFeatures: 50 } }, { hints: false }),
  "fgb: a citywide view, no raise": async () => {
    const loader = new FlatGeobufLoader(fakeMap(12, AREA) as never, "/points.fgb", loadModeOf({ load: "viewport" }), callbacks());
    (loader as unknown as { estimate: () => number }).estimate = () => 856_606;
    await loader.start();
  },
  "fgb: below minzoom, lowering helps": () => fgb("/points.fgb", { load: { mode: "viewport", minzoom: 11, maxFeatures: 1000 } }, { zoom: 9.5 }),
  "fgb: below minzoom, lowering doesn't help": () => fgb("/points.fgb", { load: { mode: "viewport", minzoom: 11, maxFeatures: 50 } }, { zoom: 9.5 }),
  "fgb: the 10-50 MB note, indexed and not": async () => {
    await loadFlatGeobufWhole("/points.fgb", { limits: { warn: 1_000, max: 1e8 } });
    await loadFlatGeobufWhole("/points-noindex.fgb", { limits: { warn: 1_000, max: 1e8 } });
  },
  "fgb: reprojected in the browser": () => fgb("/districts-3857.fgb", {}),
  "fgb: one feature left out of a reprojected file": () =>
    decodeStream({ response: new Response(new Uint8Array(readFileSync(join(EDGE, "offworld-32618.fgb")))) } as never, "/offworld-32618.fgb"),
  "fgb: failures in plain words": async () => {
    await fgb("/missing.fgb", {});
    await fgb("/not-really.fgb", {});
    await fgb("/districts-unknown-crs.fgb", {});
    await fgb("/points-noindex.fgb", { load: "viewport" });
  },
  // GeoParquet
  "gp: below minzoom": () => gp("/points.parquet", { load: { mode: "viewport", minzoom: 11 } }, { zoom: 9 }),
  "gp: viewport on a host without ranges": () => gp("/norange/points.parquet", { load: "viewport" }),
  "gp: viewport on an unsorted file": () => gp("/points-zstd.parquet", { load: "viewport" }),
  "gp: unsorted, over the limit": () => gp("/points-zstd.parquet", { load: "viewport" }, { limits: { warn: 1e6, max: 50e6, maxFeatures: 100 } }),
  "gp: no ranges, over the limit": () => gp("/norange/points.parquet", { load: "viewport" }, { limits: { warn: 1e6, max: 50e6, maxFeatures: 100 } }),
  "gp: no bbox column, viewport": () => gp("/districts-nobbox.parquet", { load: "viewport" }),
  "gp: too large, sorted: read by view": () => gp("/points.parquet", {}, { hints: false, limits: { warn: 1_000, max: 10_000 } }),
  "gp: too large, not by view: refused": () => gp("/districts.parquet", {}, { limits: { warn: 1_000, max: 2_000 } }),
  "gp: no ranges, over the guard": () => gp("/norange/points.parquet", {}, { limits: { warn: 1_000, max: 10_000 } }),
  "gp: failures in plain words": async () => {
    await gp("/points-geoarrow.parquet", {});
    await gp("/districts-9999.parquet", {});
    await gp("/missing.parquet", {});
    await gp("/not-really.parquet", {});
    await gp("/plain.parquet", {});
  },
  "gp: a view over maxFeatures": () => gp("/points.parquet", { load: { mode: "viewport", maxFeatures: 100 } }, { columns: ["kind"] }),
  "gp: a view whose row groups decode too much": () =>
    gp("/points.parquet", { load: { mode: "viewport", maxFeatures: 20 } }, { zoom: 14, view: [10.0, 42.06, 10.05, 42.08], columns: ["kind"] }),
  "gp: overviews in a newer format": async () => {
    const bytes = fixture("lots-overviews.parquet").slice();
    const at = new TextDecoder("latin1").decode(bytes).indexOf('"version":"0.2.0","mode"');
    bytes.set(new TextEncoder().encode('"version":"1.0.0","mode"'), at);
    overrides.set("lots-v1.parquet", bytes);
    await gp("/lots-v1.parquet", {}, { zoom: 14 });
  },
  "gp: an overview level too dense": () =>
    gp("/lots-overviews.parquet", { load: { mode: "viewport", maxFeatures: 300 } }, { zoom: 13, columns: ["lot", "level"] }),
  "gp: below every overview level, too dense": () =>
    gp("/lots-overviews.parquet", { load: { mode: "viewport", maxFeatures: 200 } }, { zoom: 5.5, columns: ["lot", "level"] }),
  "gp: an overview file too large to read whole: read by view at its levels": () =>
    gp("/lots-overviews.parquet", {}, { zoom: 10, columns: ["lot", "level"], limits: { warn: 1e6, max: 50e6, maxFeatures: 500 } }),
  "gp: a view whose row groups decode too much, on a file the hint's command sorted": async () => {
    overrides.set("points-hilbert.parquet", fixture("points.parquet"));
    await gp("/points-hilbert.parquet", { load: { mode: "viewport", maxFeatures: 20 } }, { zoom: 14, view: [10.0, 42.06, 10.05, 42.08], columns: ["kind"] });
  },
  "gp: an overview level with no zoom": async () => {
    const bytes = fixture("lots-overviews.parquet").slice();
    const at = new TextDecoder("latin1").decode(bytes).indexOf('"gsd":19.109257073402404,"zoom":11}');
    bytes.set(new TextEncoder().encode('"gs_":19.109257073402404,"zoo_":11}'), at);
    overrides.set("lots-nozoom.parquet", bytes);
    await gp("/lots-nozoom.parquet", { load: "viewport" }, { zoom: 11, columns: ["lot", "level"] });
  },
  "gp: the 10-50 MB note, sorted, unsorted, no ranges": async () => {
    const limits = { warn: 1_000, max: 1e8 };
    await loadGeoParquetWhole("/points.parquet", "all", { limits });
    await loadGeoParquetWhole("/points-zstd.parquet", "all", { limits });
    await loadGeoParquetWhole("/norange/points.parquet", "all", { limits });
  },
  "gp: reprojected in the browser": () => gp("/districts-native-2272.parquet", {}),
  "gp: features left out of a reprojected file": async () => {
    overrides.set("dropped-2272.parquet", fixture("districts-native-2272.parquet"));
    const source = await open("/dropped-2272.parquet");
    const projection = (source as unknown as { info: { projection: { transformCoords: (g: never) => unknown } } }).info.projection;
    const real = projection.transformCoords.bind(projection);
    let n = 0;
    projection.transformCoords = (g: never) => (n++ < 2 ? null : real(g));
    await readAll(source);
  },
  // The decode worker, and PMTiles
  "decode worker: decoded on the page": async () => {
    vi.stubGlobal("Worker", class {});
    decodeWorker("file:///app/node_modules/x/flatgeobuf.js", serveDecodeWorker, { format: "FlatGeobuf" });
  },
  "pmtiles: the MLT notices": async () => {
    lines.push(["hint", String(await mltNotice("pmtiles://https://example.test/data/lots.pmtiles", "5.24.0"))]);
    lines.push(["hint", String(await mltNotice("https://example.test/data/lots-int64.pmtiles"))]);
  },
};

// ---------------------------------------------------------------------------
// Failure fixtures: every code, on every format, with the facts that change a sentence
// ---------------------------------------------------------------------------

const FORMATS = ["pmtiles", "flatgeobuf", "geoparquet", "cog", "grid", "stac"] as const;
const EXT: Record<string, string> = { pmtiles: "pmtiles", flatgeobuf: "fgb", geoparquet: "parquet", cog: "tif", grid: "png", stac: "json" };
const MB = 1024 * 1024;

/** Variants of one code's facts (the plain failure is always included). */
const VARIANTS: Partial<Record<string, Partial<FormatFailure>[]>> = {
  http: [{ status: 404 }, { status: 404, statusText: "Gone Away" }, { status: 416 }, { status: 503 }, {}],
  "not-format": [{}, { expected: "PNG" }],
  "too-large": [
    { size: 60 * MB, limits: { bytes: 50 * MB } },
    { size: 60 * MB },
    { features: 856_687, limits: { features: 400_000 } },
    { features: 450_000, limits: { features: 400_000 } },
    { features: 856_687, size: 60 * MB, limits: { features: 400_000, bytes: 50 * MB } },
    { decoded: 300 * MB, size: 20 * MB, limits: { decoded: 200 * MB, bytes: 50 * MB } },
    { size: 60 * MB, sizeIsFile: true, limits: { bytes: 50 * MB } },
    { cells: 9_000_000, limits: { cells: 4_000_000 } },
    { cells: 9_000_000 },
    ...(["no-bbox", "unsorted", "no-index", "no-range", "no-size"] as const).map((blocker) => ({ features: 450_000, limits: { features: 400_000 }, blocker })),
  ],
  crs: [{ crs: "EPSG:2272" }, { crs: "EPSG:4326", mislabelled: true }, { crs: "EPSG:2272", method: "Cassini Soldner" }, { crs: "user-defined" }],
  encoding: [
    { encoding: "point" },
    { image: { bitDepth: 16, colorType: "palette", interlaced: true } },
    { image: { channels: 1 }, encoding: "rg-uv" },
    { image: { channels: 2 }, detail: "nodata: b" },
  ],
  dimensions: [{ gridSize: { declared: [360, 181], actual: [720, 361] } }],
  decoder: [{ detail: "it needs maplibre-gl 4.5 or later" }],
  chunk: [{ detail: "Failed to fetch" }],
  read: [{ detail: "Invalid header size." }],
  "stac-fetch": [{ detail: "not JSON" }],
  "stac-collection": [
    { document: { kind: "catalog", id: "root" }, children: ["a", "b"] },
    { document: { kind: "catalog", id: "root" }, wanted: "c", children: ["a", "b"], suggestion: "a" },
    { document: { kind: "item", id: "i1" }, wanted: "x", children: ["coll"] },
  ],
  "stac-item": [
    { document: { kind: "collection", id: "c" }, wanted: "x", items: ["a", "b"] },
    { document: { kind: "item", id: "i1" }, wanted: "x" },
  ],
  "stac-asset": [
    { document: { kind: "item", id: "i1" }, wanted: "data", ambiguous: true, assets: [{ key: "a", format: "cog", roles: ["data"] }, { key: "b", roles: ["data"] }] },
    { document: { kind: "item", id: "i1" }, wanted: "data", detail: "a Zarr store", sourceType: "raster", assets: [{ key: "data", roles: [] }] },
    { document: { kind: "item", id: "i1" }, wanted: "dat", suggestion: "data", assets: [{ key: "data", format: "cog", roles: ["data"] }] },
    { document: { kind: "collection" }, sourceType: "vector", itemCount: 3, assets: [] },
  ],
  "stac-version": [{ document: { kind: "collection", id: "c" }, wanted: "3", versions: ["1", "2"] }],
  "stac-scheme": [{ document: { kind: "item", id: "i1" }, wanted: "data", href: "s3://bucket/x.tif" }, {}],
  "stac-unreachable": [{ detail: "ECONNREFUSED" }, {}],
};

/** `[label, failure]` for every code on every format, and each code's variants. */
const FAILURES: [string, FormatFailure][] = FORMATS.flatMap((format) =>
  FORMAT_FAILURE_CODES.flatMap((code) =>
    [{}, ...(VARIANTS[code] ?? [])].map((facts, i): [string, FormatFailure] => [
      `${format} ${code} #${i}`,
      { code, format, url: `https://example.test/data/file.${EXT[format]}`, ...facts } as FormatFailure,
    ])
  )
).concat([
  ["live chunk", { code: "chunk", format: "live" as never, url: "chunks/live.js" }],
  ["flow chunk", { code: "chunk", format: "flow", url: "chunks/flow.js" }],
]);

/** The snapshot, as the file holds it: one object, scenarios then failures. */
const recorded: { notes: Record<string, Line[]>; failures: [string, string][] } = { notes: {}, failures: [] };

describe("what the readers say, word for word (reader U5)", () => {
  for (const [name, scenario] of Object.entries(SCENARIOS)) {
    it(name, async () => {
      await scenario();
      // Settle what a start leaves behind (a by-view read's first refresh).
      for (let i = 0; i < 5; i++) await new Promise((done) => setImmediate(done));
      expect(lines.length, "a scenario that says nothing proves nothing").toBeGreaterThan(0);
      recorded.notes[name] = lines;
    });
  }

  it("every failure fixture, worded as a page that loaded each reader through the seam words it", async () => {
    // A module graph of its own, with no wording registered at import (the
    // setup file's registrations belong to the first graph): what words a
    // failure here is only what the seam registered as each reader loaded.
    vi.resetModules();
    const decoders = await import("../../src/formats/decoders");
    const errors = await import("../../src/formats/errors");
    const before = FAILURES.map(([, failure]) => new errors.FormatError(failure).message);
    for (const name of FORMATS) await decoders.getDecoder(name);
    const seam = FAILURES.map(([label, failure]): [string, string] => [label, new errors.FormatError(failure).message]);
    // The npm root entry registers every reader's wording at import: the same words.
    expect(seam.map(([, text]) => text)).toEqual(FAILURES.map(([, failure]) => describeFormatFailure(failure)));
    // And before any reader loaded, the entry's own words only (so the seam is what worded them).
    expect(before).not.toEqual(seam.map(([, text]) => text));
    recorded.failures = seam;
  });

  it("matches the words recorded before U5, byte for byte", async () => {
    expect(Object.keys(recorded.notes)).toEqual(Object.keys(SCENARIOS));
    await expect(`${JSON.stringify(recorded, null, 2)}\n`).toMatchFileSnapshot(SNAPSHOT);
  });
});
