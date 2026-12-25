/**
 * @file `i.feature`'s hash: from the source's `promoteId`, else from geometry
 * @module @maplibre-yaml/effects/backends/shared
 *
 * @description
 * `i.feature` is a number in [0, 1) that an effect uses to vary buildings
 * one from another (a palette pick, a lit-window share). It has to be the
 * same on both sides of a tile seam and across reloads, and tile feature ids
 * are not (OpenFreeMap's lower-Manhattan tiles share 9 of 54 ids), so
 * (KTD11):
 *
 * 1. with the source's `promoteId` — MapLibre's own word for "this property
 *    is the feature id" (Overture `id`, OSM `osm_id`) — the hash is FNV-1a
 *    over that property's value. It is then also stable across tile zoom
 *    levels;
 * 2. otherwise it is {@link geometricHash}: the footprint's lexicographically
 *    smallest outer-ring vertex the tile generator did not put there by
 *    clipping, quantised to 0.5 m, with the quantised height and base. Pieces
 *    of one building in different tiles can start with different hashes;
 *    the seam registry (seams.ts) unifies them through the walls they share.
 *    Generalisation moves vertices between zoom levels, so this hash is not
 *    zoom-stable: set `promoteId` for that.
 *
 * Fills and lines take rule 1 too, and otherwise {@link propertyHash}: a
 * hash of the feature's properties (see there for why not geometry).
 *
 * Hashes keep 24 bits, so a float32 texel holds them exactly and they never
 * round up to 1.
 */

const EARTH_CIRCUMFERENCE = 40075016.68557849;
const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

/** 32-bit FNV-1a over a string's UTF-16 code units. */
export function fnv1a(text: string, seed = FNV_OFFSET): number {
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, FNV_PRIME) >>> 0;
  }
  return h >>> 0;
}

/** 32-bit FNV-1a over 32-bit integers (little-endian bytes). */
function fnv1aInts(values: readonly number[]): number {
  let h = FNV_OFFSET;
  for (const value of values) {
    const v = value | 0;
    for (let b = 0; b < 32; b += 8) {
      h ^= (v >>> b) & 0xff;
      h = Math.imul(h, FNV_PRIME) >>> 0;
    }
  }
  return h >>> 0;
}

/** A 32-bit hash → [0, 1), 24 bits (exact in float32). */
export const toUnit = (h: number): number => (h >>> 8) / 16777216;

/**
 * The hash of a `promoteId` value, or undefined when the feature has none
 * (null, absent, or not a string/number/boolean).
 */
export function idHash(value: unknown): number | undefined {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return toUnit(fnv1a(String(value)));
  }
  return undefined;
}

/** Quantisation step of {@link geometricHash}, metres. */
export const HASH_QUANTUM_M = 0.5;

/**
 * The geometric hash of one feature in one tile.
 *
 * @param outer - the feature's outer rings, tile units (closed or not)
 * @param tile - the tile the coordinates are in
 * @param extent - the tile layer's extent
 * @param isCut - true for a vertex the tile generator put on its clip line
 * @param height - the feature's height, metres (evaluated at a fixed zoom)
 * @param base - its base, metres
 */
export function geometricHash(
  outer: ReadonlyArray<ReadonlyArray<{ x: number; y: number }>>,
  tile: { z: number; x: number; y: number },
  extent: number,
  isCut: (p: { x: number; y: number }) => boolean,
  height: number,
  base: number
): number {
  // Global integer tile units at this zoom: identical in every tile of the
  // zoom that holds the vertex, so the quantised value is too.
  const ox = tile.x * extent, oy = tile.y * extent;
  let best: { x: number; y: number } | undefined;
  let bestCut: { x: number; y: number } | undefined;
  for (const ring of outer) {
    for (const p of ring) {
      const gx = ox + p.x, gy = oy + p.y;
      if (isCut(p)) {
        if (!bestCut || gx < bestCut.x || (gx === bestCut.x && gy < bestCut.y)) bestCut = { x: gx, y: gy };
      } else if (!best || gx < best.x || (gx === best.x && gy < best.y)) best = { x: gx, y: gy };
    }
  }
  const pick = best ?? bestCut ?? { x: ox, y: oy };
  const metresPerUnit = EARTH_CIRCUMFERENCE / (2 ** tile.z * extent);
  const q = (units: number) => Math.round((units * metresPerUnit) / HASH_QUANTUM_M);
  return toUnit(
    fnv1aInts([q(pick.x), q(pick.y), Math.round(height / HASH_QUANTUM_M), Math.round(base / HASH_QUANTUM_M)])
  );
}

/**
 * `i.feature` on a fill or a line: the `promoteId` value's hash when the
 * feature has one, else a hash of its properties (sorted by key).
 *
 * Why not geometry, as on extrusions: a building is small, so most tiles
 * holding a piece of it also hold one of its true corners, and the seam
 * registry joins the pieces through the walls they share. A park, a forest
 * or a lake is not: a tile inside a large polygon holds no vertex but the
 * generator's clip points, and a union over the loaded pieces (taking, say,
 * the smallest local hash) would change value as tiles load and evict while
 * the map pans. The tile generator copies a feature's properties into every
 * tile it touches, so this hash is the same in every piece from the first
 * tile on — no union, no patches, independent of load order — and as
 * stable across zoom levels as the properties are. Features whose
 * properties are all equal (OpenMapTiles' `landcover` woods carry only
 * `class` and `subclass`) share a value: `promoteId` tells them apart.
 */
export function propertyHash(
  properties: Record<string, unknown>,
  promoteId?: string
): { hash: number; promoted: boolean } {
  if (promoteId) {
    const h = idHash(properties[promoteId]);
    if (h !== undefined) return { hash: h, promoted: true };
  }
  const keys = Object.keys(properties).sort();
  return { hash: toUnit(fnv1a(JSON.stringify(keys.map((k) => [k, properties[k]])))), promoted: false };
}
