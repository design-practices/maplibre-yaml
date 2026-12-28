/**
 * Grid subdivision for the globe (ml-chh.20 U2, KTD4; backends/shared/subdivide.ts
 * and its use in backends/fills/mesh-build.ts):
 *
 * - a subdivided triangle keeps its area, every piece inside one grid cell;
 * - attributes affine over the triangle are interpolated exactly;
 * - no T-junctions: triangles sharing an edge cut it at the same points
 *   (every interior edge in exactly two triangles, no vertex inside another
 *   triangle's edge), and a segment split along the same edge
 *   (`splitSegment`, for walls and lines) is cut at the same points;
 * - a fill mesh built with a granularity covers the same area, and its
 *   feature table, rows and per-feature `fidx` are the Mercator mesh's;
 * - without a granularity (0 or absent: every Mercator mesh) the fill mesh
 *   is byte-identical to the one built before subdivision existed: golden
 *   hashes of the OpenMapTiles fixtures, recorded at 5d1f4001.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import earcut from "earcut";
import { cross, splitSegment, subdivideTriangle, type SubVertex } from "../src/backends/shared/subdivide";
import { buildFillMesh, type FillMeshData } from "../src/backends/fills/mesh-build";
import { makeTile } from "./helpers";

const HERE = dirname(fileURLToPath(import.meta.url));

/** A deterministic pseudo-random sequence. */
function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
}

const area2 = (a: SubVertex, b: SubVertex, c: SubVertex) => (b[0]! - a[0]!) * (c[1]! - a[1]!) - (c[0]! - a[0]!) * (b[1]! - a[1]!);

function triangles(out: SubVertex[]): Array<[SubVertex, SubVertex, SubVertex]> {
  const t: Array<[SubVertex, SubVertex, SubVertex]> = [];
  for (let i = 0; i < out.length; i += 3) t.push([out[i]!, out[i + 1]!, out[i + 2]!]);
  return t;
}

/** The T-junction check: interior edges in exactly two triangles, boundary edges in one, no vertex inside an edge. */
function expectWatertight(tris: Array<[SubVertex, SubVertex, SubVertex]>, onBoundary: (p: SubVertex, q: SubVertex) => boolean) {
  const key = (p: SubVertex) => `${p[0]},${p[1]}`;
  const edges = new Map<string, { n: number; p: SubVertex; q: SubVertex }>();
  const verts = new Map<string, SubVertex>();
  for (const t of tris) {
    for (let i = 0; i < 3; i++) {
      const p = t[i]!, q = t[(i + 1) % 3]!;
      verts.set(key(p), p);
      const k = [key(p), key(q)].sort().join("|");
      const e = edges.get(k) ?? { n: 0, p, q };
      e.n++;
      edges.set(k, e);
    }
  }
  for (const { n, p, q } of edges.values()) {
    if (n === 1) expect(onBoundary(p, q), `edge ${key(p)} → ${key(q)} is in one triangle but not on the boundary`).toBe(true);
    else expect(n, `edge ${key(p)} → ${key(q)}`).toBe(2);
    // no vertex strictly inside this edge (a T-junction)
    const len = Math.hypot(q[0]! - p[0]!, q[1]! - p[1]!);
    for (const v of verts.values()) {
      if (v === p || v === q || key(v) === key(p) || key(v) === key(q)) continue;
      const t = ((v[0]! - p[0]!) * (q[0]! - p[0]!) + (v[1]! - p[1]!) * (q[1]! - p[1]!)) / (len * len);
      if (t <= 0 || t >= 1) continue;
      const d = Math.abs(area2(p, q, v)) / len;
      expect(d > 1e-6, `vertex ${key(v)} lies inside edge ${key(p)} → ${key(q)}`).toBe(true);
    }
  }
}

describe("subdivideTriangle (KTD4)", () => {
  const S = 512;

  it("keeps the area, every piece inside one grid cell, winding kept", () => {
    const r = rng(7);
    for (let n = 0; n < 200; n++) {
      const v = (): SubVertex => [r() * 4096, r() * 4096];
      const [a, b, c] = [v(), v(), v()];
      const out: SubVertex[] = [];
      subdivideTriangle(a, b, c, S, out);
      const whole = area2(a, b, c);
      let sum = 0;
      for (const [p, q, w] of triangles(out)) {
        const piece = area2(p, q, w);
        expect(Math.sign(piece) === Math.sign(whole) || Math.abs(piece) < 1e-6).toBe(true);
        sum += piece;
        const cx = Math.floor(Math.min(p[0]!, q[0]!, w[0]!) / S), cy = Math.floor(Math.min(p[1]!, q[1]!, w[1]!) / S);
        for (const u of [p, q, w]) {
          expect(u[0]!).toBeGreaterThanOrEqual(cx * S - 1e-9);
          expect(u[0]!).toBeLessThanOrEqual((cx + 1) * S + 1e-9);
          expect(u[1]!).toBeGreaterThanOrEqual(cy * S - 1e-9);
          expect(u[1]!).toBeLessThanOrEqual((cy + 1) * S + 1e-9);
        }
      }
      expect(sum).toBeCloseTo(whole, 6);
    }
  });

  it("a triangle inside one cell is pushed as it is; one of zero area pushes nothing when it spans cells", () => {
    const out: SubVertex[] = [];
    const a = [10, 10, 1], b = [500, 20, 2], c = [30, 400, 3];
    subdivideTriangle(a, b, c, S, out);
    expect(out).toEqual([a, b, c]);
    expect(out[0]).toBe(a);
    out.length = 0;
    subdivideTriangle([0, 0], [1000, 1000], [2000, 2000], S, out);
    expect(out).toEqual([]);
  });

  it("interpolates attributes affine over the triangle exactly", () => {
    const f = (x: number, y: number) => [0.25 * x - 3.5 * y + 17, -0.001 * x + 0.002 * y, 42];
    const r = rng(11);
    for (let n = 0; n < 50; n++) {
      const v = (): SubVertex => {
        const x = r() * 8192 - 2048, y = r() * 8192 - 2048;
        return [x, y, ...f(x, y)];
      };
      const out: SubVertex[] = [];
      subdivideTriangle(v(), v(), v(), 1024, out);
      for (const p of out) {
        const want = f(p[0]!, p[1]!);
        for (let i = 0; i < want.length; i++) expect(p[2 + i]!).toBeCloseTo(want[i]!, 6);
      }
    }
  });

  it("no T-junctions: a triangulated polygon with a hole, subdivided, is watertight", () => {
    const outer = [[100, 130], [3900, 250], [3700, 3950], [300, 3600], [1900, 2100]];
    const hole = [[1500, 900], [2600, 1000], [2300, 1700]];
    const flat = [...outer, ...hole].flat();
    const tris = earcut(flat, [outer.length], 2);
    const out: SubVertex[] = [];
    const v = (k: number): SubVertex => [flat[k * 2]!, flat[k * 2 + 1]!];
    for (let t = 0; t < tris.length; t += 3) subdivideTriangle(v(tris[t]!), v(tris[t + 1]!), v(tris[t + 2]!), S, out);
    expect(out.length / 3).toBeGreaterThan(tris.length / 3 * 4);
    const rings = [outer, hole];
    const onBoundary = (p: SubVertex, q: SubVertex) =>
      rings.some((ring) =>
        ring.some((a, i) => {
          const b = ring[(i + 1) % ring.length]!;
          const d = (u: SubVertex) => Math.abs((b[0]! - a[0]!) * (u[1]! - a[1]!) - (u[0]! - a[0]!) * (b[1]! - a[1]!)) / Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!);
          return d(p) < 1e-6 && d(q) < 1e-6;
        })
      );
    expectWatertight(triangles(out), onBoundary);
    // the original area, hole open
    const ring = (r: number[][]) => r.reduce((s, a, i) => s + a[0]! * r[(i + 1) % r.length]![1]! - r[(i + 1) % r.length]![0]! * a[1]!, 0) / 2;
    const sum = triangles(out).reduce((s, [a, b, c]) => s + Math.abs(area2(a, b, c)) / 2, 0);
    expect(sum).toBeCloseTo(Math.abs(ring(outer)) - Math.abs(ring(hole)), 4);
  });
});

describe("cross and splitSegment: the cuts walls and lines will share with roofs (KTD4)", () => {
  it("cross gives the same bits from either end, the crossed coordinate exact", () => {
    const r = rng(3);
    for (let n = 0; n < 100; n++) {
      const p = [r() * 4096, r() * 4096, r()], q = [r() * 4096 + 4096, r() * 4096, r()];
      const c = 4096 + 0.5;
      expect(cross(p, q, 0, c)).toEqual(cross(q, p, 0, c));
      expect(cross(p, q, 0, c)[0]).toBe(c);
    }
  });

  it("splitSegment cuts at every grid line, in order, attributes linear; the endpoints kept", () => {
    const a = [100, 3000, 0], b = [2900, 50, 10];
    const pts = splitSegment(a, b, 512);
    expect(pts[0]).toBe(a);
    expect(pts[pts.length - 1]).toBe(b);
    // x lines 512…2560 (5) and y lines 512…2560 (5)
    expect(pts).toHaveLength(12);
    for (let i = 1; i < pts.length; i++) expect(pts[i]![0]!).toBeGreaterThan(pts[i - 1]![0]!);
    for (const p of pts.slice(1, -1)) {
      expect(p[0]! % 512 === 0 || p[1]! % 512 === 0).toBe(true);
      expect(p[2]).toBeCloseTo(((p[0]! - 100) / 2800) * 10, 9);
    }
    expect(splitSegment([10, 10], [20, 20], 512)).toEqual([[10, 10], [20, 20]]);
  });

  it("a triangle's edge is cut at exactly the points splitSegment cuts it at (a roof and its wall meet)", () => {
    const a = [130, 70], b = [3990, 1230], c = [800, 3800];
    const out: SubVertex[] = [];
    subdivideTriangle(a, b, c, 512, out);
    for (const [p, q] of [[a, b], [b, c], [c, a]] as const) {
      const cuts = splitSegment(p, q, 512).slice(1, -1);
      for (const cut of cuts) expect(out.some((v) => v[0] === cut[0] && v[1] === cut[1]), `${cut}`).toBe(true);
    }
  });
});

// ------------------------------------------------------------ the fill mesh

const base = { kind: "fill" as const, sourceLayer: "parks", z: 4, x: 4, y: 6, zoom: 4 };

function points(m: FillMeshData): SubVertex[] {
  const out: SubVertex[] = [];
  for (let i = 0; i < m.vertices.length; i += 2) out.push([m.vertices[i]! / m.posScale, m.vertices[i + 1]! / m.posScale]);
  return out;
}

function meshTriangles(m: FillMeshData) {
  const p = points(m);
  const t: Array<[SubVertex, SubVertex, SubVertex]> = [];
  for (let i = 0; i < m.indices.length; i += 3) t.push([p[m.indices[i]!]!, p[m.indices[i + 1]!]!, p[m.indices[i + 2]!]!]);
  return t;
}

const meshArea = (m: FillMeshData) => meshTriangles(m).reduce((s, [a, b, c]) => s + Math.abs(area2(a, b, c)) / 2, 0);

describe("buildFillMesh with a granularity (U2)", () => {
  const raw = makeTile("parks", [
    { id: 1, properties: { class: "park", name: "a" }, rings: [[[100, 100], [3000, 300], [2600, 2900], [200, 2500]], [[1500, 1700], [1800, 1000], [900, 900]]] },
    { id: 2, properties: { class: "wood" }, rings: [[[3200, 3200], [4600, 3300], [4500, 4700], [3100, 4400]]] },
  ]);

  it("covers the same area as the Mercator mesh, each triangle inside one cell of MapLibre's grid", () => {
    const flat = buildFillMesh({ ...base, raw })!;
    for (const g of [2, 8, 32]) {
      const sub = buildFillMesh({ ...base, raw, granularity: g })!;
      expect(sub.indices.length).toBeGreaterThan(flat.indices.length);
      // the new vertices round to posScale units (1/16 of a tile unit) as every fill vertex does
      expect(meshArea(sub) / meshArea(flat)).toBeCloseTo(1, 4);
      const s = sub.extent / g;
      for (const tri of meshTriangles(sub)) {
        const cx = Math.floor(Math.min(...tri.map((v) => v[0]!)) / s), cy = Math.floor(Math.min(...tri.map((v) => v[1]!)) / s);
        for (const v of tri) expect(v[0]! <= (cx + 1) * s + 1 && v[1]! <= (cy + 1) * s + 1).toBe(true);
      }
    }
  });

  it("no T-junctions in the uploaded mesh: interior edges shared by two triangles", () => {
    const sub = buildFillMesh({ ...base, raw, granularity: 8 })!;
    const rings = [
      [[100, 100], [3000, 300], [2600, 2900], [200, 2500]],
      [[900, 900], [1800, 1000], [1500, 1700]],
      [[3200, 3200], [4600, 3300], [4500, 4700], [3100, 4400]],
      // the tile square the second feature is clipped to
      [[0, 0], [4096, 0], [4096, 4096], [0, 4096]],
    ];
    const onBoundary = (p: SubVertex, q: SubVertex) =>
      rings.some((ring) =>
        ring.some((a, i) => {
          const b = ring[(i + 1) % ring.length]!;
          const d = (u: SubVertex) => Math.abs((b[0]! - a[0]!) * (u[1]! - a[1]!) - (u[0]! - a[0]!) * (b[1]! - a[1]!)) / Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!);
          // rounded to posScale units: within one unit of the ring
          return d(p) < 1 && d(q) < 1;
        })
      );
    expectWatertight(meshTriangles(sub), onBoundary);
  });

  it("the feature table, rows and each vertex's feature are the Mercator mesh's (built before subdivision)", () => {
    const input = { ...base, raw, table: true, promoteId: "name" };
    const flat = buildFillMesh(input)!;
    const sub = buildFillMesh({ ...input, granularity: 8 })!;
    expect(Buffer.from(sub.table.buffer).equals(Buffer.from(flat.table.buffer))).toBe(true);
    expect([sub.rows, sub.promoted, sub.polygons, sub.tableTexels, sub.warnings]).toEqual([flat.rows, flat.promoted, flat.polygons, flat.tableTexels, flat.warnings]);
    expect(sub.fidx.length).toBe(points(sub).length);
    // each vertex's row is its feature's: the second feature lies past x = 3050
    points(sub).forEach((p, i) => expect(sub.fidx[i]).toBe(p[0]! > 3050 && p[1]! > 3050 ? 1 : 0));
  });
});

/** Golden hashes of the fixture meshes as built at 5d1f4001, before subdivision existed. */
const GOLDEN: Record<string, string> = {
  "6158 park": "97996ca2f5e39dd0 e26df1cfcbf473a8",
  "6158 landcover": "6e2a17728fe179fa b9ca761bf816456b",
  "6158 water": "40d20e2fdf983e91 d4d831b4d5fa8695",
  "6158 landuse": "d708d4120ccb356b 0435e467c187d9cd",
  "6159 park": "5538a67b38d658cd eee28808412b5db6",
  "6159 landcover": "d355ead1e2bc9ffe 3011dec2bbf4d54c",
  "6159 water": "f7ebf7dccd7e4efa 6b4be28d3a9cdeff",
  "6159 landuse": "11daf841cddd1975 a235a9337259077f",
  "6160 park": "null null",
  "6160 landcover": "7d2b08ce4d2e7296 6da247f2bae29b9e",
  "6160 water": "8e1796fc4af8a571 8f76e8e664976379",
  "6160 landuse": "626f488073995dd9 0f285cc54c2ad474",
  "6161 park": "ffc8e0c5462a2ed7 574a99ba81f1413e",
  "6161 landcover": "cb9d0ce3572a4b3c 41a8988b6a5272f4",
  "6161 water": "f36720349beb09de 8a372b12dd0172d7",
  "6161 landuse": "40144efc7ffb3429 914c4eb4814e4174",
};

describe("Mercator meshes are unchanged (golden buffer hashes)", () => {
  const hash = (m: FillMeshData | null) => {
    if (!m) return "null";
    const h = createHash("sha256");
    for (const a of [m.vertices, m.indices, m.fidx, m.table]) h.update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
    return h.digest("hex").slice(0, 16);
  };
  for (const [name, want] of Object.entries(GOLDEN)) {
    it(`omt/14/4823/${name}: without a granularity, and with 0, the mesh is the one built before subdivision`, () => {
      const [y, layer] = name.split(" ");
      const raw = new Uint8Array(readFileSync(join(HERE, `../../../examples/verification/data/omt/14/4823/${y}.pbf`)));
      const input = { kind: "fill" as const, raw, sourceLayer: layer!, z: 14, x: 4823, y: Number(y), zoom: 14 };
      const table = { table: true, attributes: { h: { type: "float", default: 0 } } as never, bindings: { h: ["get", "render_height"] } };
      for (const extra of [{}, { granularity: 0 }]) {
        expect(`${hash(buildFillMesh({ ...input, ...extra }))} ${hash(buildFillMesh({ ...input, ...table, ...extra }))}`).toBe(want);
      }
    });
  }

  it("the same fixtures subdivided keep their area and feature table", () => {
    const raw = new Uint8Array(readFileSync(join(HERE, "../../../examples/verification/data/omt/14/4823/6161.pbf")));
    const input = { kind: "fill" as const, raw, sourceLayer: "landcover", z: 14, x: 4823, y: 6161, zoom: 14, table: true };
    const flat = buildFillMesh(input)!;
    const sub = buildFillMesh({ ...input, granularity: 2 })!;
    expect(meshArea(sub) / meshArea(flat)).toBeCloseTo(1, 3);
    expect(Buffer.from(sub.table.buffer).equals(Buffer.from(flat.table.buffer))).toBe(true);
  });
});
