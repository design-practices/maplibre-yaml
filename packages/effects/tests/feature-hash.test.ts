/**
 * `i.feature` (R18, KTD11): FNV-1a over the source's promoteId, else a
 * geometric hash — and, either way, the hash every piece of a building
 * split by a tile seam ends up with.
 */
import { describe, it, expect } from "vitest";
import { fnv1a, toUnit, idHash, geometricHash } from "../src/backends/extrusions/feature-hash";
import { buildTileMesh, readCuts, type MeshData } from "../src/backends/extrusions/mesh-build";
import { SeamRegistry } from "../src/backends/extrusions/seams";
import { makeTile } from "./helpers";

const E = 4096;
const B = 64;
const rowHash = (m: MeshData, fidx: number) => m.table[fidx * m.tableTexels * 4]!;

describe("feature hashes", () => {
  it("FNV-1a matches the reference vectors; 24 bits land in [0, 1) exactly in float32", () => {
    expect(fnv1a("")).toBe(0x811c9dc5);
    expect(fnv1a("a")).toBe(0xe40c292c);
    expect(fnv1a("foobar")).toBe(0xbf9cf968);
    for (const h of [0, 1, 0xffffffff, 0x80000000]) {
      const u = toUnit(h);
      expect(u).toBeGreaterThanOrEqual(0);
      expect(u).toBeLessThan(1);
      expect(Math.fround(u)).toBe(u);
    }
  });

  it("idHash: one value, one hash; no value, no hash", () => {
    expect(idHash("08b2a100d2c8dfff0200a0a5e5a4a3c1")).toBe(idHash("08b2a100d2c8dfff0200a0a5e5a4a3c1"));
    expect(idHash("a")).not.toBe(idHash("b"));
    expect(idHash(123)).toBe(idHash("123"));
    expect(idHash(null)).toBeUndefined();
    expect(idHash(undefined)).toBeUndefined();
    expect(idHash({})).toBeUndefined();
  });

  it("the geometric hash ignores generator cut points, and tells stacked parts apart by height", () => {
    const ring = [{ x: 10, y: 20 }, { x: -B, y: 20 }, { x: -B, y: 90 }, { x: 10, y: 90 }];
    const isCut = (p: { x: number }) => p.x === -B;
    const tile = { z: 14, x: 100, y: 6000 };
    const h = geometricHash([ring], tile, E, isCut, 30, 0);
    // the same building seen from the left neighbour: the vertex (10, 20) is
    // (4106, 20) there, and its cut points lie elsewhere
    const left = [{ x: E + 10, y: 20 }, { x: E + B, y: 20 }, { x: E + B, y: 90 }, { x: E + 10, y: 90 }];
    expect(geometricHash([left], { z: 14, x: 99, y: 6000 }, E, (p) => p.x === E + B, 30, 0)).toBe(h);
    expect(geometricHash([ring], tile, E, isCut, 60, 0)).not.toBe(h);
    expect(geometricHash([ring], tile, E, isCut, 30, 3)).not.toBe(h);
  });
});

describe("buildTileMesh — the feature table's hash", () => {
  const build = (raw: Uint8Array, x: number, over: Record<string, unknown> = {}) =>
    buildTileMesh({ raw, sourceLayer: "b", z: 14, x, y: 6000, zoom: 14, height: ["get", "h"], ...over })!;

  it("with promoteId: the property's hash, identical at z13 and z14 even where generalisation moved the vertices", () => {
    const id = "08b2a100d2c8dfff0200a0a5e5a4a3c1";
    // the same building at z14 and z13 (its z13 copy simplified and on the coarser grid)
    const z14 = makeTile("b", [{ properties: { id, h: 30 }, rings: [[[1000, 1000], [1400, 1000], [1400, 1300], [1000, 1300]]] }]);
    const z13 = makeTile("b", [{ properties: { id, h: 30 }, rings: [[[2549, 2549], [2751, 2549], [2751, 2699], [2549, 2699]]] }]);
    const a = buildTileMesh({ raw: z14, sourceLayer: "b", z: 14, x: 4822, y: 6160, zoom: 14, height: ["get", "h"], promoteId: "id" })!;
    const b = buildTileMesh({ raw: z13, sourceLayer: "b", z: 13, x: 2411, y: 3080, zoom: 13, height: ["get", "h"], promoteId: "id" })!;
    expect(rowHash(a, 0)).toBe(idHash(id));
    expect(rowHash(b, 0)).toBe(rowHash(a, 0));
    expect(a.promoted).toBe(1);
    // without promoteId the two levels hash their own vertices: not zoom-stable
    const ga = buildTileMesh({ raw: z14, sourceLayer: "b", z: 14, x: 4822, y: 6160, zoom: 14, height: ["get", "h"] })!;
    const gb = buildTileMesh({ raw: z13, sourceLayer: "b", z: 13, x: 2411, y: 3080, zoom: 13, height: ["get", "h"] })!;
    expect(rowHash(ga, 0)).not.toBe(rowHash(gb, 0));
  });

  it("a feature without the promoteId property falls back to its geometry", () => {
    const raw = makeTile("b", [{ properties: { h: 30 }, rings: [[[100, 100], [300, 100], [300, 300], [100, 300]]] }]);
    const m = build(raw, 100, { promoteId: "id" });
    expect(m.promoted).toBe(0);
    expect(rowHash(m, 0)).toBe(rowHash(build(raw, 100), 0));
  });

  it("is deterministic across rebuilds (reloads)", () => {
    const raw = makeTile("b", [
      { properties: { h: 30 }, rings: [[[100, 100], [300, 100], [300, 300], [100, 300]]] },
      { properties: { h: 40 }, rings: [[[500, 100], [700, 100], [700, 300], [500, 300]]] },
    ]);
    const a = build(raw, 100), b = build(raw, 100);
    expect([rowHash(a, 0), rowHash(a, 1)]).toEqual([rowHash(b, 0), rowHash(b, 1)]);
    expect(rowHash(a, 0)).not.toBe(rowHash(a, 1));
  });
});

describe("SeamRegistry — one i.feature for a building split across tiles (AE5's unit half)", () => {
  // a long building with NO feature id (the case mesh-build used to drop):
  // each tile holds it clipped at its own buffer, so their smallest uncut
  // vertices differ and so do their local hashes
  const tileA = makeTile("b", [{ properties: { h: 30 }, rings: [[[3000, 1000], [E + B, 1000], [E + B, 1200], [3000, 1200]]] }]);
  const tileB = makeTile("b", [{ properties: { h: 30 }, rings: [[[-B, 1000], [1500, 1000], [1500, 1200], [-B, 1200]]] }]);
  const build = (raw: Uint8Array, x: number) =>
    buildTileMesh({ raw, sourceLayer: "b", z: 14, x, y: 6000, zoom: 14, height: ["get", "h"] })!;

  function registry() {
    const hashes = new Map<string, number>();
    const seams = new SeamRegistry(
      () => {},
      (mesh, fidx, hash) => hashes.set(`${mesh}:${fidx}`, hash)
    );
    const add = (key: string, m: MeshData, x: number) =>
      seams.add(key, { z: 14, x, y: 6000 }, E, readCuts(m.cuts), m.vertices, 0, (f) => rowHash(m, f));
    return { seams, hashes, add };
  }

  it("reports the cut walls of a feature that has no id", () => {
    const a = build(tileA, 100);
    expect(readCuts(a.cuts).length).toBe(2);
    expect(readCuts(a.cuts).every((c) => c.fidx === 0)).toBe(true);
  });

  it("both pieces take the minimum of their local hashes, in either load order", () => {
    const a = build(tileA, 100), b = build(tileB, 101);
    const la = rowHash(a, 0), lb = rowHash(b, 0);
    expect(la).not.toBe(lb); // different pieces, different local hashes
    const min = Math.min(la, lb);
    for (const order of [["A", "B"], ["B", "A"]]) {
      const { seams, add } = registry();
      for (const k of order) (k === "A" ? add("A", a, 100) : add("B", b, 101));
      expect(seams.featureHash("A", 0)).toBe(min);
      expect(seams.featureHash("B", 0)).toBe(min);
    }
  });

  it("a building split across three tiles unifies", () => {
    // 3 tiles wide: A (x=100) holds its west end, M (101) the middle, C (102) the east end
    const A = makeTile("b", [{ properties: { h: 30 }, rings: [[[3000, 1000], [E + B, 1000], [E + B, 1200], [3000, 1200]]] }]);
    const M = makeTile("b", [{ properties: { h: 30 }, rings: [[[-B, 1000], [E + B, 1000], [E + B, 1200], [-B, 1200]]] }]);
    const C = makeTile("b", [{ properties: { h: 30 }, rings: [[[-B, 1000], [800, 1000], [800, 1200], [-B, 1200]]] }]);
    const a = build(A, 100), m = build(M, 101), c = build(C, 102);
    const { seams, add } = registry();
    add("A", a, 100);
    add("C", c, 102);
    // A and C share no wall yet: still apart
    expect(seams.featureHash("A", 0)).not.toBe(seams.featureHash("C", 0));
    add("M", m, 101);
    const h = Math.min(rowHash(a, 0), rowHash(m, 0), rowHash(c, 0));
    expect([seams.featureHash("A", 0), seams.featureHash("M", 0), seams.featureHash("C", 0)]).toEqual([h, h, h]);
  });

  it("a row house that only touches the split building end to end keeps its own hash", () => {
    const a = build(tileA, 100);
    // tile B: the split building's east piece AND a row house on the same
    // facade line, starting where the split building ends
    const b = build(
      makeTile("b", [
        { properties: { h: 30 }, rings: [[[-B, 1000], [1500, 1000], [1500, 1200], [-B, 1200]]] },
        { properties: { h: 30 }, rings: [[[1500, 1000], [2500, 1000], [2500, 1200], [1500, 1200]]] },
      ]),
      101
    );
    const { seams, add } = registry();
    add("A", a, 100);
    add("B", b, 101);
    expect(seams.featureHash("A", 0)).toBe(seams.featureHash("B", 0));
    // the row house never left its tile: it is not on a seam at all
    expect(seams.featureHash("B", 1)).toBeUndefined();
    expect(rowHash(b, 1)).not.toBe(seams.featureHash("B", 0));
  });

  it("evicting a tile reverts its neighbour's piece to the local hash", () => {
    const a = build(tileA, 100), b = build(tileB, 101);
    const { seams, hashes, add } = registry();
    add("A", a, 100);
    add("B", b, 101);
    const loser = rowHash(a, 0) < rowHash(b, 0) ? "B" : "A";
    const lost = loser === "A" ? a : b;
    expect(seams.featureHash(loser, 0)).not.toBe(rowHash(lost, 0));
    seams.remove(loser === "A" ? "B" : "A");
    expect(seams.featureHash(loser, 0)).toBe(rowHash(lost, 0));
    expect(hashes.get(`${loser}:0`)).toBe(rowHash(lost, 0));
  });
});
