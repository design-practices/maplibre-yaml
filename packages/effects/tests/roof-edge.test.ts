/**
 * `i.edge` (R8, KTD12): roof vertices carry their distances to the lines of
 * their triangle's edges; true roof edges only — never the tile square the
 * roof was clipped to, never an interior diagonal.
 *
 * Also spike S4's two mesh numbers, on the lower-Manhattan fixture
 * (OpenMapTiles, z14): roof vertex growth from un-indexing (go ≤ 2.2×) and
 * the `i.edge` error on outline pixels (go: ≤ 0.5 m on 95%). The default
 * suite measures one representative tile (the seam tile, z14/4823/6159);
 * `EFFECTS_S4=1` measures all twelve (≈ 30 s), as the spike did.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { VectorTile, classifyRings } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { buildTileMesh, clipRing, metresPerTileUnit, type MeshData } from "../src/backends/extrusions/mesh-build";
import { readVertex, VERTEX_BYTES, EDGE_RANGE, type Vertex } from "../src/backends/extrusions/vertex-format";
import { makeTile } from "./helpers";

const HERE = dirname(fileURLToPath(import.meta.url));
const OMT = join(HERE, "../../../examples/verification/data/omt/14");
const E = 4096;
/** Every fixture tile, or (default) the seam tile alone. */
const S4_ALL = process.env.EFFECTS_S4 === "1";
const S4_TILES: Array<[string, string]> = S4_ALL
  ? readdirSync(OMT).flatMap((x) => readdirSync(join(OMT, x)).map((f): [string, string] => [x, f]))
  : [["4823", "6159.pbf"]];

const vertices = (m: MeshData): Vertex[] =>
  Array.from({ length: m.vertices.length / VERTEX_BYTES }, (_, i) => readVertex(m.vertices, i, m.posScale));

/** The roof triangles of a mesh: three vertices each (roofs are un-indexed). */
function roofTriangles(m: MeshData): Vertex[][] {
  const vs = vertices(m);
  const out: Vertex[][] = [];
  for (let i = 0; i < m.indices.length; i += 3) {
    const t = [vs[m.indices[i]!]!, vs[m.indices[i + 1]!]!, vs[m.indices[i + 2]!]!];
    if (t.every((v) => v.isRoof)) out.push(t);
  }
  return out;
}

/** i.edge at barycentric (l0, l1, l2): the min of the interpolated distances. */
const edgeAt = (t: Vertex[], l: [number, number, number]) =>
  Math.min(...[0, 1, 2].map((j) => l[0] * t[0]!.edge[j]! + l[1] * t[1]!.edge[j]! + l[2] * t[2]!.edge[j]!));

describe("roof edge distances", () => {
  it("a roof cut by the tile square: no edge along the cut, exact distances to the true edges", () => {
    // 200 × 200 units, its east half beyond the tile (the generator's buffer)
    const raw = makeTile("b", [{ properties: { h: 30 }, rings: [[[3996, 1000], [4196, 1000], [4196, 1200], [3996, 1200]]] }]);
    const m = buildTileMesh({ raw, sourceLayer: "b", z: 14, x: 4823, y: 6159, zoom: 14, height: ["get", "h"] })!;
    const mpu = metresPerTileUnit(14, 6159, E);
    const tris = roofTriangles(m);
    expect(tris.length).toBe(2); // the clipped 100 × 200 rectangle
    // every vertex of a roof triangle is its own (un-indexed)
    const roofIdx = [...m.indices].filter((i) => readVertex(m.vertices, i, m.posScale).isRoof);
    expect(new Set(roofIdx).size).toBe(roofIdx.length);
    for (const t of tris) {
      // at the middle of the cut edge (x = E, y = 1100), only true edges count:
      // 100 units to the north and south edges, the west edge 100 units away
      const p = { x: E - 0.01, y: 1100 };
      const l = barycentric(t, p);
      if (!l) continue;
      expect(edgeAt(t, l)).toBeCloseTo(100 * mpu, 1);
    }
    // next to the true west edge, i.edge goes to 0
    for (const t of tris) {
      const l = barycentric(t, { x: 3996.01, y: 1100 });
      if (l) expect(edgeAt(t, l)).toBeLessThan(0.05);
    }
  });

  it("an interior diagonal is never an edge: a square roof's centre is half its width from an edge", () => {
    const raw = makeTile("b", [{ properties: { h: 30 }, rings: [[[1000, 1000], [1200, 1000], [1200, 1200], [1000, 1200]]] }]);
    const m = buildTileMesh({ raw, sourceLayer: "b", z: 14, x: 4823, y: 6159, zoom: 14, height: ["get", "h"] })!;
    const mpu = metresPerTileUnit(14, 6159, E);
    let seen = 0;
    for (const t of roofTriangles(m)) {
      // just off the diagonal, near the centre
      for (const p of [{ x: 1100.2, y: 1100 }, { x: 1099.8, y: 1100 }]) {
        const l = barycentric(t, p);
        if (!l) continue;
        seen++;
        expect(edgeAt(t, l)).toBeCloseTo(100 * mpu, 0);
      }
    }
    expect(seen).toBeGreaterThan(0);
    // distances are never negative, and never beyond the sentinel
    for (const t of roofTriangles(m)) for (const v of t) for (const d of v.edge) expect(d >= 0 && d <= EDGE_RANGE).toBe(true);
  });

  it(`S4: roof vertex growth and i.edge error on the lower-Manhattan fixture (${S4_ALL ? "all tiles" : "the seam tile; EFFECTS_S4=1 for all"})`, { timeout: 120_000 }, () => {
    let indexedRoof = 0, roofVerts = 0, wallVerts = 0;
    let outline = 0, within = 0, over = 0;
    const errors: number[] = [];
    let seed = 12345;
    const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);
    for (const [x, f] of S4_TILES) {
      {
        const raw = readFileSync(join(OMT, x, f));
        const [tx, ty] = [Number(x), Number(f.replace(".pbf", ""))];
        const m = buildTileMesh({ raw, sourceLayer: "building", z: 14, x: tx, y: ty, zoom: 14, height: ["get", "render_height"] });
        if (!m) continue;
        const mpu = metresPerTileUnit(14, ty, E);
        // What an indexed roof would have had (the clipped rings' vertices),
        // and the TRUE edges of each polygon's roof, from the source polygons:
        // ring edges after clipping, minus those on the tile square. Rows
        // follow the extruded polygons in order (no filter here).
        const layer = new VectorTile(new Pbf(raw)).layers["building"]!;
        const edges = new Map<number, Array<[number, number, number, number]>>();
        let fidx = -1;
        for (let i = 0; i < layer.length; i++) {
          const feat = layer.feature(i);
          if (feat.type !== 3) continue;
          for (const poly of classifyRings(feat.loadGeometry() as never) as unknown as Array<Array<Array<{ x: number; y: number }>>>) {
            // one row per polygon (mesh-build.ts)
            fidx++;
            const list: Array<[number, number, number, number]> = [];
            edges.set(fidx, list);
            const outer = clipRing(poly[0]!, E);
            if (outer.length === 0) continue;
            for (const ring of [outer, ...poly.slice(1).map((h) => clipRing(h, E))]) {
              const n = ring.length / 2;
              indexedRoof += n;
              for (let k = 0; k < n; k++) {
                const ax = ring[k * 2]!, ay = ring[k * 2 + 1]!;
                const bx = ring[((k + 1) % n) * 2]!, by = ring[((k + 1) % n) * 2 + 1]!;
                const onSquare = (u: number, w: number) => Math.abs(u - w) < 1e-6 && (Math.abs(u) < 1e-6 || Math.abs(u - E) < 1e-6);
                if (onSquare(ax, bx) || onSquare(ay, by)) continue;
                list.push([ax, ay, bx, by]);
              }
            }
          }
        }
        const vs = vertices(m);
        for (const v of vs) (v.isRoof ? roofVerts++ : wallVerts++);
        const tris = roofTriangles(m);

        // Sample roofs uniformly (about one point per 100 m²) and compare
        // i.edge with the true distance to the nearest true edge.
        for (const t of tris) {
          const area = Math.abs((t[1]!.x - t[0]!.x) * (t[2]!.y - t[0]!.y) - (t[2]!.x - t[0]!.x) * (t[1]!.y - t[0]!.y)) / 2 * mpu * mpu;
          const n = Math.floor(area / 100 + rnd());
          const own = edges.get(t[0]!.fidx) ?? [];
          for (let k = 0; k < n; k++) {
            let a = rnd(), b = rnd();
            if (a + b > 1) [a, b] = [1 - a, 1 - b];
            const l: [number, number, number] = [1 - a - b, a, b];
            const px = l[0] * t[0]!.x + l[1] * t[1]!.x + l[2] * t[2]!.x;
            const py = l[0] * t[0]!.y + l[1] * t[1]!.y + l[2] * t[2]!.y;
            let truth = Infinity;
            for (const [ax, ay, bx, by] of own) truth = Math.min(truth, segDist(px, py, ax, ay, bx, by) * mpu);
            const got = edgeAt(t, l);
            // an outline pixel: within 1 m of an edge by either measure
            if (Math.min(truth, got) > 1) continue;
            outline++;
            const err = Math.abs(got - truth);
            errors.push(err);
            if (err <= 0.5) within++;
            else if (got > truth) over++;
          }
        }
      }
    }
    errors.sort((p, q) => p - q);
    const growth = roofVerts / indexedRoof;
    const bytesGrowth = ((roofVerts + wallVerts) * 24) / ((indexedRoof + wallVerts) * 20);
    const share = within / outline;
    console.log(
      `[S4] roof vertices ${indexedRoof} indexed -> ${roofVerts} per-triangle (${growth.toFixed(3)}x); ` +
        `vertex bytes ${bytesGrowth.toFixed(3)}x (walls ${wallVerts}); ` +
        `i.edge: ${outline} outline samples, ${(share * 100).toFixed(2)}% within 0.5 m, ` +
        `${over} of the misses overestimate; p95 error ${errors[Math.floor(errors.length * 0.95)]!.toFixed(3)} m, max ${errors[errors.length - 1]!.toFixed(2)} m`
    );
    expect(growth).toBeLessThanOrEqual(2.2);
    expect(outline).toBeGreaterThan(S4_ALL ? 5_000 : 1_000);
    expect(share).toBeGreaterThanOrEqual(0.95);
  });
});

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Barycentric coordinates of p in t, or null when outside. */
function barycentric(t: Vertex[], p: { x: number; y: number }): [number, number, number] | null {
  const [a, b, c] = t as [Vertex, Vertex, Vertex];
  const d = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
  if (d === 0) return null;
  const l0 = ((b.y - c.y) * (p.x - c.x) + (c.x - b.x) * (p.y - c.y)) / d;
  const l1 = ((c.y - a.y) * (p.x - c.x) + (a.x - c.x) * (p.y - c.y)) / d;
  const l2 = 1 - l0 - l1;
  return l0 >= -1e-9 && l1 >= -1e-9 && l2 >= -1e-9 ? [l0, l1, l2] : null;
}
