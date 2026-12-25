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
 *   continuous across tile seams).
 */

import { VectorTile, classifyRings } from "@mapbox/vector-tile";
import Pbf from "pbf";
import earcut from "earcut";
import { compileFilter } from "../extrusions/expressions";
import { clipRing } from "../extrusions/mesh-build";
import { posScaleFor } from "../extrusions/vertex-format";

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
  /** MapLibre's overscaled zoom for this tile: the filter evaluates here. */
  zoom: number;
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
}

type Pt = { x: number; y: number };

const filters = new Map<string, (zoom: number, feature: unknown) => boolean>();

function filterFor(input: FillBuildInput) {
  const key = JSON.stringify(input.filter ?? null);
  let f = filters.get(key);
  if (!f) {
    f = compileFilter(input.filter, `${input.rootKey ?? "layer"}.filter`);
    if (filters.size > 32) filters.clear();
    filters.set(key, f);
  }
  return f;
}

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
  const pos: number[] = [];
  const idx: number[] = [];
  let polygons = 0;
  for (let f = 0; f < layer.length; f++) {
    const feat = layer.feature(f);
    if (feat.type !== 3) continue;
    if (!filter(input.zoom, feat)) continue;
    const polys = classifyRings(feat.loadGeometry() as never) as unknown as Pt[][][];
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
      const first = pos.length / 2;
      for (let i = 0; i < flat.length; i += 2) {
        pos.push(Math.round(flat[i]! * posScale), Math.round(flat[i + 1]! * posScale));
      }
      for (const k of tris) idx.push(first + k);
      polygons++;
    }
  }
  if (idx.length === 0) return null;
  return {
    vertices: new Uint16Array(pos),
    posScale,
    indices: new Uint32Array(idx),
    extent: E,
    polygons,
  };
}
