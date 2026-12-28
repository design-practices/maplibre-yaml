/**
 * @file Tile mesh builder for the fills backend (runs in the mesh worker)
 * @module @maplibre-yaml/effects/backends/fills
 *
 * @description
 * ml-3mwb U10 (R17). One mesh per MapLibre tile from the raw vector-tile
 * bytes MapLibre already loaded, with the static `fill` layer's own
 * `filter` (MapLibre's style-spec evaluator, extrusions/expressions.ts):
 *
 * - every polygon (outer ring plus holes, `classifyRings`) is clipped to the
 *   tile square exactly — Sutherland–Hodgman, the roof clipping of
 *   extrusions/mesh-build.ts — and triangulated with earcut. Clipped to the
 *   square, neighbouring tiles' pieces meet edge to edge and the tile
 *   buffer is never drawn twice, so a translucent fill shows no seam line;
 * - a vertex is two uint16s: x, y in tile units × `posScale` (4 bytes;
 *   `i.world` is computed from it in the vertex stage, per tile, so it is
 *   continuous across tile seams);
 * - with `table` (an effect that reads `i.feature`, `i.attr` or `i.has`),
 *   each drawn feature also gets a row in the tile's feature table
 *   (shared/feature-table.ts) — its `i.feature` hash and the declared
 *   attributes evaluated from the document's bindings, as on extrusions —
 *   and each vertex its row, `fidx` (a uint32 in a buffer of its own, so an
 *   effect without a table keeps 4-byte vertices and builds no table).
 *   `i.feature` is the source's `promoteId` value hashed, else a hash of
 *   the feature's properties (shared/feature-hash.ts `propertyHash`): the
 *   same in every tile a polygon is split across, from the first tile that
 *   loads — no seam registry, nothing to patch;
 * - with `granularity` (a tile drawn on the globe, ml-chh.20 U2), each
 *   triangle is subdivided on MapLibre's grid (shared/subdivide.ts) after
 *   the feature's row is written, so the table and every `fidx` value are
 *   the Mercator mesh's; only positions and indices grow. Without it the
 *   mesh is built exactly as before.
 */

import { VectorTile, classifyRings } from "@mapbox/vector-tile";
import Pbf from "pbf";
import earcut from "earcut";
import type { AttributeSpec } from "../../contract";
import { compileFilter, evaluationFeature } from "../extrusions/expressions";
import { clipRing } from "../extrusions/mesh-build";
import { posScaleFor } from "../extrusions/vertex-format";
import { tableFloats } from "../shared/feature-table";
import { propertyHash } from "../shared/feature-hash";
import { compileBindings, evaluateRow, writeRow, type CompiledBindings } from "../shared/feature-rows";
import { subdivideTriangle, type SubVertex } from "../shared/subdivide";

/** Bytes per fill vertex: `a_pos`, uint16 × 2. */
export const FILL_VERTEX_BYTES = 4;

/** One tile to build (the worker request's `kind: "fill"`). */
export interface FillBuildInput {
  kind: "fill";
  raw: ArrayBuffer | Uint8Array;
  sourceLayer: string;
  /** The static layer's filter (absent = every polygon). */
  filter?: unknown;
  /** Diagnostics prefix for expression errors, e.g. `layers.parks`. */
  rootKey?: string;
  /** The tile's canonical coordinates. */
  z: number;
  x: number;
  y: number;
  /** MapLibre's overscaled zoom for this tile: the filter and the bindings evaluate here. */
  zoom: number;
  /** The source's `promoteId` property for this source layer, when it declares one. */
  promoteId?: string;
  /** The effect's declared attributes (R5) and the document's bindings for them. */
  attributes?: Readonly<Record<string, AttributeSpec>>;
  bindings?: Readonly<Record<string, unknown>>;
  /**
   * Whether to build the feature table and `fidx` (default false: the
   * effect's shaders read no `i.feature`/`i.attr`/`i.has`).
   */
  table?: boolean;
  /**
   * MapLibre's fill granularity for this tile on the globe (ml-chh.20 U2):
   * each triangle is cut on a `granularity × granularity` grid
   * (shared/subdivide.ts). 0 or absent: none — the Mercator mesh.
   */
  granularity?: number;
}

export interface FillMeshData {
  /** Packed positions, uint16 x, y per vertex (tile units × `posScale`). */
  vertices: Uint16Array;
  /** Position units per tile unit in `vertices`. */
  posScale: number;
  indices: Uint32Array;
  extent: number;
  /** Polygons drawn (after the filter; a multipolygon counts each part). */
  polygons: number;
  /** Per vertex, its feature's row in `table` (empty without a table). */
  fidx: Uint32Array;
  /** The feature table: `tableTexels` RGBA texels per drawn feature (empty without one). */
  table: Float32Array;
  tableTexels: number;
  /** Drawn features (rows in the table). */
  rows: number;
  /** Rows whose hash came from `promoteId`. */
  promoted: number;
  /** Bindings that did not compile (each reads as absent). */
  warnings: string[];
}

type Pt = { x: number; y: number };

const filters = new Map<string, (zoom: number, feature: unknown) => boolean>();
const bound = new Map<string, CompiledBindings>();

function cached<T>(cache: Map<string, T>, key: unknown, make: () => T): T {
  const k = JSON.stringify(key);
  let v = cache.get(k);
  if (!v) {
    v = make();
    if (cache.size > 32) cache.clear();
    cache.set(k, v);
  }
  return v;
}

const filterFor = (input: FillBuildInput) =>
  cached(filters, input.filter ?? null, () => compileFilter(input.filter, `${input.rootKey ?? "layer"}.filter`));

/**
 * Decode one tile's source layer and triangulate its polygons, clipped to
 * the tile square; null when nothing passes the filter.
 */
export function buildFillMesh(input: FillBuildInput): FillMeshData | null {
  const bytes = input.raw instanceof Uint8Array ? input.raw : new Uint8Array(input.raw);
  const vt = new VectorTile(new Pbf(bytes));
  const layer = vt.layers[input.sourceLayer];
  if (!layer) return null;
  const filter = filterFor(input);
  const E = layer.extent;
  const posScale = posScaleFor(E);
  const tile = { z: input.z, x: input.x, y: input.y };
  const g = input.granularity ?? 0;
  const b = input.table
    ? cached(bound, [input.attributes ?? null, input.bindings ?? null, input.rootKey ?? null], () =>
        compileBindings(input.attributes, input.bindings, input.rootKey ?? "layer")
      )
    : null;
  const pos: number[] = [];
  const idx: number[] = [];
  const fidx: number[] = [];
  const rows: number[] = [];
  let polygons = 0;
  let promoted = 0;
  for (let f = 0; f < layer.length; f++) {
    const feat = layer.feature(f);
    if (feat.type !== 3) continue;
    if (!filter(input.zoom, feat)) continue;
    const rings = feat.loadGeometry() as unknown as Pt[][];
    const polys = classifyRings(rings as never) as unknown as Pt[][][];
    /** The feature's row, written when its first part draws (-1: not yet). */
    let row = -1;
    for (const poly of polys) {
      const flat: number[] = [];
      const holes: number[] = [];
      let ok = true;
      for (let r = 0; r < poly.length; r++) {
        const c = clipRing(poly[r]!, E);
        if (c.length === 0) {
          if (r === 0) ok = false;
          continue;
        }
        if (r > 0) holes.push(flat.length / 2);
        for (const v of c) flat.push(v);
      }
      if (!ok) continue;
      const tris = earcut(flat, holes.length ? holes : undefined, 2);
      if (tris.length === 0) continue;
      if (b && row < 0) {
        row = rows.length / 4 / b.texels;
        // as MapLibre's paint properties see it: ["id"] is the promoteId value
        const ev = evaluationFeature(feat, () => rings, E, input.promoteId);
        const { hash, promoted: p } = propertyHash(feat.properties, input.promoteId);
        if (p) promoted++;
        const r = new Float32Array(4 * b.texels);
        writeRow(r, 0, hash, p, evaluateRow(b.attributes, input.zoom, ev, tile));
        for (const v of r) rows.push(v);
      }
      if (g) {
        // on the globe: each triangle cut on the grid, vertices shared within the polygon
        const out: SubVertex[] = [];
        const v = (k: number): SubVertex => [flat[k * 2]!, flat[k * 2 + 1]!];
        for (let t = 0; t < tris.length; t += 3) subdivideTriangle(v(tris[t]!), v(tris[t + 1]!), v(tris[t + 2]!), E / g, out);
        const ids = new Map<number, number>();
        for (const p of out) {
          const px = Math.round(p[0]! * posScale), py = Math.round(p[1]! * posScale);
          let id = ids.get(px * 65536 + py);
          if (id === undefined) {
            ids.set(px * 65536 + py, (id = pos.length / 2));
            pos.push(px, py);
            if (b) fidx.push(row);
          }
          idx.push(id);
        }
        polygons++;
        continue;
      }
      const first = pos.length / 2;
      for (let i = 0; i < flat.length; i += 2) {
        pos.push(Math.round(flat[i]! * posScale), Math.round(flat[i + 1]! * posScale));
        if (b) fidx.push(row);
      }
      for (const k of tris) idx.push(first + k);
      polygons++;
    }
  }
  if (idx.length === 0) return null;
  const texels = b?.texels ?? 0;
  const n = texels ? rows.length / 4 / texels : 0;
  const table = new Float32Array(texels ? tableFloats(n, texels) : 0);
  table.set(rows);
  return {
    vertices: new Uint16Array(pos),
    posScale,
    indices: new Uint32Array(idx),
    extent: E,
    polygons,
    fidx: new Uint32Array(fidx),
    table,
    tableTexels: texels,
    rows: n,
    promoted,
    warnings: b?.warnings ?? [],
  };
}
