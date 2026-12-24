/**
 * The line backend's worker-side mesh builder (ml-3mwb U9, R16): one
 * instance per segment with the static layer's own width, blur, join and
 * cap; joints split by their bisector (each segment keeps its side, so a
 * joint draws once); `along` counted per piece; and the square crossings the
 * along stitch matches across tiles.
 */
import { describe, it, expect } from "vitest";
import {
  buildLineMesh,
  jointKind,
  lineHash,
  END,
  LB,
  LINE_INSTANCE_BYTES,
  CROSSING_FLOATS,
  type LineMeshData,
} from "../src/backends/lines/mesh-build";
import { makeLineTile } from "./helpers";

const base = { kind: "line" as const, sourceLayer: "roads", z: 14, x: 4823, y: 6159, zoom: 14 };

interface Seg {
  a: [number, number];
  b: [number, number];
  mA: [number, number];
  mB: [number, number];
  kA: number;
  kB: number;
  w: [number, number, number, number];
  along: number;
  t0: [number, number, number, number];
  t1?: [number, number, number, number];
}

function segs(m: LineMeshData): Seg[] {
  const dv = new DataView(m.instances);
  const out: Seg[] = [];
  for (let i = 0; i < m.count; i++) {
    const o = i * m.stride;
    const f = (k: number) => dv.getFloat32(o + k, true);
    const s = (k: number) => dv.getInt16(o + k, true) / 32767;
    out.push({
      a: [f(LB.seg), f(LB.seg + 4)],
      b: [f(LB.seg + 8), f(LB.seg + 12)],
      mA: [s(LB.join), s(LB.join + 2)],
      mB: [s(LB.join + 4), s(LB.join + 6)],
      kA: dv.getUint8(o + LB.kind),
      kB: dv.getUint8(o + LB.kind + 1),
      w: [f(LB.w), f(LB.w + 4), f(LB.w + 8), f(LB.w + 12)],
      along: f(LB.along),
      t0: [f(LB.t0), f(LB.t0 + 4), f(LB.t0 + 8), f(LB.t0 + 12)],
      ...(m.texels > 1 ? { t1: [f(LB.t0 + 16), f(LB.t0 + 20), f(LB.t0 + 24), f(LB.t0 + 28)] as [number, number, number, number] } : {}),
    });
  }
  return out;
}

function crossings(m: LineMeshData) {
  const out = [];
  for (let i = 0; i < m.crossings.length; i += CROSSING_FLOATS) {
    const c = m.crossings;
    out.push({ piece: c[i], edge: c[i + 1], pos: c[i + 2], along: c[i + 3], dx: c[i + 4], dy: c[i + 5], outbound: c[i + 6] === 1 });
  }
  return out;
}

describe("buildLineMesh", () => {
  it("one instance per segment, the joint's bisector shared by both sides, along counted per piece", () => {
    const raw = makeLineTile("roads", [{ parts: [[[100, 100], [1100, 100], [1100, 600]]] }]);
    const m = buildLineMesh({ ...base, raw, join: "round", cap: "round", width: 8 })!;
    expect(m.count).toBe(2);
    expect(m.stride).toBe(LINE_INSTANCE_BYTES + 16);
    expect(m.texels).toBe(1);
    expect(m.lines).toBe(1);
    expect(Array.from(m.pieces)).toEqual([0, 2]);
    const [s0, s1] = segs(m);
    expect(s0!.a).toEqual([100, 100]);
    expect(s0!.b).toEqual([1100, 100]);
    expect(s0!.kA).toBe(END.roundCap);
    expect(s0!.kB).toBe(END.round);
    expect(s1!.kA).toBe(END.round);
    expect(s1!.kB).toBe(END.roundCap);
    // the joint's bisector: east + south, normalised — identical bits in both instances
    expect(s0!.mB).toEqual(s1!.mA);
    expect(s0!.mB[0]).toBeCloseTo(Math.SQRT1_2, 4);
    expect(s0!.mB[1]).toBeCloseTo(Math.SQRT1_2, 4);
    expect(s0!.mA).toEqual([0, 0]);
    expect(s1!.mB).toEqual([0, 0]);
    expect(s0!.along).toBe(0);
    expect(s1!.along).toBe(1000);
    expect(s0!.w).toEqual([8, 8, 0, 0]);
  });

  it("evaluates the static layer's width and blur per feature at the tile's zoom and zoom + 1", () => {
    const raw = makeLineTile("roads", [
      { properties: { class: "primary" }, parts: [[[0, 10], [100, 10]]] },
      { properties: { class: "minor" }, parts: [[[0, 20], [100, 20]]] },
    ]);
    const width = ["interpolate", ["exponential", 1.6], ["zoom"], 13, ["match", ["get", "class"], "primary", 4, 2], 18, ["match", ["get", "class"], "primary", 26, 10]];
    const m = buildLineMesh({ ...base, raw, width, blur: 1.5 })!;
    const [p, n] = segs(m);
    const at = (z: number, lo: number, hi: number) => lo + ((hi - lo) * (1.6 ** (z - 13) - 1)) / (1.6 ** 5 - 1);
    expect(p!.w[0]).toBeCloseTo(at(14, 4, 26), 4);
    expect(p!.w[1]).toBeCloseTo(at(15, 4, 26), 4);
    expect(n!.w[0]).toBeCloseTo(at(14, 2, 10), 4);
    expect(p!.w[2]).toBe(1.5);
    expect(m.interp.width).toEqual({ zoomDependent: true, type: { name: "exponential", base: 1.6 } });
    expect(m.interp.blur).toEqual({ zoomDependent: false });
  });

  it("applies the static layer's filter, skips polygons, repeated vertices and single points", () => {
    const raw = makeLineTile("roads", [
      { properties: { class: "path" }, parts: [[[0, 0], [100, 0]]] },
      { properties: { class: "minor" }, parts: [[[0, 0], [0, 0], [50, 0], [50, 0], [80, 0]], [[5, 5], [5, 5]]] },
    ]);
    const m = buildLineMesh({ ...base, raw, filter: ["!=", ["get", "class"], "path"] })!;
    expect(m.count).toBe(2);
    expect(m.lines).toBe(1);
    expect(segs(m).map((s) => s.a[0])).toEqual([0, 50]);
    expect(buildLineMesh({ ...base, raw, filter: ["==", ["get", "class"], "none"] })).toBeNull();
  });

  it("follows MapLibre's join rules: miter by default, bevel past the miter limit, miter on a near-straight round join", () => {
    expect(jointKind("miter", 1.2, 2, 1.05)).toBe(END.miter);
    expect(jointKind("miter", 3, 2, 1.05)).toBe(END.bevel);
    expect(jointKind("round", 1.01, 2, 1.05)).toBe(END.miter);
    expect(jointKind("round", 1.5, 2, 1.05)).toBe(END.round);
    // a bevel join within 1.05 (MapLibre's bevel miter limit) is drawn as a miter
    expect(jointKind("bevel", 1.02, 2, 1.05)).toBe(END.miter);
    expect(jointKind("bevel", 1.5, 2, 1.05)).toBe(END.bevel);
    // defaults: miter join, butt cap
    const raw = makeLineTile("roads", [{ parts: [[[0, 0], [1000, 0], [1000, 1000]]] }]);
    const [s0, s1] = segs(buildLineMesh({ ...base, raw })!);
    expect([s0!.kA, s0!.kB, s1!.kB]).toEqual([END.butt, END.miter, END.butt]);
    const sharp = makeLineTile("roads", [{ parts: [[[0, 0], [1000, 0], [0, 100]]] }]);
    expect(segs(buildLineMesh({ ...base, raw: sharp })!)[0]!.kB).toBe(END.bevel);
    expect(segs(buildLineMesh({ ...base, raw, cap: "square" })!)[0]!.kA).toBe(END.square);
  });

  it("records where each piece crosses the tile square, with its along there", () => {
    const E = 4096;
    const raw = makeLineTile("roads", [{ parts: [[[-50, 1000], [E + 50, 1000]]] }, { parts: [[[2000, -80], [2000, 300]]] }]);
    const m = buildLineMesh({ ...base, raw })!;
    const c = crossings(m);
    expect(c).toEqual([
      { piece: 0, edge: 0, pos: 1000, along: 50, dx: 1, dy: 0, outbound: false },
      { piece: 0, edge: 1, pos: 1000, along: E + 50, dx: 1, dy: 0, outbound: true },
      { piece: 1, edge: 2, pos: 2000, along: 80, dx: 0, dy: 1, outbound: false },
    ]);
  });

  it("hashes i.feature from promoteId, else from the properties — the same in every tile", () => {
    expect(lineHash({ a: 1, b: "x" })).toEqual(lineHash({ b: "x", a: 1 }));
    expect(lineHash({ a: 1 }).hash).not.toBe(lineHash({ a: 2 }).hash);
    expect(lineHash({ osm_id: 7, a: 1 }, "osm_id")).toEqual({ hash: lineHash({ osm_id: 7, a: 2 }, "osm_id").hash, promoted: true });
    const raw = makeLineTile("roads", [{ properties: { name: "Broadway" }, parts: [[[0, 0], [10, 0], [20, 5]]] }]);
    const s = segs(buildLineMesh({ ...base, raw })!);
    expect(s[0]!.t0[0]).toBeCloseTo(lineHash({ name: "Broadway" }).hash, 6);
    expect(s[0]!.t0[0]).toBe(s[1]!.t0[0]);
    expect(s[0]!.t0[0]).toBeGreaterThanOrEqual(0);
    expect(s[0]!.t0[0]).toBeLessThan(1);
  });

  it("evaluates attribute bindings into the instance's attribute texel", () => {
    const raw = makeLineTile("roads", [
      { properties: { class: "primary", lanes: 1 }, parts: [[[0, 0], [10, 0]]] },
      { properties: { class: "minor" }, parts: [[[0, 5], [10, 5]]] },
    ]);
    const m = buildLineMesh({
      ...base,
      raw,
      attributes: { arterial: { type: "number" } },
      bindings: { arterial: ["get", "lanes"] },
    })!;
    expect(m.warnings).toEqual([]);
    expect(m.texels).toBe(2);
    const [p, n] = segs(m);
    expect(p!.t0[1]).toBe(1); // presence bit 0
    expect(p!.t1![0]).toBe(1);
    expect(n!.t0[1]).toBe(0);
  });
});
