/*! @license Copyright 2025 Deltares. SPDX-License-Identifier: MIT. Adapted from @deltares/webgl-streamline-visualizer 5.2.0 (https://github.com/Deltares/webgl-streamline-visualizer). Full notice: THIRD_PARTY_NOTICES.md */
/**
 * @file The flow layer's spawn table: where on screen a particle may respawn (flow and field layers U4)
 * @module @maplibre-yaml/core/formats/lib/flow/spawn
 *
 * @description
 * A particle that dies (too old, off screen, in a calm or missing cell)
 * respawns at a random point of the screen that shows the field. The
 * screen is sampled on the CPU as a {@link SPAWN_TABLE_SIZE}² table over the
 * canvas, with the map's own `unproject`/`project` — whatever the
 * projection, through the globe/mercator transition, with no projection
 * math of ours (KTD3). Each cell holds the unit vector of its centre's
 * lon/lat and an acceptance:
 *
 * - 0 for **sky**: a pixel whose unprojected point doesn't project back to
 *   within a pixel of it (the globe's unproject answers the horizon there);
 * - 0 beyond Mercator's ±85.05° (particles stop there, as the fork's do);
 * - 0 where the field has **no data** (or lies outside it);
 * - otherwise 1/n, where n world copies of the point are on screen
 *   ({@link worldCopiesAt}): a point the screen shows three times is drawn
 *   three times, so it is spawned a third as often.
 *
 * The propagate shader picks a random spot in the table, rejects it unless
 * all four surrounding cells accept (with the smallest acceptance as the
 * probability), and interpolates their unit vectors. Pure; the layer
 * uploads the table as an `RGBA32F` texture. Forked from Deltares'
 * `GeographicStreamlineLayer` spawn table (5.2.0).
 */

/** Cells per side of the table. */
export const SPAWN_TABLE_SIZE = 32;

/** Web Mercator's latitude limit (MapLibre's `MAX_VALID_LATITUDE`). */
const MAX_LATITUDE = 85.051129;

/** The parts of a MapLibre map the table needs (CSS pixels, MapLibre's `LngLat` / `Point` shapes). */
export interface SpawnMap {
  unproject(point: [number, number]): { lng: number; lat: number };
  project(lngLat: { lng: number; lat: number } | [number, number]): { x: number; y: number };
}

/** A built table: `width × height` cells of `[x, y, z, acceptance]`. */
export interface SpawnTable {
  width: number;
  height: number;
  data: Float32Array;
  /** Cells with a non-zero acceptance: none means the field is off screen. */
  accepting: number;
}

/**
 * Build the table over a `width × height` CSS-pixel canvas. `hasData`
 * answers whether the field has a value at a point; `copies` how many world
 * copies of it are on screen (default 1).
 */
export function buildSpawnTable(
  map: SpawnMap,
  hasData: (lng: number, lat: number) => boolean,
  width: number,
  height: number,
  size: number = SPAWN_TABLE_SIZE,
  copies: (lng: number, lat: number) => number = () => 1
): SpawnTable {
  const data = new Float32Array(4 * size * size);
  let accepting = 0;
  if (width > 0 && height > 0) {
    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size; col++) {
        const x = ((col + 0.5) / size) * width;
        const y = ((row + 0.5) / size) * height;
        const at = map.unproject([x, y]);
        const back = map.project(at);
        if (!(Math.hypot(back.x - x, back.y - y) <= 1) || !(Math.abs(at.lat) <= MAX_LATITUDE) || !hasData(at.lng, at.lat)) continue;
        const lng = (at.lng * Math.PI) / 180;
        const lat = (at.lat * Math.PI) / 180;
        const n = Math.max(copies(at.lng, at.lat), 1);
        data.set([Math.cos(lat) * Math.cos(lng), Math.cos(lat) * Math.sin(lng), Math.sin(lat), 1 / n], 4 * (row * size + col));
        accepting++;
      }
    }
  }
  return { width: size, height: size, data, accepting };
}

/** Clip x, y and w of Mercator point (`x`, `y`) under a column-major 4×4 `matrix` (z = 0). */
function clip(m: ArrayLike<number>, x: number, y: number): [number, number, number] {
  return [m[0]! * x + m[4]! * y + m[12]!, m[1]! * x + m[5]! * y + m[13]!, m[3]! * x + m[7]! * y + m[15]!];
}

/** How many of `worlds` (integer x offsets) put the point (`lng`, `lat`) on screen under the Mercator `matrix`. */
export function worldCopiesAt(matrix: ArrayLike<number>, lng: number, lat: number, worlds: readonly number[]): number {
  const x = (lng - 360 * Math.floor((lng + 180) / 360)) / 360 + 0.5;
  const phi = (lat * Math.PI) / 180;
  const y = 0.5 - Math.log(Math.tan(Math.PI / 4 + phi / 2)) / (2 * Math.PI);
  let n = 0;
  for (const k of worlds) {
    const [cx, cy, w] = clip(matrix, x + k, y);
    if (w > 0 && Math.abs(cx) <= w && Math.abs(cy) <= w) n++;
  }
  return n;
}
