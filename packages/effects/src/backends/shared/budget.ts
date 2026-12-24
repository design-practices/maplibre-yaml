/**
 * @file Memory budgets every backend shares (ml-06fe)
 * @module @maplibre-yaml/effects/backends/shared
 *
 * @description
 * A phone shares one memory budget between the page's JavaScript and the
 * GPU — a few hundred MB on iOS, past which the tab is killed and
 * reloaded. Two things the effects allocate grow with the screen or the
 * session rather than with the document:
 *
 * - **full-frame offscreen targets** (the screen passes' frame copies, the
 *   ground-shadow mask) scale with the drawing buffer, which scales with the
 *   SQUARE of the device pixel ratio: a 390×844 phone at DPR 3 is a
 *   1170×2532 frame, 11.3 MB per RGBA8 target. Past DPR 2 the eye gains
 *   little from them, so they are drawn at most at DPR 2
 *   ({@link offscreenScale}) and sampled up;
 * - **the tile-mesh cache** grows with every tile a pan visits until its
 *   count limit, whatever each mesh weighs; a byte budget bounds it too
 *   (mesh-cache.ts, apart so the screen and shadow chunks don't carry it).
 */

import type { Map as MapLibreMap } from "maplibre-gl";

/** The highest pixel ratio a full-frame offscreen target is drawn at. */
export const OFFSCREEN_MAX_PIXEL_RATIO = 2;

/**
 * The scale of a full-frame offscreen target relative to the drawing buffer:
 * 1 up to {@link OFFSCREEN_MAX_PIXEL_RATIO}, `2 / pixelRatio` above it. A map
 * without `getPixelRatio` (a stand-in) is taken at 1.
 */
export function offscreenScale(map: MapLibreMap): number {
  const ratio = (map as unknown as { getPixelRatio?: () => number }).getPixelRatio?.() ?? 1;
  return Number.isFinite(ratio) && ratio > OFFSCREEN_MAX_PIXEL_RATIO ? OFFSCREEN_MAX_PIXEL_RATIO / ratio : 1;
}

/** A `w × h` drawing buffer at `scale`, whole pixels, at least 1×1. */
export function scaledSize(w: number, h: number, scale: number): [number, number] {
  if (scale >= 1) return [w, h];
  return [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))];
}
