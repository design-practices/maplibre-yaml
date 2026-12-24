/**
 * @file The experimental `screen:` / `runtime.screen` key in core (ml-3mwb U8)
 *
 * @description
 * Core owns the key's schema, its model slot and its emit report (dropped,
 * lossy: R15); the effects package draws it through the host's optional
 * scene methods (KTD15). Everything here runs against a fake host.
 */

import { describe, it, expect, afterEach } from "vitest";
import { YAMLParser } from "../../src/parser";
import { toModel } from "../../src/model";
import { denormalizeOptions } from "../../src/model/normalize";
import { projectStyle, EmitError } from "../../src/emitter/project";
import { exportClasses } from "../../src/export/registrations";
import {
  registerEffectsHost,
  resetEffectsHostForTests,
  type EffectsHost,
  type EffectScene,
} from "../../src/effects-host";

const V1 = `type: map
id: fx
config:
  center: [-74.01, 40.70]
  zoom: 15
  mapStyle: "https://example.com/style.json"
layers:
  - id: ground
    type: background
    paint: { background-color: "#101010" }
screen:
  - type: bloom
    threshold: 0.6
  - type: grain
    amount: 0.08
    before: ground
`;

const V2 = `version: 2
type: map
id: fx
style:
  center: [-74.01, 40.70]
  zoom: 15
  basemap: "https://example.com/style.json"
  layers:
    - id: ground
      type: background
      paint: { background-color: "#101010" }
runtime:
  screen:
    - type: bloom
      threshold: 0.6
    - type: grain
      amount: 0.08
      before: ground
`;

/** bloom takes threshold in [0, 1]; grain takes amount. */
function fakeHost(overrides: Partial<EffectsHost> = {}): EffectsHost {
  return {
    apiVersion: 1,
    types: () => ["bloom", "grain"],
    validate: () => [],
    attach: () => ({ detach() {} }),
    lower: (_e, layer) => layer,
    validateScene(scene: EffectScene) {
      const issues: { path: (string | number)[]; message: string }[] = [];
      (scene.screen ?? []).forEach((pass, i) => {
        if (pass.type !== "bloom" && pass.type !== "grain") {
          issues.push({ path: ["screen", i, "type"], message: `Unknown screen effect "${pass.type}"` });
        }
        const t = pass["threshold"];
        if (t !== undefined && (typeof t !== "number" || t < 0 || t > 1)) {
          issues.push({ path: ["screen", i, "threshold"], message: "threshold must be a number in [0, 1]" });
        }
      });
      return issues;
    },
    attachScene: () => ({ detach() {} }),
    ...overrides,
  };
}

afterEach(() => resetEffectsHostForTests());

describe("screen: schema (v1 root, v2 runtime.screen)", () => {
  it("parses v1 `screen:` into the model's runtime half, in order", () => {
    const result = YAMLParser.safeParseMapBlock(V1);
    expect(result.success, JSON.stringify(result.errors)).toBe(true);
    const model = toModel(result.data as never);
    expect(model.runtime.screen).toEqual([
      { type: "bloom", threshold: 0.6 },
      { type: "grain", amount: 0.08, before: "ground" },
    ]);
    // carried to the renderer so a live update that changes it re-attaches
    expect(denormalizeOptions(model).screen).toEqual(model.runtime.screen);
  });

  it("v2 `runtime.screen` normalizes to the same model as v1", () => {
    const v1 = YAMLParser.safeParseMapBlock(V1);
    const v2 = YAMLParser.safeParseMapBlock(V2);
    expect(v2.success, JSON.stringify(v2.errors)).toBe(true);
    expect(toModel(v2.data as never).runtime.screen).toEqual(toModel(v1.data as never).runtime.screen);
  });

  it("an empty list normalizes away (zero passes lose nothing on emit)", () => {
    const result = YAMLParser.safeParseMapBlock(V1.replace(/screen:[\s\S]*$/, "screen: []\n"));
    expect(result.success).toBe(true);
    expect(toModel(result.data as never).runtime).not.toHaveProperty("screen");
  });

  it("without the effects package: one unimplemented warning, params are not unknown keys", () => {
    for (const doc of [V1, V2]) {
      const result = YAMLParser.safeParseMapBlock(doc);
      expect(result.success).toBe(true);
      const notes = result.warnings.filter((w) => w.kind === "unimplemented");
      expect(notes, JSON.stringify(result.warnings)).toHaveLength(1);
      expect(notes[0]!.message).toMatch(/Screen passes are not loaded/);
      expect(result.warnings.some((w) => /Unknown key/.test(w.message))).toBe(false);
    }
  });

  it("a host without the scene methods (an older effects package) parses the passes as open objects", () => {
    const { validateScene: _v, attachScene: _a, ...old } = fakeHost();
    registerEffectsHost(old as EffectsHost);
    const result = YAMLParser.safeParseMapBlock(V1.replace("type: bloom", "type: anything"));
    expect(result.success).toBe(true);
    // <ml-map> says the package is too old when it attaches (ml-map-effects.test.ts)
    expect(result.warnings.filter((w) => w.kind === "unimplemented")).toEqual([]);
  });

  it("with a host: an unknown type and a bad param are positioned errors", () => {
    registerEffectsHost(fakeHost());
    expect(YAMLParser.safeParseMapBlock(V1).success).toBe(true);
    expect(YAMLParser.safeParseMapBlock(V1).warnings.some((w) => w.kind === "unimplemented")).toBe(false);

    const unknown = YAMLParser.safeParseMapBlock(V1.replace("type: bloom", "type: blom"));
    expect(unknown.success).toBe(false);
    const e1 = unknown.errors.find((e) => e.path.endsWith("screen.0.type"));
    expect(e1, JSON.stringify(unknown.errors)).toBeDefined();
    expect(e1!.message).toMatch(/Unknown screen effect "blom"/);
    expect(e1!.line).toBe(12);

    const bad = YAMLParser.safeParseMapBlock(V2.replace("threshold: 0.6", "threshold: 3"));
    expect(bad.success).toBe(false);
    const e2 = bad.errors.find((e) => e.path.endsWith("screen.0.threshold"));
    expect(e2, JSON.stringify(bad.errors)).toBeDefined();
    expect(e2!.line).toBe(15);
  });

  it("a pass needs a type, and before is a layer id string", () => {
    expect(YAMLParser.safeParseMapBlock(V1.replace("  - type: bloom\n    threshold: 0.6\n", "  - threshold: 0.6\n")).success).toBe(false);
    expect(YAMLParser.safeParseMapBlock(V1.replace("before: ground", "before: 3")).success).toBe(false);
  });
});

describe("emit: screen is dropped, lossy (R15)", () => {
  const model = () => toModel(YAMLParser.safeParseMapBlock(V1).data as never);

  it("--with-fallbacks: one lossy warning naming the passes; nothing reaches the style", () => {
    const result = projectStyle(model(), "with-fallbacks");
    const fx = result.warnings.filter((w) => w.construct === "screen");
    expect(fx).toHaveLength(1);
    expect(fx[0]).toMatchObject({ path: "screen", kind: "lossy", exportClass: "no-export" });
    expect(fx[0]!.message).toMatch(/screen \(bloom, grain\)/);
    expect(JSON.stringify(result.style)).not.toMatch(/bloom|grain/);
  });

  it("--strict refuses a document with screen passes", () => {
    expect(() => projectStyle(model(), "strict")).toThrow(EmitError);
  });

  it("is a registered export class (the docs table and closed-world registry)", () => {
    expect(exportClasses.get("screen")?.class).toBe("no-export");
  });
});
