/**
 * Line meshes on the globe (ml-chh.20 U4, KTD4; backends/lines/mesh-build.ts):
 *
 * - without a granularity (0 or absent: every Mercator mesh) a line mesh is
 *   byte-identical to the one built before subdivision existed (golden
 *   hashes of the OpenMapTiles fixtures, recorded at 386542b5);
 * - with one, each segment is cut at every grid line it crosses, the cuts
 *   straight joints (`END.split`) whose two sides carry the same joint
 *   normal, while the pieces, their along, the joints and caps at the
 *   line's own vertices, the widths, the feature texels and the square
 *   crossings (the along stitch) are the Mercator mesh's; `a_sub` gives
 *   back the segment each cut came from (its start along it, its length),
 *   so `i.uv` and `i.faceSize` are the Mercator ones.
 *
 * The drawing half: tests/lines-globe.test.ts.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildLineMesh, END, LB, CROSSING_FLOATS, type LineMeshData } from "../src/backends/lines/mesh-build";
import { makeLineTile } from "./helpers";

const HERE = dirname(fileURLToPath(import.meta.url));

/** One instance's fields, plus `a_sub` on a subdivided mesh. */
function instances(m: LineMeshData) {
  const dv = new DataView(m.instances);
  const out = [];
  for (let i = 0; i < m.count; i++) {
    const o = i * m.stride;
    const f = (k: number) => dv.getFloat32(o + k, true);
    const s = (k: number) => dv.getInt16(o + k, true);
    out.push({
      a: [f(LB.seg), f(LB.seg + 4)],
      b: [f(LB.seg + 8), f(LB.seg + 12)],
      mA: [s(LB.join), s(LB.join + 2)],
      mB: [s(LB.join + 4), s(LB.join + 6)],
      kA: dv.getUint8(o + LB.kind),
      kB: dv.getUint8(o + LB.kind + 1),
      along: f(LB.along),
      /** Everything after the joints and kinds: widths, along, the feature texels. */
      rest: Array.from(new Uint8Array(m.instances, o + LB.w, LB.along - LB.w)).concat(Array.from(new Uint8Array(m.instances, o + LB.t0, 16 * m.texels))),
      sub: m.sub ? [f(m.stride - 8), f(m.stride - 4)] : undefined,
    });
  }
  return out;
}

const pieces = (m: LineMeshData) => {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < m.pieces.length; i += 2) out.push([m.pieces[i]!, m.pieces[i + 1]!]);
  return out;
};

describe("buildLineMesh with a granularity (U4)", () => {
  const base = { kind: "line" as const, sourceLayer: "roads", z: 4, x: 8, y: 5, zoom: 4, width: 6, join: "miter", cap: "round" };
  // a zigzag across the tile, a second part, and a line leaving the square (a crossing)
  const raw = makeLineTile("roads", [
    { properties: { k: 1 }, parts: [[[100, 300], [3900, 700], [400, 3600], [3800, 3900]], [[2000, 2000], [2100, 2050]]] },
    { properties: { k: 2 }, parts: [[[-200, 1000], [4300, 1200]]] },
  ]);
  const flat = buildLineMesh({ ...base, raw })!;
  const g = 32;
  const sub = buildLineMesh({ ...base, raw, granularity: g })!;
  const cell = 4096 / g;

  it("cuts each segment at every grid line it crosses: every instance inside one cell, 8 more bytes each", () => {
    expect(sub.sub).toBe(true);
    expect(flat.sub).toBeUndefined();
    expect(sub.stride).toBe(flat.stride + 8);
    expect(sub.count).toBeGreaterThan(flat.count * 10);
    for (const s of instances(sub)) {
      for (const axis of [0, 1]) {
        const lo = Math.min(s.a[axis]!, s.b[axis]!), hi = Math.max(s.a[axis]!, s.b[axis]!);
        expect(Math.floor(lo / cell + 1e-6), `${s.a} → ${s.b}`).toBeGreaterThanOrEqual(Math.ceil(hi / cell - 1e-6) - 1);
      }
    }
  });

  it("the pieces, their crossings and the features are the Mercator mesh's; each piece's cuts chain end to end", () => {
    expect(pieces(sub)).toHaveLength(pieces(flat).length);
    expect(Buffer.from(sub.crossings.buffer).equals(Buffer.from(flat.crossings.buffer))).toBe(true);
    expect(sub.crossings.length / CROSSING_FLOATS).toBeGreaterThan(0);
    expect(sub.lines).toBe(flat.lines);
    const fi = instances(flat), si = instances(sub);
    pieces(sub).forEach(([first, count], p) => {
      const [ff, fc] = pieces(flat)[p]!;
      const mine = si.slice(first, first + count);
      const orig = fi.slice(ff, ff + fc);
      // the first cut starts where the piece does, the last ends where it does, each where the previous ended
      expect(mine[0]!.a).toEqual(orig[0]!.a);
      expect(mine[mine.length - 1]!.b).toEqual(orig[orig.length - 1]!.b);
      for (let i = 1; i < mine.length; i++) expect(mine[i]!.a).toEqual(mine[i - 1]!.b);
      // widths and feature texels: every cut its segment's
      for (const s of mine) expect(s.rest.slice(0, 16)).toEqual(orig[0]!.rest.slice(0, 16));
      for (const s of mine) expect(s.rest.slice(-16 * sub.texels)).toEqual(orig[0]!.rest.slice(-16 * flat.texels));
    });
  });

  it("the line's own joints and caps are the Mercator mesh's; a cut is a straight joint along its segment", () => {
    const fi = instances(flat), si = instances(sub);
    const ends = si.filter((s) => s.kA !== END.split).map((s) => [s.a, s.kA, s.mA]);
    expect(ends).toEqual(fi.map((s) => [s.a, s.kA, s.mA]));
    const starts = si.filter((s) => s.kB !== END.split).map((s) => [s.b, s.kB, s.mB]);
    expect(starts).toEqual(fi.map((s) => [s.b, s.kB, s.mB]));
    // at a cut both sides carry the same joint normal: the segment's direction
    for (let i = 1; i < si.length; i++) {
      if (si[i]!.kA !== END.split) continue;
      expect(si[i - 1]!.kB).toBe(END.split);
      expect(si[i - 1]!.mB).toEqual(si[i]!.mA);
      const d = [si[i]!.b[0]! - si[i]!.a[0]!, si[i]!.b[1]! - si[i]!.a[1]!];
      const l = Math.hypot(d[0]!, d[1]!);
      expect(si[i]!.mA[0]! / 32767).toBeCloseTo(d[0]! / l, 3);
      expect(si[i]!.mA[1]! / 32767).toBeCloseTo(d[1]! / l, 3);
    }
  });

  it("along at each cut continues the piece's; a_sub is its start along its segment and that segment's length", () => {
    const fi = instances(flat), si = instances(sub);
    let seg = -1;
    for (const s of si) {
      if (s.kA !== END.split) seg++;
      const o = fi[seg]!;
      const len = Math.hypot(o.b[0]! - o.a[0]!, o.b[1]! - o.a[1]!);
      const off = Math.hypot(s.a[0]! - o.a[0]!, s.a[1]! - o.a[1]!);
      expect(s.sub![1]).toBeCloseTo(len, 2);
      expect(s.sub![0]).toBeCloseTo(off, 2);
      expect(s.along).toBeCloseTo(o.along + off, 2);
    }
    expect(seg).toBe(fi.length - 1);
  });
});

/** Golden hashes of the fixture line meshes as built at 386542b5, before line subdivision existed. */
const GOLDEN: Record<string, string> = {
  "6158 boundary": "9154ed8e44ca24d1 668715b9ad4d44ec",
  "6158 transportation": "e9277138d34e22e2 27fac05b0545a02e",
  "6158 waterway": "68c39aa72f2cc89e d31e4fc7f5fd6d47",
  "6159 boundary": "0a6fa77c2864f6a7 e45a56e286c0837c",
  "6159 transportation": "8250434654fef244 7026b353b5f2fa7e",
  "6159 waterway": "a068a4b0cf7905ac a7948ba210dd94be",
  "6160 boundary": "ad80a847a78e4443 e09f3b033da89edc",
  "6160 transportation": "dae9f8ce925c6ebb b6f40417eb16dfc5",
  "6160 waterway": "d865cdd702364050 50c89c7ed7ba2920",
  "6161 boundary": "61c9711a60dce0c8 335ff14410c80cda",
  "6161 transportation": "361b833d08dbabac 42389b113f3b4923",
  "6161 waterway": "05d9ddd3230520c2 0db9db7f3e975c10",
};

describe("Mercator line meshes are unchanged (golden buffer hashes)", () => {
  const hash = (m: LineMeshData | null) => {
    if (!m) return "null";
    const h = createHash("sha256");
    h.update(new Uint8Array(m.instances));
    for (const a of [m.pieces, m.crossings]) h.update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
    return h.digest("hex").slice(0, 16);
  };
  const styled = {
    attributes: { h: { type: "float", default: 0 } },
    bindings: { h: ["get", "class"] },
    width: ["interpolate", ["linear"], ["zoom"], 10, 1, 16, 8],
    join: "round",
    cap: "round",
  };
  for (const [name, want] of Object.entries(GOLDEN)) {
    it(`omt/14/4823/${name}: without a granularity, and with 0, the mesh is the one built before subdivision`, () => {
      const [y, layer] = name.split(" ");
      const raw = new Uint8Array(readFileSync(join(HERE, `../../../examples/verification/data/omt/14/4823/${y}.pbf`)));
      const input = { kind: "line" as const, raw, sourceLayer: layer!, z: 14, x: 4823, y: Number(y), zoom: 14 };
      for (const extra of [{}, { granularity: 0 }]) {
        expect(`${hash(buildLineMesh({ ...input, ...extra }))} ${hash(buildLineMesh({ ...input, ...styled, ...extra } as never))}`).toBe(want);
      }
    });
  }

  it("the same fixtures subdivided keep their pieces and crossings", () => {
    const raw = new Uint8Array(readFileSync(join(HERE, "../../../examples/verification/data/omt/14/4823/6159.pbf")));
    const input = { kind: "line" as const, raw, sourceLayer: "transportation", z: 14, x: 4823, y: 6159, zoom: 14 };
    const flat = buildLineMesh(input)!;
    const sub = buildLineMesh({ ...input, granularity: 4 })!;
    expect(sub.count).toBeGreaterThan(flat.count);
    expect(sub.pieces.length).toBe(flat.pieces.length);
    expect(Buffer.from(sub.crossings.buffer).equals(Buffer.from(flat.crossings.buffer))).toBe(true);
  });
});
