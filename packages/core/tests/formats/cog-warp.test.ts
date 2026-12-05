/**
 * COG in longitude/latitude (EPSG:4326) or a projected CRS, drawn through
 * core's own tile path beside the plugin (reprojection plan U4, U7,
 * R10–R12, R14): the closed-form inverse Mercator and the projected mesh
 * (its error against exact projection), the overview choice, transparency
 * outside the file, the latitude clamp, the three render modes against the
 * plugin's own render code, and alignment with the Web Mercator twin read
 * the way the plugin reads it (and, for the projected files, with PROJ's
 * own corners).
 *
 * Fixtures: docs/public/gallery-assets/cloud-native/imagery.cog.tif (3857),
 * imagery-4326.cog.tif (the same island in longitude/latitude), and the
 * projected ones (imagery-32632, -3035, -25832, -lcc, -moll, and
 * elevation-32632), from scripts/fixtures/cog.py.
 */
import { describe, it, expect, beforeAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fromArrayBuffer, Pool, writeArrayBuffer, type GeoTIFF } from "geotiff";

import {
  MAX_LATITUDE,
  latitudeAt,
  lonLatBounds,
  longitudeAt,
  meshCoordinates,
  overviewFor,
  readWarpedTile,
  WarpTileCache,
  renderWarpedTile,
  warpSource,
  warpTileJson,
  type WarpSource,
} from "../../src/formats/lib/cog-warp";
import { renderRaster } from "../../src/formats/lib/cog-render";
import { projectionFor, resolveDefinition } from "../../src/formats/lib/proj";
import { readCogHeader, type CogHeader } from "../../src/formats/cog-header";

const FIXTURES = join(
  dirname(fileURLToPath(import.meta.url)),
  "..", "..", "..", "..", "docs", "public", "gallery-assets", "cloud-native"
);
const open = (name: string): Promise<GeoTIFF> => {
  const bytes = readFileSync(join(FIXTURES, name));
  return fromArrayBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
};

/** The plugin's own modules (not exported by the package: read from its dist, for reference only). */
const PLUGIN = join(dirname(dirname(createRequire(import.meta.url).resolve("@geomatico/maplibre-cog-protocol"))), "dist", "esm");
const pluginModule = (path: string) => import(/* @vite-ignore */ join(PLUGIN, path));

/** Forward Web Mercator: a latitude's global pixel row at zoom z (formula-independent of the inverse). */
const rowOf = (lat: number, z: number) => {
  const n = 256 * 2 ** z;
  const y = Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  return (n * (1 - y / Math.PI)) / 2;
};
const tileOf = (lon: number, lat: number, z: number) => ({
  z,
  x: Math.floor((((lon + 180) / 360) * 256 * 2 ** z) / 256),
  y: Math.floor(rowOf(lat, z) / 256),
});

/** The bounding box of a tile's non-transparent pixels, `[left, top, right, bottom]` (inclusive). */
function opaqueBox(rgba: Uint8ClampedArray): [number, number, number, number] | undefined {
  let l = 256, t = 256, r = -1, b = -1;
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      if (rgba[(y * 256 + x) * 4 + 3]! > 0) {
        l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y);
      }
    }
  }
  return r < 0 ? undefined : [l, t, r, b];
}

/** A tile of the Web Mercator twin, read and drawn the way the plugin does (minus the bitmap). */
async function pluginTile(tiff: GeoTIFF, tile: { z: number; x: number; y: number }): Promise<Uint8ClampedArray> {
  const { readTileFast } = await pluginModule("read/readTile.js");
  const math = await pluginModule("read/math.js");
  const { renderPhoto } = await pluginModule("render/renderPhoto.js");
  const { applyCoverage } = await pluginModule("render/coverage.js");
  const image = await tiff.getImage(0); // the finest image: at z 12 no overview is fine enough
  const window = math.tileIndexToPixelWindow(tile, image.getBoundingBox(), image.getWidth(), image.getHeight());
  const raw = await readTileFast(image, { window, width: 256, height: 256, fillValue: Infinity, pool: new Pool(0) });
  const rgba = renderPhoto(raw, { photometricInterpretation: 2, bitsPerSample: [8, 8, 8] });
  applyCoverage(rgba, math.pixelWindowToTileCoverage(window, image.getWidth(), image.getHeight(), 256));
  return rgba;
}

describe("the closed-form inverse Mercator", () => {
  it("longitude is linear across a tile row; latitude inverts the forward projection to 1e-9°", () => {
    const n = 256 * 2 ** 10;
    expect(longitudeAt(0, n)).toBe(-180);
    expect(longitudeAt(n / 2, n)).toBe(0);
    expect(longitudeAt(n, n)).toBe(180);
    expect(latitudeAt(n / 2, n)).toBeCloseTo(0, 12);
    // The top edge of the world is the Mercator limit.
    expect(latitudeAt(0, n)).toBeCloseTo(MAX_LATITUDE, 9);
    // Random latitudes, through the forward formula and back, at several zooms.
    let seed = 7;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 500; i++) {
      const lat = (random() * 2 - 1) * 85;
      const z = Math.floor(random() * 20);
      expect(Math.abs(latitudeAt(rowOf(lat, z), 256 * 2 ** z) - lat)).toBeLessThan(1e-9);
    }
  });

  it("clamps latitude to ±85.0511° past the edges of the world", () => {
    const n = 256;
    expect(latitudeAt(-10, n)).toBe(MAX_LATITUDE);
    expect(latitudeAt(n + 10, n)).toBe(-MAX_LATITUDE);
    expect(MAX_LATITUDE).toBeCloseTo(85.0511, 4);
  });
});

describe("warping imagery-4326.cog.tif", () => {
  let source: WarpSource;
  beforeAll(async () => {
    source = await warpSource(await open("imagery-4326.cog.tif"));
  });

  it("knows the file's longitude/latitude extent and its overview", () => {
    expect(source.bounds[0]).toBeCloseTo(10, 9);
    expect(source.bounds[1]).toBeCloseTo(42, 9);
    expect(source.bounds[2]).toBeCloseTo(10.4, 9);
    expect(source.bounds[3]).toBeCloseTo(42.3, 9);
    expect(source.images.map((i) => i.getWidth())).toEqual([192, 96]);
  });

  it("TileJSON: the file's extent, zooms from its finest pixel at the centre latitude", () => {
    const json = warpTileJson(source, "cog://https://h.org/x.tif#dem") as Record<string, unknown>;
    expect(json).toMatchObject({ tilejson: "2.2.0", tiles: ["cog://https://h.org/x.tif#dem/{z}/{x}/{y}"], minzoom: 0 });
    // 0.4° over 192 px: the tile pixel matches it between zoom 8 and 9.
    expect(json["maxzoom"]).toBe(9);
    expect((json["bounds"] as number[])[3]).toBeCloseTo(42.3, 9);
  });

  it("picks the coarsest overview whose pixel is no larger than the tile's, at the tile centre", () => {
    const at = (z: number) => {
      const t = tileOf(10.2, 42.15, z);
      return overviewFor(source, t.z, t.y);
    };
    // Full resolution 0.00208° (232 m north–south), overview 0.00417° (464 m).
    expect(at(3)).toBe(1);
    expect(at(7)).toBe(1); // tile pixel ≈ 906 m
    expect(at(8)).toBe(0); // ≈ 453 m: the overview is too coarse
    expect(at(9)).toBe(0);
    expect(at(14)).toBe(0); // past the finest: the finest
  });

  it("pixels outside the file are transparent; a tile wholly outside decodes nothing", async () => {
    const tile = tileOf(10.0, 42.3, 12); // the north-west corner
    const rgba = await renderWarpedTile(source, tile, "");
    const box = opaqueBox(rgba)!;
    expect(box).toBeDefined();
    expect(box[0]).toBeGreaterThan(100); // lon 10 falls inside the tile, not at its edge
    expect(rgba[3]).toBe(0); // the tile's top-left pixel is west and north of the file
    expect(rgba[(255 * 256 + 255) * 4 + 3]).toBe(255);
    const far = await readWarpedTile(source, tileOf(-70, -30, 6));
    expect(far.covered.every((v) => v === 0)).toBe(true);
  });

  it("the three render modes are the plugin's own: photo, raster-dem (#dem) and colorRamp (#color:)", async () => {
    const { default: renderTerrain } = await pluginModule("render/renderTerrain.js");
    const { default: renderColor } = await pluginModule("render/renderColor.js");
    const { renderPhoto } = await pluginModule("render/renderPhoto.js");
    const { raster } = await readWarpedTile(source, tileOf(10.2, 42.15, 10));
    const meta = source.metadata;
    expect(renderRaster(raster, meta, "")).toEqual(renderPhoto(raster, meta));
    expect(renderRaster(raster, meta, "dem")).toEqual(renderTerrain(raster, meta));
    const ramp = 'color:["#ff0000","#0000ff"],0,255,c';
    expect(renderRaster(raster, meta, ramp)).toEqual(
      renderColor(raster, {
        ...meta,
        colorScale: { colorScheme: "", customColors: ["#ff0000", "#0000ff"], min: 0, max: 255, isReverse: false, isContinuous: true },
      })
    );
    // A raster-dem tile is opaque everywhere, outside the file too (0 m), as the plugin draws it.
    const corner = await renderWarpedTile(source, tileOf(10.0, 42.3, 12), "dem");
    expect(corner[3]).toBe(255);
  });

  it("aligns with the Web Mercator twin read by the plugin: edges within 1 px at z 12, colours alike", async () => {
    const twin = await open("imagery.cog.tif");
    for (const [lon, lat] of [
      [10.0, 42.3], // north-west corner
      [10.4, 42.0], // south-east corner
    ] as const) {
      const tile = tileOf(lon, lat, 12);
      const ours = await renderWarpedTile(source, tile, "");
      const theirs = await pluginTile(twin, tile);
      const a = opaqueBox(ours)!;
      const b = opaqueBox(theirs)!;
      for (let i = 0; i < 4; i++) expect(Math.abs(a[i]! - b[i]!), `edge ${i} of ${JSON.stringify(tile)}: ${a} vs ${b}`).toBeLessThanOrEqual(1);
    }
    // The island's colours, over a whole tile: the same picture, sampled from two grids.
    const tile = tileOf(10.2, 42.15, 9);
    const ours = await renderWarpedTile(source, tile, "");
    const theirs = await pluginTile(twin, tile);
    let sum = 0;
    let count = 0;
    for (let i = 0; i < 256 * 256; i++) {
      if (ours[i * 4 + 3] === 0 || theirs[i * 4 + 3] === 0) continue;
      for (let c = 0; c < 3; c++) sum += Math.abs(ours[i * 4 + c]! - theirs[i * 4 + c]!);
      count++;
    }
    expect(count).toBeGreaterThan(1000);
    expect(sum / (count * 3)).toBeLessThan(5); // measured 1.8
  });
});

describe("a 0–360° global grid (climate data): drawn, the column looked up modulo 360°", () => {
  let source: WarpSource;
  beforeAll(async () => {
    source = await warpSource(await open("global-0360.cog.tif"));
  });

  it("TileJSON covers the world in −180…180°", () => {
    expect(source.bounds[0]).toBe(-180);
    expect(source.bounds[2]).toBe(180);
    expect((warpTileJson(source, "cog://x.tif")["bounds"] as number[])[0]).toBe(-180);
  });

  it("each tile pixel reads the cell its longitude falls in, west of 0° from the grid's eastern half", async () => {
    // Each cell holds its column (5° each, from 0° east).
    const z = 1;
    const at = async (lon: number, lat: number) => {
      const tile = tileOf(lon, lat, z);
      const { raster, covered } = await readWarpedTile(source, tile);
      const i = Math.floor((((lon + 180) / 360) * 512) % 256);
      const j = Math.floor(rowOf(lat, z) % 256);
      expect(covered[j * 256 + i], `${lon}`).toBe(1);
      return raster[j * 256 + i];
    };
    expect(await at(12.5, 10)).toBe(2);
    expect(await at(177.5, 10)).toBe(35);
    expect(await at(-177.5, 10)).toBe(36); // 182.5° east
    expect(await at(-45, -20)).toBe(63); // 315° east
    expect(await at(-2.5, 60)).toBe(71);
  });
});

/** A one-band 10 × 10 GeoTIFF in EPSG:4326 (each pixel its column), georeferenced by `tie` and `scale`, `pixelIsPoint` optional. */
async function tiny(tie: number[], scale = [0.1, 0.1, 0], pixelIsPoint = false): Promise<GeoTIFF> {
  const values = new Uint8Array(100).map((_, i) => i % 10);
  const buffer = writeArrayBuffer(values, {
    width: 10,
    height: 10,
    ModelTiepoint: tie,
    ModelPixelScale: scale,
    GeographicTypeGeoKey: 4326,
    GTModelTypeGeoKey: 2,
    GTRasterTypeGeoKey: pixelIsPoint ? 2 : 1,
  } as never);
  return fromArrayBuffer(buffer);
}

describe("the warp source's georeferencing (as the header reads it)", () => {
  it("a tie point at raster (i, j) other than (0, 0): the origin is carried back to the image's corner", async () => {
    const plain = await warpSource(await tiny([0, 0, 0, 10, 43, 0]));
    const tied = await warpSource(await tiny([4, 2, 0, 10.4, 42.8, 0]));
    expect(tied.west).toBeCloseTo(plain.west, 9);
    expect(tied.north).toBeCloseTo(plain.north, 9);
    expect(tied.bounds[0]).toBeCloseTo(10, 9);
    expect(tied.bounds[3]).toBeCloseTo(43, 9);
  });

  it("PixelIsPoint: the tie point is a pixel's centre, so the image's corner is half a pixel west and north", async () => {
    const point = await warpSource(await tiny([0, 0, 0, 10, 43, 0], [0.1, 0.1, 0], true));
    expect(point.west).toBeCloseTo(9.95, 9);
    expect(point.north).toBeCloseTo(43.05, 9);
    expect(point.bounds[2]).toBeCloseTo(10.95, 9);
  });
});

describe("tiles across rows of the map (ml-sgj): no seam of our making at tile edges", () => {
  it("the edge pixel rows of two tiles one above the other hold the source rows the closed form gives (no off-by-one)", async () => {
    const source = await warpSource(await open("elevation-4326.cog.tif"));
    const image = source.images[0]!;
    const full = (await image.readRasters({ interleave: true })) as unknown as Float32Array;
    const width = image.getWidth();
    for (const z of [9, 10, 11]) {
      const top = tileOf(10.2, 42.1, z);
      const below = { ...top, y: top.y + 1 };
      expect(overviewFor(source, z, top.y)).toBe(0);
      expect(overviewFor(source, z, below.y)).toBe(0);
      const n = 256 * 2 ** z;
      const rowAt = (gy: number) => Math.floor((source.north - latitudeAt(gy + 0.5, n)) / source.resY);
      const colAt = (gx: number) => Math.floor((longitudeAt(gx + 0.5, n) - source.west) / source.resX);
      const [a, b] = await Promise.all([readWarpedTile(source, top), readWarpedTile(source, below)]);
      for (const [tile, raster, j] of [[top, a.raster, 255], [below, b.raster, 0]] as const) {
        const row = rowAt(tile.y * 256 + j);
        for (let i = 0; i < 256; i++) {
          const col = colAt(tile.x * 256 + i);
          if (col < 0 || col >= width || row < 0 || row >= image.getHeight()) continue;
          expect(raster[j * 256 + i], `z ${z} tile row ${j} pixel ${i}`).toBe(full[row * width + col]);
        }
      }
      // Consecutive pixel rows across the edge: at most one source row apart at these zooms (no gap, no jump).
      const step = rowAt(below.y * 256) - rowAt(top.y * 256 + 255);
      expect(step, `z ${z}`).toBeGreaterThanOrEqual(0);
      expect(step, `z ${z}`).toBeLessThanOrEqual(1);
    }
  });
});

describe("the tile cache: decoded once, shared by every source on the file, cancellable", () => {
  let source: WarpSource;
  beforeAll(async () => {
    source = await warpSource(await open("imagery-4326.cog.tif"));
  });
  const tile = tileOf(10.2, 42.15, 10);

  it("two requests for the same tile (a #dem and a #color source) decode it once; a later one comes from the cache", async () => {
    const spy = vi.spyOn(source.images[0]!, "readRasters");
    try {
      const cache = new WarpTileCache(4);
      const [a, b] = await Promise.all([cache.get("f", source, tile), cache.get("f", source, tile)]);
      expect(a).toBe(b);
      expect(await cache.get("f", source, tile)).toBe(a);
      expect(spy).toHaveBeenCalledTimes(1);
      // Another file's (or another tile's) key is its own.
      await cache.get("g", source, tile);
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }
  });

  it("keeps at most its size, least recently used out first", async () => {
    const cache = new WarpTileCache(2);
    const spy = vi.spyOn(source.images[0]!, "readRasters");
    try {
      await cache.get("a", source, tile);
      await cache.get("b", source, tile);
      await cache.get("a", source, tile); // a is now the most recent
      await cache.get("c", source, tile); // b goes
      expect(spy).toHaveBeenCalledTimes(3);
      await cache.get("a", source, tile);
      expect(spy).toHaveBeenCalledTimes(3);
      await cache.get("b", source, tile);
      expect(spy).toHaveBeenCalledTimes(4);
    } finally {
      spy.mockRestore();
    }
  });

  it("a request already cancelled decodes nothing; cancelling the only request cancels the decode", async () => {
    const cache = new WarpTileCache(4);
    const spy = vi.spyOn(source.images[0]!, "readRasters");
    try {
      const done = new AbortController();
      done.abort();
      await expect(cache.get("x", source, tile, done.signal)).rejects.toMatchObject({ name: "AbortError" });
      expect(spy).not.toHaveBeenCalled();
      const one = new AbortController();
      const pending = cache.get("y", source, tile, one.signal);
      one.abort();
      await expect(pending).rejects.toMatchObject({ name: "AbortError" });
      const signal = (spy.mock.calls[0]![0] as { signal?: AbortSignal }).signal;
      expect(signal?.aborted).toBe(true);
      // While another request still waits, one cancelling doesn't stop the decode.
      const keep = new AbortController();
      const drop = new AbortController();
      const kept = cache.get("z", source, tile, keep.signal);
      const dropped = cache.get("z", source, tile, drop.signal);
      drop.abort();
      await expect(dropped).rejects.toMatchObject({ name: "AbortError" });
      expect((await kept).raster.length).toBeGreaterThan(0);
    } finally {
      spy.mockRestore();
    }
  });
});

// ---------------------------------------------------------------------------
// Projected COGs (reprojection U7, R14): warped through the mesh.
// ---------------------------------------------------------------------------

/** A projected fixture opened as the reader opens it: its header's first definition that builds, then the warp source. */
async function openProjected(name: string): Promise<WarpSource> {
  const bytes = readFileSync(join(FIXTURES, name));
  const header = readCogHeader(new Uint8Array(bytes).slice(0, 65536)) as CogHeader;
  for (const text of header.definitions ?? []) {
    const def = resolveDefinition(text);
    const projection = def && projectionFor(def);
    if (projection) return warpSource(await open(name), projection);
  }
  throw new Error(`${name}: no definition builds (${JSON.stringify(header)})`);
}

/**
 * The fixtures' extent corners in longitude/latitude by PROJ (pyproj 3.8,
 * PROJ 9.8.1, from rasterio's bounds and the file's own CRS): an
 * independent reference for where the drawing's corners belong.
 */
const PROJ_CORNERS: Record<string, { nw: [number, number]; se: [number, number] }> = {
  "imagery-32632.cog.tif": { nw: [10.000066243, 42.304185658], se: [10.39990835, 41.995819168] },
  "imagery-3035.cog.tif": { nw: [10.0, 42.300792952], se: [10.399994777, 41.999203768] },
  "imagery-25832.cog.tif": { nw: [10.000066243, 42.304185658], se: [10.39990835, 41.995819168] },
  "imagery-lcc.cog.tif": { nw: [9.999056088, 42.299998359], se: [10.399999454, 41.999825769] },
  "imagery-moll.cog.tif": { nw: [10.0, 42.3], se: [10.4, 42.0] },
};
const PROJECTED = Object.keys(PROJ_CORNERS);

/** A global pixel `[x, y]` at zoom z, by the forward Mercator. */
const pixelOf = (lon: number, lat: number, z: number): [number, number] => [((lon + 180) / 360) * 256 * 2 ** z, rowOf(lat, z)];

/** The opaque pixel furthest along `(dx, dy)` (the north-west corner: −1, −1). */
function extremeOpaque(rgba: Uint8ClampedArray, dx: number, dy: number): [number, number] {
  let best: [number, number] = [NaN, NaN];
  let score = -Infinity;
  for (let j = 0; j < 256; j++) {
    for (let i = 0; i < 256; i++) {
      if (rgba[(j * 256 + i) * 4 + 3] === 0) continue;
      const s = i * dx + j * dy;
      if (s > score) [score, best] = [s, [i, j]];
    }
  }
  return best;
}

/** Each pixel's position in the image by projecting it exactly (no mesh): the reference the mesh is measured against. */
function exactCoordinates(source: WarpSource, level: number, { z, x, y }: { z: number; x: number; y: number }) {
  const image = source.images[level]!;
  const resX = (source.resX * source.width) / image.getWidth();
  const resY = (source.resY * source.height) / image.getHeight();
  const n = 256 * 2 ** z;
  const out = { x: new Float64Array(256 * 256), y: new Float64Array(256 * 256) };
  for (let j = 0; j < 256; j++) {
    for (let i = 0; i < 256; i++) {
      const [px, py] = source.projection!.fromLonLat(longitudeAt(x * 256 + i + 0.5, n), latitudeAt(y * 256 + j + 0.5, n));
      out.x[j * 256 + i] = (px - source.west) / resX;
      out.y[j * 256 + i] = (source.north - py) / resY;
    }
  }
  return out;
}

/** The mesh's largest error, in the image's pixels, over a tile's pixels that fall inside the image (and how many do). */
function meshError(source: WarpSource, tile: { z: number; x: number; y: number }) {
  const level = overviewFor(source, tile.z, tile.y, tile.x);
  const image = source.images[level]!;
  const grid = {
    west: source.west,
    north: source.north,
    resX: (source.resX * source.width) / image.getWidth(),
    resY: (source.resY * source.height) / image.getHeight(),
  };
  const size = { width: image.getWidth(), height: image.getHeight() };
  const mesh = meshCoordinates(source.projection!, grid, tile, size);
  const exact = exactCoordinates(source, level, tile);
  let max = 0;
  let inside = 0;
  for (let p = 0; p < 256 * 256; p++) {
    const [ex, ey] = [exact.x[p]!, exact.y[p]!];
    if (!(ex >= 0 && ex < size.width && ey >= 0 && ey < size.height)) continue;
    inside++;
    const error = Math.hypot(mesh.x[p]! - ex, mesh.y[p]! - ey);
    max = Math.max(max, Number.isNaN(error) ? Infinity : error);
  }
  return { max, inside };
}

describe("projected COGs (UTM, LAEA, ETRS89 UTM, a Lambert conformal conic and Mollweide by parameters): warped through the mesh (R14)", { timeout: 30_000 }, () => {
  const sources: Record<string, WarpSource> = {};
  beforeAll(async () => {
    for (const name of [...PROJECTED, "elevation-32632.cog.tif"]) sources[name] = await openProjected(name);
  }, 30_000);

  it("each knows its extent in longitude/latitude: around the island, not far past it", () => {
    for (const name of PROJECTED) {
      const [w, s, e, n] = sources[name]!.bounds;
      const { nw, se } = PROJ_CORNERS[name]!;
      expect(w, name).toBeLessThanOrEqual(Math.min(nw[0], 10) + 1e-9);
      expect(e, name).toBeGreaterThanOrEqual(Math.max(se[0], 10.4) - 1e-9);
      expect(s, name).toBeLessThanOrEqual(Math.min(se[1], 42) + 1e-9);
      expect(n, name).toBeGreaterThanOrEqual(Math.max(nw[1], 42.3) - 1e-9);
      // A projected box drawn around the island takes in a little more (Mollweide's meridians lean).
      expect(e - w, name).toBeLessThan(0.5);
      expect(n - s, name).toBeLessThan(0.33);
    }
  });

  it("TileJSON: bounds within ±180°, the zoom where a tile pixel matches the finest pixel (as the 4326 path)", () => {
    for (const name of PROJECTED) {
      const json = warpTileJson(sources[name]!, "cog://x.tif");
      // ≈ 210 m pixels at 42°N: between zoom 9 (≈ 227 m) and 10.
      expect(json["maxzoom"], name).toBe(9);
      expect((json["bounds"] as number[])[0], name).toBeCloseTo(sources[name]!.bounds[0], 9);
    }
  });

  it("the mesh stays within half a source pixel of exact projection, from the native zoom − 2 in (measured)", () => {
    const measured: string[] = [];
    for (const name of ["imagery-32632.cog.tif", "imagery-lcc.cog.tif", "imagery-3035.cog.tif", "imagery-moll.cog.tif"]) {
      const source = sources[name]!;
      const native = warpTileJson(source, "cog://x.tif")["maxzoom"] as number;
      let worst = 0;
      for (let z = native - 2; z <= native + 5; z++) {
        // Tiles over the file's corners and centre.
        for (const [lon, lat] of [[10.0, 42.3], [10.4, 42.0], [10.2, 42.15], [10.0, 42.0], [10.4, 42.3]] as const) {
          const { max, inside } = meshError(source, tileOf(lon, lat, z));
          if (inside > 0) worst = Math.max(worst, max);
        }
      }
      measured.push(`${name} ${worst.toFixed(4)} px`);
      expect(worst, name).toBeLessThan(0.5);
    }
    console.log(`[cog-warp] mesh error, z native−2 … native+5: ${measured.join(", ")}`);
  });

  it("a whole-world Mollweide at zoom 1–3: cells curved past the tolerance are split, so the mesh still holds (adaptive)", () => {
    // ESRI:54009's world, 10 km pixels: no file needed, only the projection and the grid.
    const projection = sources["imagery-moll.cog.tif"]!.projection!;
    const grid = { west: -18_040_096, north: 9_020_048, resX: 10_000, resY: 10_000 };
    const size = { width: 3609, height: 1805 };
    let worst = 0;
    let unmatched = 0;
    let inside = 0;
    for (const tile of [{ z: 1, x: 1, y: 0 }, { z: 2, x: 0, y: 1 }, { z: 3, x: 7, y: 2 }, { z: 3, x: 0, y: 3 }]) {
      const mesh = meshCoordinates(projection, grid, tile, size);
      const n = 256 * 2 ** tile.z;
      for (let j = 0; j < 256; j++) {
        for (let i = 0; i < 256; i++) {
          const [px, py] = projection.fromLonLat(longitudeAt(tile.x * 256 + i + 0.5, n), latitudeAt(tile.y * 256 + j + 0.5, n));
          const [ex, ey] = [(px - grid.west) / grid.resX, (grid.north - py) / grid.resY];
          if (!Number.isFinite(ex)) continue;
          inside++;
          const p = j * 256 + i;
          if (Number.isNaN(mesh.x[p]!)) unmatched++;
          else worst = Math.max(worst, Math.hypot(mesh.x[p]! - ex, mesh.y[p]! - ey));
        }
      }
    }
    console.log(`[cog-warp] whole-world Mollweide z1–3: mesh error ${worst.toFixed(4)} px, ${unmatched} of ${inside} pixels unplaced`);
    expect(worst).toBeLessThan(0.5);
    expect(unmatched).toBe(0);
  });

  it("picks the overview by the source pixel in metres, through the projection, against the tile's at its centre", () => {
    const source = sources["imagery-32632.cog.tif"]!;
    expect(source.images.map((i) => i.getWidth())).toEqual([160, 80]);
    const at = (z: number) => {
      const t = tileOf(10.2, 42.15, z);
      return overviewFor(source, t.z, t.y, t.x);
    };
    // Full resolution ≈ 209.5 m, the overview ≈ 419 m; a tile pixel at 42.15°N ≈ 116 km / 2^z.
    expect(at(5)).toBe(1);
    expect(at(8)).toBe(1); // ≈ 453 m
    expect(at(9)).toBe(0); // ≈ 227 m: the overview is too coarse
    expect(at(13)).toBe(0);
  });

  it("each draws where PROJ puts its corners: the drawing's north-west and south-east corners within a pixel at z 12", async () => {
    for (const name of PROJECTED) {
      const { nw, se } = PROJ_CORNERS[name]!;
      for (const [[lon, lat], dir] of [[nw, -1], [se, 1]] as const) {
        const tile = tileOf(lon, lat, 12);
        const rgba = await renderWarpedTile(sources[name]!, tile, "");
        const [gx, gy] = pixelOf(lon, lat, 12);
        const expected = [gx - tile.x * 256, gy - tile.y * 256];
        const found = extremeOpaque(rgba, dir, dir);
        // The corner pixel's centre lies within the file: half a pixel in from the corner, either way.
        expect(Math.abs(found[0] + 0.5 - expected[0]!), `${name} ${dir < 0 ? "NW" : "SE"} x: ${found} vs ${expected}`).toBeLessThanOrEqual(1);
        expect(Math.abs(found[1] + 0.5 - expected[1]!), `${name} ${dir < 0 ? "NW" : "SE"} y: ${found} vs ${expected}`).toBeLessThanOrEqual(1);
      }
    }
  });

  it("each draws the same picture as the Web Mercator twin read by the plugin (colours over a z 9 tile)", async () => {
    const twin = await open("imagery.cog.tif");
    const tile = tileOf(10.2, 42.15, 9);
    const theirs = await pluginTile(twin, tile);
    const measured: string[] = [];
    for (const name of PROJECTED) {
      const ours = await renderWarpedTile(sources[name]!, tile, "");
      let sum = 0;
      let count = 0;
      for (let i = 0; i < 256 * 256; i++) {
        if (ours[i * 4 + 3] === 0 || theirs[i * 4 + 3] === 0) continue;
        for (let c = 0; c < 3; c++) sum += Math.abs(ours[i * 4 + c]! - theirs[i * 4 + c]!);
        count++;
      }
      measured.push(`${name} ${(sum / (count * 3)).toFixed(2)}`);
      expect(count, name).toBeGreaterThan(1000);
      expect(sum / (count * 3), name).toBeLessThan(5);
    }
    console.log(`[cog-warp] mean colour difference from the 3857 twin at z 9: ${measured.join(", ")}`);
  });

  it("a projected elevation COG as raster-dem (#dem) and colorRamp (#color:): the plugin's own render, the twin's heights", async () => {
    const { default: renderTerrain } = await pluginModule("render/renderTerrain.js");
    const { default: renderColor } = await pluginModule("render/renderColor.js");
    const source = sources["elevation-32632.cog.tif"]!;
    const tile = tileOf(10.2, 42.15, 10);
    const { raster, covered } = await readWarpedTile(source, tile);
    const meta = source.metadata;
    expect(renderRaster(raster, meta, "dem")).toEqual(renderTerrain(raster, meta));
    const ramp = 'color:["#ff0000","#0000ff"],0,1150,c';
    expect(renderRaster(raster, meta, ramp)).toEqual(
      renderColor(raster, {
        ...meta,
        colorScale: { colorScheme: "", customColors: ["#ff0000", "#0000ff"], min: 0, max: 1150, isReverse: false, isContinuous: true },
      })
    );
    // The heights are the Web Mercator twin's, read the way the plugin reads them.
    const { readTileFast } = await pluginModule("read/readTile.js");
    const math = await pluginModule("read/math.js");
    const twin = await (await open("elevation.cog.tif")).getImage(0);
    const window = math.tileIndexToPixelWindow(tile, twin.getBoundingBox(), twin.getWidth(), twin.getHeight());
    const theirs = (await readTileFast(twin, { window, width: 256, height: 256, fillValue: Infinity, pool: new Pool(0) })) as Float32Array;
    let sum = 0;
    let count = 0;
    for (let i = 0; i < 256 * 256; i++) {
      if (!covered[i] || !Number.isFinite(theirs[i]!)) continue;
      sum += Math.abs(raster[i]! - theirs[i]!);
      count++;
    }
    console.log(`[cog-warp] elevation-32632 vs elevation.cog.tif at z 10: mean |Δh| ${(sum / count).toFixed(1)} m over ${count} px`);
    expect(count).toBeGreaterThan(10_000);
    expect(sum / count).toBeLessThan(25);
  });

  it("a tile wholly outside the file reads nothing", async () => {
    const source = sources["imagery-32632.cog.tif"]!;
    const spies = source.images.map((image) => vi.spyOn(image, "readRasters"));
    try {
      const far = await readWarpedTile(source, tileOf(-70, -30, 6));
      expect(far.covered.every((v) => v === 0)).toBe(true);
      // Across the world from the zone: transverse Mercator answers there, but nothing maps back.
      const away = await readWarpedTile(source, tileOf(-170, 42.15, 4));
      expect(away.covered.every((v) => v === 0)).toBe(true);
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it("the tile cache shares and cancels a projected file's decodes as a longitude/latitude file's", async () => {
    const source = sources["imagery-lcc.cog.tif"]!;
    const tile = tileOf(10.2, 42.15, 10);
    const spy = vi.spyOn(source.images[0]!, "readRasters");
    try {
      const cache = new WarpTileCache(4);
      const [a, b] = await Promise.all([cache.get("p", source, tile), cache.get("p", source, tile)]);
      expect(a).toBe(b);
      expect(spy).toHaveBeenCalledTimes(1);
      const one = new AbortController();
      const pending = cache.get("q", source, tile, one.signal);
      one.abort();
      await expect(pending).rejects.toMatchObject({ name: "AbortError" });
      expect((spy.mock.calls[1]![0] as { signal?: AbortSignal }).signal?.aborted).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("projected COGs across 180° and over a pole (R14): no file needed, the projection and a pixel grid", () => {
  /** The mesh against exact projection over a tile, and how many of its pixels fall inside the grid. */
  const measure = (projection: NonNullable<WarpSource["projection"]>, grid: { west: number; north: number; resX: number; resY: number }, size: { width: number; height: number }, tile: { z: number; x: number; y: number }) => {
    const mesh = meshCoordinates(projection, grid, tile, size);
    const n = 256 * 2 ** tile.z;
    let worst = 0;
    let inside = 0;
    for (let j = 0; j < 256; j++) {
      for (let i = 0; i < 256; i++) {
        const [px, py] = projection.fromLonLat(longitudeAt(tile.x * 256 + i + 0.5, n), latitudeAt(tile.y * 256 + j + 0.5, n));
        const [ex, ey] = [(px - grid.west) / grid.resX, (grid.north - py) / grid.resY];
        if (!(ex >= 0 && ex < size.width && ey >= 0 && ey < size.height)) continue;
        inside++;
        const p = j * 256 + i;
        worst = Math.max(worst, Math.hypot(mesh.x[p]! - ex, mesh.y[p]! - ey) || Infinity);
      }
    }
    return { worst, inside };
  };

  it("UTM zone 1 (−180° to −174°) reaching past 180°: tiles either side of it are drawn from the one grid", () => {
    const projection = projectionFor(resolveDefinition("EPSG:32601")!)!;
    // From 200 km (about 181.4°W at 52°N, past 180°) to 600 km east, 1 km pixels.
    const grid = { west: 200_000, north: 5_900_000, resX: 1000, resY: 1000 };
    const size = { width: 400, height: 300 };
    const east = measure(projection, grid, size, tileOf(179.5, 52, 7)); // the map's far east: the grid's west edge
    const west = measure(projection, grid, size, tileOf(-178, 52, 7));
    expect(east.inside).toBeGreaterThan(1000);
    expect(west.inside).toBeGreaterThan(1000);
    expect(east.worst).toBeLessThan(0.5);
    expect(west.worst).toBeLessThan(0.5);
  });

  it("TileJSON bounds stay within ±180°: an extent across 180° takes every longitude (fitTo frames the preflight's own)", () => {
    const image = { getWidth: () => 400, getHeight: () => 300 } as unknown as WarpSource["images"][number];
    const projection = projectionFor(resolveDefinition("EPSG:32601")!)!;
    const source = {
      images: [image], masks: [], west: 200_000, north: 5_900_000, resX: 1000, resY: 1000, width: 400, height: 300,
      bounds: [-182.1, 50.2, -176.3, 53.2], metadata: {}, artist: undefined, projection,
    } as unknown as WarpSource;
    expect(warpTileJson(source, "cog://x.tif")["bounds"]).toEqual([-180, 50.2, 180, 53.2]);
    // Wholly west of −180°: moved by 360°.
    expect(warpTileJson({ ...source, bounds: [-190, 50, -185, 52] }, "cog://x.tif")["bounds"]).toEqual([170, 50, 175, 52]);
  });

  it("a polar stereographic grid (EPSG:3413) over the North Pole: the interior is sampled up to Web Mercator's edge", () => {
    const projection = projectionFor(resolveDefinition("EPSG:3413")!)!;
    // ±2000 km around the pole, 5 km pixels.
    const grid = { west: -2_000_000, north: 2_000_000, resX: 5000, resY: 5000 };
    const size = { width: 800, height: 800 };
    for (const tile of [{ z: 2, x: 1, y: 0 }, { z: 3, x: 6, y: 0 }, { z: 4, x: 3, y: 0 }]) {
      const { worst, inside } = measure(projection, grid, size, tile);
      expect(inside, JSON.stringify(tile)).toBeGreaterThan(1000);
      expect(worst, JSON.stringify(tile)).toBeLessThan(0.5);
    }
  });
});

// ---------------------------------------------------------------------------
// Large world files (review of U7): bounded reads at the seam and at sheared
// edges, and extents outside a projection's domain.
// ---------------------------------------------------------------------------

/**
 * A world file in a projection, without bytes: a pyramid of fake images (down
 * to 512 px) whose reads record their windows and answer each pixel with its
 * own position (`col × 100 000 + row`), so a sampled value says where it came from.
 */
function fakeWorld(def: string, west: number, north: number, res: number, width: number, height: number) {
  const projection = projectionFor(resolveDefinition(def)!)!;
  const reads: Array<{ level: number; window: number[] }> = [];
  const images: unknown[] = [];
  let [w, h] = [width, height];
  for (let level = 0; ; level++) {
    const [W, H, L] = [w, h, level];
    images.push({
      getWidth: () => W,
      getHeight: () => H,
      getSamplesPerPixel: () => 1,
      getSampleFormat: () => 3,
      getBitsPerSample: () => 64,
      readRasters: async ({ window }: { window: number[] }) => {
        reads.push({ level: L, window });
        const [l, t, r, b] = window as [number, number, number, number];
        const out = new Float64Array((r - l) * (b - t));
        for (let j = 0; j < b - t; j++) for (let i = 0; i < r - l; i++) out[j * (r - l) + i] = (l + i) * 100_000 + (t + j);
        return out;
      },
    });
    if (w <= 512 && h <= 512) break;
    [w, h] = [Math.ceil(w / 2), Math.ceil(h / 2)];
  }
  const bounds = lonLatBounds(projection, [west, north - height * res, west + width * res, north]) ?? [-180, -85, 180, 85];
  const source = {
    images, masks: [], west, north, resX: res, resY: res, width, height, bounds, projection, metadata: {}, artist: undefined,
  } as unknown as WarpSource;
  return { source, reads, projection };
}

/** The pixels a tile's reads cover in all, and the most any one tile read. */
async function readAreas(world: ReturnType<typeof fakeWorld>, tiles: Array<{ z: number; x: number; y: number }>) {
  let worst = 0;
  let worstTile = "";
  for (const tile of tiles) {
    world.reads.length = 0;
    await readWarpedTile(world.source, tile);
    const area = world.reads.reduce((sum, r) => sum + (r.window[2]! - r.window[0]!) * (r.window[3]! - r.window[1]!), 0);
    if (area > worst) [worst, worstTile] = [area, `${tile.z}/${tile.x}/${tile.y}`];
  }
  return { worst, worstTile };
}

/** Every tile of a zoom (up to 8 × 8 of them, spread over the world). */
const tilesAt = (z: number) => {
  const n = 2 ** z;
  const picks = n <= 8 ? [...Array(n).keys()] : [...Array(8).keys()].map((i) => Math.floor(((i + 0.5) * n) / 8));
  return picks.flatMap((y) => picks.map((x) => ({ z, x, y })));
};

/** A tile pixel's value, as the fake image wrote it: `[col, row]`, at the image level read. */
const decode = (v: number) => [Math.floor(v / 100_000), v % 100_000];

describe("large world files: each tile's reads stay near a tile's worth of pixels", { timeout: 60_000 }, () => {
  /** A tile reads at most this: 16 tiles' worth at its level, once the overview step has done its part. */
  const CAP = 16 * 65_536 * 4;

  it("across the seam of a world file centred off Greenwich (Pacific Mollweide, eqc on 150°): one window per side, not every column between", async () => {
    for (const [def, west, north, width, height] of [
      ["+proj=moll +lon_0=150 +datum=WGS84 +units=m", -18_040_096, 9_020_048, 36_081, 18_041],
      ["+proj=eqc +lon_0=150 +datum=WGS84 +units=m", -20_037_508, 9_000_000, 40_075, 18_000],
    ] as const) {
      const world = fakeWorld(def, west, north, 1000, width, height);
      // The seam is at 30°W: tiles across it at zooms 4 and 7.
      const seam = [4, 7].map((z) => ({ z, x: Math.floor(((-30 + 180) / 360) * 2 ** z), y: 2 ** (z - 1) - 1 }));
      const { worst, worstTile } = await readAreas(world, seam);
      expect(worst, `${def} ${worstTile}`).toBeLessThan(CAP);
      // And each pixel still takes its own source pixel, from whichever side of the seam it lies.
      world.reads.length = 0;
      const tile = seam[1]!;
      const { raster, covered } = await readWarpedTile(world.source, tile);
      const level = world.reads[0]!.level;
      const scale = 2 ** level;
      const n = 256 * 2 ** tile.z;
      let checked = 0;
      for (const [i, j] of [[2, 128], [60, 128], [128, 128], [200, 128], [253, 128]] as const) {
        const p = j * 256 + i;
        if (!covered[p]) continue;
        const [px, py] = world.projection.fromLonLat(longitudeAt(tile.x * 256 + i + 0.5, n), latitudeAt(tile.y * 256 + j + 0.5, n));
        const [col, row] = decode(raster[p]!);
        expect(Math.abs(col! - (px - west) / (1000 * scale)), `${def} pixel ${i}`).toBeLessThan(1.5);
        expect(Math.abs(row! - (north - py) / (1000 * scale)), `${def} pixel ${i}`).toBeLessThan(1.5);
        checked++;
      }
      expect(checked, def).toBeGreaterThan(2);
    }
  });

  it("at every zoom, a world Mollweide, the polar grids (3413, 3031) and LAEA Europe read within the cap (shear at the outer meridians chooses by area)", async () => {
    const measured: string[] = [];
    for (const [def, west, north, width, height] of [
      ["+proj=moll +lon_0=0 +datum=WGS84 +units=m", -18_040_096, 9_020_048, 36_081, 18_041],
      ["EPSG:3413", -4_000_000, 4_000_000, 8000, 8000],
      ["EPSG:3031", -4_000_000, 4_000_000, 8000, 8000],
      ["EPSG:3035", 1_000_000, 6_000_000, 6000, 5000],
    ] as const) {
      const world = fakeWorld(def, west, north, 1000, width, height);
      let worst = 0;
      for (let z = 0; z <= 7; z++) {
        const area = await readAreas(world, tilesAt(z));
        worst = Math.max(worst, area.worst);
        expect(area.worst, `${def} z${z} ${area.worstTile}`).toBeLessThan(CAP);
      }
      measured.push(`${def.split(" ")[0]} ${(worst / 65_536).toFixed(1)} tiles`);
    }
    console.log(`[cog-warp] largest read per tile, z0–7: ${measured.join(", ")}`);
  });
});

describe("a projected extent in longitude/latitude: only points the projection takes back (review of U7)", () => {
  it("a world Mollweide off Greenwich, whose corners lie outside its ellipse, is the whole world, not a band clamped at the antimeridian", () => {
    for (const lon0 of [0, 150, -90]) {
      const projection = projectionFor(resolveDefinition(`+proj=moll +lon_0=${lon0} +datum=WGS84 +units=m`)!)!;
      const bounds = lonLatBounds(projection, [-18_041_000, -9_000_000, 18_041_000, 9_000_000])!;
      expect(bounds[0], `lon_0 ${lon0}`).toBe(-180);
      expect(bounds[2], `lon_0 ${lon0}`).toBe(180);
      expect(bounds[1]).toBeLessThan(-80);
      expect(bounds[3]).toBeGreaterThan(80);
    }
  });

  it("a world grid centred on 150° (−30° to 330°) is every longitude, not cut at 180°", () => {
    const projection = projectionFor(resolveDefinition("+proj=eqc +lon_0=150 +datum=WGS84 +units=m")!)!;
    const bounds = lonLatBounds(projection, [-20_037_508, -9_000_000, 20_037_508, 9_000_000])!;
    expect([bounds[0], bounds[2]]).toEqual([-180, 180]);
    // Half of it keeps its unwrapped longitudes (60° to 240°, padded 1 %: across 180°, for fitTo).
    const half = lonLatBounds(projection, [-10_000_000, -1_000_000, 10_000_000, 1_000_000])!;
    expect(half[0]).toBeGreaterThan(58);
    expect(half[0]).toBeLessThan(60.2);
    expect(half[2]).toBeGreaterThan(239.8);
    expect(half[2]).toBeLessThan(242);
  });
});
