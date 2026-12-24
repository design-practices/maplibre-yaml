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
  it("one channel per number or category, four per colour, aligned to a texel", () => {
    const l = attributeLayout(attributes);
    expect(l.slots.map((s) => [s.name, s.channel, s.size, s.bit])).toEqual([
      ["material", 0, 1, 0],
      ["facade", 4, 4, 1],
      ["floors", 8, 1, 2],
    ]);
    expect(l.channels).toBe(9); // the padding counts: registerEffect refuses this order (> 8)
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
