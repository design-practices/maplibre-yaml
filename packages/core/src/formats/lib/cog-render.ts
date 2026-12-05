/**
 * @file The COG plugin's tile renderers, for core's own COG tile path (reprojection U4, R12)
 * @module @maplibre-yaml/core/formats/lib/cog-render
 *
 * @description
 * A COG in longitude/latitude is drawn by core (./cog-warp.ts), beside
 * `@geomatico/maplibre-cog-protocol`, which draws Web Mercator files. Both
 * must look the same: the same photo colours and transparency, the same
 * `#dem` elevation encoding, the same `#color:` ramps. The plugin doesn't
 * export its render step, so it is vendored here: the functions below are
 * the plugin's `render/renderPhoto`, `render/rgba`, `render/renderTerrain`,
 * `render/renderColor`, `render/alpha`, `noData` and the `#color:` parsing
 * of `cogProtocol`'s `renderTile`, as published in version 0.10.0, ported to
 * TypeScript without changing what they compute. The ramp itself
 * (`colorScale`) is the plugin's exported function, not a copy. When the
 * plugin is upgraded, compare these with its `dist/esm/render/` (the unit
 * tests compare their output with the plugin's own).
 *
 * Not vendored: the plugin's custom colour functions (`setColorFunction`)
 * and user mask (`setMask`), which maplibre-yaml doesn't expose.
 *
 * Vendored code: @geomatico/maplibre-cog-protocol 0.10.0,
 * https://github.com/geomatico/maplibre-cog-protocol
 *
 * MIT License
 *
 * Copyright (c) 2024 geomatico
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

import { colorScale } from "@geomatico/maplibre-cog-protocol";

/** The tile size the plugin draws, and so this path too. */
export const TILE_SIZE = 256;
const PIXELS = TILE_SIZE * TILE_SIZE;

/** An interleaved raster of one tile: `TILE_SIZE²` pixels, every sample of each pixel together. */
export type Raster =
  | Uint8Array
  | Int8Array
  | Uint16Array
  | Int16Array
  | Uint32Array
  | Int32Array
  | Float32Array
  | Float64Array;

/** What the renderers read of a COG (the plugin's `CogMetadata`, the fields used). */
export interface RenderMetadata {
  offset: number;
  scale: number;
  noData: number | undefined;
  photometricInterpretation: number | undefined;
  bitsPerSample: number[] | undefined;
  colorMap: number[] | undefined;
  alphaBand?: number;
  premultipliedAlpha?: boolean;
}

// ---------------------------------------------------------------------------
// noData (plugin: noData.js)
// ---------------------------------------------------------------------------

const NOTHING_IS_NO_DATA = (): boolean => false;

/** The noData test for a raster: NaN-aware, float32-rounded, never a match for an undeclared value. */
export function noDataTest(noData: number | undefined, data: Raster): (value: number) => boolean {
  if (noData === undefined) return NOTHING_IS_NO_DATA;
  if (Number.isNaN(noData)) return (value) => Number.isNaN(value);
  const target = data instanceof Float32Array ? Math.fround(noData) : noData;
  return (value) => value === target;
}

/** The `GDAL_NODATA` tag's text as a number (`nan`, `inf`, `-inf` included); undefined when unparsable. */
export function parseNoData(tagValue: string | undefined): number | undefined {
  if (tagValue === undefined) return undefined;
  const text = tagValue.replace(/\0+$/, "").trim().toLowerCase();
  if (text === "nan") return NaN;
  if (text === "inf" || text === "+inf" || text === "infinity" || text === "+infinity") return Infinity;
  if (text === "-inf" || text === "-infinity") return -Infinity;
  const value = Number(text);
  return Number.isNaN(value) ? undefined : value;
}

// ---------------------------------------------------------------------------
// Photo (plugin: render/renderPhoto.js, render/rgba.js)
// ---------------------------------------------------------------------------

type IsNoData = (value: number) => boolean;
const bandsOf = (data: Raster) => data.length / PIXELS;

function fromWhiteIsZero(data: Raster, max: number, isNoData: IsNoData): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(PIXELS * 4);
  const bands = bandsOf(data);
  for (let i = 0; i < PIXELS; i++) {
    const value = 255 - (data[i * bands]! / max) * 255;
    rgba[i * 4] = value;
    rgba[i * 4 + 1] = value;
    rgba[i * 4 + 2] = value;
    rgba[i * 4 + 3] = isNoData(data[i * bands]!) ? 0 : 255;
  }
  return rgba;
}

function fromBlackIsZero(data: Raster, max: number, isNoData: IsNoData): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(PIXELS * 4);
  const bands = bandsOf(data);
  for (let i = 0; i < PIXELS; i++) {
    const value = (data[i * bands]! / max) * 255;
    rgba[i * 4] = value;
    rgba[i * 4 + 1] = value;
    rgba[i * 4 + 2] = value;
    rgba[i * 4 + 3] = isNoData(data[i * bands]!) ? 0 : 255;
  }
  return rgba;
}

function fromRGB(data: Raster, isNoData: IsNoData): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(PIXELS * 4);
  const bands = bandsOf(data);
  for (let i = 0; i < PIXELS; i++) {
    rgba[i * 4] = data[i * bands]!;
    rgba[i * 4 + 1] = data[i * bands + 1]!;
    rgba[i * 4 + 2] = data[i * bands + 2]!;
    rgba[i * 4 + 3] =
      isNoData(data[i * bands]!) && isNoData(data[i * bands + 1]!) && isNoData(data[i * bands + 2]!) ? 0 : 255;
  }
  return rgba;
}

function fromPalette(data: Raster, colorMap: number[], isNoData: IsNoData): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(PIXELS * 4);
  const bands = bandsOf(data);
  const greenOffset = colorMap.length / 3;
  const blueOffset = (colorMap.length / 3) * 2;
  for (let i = 0; i < PIXELS; i++) {
    const mapIndex = data[i * bands]!;
    rgba[i * 4] = (colorMap[mapIndex]! / 65536) * 256;
    rgba[i * 4 + 1] = (colorMap[mapIndex + greenOffset]! / 65536) * 256;
    rgba[i * 4 + 2] = (colorMap[mapIndex + blueOffset]! / 65536) * 256;
    rgba[i * 4 + 3] = isNoData(data[i * bands]!) ? 0 : 255;
  }
  return rgba;
}

function fromCMYK(data: Raster, isNoData: IsNoData): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(PIXELS * 4);
  const bands = bandsOf(data);
  for (let i = 0; i < PIXELS; i++) {
    const c = data[i * bands]!;
    const m = data[i * bands + 1]!;
    const y = data[i * bands + 2]!;
    const k = data[i * bands + 3]!;
    rgba[i * 4] = 255 * ((255 - c) / 256) * ((255 - k) / 256);
    rgba[i * 4 + 1] = 255 * ((255 - m) / 256) * ((255 - k) / 256);
    rgba[i * 4 + 2] = 255 * ((255 - y) / 256) * ((255 - k) / 256);
    rgba[i * 4 + 3] = isNoData(c) && isNoData(m) && isNoData(y) && isNoData(k) ? 0 : 255;
  }
  return rgba;
}

function fromYCbCr(data: Raster, isNoData: IsNoData): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(PIXELS * 4);
  const bands = bandsOf(data);
  for (let i = 0; i < PIXELS; i++) {
    const y = data[i * bands]!;
    const cb = data[i * bands + 1]!;
    const cr = data[i * bands + 2]!;
    rgba[i * 4] = y + 1.402 * (cr - 0x80);
    rgba[i * 4 + 1] = y - 0.34414 * (cb - 0x80) - 0.71414 * (cr - 0x80);
    rgba[i * 4 + 2] = y + 1.772 * (cb - 0x80);
    // noData refers to the decoded colours (GDAL exposes YCbCr as RGB).
    rgba[i * 4 + 3] = isNoData(rgba[i * 4]!) && isNoData(rgba[i * 4 + 1]!) && isNoData(rgba[i * 4 + 2]!) ? 0 : 255;
  }
  return rgba;
}

const Xn = 0.95047;
const Yn = 1.0;
const Zn = 1.08883;

function fromCIELab(data: Raster, isNoData: IsNoData): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(PIXELS * 4);
  const bands = bandsOf(data);
  for (let i = 0; i < PIXELS; i++) {
    const L = data[i * bands]!;
    const a_ = (data[i * bands + 1]! << 24) >> 24; // uint8 to int8
    const b_ = (data[i * bands + 2]! << 24) >> 24;
    let y = (L + 16) / 116;
    let x = a_ / 500 + y;
    let z = y - b_ / 200;
    x = Xn * (x * x * x > 0.008856 ? x * x * x : (x - 16 / 116) / 7.787);
    y = Yn * (y * y * y > 0.008856 ? y * y * y : (y - 16 / 116) / 7.787);
    z = Zn * (z * z * z > 0.008856 ? z * z * z : (z - 16 / 116) / 7.787);
    let r = x * 3.2406 + y * -1.5372 + z * -0.4986;
    let g = x * -0.9689 + y * 1.8758 + z * 0.0415;
    let b = x * 0.0557 + y * -0.204 + z * 1.057;
    r = r > 0.0031308 ? 1.055 * r ** (1 / 2.4) - 0.055 : 12.92 * r;
    g = g > 0.0031308 ? 1.055 * g ** (1 / 2.4) - 0.055 : 12.92 * g;
    b = b > 0.0031308 ? 1.055 * b ** (1 / 2.4) - 0.055 : 12.92 * b;
    rgba[4 * i] = Math.max(0, Math.min(1, r)) * 255;
    rgba[4 * i + 1] = Math.max(0, Math.min(1, g)) * 255;
    rgba[4 * i + 2] = Math.max(0, Math.min(1, b)) * 255;
    rgba[i * 4 + 3] =
      isNoData(data[i * bands]!) && isNoData(data[i * bands + 1]!) && isNoData(data[i * bands + 2]!) ? 0 : 255;
  }
  return rgba;
}

/** A photo tile, by the file's photometric interpretation (plugin: renderPhoto). */
export function renderPhoto(raster: Raster, meta: RenderMetadata): Uint8ClampedArray {
  const max = meta.bitsPerSample?.[0] ? 2 ** meta.bitsPerSample[0] : NaN;
  const isNoData = noDataTest(meta.noData, raster);
  switch (meta.photometricInterpretation) {
    case 0:
      return fromWhiteIsZero(raster, max, isNoData);
    case 1:
      return fromBlackIsZero(raster, max, isNoData);
    case 2:
      return fromRGB(raster, isNoData);
    case 3:
      if (meta.colorMap) return fromPalette(raster, meta.colorMap, isNoData);
      throw new Error("colorMap for paletted image not found.");
    case 5:
      return fromCMYK(raster, isNoData);
    case 6:
      return fromYCbCr(raster, isNoData);
    case 8:
      return fromCIELab(raster, isNoData);
    default:
      throw new Error("Unsupported photometric interpretation.");
  }
}

// ---------------------------------------------------------------------------
// Elevation and colour ramps (plugin: render/renderTerrain.js, render/renderColor.js)
// ---------------------------------------------------------------------------

/** A `#dem` tile: Mapbox Terrain-RGB (−10000 m base, 0.1 m steps), opaque, 0 m where there is no value. */
export function renderTerrain(data: Raster, { offset, scale, noData }: RenderMetadata): Uint8ClampedArray {
  const numBands = bandsOf(data);
  const rgba = new Uint8ClampedArray(PIXELS * 4);
  const base = -10000;
  const interval = 0.1;
  const isNoData = noDataTest(noData, data);
  for (let i = 0; i < PIXELS; i++) {
    const raw = data[i * numBands]!;
    const px = offset + raw * scale;
    const h = Number.isFinite(px) && !isNoData(raw) ? px : 0;
    const v = (h - base) / interval;
    rgba[4 * i] = Math.floor(v / 256 / 256) % 256;
    rgba[4 * i + 1] = Math.floor(v / 256) % 256;
    rgba[4 * i + 2] = v % 256;
    rgba[4 * i + 3] = 255;
  }
  return rgba;
}

interface ColorScaleParams {
  colorScheme: string;
  customColors: string[];
  min: number;
  max: number;
  isReverse: boolean;
  isContinuous: boolean;
}

/** A one-band tile coloured along a ramp; no value, or not a finite one, is transparent. */
export function renderColor(
  data: Raster,
  { offset, scale, noData, colorScale: params }: RenderMetadata & { colorScale: ColorScaleParams }
): Uint8ClampedArray {
  const numBands = bandsOf(data);
  const rgba = new Uint8ClampedArray(PIXELS * 4);
  const interpolate = colorScale(params as Parameters<typeof colorScale>[0]) as (value: number) => number[];
  const isNoData = noDataTest(noData, data);
  for (let i = 0; i < PIXELS; i++) {
    const raw = data[i * numBands]!;
    const px = offset + raw * scale;
    if (isNoData(raw) || !Number.isFinite(px)) {
      rgba[4 * i + 3] = 0;
    } else {
      const color = interpolate(px);
      rgba[4 * i] = color[0]!;
      rgba[4 * i + 1] = color[1]!;
      rgba[4 * i + 2] = color[2]!;
      rgba[4 * i + 3] = 255;
    }
  }
  return rgba;
}

/** The `#color:` fragment's parameters (`color:<scheme or ["#…",…]>,min,max[,modifiers]`), as the plugin reads them. */
function colorParams(hash: string): ColorScaleParams {
  const params = hash.split("color").pop()?.substring(1);
  if (!params) throw new Error("Color params are not defined");
  const customColorsString = params.match(/\[("#([0-9a-fA-F]{3,6})"(,(\s)?)?)+]/)?.[0];
  let colorScheme = "";
  let customColors: string[] = [];
  let minStr: string | undefined;
  let maxStr: string | undefined;
  let modifiers: string | undefined;
  if (customColorsString) {
    customColors = JSON.parse(customColorsString) as string[];
    [minStr, maxStr, modifiers] = params.replace(`${customColorsString},`, "").split(",");
  } else {
    [colorScheme = "", minStr, maxStr, modifiers] = params.split(",");
  }
  return {
    colorScheme,
    customColors,
    min: parseFloat(minStr ?? ""),
    max: parseFloat(maxStr ?? ""),
    isReverse: modifiers?.includes("-") || false,
    isContinuous: modifiers?.includes("c") || false,
  };
}

// ---------------------------------------------------------------------------
// The render step of the plugin's renderTile
// ---------------------------------------------------------------------------

/** Whether a fragment (without its `#`) asks for elevation tiles. */
export const isTerrainHash = (hash: string): boolean => hash.startsWith("dem");

/**
 * A tile's RGBA from its raster, by the URL fragment (without `#`): `dem…`
 * elevation, `color…` a ramp, anything else a photo. The metadata is the
 * one rendering uses (noData already dropped when a mask band decides).
 */
export function renderRaster(raster: Raster, meta: RenderMetadata, hash: string): Uint8ClampedArray {
  if (isTerrainHash(hash)) return renderTerrain(raster, meta);
  if (hash.startsWith("color")) return renderColor(raster, { ...meta, colorScale: colorParams(hash) });
  return renderPhoto(raster, meta);
}

/** Apply a COG's own alpha sample to a rendered tile (plugin: render/alpha.js). */
export function applyAlpha(
  rgba: Uint8ClampedArray,
  raster: Raster,
  { band, bitsPerSample = 8, premultiplied = false }: { band: number; bitsPerSample?: number | undefined; premultiplied?: boolean | undefined }
): void {
  const bands = raster.length / PIXELS;
  if (band >= bands) return;
  const max = 2 ** bitsPerSample - 1;
  for (let i = 0; i < PIXELS; i++) {
    const alpha = (raster[i * bands + band]! / max) * 255;
    if (premultiplied && alpha > 0 && alpha < 255) {
      const factor = 255 / alpha;
      rgba[i * 4] = rgba[i * 4]! * factor;
      rgba[i * 4 + 1] = rgba[i * 4 + 1]! * factor;
      rgba[i * 4 + 2] = rgba[i * 4 + 2]! * factor;
    }
    rgba[i * 4 + 3] = (rgba[i * 4 + 3]! * alpha) / 255;
  }
}
