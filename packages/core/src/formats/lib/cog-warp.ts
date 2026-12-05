/**
 * @file Map tiles from a COG not in Web Mercator, warped in the browser (reprojection U4, U7, R10–R12, R14)
 * @module @maplibre-yaml/core/formats/lib/cog-warp
 *
 * @description
 * The COG plugin draws Web Mercator files only. A COG in longitude/latitude
 * (EPSG:4326, and the geographic codes formats/crs accepts) or in a
 * projected CRS is drawn here instead, in the `cog` chunk beside the plugin
 * ({@link ./cog-reader} routes it), one 256-pixel Web Mercator tile at a
 * time, with nearest sampling:
 *
 * - **Longitude/latitude: the closed form.** Longitude is linear across a
 *   tile, latitude is `atan(sinh(π·(1 − 2·y/n)))` per pixel row: no
 *   projection library is needed.
 * - **Projected: a mesh.** A 17 × 17 grid of the tile's points (16 × 16
 *   cells of 16 pixels) is taken to longitude/latitude by the closed form,
 *   into the file's CRS by the projection chunk (formats/lib/proj, reached
 *   through the host), and through the file's georeferencing to its pixel
 *   grid; each pixel's source position is interpolated bilinearly within
 *   its cell. A cell whose centre lies further than half a source pixel
 *   from the interpolation (Mollweide far from its central meridian, a
 *   tile spanning many degrees) is split in four, down to single pixels,
 *   each then projected exactly. A point the projection can't place, or
 *   can't take back to where it came from, has no pixel.
 * - **Overview.** The coarsest image whose pixel, in metres at the tile's
 *   centre, is no larger than the tile's pixel there, in both directions
 *   (for a projected file, measured through the projection, so its scale
 *   factor counts); the finest image when none is that fine.
 * - **Reads.** Only the pixel window the tile covers is read, so geotiff.js
 *   fetches and decodes only the blocks it touches (in its worker pool in
 *   a browser, as the plugin does).
 * - **Transparency.** Pixels outside the file are transparent; a mask band,
 *   then the noData value, then an alpha sample, as the plugin decides it.
 * - **Rendering.** The plugin's own render step (./cog-render.ts): photo,
 *   `#dem` elevation and `#color:` ramps look the same on both paths, and
 *   the tile is handed to MapLibre as the same 256-pixel `ImageBitmap`.
 *
 * Imports geotiff.js and the chunk's leaves only; never maplibre-gl.
 */

import { Pool, type GeoTIFF, type GeoTIFFImage } from "geotiff";
import { applyAlpha, isTerrainHash, parseNoData, renderRaster, TILE_SIZE, type Raster, type RenderMetadata } from "./cog-render";
import type { Projection } from "./proj";

/** Web Mercator's latitude limit, `atan(sinh(π))` in degrees (≈ 85.0511°). */
export const MAX_LATITUDE = (Math.atan(Math.sinh(Math.PI)) * 180) / Math.PI;

/** The equator's length on Web Mercator's sphere, in metres. */
const EARTH_CIRCUMFERENCE = 2 * Math.PI * 6378137;

/** Metres in a degree of latitude (and of longitude at the equator) on that sphere. */
const METRES_PER_DEGREE = EARTH_CIRCUMFERENCE / 360;

const PIXELS = TILE_SIZE * TILE_SIZE;

/** The longitude of global pixel column `gx` at a zoom of `n` (= 256·2^z) pixels around the world. */
export function longitudeAt(gx: number, n: number): number {
  return (gx / n) * 360 - 180;
}

/** The latitude of global pixel row `gy` (closed-form inverse Mercator), clamped to ±{@link MAX_LATITUDE}. */
export function latitudeAt(gy: number, n: number): number {
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * gy) / n))) * 180) / Math.PI;
  return Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, lat));
}

/** A COG in longitude/latitude or a projected CRS, opened for warping. */
export interface WarpSource {
  /** The data images, finest first (the full-resolution image, then its overviews). */
  images: GeoTIFFImage[];
  /** The mask images (a GDAL internal mask, one per data image). */
  masks: GeoTIFFImage[];
  /** The full-resolution image's north-west corner and pixel size, in degrees, or the projected CRS's units. */
  west: number;
  north: number;
  resX: number;
  resY: number;
  /** The full-resolution image's size, in pixels. */
  width: number;
  height: number;
  /**
   * The file's extent in longitude/latitude, `[west, south, east, north]`,
   * latitudes within ±{@link MAX_LATITUDE}; a projected file's longitudes
   * as its projection gives them (past ±180° for a file across 180°).
   */
  bounds: [number, number, number, number];
  /** A projected file's transformation (the `proj` chunk); absent for longitude/latitude (the closed form). */
  projection?: Projection | undefined;
  /** What the renderers read (as the plugin's metadata). */
  metadata: RenderMetadata;
  /** The file's `Artist` tag, the TileJSON attribution (as the plugin gives it). */
  artist: string | undefined;
}

/** Which of ExtraSamples is alpha (1 associated, 2 unassociated), as the plugin reads it. */
function alphaSample(extraSamples: ArrayLike<number> | undefined, samplesPerPixel: number | undefined) {
  if (extraSamples === undefined || samplesPerPixel === undefined) return {};
  const values = Array.from(extraSamples);
  const index = values.findIndex((value) => value === 1 || value === 2);
  if (index === -1) return {};
  return { alphaBand: samplesPerPixel - values.length + index, premultipliedAlpha: values[index] === 1 };
}

/**
 * A projected extent in longitude/latitude: its edges (129 points each) and
 * a 33 × 33 grid over it, each taken to longitude/latitude and kept only if
 * the projection takes it back to where it was — outside its domain (the
 * corners of a whole-world Mollweide) proj4 answers with a clamped point
 * elsewhere, which would cut the extent short. Padded 1 % (no edge tile is
 * left out); longitudes as the projection gives them (past ±180° across
 * 180°), or every longitude when they go all the way round (a world file,
 * a pole inside); latitudes within ±{@link MAX_LATITUDE}. `undefined` when
 * nothing of it can be placed.
 */
export function lonLatBounds(projection: Projection, extent: readonly number[]): [number, number, number, number] | undefined {
  const [x0, y0, x1, y1] = extent as [number, number, number, number];
  if (![x0, y0, x1, y1].every(Number.isFinite)) return undefined;
  const tolerance = 1e-7 * Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  const take = (x: number, y: number) => {
    const [lon, lat] = projection.toLonLat(x, y);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return;
    const [bx, by] = projection.fromLonLat(lon, lat);
    if (!(Math.abs(bx - x) <= tolerance && Math.abs(by - y) <= tolerance)) return;
    [w, s, e, n] = [Math.min(w, lon), Math.min(s, lat), Math.max(e, lon), Math.max(n, lat)];
  };
  for (let i = 0; i <= 128; i++) {
    const [x, y] = [x0 + ((x1 - x0) * i) / 128, y0 + ((y1 - y0) * i) / 128];
    take(x, y0);
    take(x, y1);
    take(x0, y);
    take(x1, y);
  }
  for (let j = 1; j < 32; j++) for (let i = 1; i < 32; i++) take(x0 + ((x1 - x0) * i) / 32, y0 + ((y1 - y0) * j) / 32);
  if (!(w < e && s < n)) return undefined;
  const [dx, dy] = [(e - w) * 0.01, (n - s) * 0.01];
  const clamp = (lat: number) => Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, lat));
  // All the way round once padded: every longitude (not a band past ±180°).
  const round = e - w + 2 * dx >= 360;
  return [round ? -180 : w - dx, clamp(s - dy), round ? 180 : e + dx, clamp(n + dy)];
}

/**
 * Open a GeoTIFF in longitude/latitude, or in a projected CRS, for warping:
 * its images, its georeferencing and the metadata the renderers read.
 *
 * @param projection - A projected file's transformation (from the `proj`
 *   chunk); none for longitude/latitude.
 * @throws {Error} When the file isn't georeferenced by a pixel size and an
 *   origin without rotation, or a projected file's extent can't be placed.
 */
export async function warpSource(tiff: GeoTIFF, projection?: Projection): Promise<WarpSource> {
  const first = await tiff.getImage(0);
  const [resX, negResY] = first.getResolution() as number[];
  const resY = -negResY!;
  // The image's north-west corner, as the header reader takes it
  // (formats/cog-header): the tie point's raster (i, j) carried back to
  // pixel (0, 0) — geotiff.js's getOrigin() ignores it — and, for
  // PixelIsPoint, half a pixel further west and north.
  const tie = first.fileDirectory.getValue("ModelTiepoint") as ArrayLike<number> | undefined;
  let [west, north] = tie && tie.length >= 6 ? [tie[3]! - tie[0]! * resX!, tie[4]! + tie[1]! * resY] : (first.getOrigin() as number[]);
  if (first.getGeoKeys()?.GTRasterTypeGeoKey === 2) {
    west = west! - resX! / 2;
    north = north! + resY / 2;
  }
  if (![west, north, resX, resY].every((v) => Number.isFinite(v)) || !(resX! > 0) || !(resY > 0)) {
    throw new Error("the GeoTIFF's georeferencing (a pixel size and an origin, without rotation) can't be read");
  }
  const images: GeoTIFFImage[] = [];
  const masks: GeoTIFFImage[] = [];
  const count = await tiff.getImageCount();
  for (let i = 0; i < count; i++) {
    const image = await tiff.getImage(i);
    const subfileType = Number((await image.fileDirectory.loadValue("NewSubfileType")) ?? 0);
    (subfileType & 4 ? masks : images).push(image);
  }
  images.sort((a, b) => b.getWidth() - a.getWidth());

  const dir = first.fileDirectory;
  const gdal = (await first.getGDALMetadata(0)) as Record<string, unknown> | null;
  const rawNoData = await dir.loadValue("GDAL_NODATA");
  const bitsPerSample = (await dir.loadValue("BitsPerSample")) as ArrayLike<number> | undefined;
  const colorMap = (await dir.loadValue("ColorMap")) as ArrayLike<number> | undefined;
  const extraSamples = (await dir.loadValue("ExtraSamples")) as ArrayLike<number> | undefined;
  const samplesPerPixel = (await dir.loadValue("SamplesPerPixel")) as number | undefined;
  const artist = await dir.loadValue("Artist");
  const metadata: RenderMetadata = {
    offset: typeof gdal?.["OFFSET"] === "string" ? parseFloat(gdal["OFFSET"]) : 0,
    scale: typeof gdal?.["SCALE"] === "string" ? parseFloat(gdal["SCALE"]) : 1,
    noData: typeof rawNoData === "string" ? parseNoData(rawNoData) : (first.getGDALNoData() ?? undefined),
    photometricInterpretation: (await dir.loadValue("PhotometricInterpretation")) as number | undefined,
    bitsPerSample: bitsPerSample ? Array.from(bitsPerSample) : undefined,
    colorMap: colorMap ? Array.from(colorMap) : undefined,
    ...alphaSample(extraSamples, samplesPerPixel ?? bitsPerSample?.length),
  };

  const width = first.getWidth();
  const height = first.getHeight();
  const clampLat = (lat: number) => Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, lat));
  const east = west! + width * resX!;
  // A grid past 180° east (0–360° longitudes, as climate data is written) is
  // read modulo 360° (readWarpedTile): its tiles are the whole world's.
  const wraps = east > 180.5 || west! < -180.5;
  let bounds: [number, number, number, number] | undefined = [
    wraps ? -180 : Math.max(-180, west!),
    clampLat(north! - height * resY),
    wraps ? 180 : Math.min(180, east),
    clampLat(north!),
  ];
  if (projection) {
    bounds = lonLatBounds(projection, [west!, north! - height * resY, east, north!]);
    if (!bounds) throw new Error(`the GeoTIFF's extent can't be placed in longitude/latitude through ${projection.name}`);
  }
  return {
    images,
    masks,
    west: west!,
    north: north!,
    resX: resX!,
    resY,
    width,
    height,
    bounds,
    metadata,
    artist: typeof artist === "string" ? artist : undefined,
    ...(projection ? { projection } : {}),
  };
}

/** `a − b` in degrees of longitude, within ±180° (a projection may give a longitude 360° from the map's). */
function lonDelta(a: number, b: number): number {
  return ((((a - b) % 360) + 540) % 360) - 180;
}

/**
 * An image's pixel size in metres at a point. In longitude/latitude, its
 * larger side (a degree of longitude is `cos(latitude)` of a degree of
 * latitude). In a projected CRS, the side of a square of the pixel's ground
 * area: its sides are taken through the projection to longitude/latitude,
 * so its scale factor there counts, and so does shear — at Mollweide's
 * outer meridians a pixel is a long thin parallelogram, and its longer side
 * would choose an image four times too fine. (The pixel's nominal size in
 * the CRS's unit when the point has no image.)
 */
function pixelMetres(source: WarpSource, image: GeoTIFFImage, lon: number, lat: number): number {
  const resX = (source.resX * source.width) / image.getWidth();
  const resY = (source.resY * source.height) / image.getHeight();
  const cos = Math.cos((lat * Math.PI) / 180);
  const projection = source.projection;
  if (!projection) return Math.max(resX * cos, resY) * METRES_PER_DEGREE;
  const [x, y] = projection.fromLonLat(lon, lat);
  /** A step in the CRS as a ground vector, in metres east and north. */
  const step = (dx: number, dy: number) => {
    const [l, b] = projection.toLonLat(x + dx, y + dy);
    return [lonDelta(l, lon) * cos * METRES_PER_DEGREE, (b - lat) * METRES_PER_DEGREE] as const;
  };
  const [ax, ay] = step(resX, 0);
  const [bx, by] = step(0, resY);
  const metres = Math.sqrt(Math.abs(ax * by - ay * bx));
  return Number.isFinite(metres) && metres > 0 ? metres : Math.max(resX, resY) * projection.linearUnitMeters;
}

/**
 * Which image a tile reads, and how many of that image's pixels span one
 * of the tile's (the mesh's tolerance grows with it).
 */
function levelFor(source: WarpSource, z: number, y: number, x?: number): { index: number; ratio: number } {
  const n = TILE_SIZE * 2 ** z;
  const lat = latitudeAt((y + 0.5) * TILE_SIZE, n);
  const lon = x === undefined ? (source.bounds[0] + source.bounds[2]) / 2 : longitudeAt((x + 0.5) * TILE_SIZE, n);
  const tilePixel = (EARTH_CIRCUMFERENCE * Math.cos((lat * Math.PI) / 180)) / n;
  let index = 0;
  let size = pixelMetres(source, source.images[0]!, lon, lat);
  source.images.forEach((image, i) => {
    if (i === 0) return;
    const metres = pixelMetres(source, image, lon, lat);
    if (metres <= tilePixel) [index, size] = [i, metres];
  });
  return { index, ratio: tilePixel / size };
}

/**
 * Which image a tile reads (an index into {@link WarpSource.images}): the
 * coarsest whose pixel is no larger than the tile's pixel at the tile's
 * centre; the finest when none is.
 *
 * @param x - The tile's column: where a projected file's pixel is measured
 *   (the centre of the file's extent when absent). Longitude/latitude
 *   needs only the row.
 */
export function overviewFor(source: WarpSource, z: number, y: number, x?: number): number {
  return levelFor(source, z, y, x).index;
}

/**
 * TileJSON bounds within ±180°, as MapLibre reads them (it clamps any past
 * them): an extent wholly past 180° moved by 360°; one across 180° is every
 * longitude (`fitTo` frames the file from the preflight's own bounds).
 */
function tileJsonBounds([w, s, e, n]: readonly number[]): [number, number, number, number] {
  const shift = e! <= -180 ? 360 : w! >= 180 ? -360 : 0;
  const [west, east] = [w! + shift, e! + shift];
  return west < -180 || east > 180 ? [-180, s!, 180, n!] : [west, s!, east, n!];
}

/**
 * The source's TileJSON: its extent, and the zoom at which a tile pixel
 * matches its finest pixel at its centre (MapLibre draws closer zooms from
 * that one, as for the plugin's files).
 *
 * @param url - The `cog://` URL the source requested (its fragment kept).
 */
export function warpTileJson(source: WarpSource, url: string): Record<string, unknown> {
  const [w, s, e, n] = source.bounds;
  const lat = (s + n) / 2;
  const cos = Math.cos((lat * Math.PI) / 180);
  const finest = pixelMetres(source, source.images[0]!, (w + e) / 2, lat);
  const maxzoom = Math.max(0, Math.round(Math.log2((EARTH_CIRCUMFERENCE * cos) / (TILE_SIZE * finest))));
  return {
    tilejson: "2.2.0",
    tiles: [`${url}/{z}/{x}/{y}`],
    ...(source.artist ? { attribution: source.artist } : {}),
    minzoom: 0,
    maxzoom,
    bounds: tileJsonBounds(source.bounds),
  };
}

/** A tile's raster, read from the file: every sample, nearest pixel. */
export interface WarpedTile {
  /** Interleaved, `256 × 256 × samples`, the plugin's fill value where the file has no pixel. */
  raster: Raster;
  /** 1 where the tile pixel lies inside the file, 0 outside. */
  covered: Uint8Array;
  /** The mask band's value per tile pixel (0: masked out), when the file has a mask. */
  mask: Uint8Array | undefined;
}

/** For each output pixel along one axis, the source pixel it takes (−1 outside the image). */
function sourceIndexes(at: (i: number) => number, size: number): Int32Array {
  const out = new Int32Array(TILE_SIZE);
  for (let i = 0; i < TILE_SIZE; i++) {
    const index = Math.floor(at(i));
    out[i] = index >= 0 && index < size ? index : -1;
  }
  return out;
}

/** A pixel window of an image, `[left, top, right, bottom]` (right and bottom exclusive). */
type Window = [number, number, number, number];

function inside(window: Window, col: number, row: number): boolean {
  return col >= window[0] && col < window[2] && row >= window[1] && row < window[3];
}

function areaOf(windows: readonly Window[]): number {
  return windows.reduce((sum, w) => sum + (w[2] - w[0]) * (w[3] - w[1]), 0);
}

/** Columns (or rows) further apart than this, with nothing taken between them, are read as separate windows. */
const WINDOW_GAP = 256;

/**
 * The windows to read for a tile's source pixels (`−1`: none): their
 * bounding box — or, when the pixels lie in groups far apart (a tile across
 * the seam of a world file centred off Greenwich takes both of its edges; a
 * 0–360° grid's tile across 0° likewise), one window per group, split on a
 * gap of more than {@link WINDOW_GAP} columns, then within each group on a
 * gap in rows. Empty for none.
 */
function windowsOf(cols: Int32Array, rows: Int32Array): Window[] {
  const used: number[] = [];
  for (let p = 0; p < PIXELS; p++) if (cols[p]! >= 0 && rows[p]! >= 0) used.push(p);
  if (used.length === 0) return [];
  /** Groups of the pixels `of`, split where `key` (sorted) jumps by more than the gap. */
  const groups = (of: number[], key: Int32Array): number[][] => {
    const sorted = of.slice().sort((a, b) => key[a]! - key[b]!);
    const out: number[][] = [[]];
    for (let i = 0; i < sorted.length; i++) {
      if (i > 0 && key[sorted[i]!]! - key[sorted[i - 1]!]! > WINDOW_GAP) out.push([]);
      out[out.length - 1]!.push(sorted[i]!);
    }
    return out;
  };
  const box = (of: number[]): Window => {
    let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of of) {
      const col = cols[p]!;
      const row = rows[p]!;
      if (col < left) left = col;
      if (col > right) right = col;
      if (row < top) top = row;
      if (row > bottom) bottom = row;
    }
    return [left, top, right + 1, bottom + 1];
  };
  // One box when it is compact (the usual tile): no sorting.
  const whole = box(used);
  if ((whole[2] - whole[0]) <= 4 * TILE_SIZE && whole[3] - whole[1] <= 4 * TILE_SIZE) return [whole];
  return groups(used, cols).flatMap((group) => groups(group, rows).map(box));
}

/** Cells of the mesh along each side of a tile (each {@link TILE_SIZE} / 16 = 16 pixels). */
export const MESH_CELLS = 16;

/** A projected file's pixel grid: its north-west corner and pixel size, in its CRS's units. */
export interface PixelGrid {
  west: number;
  north: number;
  resX: number;
  resY: number;
}

/**
 * Where each pixel of a Web Mercator tile falls in a projected file's
 * image, through the mesh: `x` (column) and `y` (row) in the image's pixel
 * units, continuous (pixel `i` spans `[i, i + 1)`), row by row from the
 * tile's north-west corner; `NaN` where a pixel has no position (outside
 * the projection's domain).
 *
 * @param grid - The image's georeferencing (an overview's pixel size).
 * @param size - The image's size, for skipping cells wholly outside it.
 * @param tolerance - The largest error, in the image's pixels, a cell's
 *   interpolation may show at its centre before it is split.
 */
export function meshCoordinates(
  projection: Projection,
  grid: PixelGrid,
  { z, x, y }: { z: number; x: number; y: number },
  size: { width: number; height: number },
  tolerance = 0.5
): { x: Float64Array; y: Float64Array } {
  const n = TILE_SIZE * 2 ** z;
  const outX = new Float64Array(PIXELS).fill(NaN);
  const outY = new Float64Array(PIXELS).fill(NaN);
  const known = new Map<number, [number, number]>();
  /**
   * A point of the tile (pixels from its north-west corner, in half-pixel
   * steps) in the image's pixels, each worked out once; NaN where it has
   * none, or none that maps back.
   */
  const exact = (u: number, v: number): [number, number] => {
    const key = u * 2 * 1024 + v * 2;
    const seen = known.get(key);
    if (seen) return seen;
    let point: [number, number] = [NaN, NaN];
    const lon = longitudeAt(x * TILE_SIZE + u, n);
    const lat = latitudeAt(y * TILE_SIZE + v, n);
    const [px, py] = projection.fromLonLat(lon, lat);
    if (Number.isFinite(px) && Number.isFinite(py)) {
      // Outside a projection's domain proj4 may still answer (a transverse
      // Mercator far from its meridian), with a point that maps elsewhere.
      const [back, backLat] = projection.toLonLat(px, py);
      if (Math.abs(lonDelta(back, lon)) < 1e-6 && Math.abs(backLat - lat) < 1e-6) {
        point = [(px - grid.west) / grid.resX, (grid.north - py) / grid.resY];
      }
    }
    known.set(key, point);
    return point;
  };
  /** Whether every one of these points lies more than a pixel off the same side of the image. */
  const outside = (points: ReadonlyArray<readonly [number, number]>) =>
    points.every((p) => p[0] < -1) ||
    points.every((p) => p[0] > size.width + 1) ||
    points.every((p) => p[1] < -1) ||
    points.every((p) => p[1] > size.height + 1);
  /** How far `point` lies from the straight line between `a` and `b` at its middle. */
  const bend = (a: readonly [number, number], b: readonly [number, number], point: readonly [number, number]) =>
    Math.hypot((a[0] + b[0]) / 2 - point[0], (a[1] + b[1]) / 2 - point[1]);
  /**
   * A square cell `side` pixels wide at (u, v): interpolated from its
   * corners when its centre and the middles of its sides lie within the
   * tolerance of the interpolation; split in four otherwise.
   */
  const cell = (u: number, v: number, side: number) => {
    if (side === 1) {
      const [px, py] = exact(u + 0.5, v + 0.5);
      outX[v * TILE_SIZE + u] = px;
      outY[v * TILE_SIZE + u] = py;
      return;
    }
    const half = side / 2;
    const nw = exact(u, v);
    const ne = exact(u + side, v);
    const sw = exact(u, v + side);
    const se = exact(u + side, v + side);
    const corners = [nw, ne, sw, se];
    const finite = corners.filter((c) => Number.isFinite(c[0])).length;
    // Wholly outside the projection's domain: no pixel.
    if (finite === 0) return;
    const centre = exact(u + half, v + half);
    const north = exact(u + half, v);
    const south = exact(u + half, v + side);
    const west = exact(u, v + half);
    const east = exact(u + side, v + half);
    const middles = [centre, north, south, west, east];
    if (finite === 4 && middles.every((m) => Number.isFinite(m[0]))) {
      if (outside([...corners, ...middles])) return;
      const centreError = Math.hypot((nw[0] + ne[0] + sw[0] + se[0]) / 4 - centre[0], (nw[1] + ne[1] + sw[1] + se[1]) / 4 - centre[1]);
      const error = Math.max(centreError, bend(nw, ne, north), bend(sw, se, south), bend(nw, sw, west), bend(ne, se, east));
      if (error <= tolerance) {
        for (let j = 0; j < side; j++) {
          const fv = (j + 0.5) / side;
          const westX = nw[0] + (sw[0] - nw[0]) * fv;
          const westY = nw[1] + (sw[1] - nw[1]) * fv;
          const eastX = ne[0] + (se[0] - ne[0]) * fv;
          const eastY = ne[1] + (se[1] - ne[1]) * fv;
          const row = (v + j) * TILE_SIZE + u;
          for (let i = 0; i < side; i++) {
            const fu = (i + 0.5) / side;
            outX[row + i] = westX + (eastX - westX) * fu;
            outY[row + i] = westY + (eastY - westY) * fu;
          }
        }
        return;
      }
    }
    // Curved more than the tolerance, or across the domain's edge: four cells.
    cell(u, v, half);
    cell(u + half, v, half);
    cell(u, v + half, half);
    cell(u + half, v + half, half);
  };
  const step = TILE_SIZE / MESH_CELLS;
  for (let b = 0; b < MESH_CELLS; b++) for (let a = 0; a < MESH_CELLS; a++) cell(a * step, b * step, step);
  return { x: outX, y: outY };
}

/** Whether a tile's longitude/latitude box meets the file's extent (or its copy 360° east or west). */
function tileMeetsBounds(source: WarpSource, { z, x, y }: { z: number; x: number; y: number }): boolean {
  const n = TILE_SIZE * 2 ** z;
  const [w, s, e, north] = source.bounds;
  const west = longitudeAt(x * TILE_SIZE, n);
  const east = longitudeAt((x + 1) * TILE_SIZE, n);
  if (latitudeAt((y + 1) * TILE_SIZE, n) > north || latitudeAt(y * TILE_SIZE, n) < s) return false;
  return [-360, 0, 360].some((shift) => west < e + shift && east > w + shift);
}

/**
 * For each pixel of a tile, the source pixel (column and row of the image
 * read) it takes, `−1` for none: by the closed form for longitude/latitude,
 * through the mesh for a projected file.
 */
function samplePixels(
  source: WarpSource,
  image: GeoTIFFImage,
  tile: { z: number; x: number; y: number },
  tolerance: number
): { cols: Int32Array; rows: Int32Array } {
  const width = image.getWidth();
  const height = image.getHeight();
  const resX = (source.resX * source.width) / width;
  const resY = (source.resY * source.height) / height;
  const cols = new Int32Array(PIXELS).fill(-1);
  const rows = new Int32Array(PIXELS).fill(-1);
  const projection = source.projection;
  if (projection) {
    if (!tileMeetsBounds(source, tile)) return { cols, rows };
    const grid = { west: source.west, north: source.north, resX, resY };
    const mesh = meshCoordinates(projection, grid, tile, { width, height }, tolerance);
    for (let p = 0; p < PIXELS; p++) {
      const col = Math.floor(mesh.x[p]!);
      const row = Math.floor(mesh.y[p]!);
      if (col >= 0 && col < width && row >= 0 && row < height) {
        cols[p] = col;
        rows[p] = row;
      }
    }
    return { cols, rows };
  }
  const n = TILE_SIZE * 2 ** tile.z;
  // Longitude east of the file's west edge, modulo 360°: a 0–360° grid's
  // eastern half is the map's west of 0° (a grid within ±180° reads as before).
  const east = (lon: number) => (((lon - source.west) % 360) + 360) % 360;
  const across = sourceIndexes((i) => east(longitudeAt(tile.x * TILE_SIZE + i + 0.5, n)) / resX, width);
  const down = sourceIndexes((j) => (source.north - latitudeAt(tile.y * TILE_SIZE + j + 0.5, n)) / resY, height);
  for (let j = 0; j < TILE_SIZE; j++) {
    if (down[j]! < 0) continue;
    for (let i = 0; i < TILE_SIZE; i++) {
      if (across[i]! < 0) continue;
      cols[j * TILE_SIZE + i] = across[i]!;
      rows[j * TILE_SIZE + i] = down[j]!;
    }
  }
  return { cols, rows };
}

/**
 * Read one Web Mercator tile's pixels from the file.
 *
 * @param pool - geotiff.js's worker pool (none: decode on this thread).
 * @param signal - Cancels the read (a tile MapLibre no longer wants).
 */
export async function readWarpedTile(
  source: WarpSource,
  { z, x, y }: { z: number; x: number; y: number },
  pool?: Pool,
  signal?: AbortSignal
): Promise<WarpedTile> {
  let { index, ratio } = levelFor(source, z, y, x);
  let image = source.images[index]!;
  // Half a source pixel; half a tile pixel once a tile pixel spans more
  // than two of the image's (zoomed out past the coarsest overview).
  let { cols, rows } = samplePixels(source, image, { z, x, y }, 0.5 * Math.max(1, ratio / 2));
  let windows = windowsOf(cols, rows);
  // At most 16 tiles' worth of the image's pixels: a tile where the
  // projection stretches the pixel grid far (a pole, a world file's edge)
  // reads a coarser image instead.
  while (index < source.images.length - 1 && areaOf(windows) > 16 * PIXELS * Math.max(1, ratio) ** 2) {
    const next = source.images[index + 1]!;
    ratio *= next.getWidth() / image.getWidth();
    [index, image] = [index + 1, next];
    ({ cols, rows } = samplePixels(source, image, { z, x, y }, 0.5 * Math.max(1, ratio / 2)));
    windows = windowsOf(cols, rows);
  }
  const width = image.getWidth();
  const height = image.getHeight();

  const samples = image.getSamplesPerPixel();
  // The plugin's fill: the noData value, else Infinity (0 in an integer array).
  const noData = source.metadata.noData;
  const fill = noData === undefined || Number.isNaN(noData) ? Infinity : noData;
  const covered = new Uint8Array(PIXELS);
  if (windows.length === 0) {
    const raster = new (arrayTypeOf(image))(PIXELS * samples);
    raster.fill(fill);
    return { raster, covered, mask: undefined };
  }
  const read = async (from: GeoTIFFImage, window: Window) =>
    (await from.readRasters({ window, interleave: true, ...(pool ? { pool } : {}), ...(signal ? { signal } : {}) })) as unknown as Raster;
  const maskImage = source.masks.find((m) => m.getWidth() === width && m.getHeight() === height);
  const reads = await Promise.all(
    windows.map((window) => Promise.all([read(image, window), maskImage ? read(maskImage, window) : undefined]))
  );

  const raster = new (reads[0]![0].constructor as new (length: number) => Raster)(PIXELS * samples);
  raster.fill(fill);
  const mask = maskImage ? new Uint8Array(PIXELS) : undefined;
  for (let pixel = 0; pixel < PIXELS; pixel++) {
    const col = cols[pixel]!;
    const row = rows[pixel]!;
    if (col < 0 || row < 0) continue;
    // The window holding this source pixel (one, or one per side of a seam).
    let w = 0;
    while (w < windows.length - 1 && !inside(windows[w]!, col, row)) w++;
    const window = windows[w]!;
    const [data, maskData] = reads[w]!;
    const from = (row - window[1]) * (window[2] - window[0]) + col - window[0];
    for (let s = 0; s < samples; s++) raster[pixel * samples + s] = data[from * samples + s]!;
    covered[pixel] = 1;
    if (mask) mask[pixel] = maskData![from]!;
  }
  return { raster, covered, mask };
}

/** The typed array geotiff.js reads an image's interleaved samples into. */
function arrayTypeOf(image: GeoTIFFImage): new (length: number) => Raster {
  const format = image.getSampleFormat(0);
  const bits = image.getBitsPerSample(0);
  if (format === 3) return bits === 64 ? Float64Array : Float32Array;
  if (format === 2) return bits <= 8 ? Int8Array : bits <= 16 ? Int16Array : Int32Array;
  return bits <= 8 ? Uint8Array : bits <= 16 ? Uint16Array : Uint32Array;
}

/**
 * One tile's RGBA, rendered as the plugin renders a tile: by the URL
 * fragment (without `#`), then the mask band, the alpha sample and the
 * file's edge made transparent (not for `#dem`, which is opaque).
 */
export async function renderWarpedTile(
  source: WarpSource,
  tile: { z: number; x: number; y: number },
  hash: string,
  pool?: Pool
): Promise<Uint8ClampedArray> {
  return renderWarped(source, await readWarpedTile(source, tile, pool), hash);
}

/** A tile's raster (read, or from the {@link WarpTileCache}) rendered by the URL fragment, as {@link renderWarpedTile}. Leaves the raster as it is. */
export function renderWarped(source: WarpSource, { raster, covered, mask }: WarpedTile, hash: string): Uint8ClampedArray {
  const meta = source.metadata;
  // GDAL's precedence (RFC 15), as the plugin applies it: a mask band, then noData, then alpha.
  const rgba = renderRaster(raster, mask ? { ...meta, noData: undefined } : meta, hash);
  if (mask) {
    for (let i = 0; i < PIXELS; i++) if (mask[i] === 0) rgba[i * 4 + 3] = 0;
  }
  if (!isTerrainHash(hash)) {
    if (!mask && meta.noData === undefined && meta.alphaBand !== undefined) {
      applyAlpha(rgba, raster, {
        band: meta.alphaBand,
        bitsPerSample: meta.bitsPerSample?.[meta.alphaBand],
        premultiplied: meta.premultipliedAlpha,
      });
    }
    for (let i = 0; i < PIXELS; i++) if (covered[i] === 0) rgba[i * 4 + 3] = 0;
  }
  return rgba;
}

/** An `AbortError`, as fetch rejects with it. */
function aborted(): Error {
  return Object.assign(new Error("The tile request was aborted"), { name: "AbortError" });
}

/** A promise that rejects with an `AbortError` once `signal` aborts (and never otherwise). */
function onAbort(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => signal.addEventListener("abort", () => reject(aborted()), { once: true }));
}

/**
 * Warped tiles' rasters by file and tile: each decoded once, whatever reads
 * it — a `#dem` hillshade and a `#color:` ramp on the same file share it —
 * with the requests still waiting for one sharing its decode, the
 * {@link maxEntries} most recently used kept (and at most {@link maxBytes}
 * of them). A request MapLibre cancels stops waiting; the decode itself is
 * cancelled once no request waits for it.
 */
export class WarpTileCache {
  private readonly done = new Map<string, WarpedTile>();
  private bytes = 0;
  private readonly flights = new Map<string, { promise: Promise<WarpedTile>; controller: AbortController; waiting: number }>();

  constructor(
    readonly maxEntries = 256,
    readonly maxBytes = 64 * 1024 * 1024
  ) {}

  /**
   * One tile's raster: from the cache, from a decode already under way, or read now.
   *
   * @param key - The file (its URL): the tile is added to it.
   */
  async get(key: string, source: WarpSource, tile: { z: number; x: number; y: number }, signal?: AbortSignal): Promise<WarpedTile> {
    const id = `${key}/${tile.z}/${tile.x}/${tile.y}`;
    const hit = this.done.get(id);
    if (hit) {
      // Most recently used: to the end.
      this.done.delete(id);
      this.done.set(id, hit);
      return hit;
    }
    if (signal?.aborted) throw aborted();
    let flight = this.flights.get(id);
    if (!flight) {
      const controller = new AbortController();
      const promise = readWarpedTile(source, tile, workerPool(), controller.signal);
      const started = { promise, controller, waiting: 0 };
      flight = started;
      this.flights.set(id, started);
      promise.then(
        (read) => {
          if (this.flights.get(id) === started) this.flights.delete(id);
          this.keep(id, read);
        },
        () => {
          if (this.flights.get(id) === started) this.flights.delete(id);
        }
      );
    }
    const current = flight;
    current.waiting++;
    try {
      return await (signal ? Promise.race([current.promise, onAbort(signal)]) : current.promise);
    } finally {
      // The last request waiting gave up: nobody wants the decode.
      if (--current.waiting === 0 && signal?.aborted && this.flights.get(id) === current) {
        this.flights.delete(id);
        current.controller.abort();
      }
    }
  }

  private keep(id: string, tile: WarpedTile): void {
    const size = tile.raster.byteLength + tile.covered.byteLength + (tile.mask?.byteLength ?? 0);
    if (size > this.maxBytes) return;
    this.done.set(id, tile);
    this.bytes += size;
    for (const [old, kept] of this.done) {
      if (this.done.size <= this.maxEntries && this.bytes <= this.maxBytes) break;
      this.done.delete(old);
      this.bytes -= kept.raster.byteLength + kept.covered.byteLength + (kept.mask?.byteLength ?? 0);
    }
  }
}

/** geotiff.js's worker pool for this path: one, started on first use in a browser (none in Node). */
let workers: Pool | undefined;

export function workerPool(): Pool | undefined {
  if (typeof Worker === "undefined") return undefined;
  workers ??= new Pool();
  return workers;
}

/** A rendered tile as MapLibre takes it from a protocol: the same `ImageBitmap` the plugin hands over. */
export function tileBitmap(rgba: Uint8ClampedArray): Promise<ImageBitmap> {
  return createImageBitmap(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, TILE_SIZE, TILE_SIZE));
}
