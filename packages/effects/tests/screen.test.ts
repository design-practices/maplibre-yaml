/**
 * The screen backend's pure parts (ml-3mwb U8): registration, scene
 * validation (what core turns into positioned parse errors), the built-ins'
 * params (R14, R20), shader assembly, ordered dither, placement grouping,
 * the opaque-pass check, and the absence posture (R15) where it is decided
 * synchronously. The GL itself is proven in e2e/effects-screen.spec.ts.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  EffectRegistry,
  z,
  backends,
  registerBuiltins,
  validateEffect,
  validateScene,
  attachScene,
  resolveUniform,
  bloom,
  grain,
  vignette,
  palette,
  edges,
} from "../src/index";
import { buildScreenShader, bayer, SCREEN_PRELUDE } from "../src/backends/screen/shader";
import { padPalette, SCREEN_BUILTINS, PALETTE_MAX } from "../src/backends/screen/builtins";
import { screenUnsupported } from "../src/scene";
import { groupPasses } from "../src/backends/screen/impl";
import { opaqueLayersAbove } from "../src/backends/screen/layer";
import { resetWarnings } from "../src/log";
import type { ScreenEffectDefinition } from "../src/contract";

const screenFx = (over: Partial<ScreenEffectDefinition<{ k: number }>> = {}): ScreenEffectDefinition<{ k: number }> => ({
  type: "test-screen",
  backend: backends.screen,
  params: z.object({ k: z.number().default(1) }).strict(),
  fragment: "vec4 screen_color(ScreenInput s) { return s.color; }",
  ...over,
});

const builtins = () => {
  const r = new EffectRegistry();
  registerBuiltins(r);
  return r;
};

beforeEach(() => resetWarnings());

describe("registering screen effects", () => {
  it("a screen effect registers beside layer effects, in its own lookup", () => {
    const r = new EffectRegistry();
    r.register(screenFx());
    expect(r.has("test-screen")).toBe(true);
    expect(r.getScreen("test-screen")?.type).toBe("test-screen");
    expect(r.get("test-screen")).toBeUndefined();
    expect(r.types()).toEqual([]);
    expect(r.screenTypes()).toEqual(["test-screen"]);
  });

  it("needs screen_color and params; needs no fallback; shares the type namespace", () => {
    const r = new EffectRegistry();
    expect(() => r.register(screenFx({ fragment: "vec4 effect_color(EffectInput i) { return vec4(1.0); }" }))).toThrow(
      /screen_color\(ScreenInput s\)/
    );
    expect(() => r.register(screenFx({ params: undefined as never }))).toThrow(/zod `params`/);
    r.register(screenFx());
    expect(() =>
      r.register({
        type: "test-screen",
        backend: backends.extrusions,
        params: z.object({}),
        fragment: "vec4 effect_color(EffectInput i) { return vec4(1.0); }",
        fallback: (_p, l) => l,
      })
    ).toThrow(/already registered/);
  });

  it("registerBuiltins adds the five screen built-ins (R14), idempotently", () => {
    const r = builtins();
    expect(r.screenTypes()).toEqual(["bloom", "grain", "vignette", "palette", "edges"]);
    expect(r.types()).toEqual(["tonal-hatch", "blueprint"]);
    registerBuiltins(r);
    expect(r.screenTypes()).toHaveLength(5);
    for (const def of SCREEN_BUILTINS) expect(def.backend).toBe(backends.screen);
  });
});

describe("validateScene (core's positioned parse errors, KTD15)", () => {
  const r = builtins();

  it("valid passes give no issues", () => {
    expect(
      validateScene({ screen: [{ type: "bloom", threshold: 0.5 }, { type: "grain", before: "labels" }, { type: "palette", colors: ["#000", "#fff"] }] }, r)
    ).toEqual([]);
  });

  it("an unknown type names the registered screen effects", () => {
    const [issue] = validateScene({ screen: [{ type: "blom" }] }, r);
    expect(issue!.path).toEqual(["screen", 0, "type"]);
    expect(issue!.message).toMatch(/Unknown screen effect "blom"\. Registered screen effects: bloom, grain/);
  });

  it("a layer effect under screen, and a screen effect on a layer, each say where they go", () => {
    expect(validateScene({ screen: [{ type: "tonal-hatch" }] }, r)[0]!.message).toMatch(/is a layer effect/);
    expect(validateEffect({ type: "bloom" }, r)[0]!.message).toMatch(/is a screen effect.*runtime\.screen/);
  });

  it("bad params are issues at the param's path", () => {
    const issues = validateScene({ screen: [{ type: "bloom" }, { type: "vignette", strength: 3, color: "red" }] }, r);
    expect(issues.map((i) => i.path)).toEqual([
      ["screen", 1, "strength"],
      ["screen", 1, "color"],
    ]);
    expect(issues[0]!.message).toMatch(/^vignette: /);
    // strict: an unknown param is an error, not silently ignored
    expect(validateScene({ screen: [{ type: "grain", amout: 0.1 }] }, r)).toHaveLength(1);
    // palette: 2–16 hex colors, dither 0/2/4/8
    expect(validateScene({ screen: [{ type: "palette", colors: ["#000"] }] }, r)).toHaveLength(1);
    expect(validateScene({ screen: [{ type: "palette", colors: Array(17).fill("#000") }] }, r)).toHaveLength(1);
    expect(validateScene({ screen: [{ type: "palette", dither: 3 }] }, r)).toHaveLength(1);
  });
});

describe("the built-ins (R14, R20)", () => {
  it("every built-in parses with defaults and its uniforms resolve", () => {
    for (const def of SCREEN_BUILTINS) {
      const params = def.params.parse({});
      const values = (def.uniforms as (p: unknown) => Record<string, unknown>)(params);
      for (const [name, value] of Object.entries(values)) expect(() => resolveUniform(def.type, name, value as never)).not.toThrow();
    }
  });

  it("no built-in param accepts a URL: every string is a hex color (R20)", () => {
    const url = "https://example.com/evil.png";
    for (const def of SCREEN_BUILTINS) {
      const shape = (def.params as unknown as { shape: Record<string, unknown> }).shape;
      for (const key of Object.keys(shape)) {
        expect(def.params.safeParse({ [key]: url }).success, `${def.type}.${key}`).toBe(false);
        expect(def.params.safeParse({ [key]: [url, url] }).success, `${def.type}.${key} (list)`).toBe(false);
      }
    }
  });

  it("a document can't smuggle shader code into a pass: unknown keys are errors (R20)", () => {
    const r = builtins();
    for (const def of SCREEN_BUILTINS) {
      const issues = validateScene({ screen: [{ type: def.type, fragment: "vec4 screen_color(ScreenInput s) { return vec4(1.0); }" }] }, r);
      expect(issues.map((i) => i.path), def.type).toEqual([["screen", 0]]);
    }
  });

  it("bloom asks for glow; grain is animated unless `animate: false`; the rest are still", () => {
    expect(bloom.glow!(bloom.params.parse({}))).toEqual({ threshold: 0.6, radius: 1.5 });
    const g = grain.animated as (p: unknown) => boolean;
    expect(g(grain.params.parse({}))).toBe(true);
    expect(g(grain.params.parse({ animate: false }))).toBe(false);
    for (const def of [vignette, palette, edges]) expect(def.animated).toBeUndefined();
  });

  it("palette pads to 16 colors and uploads them as a vec3 array", () => {
    expect(padPalette(["#000", "#fff"])).toHaveLength(PALETTE_MAX);
    expect(padPalette(["#000", "#fff"]).slice(-1)).toEqual(["#fff"]);
    const u = resolveUniform("palette", "u_palette", padPalette(["#ff0000", "#00ff00"]));
    expect(u).toMatchObject({ type: "vec3", length: 16 });
    expect(u.value.slice(0, 6)).toEqual([1, 0, 0, 0, 1, 0]);
    expect(() => resolveUniform("palette", "u_palette", ["#ff0000", "nope"])).toThrow(/entry 1/);
  });
});

describe("shader assembly", () => {
  it("wraps screen_color: ScreenInput, the frame sampler, uniforms, #line 1", () => {
    const fs = buildScreenShader(palette.fragment, [resolveUniform("palette", "u_palette", padPalette(["#000", "#fff"]))], false);
    expect(fs.startsWith("#version 300 es")).toBe(true);
    expect(fs).toContain("uniform sampler2D u_fx_frame;");
    expect(fs).toContain("uniform vec3 u_palette[16];");
    expect(fs).toContain(SCREEN_PRELUDE);
    expect(fs).toMatch(/fx_fragColor = screen_color\(s\);[\s\S]*#line 1\n/);
    expect(fs).not.toContain("u_fx_glow");
  });

  it("declares fx_glow only for an effect that asked for glow", () => {
    const fs = buildScreenShader(bloom.fragment, [resolveUniform("bloom", "u_intensity", 1)], true);
    expect(fs).toContain("uniform sampler2D u_fx_glow;");
    expect(fs).toContain("vec3 fx_glow(vec2 uv)");
  });
});

describe("ordered dither (fx_bayer's JS twin)", () => {
  const matrix = (n: 2 | 4 | 8) => Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => bayer(x, y, n) * n * n));

  it("is the textbook 2x2 and 4x4 Bayer matrix (row y, column x)", () => {
    expect(matrix(2)).toEqual([
      [0, 2],
      [3, 1],
    ]);
    expect(matrix(4)).toEqual([
      [0, 8, 2, 10],
      [12, 4, 14, 6],
      [3, 11, 1, 9],
      [15, 7, 13, 5],
    ]);
  });

  it("8x8 uses every threshold once and tiles", () => {
    expect(matrix(8).flat().sort((a, b) => a - b)).toEqual(Array.from({ length: 64 }, (_, i) => i));
    expect(bayer(9, 3, 8)).toBe(bayer(1, 3, 8));
  });
});

describe("placement", () => {
  const spec = (type: string) => ({ type, fragment: "", uniforms: [], glow: null, animated: false });

  it("groups passes by before:, document order within a group; a missing before joins the top with a warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const groups = groupPasses(
      [
        { pass: spec("bloom") },
        { before: "labels", pass: spec("grain") },
        { before: "nope", pass: spec("vignette") },
        { before: "labels", pass: spec("edges") },
      ],
      (id) => id === "labels"
    );
    expect(groups.map((g) => [g.before, g.passes.map((p) => p.type)])).toEqual([
      [undefined, ["bloom", "vignette"]],
      ["labels", ["grain", "edges"]],
    ]);
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual([
      '[effects] screen pass "vignette": before layer "nope" is not in the map; the pass runs over the whole frame.',
    ]);
    warn.mockRestore();
  });

  /** A fake map over a layer list: [id, type, paint]. */
  function fakeMap(layers: Array<[string, string, Record<string, unknown>?]>) {
    return {
      getLayersOrder: () => layers.map(([id]) => id),
      getLayer: (id: string) => {
        const l = layers.find(([i]) => i === id);
        return l ? { type: l[1], is3D: () => l[1] === "fill-extrusion" } : undefined;
      },
      getPaintProperty: (id: string, p: string) => layers.find(([i]) => i === id)?.[2]?.[p],
      getLayoutProperty: () => undefined,
    } as never;
  }

  it("finds the opaque fills and backgrounds above before: and below the first 3D layer (S2)", () => {
    const map = fakeMap([
      ["ground", "background"],
      ["::fx-screen-0", "custom"],
      ["parks", "fill"],
      ["water", "fill", { "fill-opacity": 0.5 }],
      ["haze", "fill", { "fill-color": "rgba(0,0,0,0.3)" }],
      ["zoned", "fill", { "fill-color": ["get", "c"] }],
      ["roads", "line"],
      ["buildings", "fill-extrusion"],
      ["late-fill", "fill"],
      ["labels", "symbol"],
    ]);
    expect(opaqueLayersAbove(map, "::fx-screen-0")).toEqual(["parks"]);
  });

  it("finds none when the pass sits above the first 3D layer, or on top", () => {
    const map = fakeMap([
      ["buildings", "fill-extrusion"],
      ["::fx-screen-0", "custom"],
      ["late-fill", "fill"],
      ["labels", "symbol"],
    ]);
    expect(opaqueLayersAbove(map, "::fx-screen-0")).toEqual([]);
    expect(opaqueLayersAbove(fakeMap([["parks", "fill"], ["::fx-screen-0", "custom"]]), "::fx-screen-0")).toEqual([]);
  });
});

describe("absence decided before the chunk loads (R15, AE4)", () => {
  const map = (version: string, webgl2: boolean) => {
    class FakeGL2 {}
    vi.stubGlobal("WebGL2RenderingContext", FakeGL2);
    return {
      version,
      getCanvas: () => ({ getContext: (type: string) => (type === "webgl2" && webgl2 ? new FakeGL2() : null) }),
    } as never;
  };

  it("names maplibre-gl 4 and a WebGL1 context", () => {
    expect(screenUnsupported(map("4.7.1", true))).toBe("maplibre-gl 5 or later is required (running 4.7.1)");
    expect(screenUnsupported(map("5.24.1", false))).toBe("the map is not rendering with WebGL2");
    expect(screenUnsupported(map("6.23.1", true))).toBeUndefined();
    vi.unstubAllGlobals();
  });

  it("attachScene there: an inert handle and exactly one warning, however many passes", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const handle = attachScene(map("4.7.1", true), { screen: [{ type: "bloom" }, { type: "grain", before: "x" }] }, { registry: builtins() });
    expect(handle.active).toBe(false);
    expect(handle.reason).toMatch(/maplibre-gl 5/);
    expect(handle.screen).toEqual([]);
    const lines = warn.mock.calls.map((c) => String(c[0]));
    expect(lines).toEqual([
      "[effects] screen pass not drawn (maplibre-gl 5 or later is required (running 4.7.1)); the map draws without bloom, grain.",
    ]);
    warn.mockRestore();
    vi.unstubAllGlobals();
  });

  it("an invalid pass is skipped with its own warning; the rest still attach", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const handle = attachScene(map("4.7.1", true), { screen: [{ type: "bloom", threshold: 9 }, { type: "grain" }] }, { registry: builtins() });
    const lines = warn.mock.calls.map((c) => String(c[0]));
    expect(lines[0]).toMatch(/^\[effects\] screen pass 0 \("bloom"\) is not drawn \(threshold: bloom: /);
    expect(lines[1]).toMatch(/the map draws without grain\.$/);
    expect(handle.active).toBe(false);
    warn.mockRestore();
    vi.unstubAllGlobals();
  });
});
