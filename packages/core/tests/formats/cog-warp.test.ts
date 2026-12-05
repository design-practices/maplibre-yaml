/**
 * COG in longitude/latitude (EPSG:4326), drawn through core's own tile path
 * beside the plugin (reprojection plan U4, R10–R12): the closed-form inverse
 * Mercator, the overview choice, transparency outside the file, the latitude
 * clamp, the three render modes against the plugin's own render code, and
 * alignment with the Web Mercator twin read the way the plugin reads it.
 *
 * Fixtures: docs/public/gallery-assets/cloud-native/imagery.cog.tif (3857)
 * and imagery-4326.cog.tif (the same island in longitude/latitude), from
 * scripts/fixtures/cog.py.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fromArrayBuffer, Pool, type GeoTIFF } from "geotiff";

import {
  MAX_LATITUDE,
  latitudeAt,
  longitudeAt,
  overviewFor,
  readWarpedTile,
  renderWarpedTile,
  warpSource,
  warpTileJson,
  type WarpSource,
} from "../../src/formats/lib/cog-warp";
import { renderRaster } from "../../src/formats/lib/cog-render";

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
