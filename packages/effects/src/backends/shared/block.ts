/**
 * @file The scene's pixel block: how many drawing-buffer pixels make one picture pixel (ml-5ya9)
 * @module @maplibre-yaml/effects/backends/shared
 *
 * @description
 * A screen pass that declares `block` (the built-in `pixelate`) leaves the
 * frame in square blocks a whole number of frame pixels wide. Layer effects
 * drawn under it read that size as `i.block`, so a "one-pixel" outline or a
 * window grid drawn `i.block` pixels wide lands on exactly one block (a
 * half-open interval one block wide holds exactly one block centre).
 *
 * The screen backend registers a function per map giving the block's CSS
 * size at the current zoom; every backend reads {@link sceneBlock} as it
 * renders, so the effects and the pass agree within a frame.
 */

import type { Map as MapLibreMap } from "maplibre-gl";
import { offscreenScale } from "./budget";

/** A block of `css` CSS pixels at `ratio` frame pixels per CSS pixel: whole frame pixels, at least 1. */
export function blockPixels(css: number, ratio: number): number {
  const b = Math.round(css * ratio);
  return Number.isFinite(b) && b > 1 ? b : 1;
}

/** The map's zoom (0 for a stand-in without `getZoom`). */
export function mapZoom(map: MapLibreMap): number {
  return (map as unknown as { getZoom?: () => number }).getZoom?.() ?? 0;
}

const blocks = new WeakMap<MapLibreMap, () => number>();

/** Register (or with null, clear) the function giving a map's scene block, CSS pixels (0: none). @internal */
export function setSceneBlock(map: MapLibreMap, block: (() => number) | null): void {
  if (block) blocks.set(map, block);
  else blocks.delete(map);
}

/**
 * The scene's block on this map in drawing-buffer pixels: 1 without a
 * blocking screen pass. Past DPR 2 the passes run on a DPR 2 grid
 * (budget.ts), so the block is whole on that grid and may be fractional in
 * device pixels.
 */
export function sceneBlock(map: MapLibreMap): number {
  const css = blocks.get(map)?.() ?? 0;
  if (!(css > 0)) return 1;
  const ratio = (map as unknown as { getPixelRatio?: () => number }).getPixelRatio?.() ?? 1;
  const scale = offscreenScale(map);
  return blockPixels(css, ratio * scale) / scale;
}
