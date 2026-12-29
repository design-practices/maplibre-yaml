/**
 * @file Tile mesh builder for the line backend (runs in the mesh worker)
 * @module @maplibre-yaml/effects/backends/lines
 *
 * @description
 * ml-3mwb U9 (R16, KTD13). One mesh per MapLibre tile from the raw
 * vector-tile bytes MapLibre already loaded, with the static `line` layer's
 * own `filter`, `line-width`, `line-blur`, `line-join`, `line-cap`,
 * `line-miter-limit` and `line-round-limit` (MapLibre's style-spec
 * evaluator, extrusions/expressions.ts) — so the effect draws the same
 * strokes, as wide, as the static layer.
 *
 * **One instance per segment.** The stroke is not triangulated here: each
 * segment is one instanced quad (four corners from `gl_VertexID`), sized in
 * the vertex stage from the width at the map's zoom, and the fragment stage
 * decides coverage analytically — the strip of the segment, its end cap,
 * and at a joint its side of the joint's bisector (the miter line). Two
 * segments meeting at a joint split the plane along that line, so a joint
 * is drawn exactly once: an additive or translucent effect never doubles
 * at a bend. Round joins and caps are exact discs; miter, bevel and the
 * miter/round limits follow MapLibre's `line_bucket` rules.
 *
 * Per instance ({@link LINE_INSTANCE_BYTES} + 16 per attribute texel):
 *
 * | byte | field | |
 * |---|---|---|
 * | 0 | `a_seg` | A.x, A.y, B.x, B.y, float32 tile units |
 * | 16 | `a_join` | the bisector normals at A and B, int16 normalised ((0, 0) at a cap) |
 * | 24 | `a_kind` | how each end is drawn ({@link END}), uint8 × 2 |
 * | 28 | `a_w` | width at the tile's zoom and zoom + 1, blur at both, float32 CSS px |
 * | 44 | `a_al` | `along` at A: tile units from the piece's start, float32 |
 * | 48 | `a_t0` | `i.feature` hash, presence bits, 1 if the hash is the promoteId's, 0 |
 * | 64… | `a_t1`, `a_t2` | attribute channels (the extrusions feature-table row layout) |
 *
 * **Pieces and crossings (the along stitch, lines/seams.ts).** A piece is
 * one part of one feature in this tile: its segments are a contiguous run
 * of instances, `along` counted from its first vertex. The tile generator
 * cut the true line at the tile's buffer, so `along` restarts in every
 * tile; for each place a piece crosses the tile square's boundary the
 * builder records where (edge and position), in which direction, and the
 * piece's `along` there. The main thread matches those crossings across
 * neighbouring tiles and offsets each piece so `along` runs on unbroken.
 *
 * **On the globe (ml-chh.20 U4, KTD4).** A request with a `granularity`
 * (MapLibre's line setting, 512 / 2^z; 0 or absent on the `mercator`
 * variant: the mesh is built exactly as before) cuts each segment at every
 * grid line it crosses (shared/subdivide.ts `splitSegment`), so a long
 * segment follows the sphere instead of cutting a chord under it. The cuts
 * are straight joints of kind {@link END}.split: no extension, the corners
 * placed across the segment's own direction (`a_join` at that end), so the
 * two quads share their corners and draw the stroke exactly once. Each
 * instance of a subdivided mesh carries 8 more bytes, `a_sub` (its start's
 * distance along the segment it was cut from, and that segment's length),
 * so `i.uv` and `i.faceSize` are the Mercator ones. Joints, pieces' along,
 * feature rows and square crossings are computed from the segments before
 * they are cut, and are the Mercator mesh's.
 */

import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import type { StylePropertySpecification } from "@maplibre/maplibre-gl-style-spec";
import {
  compileFilter,
  compileNumberProperty,
  compileEnumProperty,
  evaluationFeature,
  type CompiledNumber,
  type CompiledAttribute,
  type ZoomInterp,
} from "../extrusions/expressions";
import { propertyHash } from "../shared/feature-hash";
import { compileBindings, evaluateRow } from "../shared/feature-rows";
import type { AttributeSpec } from "../../contract";
import { splitSegment } from "../shared/subdivide";

/** Bytes per segment instance before the per-feature texels. */
export const LINE_INSTANCE_BYTES = 48;
/** Byte offsets inside an instance. */
export const LB = { seg: 0, join: 16, kind: 24, w: 28, along: 44, t0: 48 } as const;
/** Floats per crossing record. */
export const CROSSING_FLOATS = 7;

/** How one end of a segment is drawn (`a_kind`). Joints are ≥ 3; `split`, a cut on the globe's grid, is a straight joint. */
export const END = { butt: 0, square: 1, roundCap: 2, miter: 3, bevel: 4, round: 5, split: 6 } as const;

/** One tile to build (the worker request's `kind: "line"`). */
export interface LineBuildInput {
  kind: "line";
  raw: ArrayBuffer | Uint8Array;
  sourceLayer: string;
  filter?: unknown;
  /** The static layer's authored values (absent = the spec default). */
  width?: unknown;
  blur?: unknown;
  join?: unknown;
  cap?: unknown;
  miterLimit?: unknown;
  roundLimit?: unknown;
  /** Diagnostics prefix for expression errors, e.g. `layers.roads`. */
  rootKey?: string;
  /** The source's `promoteId` property for this source layer, when it declares one. */
  promoteId?: string;
  /** The effect's declared attributes (R5) and the document's bindings for them. */
  attributes?: Readonly<Record<string, AttributeSpec>>;
  bindings?: Readonly<Record<string, unknown>>;
  /** The tile's canonical coordinates. */
  z: number;
  x: number;
  y: number;
  /** MapLibre's overscaled zoom for this tile: layout and composite values evaluate here. */
  zoom: number;
  /**
   * MapLibre's line granularity for this tile on the globe (ml-chh.20 U4):
   * each segment is cut on a `granularity × granularity` grid. 0 or absent:
   * none — the Mercator mesh.
   */
  granularity?: number;
}

export interface LineMeshData {
  /** Interleaved instances, {@link stride} bytes each. */
  instances: ArrayBuffer;
  stride: number;
  /** A subdivided mesh: each instance's last 8 bytes are `a_sub` (float32 × 2). */
  sub?: true;
  /** Per-feature texels per instance (1 + attribute texels). */
  texels: number;
  count: number;
  extent: number;
  /** Pieces: [first instance, instance count] pairs. */
  pieces: Uint32Array;
  /** Crossings of the tile square, {@link CROSSING_FLOATS} each: piece, edge, position, along, dx, dy, outbound. */
  crossings: Float64Array;
  /** The main thread interpolates width and blur by zoom with these. */
  interp: { width: ZoomInterp; blur: ZoomInterp };
  /** Lines drawn (after the filter; a multi-line counts each part). */
  lines: number;
  /** Binding problems (each warned once on the main thread). */
  warnings: string[];
}

type Pt = { x: number; y: number };

const NUMBER = (dflt: number, dataDriven: boolean, interpolated: boolean): StylePropertySpecification =>
  ({
    type: "number",
    default: dflt,
    minimum: 0,
    "property-type": dataDriven ? "data-driven" : "data-constant",
    expression: { interpolated, parameters: dataDriven ? ["zoom", "feature", "feature-state"] : ["zoom"] },
  }) as unknown as StylePropertySpecification;

const JOINS = ["bevel", "round", "miter"] as const;
const CAPS = ["butt", "round", "square"] as const;

interface Compiled {
  filter: (z: number, f: unknown, canonical?: { z: number; x: number; y: number }) => boolean;
  width: CompiledNumber;
  blur: CompiledNumber;
  join: (z: number, f: unknown) => (typeof JOINS)[number];
  cap: (z: number, f: unknown) => (typeof CAPS)[number];
  miterLimit: CompiledNumber;
  roundLimit: CompiledNumber;
  attributes: CompiledAttribute[];
  texels: number;
  warnings: string[];
}

const cache = new Map<string, Compiled>();

function compiled(input: LineBuildInput): Compiled {
  const key = JSON.stringify([
    input.filter ?? null,
    input.width ?? null,
    input.blur ?? null,
    input.join ?? null,
    input.cap ?? null,
    input.miterLimit ?? null,
    input.roundLimit ?? null,
    input.attributes ?? null,
    input.bindings ?? null,
    input.rootKey ?? null,
  ]);
  let c = cache.get(key);
  if (!c) {
    const root = input.rootKey ?? "layer";
    c = {
      ...compileBindings(input.attributes, input.bindings, root),
      filter: compileFilter(input.filter, `${root}.filter`),
      width: compileNumberProperty(input.width, `${root}.paint.line-width`, NUMBER(1, true, true), 1),
      blur: compileNumberProperty(input.blur, `${root}.paint.line-blur`, NUMBER(0, true, true), 0),
      join: compileEnumProperty(input.join, `${root}.layout.line-join`, JOINS, "miter", true),
      cap: compileEnumProperty(input.cap, `${root}.layout.line-cap`, CAPS, "butt", true),
      miterLimit: compileNumberProperty(input.miterLimit, `${root}.layout.line-miter-limit`, NUMBER(2, false, true), 2),
      roundLimit: compileNumberProperty(input.roundLimit, `${root}.layout.line-round-limit`, NUMBER(1.05, false, true), 1.05),
    };
    if (cache.size > 32) cache.clear();
    cache.set(key, c);
  }
  return c;
}

/** `i.feature` for a line: the promoteId value's hash, else a hash of its properties (identical in every tile; shared/feature-hash.ts). */
export const lineHash = propertyHash;

const capKind = (cap: string) => (cap === "round" ? END.roundCap : cap === "square" ? END.square : END.butt);

/**
 * How MapLibre draws the joint between two segments (line_bucket.ts):
 * a round join on a near-straight joint is a miter, a miter past the
 * limit a bevel, a bevel within it a miter (a flip-bevel is drawn as a bevel).
 */
export function jointKind(join: string, miterLength: number, miterLimit: number, roundLimit: number): number {
  let j = join;
  if (join === "bevel") miterLimit = 1.05;
  if (j === "round" && miterLength < roundLimit) j = "miter";
  if (j === "miter" && miterLength > miterLimit) j = "bevel";
  if (j === "bevel" && miterLength < miterLimit) j = "miter";
  return j === "round" ? END.round : j === "bevel" ? END.bevel : END.miter;
}

/**
 * Decode one tile's source layer and build its segment instances, pieces
 * and square crossings; null when nothing passes the filter.
 */
export function buildLineMesh(input: LineBuildInput): LineMeshData | null {
  const bytes = input.raw instanceof Uint8Array ? input.raw : new Uint8Array(input.raw);
  const vt = new VectorTile(new Pbf(bytes));
  const layer = vt.layers[input.sourceLayer];
  if (!layer) return null;
  const c = compiled(input);
  const E = layer.extent;
  const tile = { z: input.z, x: input.x, y: input.y };
  const z0 = input.zoom, z1 = input.zoom + 1;
  const miterLimit = c.miterLimit.evaluate(z0, undefined);
  const roundLimit = c.roundLimit.evaluate(z0, undefined);
  const texels = Math.max(1, c.texels);
  const g = input.granularity ?? 0;
  const stride = LINE_INSTANCE_BYTES + 16 * texels + (g ? 8 : 0);

  let cap = 1024;
  let buf = new ArrayBuffer(cap * stride);
  let dv = new DataView(buf);
  let count = 0;
  const grow = () => {
    cap *= 2;
    const next = new ArrayBuffer(cap * stride);
    new Uint8Array(next).set(new Uint8Array(buf));
    buf = next;
    dv = new DataView(buf);
  };
  const pieces: number[] = [];
  const crossings: number[] = [];
  let lines = 0;
  const norm = (v: number) => Math.max(-32767, Math.min(32767, Math.round(v * 32767)));

  for (let f = 0; f < layer.length; f++) {
    const feat = layer.feature(f);
    if (feat.type !== 2) continue;
    let geometry: Pt[][] | undefined;
    const rings = () => (geometry ??= feat.loadGeometry() as unknown as Pt[][]);
    const ev = evaluationFeature(feat as never, rings, E, input.promoteId);
    if (!c.filter(z0, ev, tile)) continue;
    const w0 = c.width.evaluate(z0, ev, tile);
    const w1 = c.width.interp.zoomDependent ? c.width.evaluate(z1, ev, tile) : w0;
    const b0 = c.blur.evaluate(z0, ev, tile);
    const b1 = c.blur.interp.zoomDependent ? c.blur.evaluate(z1, ev, tile) : b0;
    if (w0 <= 0 && w1 <= 0) continue;
    const join = c.join(z0, ev);
    const capK = capKind(c.cap(z0, ev));
    const { hash, promoted } = propertyHash(feat.properties as Record<string, unknown>, input.promoteId);
    const { presence, values } = evaluateRow(c.attributes, z0, ev, tile);

    for (const raw of rings()) {
      // drop repeated vertices (MapLibre skips them too)
      const pts: Pt[] = [];
      for (const p of raw) {
        const last = pts[pts.length - 1];
        if (!last || last.x !== p.x || last.y !== p.y) pts.push(p);
      }
      if (pts.length < 2) continue;
      lines++;
      const pieceIndex = pieces.length / 2;
      const first = count;
      const n = pts.length - 1;
      // segment directions (unit)
      const dirs: Array<[number, number]> = [];
      for (let i = 0; i < n; i++) {
        const dx = pts[i + 1]!.x - pts[i]!.x, dy = pts[i + 1]!.y - pts[i]!.y;
        const l = Math.hypot(dx, dy);
        dirs.push([dx / l, dy / l]);
      }
      // bisector normal and kind at each interior vertex
      const jm: Array<[number, number]> = [];
      const jk: number[] = [];
      for (let i = 1; i < n; i++) {
        const [px, py] = dirs[i - 1]!, [nx, ny] = dirs[i]!;
        let mx = px + nx, my = py + ny;
        const ml = Math.hypot(mx, my);
        if (ml < 1e-9) {
          // a full reversal: the segments' end planes are each other's
          mx = nx;
          my = ny;
        } else {
          mx /= ml;
          my /= ml;
        }
        const cosHalf = mx * nx + my * ny;
        const miterLength = cosHalf > 1e-9 ? 1 / cosHalf : Infinity;
        jm[i] = [mx, my];
        jk[i] = jointKind(join, miterLength, miterLimit, roundLimit);
      }
      /** One instance: segment a→b, its ends' joint normals and kinds, along at a. */
      const put = (ax: number, ay: number, bx: number, by: number, mA: number[], mB: number[], kA: number, kB: number, al: number) => {
        if (count === cap) grow();
        const o = count * stride;
        dv.setFloat32(o + LB.seg, ax, true);
        dv.setFloat32(o + LB.seg + 4, ay, true);
        dv.setFloat32(o + LB.seg + 8, bx, true);
        dv.setFloat32(o + LB.seg + 12, by, true);
        dv.setInt16(o + LB.join, norm(mA[0]!), true);
        dv.setInt16(o + LB.join + 2, norm(mA[1]!), true);
        dv.setInt16(o + LB.join + 4, norm(mB[0]!), true);
        dv.setInt16(o + LB.join + 6, norm(mB[1]!), true);
        dv.setUint8(o + LB.kind, kA);
        dv.setUint8(o + LB.kind + 1, kB);
        dv.setFloat32(o + LB.w, w0, true);
        dv.setFloat32(o + LB.w + 4, w1, true);
        dv.setFloat32(o + LB.w + 8, b0, true);
        dv.setFloat32(o + LB.w + 12, b1, true);
        dv.setFloat32(o + LB.along, al, true);
        dv.setFloat32(o + LB.t0, hash, true);
        dv.setFloat32(o + LB.t0 + 4, presence, true);
        dv.setFloat32(o + LB.t0 + 8, promoted ? 1 : 0, true);
        for (const [channel, v] of values) {
          for (let k = 0; k < v.length; k++) dv.setFloat32(o + LB.t0 + 16 + 4 * (channel + k), v[k]!, true);
        }
        count++;
        return o + stride - 8;
      };
      let along = 0;
      for (let i = 0; i < n; i++) {
        const a = pts[i]!, b = pts[i + 1]!;
        const mA = i > 0 ? jm[i]! : [0, 0];
        const mB = i < n - 1 ? jm[i + 1]! : [0, 0];
        const kA = i > 0 ? jk[i]! : capK, kB = i < n - 1 ? jk[i + 1]! : capK;
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        crossSquare(a, b, along, len, E, pieceIndex, crossings);
        if (g) {
          // on the globe: cut at every grid line, each cut a straight joint along the segment
          const cuts = splitSegment([a.x, a.y], [b.x, b.y], E / g);
          for (let k = 0; k + 1 < cuts.length; k++) {
            const [px, py] = cuts[k]!, [qx, qy] = cuts[k + 1]!;
            const last = k + 2 === cuts.length;
            const off = Math.hypot(px! - a.x, py! - a.y);
            const o = put(px!, py!, qx!, qy!, k ? dirs[i]! : mA, last ? mB : dirs[i]!, k ? END.split : kA, last ? kB : END.split, along + off);
            dv.setFloat32(o, off, true);
            dv.setFloat32(o + 4, len, true);
          }
        } else put(a.x, a.y, b.x, b.y, mA, mB, kA, kB, along);
        along += len;
      }
      pieces.push(first, count - first);
    }
  }
  if (count === 0) return null;
  return {
    instances: buf.slice(0, count * stride),
    stride,
    ...(g ? { sub: true as const } : {}),
    texels,
    count,
    extent: E,
    pieces: new Uint32Array(pieces),
    crossings: new Float64Array(crossings),
    interp: { width: c.width.interp, blur: c.blur.interp },
    lines,
    warnings: c.warnings,
  };
}

/**
 * Record where segment a→b crosses the tile square's boundary. Edges:
 * 0 west (x = 0), 1 east (x = E), 2 north (y = 0), 3 south (y = E); the
 * position is the other coordinate. "Inside" is x < c consistently, so the
 * tile on either side of an edge agrees on which segment crosses it.
 */
export function crossSquare(a: Pt, b: Pt, along: number, len: number, E: number, piece: number, out: number[]): void {
  const lines: Array<[edge: number, axis: 0 | 1, c: number]> = [
    [0, 0, 0],
    [1, 0, E],
    [2, 1, 0],
    [3, 1, E],
  ];
  const dx = b.x - a.x, dy = b.y - a.y;
  for (const [edge, axis, c] of lines) {
    const pa = axis === 0 ? a.x : a.y, pb = axis === 0 ? b.x : b.y;
    if (pa < c === pb < c) continue;
    const u = (c - pa) / (pb - pa);
    const pos = axis === 0 ? a.y + u * dy : a.x + u * dx;
    if (pos < 0 || pos > E) continue;
    // outbound: leaving the square across this edge
    const outbound = edge === 0 || edge === 2 ? pb < c : pb >= c;
    out.push(piece, edge, pos, along + u * len, dx / len, dy / len, outbound ? 1 : 0);
  }
}
