/**
 * @file Map tiles from a COG in longitude/latitude, warped in the browser (reprojection U4, R10–R12)
 * @module @maplibre-yaml/core/formats/lib/cog-warp
 *
 * @description
 * The COG plugin draws Web Mercator files only. A COG in longitude/latitude
 * (EPSG:4326, and the geographic codes formats/crs accepts) is drawn here
 * instead, in the `cog` chunk beside the plugin ({@link ./cog-reader}
 * routes it): each 256-pixel Web Mercator tile is built from the file by
 * the closed-form inverse Mercator — longitude is linear across a tile,
 * latitude is `atan(sinh(π·(1 − 2·y/n)))` per pixel row — with nearest
 * sampling, so no projection library is needed.
 *
 * - **Overview.** The coarsest image whose pixel, in metres at the tile's
 *   centre latitude, is no larger than the tile's pixel there, in both
 *   directions (a degree of longitude is `cos(latitude)` of a degree of
 *   latitude); the finest image when none is that fine.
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

/** A COG in longitude/latitude, opened for warping. */
export interface WarpSource {
  /** The data images, finest first (the full-resolution image, then its overviews). */
  images: GeoTIFFImage[];
  /** The mask images (a GDAL internal mask, one per data image). */
  masks: GeoTIFFImage[];
  /** The full-resolution image's north-west corner and pixel size, in degrees. */
  west: number;
  north: number;
  resX: number;
  resY: number;
  /** The full-resolution image's size, in pixels. */
  width: number;
  height: number;
  /** The file's extent, `[west, south, east, north]`, latitudes within ±{@link MAX_LATITUDE}. */
  bounds: [number, number, number, number];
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
 * Open a GeoTIFF in longitude/latitude for warping: its images, its
 * georeferencing and the metadata the renderers read.
 *
 * @throws {Error} When the file isn't georeferenced by a pixel size and an
 *   origin without rotation.
 */
export async function warpSource(tiff: GeoTIFF): Promise<WarpSource> {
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
  const bounds: [number, number, number, number] = [
    wraps ? -180 : Math.max(-180, west!),
    clampLat(north! - height * resY),
    wraps ? 180 : Math.min(180, east),
    clampLat(north!),
  ];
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
  };
}

/** An image's pixel size in metres at a latitude whose cosine is `cos`: its larger side. */
function pixelMetres(source: WarpSource, image: GeoTIFFImage, cos: number): number {
  const resX = (source.resX * source.width) / image.getWidth();
  const resY = (source.resY * source.height) / image.getHeight();
  return Math.max(resX * cos, resY) * METRES_PER_DEGREE;
}

/**
 * Which image a tile reads (an index into {@link WarpSource.images}): the
 * coarsest whose pixel is no larger than the tile's pixel at the tile's
 * centre latitude; the finest when none is.
 */
export function overviewFor(source: WarpSource, z: number, y: number): number {
  const n = TILE_SIZE * 2 ** z;
  const cos = Math.cos((latitudeAt((y + 0.5) * TILE_SIZE, n) * Math.PI) / 180);
  const tilePixel = (EARTH_CIRCUMFERENCE * cos) / n;
  let chosen = 0;
  source.images.forEach((image, i) => {
    if (pixelMetres(source, image, cos) <= tilePixel) chosen = i;
  });
  return chosen;
}

/**
 * The source's TileJSON: its extent, and the zoom at which a tile pixel
 * matches its finest pixel at its centre latitude (MapLibre draws closer
 * zooms from that one, as for the plugin's files).
 *
 * @param url - The `cog://` URL the source requested (its fragment kept).
 */
export function warpTileJson(source: WarpSource, url: string): Record<string, unknown> {
  const [w, s, e, n] = source.bounds;
  const cos = Math.cos((((s + n) / 2) * Math.PI) / 180);
  const finest = pixelMetres(source, source.images[0]!, cos);
  const maxzoom = Math.max(0, Math.round(Math.log2((EARTH_CIRCUMFERENCE * cos) / (TILE_SIZE * finest))));
  return {
    tilejson: "2.2.0",
    tiles: [`${url}/{z}/{x}/{y}`],
    ...(source.artist ? { attribution: source.artist } : {}),
    minzoom: 0,
    maxzoom,
    bounds: [w, s, e, n],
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

/** The smallest window `[left, top, right, bottom]` holding every source index, or undefined for none. */
function windowOf(cols: Int32Array, rows: Int32Array): [number, number, number, number] | undefined {
  const valid = (a: Int32Array) => Array.from(a).filter((v) => v >= 0);
  const c = valid(cols);
  const r = valid(rows);
  if (c.length === 0 || r.length === 0) return undefined;
  return [Math.min(...c), Math.min(...r), Math.max(...c) + 1, Math.max(...r) + 1];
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
  const index = overviewFor(source, z, y);
  const image = source.images[index]!;
  const width = image.getWidth();
  const height = image.getHeight();
  const resX = (source.resX * source.width) / width;
  const resY = (source.resY * source.height) / height;
  const n = TILE_SIZE * 2 ** z;
  // Longitude east of the file's west edge, modulo 360°: a 0–360° grid's
  // eastern half is the map's west of 0° (a grid within ±180° reads as before).
  const east = (lon: number) => (((lon - source.west) % 360) + 360) % 360;
  const cols = sourceIndexes((i) => east(longitudeAt(x * TILE_SIZE + i + 0.5, n)) / resX, width);
  const rows = sourceIndexes((j) => (source.north - latitudeAt(y * TILE_SIZE + j + 0.5, n)) / resY, height);
  const window = windowOf(cols, rows);

  const samples = image.getSamplesPerPixel();
  // The plugin's fill: the noData value, else Infinity (0 in an integer array).
  const noData = source.metadata.noData;
  const fill = noData === undefined || Number.isNaN(noData) ? Infinity : noData;
  const covered = new Uint8Array(PIXELS);
  if (!window) {
    const raster = new (arrayTypeOf(image))(PIXELS * samples);
    raster.fill(fill);
    return { raster, covered, mask: undefined };
  }
  // A 0–360° grid's tile across 0° takes columns from both ends: the window
  // is then the rows' whole width.
  const read = async (from: GeoTIFFImage) =>
    (await from.readRasters({ window, interleave: true, ...(pool ? { pool } : {}), ...(signal ? { signal } : {}) })) as unknown as Raster;
  const maskImage = source.masks.find((m) => m.getWidth() === width && m.getHeight() === height);
  const [data, maskData] = await Promise.all([read(image), maskImage ? read(maskImage) : undefined]);

  const raster = new (data.constructor as new (length: number) => Raster)(PIXELS * samples);
  raster.fill(fill);
  const mask = maskData ? new Uint8Array(PIXELS) : undefined;
  const windowWidth = window[2] - window[0];
  for (let j = 0; j < TILE_SIZE; j++) {
    const row = rows[j]!;
    if (row < 0) continue;
    const rowStart = (row - window[1]) * windowWidth;
    for (let i = 0; i < TILE_SIZE; i++) {
      const col = cols[i]!;
      if (col < 0) continue;
      const pixel = j * TILE_SIZE + i;
      const from = rowStart + col - window[0];
      for (let s = 0; s < samples; s++) raster[pixel * samples + s] = data[from * samples + s]!;
      covered[pixel] = 1;
      if (mask) mask[pixel] = maskData![from]!;
    }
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
