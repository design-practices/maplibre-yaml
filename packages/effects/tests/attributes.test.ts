/**
 * The U5 contract additions (ml-3mwb): declared attributes and their
 * document bindings (R5), `i.feature` (R18), `i.camera` (R6), `blend` (R7)
 * and `i.edge` (R8) — registration checks, block validation, emit, and
 * shader assembly. The GPU half is e2e/effects-attributes.spec.ts.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  EffectRegistry,
  z,
  backends,
  validateEffect,
  splitEffectBlock,
  createEffectsHost,
  buildFragmentShader,
  buildVertexShader,
  tableTexels,
  fragmentPrelude,
  FRAGMENT_PRELUDE,
  VERTEX_SHADER,
  effectRegistry,
  installEffectsHost,
  registerBuiltins,
  registerEffect,
} from "../src/index";
import type { EffectDefinition } from "../src/contract";
import { attributeLayout } from "../src/backends/extrusions/feature-table";
import { YAMLParser } from "../../core/src/parser";
import { resetEffectsHostForTests } from "../../core/src/effects-host";

const fx = (over: Partial<EffectDefinition<{ k: number }>> = {}): EffectDefinition<{ k: number }> => ({
  type: "attr-fx",
  backend: backends.extrusions,
  params: z.object({ k: z.number().default(1) }).strict(),
  attributes: {
    facade: { type: "color" },
    material: { type: "category", values: ["brick", "glass"] },
    floors: { type: "number" },
  },
  fragment: "vec4 effect_color(EffectInput i) { return i.has.facade ? i.attr.facade : vec4(vec3(i.feature), 1.0); }",
  fallback: (_p, layer) => layer,
  ...over,
});

describe("registerEffect — attributes and blend", () => {
  it("accepts numbers, colours and categories, and every blend mode", () => {
    const r = new EffectRegistry();
    r.register(fx());
    for (const blend of ["opaque", "alpha", "additive"] as const) r.register(fx({ type: `fx-${blend}`, blend }));
    expect(r.types()).toHaveLength(4);
  });

  it("nine attribute channels throw at registration", () => {
    const nine = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`n${i}`, { type: "number" as const }]));
    expect(() => new EffectRegistry().register(fx({ attributes: nine }))).toThrow(/take 9 channels; the limit is 8/);
    // two colours are exactly eight
    expect(() => new EffectRegistry().register(fx({ attributes: { a: { type: "color" }, b: { type: "color" } } }))).not.toThrow();
  });

  it("refuses a name a param already has, a reserved or invalid name, an unknown type, a category without values, an unknown blend", () => {
    const r = new EffectRegistry();
    expect(() => r.register(fx({ attributes: { k: { type: "number" } } }))).toThrow(/has the name of a param/);
    expect(() => r.register(fx({ attributes: { type: { type: "number" } } }))).toThrow(/has the name of a param/);
    expect(() => r.register(fx({ attributes: { fx_x: { type: "number" } } }))).toThrow(/reserved prefix/);
    expect(() => r.register(fx({ attributes: { "2x": { type: "number" } } }))).toThrow(/valid GLSL identifier/);
    expect(() => r.register(fx({ attributes: { a: { type: "string" } as never } }))).toThrow(/needs type "number", "color" or "category"/);
    expect(() => r.register(fx({ attributes: { a: { type: "category", values: [] } } }))).toThrow(/non-empty list/);
    expect(() => r.register(fx({ blend: "screen" as never }))).toThrow(/blend "screen" is not one of/);
  });
});

describe("registerEffect — GLSL reserved words (review P3)", () => {
  it("refuses an attribute named after a GLSL ES 3.00 keyword or reserved word, with a worded error", () => {
    for (const name of ["filter", "sample", "input", "output", "flat", "uniform", "highp", "half", "active", "common"]) {
      expect(() => new EffectRegistry().register(fx({ attributes: { [name]: { type: "number" } } })), name).toThrow(
        new RegExp(`"${name}" is a reserved word in GLSL ES 3\\.00`)
      );
    }
    expect(() => new EffectRegistry().register(fx({ attributes: { filtered: { type: "number" } } }))).not.toThrow();
  });
});

describe("validateEffect — binding size (review P3)", () => {
  const registry = new EffectRegistry();
  registry.register(fx());
  it("refuses a binding deeper than 32 levels or larger than 16 KB, by name", () => {
    let deep: unknown = ["get", "levels"];
    for (let i = 0; i < 40; i++) deep = ["+", 1, deep];
    const issues = validateEffect({ type: "attr-fx", floors: deep }, registry);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.path).toEqual(["floors"]);
    expect(issues[0]!.message).toMatch(/nests deeper than 32/);
    const wide = ["match", ["get", "k"], ...Array.from({ length: 2000 }, (_, i) => [`value-${i}`, i]).flat(), 0];
    expect(validateEffect({ type: "attr-fx", floors: wide }, registry)[0]!.message).toMatch(/larger than 16 KB/);
    // ordinary bindings are fine
    expect(validateEffect({ type: "attr-fx", floors: ["coalesce", ["get", "levels"], ["/", ["get", "render_height"], 3.2]] }, registry)).toEqual([]);
  });
});

describe("effect blocks: bindings beside params", () => {
  const registry = new EffectRegistry();
  registry.register(fx());

  it("splits a block into params and bindings", () => {
    const block = { type: "attr-fx", k: 2, material: ["get", "building_material"], facade: ["get", "colour"] };
    expect(splitEffectBlock(block, registry.get("attr-fx")!)).toEqual({
      params: { k: 2 },
      bindings: { material: ["get", "building_material"], facade: ["get", "colour"] },
    });
  });

  it("a strict params schema doesn't see the bindings; a binding of the wrong shape is a positioned issue", () => {
    expect(validateEffect({ type: "attr-fx", material: ["get", "m"], floors: 3, facade: "#ff0000" }, registry)).toEqual([]);
    const issues = validateEffect({ type: "attr-fx", facade: { property: "colour" } }, registry);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.path).toEqual(["facade"]);
    expect(issues[0]!.message).toMatch(/binds to a style-spec expression/);
    // `["get"]` has an expression's shape: it fails to compile in the worker
    // (one warning, i.has false) instead of failing the document
    expect(validateEffect({ type: "attr-fx", material: ["get"] }, registry)).toEqual([]);
    // an undeclared key is still a param: the strict schema refuses it
    expect(validateEffect({ type: "attr-fx", colour: ["get", "colour"] }, registry)[0]!.message).toMatch(/Unrecognized key/);
  });

  it("emit: the fallback sees the params only", () => {
    let seen: unknown;
    const r = new EffectRegistry();
    r.register(fx({ fallback: (p, layer) => ((seen = p), layer) }));
    const layer = { id: "b", type: "fill-extrusion" };
    expect(createEffectsHost(r).lower({ type: "attr-fx", k: 3, material: ["get", "m"] }, layer)).toBe(layer);
    expect(seen).toEqual({ k: 3 });
  });
});

describe("core parses bindings (package loaded)", () => {
  beforeAll(() => {
    resetEffectsHostForTests();
    registerBuiltins(effectRegistry);
    if (!effectRegistry.has("attr-fx")) registerEffect(fx());
    installEffectsHost();
  });
  afterAll(() => resetEffectsHostForTests());

  const DOC = (effect: string) => `type: map
id: fx
config:
  center: [-74.01, 40.70]
  zoom: 15
  mapStyle: "https://example.com/style.json"
layers:
  - id: buildings
    type: fill-extrusion
    source: { type: vector, url: "https://example.com/tiles.json", promoteId: osm_id }
    source-layer: building
    paint:
      fill-extrusion-height: ["get", "render_height"]
    effect:
${effect}
`;

  it("an OpenMapTiles binding profile parses", () => {
    const r = YAMLParser.safeParseMapBlock(
      DOC('      type: attr-fx\n      facade: ["get", "colour"]\n      material: ["get", "building:material"]\n      floors: ["coalesce", ["get", "levels"], ["/", ["get", "render_height"], 3.2]]')
    );
    expect(r.success, JSON.stringify(r.errors)).toBe(true);
  });

  it("a binding of the wrong shape is a line-numbered parse error", () => {
    const r = YAMLParser.safeParseMapBlock(DOC("      type: attr-fx\n      facade: { property: colour }"));
    expect(r.success).toBe(false);
    const e = r.errors.find((x) => x.path.endsWith("effect.facade"));
    expect(e, JSON.stringify(r.errors)).toBeDefined();
    expect(e!.line).toBe(16);
  });
});

describe("shader assembly", () => {
  it("EffectInput gains feature, camera and edge for every effect; existing effects assemble without a table", () => {
    expect(FRAGMENT_PRELUDE).toMatch(/struct EffectInput \{[^}]*\bfloat feature;[^}]*\bvec3 camera;[^}]*\bfloat edge;[^}]*\}/);
    expect(FRAGMENT_PRELUDE).not.toMatch(/EffectAttributes/);
    const plain = "vec4 effect_color(EffectInput i) { return vec4(vec3(i.lit), 1.0); }";
    expect(tableTexels(plain)).toBe(0);
    const fs = buildFragmentShader(plain, [], []);
    expect(fs).toContain("i.feature = 0.0;");
    expect(fs).toContain("i.camera = u_fx_camera;");
    expect(fs).toContain("i.edge = fx_v_roof > 0.5 ? min(min(fx_v_edge.x, fx_v_edge.y), fx_v_edge.z) : 0.0;");
    expect(fs).not.toContain("fx_v_t0");
    // the vertex stage of an effect that reads no table fetches nothing
    expect(VERTEX_SHADER).not.toContain("texelFetch");
    expect(VERTEX_SHADER).toBe(buildVertexShader(0));
  });

  it("an effect that reads i.feature fetches its row's first texel", () => {
    const frag = "vec4 effect_color(EffectInput i) { return vec4(vec3(i.feature), 1.0); }";
    expect(tableTexels(frag)).toBe(1);
    const vs = buildVertexShader(1);
    expect(vs).toContain("layout(location = 5) in uint a_fidx;");
    expect(vs).toContain("flat out vec4 fx_v_t0;");
    expect(vs).toMatch(/fx_v_t0 = texelFetch\(u_fx_table, ivec2\(\(fx_row \+ 0\) % 256, \(fx_row \+ 0\) \/ 256\), 0\);/);
    expect(buildFragmentShader(frag, [], [])).toContain("i.feature = fx_v_t0.x;");
  });

  it("declared attributes become EffectAttributes/EffectPresence fields read from the row", () => {
    const layout = attributeLayout({
      facade: { type: "color" },
      material: { type: "category", values: ["brick"] },
      floors: { type: "number" },
    });
    expect(fragmentPrelude(layout)).toMatch(/struct EffectAttributes \{\n  vec4 facade;\n  float material;\n  float floors;\n\};/);
    expect(fragmentPrelude(layout)).toMatch(/struct EffectPresence \{\n  bool facade;\n  bool material;\n  bool floors;\n\};/);
    const frag = "vec4 effect_color(EffectInput i) { return i.attr.facade; }";
    expect(tableTexels(frag, layout)).toBe(3);
    const fs = buildFragmentShader(frag, [], [], layout);
    expect(fs).toContain("flat in vec4 fx_v_t2;");
    expect(fs).toContain("i.attr.facade = fx_v_t1;");
    expect(fs).toContain("i.attr.material = fx_v_t2.x;");
    expect(fs).toContain("i.attr.floors = fx_v_t2.y;");
    expect(fs).toContain("i.has.material = (fx_presence & 2) != 0;");
    expect(fs).toContain("int fx_presence = int(fx_v_t0.y);");
  });
});
