/**
 * Extrusion meshes on the globe (ml-chh.20 U5, KTD4; backends/extrusions/mesh-build.ts):
 *
 * - without a granularity (0 or absent: every Mercator mesh) an extrusion
 *   mesh is byte-identical to the one built before subdivision existed
 *   (golden hashes of the OpenMapTiles building fixtures, recorded at
 *   6090f9a4): vertices, indices, cut-wall records and feature table;
 * - with one, every roof triangle and wall quad lies inside one grid cell,
 *   the roof keeps its area, and the walls are cut where the roof's edge is
 *   (no T-junction between a roof and its walls);
 * - the Mercator mesh's vertices stay first and unchanged, so the cut-wall
 *   records (each `vi` included) and the feature table are the Mercator
 *   mesh's; `splits` names each cut of a reported wall with where it lies
 *   along it;
 * - heights past the format's 4096 m are stored ÷ `zs` on a subdivided mesh.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildTileMesh, readCuts, type MeshData } from "../src/backends/extrusions/mesh-build";
import { readVertex, VERTEX_BYTES } from "../src/backends/extrusions/vertex-format";
import { makeTile } from "./helpers";

const HERE = dirname(fileURLToPath(import.meta.url));

type V = ReturnType<typeof readVertex>;
const verts = (m: MeshData): V[] => {
  const out: V[] = [];
  for (let i = 0; i < m.vertices.length / VERTEX_BYTES; i++) out.push(readVertex(m.vertices, i, m.posScale));
  return out;
};
const tris = (m: MeshData) => {
  const v = verts(m);
  const out: Array<[V, V, V]> = [];
  for (let i = 0; i < m.indices.length; i += 3) out.push([v[m.indices[i]!]!, v[m.indices[i + 1]!]!, v[m.indices[i + 2]!]!]);
  return out;
};
const area2 = ([a, b, c]: [V, V, V]) => (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);

describe("buildTileMesh with a granularity (U5)", () => {
  // an L-shaped building across the tile, a hole in it, and a block leaving the square (cut walls)
  const raw = makeTile("b", [
    { properties: { h: 30 }, rings: [[[200, 300], [3800, 300], [3800, 1400], [1500, 1400], [1500, 3700], [200, 3700]], [[500, 600], [900, 600], [900, 900], [500, 900]]] },
    { properties: { h: 12, base: 2 }, rings: [[[3000, 2000], [4400, 2000], [4400, 3000], [3000, 3000]]] },
  ]);
  const base = { raw, sourceLayer: "b", z: 4, x: 8, y: 5, zoom: 4, height: ["get", "h"], base: ["coalesce", ["get", "base"], 0] };
  const flat = buildTileMesh(base)!;
  const g = 16;
  const sub = buildTileMesh({ ...base, granularity: g })!;
  const cell = 4096 / g;

  it("cuts every roof triangle and wall quad into pieces inside one grid cell", () => {
    expect(sub.indices.length).toBeGreaterThan(flat.indices.length * 4);
    for (const t of tris(sub)) {
      for (const axis of ["x", "y"] as const) {
        const lo = Math.min(...t.map((p) => p[axis])), hi = Math.max(...t.map((p) => p[axis]));
        expect(Math.floor(lo / cell + 1e-3), `${axis} ${lo} … ${hi}`).toBeGreaterThanOrEqual(Math.ceil(hi / cell - 1e-3) - 1);
      }
    }
  });

  it("keeps the roof's area and the walls' length", () => {
    const roofArea = (m: MeshData) => tris(m).filter((t) => t[0].isRoof).reduce((s, t) => s + Math.abs(area2(t)), 0);
    expect(roofArea(sub) / roofArea(flat)).toBeCloseTo(1, 4);
    // walls: the bottom edge of each quad's first triangle, summed
    const wallLength = (m: MeshData) =>
      tris(m)
        .filter((t, i) => !t[0].isRoof && i % 2 === 0)
        .reduce((s, [a, b]) => s + Math.hypot(b.x - a.x, b.y - a.y), 0);
    expect(wallLength(sub) / wallLength(flat)).toBeCloseTo(1, 3);
  });

  it("cuts the walls where the roof's edge is cut: every wall vertex is a roof vertex (no T-junction)", () => {
    const key = (p: V) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`;
    const roof = new Set(tris(sub).flat().filter((p) => p.isRoof).map(key));
    const walls = tris(sub).flat().filter((p) => !p.isRoof);
    expect(walls.length).toBeGreaterThan(0);
    // walls on the tile square are dropped, and a wall leaving it is clipped where the roof is
    for (const p of walls) expect(roof.has(key(p)), key(p)).toBe(true);
  });

  it("keeps the Mercator mesh first: the same vertices, cut-wall records and feature table; the cuts follow", () => {
    expect(Buffer.from(sub.vertices.subarray(0, flat.vertices.length)).equals(Buffer.from(flat.vertices))).toBe(true);
    expect(Array.from(sub.cuts)).toEqual(Array.from(flat.cuts));
    expect(readCuts(sub.cuts).length).toBeGreaterThan(0);
    expect(Buffer.from(sub.table.buffer).equals(Buffer.from(flat.table.buffer))).toBe(true);
    expect([sub.rows, sub.promoted, sub.features, sub.droppedBoundaryWalls]).toEqual([flat.rows, flat.promoted, flat.features, flat.droppedBoundaryWalls]);
    expect(flat.splits).toBeUndefined();
    expect(flat.zs).toBeUndefined();
    expect(sub.zs).toBe(1);
  });

  it("names each cut of a reported wall: after the Mercator vertices, its top next, at its share of the wall", () => {
    const n = flat.vertices.length / VERTEX_BYTES;
    const v = verts(sub);
    const reported = new Set(readCuts(sub.cuts).map((c) => c.vi));
    const s = sub.splits!;
    expect(s.length).toBeGreaterThan(0);
    for (let i = 0; i < s.length; i += 3) {
      const [vi, k, at] = [s[i]!, s[i + 1]!, s[i + 2]!];
      expect(reported.has(vi), `wall ${vi} is a reported cut wall`).toBe(true);
      expect(k).toBeGreaterThanOrEqual(n);
      const [A, B, bottom, top] = [v[vi]!, v[vi + 1]!, v[k]!, v[k + 1]!];
      expect(at).toBeGreaterThan(0);
      expect(at).toBeLessThan(1);
      expect(bottom.x).toBeCloseTo(A.x + (B.x - A.x) * at, 2);
      expect(bottom.y).toBeCloseTo(A.y + (B.y - A.y) * at, 2);
      expect([top.x, top.y]).toEqual([bottom.x, bottom.y]);
      expect([bottom.v, top.v]).toEqual([0, 1]);
      expect(bottom.u).toBeCloseTo(A.u + (B.u - A.u) * at, 4);
      expect(bottom.facew).toBe(A.facew);
    }
  });

  it("stores heights past 4096 m ÷ zs, so a block seen from space keeps its height", () => {
    const tall = makeTile("b", [{ properties: { h: 300000 }, rings: [[[1000, 1000], [3000, 1000], [3000, 3000], [1000, 3000]]] }]);
    const input = { raw: tall, sourceLayer: "b", z: 4, x: 8, y: 5, zoom: 4, height: ["get", "h"] };
    const m = buildTileMesh({ ...input, granularity: 8 })!;
    expect(m.zs).toBeCloseTo((300000 * 16) / 65535, 6);
    const top = Math.max(...verts(m).map((p) => p.z0));
    expect(top * m.zs!).toBeCloseTo(300000, -1);
    // the Mercator mesh keeps its format: heights clamp at 4096 m, as before
    expect(Math.max(...verts(buildTileMesh(input)!).map((p) => p.z0))).toBeCloseTo(65535 / 16, 3);
  });
});

/** Golden hashes of the building fixtures' meshes as built at 6090f9a4, before extrusion subdivision existed: without a table, with one. */
const GOLDEN: Record<string, string> = {
  "6158": "aab2b92d941f0fa4 74ef583d03caeb53",
  "6159": "790961acc5570f4a bcc3a579c442e8b6",
  "6160": "fcc83566818a705e 0d677c6e4d429832",
  "6161": "e6701562e83f3dd2 c0b34c97acaf2e90",
};

describe("Mercator extrusion meshes are unchanged (golden buffer hashes)", () => {
  const hash = (m: MeshData | null) => {
    if (!m) return "null";
    const h = createHash("sha256");
    for (const a of [m.vertices, m.indices, m.cuts, m.table]) h.update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
    return h.digest("hex").slice(0, 16);
  };
  const fixture = (y: string) => new Uint8Array(readFileSync(join(HERE, `../../../examples/verification/data/omt/14/4823/${y}.pbf`)));
  const input = (y: string) => ({ raw: fixture(y), sourceLayer: "building", z: 14, x: 4823, y: Number(y), zoom: 14, height: ["get", "render_height"], base: ["get", "render_min_height"] });
  const table = { attributes: { h: { type: "float", default: 0 } } as never, bindings: { h: ["get", "render_height"] } };
  for (const [y, want] of Object.entries(GOLDEN)) {
    it(`omt/14/4823/${y} building: without a granularity, and with 0, the mesh is the one built before subdivision`, () => {
      for (const extra of [{}, { granularity: 0 }]) {
        const m = buildTileMesh({ ...input(y), table: false, ...extra });
        expect(`${hash(m)} ${hash(buildTileMesh({ ...input(y), ...table, ...extra }))}`).toBe(want);
        expect(m?.splits).toBeUndefined();
      }
    });
  }

  it("the same fixtures subdivided keep their cut-wall records and feature table, the Mercator vertices first", () => {
    for (const y of Object.keys(GOLDEN)) {
      const flat = buildTileMesh({ ...input(y), ...table })!;
      const sub = buildTileMesh({ ...input(y), ...table, granularity: 2 })!;
      expect(Array.from(sub.cuts), y).toEqual(Array.from(flat.cuts));
      expect(Buffer.from(sub.table.buffer).equals(Buffer.from(flat.table.buffer)), y).toBe(true);
      expect(Buffer.from(sub.vertices.subarray(0, flat.vertices.length)).equals(Buffer.from(flat.vertices)), y).toBe(true);
    }
  });
});
