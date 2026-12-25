/**
 * Declared per-feature attributes (R5): the row layout, the worker's
 * evaluation of the document's bindings with MapLibre's evaluator, and the
 * table's texel patching.
 */
import { describe, it, expect } from "vitest";
import { attributeLayout, FeatureTable, TABLE_WIDTH, tableFloats } from "../src/backends/extrusions/feature-table";
import { buildTileMesh, type MeshData } from "../src/backends/extrusions/mesh-build";
import { makeTile } from "./helpers";

const attributes = {
  material: { type: "category", values: ["brick", "glass", "concrete"] },
  facade: { type: "color" },
  floors: { type: "number" },
} as const;

/** A feature row's texels as [hash, presence, ...channels]. */
function row(m: MeshData, fidx: number): { hash: number; presence: number; channels: number[] } {
  const o = fidx * m.tableTexels * 4;
  const r = Array.from(m.table.subarray(o, o + m.tableTexels * 4));
  return { hash: r[0]!, presence: r[1]!, channels: r.slice(4) };
}

describe("attributeLayout", () => {
  it("one channel per number or category, four per colour, colours first", () => {
    const l = attributeLayout(attributes);
    // colours take the first channels, so no order pads
    expect(l.slots.map((s) => [s.name, s.channel, s.size, s.bit])).toEqual([
      ["material", 4, 1, 0],
      ["facade", 0, 4, 1],
      ["floors", 5, 1, 2],
    ]);
    expect(l.channels).toBe(6);
    expect(attributeLayout({ a: { type: "color" }, b: { type: "number" }, c: { type: "number" } })).toMatchObject({
      channels: 6,
      texels: 3,
    });
    expect(attributeLayout(undefined)).toEqual({ slots: [], channels: 0, texels: 1 });
  });

  it("tables are whole texture rows", () => {
    expect(tableFloats(1, 1)).toBe(TABLE_WIDTH * 4);
    expect(tableFloats(300, 1)).toBe(2 * TABLE_WIDTH * 4);
  });
});

describe("buildTileMesh — attribute bindings", () => {
  const raw = makeTile("building", [
    { properties: { render_height: 30, colour: "#336699", building_material: "glass", levels: 9 }, rings: [[[100, 100], [300, 100], [300, 300], [100, 300]]] },
    { properties: { render_height: 20 }, rings: [[[500, 100], [700, 100], [700, 300], [500, 300]]] },
    { properties: { render_height: 20, colour: "not a colour", building_material: "marble", levels: "many" }, rings: [[[900, 100], [1100, 100], [1100, 300], [900, 300]]] },
  ]);
  // colour first: no alignment padding, 6 channels in two texels
  const attrs = { facade: { type: "color" }, material: { type: "category", values: ["brick", "glass"] }, floors: { type: "number" } } as const;
  const build = (bindings: Record<string, unknown>) =>
    buildTileMesh({
      raw, sourceLayer: "building", z: 14, x: 0, y: 0, zoom: 14,
      height: ["get", "render_height"],
      attributes: attrs,
      bindings,
      rootKey: "layers.buildings",
    })!;

  it("OpenMapTiles fields: colour, a material category, levels; i.has is false where a tag is missing", () => {
    const m = build({
      material: ["get", "building_material"],
      facade: ["get", "colour"],
      floors: ["coalesce", ["get", "levels"], ["/", ["get", "render_height"], 3.2]],
    });
    expect(m.tableTexels).toBe(3);
    expect(m.rows).toBe(3);
    const tagged = row(m, 0);
    expect(tagged.presence).toBe(0b111);
    expect(tagged.channels.slice(0, 4).map((c) => +c.toFixed(3))).toEqual([0.2, 0.4, 0.6, 1]);
    expect(tagged.channels[4]).toBe(1); // "glass" = values[1]
    expect(tagged.channels[5]).toBe(9);
    const untagged = row(m, 1);
    expect(untagged.presence).toBe(0b100); // floors falls back to height / 3.2
    expect(untagged.channels[5]).toBeCloseTo(6.25, 5);
    const odd = row(m, 2);
    // marble isn't a declared value, "not a colour" isn't a colour, "many" isn't a number
    expect(odd.presence).toBe(0);
    expect(m.warnings).toEqual([]);
  });

  it("a binding that doesn't compile warns and reads as absent; the mesh still builds", () => {
    const m = build({ material: ["get"], floors: ["get", "levels"] });
    expect(m.indices.length).toBeGreaterThan(0);
    expect(m.warnings).toHaveLength(1);
    expect(m.warnings[0]).toMatch(/layers\.buildings\.effect\.material: the binding does not compile/);
    expect(row(m, 0).presence).toBe(0b100); // floors still bound
  });

  it("an attribute the document doesn't bind is absent everywhere", () => {
    const m = build({});
    for (let i = 0; i < m.rows; i++) expect(row(m, i).presence).toBe(0);
    expect(row(m, 0).hash).toBeGreaterThan(0);
  });

  it("literals bind too (a constant for every feature)", () => {
    const m = build({ facade: "rgba(255, 0, 0, 0.5)" });
    expect(row(m, 1).channels.slice(0, 4)).toEqual([1, 0, 0, 0.5]); // straight, not premultiplied
  });
});

describe("FeatureTable", () => {
  /** A WebGL2 stand-in that records texture uploads. */
  function fakeGl() {
    const calls: string[] = [];
    const gl = new Proxy(
      {},
      {
        get: (_t, k: string) => {
          if (k === "createTexture") return () => ({});
          if (k === "texImage2D" || k === "texSubImage2D") return () => calls.push(k);
          if (/^[A-Z_0-9]+$/.test(k)) return 0;
          return () => {};
        },
      }
    ) as unknown as WebGL2RenderingContext;
    return { gl, calls };
  }

  it("patches texel 0's hash and uploads once per flush, only when changed", () => {
    const data = new Float32Array(tableFloats(3, 2));
    data[0] = 0.5;
    data[8] = 0.25;
    const t = new FeatureTable(data, 2);
    const { gl, calls } = fakeGl();
    t.upload(gl);
    expect(calls).toEqual(["texImage2D"]);
    expect(t.hash(1)).toBe(0.25);
    t.setHash(1, 0.25); // unchanged
    expect(t.flush(gl)).toBe(false);
    t.setHash(1, 0.125);
    t.setHash(0, 0.125);
    expect(t.flush(gl)).toBe(true);
    expect(calls).toEqual(["texImage2D", "texSubImage2D"]);
    expect([t.hash(0), t.hash(1)]).toEqual([0.125, 0.125]);
  });
});

describe("FeatureTable — unpack state and patch ranges (review P1-1, P3)", () => {
  /** A WebGL2 stand-in whose constants are their own names; records pixelStorei and uploads in order. */
  function recordingGl() {
    const log: Array<[string, ...unknown[]]> = [];
    const gl = new Proxy(
      {},
      {
        get: (_t, k: string) => {
          if (k === "createTexture") return () => ({});
          if (k === "pixelStorei" || k === "texImage2D" || k === "texSubImage2D") return (...a: unknown[]) => log.push([k, ...a]);
          if (/^[A-Z_0-9]+$/.test(k)) return k;
          return () => {};
        },
      }
    ) as unknown as WebGL2RenderingContext;
    return { gl, log };
  }
  /** The unpack state in force at each upload. */
  const stateAtUploads = (log: Array<[string, ...unknown[]]>) => {
    // MapLibre leaves PREMULTIPLY true after an RGBA image upload, and alignment 1
    const state: Record<string, unknown> = { UNPACK_PREMULTIPLY_ALPHA_WEBGL: true, UNPACK_FLIP_Y_WEBGL: true, UNPACK_ALIGNMENT: 1 };
    const out: Array<Record<string, unknown>> = [];
    for (const [k, ...a] of log) {
      if (k === "pixelStorei") state[a[0] as string] = a[1];
      else out.push({ call: k, ...state });
    }
    return out;
  };

  it("every upload runs with flipY and premultiply off and alignment 4, whatever MapLibre left behind", () => {
    const data = new Float32Array(tableFloats(3, 2));
    const t = new FeatureTable(data, 2);
    const { gl, log } = recordingGl();
    t.upload(gl);
    t.setHash(1, 0.5);
    t.flush(gl);
    const want = { UNPACK_PREMULTIPLY_ALPHA_WEBGL: false, UNPACK_FLIP_Y_WEBGL: false, UNPACK_ALIGNMENT: 4 };
    expect(stateAtUploads(log)).toEqual([
      { call: "texImage2D", ...want },
      { call: "texSubImage2D", ...want },
    ]);
  });

  it("a flush uploads only the texture rows that changed", () => {
    const features = 2000; // 1 texel per row: 8 texture rows
    const t = new FeatureTable(new Float32Array(tableFloats(features, 1)), 1);
    const { gl, log } = recordingGl();
    t.upload(gl);
    t.setHash(3 * TABLE_WIDTH + 7, 0.5); // texture row 3
    t.setHash(5 * TABLE_WIDTH + 1, 0.25); // texture row 5
    expect(t.flush(gl)).toBe(true);
    const sub = log.filter((l) => l[0] === "texSubImage2D");
    expect(sub).toHaveLength(1);
    // (target, level, x, y, width, height, format, type, data, srcOffset)
    const [, , , x, y, w, h, , , , offset] = sub[0]!;
    expect([x, y, w, h]).toEqual([0, 3, TABLE_WIDTH, 3]);
    expect(offset).toBe(3 * TABLE_WIDTH * 4);
  });
});

describe("buildTileMesh — bindings evaluate as MapLibre evaluates them (review P2-5, P3)", () => {
  const T = { z: 14, x: 4823, y: 6160 };
  const lng = (u: number) => ((T.x + u / 4096) / 2 ** T.z) * 360 - 180;
  const lat = (v: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * (T.y + v / 4096)) / 2 ** T.z))) * 180) / Math.PI;
  const square = (x0: number, props: Record<string, number | string | boolean>, id?: number) => ({
    ...(id !== undefined ? { id } : {}),
    properties: { h: 20, ...props },
    rings: [[[x0, 100], [x0 + 200, 100], [x0 + 200, 300], [x0, 300]]] as Array<[number, number]>,
  });
  const build = (raw: Uint8Array, attributes: Record<string, unknown>, bindings: Record<string, unknown>, over: Record<string, unknown> = {}) =>
    buildTileMesh({ raw, sourceLayer: "b", ...T, zoom: 14, height: ["get", "h"], attributes: attributes as never, bindings, ...over })!;

  it("distance sees the feature's geometry and its canonical tile", () => {
    const raw = makeTile("b", [square(100, {}), square(3000, {})]);
    // (MapLibre's `within` tests points and lines only, never a polygon
    // feature; `distance` measures polygons too)
    const m = build(raw, { metres: { type: "number" } }, {
      metres: ["distance", { type: "Point", coordinates: [lng(200), lat(200)] }],
    });
    expect([row(m, 0).presence, row(m, 1).presence]).toEqual([1, 1]);
    expect(row(m, 0).channels[0]).toBe(0); // the point lies in feature 0
    // feature 1's nearest edge is 2800 tile units east of the point
    const metresPerUnit = (40075016.68557849 * Math.cos((lat(200) * Math.PI) / 180)) / (2 ** T.z * 4096);
    expect(Math.abs(row(m, 1).channels[0]! / (2800 * metresPerUnit) - 1)).toBeLessThan(0.01);
  });

  it('["id"] reads the promoteId value when the source declares one (MapLibre\'s feature id)', () => {
    const raw = makeTile("b", [square(100, { osm_id: 42 }, 7)]);
    const attrs = { ident: { type: "number" } };
    expect(row(build(raw, attrs, { ident: ["id"] }, { promoteId: "osm_id" }), 0).channels[0]).toBe(42);
    expect(row(build(raw, attrs, { ident: ["id"] }), 0).channels[0]).toBe(7);
  });

  it("a category matches its values strictly by type: 1 and \"1\" are different values", () => {
    const raw = makeTile("b", [square(100, { v: 1 }), square(500, { v: "1" }), square(900, { v: true })]);
    const m = build(raw, { kind: { type: "category", values: [1, "1"] } }, { kind: ["get", "v"] });
    expect([0, 1, 2].map((f) => (row(m, f).presence ? row(m, f).channels[0] : null))).toEqual([0, 1, null]);
  });

  it("a runtime error in one feature's binding leaves every other feature's attributes intact", () => {
    const raw = makeTile("b", [square(100, { n: 3 }), square(500, { n: "three" }), square(900, { n: 5 })]);
    const m = build(raw, { a: { type: "number" }, b: { type: "number" } }, { a: ["*", 2, ["number", ["get", "n"]]], b: ["get", "h"] });
    expect(m.warnings).toEqual([]);
    expect([0, 1, 2].map((f) => row(m, f).presence)).toEqual([0b11, 0b10, 0b11]);
    expect([row(m, 0).channels[0], row(m, 2).channels[0]]).toEqual([6, 10]);
    expect([0, 1, 2].map((f) => row(m, f).channels[1])).toEqual([20, 20, 20]);
  });

  it("promoted rows are flagged in texel 0's third channel", () => {
    const raw = makeTile("b", [square(100, { id: "a" }), square(500, {})]);
    const m = build(raw, {}, {}, { promoteId: "id" });
    expect(m.table[2]).toBe(1);
    expect(m.table[m.tableTexels * 4 + 2]).toBe(0);
  });

  it("an effect that reads no table gets none: no hashes, no rows", () => {
    const raw = makeTile("b", [square(100, {}), square(500, {})]);
    const m = build(raw, {}, {}, { table: false });
    expect(m.table.length).toBe(0);
    expect(m.indices.length).toBeGreaterThan(0);
  });
});

describe("attributeLayout — colours pack first (review P3)", () => {
  it("a number before a colour leaves no padding: three attributes, six channels", () => {
    const l = attributeLayout({ material: { type: "category", values: ["a"] }, facade: { type: "color" }, floors: { type: "number" } });
    expect(l.channels).toBe(6);
    expect(l.texels).toBe(3);
    // presence bits stay in declaration order
    expect(l.slots.map((s) => [s.name, s.bit])).toEqual([["material", 0], ["facade", 1], ["floors", 2]]);
    expect(l.slots.find((s) => s.name === "facade")!.channel).toBe(0);
    // two colours and no more than eight channels, in any order
    expect(attributeLayout({ n: { type: "number" }, a: { type: "color" }, b: { type: "color" } }).channels).toBe(9);
  });
});
