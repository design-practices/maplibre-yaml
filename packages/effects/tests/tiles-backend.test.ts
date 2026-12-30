/**
 * The 3D Tiles backend (ml-3mwb.7.17, the 3D Tiles plan's U6): an effect on a
 * document's `3d-tiles` layer shades the mesh @maplibre-yaml/3d-tiles draws.
 *
 * - Write once: the layer's custom layer names its document type
 *   (`implementation.layerType: "3d-tiles"`), so an effect without
 *   `backend:` attaches through `backends.tiles` (tests/write-once.test.ts
 *   has the four-kind case).
 * - The protocol: the backend hands the renderer one assembled program
 *   (`setEffect`): the shared assembly in function form (`fx_tiles_color()`),
 *   the frame's and the effect's uniforms (updated by `frame()`), decoded
 *   textures, the blend, and — for an effect that reads `i.feature` — the
 *   feature hash; `detach` hands back null.
 * - The `tiles` kind's inputs: what the mesh supplies, every other input at
 *   the kind's neutral value; attr / has members neutral.
 * - Absence: a renderer that takes no effects, or could not draw the mesh;
 *   the shared floor (5.24 for this kind); terrain (the pending cell)
 *   suspends.
 *
 * The browser half — the effect drawing on the fixture tileset's mesh,
 * Mercator and the globe, with faceted normals and a property hash — is
 * e2e/3d-tiles.spec.ts and e2e/effects-contract.spec.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod/v3";
import type { Map as MapLibreMap } from "maplibre-gl";
import { EffectRegistry, attachEffects, blueprint, tonalHatch } from "../src/index";
import { CONTRACT_INPUTS, CONTRACT_STRUCT_NEUTRALS, neutralFor } from "../src/contract-inputs";
import { EFFECT_INPUT_DOCS } from "../src/contract-inputs-doc";
import { effectsUnsupported } from "../src/backends/shared/guard";
import { assembleTilesFragment, tilesFeatureHash, tilesUnshadeable, type TilesEffect } from "../src/backends/tiles/impl";
import { attributeLayout } from "../src/backends/shared/feature-table";
import { propertyHash } from "../src/backends/shared/feature-hash";
import { resetWarnings } from "../src/log";
import type { EffectDefinition } from "../src/contract";
import { FakeWebGL2 } from "./fake-map";

const SHADE = "vec4 effect_color(EffectInput i) { return vec4(u_color * i.lit, 1.0); }";

const definition = (over: Partial<EffectDefinition<unknown>> = {}): EffectDefinition<unknown> =>
  ({
    type: "tiles-shade",
    params: z.object({ color: z.string().default("#ff8000") }).strict(),
    uniforms: (p: { color: string }) => ({ u_color: p.color }),
    fragment: SHADE,
    fallback: (_p: unknown, layer: unknown) => layer,
    ...over,
  }) as EffectDefinition<unknown>;

/** What @maplibre-yaml/3d-tiles puts on the map: a custom layer whose implementation takes an effect. */
function renderer(over: Record<string, unknown> = {}) {
  let effect: TilesEffect | null = null;
  return {
    layerType: "3d-tiles",
    unavailable: null as string | null,
    setEffect: vi.fn((e: TilesEffect | null) => void (effect = e)),
    currentEffect: () => effect,
    whenDrawn: vi.fn(() => Promise.resolve()),
    ...over,
  };
}

function mapWith(implementation: Record<string, unknown>, o: { version?: string; terrain?: boolean; light?: unknown } = {}) {
  const state = { terrain: !!o.terrain };
  const map = {
    version: o.version ?? "6.12.0",
    state,
    getCanvas: () => ({ getContext: (t: string) => (t === "webgl2" ? new FakeWebGL2() : null) }),
    getProjection: () => ({ type: "mercator" }),
    getTerrain: () => (state.terrain ? { source: "dem" } : null),
    getLayer: (id: string) => (id === "city" ? { id, type: "custom", implementation } : undefined),
    getLight: () => o.light ?? { anchor: "map", position: [1, 90, 45] },
    getBearing: () => 0,
    getZoom: () => 16,
    getPixelRatio: () => 1,
    getContainer: () => null,
    hasImage: () => false,
    triggerRepaint: vi.fn(),
  };
  return map;
}

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  resetWarnings();
  vi.stubGlobal("WebGL2RenderingContext", FakeWebGL2);
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const warnings = () => warn.mock.calls.map((c) => String(c[0]));

async function attach(map: ReturnType<typeof mapWith>, def = definition(), block: Record<string, unknown> = {}) {
  const r = new EffectRegistry();
  r.register(def);
  const fx = attachEffects(map as unknown as MapLibreMap, [{ layerId: "city", effect: { type: def.type, ...block } }], {}, r);
  await fx.ready();
  return fx;
}

describe("an effect on a 3d-tiles layer", () => {
  it("attaches through the tiles backend and hands the renderer one program", async () => {
    const target = renderer();
    const map = mapWith(target);
    const fx = await attach(map);
    const [e] = fx.effects;
    expect(e!.backend).toBe("tiles");
    expect(e!.active, e!.reason).toBe(true);
    expect(e!.handle!.customLayerId, "it draws inside the layer's own custom layer").toBe("city");
    expect(target.setEffect).toHaveBeenCalledTimes(1);
    const effect = target.setEffect.mock.calls[0]![0]!;
    expect(effect.fragment).toContain("vec4 fx_tiles_color() {");
    expect(effect.fragment).toContain("  return effect_color(i);");
    expect(effect.fragment, "the renderer's shader has its own main(), version and output").not.toMatch(/void main\(\)|#version|out vec4 fx_fragColor/);
    expect(effect.fragment).toContain("uniform vec3 u_color;");
    expect(effect.fragment).toMatch(/#line 1\nvec4 effect_color/);
    expect(effect.uniforms["u_color"]!.value).toEqual([1, 128 / 255, 0]);
    expect(effect.blend).toBe("opaque");
    expect(effect.feature, "the body never reads i.feature").toBeUndefined();
    expect(effect.textures).toEqual({});
    // frame(): the map's light, from map.getLight() (anchor map, azimuth 90°, polar 45°: east and up)
    expect(effect.frame()).toBe(true);
    const sun = effect.uniforms["u_fx_sun"]!.value as number[];
    expect(sun[0]).toBeCloseTo(Math.SQRT1_2, 6);
    expect(sun[1]).toBeCloseTo(0, 6);
    expect(sun[2]).toBeCloseTo(Math.SQRT1_2, 6);
    expect(effect.uniforms["u_fx_block"]!.value).toBe(1);
    expect(warnings()).toEqual([]);
    fx.detach();
    expect(target.setEffect).toHaveBeenLastCalledWith(null);
  });

  it("reads the feature hash only for an effect that reads i.feature; alpha and additive blends reach the renderer", async () => {
    const target = renderer();
    await attach(mapWith(target), definition({ fragment: "vec4 effect_color(EffectInput i) { return vec4(vec3(i.feature), 0.5); }", blend: "alpha", uniforms: undefined, params: z.object({}).strict() }));
    const effect = target.setEffect.mock.calls[0]![0]!;
    expect(effect.feature).toBe(tilesFeatureHash);
    expect(effect.blend).toBe("alpha");
  });

  it("the built-ins draw on the mesh unchanged: tonal-hatch and blueprint assemble, uv read neutral", async () => {
    for (const def of [tonalHatch, blueprint] as EffectDefinition<unknown>[]) {
      const target = renderer();
      const map = mapWith(target);
      // tonal-hatch's atlas is decoded pixels here (a page passes the document's image)
      const textures = def.textures ? Object.fromEntries(Object.keys(def.textures(def.params.parse({}))).map((k) => [k, { width: 1, height: 1, data: new Uint8Array(4) }])) : undefined;
      const patched = textures ? { ...def, textures: () => textures } : def;
      const reg = new EffectRegistry();
      reg.register(patched as EffectDefinition<unknown>);
      const fx = attachEffects(map as unknown as MapLibreMap, [{ layerId: "city", effect: { type: def.type } }], {}, reg);
      await fx.ready();
      expect(fx.effects[0]!.active, `${def.type}: ${fx.effects[0]!.reason}`).toBe(true);
      const effect = target.setEffect.mock.calls[0]![0]!;
      expect(effect.fragment, def.type).toContain(`  i.uv = ${neutralFor("uv", "tiles")};\n`);
      expect(Object.keys(effect.textures).sort(), def.type).toEqual(Object.keys(textures ?? {}).sort());
    }
  });

  it("a renderer that takes no effects: the mesh draws unshaded, one warning", async () => {
    const map = mapWith({ layerType: "3d-tiles" });
    const fx = await attach(map);
    expect(fx.effects[0]!.backend).toBe("tiles");
    expect(fx.effects[0]!.active).toBe(false);
    expect(fx.effects[0]!.reason).toBe(tilesUnshadeable());
    expect(fx.effects[0]!.reason).toBe("this 3D Tiles renderer takes no effects (load @maplibre-yaml/3d-tiles 0.1 or later)");
    expect(warnings()).toEqual([`[effects] tiles-shade on "city" is not drawn (${tilesUnshadeable()}); the static layer renders instead — its declared fallback.`]);
  });

  it("a renderer that could not draw the mesh: its own words", async () => {
    const target = renderer({ unavailable: "it needs WebGL2" });
    const fx = await attach(mapWith(target));
    expect(fx.effects[0]!.active).toBe(false);
    expect(fx.effects[0]!.reason).toBe("the 3D Tiles mesh is not drawn: it needs WebGL2");
    expect(target.setEffect).not.toHaveBeenCalled();
  });

  it("below the 3D Tiles floor (5.24) the guard names it, on Mercator as on the globe", async () => {
    const fx = await attach(mapWith(renderer(), { version: "5.10.0" }));
    expect(fx.effects[0]!.active).toBe(false);
    expect(fx.effects[0]!.reason).toBe("mercator needs maplibre-gl 5.24 or later (running 5.10.0)");
    expect(effectsUnsupported(mapWith(renderer(), { version: "4.7.1" }) as never, "tiles")).toBe("maplibre-gl 5 or later is required (running 4.7.1)");
    expect(effectsUnsupported(mapWith(renderer(), { version: "5.24.0" }) as never, "tiles")).toBeUndefined();
  });

  it("terrain (the pending cell): absent at attach; switched on later it suspends (the mesh unshaded) and resumes", async () => {
    const atAttach = await attach(mapWith(renderer(), { version: "6.23.0", terrain: true }));
    expect(atAttach.effects[0]!.reason).toBe("terrain is not available for 3D Tiles meshes yet");
    resetWarnings();
    warn.mockClear();
    const target = renderer();
    const map = mapWith(target, { version: "6.23.0" });
    const fx = await attach(map);
    const effect = target.setEffect.mock.calls[0]![0]!;
    map.state.terrain = true;
    expect(effect.frame()).toBe(false);
    expect(effect.frame()).toBe(false);
    expect(fx.effects[0]!.active).toBe(false);
    expect(warnings()).toHaveLength(1);
    map.state.terrain = false;
    expect(effect.frame()).toBe(true);
    expect(fx.effects[0]!.active).toBe(true);
  });
});

describe("the tiles kind's inputs (the shared assembly, function form)", () => {
  const fs = assembleTilesFragment("vec4 effect_color(EffectInput i) { return vec4(i.uv, i.screen.x, 1.0); }", [], [], null);

  it("assigns every input exactly once, in struct order", () => {
    const assigned = [...fs.matchAll(/^ {2}i\.(\w+) = /gm)].map((m) => m[1]);
    expect(assigned).toEqual(CONTRACT_INPUTS.map(([, n]) => n));
  });

  it("what the mesh supplies, and the kind's neutral value for the rest (the docs part agrees)", () => {
    const supplied = { normal: "fx_n", height: "fx_v_world.z", isRoof: "fx_n.z > 0.7", world: "fx_v_world", lit: "max(dot(fx_n, u_fx_sun), 0.0)", feature: "fx_v_feature" };
    for (const [name, expr] of Object.entries(supplied)) expect(fs).toContain(`  i.${name} = ${expr};\n`);
    for (const doc of EFFECT_INPUT_DOCS.filter((d) => !d.type.startsWith("Effect"))) {
      const cell = doc.kinds.tiles;
      if (cell.reads === "neutral") expect(fs, doc.name).toContain(`  i.${doc.name} = ${neutralFor(doc.name as never, "tiles")};\n`);
      else expect(fs, doc.name).not.toContain(`  i.${doc.name} = ${neutralFor(doc.name as never, "tiles")};\n`);
    }
  });

  it("a mesh without normals reads each triangle's faceted normal", () => {
    expect(fs).toContain("#ifdef FX_HAS_NORMAL\n  vec3 fx_n = normalize(fx_v_normal) * (gl_FrontFacing ? 1.0 : -1.0);\n#else\n  vec3 fx_n = normalize(cross(dFdx(fx_v_world), dFdy(fx_v_world)));\n#endif\n");
  });

  it("an effect with attributes compiles: every attr / has member reads its neutral value", () => {
    const layout = attributeLayout({ height: { type: "number" }, tint: { type: "color" } });
    const src = assembleTilesFragment("vec4 effect_color(EffectInput i) { return i.attr.tint; }", [], [], layout);
    expect(src).toContain("struct EffectAttributes {");
    // the texels the members read are constant zeros: a zeroed channel, a clear presence bit
    for (let k = 0; k < layout.texels; k++) expect(src).toContain(`const vec4 fx_v_t${k} = vec4(0.0);`);
    expect(src).not.toMatch(/flat in vec4 fx_v_t/);
    expect(CONTRACT_STRUCT_NEUTRALS).toEqual({ attr: { float: "0.0", vec4: "vec4(0.0)" }, has: { bool: "false" } });
  });
});

describe("i.feature on a mesh (tilesFeatureHash)", () => {
  it("hashes the feature's properties when it has them: the same whatever its ID (stable across tiles and levels of detail)", () => {
    const props = { gml_id: "bldg_6f1c2e", measuredHeight: 41.2 };
    expect(tilesFeatureHash(props, 0)).toBe(tilesFeatureHash(props, 17));
    expect(tilesFeatureHash(props, 0)).toBe(propertyHash(props).hash);
  });

  it("without properties, a per-tile ID's hash, spread over [0, 1) even for consecutive IDs", () => {
    const h = [0, 1, 2, 3].map((id) => tilesFeatureHash(null, id));
    for (const v of h) expect(v >= 0 && v < 1).toBe(true);
    for (let a = 0; a < h.length; a++) for (let b = a + 1; b < h.length; b++) expect(Math.abs(h[a]! - h[b]!), `${a} vs ${b}`).toBeGreaterThan(0.02);
    expect(tilesFeatureHash({}, 2)).toBe(h[2]);
  });
});
