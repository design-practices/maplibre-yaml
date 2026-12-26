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
 * 2. otherwise it is {@link geometricHash}: the hash of the building's
 *    {@link FootprintKey} — its footprint's north-west corner (the least x
 *    and the least y over its outer-ring vertices, each quantised to
 *    {@link CORNER_QUANTUM_M}) with its quantised height and base. A tile
 *    takes the corner over the vertices inside its own square only, so each
 *    true corner of a building counts in exactly one tile and a point the
 *    tile generator (or maplibre-gl 6's overzoom slicer) put on a clip line
 *    never does. The seam registry (seams.ts) joins the pieces of a building
 *    that tile edges cut and takes the least corner over all of them: the
 *    corner of the whole building. So the hash is the same whether the
 *    building is drawn from one tile or from several, and at every tile
 *    level whose geometry agrees — the source's own tiles and each overzoom
 *    slice cut from them (ml-3mwb.5). The corner is coarse because those
 *    slices are re-encoded with vertices up to about a metre off
 *    (adapter.ts); a fine grid would move it. Between the SOURCE's zoom
 *    levels the generator generalises (OpenMapTiles' z13 merges a tile's
 *    buildings into one feature without attributes), so no geometric key
 *    holds across them: set `promoteId` for that.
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

/** Quantisation step of a {@link FootprintKey}'s height and base, metres. */
export const HASH_QUANTUM_M = 0.5;

/**
 * Quantisation step of a {@link FootprintKey}'s corner, metres. Coarse
 * enough that the vertex drift of maplibre-gl 6's re-encoded overzoom
 * slices (up to 0.9 m measured over a z14 source; adapter.ts) seldom moves
 * a corner to the next cell, fine enough that two buildings of one height
 * and base seldom share a cell.
 */
export const CORNER_QUANTUM_M = 4;

/**
 * A building's identity as one tile sees it, quantised to integers: `x` and
 * `y` its footprint's north-west corner (the least x and the least y of its
 * outer-ring vertices, in global web-mercator metres east and south, over
 * {@link CORNER_QUANTUM_M}); `h` and `b` its height and base (over
 * {@link HASH_QUANTUM_M}). `own` is true when the corner was taken over
 * vertices inside the tile's own square — the corners the seam registry
 * combines across tiles. A piece with no vertex there (a wall across a tile
 * corner) has `own` false and a stand-in corner from its buffer.
 */
export interface FootprintKey {
  x: number;
  y: number;
  h: number;
  b: number;
  own: boolean;
}

/** The `i.feature` hash of a {@link FootprintKey}. */
export function keyHash(key: Omit<FootprintKey, "own">): number {
  return toUnit(fnv1aInts([key.x, key.y, key.h, key.b]));
}

/**
 * The {@link FootprintKey} of one feature in one tile.
 *
 * @param outer - the feature's outer rings, tile units (closed or not)
 * @param tile - the tile the coordinates are in
 * @param extent - the tile layer's extent
 * @param isCut - true for a vertex the tile generator put on its clip line
 * @param height - the feature's height, metres (evaluated at a fixed zoom)
 * @param base - its base, metres
 */
export function footprintKey(
  outer: ReadonlyArray<ReadonlyArray<{ x: number; y: number }>>,
  tile: { z: number; x: number; y: number },
  extent: number,
  isCut: (p: { x: number; y: number }) => boolean,
  height: number,
  base: number
): FootprintKey {
  // The corner over the vertices in the tile's own half-open square: each
  // true corner of a building lies in exactly one tile's, a clip point (on
  // the buffer's edge, outside the square) in none. Without any there, the
  // buffer's uncut vertices stand in, else any vertex.
  const own = { x: Infinity, y: Infinity };
  const uncut = { x: Infinity, y: Infinity };
  const any = { x: Infinity, y: Infinity };
  const take = (m: { x: number; y: number }, p: { x: number; y: number }) => {
    if (p.x < m.x) m.x = p.x;
    if (p.y < m.y) m.y = p.y;
  };
  for (const ring of outer) {
    for (const p of ring) {
      take(any, p);
      if (p.x >= 0 && p.x < extent && p.y >= 0 && p.y < extent) take(own, p);
      else if (!isCut(p)) take(uncut, p);
    }
  }
  const pick = Number.isFinite(own.x) ? own : Number.isFinite(uncut.x) ? uncut : Number.isFinite(any.x) ? any : { x: 0, y: 0 };
  // Global metres: the same in every tile, at every tile level, that holds
  // the vertex, so the quantised corner is too.
  const metresPerUnit = EARTH_CIRCUMFERENCE / (2 ** tile.z * extent);
  const q = (units: number) => Math.floor((units * metresPerUnit) / CORNER_QUANTUM_M);
  return {
    x: q(tile.x * extent + pick.x),
    y: q(tile.y * extent + pick.y),
    h: Math.round(height / HASH_QUANTUM_M),
    b: Math.round(base / HASH_QUANTUM_M),
    own: pick === own,
  };
}

/**
 * The geometric hash of one feature in one tile: the {@link keyHash} of its
 * {@link footprintKey} (same parameters).
 */
export function geometricHash(
  outer: ReadonlyArray<ReadonlyArray<{ x: number; y: number }>>,
  tile: { z: number; x: number; y: number },
  extent: number,
  isCut: (p: { x: number; y: number }) => boolean,
  height: number,
  base: number
): number {
  return keyHash(footprintKey(outer, tile, extent, isCut, height, base));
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
