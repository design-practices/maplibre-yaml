/**
 * @file The experimental `effect:` layer key in core (U13′, ml-vw4.2)
 *
 * @description
 * Core owns the key's schema, its export class, and its emit lowering, but
 * never the effects package: everything here runs against a fake host
 * registered through the same hook `@maplibre-yaml/effects/register` uses.
 */

import { describe, it, expect, afterEach, vi } from "vitest";
import { YAMLParser } from "../../src/parser";
import { toModel } from "../../src/model";
import { projectStyle, EmitError } from "../../src/emitter/project";
import { z } from "zod/v3";
import { LayerSchema, FillLayerSchema } from "../../src/schemas/layer.schema";
import { LayerV2Schema } from "../../src/schemas/map-v2.schema";
import {
  registerEffectsHost,
  getEffectsHost,
  onEffectsHost,
  resetEffectsHostForTests,
  type EffectsHost,
  type EffectBlock,
} from "../../src/effects-host";

const V1 = `type: map
id: fx
config:
  center: [-74.01, 40.70]
  zoom: 15
  mapStyle: "https://example.com/style.json"
sources:
  omt:
    type: vector
    tiles: ["https://example.com/{z}/{x}/{y}.pbf"]
layers:
  - id: buildings
    type: fill-extrusion
    source: omt
    source-layer: building
    paint:
      fill-extrusion-color: "#cccccc"
      fill-extrusion-height: ["get", "render_height"]
    effect:
      type: tonal-hatch
      gain: 0.72
`;

const V2 = `version: 2
type: map
id: fx
style:
  center: [-74.01, 40.70]
  zoom: 15
  basemap: "https://example.com/style.json"
  sources:
    omt:
      type: vector
      tiles: ["https://example.com/{z}/{x}/{y}.pbf"]
  layers:
    - id: buildings
      type: fill-extrusion
      source: omt
      source-layer: building
      paint:
        fill-extrusion-color: "#cccccc"
        fill-extrusion-height: ["get", "render_height"]
      runtime:
        effect:
          type: tonal-hatch
          gain: 0.72
`;

/** A minimal host: tonal-hatch takes a numeric `gain` in [0, 2]. */
function fakeHost(overrides: Partial<EffectsHost> = {}): EffectsHost {
  return {
    apiVersion: 1,
    types: () => ["tonal-hatch"],
    validate(effect: EffectBlock) {
      if (effect.type !== "tonal-hatch") {
        return [{ path: ["type"], message: `Unknown effect "${effect.type}"` }];
      }
      const gain = effect["gain"];
      if (gain !== undefined && (typeof gain !== "number" || gain < 0 || gain > 2)) {
        return [{ path: ["gain"], message: "gain must be a number in [0, 2]" }];
      }
      return [];
    },
    attach: () => ({ detach() {} }),
    lower: (_effect, layer) => layer,
    ...overrides,
  };
}

afterEach(() => resetEffectsHostForTests());

describe("effect: schema (v1 and v2)", () => {
  it("parses a v1 layer-level effect and lands it in the layer's runtime half", () => {
    const result = YAMLParser.safeParseMapBlock(V1);
    expect(result.success, JSON.stringify(result.errors)).toBe(true);
    const model = toModel(result.data as never);
    const layer = model.style.layers[0]!;
    expect(layer.runtime["effect"]).toEqual({ type: "tonal-hatch", gain: 0.72 });
    expect(layer.spec).not.toHaveProperty("effect");
  });

  it("v2 `runtime.effect` normalizes to the same model as v1 (AE2)", () => {
    const v1 = YAMLParser.safeParseMapBlock(V1);
    const v2 = YAMLParser.safeParseMapBlock(V2);
    expect(v2.success, JSON.stringify(v2.errors)).toBe(true);
    expect(toModel(v2.data as never).style.layers).toEqual(
      toModel(v1.data as never).style.layers
    );
  });

  it("without the effects package: passthrough + one unimplemented warning, never an error", () => {
    const result = YAMLParser.safeParseMapBlock(V1);
    expect(result.success).toBe(true);
    const fx = result.warnings.filter((w) => w.path.endsWith(".effect"));
    expect(fx).toHaveLength(1);
    expect(fx[0]!.kind).toBe("unimplemented");
    expect(fx[0]!.message).toMatch(/"tonal-hatch" is not loaded/);
    expect(fx[0]!.message).toMatch(/@maplibre-yaml\/effects\/register/);
    expect(fx[0]!.line).toBe(19);
    // Params are the effect's vocabulary, not unknown keys.
    expect(result.warnings.some((w) => /Unknown key "gain"/.test(w.message))).toBe(false);
  });

  it("v2 runtime.effect also warns once without the package", () => {
    const result = YAMLParser.safeParseMapBlock(V2);
    const fx = result.warnings.filter((w) => w.kind === "unimplemented");
    expect(fx).toHaveLength(1);
  });

  it("with a host: params validate against the registered schema, with line numbers", () => {
    registerEffectsHost(fakeHost());
    const bad = V1.replace("gain: 0.72", 'gain: "loud"');
    const result = YAMLParser.safeParseMapBlock(bad);
    expect(result.success).toBe(false);
    const error = result.errors.find((e) => e.path.endsWith("effect.gain"));
    expect(error, JSON.stringify(result.errors)).toBeDefined();
    expect(error!.message).toMatch(/gain must be a number/);
    expect(error!.line).toBe(21);
    // and the not-loaded warning is gone
    expect(YAMLParser.safeParseMapBlock(V1).warnings.some((w) => w.kind === "unimplemented")).toBe(false);
  });

  it("with a host: an unknown effect type is a positioned error", () => {
    registerEffectsHost(fakeHost());
    const result = YAMLParser.safeParseMapBlock(V1.replace("tonal-hatch", "tonal-hach"));
    expect(result.success).toBe(false);
    const error = result.errors.find((e) => e.path.endsWith("effect.type"));
    expect(error?.message).toMatch(/Unknown effect "tonal-hach"/);
    expect(error?.line).toBe(20);
  });

  it("an effect block without a type is an error even without a host", () => {
    const result = YAMLParser.safeParseMapBlock(V1.replace("      type: tonal-hatch\n", ""));
    expect(result.success).toBe(false);
  });
});

/**
 * A host shaped like @maplibre-yaml/effects' after ml-3mwb.7 U5: `pinned`
 * is registered with a (deprecated) `backend:` that draws fill-extrusion
 * only, `free` without one. With the layer's type, a pinned effect on
 * another type is one issue of severity "warning"; everything else as
 * {@link fakeHost}. `calls` records what core passed.
 */
function writeOnceHost(calls: Array<[string, string | undefined]> = []): EffectsHost {
  return fakeHost({
    types: () => ["pinned", "free"],
    validate(effect: EffectBlock, layerType?: string) {
      calls.push([effect.type, layerType]);
      if (effect.type !== "pinned" && effect.type !== "free") {
        return [{ path: ["type"], message: `Unknown effect "${effect.type}"` }];
      }
      if (effect["gain"] !== undefined && typeof effect["gain"] !== "number") {
        return [{ path: ["gain"], message: `${effect.type}: gain must be a number` }];
      }
      if (effect.type === "pinned" && layerType !== undefined && layerType !== "fill-extrusion") {
        return [
          {
            path: ["type"],
            severity: "warning",
            message: `Effect "pinned" draws only on fill-extrusion layers; on this ${layerType} layer it is not drawn.`,
          },
        ];
      }
      return [];
    },
  });
}

/** V1/V2 with the effect `type` and the layer `type` swapped in (paint dropped: it is the layer type's own). */
const onLayer = (doc: string, layerType: string, effectType: string) =>
  doc
    .replace("type: fill-extrusion", `type: ${layerType}`)
    .replace(/^(\s+)paint:\n\s+fill-extrusion-color: .*\n\s+fill-extrusion-height: .*\n/m, "")
    .replace("type: tonal-hatch", `type: ${effectType}`);

describe("effect: the block validates on its own, the layer type reaches the host for warnings (ml-3mwb.7 U5)", () => {
  it("core passes the layer's type to the host, in v1 and v2", () => {
    const calls: Array<[string, string | undefined]> = [];
    registerEffectsHost(writeOnceHost(calls));
    expect(YAMLParser.safeParseMapBlock(onLayer(V1, "fill", "free")).success).toBe(true);
    expect(YAMLParser.safeParseMapBlock(onLayer(V2, "line", "free")).success).toBe(true);
    // the warning walker passes the layer's type ...
    expect(calls).toContainEqual(["free", "fill"]);
    expect(calls).toContainEqual(["free", "line"]);
    // ... and the block's own refine validates it without one
    expect(calls).toContainEqual(["free", undefined]);
  });

  it("v1: a pinned effect on a layer type its backend does not draw parses, with one warning at effect.type", () => {
    registerEffectsHost(writeOnceHost());
    const result = YAMLParser.safeParseMapBlock(onLayer(V1, "fill", "pinned"));
    expect(result.success, JSON.stringify(result.errors)).toBe(true);
    const fx = result.warnings.filter((w) => w.path.includes("effect"));
    expect(fx, JSON.stringify(result.warnings)).toHaveLength(1);
    expect(fx[0]).toMatchObject({ path: "layers.0.effect.type", kind: "deprecation", line: 17 });
    expect(fx[0]!.message).toMatch(/on this fill layer it is not drawn/);
  });

  it("v2: the same mismatch warns once under runtime.effect", () => {
    registerEffectsHost(writeOnceHost());
    const result = YAMLParser.safeParseMapBlock(onLayer(V2, "fill", "pinned"));
    expect(result.success, JSON.stringify(result.errors)).toBe(true);
    const fx = result.warnings.filter((w) => w.path.includes("effect"));
    expect(fx, JSON.stringify(result.warnings)).toHaveLength(1);
    expect(fx[0]).toMatchObject({ path: "style.layers.0.runtime.effect.type", kind: "deprecation", line: 19 });
  });

  it("a pinned effect on the type its backend draws, and an unpinned effect on a circle layer, parse without a warning", () => {
    registerEffectsHost(writeOnceHost());
    for (const doc of [V1.replace("tonal-hatch", "pinned"), onLayer(V1, "circle", "free"), onLayer(V2, "circle", "free")]) {
      const result = YAMLParser.safeParseMapBlock(doc);
      expect(result.success, JSON.stringify(result.errors)).toBe(true);
      // the runtime declares the circle effect's absence; parse has nothing to say
      expect(result.warnings.filter((w) => w.path.includes("effect"))).toEqual([]);
    }
  });

  it("the block's errors keep their positions under effect (v1) and runtime.effect (v2)", () => {
    registerEffectsHost(writeOnceHost());
    const v1 = YAMLParser.safeParseMapBlock(onLayer(V1, "fill", "free").replace("gain: 0.72", 'gain: "loud"'));
    expect(v1.success).toBe(false);
    expect(v1.errors.find((e) => e.path === "layers.0.effect.gain")).toMatchObject({ line: 18 });
    const v2 = YAMLParser.safeParseMapBlock(onLayer(V2, "fill", "free").replace("gain: 0.72", 'gain: "loud"'));
    expect(v2.success).toBe(false);
    expect(v2.errors.find((e) => e.path === "style.layers.0.runtime.effect.gain")).toMatchObject({ line: 20 });
  });

  it("a story's layers get the same check: errors under layers.N.effect, one warning for a pinned mismatch", () => {
    registerEffectsHost(writeOnceHost());
    const story = (effect: string) => `type: scrollytelling
id: s
config:
  center: [-74.01, 40.70]
  zoom: 15
  mapStyle: "https://example.com/style.json"
layers:
  - id: parks
    type: fill
    source: { type: geojson, data: { type: FeatureCollection, features: [] } }
    effect: ${effect}
chapters:
  - { id: a, title: A, center: [-74.01, 40.70], zoom: 15 }
`;
    const bad = YAMLParser.safeParseScrollytellingBlock(story('{ type: free, gain: "loud" }'));
    expect(bad.success).toBe(false);
    expect(bad.errors.find((e) => e.path === "layers.0.effect.gain"), JSON.stringify(bad.errors)).toMatchObject({ line: 11 });
    const pinned = YAMLParser.safeParseScrollytellingBlock(story("{ type: pinned }"));
    expect(pinned.success, JSON.stringify(pinned.errors)).toBe(true);
    expect(pinned.warnings.filter((w) => w.path.includes("effect"))).toMatchObject([
      { path: "layers.0.effect.type", kind: "deprecation" },
    ]);
  });

  it("LayerSchema and LayerV2Schema stay plain discriminated unions (public API: .options, composition)", () => {
    for (const schema of [LayerSchema, LayerV2Schema]) {
      expect(schema).toBeInstanceOf(z.ZodDiscriminatedUnion);
      const union = schema as unknown as z.ZodDiscriminatedUnion<"type", z.ZodDiscriminatedUnionOption<"type">[]>;
      expect(union.options).toHaveLength(13);
      expect([...union.optionsMap.keys()]).toContain("fill-extrusion");
    }
    // composable as before: a union containing it, a parse of one layer
    expect(z.union([LayerSchema, z.null()]).safeParse(null).success).toBe(true);
    expect(LayerSchema.safeParse({ id: "x", type: "background" }).success).toBe(true);
  });

  it("a lone layer parsed with LayerSchema / FillLayerSchema reports a bad effect param at effect.<param>", () => {
    registerEffectsHost(writeOnceHost());
    const layer = {
      id: "parks",
      type: "fill",
      source: "omt",
      paint: { "fill-color": "#00ff00" },
      effect: { type: "free", gain: "loud" },
    };
    for (const schema of [LayerSchema, FillLayerSchema]) {
      const result = schema.safeParse(layer);
      expect(result.success).toBe(false);
      const issue = !result.success ? result.error.issues.find((i) => i.path.join(".") === "effect.gain") : undefined;
      expect(issue, JSON.stringify(!result.success && result.error.issues)).toBeDefined();
      expect(issue!.message).toMatch(/gain must be a number/);
    }
    // v2: the block sits under runtime
    const v2 = LayerV2Schema.safeParse({ ...layer, effect: undefined, runtime: { effect: layer.effect } });
    expect(v2.success).toBe(false);
    expect(!v2.success && v2.error.issues.map((i) => i.path.join("."))).toContain("runtime.effect.gain");
  });

  it("an invalid sibling layer does not hide a bad effect param: both errors are reported", () => {
    registerEffectsHost(writeOnceHost());
    const doc = `type: map
id: fx
config:
  center: [-74.01, 40.70]
  zoom: 15
  mapStyle: "https://example.com/style.json"
sources:
  omt:
    type: vector
    tiles: ["https://example.com/{z}/{x}/{y}.pbf"]
layers:
  - id: parks
    type: fill
    source: omt
    source-layer: park
    effect:
      type: free
      gain: "loud"
  - id: roads
    type: line
    source: omt
    source-layer: road
    paint:
      line-width: "wide"
`;
    const result = YAMLParser.safeParseMapBlock(doc);
    expect(result.success).toBe(false);
    const paths = result.errors.map((e) => e.path);
    expect(paths, JSON.stringify(result.errors)).toContain("layers.0.effect.gain");
    expect(paths.some((p) => p.startsWith("layers.1.paint.line-width")), JSON.stringify(result.errors)).toBe(true);
  });

  it("an older host that ignores the layer type validates as before", () => {
    registerEffectsHost(fakeHost({ validate: (effect: EffectBlock) => fakeHost().validate(effect) }));
    const result = YAMLParser.safeParseMapBlock(onLayer(V1, "fill", "tonal-hatch"));
    expect(result.success, JSON.stringify(result.errors)).toBe(true);
    expect(result.warnings.filter((w) => w.path.includes("effect"))).toEqual([]);
  });
});

describe("effects host hook", () => {
  it("is one slot per realm, keeps the first of two different hosts (said once), and notifies late subscribers", async () => {
    const seen: EffectsHost[] = [];
    const unsubscribe = onEffectsHost((h) => seen.push(h));
    const host = fakeHost();
    registerEffectsHost(host);
    expect(getEffectsHost()).toBe(host);
    expect(seen).toEqual([host]);
    registerEffectsHost(host); // idempotent for the same host
    // A second, different host (RFC 2026-12-28-003 §8.1): the list keeps it, the first stays in use, one warning.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    registerEffectsHost(fakeHost());
    registerEffectsHost(fakeHost());
    expect(getEffectsHost()).toBe(host);
    expect(seen).toEqual([host]);
    await new Promise((r) => setTimeout(r, 0)); // the slot's words come with the messages chunk
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/second effects plugin/);
    warn.mockRestore();
    unsubscribe();
    // an already-registered host notifies synchronously
    const late: EffectsHost[] = [];
    onEffectsHost((h) => late.push(h));
    expect(late).toEqual([host]);
  });
});

describe("emit lowering (layer.effect, class fallback)", () => {
  const model = () => toModel(YAMLParser.safeParseMapBlock(V1).data as never);

  it("--with-fallbacks: one lossy warning per effect; the static layer ships; no effect key", () => {
    const result = projectStyle(model(), "with-fallbacks");
    const fx = result.warnings.filter((w) => w.construct === "layer.effect");
    expect(fx).toHaveLength(1);
    expect(fx[0]).toMatchObject({
      path: "layers.buildings.effect",
      kind: "lossy",
      exportClass: "exports-with-fallback",
    });
    expect(fx[0]!.message).toMatch(/tonal-hatch/);
    const layers = result.style["layers"] as Record<string, unknown>[];
    expect(layers.map((l) => l["id"])).toEqual(["buildings"]);
    expect(JSON.stringify(result.style)).not.toContain('"effect"');
  });

  it("--strict refuses a document with an effect", () => {
    expect(() => projectStyle(model(), "strict")).toThrow(EmitError);
  });

  it("a registered fallback may adjust the static layer", () => {
    registerEffectsHost(
      fakeHost({
        lower: (_effect, layer) => ({
          ...layer,
          paint: { ...(layer["paint"] as object), "fill-extrusion-color": "#000000" },
        }),
      })
    );
    const layers = projectStyle(model(), "with-fallbacks").style["layers"] as Array<{
      paint: Record<string, unknown>;
    }>;
    expect(layers[0]!.paint["fill-extrusion-color"]).toBe("#000000");
  });

  it("a fallback returning null doesn't export: the layer is dropped, still lossy", () => {
    registerEffectsHost(fakeHost({ lower: () => null }));
    const result = projectStyle(model(), "with-fallbacks");
    expect(result.style["layers"]).toEqual([]);
    const fx = result.warnings.find((w) => w.construct === "layer.effect");
    expect(fx?.kind).toBe("lossy");
    expect(fx?.message).toMatch(/declares no static form/);
  });
});
