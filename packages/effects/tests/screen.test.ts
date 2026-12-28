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
  attachEffects,
  resolveUniform,
  bloom,
  grain,
  vignette,
  palette,
  edges,
  pixelate,
} from "../src/index";
import { buildScreenShader, bayer, SCREEN_PRELUDE } from "../src/backends/screen/shader";
import { buildFragmentShader } from "../src/glsl";
import { LEGACY_SCREEN_BRIDGE } from "../src/registry";
import { CONTRACT_INPUTS, neutralFor } from "../src/contract-inputs";
import { padPalette, SCREEN_BUILTINS, PALETTE_MAX } from "../src/backends/screen/builtins";
import { screenUnsupported } from "../src/scene";
import { groupPasses, resolvePass, attachScreen } from "../src/backends/screen/impl";
import { sceneBlock } from "../src/backends/shared/block";
import { opaqueLayersAbove, createScreenLayer } from "../src/backends/screen/layer";
import { resetWarnings } from "../src/log";
import type { ScreenEffectDefinition } from "../src/contract";

const screenFx = (over: Partial<ScreenEffectDefinition<{ k: number }>> = {}): ScreenEffectDefinition<{ k: number }> => ({
  type: "test-screen",
  backend: backends.screen,
  params: z.object({ k: z.number().default(1) }).strict(),
  fragment: "vec4 effect_color(EffectInput i) { return i.color; }",
  ...over,
});

/** The deprecated form, `screen_color(ScreenInput s)`. */
const LEGACY = "vec4 screen_color(ScreenInput s) { return s.color; }";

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

  it("needs effect_color and params, as a layer effect does; needs no fallback; shares the type namespace (one path, ml-3mwb.7.10)", () => {
    const r = new EffectRegistry();
    expect(() => r.register(screenFx({ fragment: "vec4 frame_color(vec4 c) { return c; }" }))).toThrow(
      /effect "test-screen"'s fragment must define `vec4 effect_color\(EffectInput i\)`/
    );
    // a layer effect may not use the screen pass's deprecated signature
    expect(() =>
      r.register({ type: "layer-legacy", params: z.object({}), fragment: LEGACY, fallback: (_p, l) => l })
    ).toThrow(/must define `vec4 effect_color\(EffectInput i\)`/);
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

  it("one map: a screen type and a layer type are one registration order, viewed by kind", () => {
    const r = new EffectRegistry();
    r.register(screenFx({ type: "s-one" }));
    r.register({ type: "l-one", params: z.object({}), fragment: "vec4 effect_color(EffectInput i) { return vec4(1.0); }", fallback: (_p, l) => l });
    r.register(screenFx({ type: "s-two" }));
    expect(r.screenTypes()).toEqual(["s-one", "s-two"]);
    expect(r.types()).toEqual(["l-one"]);
    expect(r.getScreen("l-one")).toBeUndefined();
    expect(r.get("s-one")).toBeUndefined();
    expect(() => r.register(screenFx({ type: "l-one" }))).toThrow(/already registered/);
  });

  it("the deprecated screen_color(ScreenInput s) registers behind the bridge, with one warning naming the type", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = new EffectRegistry();
    const def = screenFx({ type: "old-pass", fragment: LEGACY });
    r.register(def);
    const deprecations = warn.mock.calls.map((c) => String(c[0])).filter((m) => /deprecated/.test(m));
    expect(deprecations).toHaveLength(1);
    expect(deprecations[0]).toMatch(/screen effect "old-pass" defines vec4 screen_color\(ScreenInput s\), which is deprecated/);
    // the stored definition reads the contract: the bridge, then the author's source from line 1
    expect(r.getScreen("old-pass")!.fragment).toBe(LEGACY_SCREEN_BRIDGE + LEGACY);
    expect(LEGACY_SCREEN_BRIDGE.endsWith("#line 1\n")).toBe(true);
    expect(def.fragment).toBe(LEGACY);
    // a pass that defines effect_color is not bridged, and does not warn
    r.register(screenFx({ type: "new-pass", fragment: "vec4 effect_color(EffectInput i) { return i.color; } // was screen_color" }));
    expect(r.getScreen("new-pass")!.fragment).not.toContain("ScreenInput");
    expect(warn.mock.calls.filter((c) => /deprecated/.test(String(c[0])))).toHaveLength(1);
    warn.mockRestore();
  });

  it("the bridge fills ScreenInput from i exactly as the screen backend did (s.texel is 1.0 / s.size)", () => {
    expect(LEGACY_SCREEN_BRIDGE).toContain("ScreenInput(i.color, i.frameUv, i.screen, 1.0 / i.frameSize, i.frameSize, i.time)");
    expect(LEGACY_SCREEN_BRIDGE).toContain("struct ScreenInput { vec4 color; vec2 uv; vec2 pixel; vec2 texel; vec2 size; float time; };");
  });

  it("registerBuiltins adds the six screen built-ins (R14, ml-5ya9), idempotently", () => {
    const r = builtins();
    expect(r.screenTypes()).toEqual(["bloom", "grain", "vignette", "palette", "edges", "pixelate"]);
    expect(r.types()).toEqual(["tonal-hatch", "blueprint"]);
    registerBuiltins(r);
    expect(r.screenTypes()).toHaveLength(6);
    for (const def of SCREEN_BUILTINS) expect(def.backend).toBe(backends.screen);
    // they read the contract's struct (ml-3mwb.7.10)
    for (const def of SCREEN_BUILTINS) {
      expect(def.fragment, def.type).toMatch(/\bvec4 effect_color\(EffectInput i\)/);
      expect(def.fragment, def.type).not.toMatch(/screen_color|ScreenInput|\bs\./);
    }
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
      const values = (def.uniforms as ((p: unknown) => Record<string, unknown>) | undefined)?.(params) ?? {};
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
  it("wraps effect_color: the contract's EffectInput, the frame sampler, uniforms, #line 1", () => {
    const fs = buildScreenShader(palette.fragment, [resolveUniform("palette", "u_palette", padPalette(["#000", "#fff"]))], false);
    expect(fs.startsWith("#version 300 es")).toBe(true);
    expect(fs).toContain("uniform sampler2D u_fx_frame;");
    expect(fs).toContain("uniform vec3 u_palette[16];");
    expect(fs).toContain(SCREEN_PRELUDE);
    expect(fs).toContain("struct EffectInput {");
    expect(fs).not.toContain("ScreenInput");
    expect(fs).toMatch(/fx_fragColor = effect_color\(i\);[\s\S]*#line 1\n/);
    expect(fs).not.toContain("u_fx_glow");
    // fx_hash once: the contract's prelude has it, the frame's no longer repeats it
    expect(fs.match(/float fx_hash\(/g)).toHaveLength(1);
  });

  it("is the shared assembly: the same struct and helpers as a layer effect, every layer input at its frame neutral value", () => {
    const body = "vec4 effect_color(EffectInput i) { return vec4(i.uv, i.edge, 1.0); }";
    const fs = buildScreenShader(body, [], false);
    const layer = buildFragmentShader(body, [], []);
    const struct = (src: string) => src.slice(src.indexOf("struct EffectInput {"), src.indexOf("out vec4 fx_fragColor;"));
    // the frame's prelude adds its helpers after the contract's
    expect(struct(fs).startsWith(struct(layer).trimEnd())).toBe(true);
    const live: Record<string, string> = {
      screen: "fx_p / max(u_fx_block, 1.0)",
      time: "u_fx_time",
      block: "max(u_fx_block, 1.0)",
      color: "fx_c",
      frameUv: "fx_uv",
      frameSize: "u_fx_size / max(u_fx_block, 1.0)",
    };
    for (const [, name] of CONTRACT_INPUTS) {
      expect(fs, name).toContain(`  i.${name} = ${live[name] ?? neutralFor(name, "frame")};\n`);
    }
  });

  it("a bridged legacy pass compiles to the shared assembly plus ScreenInput and the bridge, its source at #line 1", () => {
    const r = new EffectRegistry();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    r.register(screenFx({ type: "old-pass", fragment: LEGACY }));
    const fs = buildScreenShader(r.getScreen("old-pass")!.fragment, [], false);
    expect(fs).toMatch(/fx_fragColor = effect_color\(i\);[\s\S]*#line 1\nstruct ScreenInput[\s\S]*#line 1\nvec4 screen_color\(ScreenInput s\)/);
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

// ---------------------------------------------------------------- review fixes

/** A WebGL2 stand-in: every method a no-op, constants distinct, textures and formats recorded. */
function fakeGl(opts: { alpha?: boolean; copyError?: boolean; samples?: number } = {}) {
  const consts = new Map<string, number>();
  const k = (name: string) => {
    if (!consts.has(name)) consts.set(name, 0x1000 + consts.size);
    return consts.get(name)!;
  };
  const log = {
    textures: 0,
    formats: [] as number[],
    deleted: 0,
    /** texStorage2D sizes, [w, h]. */
    sizes: [] as Array<[number, number]>,
    copies: 0,
    /** blitFramebuffer rectangles: [srcW, srcH, dstW, dstH]. */
    blits: [] as number[][],
    /** viewport at each drawArrays. */
    drawViewports: [] as Array<[number, number]>,
    /** u_fx_size and u_fx_pixel_scale at each drawArrays. */
    uniforms: [] as Array<Record<string, number[]>>,
  };
  let viewport: [number, number] = [100, 80];
  let current: Record<string, number[]> = {};
  let pendingError = 0;
  const impl: Record<string, unknown> = {
    drawingBufferWidth: 100,
    drawingBufferHeight: 80,
    isContextLost: () => false,
    getContextAttributes: () => ({ alpha: opts.alpha ?? true }),
    getShaderParameter: () => true,
    getProgramParameter: () => true,
    checkFramebufferStatus: () => k("FRAMEBUFFER_COMPLETE"),
    getParameter: (p: number) => (p === k("VIEWPORT") ? new Int32Array([0, 0, 100, 80]) : p === k("SAMPLES") ? (opts.samples ?? 0) : null),
    viewport: (_x: number, _y: number, w: number, h: number) => void (viewport = [w, h]),
    drawArrays: () => {
      log.drawViewports.push(viewport);
      log.uniforms.push(current);
      current = { ...current };
    },
    uniform2f: (loc: { name?: string } | null, a: number, b: number) => {
      if (loc?.name) current[loc.name] = [a, b];
    },
    uniform1f: (loc: { name?: string } | null, a: number) => {
      if (loc?.name) current[loc.name] = [a];
    },
    blitFramebuffer: (_x0: number, _y0: number, x1: number, y1: number, _x2: number, _y2: number, x3: number, y3: number) =>
      void log.blits.push([x1, y1, x3, y3]),
    getError: () => {
      const e = pendingError;
      pendingError = 0;
      return e || k("NO_ERROR");
    },
    createTexture: () => ({ texture: ++log.textures }),
    deleteTexture: () => void log.deleted++,
    texStorage2D: (_t: number, _l: number, format: number, w: number, h: number) => {
      log.formats.push(format);
      log.sizes.push([w, h]);
    },
    copyTexSubImage2D: () => {
      log.copies++;
      if (opts.copyError) pendingError = k("INVALID_OPERATION");
    },
    getUniformLocation: (_p: unknown, name: string) => ({ name }),
    createShader: () => ({}),
    createProgram: () => ({}),
    createFramebuffer: () => ({}),
    createVertexArray: () => ({}),
  };
  const gl = new Proxy(impl, {
    get(target, name: string) {
      if (name in target) return target[name];
      if (/^[A-Z0-9_]+$/.test(name)) return k(name);
      return () => undefined;
    },
  });
  return { gl: gl as unknown as WebGL2RenderingContext, log, k };
}

/** The page's WebGL2RenderingContext, stubbed when the test has none. */
function webgl2(): new () => unknown {
  const g = globalThis as { WebGL2RenderingContext?: new () => unknown };
  if (!g.WebGL2RenderingContext) vi.stubGlobal("WebGL2RenderingContext", class {});
  return g.WebGL2RenderingContext!;
}

/** A map stand-in for the screen layer: a layer list, events, custom layers rendered on demand. */
function fakeScreenMap(gl: WebGL2RenderingContext, ids: string[] = ["ground", "labels"], pixelRatio?: number) {
  const handlers = new Map<string, Set<(...a: unknown[]) => void>>();
  const custom = new Map<string, { render: (gl: unknown, args: unknown) => void; onAdd?: (m: unknown, gl: unknown) => void; onRemove?: () => void }>();
  const order = [...ids];
  const GL2 = webgl2();
  const map = {
    version: "6.12.0",
    zoom: 14,
    getZoom: () => map.zoom,
    ...(pixelRatio !== undefined ? { getPixelRatio: () => pixelRatio } : {}),
    isStyleLoaded: () => true,
    triggerRepaint: () => {},
    getContainer: () => ({}),
    // a WebGL2 canvas, so the shared guard (backends/shared/guard.ts) lets the layer start
    getCanvas: () => ({ getContext: (t: string) => (t === "webgl2" ? Object.create(GL2.prototype) : null) }),
    getLayersOrder: () => [...order],
    getLayer: (id: string) => (order.includes(id) ? { type: custom.has(id) ? "custom" : "symbol" } : undefined),
    getPaintProperty: () => undefined,
    getLayoutProperty: () => undefined,
    addLayer(layer: { id: string; render: never; onAdd?: never }, before?: string) {
      custom.set(layer.id, layer as never);
      const at = before ? order.indexOf(before) : -1;
      if (at >= 0) order.splice(at, 0, layer.id);
      else order.push(layer.id);
      (layer as { onAdd?: (m: unknown, g: unknown) => void }).onAdd?.(map, gl);
    },
    moveLayer(id: string, before?: string) {
      order.splice(order.indexOf(id), 1);
      const at = before ? order.indexOf(before) : -1;
      if (at >= 0) order.splice(at, 0, id);
      else order.push(id);
    },
    removeLayer(id: string) {
      order.splice(order.indexOf(id), 1);
      custom.get(id)?.onRemove?.();
      custom.delete(id);
    },
    on(e: string, fn: (...a: unknown[]) => void) {
      if (!handlers.has(e)) handlers.set(e, new Set());
      handlers.get(e)!.add(fn);
    },
    off(e: string, fn: (...a: unknown[]) => void) {
      handlers.get(e)?.delete(fn);
    },
    once(e: string, fn: (...a: unknown[]) => void) {
      const once = (...a: unknown[]) => {
        map.off(e, once);
        fn(...a);
      };
      map.on(e, once);
    },
    fire(e: string) {
      for (const fn of [...(handlers.get(e) ?? [])]) fn();
    },
    /** Draw a frame: every custom layer's render, in order. */
    frame() {
      for (const id of order) custom.get(id)?.render(gl, { shaderData: {} });
    },
    /** MapLibre on restore: a rebuilt style without custom layers. */
    dropCustom() {
      for (const id of [...custom.keys()]) {
        order.splice(order.indexOf(id), 1);
        custom.delete(id);
      }
    },
  };
  return map;
}

const passSpec = (type: string, glow = false, block = 0) => ({
  type,
  fragment: "vec4 effect_color(EffectInput i) { return i.color; }",
  uniforms: [] as ResolvedUniformT[],
  glow: glow ? { threshold: 0.6, radius: 1.5 } : null,
  animated: false,
  block,
});
type ResolvedUniformT = ReturnType<typeof resolveUniform>;

describe("blocks and params that follow the zoom (ml-5ya9)", () => {
  it("a pass that declares a block puts it and the passes after it on the block grid, in frame pixels", () => {
    for (const [ratio, expected] of [
      [1, [1, 3, 3]],
      [2, [1, 6, 6]],
      // DPR 3: the passes run at DPR 2 (67/100 of the buffer): 3 CSS px → round(3 × 3 × 0.67) = 6
      [3, [1, 6, 6]],
    ] as const) {
      const { gl, log } = fakeGl();
      const map = fakeScreenMap(gl, undefined, ratio);
      createScreenLayer(map as never, { id: `::fx-screen-blk${ratio}`, passes: [passSpec("x"), passSpec("pixelate", false, 3), passSpec("palette")] }, vi.fn());
      map.frame();
      expect(log.uniforms.map((u) => u["u_fx_block"]![0])).toEqual(expected);
    }
  });

  it("a dynamic pass is re-resolved at the map's zoom each frame: uniforms, glow and block", () => {
    const r = builtins();
    const resolved = resolvePass(
      { type: "pixelate", size: ["interpolate", ["linear"], ["zoom"], 12, 1, 13, 2] },
      0,
      r,
      12
    )!;
    expect(resolved.pass.block).toBe(1);
    expect(resolved.pass.at).toBeTypeOf("function");
    const bloomed = resolvePass({ type: "bloom", intensity: ["step", ["zoom"], 0.5, 15, 2], threshold: ["step", ["zoom"], 0.5, 15, 0.8] }, 1, r, 14)!;
    expect(bloomed.pass.usesGlow).toBe(true);
    const { gl, log } = fakeGl();
    const map = fakeScreenMap(gl);
    const layer = createScreenLayer(map as never, { id: "::fx-screen-zoom", passes: [resolved.pass, bloomed.pass] }, vi.fn());
    map.zoom = 12;
    map.frame();
    map.zoom = 16;
    map.frame();
    // per frame: pixelate, bloom's bright pass and two blurs, bloom
    expect(log.uniforms).toHaveLength(10);
    const passDraws = [0, 4, 5, 9].map((k) => log.uniforms[k]!);
    expect(passDraws.map((u) => u["u_fx_block"]![0])).toEqual([1, 1, 2, 2]);
    expect([passDraws[1]!["u_intensity"]![0], passDraws[3]!["u_intensity"]![0]]).toEqual([0.5, 2]);
    // bloom's bright pass reads the threshold of its frame
    expect([log.uniforms[1]!["u_fx_threshold"]![0], log.uniforms[6]!["u_fx_threshold"]![0]]).toEqual([0.5, 0.8]);
    expect(layer.blockAt(12)).toBe(1);
    expect(layer.blockAt(12.5)).toBe(1.5);
    expect(layer.blockAt(20)).toBe(2);
  });

  it("a static pass has no per-frame hook", () => {
    const resolved = resolvePass({ type: "pixelate", size: 2 }, 0, builtins(), 12)!;
    expect(resolved.pass.at).toBeUndefined();
    expect(resolved.pass.block).toBe(2);
    expect(resolvePass({ type: "vignette" }, 0, builtins(), 12)!.pass.block).toBe(0);
  });

  it("layer effects read the scene's block in drawing-buffer pixels, at the zoom they draw at", async () => {
    const { gl } = fakeGl();
    const map = fakeScreenMap(gl, undefined, 2);
    expect(sceneBlock(map as never)).toBe(1);
    const attachment = attachScreen(
      map as never,
      [{ block: { type: "pixelate", size: ["interpolate", ["linear"], ["zoom"], 12, 1, 13, 2] }, index: 0 }],
      builtins(),
      vi.fn()
    );
    await attachment.ready();
    map.zoom = 12;
    expect(sceneBlock(map as never)).toBe(2);
    map.zoom = 12.5;
    expect(sceneBlock(map as never)).toBe(3);
    map.zoom = 14;
    expect(sceneBlock(map as never)).toBe(4);
    attachment.detach();
    expect(sceneBlock(map as never)).toBe(1);
  });

  it("the pixelate built-in returns the frame as the block grid hands it: one colour per block", () => {
    expect(pixelate.block!(pixelate.params.parse({ size: 3 }))).toBe(3);
    expect(pixelate.fragment).toMatch(/return i\.color;/);
    const src = buildScreenShader(pixelate.fragment, [], false);
    expect(src).toContain("uniform float u_fx_block;");
    expect(src).toContain("texelFetch(u_fx_frame, ivec2(fx_at), 0)");
  });
});

describe("one target pool per GL context (P2: resource exhaustion)", () => {
  it("two placements with two passes each, glow on both, allocate one full-res pair and one quarter-res pair", () => {
    const { gl, log } = fakeGl();
    const map = fakeScreenMap(gl);
    const onAbsent = vi.fn();
    const top = createScreenLayer(map as never, { id: "::fx-screen-a", passes: [passSpec("bloom", true), passSpec("x")] }, onAbsent);
    const below = createScreenLayer(map as never, { id: "::fx-screen-b", before: "labels", passes: [passSpec("bloom", true), passSpec("y")] }, onAbsent);
    map.frame();
    map.frame();
    expect(onAbsent).not.toHaveBeenCalled();
    expect(top.stats.frames).toBe(2);
    expect(below.stats.frames).toBe(2);
    expect(log.textures, "2 full-res + 2 quarter-res, shared").toBe(4);
    // the pool outlives one placement and is freed with the last
    below.detach();
    expect(log.deleted).toBe(0);
    top.detach();
    expect(log.deleted).toBe(4);
  });
});

describe("frame targets on high-DPR screens (ml-06fe: a phone's shared JS+GPU budget)", () => {
  it("at DPR 3 the frame is copied down to DPR 2 with one scaled blit, the passes run there, and the last draws the full frame", () => {
    const { gl, log } = fakeGl();
    const map = fakeScreenMap(gl, undefined, 3);
    const onAbsent = vi.fn();
    const layer = createScreenLayer(map as never, { id: "::fx-screen-dpr3", passes: [passSpec("x"), passSpec("y")] }, onAbsent);
    map.frame();
    expect(onAbsent).not.toHaveBeenCalled();
    // 100×80 drawing buffer at DPR 3 → targets at 2/3: 67×53
    expect(log.sizes).toEqual([[67, 53], [67, 53]]);
    expect(log.copies, "no unscaled copy").toBe(0);
    expect(log.blits).toEqual([[100, 80, 67, 53]]);
    expect(log.drawViewports).toEqual([[67, 53], [100, 80]]);
    // every pass sees the frame at its internal size; the last maps its pixels onto that grid
    expect(log.uniforms.map((u) => u["u_fx_size"])).toEqual([[67, 53], [67, 53]]);
    expect(log.uniforms[0]!["u_fx_pixel_scale"]).toEqual([1, 1]);
    expect(log.uniforms[1]!["u_fx_pixel_scale"]![0]).toBeCloseTo(0.67, 5);
    expect(log.uniforms[1]!["u_fx_pixel_scale"]![1]).toBeCloseTo(53 / 80, 5);
    expect([layer.stats.targetWidth, layer.stats.targetHeight]).toEqual([67, 53]);
    expect([layer.stats.width, layer.stats.height]).toEqual([100, 80]);
  });

  it("at DPR 2 and below nothing changes: full-size targets, one exact copy, no blit", () => {
    for (const ratio of [1, 2]) {
      const { gl, log } = fakeGl();
      const map = fakeScreenMap(gl, undefined, ratio);
      createScreenLayer(map as never, { id: `::fx-screen-dpr${ratio}`, passes: [passSpec("x"), passSpec("y")] }, vi.fn());
      map.frame();
      expect(log.sizes).toEqual([[100, 80], [100, 80]]);
      expect(log.copies).toBe(1);
      expect(log.blits).toEqual([]);
      expect(log.uniforms.map((u) => u["u_fx_pixel_scale"])).toEqual([[1, 1], [1, 1]]);
    }
  });

  it("an antialiased drawing buffer can't be blitted to another size: full-size targets and the exact copy", () => {
    const { gl, log } = fakeGl({ samples: 4 });
    const map = fakeScreenMap(gl, undefined, 3);
    createScreenLayer(map as never, { id: "::fx-screen-msaa", passes: [passSpec("x")] }, vi.fn());
    map.frame();
    expect(log.sizes).toEqual([[100, 80]]);
    expect(log.copies).toBe(1);
    expect(log.blits).toEqual([]);
  });

  it("glow's quarter-resolution pair follows the internal size", () => {
    const { gl, log } = fakeGl();
    const map = fakeScreenMap(gl, undefined, 3);
    createScreenLayer(map as never, { id: "::fx-screen-glow3", passes: [passSpec("bloom", true)] }, vi.fn());
    map.frame();
    expect(log.sizes).toEqual([[67, 53], [17, 14], [17, 14]]);
  });

  it("the shader maps gl_FragCoord onto the internal grid (i.screen)", () => {
    const src = buildScreenShader("vec4 effect_color(EffectInput i) { return i.color; }", [], false);
    expect(src).toContain("uniform vec2 u_fx_pixel_scale;");
    expect(src).toContain("vec2 fx_p = gl_FragCoord.xy * u_fx_pixel_scale;");
    expect(src).toContain("i.screen = fx_p / max(u_fx_block, 1.0);");
  });
});

describe("context restore cannot loop (P2)", () => {
  it("a loss again soon after a restore declares absence once and stays off", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { gl } = fakeGl();
    const map = fakeScreenMap(gl);
    const onAbsent = vi.fn();
    let now = 1000;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    const layer = createScreenLayer(map as never, { id: "::fx-screen-c", passes: [passSpec("x")] }, onAbsent);
    map.frame();
    // first loss + restore: back on
    map.fire("webglcontextlost");
    map.dropCustom();
    now += 50;
    map.fire("webglcontextrestored");
    expect(map.getLayersOrder()).toContain("::fx-screen-c");
    map.frame();
    expect(layer.status).toBe("active");
    // lost again 2 s after the restore: the pass is the likely cause; off, once
    now += 2000;
    map.fire("webglcontextlost");
    map.dropCustom();
    map.fire("webglcontextrestored");
    expect(layer.status).toBe("absent");
    expect(onAbsent).toHaveBeenCalledTimes(1);
    expect(onAbsent.mock.calls[0]![0]).toMatch(/context was lost again/);
    expect(map.getLayersOrder()).not.toContain("::fx-screen-c");
    map.fire("webglcontextlost");
    map.fire("webglcontextrestored");
    expect(onAbsent).toHaveBeenCalledTimes(1);
    clock.mockRestore();
    vi.restoreAllMocks();
  });

  it("a loss long after a restore is an ordinary loss: it comes back again", () => {
    const { gl } = fakeGl();
    const map = fakeScreenMap(gl);
    let now = 1000;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    const layer = createScreenLayer(map as never, { id: "::fx-screen-d", passes: [passSpec("x")] }, vi.fn());
    for (let i = 0; i < 3; i++) {
      map.fire("webglcontextlost");
      map.dropCustom();
      map.fire("webglcontextrestored");
      map.frame();
      now += 60_000;
    }
    expect(layer.status).toBe("active");
    expect(map.getLayersOrder()).toContain("::fx-screen-d");
    clock.mockRestore();
  });
});

describe("alpha: false canvases (P2)", () => {
  it("an RGB drawing buffer gets RGB8 frame targets (copyTexSubImage2D can't fill RGBA8 from RGB)", () => {
    const { gl, log, k } = fakeGl({ alpha: false });
    const map = fakeScreenMap(gl);
    const onAbsent = vi.fn();
    createScreenLayer(map as never, { id: "::fx-screen-e", passes: [passSpec("x"), passSpec("y")] }, onAbsent);
    map.frame();
    expect(log.formats).toEqual([k("RGB8"), k("RGB8")]);
    expect(onAbsent).not.toHaveBeenCalled();
  });

  it("an RGBA drawing buffer keeps RGBA8", () => {
    const { gl, log, k } = fakeGl();
    const map = fakeScreenMap(gl);
    createScreenLayer(map as never, { id: "::fx-screen-f", passes: [passSpec("x"), passSpec("y")] }, vi.fn());
    map.frame();
    expect(log.formats).toEqual([k("RGBA8"), k("RGBA8")]);
  });

  it("a first copy that raises a GL error declares absence with the standard reason", async () => {
    const { gl } = fakeGl({ copyError: true });
    const map = fakeScreenMap(gl);
    const onAbsent = vi.fn();
    const layer = createScreenLayer(map as never, { id: "::fx-screen-g", passes: [passSpec("x")] }, onAbsent);
    map.frame();
    await new Promise((r) => setTimeout(r, 0));
    expect(layer.status).toBe("absent");
    expect(onAbsent.mock.calls[0]![0]).toMatch(/could not copy the drawn frame/);
  });
});

describe("caps and third-party definitions (P3)", () => {
  const liveMap = () => {
    class FakeGL2 {}
    vi.stubGlobal("WebGL2RenderingContext", FakeGL2);
    const { gl } = fakeGl();
    const map = fakeScreenMap(gl);
    map.getCanvas = () => ({ getContext: (t: string) => (t === "webgl2" ? new FakeGL2() : null) }) as never;
    return map;
  };

  it("a definition whose glow() throws: that pass is not drawn, with a warning; no rejection; inactive when nothing is left", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = new EffectRegistry();
    r.register(screenFx({ type: "glowy", glow: () => { throw new Error("boom"); } }));
    r.register(screenFx({ type: "moving", animated: () => { throw new Error("bang"); } }));
    const handle = attachScene(liveMap() as never, { screen: [{ type: "glowy" }, { type: "moving" }] }, { registry: r });
    await expect(handle.ready()).resolves.toBeUndefined();
    const lines = warn.mock.calls.map((c) => String(c[0]));
    expect(lines).toContain('[effects] screen pass 0 ("glowy") is not drawn (boom).');
    expect(lines).toContain('[effects] screen pass 1 ("moving") is not drawn (bang).');
    expect(handle.active, "every pass was dropped").toBe(false);
    expect(handle.reason).toMatch(/no screen pass could be drawn/);
    warn.mockRestore();
    vi.unstubAllGlobals();
  });

  it("attachScene draws at most 8 passes and 3 distinct before: layers, and says what it dropped", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = new EffectRegistry();
    r.register(screenFx());
    const map = liveMap();
    const many = attachScene(map as never, { screen: Array.from({ length: 10 }, () => ({ type: "test-screen" })) }, { registry: r });
    await many.ready();
    expect(many.screen.flatMap((l) => l.types)).toHaveLength(8);
    expect(warn.mock.calls.map((c) => String(c[0]))).toContain(
      "[effects] screen passes 8–9 are not drawn: at most 8 screen passes run over a frame."
    );
    many.detach();
    const placed = attachScene(
      map as never,
      { screen: ["ground", "labels", "a", "b"].map((before) => ({ type: "test-screen", before })) },
      { registry: r }
    );
    await placed.ready();
    expect(warn.mock.calls.map((c) => String(c[0]))).toContain(
      '[effects] screen pass 3 ("test-screen") is not drawn: at most 3 distinct before: layers ("b" would be a fourth).'
    );
    placed.detach();
    warn.mockRestore();
    vi.unstubAllGlobals();
  });

  it("a fill whose own effect draws it is not reported as processed by a pass below it, though its effect has not hidden it yet", async () => {
    // A fill layer effect hides its static layer once its backend chunk has
    // loaded, and draws in the layer's slot (a custom layer, in order). A
    // screen pass that installs first must not count the still-visible
    // static fill as an opaque layer MapLibre will draw before the pass.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = new EffectRegistry();
    r.register(screenFx());
    const pending = { active: false, reason: undefined, ready: () => new Promise<void>(() => {}), detach() {} };
    r.register({
      type: "test-fill",
      description: "a fill effect still loading",
      backend: { name: "fills", attach: () => pending } as never,
      params: z.object({}).strict(),
      fallback: (_p: unknown, layer: unknown) => layer,
      fragment: "vec4 effect_color(EffectInput i) { return vec4(1.0); }",
    } as never);
    const map = liveMap();
    const base = map.getLayer;
    map.getLayer = (id: string) => (id === "parks" || id === "lawns" ? { type: "fill" } : base(id)) as never;
    map.getPaintProperty = ((id: string, p: string) => (p === "fill-color" && (id === "parks" || id === "lawns") ? "#00ff00" : undefined)) as never;
    map.addLayer({ id: "parks" } as never, "labels");
    map.addLayer({ id: "lawns" } as never, "labels");
    const fx = attachEffects(map as never, [{ layerId: "parks", effect: { type: "test-fill" } }], {}, r);
    const scene = attachScene(map as never, { screen: [{ type: "test-screen", before: "parks" }] }, { registry: r });
    await scene.ready();
    // lawns has no effect: MapLibre's opaque pass draws it before the screen pass, as warned
    expect(scene.screen[0]!.opaqueAbove).toEqual(["lawns"]);
    const lines = warn.mock.calls.map((c) => String(c[0])).filter((l) => /opaque fill/.test(l));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^\[effects\] screen pass before "parks": "lawns" is an opaque fill/);
    scene.detach();
    fx.detach();
    warn.mockRestore();
    vi.unstubAllGlobals();
  });

  it("a colour-list uniform takes at most 64 colours", () => {
    expect(() => resolveUniform("x", "u_list", Array(64).fill("#fff"))).not.toThrow();
    expect(() => resolveUniform("x", "u_list", Array(65).fill("#fff"))).toThrow(/at most 64 colors/);
  });

  it("bloom's threshold stays below 1 (smoothstep(1, 1, l) is undefined) and its radius at most 3", () => {
    expect(bloom.params.safeParse({ threshold: 0.99 }).success).toBe(true);
    expect(bloom.params.safeParse({ threshold: 1 }).success).toBe(false);
    expect(bloom.params.safeParse({ radius: 3 }).success).toBe(true);
    expect(bloom.params.safeParse({ radius: 3.5 }).success).toBe(false);
  });

  it("an #rrggbbaa / #rgba color with alpha < 1 is translucent: no opaque-pass warning for it", () => {
    const map = {
      getLayersOrder: () => ["::fx-screen-0", "a", "b", "c", "d", "e"],
      getLayer: (id: string) => ({ type: id.startsWith("::") ? "custom" : "fill" }),
      getPaintProperty: (id: string, p: string) =>
        p === "fill-color" ? ({ a: "#00000080", b: "#0008", c: "#000000ff", d: "#000f", e: "#000" } as Record<string, string>)[id] : undefined,
      getLayoutProperty: () => undefined,
    };
    expect(opaqueLayersAbove(map as never, "::fx-screen-0")).toEqual(["c", "d", "e"]);
  });
});
