/**
 * `i.feature` (R18, KTD11): FNV-1a over the source's promoteId, else a
 * geometric hash — and, either way, the hash every piece of a building
 * split by a tile seam ends up with.
 */
import { describe, it, expect } from "vitest";
import { fnv1a, toUnit, idHash, geometricHash, footprintKey, keyHash, CORNER_QUANTUM_M } from "../src/backends/extrusions/feature-hash";
import { buildTileMesh, readCuts, type MeshData } from "../src/backends/extrusions/mesh-build";
import { SeamRegistry } from "../src/backends/extrusions/seams";
import { makeTile } from "./helpers";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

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

  it("the footprint key is the north-west corner of the vertices in the tile's own square, in world metres (ml-3mwb.5)", () => {
    const tile = { z: 14, x: 100, y: 6000 };
    const mpu = 40075016.68557849 / (2 ** 14 * E);
    const q = (units: number) => Math.floor((units * mpu) / CORNER_QUANTUM_M);
    // a piece cut at the buffer on the west: its west corners lie in the
    // buffer, so the corner comes from the vertices inside the square
    const piece = [{ x: -B, y: 20 }, { x: 900, y: 20 }, { x: 900, y: 600 }, { x: 300, y: 700 }, { x: -B, y: 700 }];
    const k = footprintKey([piece], tile, E, (p) => p.x === -B, 30, 0);
    expect(k).toEqual({ x: q(100 * E + 300), y: q(6000 * E + 20), h: 60, b: 0, own: true });
    // one building whole at z14 and one tile level up (z13, half the units): one key
    const z14 = [{ x: 1000, y: 1000 }, { x: 1400, y: 1000 }, { x: 1400, y: 1300 }, { x: 1000, y: 1300 }];
    const z13 = z14.map((p) => ({ x: p.x / 2, y: p.y / 2 }));
    expect(footprintKey([z13], { z: 13, x: 2411, y: 3080 }, E, () => false, 30, 0)).toEqual(
      footprintKey([z14], { z: 14, x: 4822, y: 6160 }, E, () => false, 30, 0)
    );
    // a piece with no vertex in its square (a wall across a tile corner) stands in with its buffer's
    const outside = footprintKey([[{ x: -B, y: -10 }, { x: -20, y: -10 }, { x: -20, y: -B }]], tile, E, (p) => p.x === -B || p.y === -B, 30, 0);
    expect(outside.own).toBe(false);
    expect(outside.x).toBe(q(100 * E - 20));
    expect(keyHash(k)).toBe(geometricHash([piece], tile, E, (p) => p.x === -B, 30, 0));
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

  it("in a re-encoded slice (drift), clip points a few units off the buffer line still count as cut (ml-3mwb.5)", () => {
    // maplibre-gl 6's slices: the clip line is at -128, one clip point drifted to -130
    const raw = makeTile("b", [{ properties: { h: 30 }, rings: [[[-130, 1000], [1500, 1000], [1500, 1200], [-128, 1200]]] }]);
    const north = (m: MeshData) => readCuts(m.cuts).find((c) => c.oay === 1200 && c.oby === 1200)!;
    expect(north(build(raw, 100)).cutB).toBe(false); // exact match on the outermost coordinate only
    expect(north(build(raw, 100, { drift: 8 })).cutB).toBe(true);
  });

  it("a multipolygon's polygons each get a row, whose hash does not depend on the polygons beside it (ml-3mwb.5)", () => {
    // OpenMapTiles merges a tile's buildings of equal attributes into one
    // multipolygon, and maplibre-gl 6's overzoom slices keep only the
    // polygons near their own square: three buildings in one feature, then
    // the same feature without the first
    const P1 = [[100, 100], [300, 100], [300, 300], [100, 300]];
    const P2 = [[500, 100], [700, 100], [700, 300], [500, 300]];
    const P3 = [[900, 100], [1100, 100], [1100, 300], [900, 300]];
    const all = build(makeTile("b", [{ properties: { h: 30 }, rings: [P1, P2, P3] }]), 100);
    const some = build(makeTile("b", [{ properties: { h: 30 }, rings: [P2, P3] }]), 100);
    expect(all.rows).toBe(3);
    expect(new Set([0, 1, 2].map((f) => rowHash(all, f))).size).toBe(3);
    expect([rowHash(some, 0), rowHash(some, 1)]).toEqual([rowHash(all, 1), rowHash(all, 2)]);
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
    // the backend runs the union once per frame, after its uploads
    const add = (key: string, m: MeshData, x: number) => {
      seams.add(key, { z: 14, x, y: 6000 }, E, readCuts(m.cuts), m.vertices, 0, (f) => rowHash(m, f));
      seams.unify();
    };
    return { seams, hashes, add };
  }

  it("reports the cut walls of a feature that has no id", () => {
    const a = build(tileA, 100);
    expect(readCuts(a.cuts).length).toBe(2);
    expect(readCuts(a.cuts).every((c) => c.fidx === 0)).toBe(true);
  });

  // the same building whole, one tile level up: z13 tile (50, 3000) holds z14 tiles 100 and 101
  const whole = keyHash(footprintKey([[{ x: 1500, y: 500 }, { x: 2798, y: 500 }, { x: 2798, y: 600 }, { x: 1500, y: 600 }]], { z: 13, x: 50, y: 3000 }, E, () => false, 30, 0));

  it("both pieces take the hash the building has whole — at another tile level too — in either load order (ml-3mwb.5)", () => {
    const a = build(tileA, 100), b = build(tileB, 101);
    expect(rowHash(a, 0)).not.toBe(rowHash(b, 0)); // different pieces, different local hashes
    for (const order of [["A", "B"], ["B", "A"]]) {
      const { seams, add } = registry();
      for (const k of order) (k === "A" ? add("A", a, 100) : add("B", b, 101));
      expect(seams.featureHash("A", 0)).toBe(whole);
      expect(seams.featureHash("B", 0)).toBe(whole);
    }
  });

  it("a building split across three tiles unifies, to its west end's corner", () => {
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
    // the north-west corner is A's: the whole building's hash
    const h = rowHash(a, 0);
    expect([seams.featureHash("A", 0), seams.featureHash("M", 0), seams.featureHash("C", 0)]).toEqual([h, h, h]);
  });

  it("copies of a slanted wall whose clip points the generator rounded differently still join (ml-3mwb.5)", () => {
    // the wall runs 40 units north over 2,596: each tile rounds its own clip
    // point, so the two copies differ in direction by 0.01° — which used to
    // file them hundreds of buckets apart (the line's offset from the
    // mercator origin), so they never joined
    const sa = makeTile("b", [{ properties: { h: 30 }, rings: [[[3000, 1000], [E + B, 1018], [E + B, 1218], [3000, 1200]]] }]);
    const sb = makeTile("b", [{ properties: { h: 30 }, rings: [[[-B, 1016], [1500, 1040], [1500, 1240], [-B, 1216]]] }]);
    const a = build(sa, 100), b = build(sb, 101);
    const { seams, add } = registry();
    add("A", a, 100);
    add("B", b, 101);
    expect(seams.resolvedGroups).toBe(2);
    expect(seams.featureHash("B", 0)).toBe(seams.featureHash("A", 0));
    expect(seams.featureHash("A", 0)).toBe(rowHash(a, 0));
  });

  it("two parts on one facade line, of different heights, keep their own hashes (ml-3mwb.5)", () => {
    // a podium and the tower on it, sharing the south facade, both split by the seam
    const part = (x0: number, x1: number, h: number) => ({ properties: { h }, rings: [[[x0, 1000], [x1, 1000], [x1, 1200], [x0, 1200]]] });
    const a = build(makeTile("b", [part(3000, E + B, 30), part(3500, E + B, 90)]), 100);
    const b = build(makeTile("b", [part(-B, 1500, 30), part(-B, 1000, 90)]), 101);
    const { seams, add } = registry();
    add("A", a, 100);
    add("B", b, 101);
    const [podiumA, towerA, podiumB, towerB] = [seams.featureHash("A", 0), seams.featureHash("A", 1), seams.featureHash("B", 0), seams.featureHash("B", 1)];
    expect(podiumB).toBe(podiumA);
    expect(towerB).toBe(towerA);
    expect(towerA).not.toBe(podiumA);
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
    // the piece whose own corner is not the building's takes the other's hash
    const loser = seams.featureHash("A", 0) === rowHash(a, 0) ? "B" : "A";
    const lost = loser === "A" ? a : b;
    expect(seams.featureHash(loser, 0)).not.toBe(rowHash(lost, 0));
    seams.remove(loser === "A" ? "B" : "A");
    seams.unify();
    expect(seams.featureHash(loser, 0)).toBe(rowHash(lost, 0));
    expect(hashes.get(`${loser}:0`)).toBe(rowHash(lost, 0));
  });
});

describe("SeamRegistry — the union stays within one tile zoom and off promoted rows (review P1-2)", () => {
  const OMT = join(dirname(fileURLToPath(import.meta.url)), "../../../examples/verification/data/omt");
  const tile = (z: number, x: number, y: number) => {
    const raw = readFileSync(join(OMT, `${z}/${x}/${y}.pbf`));
    return { key: `${z}/${z}/${x}/${y}`, coord: { z, x, y }, m: buildTileMesh({ raw, sourceLayer: "building", z, x, y, zoom: z, height: ["coalesce", ["get", "render_height"], 10] })! };
  };
  // the z13 tile and the four z14 tiles under it, all cached at once mid zoom
  const z13 = tile(13, 2411, 3080);
  const z14 = [tile(14, 4822, 6160), tile(14, 4823, 6160), tile(14, 4822, 6161), tile(14, 4823, 6161)];
  const promotedOf = (m: MeshData, f: number) => m.table[f * m.tableTexels * 4 + 2] === 1;

  function hashesAfter(tiles: Array<ReturnType<typeof tile>>) {
    const seams = new SeamRegistry(() => {}, () => {});
    for (const t of tiles) {
      seams.add(t.key, t.coord, t.m.extent, readCuts(t.m.cuts), t.m.vertices, 0, (f) => (promotedOf(t.m, f) ? undefined : rowHash(t.m, f)));
    }
    seams.unify();
    // every z14 row's i.feature
    return z14.flatMap((t) => Array.from({ length: t.m.rows }, (_, f) => seams.featureHash(t.key, f) ?? rowHash(t.m, f)));
  }

  it("z13 and z14 cached together: z14 buildings keep the hashes they have with z14 alone", () => {
    const alone = hashesAfter(z14);
    const mixed = hashesAfter([z13, ...z14]);
    const changed = alone.filter((h, i) => h !== mixed[i]).length;
    expect(new Set(mixed).size).toBe(new Set(alone).size);
    expect(changed).toBe(0);
  });

  it("arriving at z14 from z13 gives the same i.feature as loading z14 directly", () => {
    expect(hashesAfter([z13, ...z14])).toEqual(hashesAfter(z14));
    expect(hashesAfter([...z14, z13])).toEqual(hashesAfter(z14));
  });

  it("a row whose hash came from promoteId is never unioned", () => {
    // the split building: tile A carries the promoteId property, tile B doesn't
    const B = 64, E = 4096;
    const b = buildTileMesh({ raw: makeTile("b", [{ properties: { h: 30 }, rings: [[[-B, 1000], [1500, 1000], [1500, 1200], [-B, 1200]]] }]), sourceLayer: "b", z: 14, x: 101, y: 6000, zoom: 14, height: ["get", "h"], promoteId: "id" })!;
    // an id whose hash is larger than B's geometric one, so a union would move A
    let id = "w1";
    for (let i = 2; idHash(id)! <= rowHash(b, 0); i++) id = `w${i}`;
    const a = buildTileMesh({ raw: makeTile("b", [{ properties: { id, h: 30 }, rings: [[[3000, 1000], [E + B, 1000], [E + B, 1200], [3000, 1200]]] }]), sourceLayer: "b", z: 14, x: 100, y: 6000, zoom: 14, height: ["get", "h"], promoteId: "id" })!;
    expect(promotedOf(a, 0)).toBe(true);
    expect(promotedOf(b, 0)).toBe(false);
    const seams = new SeamRegistry(() => {}, () => {});
    for (const [k, m, x] of [["A", a, 100], ["B", b, 101]] as const) {
      seams.add(k, { z: 14, x, y: 6000 }, E, readCuts(m.cuts), m.vertices, 0, (f) => (promotedOf(m, f) ? undefined : rowHash(m, f)));
    }
    seams.unify();
    expect(seams.featureHash("A", 0) ?? rowHash(a, 0)).toBe(idHash(id));
    expect(seams.featureHash("B", 0) ?? rowHash(b, 0)).toBe(rowHash(b, 0));
  });
});

describe("SeamRegistry — one union per frame (review P2-3)", () => {
  it("adds and removes only mark the union dirty; unify() runs it once", () => {
    const tA = makeTile("b", [{ properties: { h: 30 }, rings: [[[3000, 1000], [E + B, 1000], [E + B, 1200], [3000, 1200]]] }]);
    const tB = makeTile("b", [{ properties: { h: 30 }, rings: [[[-B, 1000], [1500, 1000], [1500, 1200], [-B, 1200]]] }]);
    const a = buildTileMesh({ raw: tA, sourceLayer: "b", z: 14, x: 100, y: 6000, zoom: 14, height: ["get", "h"] })!;
    const b = buildTileMesh({ raw: tB, sourceLayer: "b", z: 14, x: 101, y: 6000, zoom: 14, height: ["get", "h"] })!;
    let patches = 0;
    const seams = new SeamRegistry(() => {}, () => patches++);
    seams.add("A", { z: 14, x: 100, y: 6000 }, E, readCuts(a.cuts), a.vertices, 0, (f) => rowHash(a, f));
    seams.add("B", { z: 14, x: 101, y: 6000 }, E, readCuts(b.cuts), b.vertices, 0, (f) => rowHash(b, f));
    expect(seams.unifyRuns).toBe(0);
    expect(patches).toBe(0);
    expect(seams.unify()).toBe(true);
    expect(seams.unifyRuns).toBe(1);
    expect(patches).toBe(1); // the loser's row
    expect(seams.unify()).toBe(false); // clean: nothing to do
    expect(seams.unifyRuns).toBe(1);
    seams.remove("A");
    expect(seams.unifyRuns).toBe(1);
    seams.unify();
    expect(seams.unifyRuns).toBe(2);
  });
});
