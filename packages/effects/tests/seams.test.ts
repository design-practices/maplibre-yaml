/**
 * The tile-seam fix (regression for ml-rzm's "REGRESSION (not fixed)"): a
 * long wall crossing a tile edge must keep one stroke scale — its texture
 * coordinate comes from the unclipped wall, identically in both tiles.
 */
import { describe, it, expect } from "vitest";
import { buildTileMesh, readCuts } from "../src/backends/extrusions/mesh-build";
import { readVertex, VERTEX_BYTES } from "../src/backends/extrusions/vertex-format";
import { SeamRegistry } from "../src/backends/extrusions/seams";
import { makeTile } from "./helpers";

const E = 4096;
const B = 64; // the generator's buffer
// One building, 2596 tile units long, from x=3000 in tile A to x=1500 in
// tile B; each tile holds it clipped at its own buffer, as a tile generator
// writes it.
const tileA = makeTile("b", [
  { id: 42, properties: { h: 30 }, rings: [[[3000, 1000], [E + B, 1000], [E + B, 1200], [3000, 1200]]] },
]);
const tileB = makeTile("b", [
  { id: 42, properties: { h: 30 }, rings: [[[-B, 1000], [1500, 1000], [1500, 1200], [-B, 1200]]] },
]);

function build(raw: Uint8Array, x: number) {
  return buildTileMesh({ raw, sourceLayer: "b", z: 14, x, y: 6000, zoom: 14, height: ["get", "h"] })!;
}

/** u at the bottom vertices of the wall along y = 1000. */
function wallU(mesh: { vertices: Uint8Array; posScale: number }): number[] {
  const us: number[] = [];
  for (let i = 0; i < mesh.vertices.length / VERTEX_BYTES; i++) {
    const v = readVertex(mesh.vertices, i, mesh.posScale);
    if (!v.isRoof && v.y === 1000 && v.v === 0) us.push(v.u);
  }
  return us.sort((a, b) => a - b);
}

describe("SeamRegistry", () => {
  it("documents the bug: each tile parametrises its own buffer-cut edge", () => {
    const a = build(tileA, 100), b = build(tileB, 101);
    const [, aSeam] = wallU(a); // tile A's u where the wall leaves it
    const [bSeam] = wallU(b); // tile B's u where it enters
    expect(Math.abs(aSeam! - bSeam!)).toBeGreaterThan(0.5); // 0.945 vs 0.041
  });

  it("stitches the cut wall: both tiles agree at the seam and on the wall length", () => {
    const a = build(tileA, 100), b = build(tileB, 101);
    const cutsA = readCuts(a.cuts), cutsB = readCuts(b.cuts);
    // the two long walls (y=1000 and y=1200) are generator-cut in each tile
    expect(cutsA).toHaveLength(2);
    expect(cutsB).toHaveLength(2);

    const patched = new Map<string, Uint8Array>(); // `${mesh}:${vi}` → 4 packed vertices
    const seams = new SeamRegistry((mesh, vi, verts) => patched.set(`${mesh}:${vi}`, verts.slice()));
    seams.add("A", { z: 14, x: 100, y: 6000 }, E, cutsA, a.vertices);
    expect(seams.resolvedGroups).toBe(0); // one tile alone never knows the true wall
    seams.add("B", { z: 14, x: 101, y: 6000 }, E, cutsB, b.vertices);
    expect(seams.resolvedGroups).toBe(2);
    expect(seams.patchedWalls).toBe(4);

    const bottom = (mesh: string) => {
      const wall = (mesh === "A" ? cutsA : cutsB).find((w) => w.ay === 1000 && w.by === 1000)!;
      const v = patched.get(`${mesh}:${wall.vi}`)!;
      // vertex order: A bottom, B bottom, B top, A top
      const v0 = readVertex(v, 0, 16), v1 = readVertex(v, 1, 16);
      return { u0: v0.u, u1: v1.u, metres: v0.facew };
    };
    const A = bottom("A"), Bw = bottom("B");
    const total = 2596; // the true wall, in tile units
    expect(A.u0).toBeCloseTo(0, 4);
    expect(A.u1).toBeCloseTo((E - 3000) / total, 4); // where it crosses the seam…
    expect(Bw.u0).toBeCloseTo((E - 3000) / total, 4); // …is where B picks it up
    expect(Bw.u1).toBeCloseTo(1, 4);
    // one wall, one length: the stroke scale is the same on both sides
    expect(A.metres).toBe(Bw.metres);
    expect(A.metres).toBeGreaterThan(0);
  });

  it("removing a tile forgets its walls; re-adding resolves again", () => {
    const a = build(tileA, 100), b = build(tileB, 101);
    const seams = new SeamRegistry(() => {});
    seams.add("A", { z: 14, x: 100, y: 6000 }, E, readCuts(a.cuts), a.vertices);
    seams.add("B", { z: 14, x: 101, y: 6000 }, E, readCuts(b.cuts), b.vertices);
    seams.remove("B");
    seams.remove("A");
    expect(seams.resolvedGroups).toBe(0);
    seams.add("B", { z: 14, x: 101, y: 6000 }, E, readCuts(b.cuts), b.vertices);
    seams.add("A", { z: 14, x: 100, y: 6000 }, E, readCuts(a.cuts), a.vertices);
    expect(seams.resolvedGroups).toBe(2);
  });

  it("matches by geometry, not feature id (tilesets don't keep ids stable across tiles)", () => {
    const renumbered = makeTile("b", [
      { id: 7, properties: { h: 30 }, rings: [[[-B, 1000], [1500, 1000], [1500, 1200], [-B, 1200]]] },
    ]);
    const a = build(tileA, 100), b = build(renumbered, 101);
    const seams = new SeamRegistry(() => {});
    seams.add("A", { z: 14, x: 100, y: 6000 }, E, readCuts(a.cuts), a.vertices);
    seams.add("B", { z: 14, x: 101, y: 6000 }, E, readCuts(b.cuts), b.vertices);
    expect(seams.resolvedGroups).toBe(2);
  });

  it("keeps colinear row houses apart: walls that only touch end to end are different walls", () => {
    // tile B holds a second building on the same facade line, starting
    // where nothing of tile A's wall reaches
    const rowHouse = makeTile("b", [
      { id: 8, properties: { h: 30 }, rings: [[[500, 1000], [1500, 1000], [1500, 1200], [500, 1200]]] },
    ]);
    const a = build(tileA, 100), b = build(rowHouse, 101);
    const seams = new SeamRegistry(() => {});
    seams.add("A", { z: 14, x: 100, y: 6000 }, E, readCuts(a.cuts), a.vertices);
    seams.add("B", { z: 14, x: 101, y: 6000 }, E, readCuts(b.cuts), b.vertices);
    expect(seams.resolvedGroups).toBe(0);
    expect(seams.patchedWalls).toBe(0);
  });

  it("maplibre-gl 6 slices: tiles whose copies of a wall drift still stitch, exactly at the seam", () => {
    // Captured from maplibre-gl 6.12 at z17 over a z14 source (U19): the same
    // 9.5 m wall, wholly inside both tiles' buffers, decoded from each tile's
    // re-encoded slice. The upper tile's copy sits 4 units off (MapLibre's
    // encoder truncates fractional deltas after a clip point).
    const below = makeTile("b", [
      { id: 1, properties: { h: 30 }, rings: [[[3776, -112], [3688, 32], [3600, -20], [3688, -164], [3776, -112]]] },
    ]);
    const above = makeTile("b", [
      { id: 1, properties: { h: 30 }, rings: [[[3776, 3980], [3688, 4124], [3600, 4072], [3688, 3928], [3776, 3980]]] },
    ]);
    const b17 = (raw: Uint8Array, y: number) =>
      buildTileMesh({ raw, sourceLayer: "b", z: 17, x: 38592, y, zoom: 17, height: ["get", "h"] })!;
    const lo = b17(below, 49281), hi = b17(above, 49280);
    const run = (drift: number) => {
      const patched = new Map<string, Uint8Array>();
      const seams = new SeamRegistry((mesh, vi, verts) => patched.set(`${mesh}:${vi}`, verts.slice()));
      seams.add("lo", { z: 17, x: 38592, y: 49281 }, E, readCuts(lo.cuts), lo.vertices, drift);
      seams.add("hi", { z: 17, x: 38592, y: 49280 }, E, readCuts(hi.cuts), hi.vertices, drift);
      const wall = (mesh: "lo" | "hi") => {
        const w = readCuts(mesh === "lo" ? lo.cuts : hi.cuts).find((c) => c.oax === 3776 && c.obx === 3688)!;
        const v = patched.get(`${mesh}:${w.vi}`);
        return v && { u0: readVertex(v, 0, 16).u, u1: readVertex(v, 1, 16).u };
      };
      return { lo: wall("lo"), hi: wall("hi") };
    };
    const { lo: l, hi: h } = run(8);
    expect(h && l).toBeTruthy();
    // the upper tile holds the wall's start, the lower its end; they meet
    // at the shared edge at the same u
    expect(h!.u0).toBeCloseTo(0, 1);
    expect(l!.u1).toBeCloseTo(1, 1);
    expect(Math.abs(h!.u1 - l!.u0)).toBeLessThan(1e-3);
  });

  it("stitches the same wall whatever order the tiles arrive in (ml-x2si)", () => {
    // The drifting slices above: both tiles see both true ends of the wall,
    // 4 units apart. Which tile's ends the stitched wall used depended on
    // which mesh registered first — the worker that finished first — so two
    // loads of one map drew the wall's ink and windows a pixel apart.
    const below = makeTile("b", [
      { id: 1, properties: { h: 30 }, rings: [[[3776, -112], [3688, 32], [3600, -20], [3688, -164], [3776, -112]]] },
    ]);
    const above = makeTile("b", [
      { id: 1, properties: { h: 30 }, rings: [[[3776, 3980], [3688, 4124], [3600, 4072], [3688, 3928], [3776, 3980]]] },
    ]);
    const b17 = (raw: Uint8Array, y: number) =>
      buildTileMesh({ raw, sourceLayer: "b", z: 17, x: 38592, y, zoom: 17, height: ["get", "h"] })!;
    const tiles = {
      lo: { mesh: b17(below, 49281), tile: { z: 17, x: 38592, y: 49281 } },
      hi: { mesh: b17(above, 49280), tile: { z: 17, x: 38592, y: 49280 } },
    };
    const run = (order: Array<keyof typeof tiles>, evictAndReload = false) => {
      const patched = new Map<string, string>();
      const seams = new SeamRegistry((mesh, vi, verts) => patched.set(`${mesh}:${vi}`, Buffer.from(verts).toString("hex")));
      const add = (k: keyof typeof tiles) =>
        seams.add(k, tiles[k].tile, E, readCuts(tiles[k].mesh.cuts), tiles[k].mesh.vertices, 8);
      for (const k of order) add(k);
      if (evictAndReload) {
        // the first tile leaves and comes back: the result is the tiles held, not the history
        seams.remove(order[0]!);
        add(order[0]!);
      }
      expect(seams.resolvedGroups).toBeGreaterThan(0);
      return [...patched].sort();
    };
    const loHi = run(["lo", "hi"]);
    expect(run(["hi", "lo"])).toEqual(loHi);
    expect(run(["lo", "hi"], true)).toEqual(loHi);
    expect(run(["hi", "lo"], true)).toEqual(loHi);
  });

  it("the neighbour holding the whole wall in its buffer supplies the far end", () => {
    // 256 units long, crossing the seam: tile A sees it end in its buffer;
    // tile B gets it generator-cut at its own buffer
    const a = build(makeTile("b", [{ id: 1, properties: { h: 30 }, rings: [[[3900, 1000], [4156, 1000], [4156, 1200], [3900, 1200]]] }]), 100);
    const b = build(makeTile("b", [{ id: 2, properties: { h: 30 }, rings: [[[-B, 1000], [60, 1000], [60, 1200], [-B, 1200]]] }]), 101);
    const patched = new Map<string, Uint8Array>();
    const seams = new SeamRegistry((mesh, vi, verts) => patched.set(`${mesh}:${vi}`, verts.slice()));
    seams.add("B", { z: 14, x: 101, y: 6000 }, E, readCuts(b.cuts), b.vertices);
    seams.add("A", { z: 14, x: 100, y: 6000 }, E, readCuts(a.cuts), a.vertices);
    const bWall = readCuts(b.cuts).find((w) => w.ay === 1000)!;
    const v = patched.get(`B:${bWall.vi}`)!;
    expect(readVertex(v, 0, 16).u).toBeCloseTo((E - 3900) / 256, 4); // B starts where A's part ends
    expect(readVertex(v, 1, 16).u).toBeCloseTo(1, 4);
  });
});
