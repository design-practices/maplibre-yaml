/**
 * @file Tile mesh builder for the extrusions backend (runs in the worker)
 * @module @maplibre-yaml/effects/backends/extrusions
 *
 * @description
 * Graduated from the U12 spike's route 2 (ml-rzm). One mesh per MapLibre
 * tile, built from the raw vector-tile bytes MapLibre already loaded:
 *
 * - the static layer's own `filter`, `fill-extrusion-height` and
 *   `fill-extrusion-base` decide which features extrude and how far
 *   (expressions.ts) — any source schema, not just OpenMapTiles;
 * - geometry stays in tile coordinates and is clipped to the tile extent
 *   exactly: roofs by Sutherland–Hodgman, walls by Liang–Barsky on the
 *   ORIGINAL ring edges. Buffer geometry is deduplicated (each tile draws
 *   only its own square) and walls lying on the extent boundary are
 *   dropped, so tile seams carry no fake walls or outlines;
 * - a clipped wall keeps the texture coordinate of its unclipped edge.
 *   Where the vector-tile generator itself cut the edge (at the tile
 *   buffer), the true wall is longer than either tile knows: such walls are
 *   reported as {@link CutWall}s so the main thread can stitch them across
 *   tiles (seams.ts) — the tile-seam fix. Every such wall is reported, with
 *   its feature's row, whether or not the tile feature has an id;
 * - roofs are per triangle (vertices not shared), each vertex carrying its
 *   distances to the triangle's three edge lines, so the fragment knows how
 *   far it is from the nearest TRUE roof edge (`i.edge`; never the tile
 *   square, never an interior diagonal — vertex-format.ts, KTD12);
 * - every extruded polygon gets a row in the tile's feature table
 *   (feature-table.ts): its `i.feature` hash (feature-hash.ts) and its
 *   feature's values of the effect's declared attributes, evaluated from the
 *   document's bindings. A row per polygon, not per tile feature: a tile
 *   feature can be many buildings (OpenMapTiles merges a tile's buildings
 *   of equal attributes into one multipolygon — up to thousands), and
 *   maplibre-gl 6's overzoom slices keep only the polygons near their own
 *   square, so a feature's set of polygons changes with the tile level and
 *   only a polygon's own footprint names one building at every level
 *   (ml-3mwb.5);
 * - with `granularity` (a tile drawn on the globe, ml-chh.20 U5, KTD4),
 *   roof triangles are clipped on MapLibre's grid and wall quads split
 *   where their footprint edge crosses a grid line, at the same points
 *   (shared/subdivide.ts), so the sphere's surface carries no chord and no
 *   T-junction. The Mercator mesh's vertices stay first, unchanged, and the
 *   cuts' vertices follow them, so the table, every `fidx`, every cut-wall
 *   record and its `vi` are the Mercator mesh's; `splits` lets a seam patch
 *   of a cut wall reach its pieces, and `zs` fits heights past 4096 m.
 *   Without it the mesh is built exactly as before.
 *
 * Vertices are staged as {@link STAGING} floats — x, y (tile units) · height
 * lo/hi, base lo/hi (metres) · u, v, normal x, normal y (north-up; (0, 0) =
 * roof) · wall length (metres) · feature row — and packed to 24 bytes for
 * the GPU (vertex-format.ts).
 */

import { VectorTile, classifyRings } from "@mapbox/vector-tile";
import Pbf from "pbf";
import earcut from "earcut";
import type { AttributeSpec } from "../../contract";
import {
  compileExtrusionValue,
  compileFilter,
  evaluationFeature,
  type CanonicalTile,
  type CompiledAttribute,
  type CompiledNumber,
  type ZoomInterp,
} from "./expressions";
import { EDGE_RANGE, STAGING, packVertices, posScaleFor } from "./vertex-format";
import { tableFloats } from "../shared/feature-table";
import { footprintKey, keyHash, idHash, type FootprintKey } from "../shared/feature-hash";
import { compileBindings, evaluateRow, writeRow, type RowValues } from "../shared/feature-rows";
import { splitSegment, subdivideTriangle, type SubVertex } from "../shared/subdivide";

/** Doubles per cut-wall record. */
export const CUT_STRIDE = 17;

const EARTH_CIRCUMFERENCE = 40075016.68557849;
/** Height/base are hashed at this zoom when they vary with zoom. */
const HASH_ZOOM = 16;

/** What the worker needs to know about the static layer. */
export interface LayerExpressions {
  sourceLayer: string;
  filter?: unknown;
  height?: unknown;
  base?: unknown;
  /** Diagnostics prefix for expression errors, e.g. `layers.buildings`. */
  rootKey?: string;
  /** The source's `promoteId` property for this source layer, when it declares one. */
  promoteId?: string;
  /** The effect's declared attributes (R5). */
  attributes?: Readonly<Record<string, AttributeSpec>>;
  /** The document's bindings for them: name → style-spec expression. */
  bindings?: Readonly<Record<string, unknown>>;
}

/** One tile to build. */
export interface BuildInput extends LayerExpressions {
  raw: ArrayBuffer | Uint8Array;
  /** The tile's canonical coordinates (the bytes' own tile). */
  z: number;
  x: number;
  y: number;
  /** MapLibre's overscaled zoom for this tile: expressions evaluate here and at +1. */
  zoom: number;
  /**
   * Whether to fill the feature table (default true). False when the
   * effect's shaders read no `i.feature`/`i.attr`/`i.has`: no hashes, no
   * bindings evaluated, an empty table.
   */
  table?: boolean;
  /**
   * Known vertex drift, tile units (maplibre-gl 6's re-encoded overzoom
   * slices; adapter.ts): a vertex within this of the layer's outermost
   * coordinate beyond the extent counts as a clip point. 0 by default.
   */
  drift?: number;
  /**
   * MapLibre's fill-extrusion granularity for this tile on the globe
   * (ml-chh.20 U5, its fill setting: 128 / 2^z, at least 2): roofs and
   * walls are cut on a `granularity × granularity` grid
   * (shared/subdivide.ts). 0 or absent: none — the Mercator mesh.
   */
  granularity?: number;
}

/**
 * A wall whose edge the tile generator cut at the tile buffer. Packed as
 * {@link CUT_STRIDE} doubles: the feature's row, first vertex index, cutA,
 * cutB, then the clipped endpoints (ax, ay, bx, by) and the original edge
 * (oax, oay, obx, oby), all in tile units, then the polygon's
 * {@link FootprintKey} (x, y, h, b, own).
 */
export interface CutWall {
  /** The feature's row in the mesh's feature table. */
  fidx: number;
  vi: number;
  cutA: boolean;
  cutB: boolean;
  ax: number; ay: number; bx: number; by: number;
  oax: number; oay: number; obx: number; oby: number;
  /** The polygon's footprint key in this tile: what the seam registry's `i.feature` union combines (its height and base also pick which walls can be one). */
  key: FootprintKey;
}

export interface MeshData {
  /** Packed vertices (vertex-format.ts, 24 bytes each). */
  vertices: Uint8Array;
  /** Position units per tile unit in `vertices`. */
  posScale: number;
  indices: Uint32Array;
  extent: number;
  features: number;
  droppedBoundaryWalls: number;
  /** Packed {@link CutWall} records. */
  cuts: Float64Array;
  interp: { height: ZoomInterp; base: ZoomInterp };
  /** The feature table (feature-table.ts): `tableTexels` RGBA texels per extruded polygon (empty with `table: false`). */
  table: Float32Array;
  tableTexels: number;
  /** Extruded polygons (rows in the table). */
  rows: number;
  /** Rows whose hash came from `promoteId`. */
  promoted: number;
  /** Bindings that did not compile (each reads as absent). */
  warnings: string[];
  /**
   * A subdivided mesh only: heights and face heights are stored ÷ `zs`
   * (vertex-format.ts `packVertices`), above 1 when the tile holds heights
   * past the format's 4096 m (on the globe, a block seen from space).
   * Absent: 1.
   */
  zs?: number;
  /**
   * A subdivided mesh only: for each reported cut wall the grid split,
   * `[vi, index, s]` per cut — the wall's first vertex index (its
   * {@link CutWall}'s `vi`), the cut's bottom vertex (its top is the next
   * one), and where it lies from the wall's A end to its B end (0–1), so a
   * seam patch of the wall's four vertices also reaches its cuts.
   */
  splits?: Float64Array;
}

type Pt = { x: number; y: number };

/** Sutherland–Hodgman against [0, E]². The ring may be closed. */
export function clipRing(ring: Pt[], E: number): number[] {
  let pts: number[] = [];
  const closed =
    ring.length > 1 &&
    ring[0]!.x === ring[ring.length - 1]!.x &&
    ring[0]!.y === ring[ring.length - 1]!.y;
  const n = ring.length - (closed ? 1 : 0);
  for (let i = 0; i < n; i++) pts.push(ring[i]!.x, ring[i]!.y);
  for (let e = 0; e < 4 && pts.length >= 6; e++) {
    const axis = e < 2 ? 0 : 1;
    const lo = e % 2 === 0;
    const bound = lo ? 0 : E;
    const inside = (v: number) => (lo ? v >= 0 : v <= E);
    const out: number[] = [];
    const m = pts.length / 2;
    for (let i = 0; i < m; i++) {
      const ax = pts[i * 2]!, ay = pts[i * 2 + 1]!;
      const j = (i + 1) % m;
      const bx = pts[j * 2]!, by = pts[j * 2 + 1]!;
      const av = axis === 0 ? ax : ay, bv = axis === 0 ? bx : by;
      const ain = inside(av), bin = inside(bv);
      if (ain) out.push(ax, ay);
      if (ain !== bin) {
        const t = (bound - av) / (bv - av);
        out.push(ax + (bx - ax) * t, ay + (by - ay) * t);
      }
    }
    pts = out;
  }
  return pts.length >= 6 ? pts : [];
}

/** Liang–Barsky: clip a segment to [0, E]², returning [t0, t1] or null. */
function clipSeg(ax: number, ay: number, bx: number, by: number, E: number): [number, number] | null {
  let t0 = 0, t1 = 1;
  const dx = bx - ax, dy = by - ay;
  const p = [-dx, dx, -dy, dy];
  const q = [ax, E - ax, ay, E - ay];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i]! < 0) return null;
    } else {
      const r = q[i]! / p[i]!;
      if (p[i]! < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }
  return t1 - t0 > 1e-9 ? [t0, t1] : null;
}

const onSameBoundary = (ax: number, ay: number, bx: number, by: number, E: number) => {
  const eps = 1e-6;
  return (
    (Math.abs(ax) < eps && Math.abs(bx) < eps) ||
    (Math.abs(ax - E) < eps && Math.abs(bx - E) < eps) ||
    (Math.abs(ay) < eps && Math.abs(by) < eps) ||
    (Math.abs(ay - E) < eps && Math.abs(by - E) < eps)
  );
};

/** Metres per tile unit at a tile's centre latitude. */
export function metresPerTileUnit(z: number, y: number, extent: number): number {
  const n = 2 ** z;
  const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / n)));
  return (EARTH_CIRCUMFERENCE * Math.cos(lat)) / (n * extent);
}

interface Compiled {
  filter: (z: number, f: unknown, canonical?: CanonicalTile) => boolean;
  height: CompiledNumber;
  base: CompiledNumber;
  attributes: CompiledAttribute[];
  texels: number;
  warnings: string[];
}

/** Compiled expressions, cached per layer description. */
const compiledCache = new Map<string, Compiled>();

function compiled(input: LayerExpressions): Compiled {
  const key = JSON.stringify([
    input.filter ?? null,
    input.height ?? null,
    input.base ?? null,
    input.attributes ?? null,
    input.bindings ?? null,
    input.rootKey ?? null,
  ]);
  let c = compiledCache.get(key);
  if (!c) {
    const root = input.rootKey ?? "layer";
    c = {
      ...compileBindings(input.attributes, input.bindings, root),
      filter: compileFilter(input.filter, `${root}.filter`),
      height: compileExtrusionValue(input.height, `${root}.paint.fill-extrusion-height`),
      base: compileExtrusionValue(input.base, `${root}.paint.fill-extrusion-base`),
    };
    if (compiledCache.size > 32) compiledCache.clear();
    compiledCache.set(key, c);
  }
  return c;
}

/** How many ring edges either side of a triangle's vertices offer their line. */
const EDGE_REACH = 2;
/** Metres from a line within which its distance can draw an outline. */
const OUTLINE_BAND = 2;
/**
 * The underestimate a neighbour's line may make inside {@link OUTLINE_BAND},
 * metres. Tuned by spike S4 on the lower-Manhattan fixture: tighter budgets
 * reject lines a sliver needs (it then overestimates), looser ones keep lines
 * that run past their edge's end (0.25 m: 95.0% of outline samples within
 * 0.5 m; 1 m: 95.8%; 2 m: 96.1%).
 */
const EDGE_ERROR = 2;

function segmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * The part of a triangle where an affine value `d` (given at its corners)
 * is at most `limit`, as flat (x, y, d) triples.
 */
function clipBelow(x: number[], y: number[], d: number[], limit: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3;
    const di = d[i]!, dj = d[j]!;
    if (di <= limit) out.push(x[i]!, y[i]!, di);
    if ((di <= limit) !== (dj <= limit)) {
      const t = (limit - di) / (dj - di);
      out.push(x[i]! + (x[j]! - x[i]!) * t, y[i]! + (y[j]! - y[i]!) * t, limit);
    }
  }
  return out;
}

/**
 * Write one roof triangle (un-indexed) with its edge distances (KTD12).
 *
 * Each vertex stores its SIGNED distance to three lines, which is affine
 * across the triangle and so interpolates exactly; the fragment takes the
 * minimum. The lines are chosen from the true roof edges near the
 * triangle — the ring edges within {@link EDGE_REACH} of its vertices, never
 * an interior diagonal or the tile square — keeping the three closest that
 * the whole triangle lies inside of. A triangle's own true edge is always a
 * candidate (it runs through two of its vertices); the neighbours' lines
 * cover earcut's slivers, which touch an edge only at a vertex or run along
 * a curved wall a little inside it, and are kept only where they don't run
 * on past their edge's end within reach of the triangle (beyond
 * {@link EDGE_ERROR}). Unused slots hold {@link EDGE_RANGE}.
 *
 * @param p - the clipped rings' vertices, flat
 * @param k - the triangle's three indices into `p`
 * @param lines - candidate true edges: [from, to, the vertex before from, the vertex after to], indices into `p`
 */
function roofTriangle(
  p: number[],
  k: [number, number, number],
  lines: Array<[number, number, number, number]>,
  mpu: number,
  emit: (x: number, y: number, e0: number, e1: number, e2: number) => void
): void {
  const x = [p[k[0] * 2]!, p[k[1] * 2]!, p[k[2] * 2]!];
  const y = [p[k[0] * 2 + 1]!, p[k[1] * 2 + 1]!, p[k[2] * 2 + 1]!];
  const cx = (x[0]! + x[1]! + x[2]!) / 3, cy = (y[0]! + y[1]! + y[2]!) / 3;
  const scored: Array<{ d: [number, number, number]; score: number }> = [];
  const seen = new Set<string>();
  for (const [i, j] of lines) {
    const ax = p[i * 2]!, ay = p[i * 2 + 1]!;
    const dx = p[j * 2]! - ax, dy = p[j * 2 + 1]! - ay;
    const len = Math.hypot(dx, dy);
    if (len === 0) continue;
    const key = i < j ? `${i}:${j}` : `${j}:${i}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // signed distance, positive on the triangle's (the roof's) side
    const side = (px: number, py: number) => ((px - ax) * dy - (py - ay) * dx) / len;
    const sign = side(cx, cy) >= 0 ? 1 : -1;
    const d = [0, 1, 2].map((v) => sign * side(x[v]!, y[v]!) * mpu) as [number, number, number];
    // the triangle must lie inside the line, else its distance isn't a distance
    if (Math.min(d[0], d[1], d[2]) < -0.05) continue;
    // Past the segment's ends the line runs on where the edge doesn't, and
    // the line distance underestimates (an outline that isn't there). The
    // underestimate (distance to the segment minus distance to the line) is
    // convex, so over the part of the triangle near enough to the line to
    // matter (within OUTLINE_BAND) its worst is at a corner of that part:
    // keep the line only where that worst is within the error budget.
    // a triangle's own edge (through two of its corners) is always kept
    const own = k.includes(i) && k.includes(j);
    if (!own && Math.min(d[0], d[1], d[2]) < OUTLINE_BAND) {
      const band = clipBelow(x, y, d, OUTLINE_BAND);
      let worst = 0;
      const bx = ax + dx, by = ay + dy;
      for (let q = 0; q < band.length; q += 3) {
        const px = band[q]!, py = band[q + 1]!, lineD = band[q + 2]!;
        worst = Math.max(worst, segmentDistance(px, py, ax, ay, bx, by) * mpu - lineD);
      }
      if (worst > EDGE_ERROR) continue;
    }
    scored.push({ d, score: d[0] + d[1] + d[2] });
  }
  scored.sort((a, b) => a.score - b.score);
  const slot = (n: number, v: number) => {
    const e = scored[n];
    return e ? Math.min(EDGE_RANGE, Math.max(0, e.d[v]!)) : EDGE_RANGE;
  };
  for (let v = 0; v < 3; v++) emit(x[v]!, y[v]!, slot(0, v), slot(1, v), slot(2, v));
}

/**
 * Decode one tile's source layer and build its extrusion mesh, or null when
 * nothing extrudes.
 */
export function buildTileMesh(input: BuildInput): MeshData | null {
  const bytes = input.raw instanceof Uint8Array ? input.raw : new Uint8Array(input.raw);
  const vt = new VectorTile(new Pbf(bytes));
  const layer = vt.layers[input.sourceLayer];
  if (!layer) return null;
  const { filter, height, base, attributes, texels, warnings } = compiled(input);
  const E = layer.extent;
  const mpu = metresPerTileUnit(input.z, input.y, E);
  const z0 = input.zoom, z1 = input.zoom + 1;
  const tile: CanonicalTile = { z: input.z, x: input.x, y: input.y };
  const withTable = input.table !== false;

  // The tile generator's clip lines: a vertex outside the extent that sits
  // on the layer's outermost coordinate on that side was put there by
  // clipping (at the tile buffer) — the wall it ends continues beyond.
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const feats: Array<{
    polys: Pt[][][];
    h0: number; h1: number; b0: number; b1: number;
    hash: number | undefined;
    hashH: number; hashB: number;
    values: RowValues | null;
  }> = [];
  let promoted = 0;
  let rowCount = 0;
  for (let f = 0; f < layer.length; f++) {
    const feat = layer.feature(f);
    if (feat.type !== 3) continue;
    let loaded: Pt[][] | undefined;
    const load = () => (loaded ??= feat.loadGeometry() as Pt[][]);
    // As MapLibre's buckets: the filter sees the tile's own feature id, paint
    // values and bindings the promoteId value (featureIndex.getId).
    const own = evaluationFeature(feat, load, E);
    if (!filter(z0, own, tile)) continue;
    const ev = input.promoteId ? evaluationFeature(feat, load, E, input.promoteId) : own;
    const h0 = height.evaluate(z0, ev, tile);
    const h1 = height.interp.zoomDependent ? height.evaluate(z1, ev, tile) : h0;
    const b0 = base.evaluate(z0, ev, tile);
    const b1 = base.interp.zoomDependent ? base.evaluate(z1, ev, tile) : b0;
    const rings = load();
    for (const ring of rings) {
      for (const p of ring) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
    }
    const hash = withTable && input.promoteId ? idHash(feat.properties[input.promoteId]) : undefined;
    const polys = classifyRings(rings as never) as unknown as Pt[][][];
    rowCount += polys.length;
    if (hash !== undefined) promoted += polys.length;
    feats.push({
      polys,
      h0, h1, b0, b1,
      hash,
      // at a fixed zoom: the hash, and the seam registry's wall matching
      hashH: height.interp.zoomDependent ? height.evaluate(HASH_ZOOM, ev, tile) : h0,
      hashB: base.interp.zoomDependent ? base.evaluate(HASH_ZOOM, ev, tile) : b0,
      values: withTable ? evaluateRow(attributes, z0, ev, tile) : null,
    });
  }
  // (in a re-encoded slice the clip points drift a few units off the line)
  const drift = input.drift ?? 0;
  const isCut = (p: Pt) =>
    (minX < 0 && p.x <= minX + drift) ||
    (maxX > E && p.x >= maxX - drift) ||
    (minY < 0 && p.y <= minY + drift) ||
    (maxY > E && p.y >= maxY - drift);

  const v: number[] = [];
  const idx: number[] = [];
  const cuts: number[] = [];
  const table = withTable ? new Float32Array(tableFloats(rowCount, texels)) : new Float32Array(0);
  let dropped = 0;
  let fidx = -1;
  const put = (to: number[], x: number, y: number, hb: [number, number, number, number], u: number, w: number, nx: number, ny: number, facew: number) => {
    to.push(x, y, hb[0], hb[1], hb[2], hb[3], u, w, nx, ny, facew, fidx);
    return to.length / STAGING - 1;
  };
  const vert = (x: number, y: number, hb: [number, number, number, number], u: number, w: number, nx: number, ny: number, facew: number) =>
    put(v, x, y, hb, u, w, nx, ny, facew);
  // On the globe (granularity g): the grid's cell size, and the vertices
  // the cuts add, staged apart and appended after the Mercator mesh's own —
  // which stay exactly as built without g, so every cut wall's `vi` and the
  // seam records are the Mercator mesh's. Indexed -(1 + k) until appended.
  const g = input.granularity ?? 0;
  const cell = E / g;
  const X: number[] = [];
  const splits: number[] = [];
  const extra = (x: number, y: number, hb: [number, number, number, number], u: number, w: number, nx: number, ny: number, facew: number) =>
    -1 - put(X, x, y, hb, u, w, nx, ny, facew);

  for (const { polys, h0, h1, b0, b1, hash, hashH, hashB, values } of feats) {
    const hb: [number, number, number, number] = [h0, h1, b0, b1];
    for (const poly of polys) {
      fidx++;
      // --- the polygon's table row ---------------------------------------
      // (its height and base also tell the seam registry which walls can be one)
      const key = footprintKey([poly[0]!], tile, E, isCut, hashH, hashB);
      if (values) writeRow(table, fidx * texels * 4, hash ?? keyHash(key), hash !== undefined, values);

      // The outer ring's signed area (tile coords, y down) fixes which edge
      // normal points out of the solid, for the outer ring and its holes.
      const outer = poly[0]!;
      let area = 0;
      for (let i = 0; i < outer.length - 1; i++) area += outer[i]!.x * outer[i + 1]!.y - outer[i + 1]!.x * outer[i]!.y;
      if (area === 0) continue;
      const s = area > 0 ? 1 : -1;

      // --- walls: original edges, clipped to the tile square -------------
      for (const ring of poly) {
        for (let i = 0; i < ring.length - 1; i++) {
          const a = ring[i]!, b = ring[i + 1]!;
          const dx = b.x - a.x, dy = b.y - a.y;
          const len = Math.hypot(dx, dy);
          if (len === 0) continue;
          const t = clipSeg(a.x, a.y, b.x, b.y, E);
          if (!t) continue;
          const ax = a.x + dx * t[0], ay = a.y + dy * t[0];
          const bx = a.x + dx * t[1], by = a.y + dy * t[1];
          if (onSameBoundary(ax, ay, bx, by, E)) {
            dropped++;
            continue;
          }
          // outward normal in tile coords (y down), reported north-up
          const nx = (s * dy) / len, ny = (-s * dx) / len;
          const facew = len * mpu;
          const i0 = vert(ax, ay, hb, t[0], 0, nx, -ny, facew);
          vert(bx, by, hb, t[1], 0, nx, -ny, facew);
          vert(bx, by, hb, t[1], 1, nx, -ny, facew);
          vert(ax, ay, hb, t[0], 1, nx, -ny, facew);
          // Report every wall that leaves the tile square, not only the
          // generator-cut ones: the neighbouring tile very often holds the
          // WHOLE wall (both true corners inside its buffer) and is the one
          // that can tell the cut side where the wall really ends. Reported
          // whether or not the feature has an id: the seam fix and the
          // i.feature union both group by geometry (KTD11).
          const cutA = isCut(a), cutB = isCut(b);
          const crosses = t[0] > 0 || t[1] < 1;
          const reported = cutA || cutB || crosses;
          if (!g) idx.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
          else {
            // on the globe: the quad split where the footprint edge crosses a
            // grid line — the points the roof's edge is cut at (subdivide.ts
            // cross), so no T-junction; the ends are the wall's own vertices
            const pts = splitSegment([ax, ay, t[0]], [bx, by, t[1]], cell);
            let pb = i0, pt = i0 + 3;
            for (let j = 1; j < pts.length; j++) {
              const [px, py, pu] = pts[j]!;
              const last = j === pts.length - 1;
              const nb = last ? i0 + 1 : extra(px!, py!, hb, pu!, 0, nx, -ny, facew);
              const nt = last ? i0 + 2 : extra(px!, py!, hb, pu!, 1, nx, -ny, facew);
              idx.push(pb, nb, nt, pb, nt, pt);
              if (!last && reported) splits.push(i0, nb, (pu! - t[0]) / (t[1] - t[0]));
              pb = nb;
              pt = nt;
            }
          }
          if (reported) {
            cuts.push(fidx, i0, cutA ? 1 : 0, cutB ? 1 : 0, ax, ay, bx, by, a.x, a.y, b.x, b.y, key.x, key.y, key.h, key.b, key.own ? 1 : 0);
          }
        }
      }

      // --- roof: every ring clipped to the square, then earcut -----------
      const flat: number[] = [];
      const holes: number[] = [];
      const ringOf: number[] = []; // per clipped vertex: its ring (an index into starts)
      const starts: Array<[number, number]> = [];
      let ok = true;
      for (let r = 0; r < poly.length; r++) {
        const c = clipRing(poly[r]!, E);
        if (c.length === 0) {
          if (r === 0) ok = false;
          continue;
        }
        const start = flat.length / 2;
        if (r > 0) holes.push(start);
        for (const x of c) flat.push(x);
        starts.push([start, c.length / 2]);
        for (let i = 0; i < c.length / 2; i++) ringOf.push(starts.length - 1);
      }
      if (!ok) continue;
      const tris = earcut(flat, holes.length ? holes : undefined, 2);
      // True roof edges: consecutive vertices of one clipped ring, unless the
      // segment lies on the tile square (where the roof was clipped).
      const ringAt = (i: number, step: number): number => {
        const [start, n] = starts[ringOf[i]!]!;
        return start + ((((i - start + step) % n) + n) % n);
      };
      /** The true ring edges within EDGE_REACH of vertex k. */
      const near = (k: number): Array<[number, number, number, number]> => {
        const n = starts[ringOf[k]!]![1];
        const out: Array<[number, number, number, number]> = [];
        for (let s = -EDGE_REACH; s < EDGE_REACH && s < n; s++) {
          const from = ringAt(k, s), to = ringAt(from, 1);
          if (onSameBoundary(flat[from * 2]!, flat[from * 2 + 1]!, flat[to * 2]!, flat[to * 2 + 1]!, E)) continue;
          out.push([from, to, ringAt(from, -1), ringAt(to, 1)]);
        }
        return out;
      };
      const roofHb: [number, number, number, number] = [h0, h1, h0, h1];
      for (let t = 0; t < tris.length; t += 3) {
        const k: [number, number, number] = [tris[t]!, tris[t + 1]!, tris[t + 2]!];
        const tri: number[] = [];
        const corners: SubVertex[] = [];
        roofTriangle(flat, k, [...near(k[0]), ...near(k[1]), ...near(k[2])], mpu, (x, y, e0, e1, e2) => {
          tri.push(vert(x, y, roofHb, e0, e1, 0, 0, e2));
          corners.push([x, y, e0, e1, e2]);
        });
        if (!g) {
          idx.push(...tri);
          continue;
        }
        // on the globe: the triangle cut on the grid, its edge distances
        // (affine over it) interpolated; one inside a cell keeps its own vertices
        const out: SubVertex[] = [];
        subdivideTriangle(corners[0]!, corners[1]!, corners[2]!, cell, out);
        if (out.length === 3 && out.every((p, i) => p === corners[i])) idx.push(...tri);
        else for (const p of out) idx.push(extra(p[0]!, p[1]!, roofHb, p[2]!, p[3]!, 0, 0, p[4]!));
      }
    }
  }
  if (idx.length === 0) return null;
  const posScale = posScaleFor(E);
  let zs = 1;
  if (g) {
    // the appended vertices' indices, and heights past the format's 4096 m scaled into it
    const n = v.length / STAGING;
    for (let i = 0; i < idx.length; i++) if (idx[i]! < 0) idx[i] = n - 1 - idx[i]!;
    for (let i = 1; i < splits.length; i += 3) if (splits[i]! < 0) splits[i] = n - 1 - splits[i]!;
    let top = 0;
    for (const f of feats) top = Math.max(top, f.h0, f.h1, f.b0, f.b1);
    zs = Math.max(1, (top * 16) / 65535);
  }
  return {
    ...(g ? { zs, splits: new Float64Array(splits) } : {}),
    vertices: packVertices(X.length ? v.concat(X) : v, posScale, zs),
    posScale,
    indices: new Uint32Array(idx),
    extent: E,
    features: layer.length,
    droppedBoundaryWalls: dropped,
    cuts: new Float64Array(cuts),
    interp: { height: height.interp, base: base.interp },
    table,
    tableTexels: withTable ? texels : 0,
    rows: withTable ? rowCount : 0,
    promoted,
    warnings,
  };
}

/** Unpack {@link MeshData.cuts}. */
export function readCuts(cuts: Float64Array): CutWall[] {
  const out: CutWall[] = [];
  for (let i = 0; i + CUT_STRIDE <= cuts.length; i += CUT_STRIDE) {
    out.push({
      fidx: cuts[i]!, vi: cuts[i + 1]!, cutA: cuts[i + 2] === 1, cutB: cuts[i + 3] === 1,
      ax: cuts[i + 4]!, ay: cuts[i + 5]!, bx: cuts[i + 6]!, by: cuts[i + 7]!,
      oax: cuts[i + 8]!, oay: cuts[i + 9]!, obx: cuts[i + 10]!, oby: cuts[i + 11]!,
      key: { x: cuts[i + 12]!, y: cuts[i + 13]!, h: cuts[i + 14]!, b: cuts[i + 15]!, own: cuts[i + 16] === 1 },
    });
  }
  return out;
}
