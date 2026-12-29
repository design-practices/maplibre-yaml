/**
 * @file Grid subdivision of tile meshes for the globe (ml-chh.20 U2, KTD4), worker side
 * @module @maplibre-yaml/effects/backends/shared
 *
 * @description
 * On the sphere a long straight edge in tile units cuts a chord under the
 * surface. MapLibre subdivides its own fill, extrusion and line geometry on
 * a regular grid in tile units (its `SubdivisionGranularitySetting`: a
 * granularity `g` cuts a tile into `g × g` cells), and so does the mesh
 * worker, for a request that carries a granularity (only while the variant
 * MapLibre draws is not `mercator`; 0 = no subdivision, the Mercator meshes
 * unchanged):
 *
 * - {@link subdivideTriangle}: one triangle clipped against every grid cell
 *   it overlaps (convex Sutherland–Hodgman), each piece fanned into
 *   triangles — the fills (U3) and extrusion roofs (U5);
 * - {@link splitSegment}: one segment cut at every grid line it crosses —
 *   line segments (U4) and wall quads along a footprint edge (U5).
 *
 * A vertex is `[x, y, ...attributes]`, tile units first. Attributes are
 * affine over a triangle (and linear along a segment), so a new vertex's
 * attributes are interpolated exactly: on an input edge by the same
 * interpolation as the position, inside the triangle by its affine function.
 *
 * No T-junctions: every crossing of an input edge with a grid line is
 * computed by {@link cross} from the edge's two endpoints in a canonical
 * order — never from the clipped piece's own corners — so two triangles
 * sharing an edge, and a roof and the wall along the same footprint edge,
 * cut it at bit-identical points; a crossing of two grid lines is the grid
 * point itself. Seam records and feature rows are built before subdivision
 * and never read what it produces.
 */

/** `[x, y, ...attributes]`: tile units, then attributes affine over the input triangle. */
export type SubVertex = number[];

/** True when `p` sorts before `q` (by x, then y): the canonical order of an edge's endpoints. */
const before = (p: SubVertex, q: SubVertex) => p[0]! < q[0]! || (p[0] === q[0] && p[1]! < q[1]!);

/**
 * Where segment `p`–`q` crosses the grid line `axis = c` (0: x, 1: y), with
 * its attributes: interpolated from the endpoints in canonical order, so
 * `cross(p, q)` and `cross(q, p)` are the same bits; the crossed coordinate
 * is `c` exactly. The segment must cross the line (`p[axis] ≠ q[axis]`).
 */
export function cross(p: SubVertex, q: SubVertex, axis: number, c: number): SubVertex {
  const [u, w] = before(p, q) ? [p, q] : [q, p];
  const t = (c - u[axis]!) / (w[axis]! - u[axis]!);
  const out = u.map((v, i) => v + (w[i]! - v) * t);
  out[axis] = c;
  return out;
}

/**
 * Segment `a`–`b` cut at every grid line it crosses (cells `s` tile units
 * wide): the endpoints and each crossing, in order from `a`, crossings of
 * an x and a y line at one point once. Each crossing comes from
 * {@link cross}, so it is the point a triangle edge along the same segment
 * is cut at.
 */
export function splitSegment(a: SubVertex, b: SubVertex, s: number): SubVertex[] {
  const cuts: Array<[number, SubVertex]> = [];
  for (let axis = 0; axis < 2; axis++) {
    const lo = Math.min(a[axis]!, b[axis]!), hi = Math.max(a[axis]!, b[axis]!);
    for (let k = Math.floor(lo / s) + 1; k * s < hi; k++) {
      const p = cross(a, b, axis, k * s);
      // the distance from a along the segment, by the axis that moves most
      const d = Math.abs(b[0]! - a[0]!) >= Math.abs(b[1]! - a[1]!) ? 0 : 1;
      cuts.push([Math.abs(p[d]! - a[d]!), p]);
    }
  }
  cuts.sort((x, y) => x[0] - y[0]);
  const out = [a];
  for (const [, p] of cuts) {
    const last = out[out.length - 1]!;
    if (p[0] !== last[0] || p[1] !== last[1]) out.push(p);
  }
  out.push(b);
  return out;
}

/** A clipped piece's corner: the vertex, and the input edges it lies on (bit i: edge i → i + 1). */
type Corner = { v: SubVertex; on: number };

/**
 * Triangle `a`, `b`, `c` subdivided on the grid of `s`-unit cells: each
 * piece's triangles pushed to `out` as vertex triples, winding kept. A
 * triangle inside one cell is pushed as it is; a triangle of zero area
 * pushes nothing. The pieces' areas sum to the triangle's.
 */
export function subdivideTriangle(a: SubVertex, b: SubVertex, c: SubVertex, s: number, out: SubVertex[]): void {
  const tri = [a, b, c];
  const x0 = Math.floor(Math.min(a[0]!, b[0]!, c[0]!) / s), x1 = Math.ceil(Math.max(a[0]!, b[0]!, c[0]!) / s);
  const y0 = Math.floor(Math.min(a[1]!, b[1]!, c[1]!) / s), y1 = Math.ceil(Math.max(a[1]!, b[1]!, c[1]!) / s);
  if (x1 - x0 <= 1 && y1 - y0 <= 1) {
    out.push(a, b, c);
    return;
  }
  // the affine function each attribute is over the triangle: f(x, y) = f(a) + gx (x - ax) + gy (y - ay)
  const ux = b[0]! - a[0]!, uy = b[1]! - a[1]!, vx = c[0]! - a[0]!, vy = c[1]! - a[1]!;
  const det = ux * vy - vx * uy;
  if (det === 0) return;
  const at = (x: number, y: number): SubVertex => {
    const dx = x - a[0]!, dy = y - a[1]!;
    const l1 = (dx * vy - vx * dy) / det, l2 = (ux * dy - dx * uy) / det;
    const v = a.map((av, i) => av + (b[i]! - av) * l1 + (c[i]! - av) * l2);
    v[0] = x;
    v[1] = y;
    return v;
  };
  /** Keep the part of `poly` on one side of the line `axis = k·s` (`upper`: the side above it). */
  const clip = (poly: Corner[], axis: number, k: number, upper: boolean): Corner[] => {
    const line = k * s;
    const res: Corner[] = [];
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]!, q = poly[(i + 1) % poly.length]!;
      const dp = upper ? p.v[axis]! - line : line - p.v[axis]!;
      const dq = upper ? q.v[axis]! - line : line - q.v[axis]!;
      if (dp >= 0) res.push(p);
      if ((dp > 0 && dq < 0) || (dp < 0 && dq > 0)) {
        const edge = p.on & q.on;
        if (edge) {
          // on input edge e: its crossing from its own endpoints, as the neighbour sharing it computes it
          const e = edge & 1 ? 0 : edge & 2 ? 1 : 2;
          res.push({ v: cross(tri[e]!, tri[(e + 1) % 3]!, axis, line), on: 1 << e });
        } else {
          // along the other axis's grid line (both corners on it): the grid point itself
          res.push({ v: axis ? at(p.v[0]!, line) : at(line, p.v[1]!), on: 0 });
        }
      }
    }
    return res;
  };
  // corner i lies on edges i (i → i + 1) and i - 1
  const start: Corner[] = [{ v: a, on: 0b101 }, { v: b, on: 0b011 }, { v: c, on: 0b110 }];
  for (let i = x0; i < x1; i++) {
    let col = i > x0 ? clip(start, 0, i, true) : start;
    if (i + 1 < x1) col = clip(col, 0, i + 1, false);
    for (let j = y0; j < y1 && col.length >= 3; j++) {
      let cell = j > y0 ? clip(col, 1, j, true) : col;
      if (j + 1 < y1) cell = clip(cell, 1, j + 1, false);
      if (cell.length < 3) continue;
      let area = 0;
      for (let k = 0; k < cell.length; k++) {
        const p = cell[k]!.v, q = cell[(k + 1) % cell.length]!.v;
        area += p[0]! * q[1]! - q[0]! * p[1]!;
      }
      if (Math.abs(area) <= 1e-9 * s * s) continue;
      for (let k = 1; k + 1 < cell.length; k++) out.push(cell[0]!.v, cell[k]!.v, cell[k + 1]!.v);
    }
  }
}
