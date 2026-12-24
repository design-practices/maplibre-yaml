/**
 * Ground shadows (ml-3mwb U7, R9–R12, KTD4): the shadow vector and its
 * low-sun clamp and fade, the scene block's validation, and the shadow
 * layer's lifecycle on a fake map (placement directly below the lowest
 * casting layer, installed at opacity 0 too, shadow-only casters from
 * `layers:`, no draws below the horizon, context loss, a framebuffer that
 * won't complete). The browser legs (e2e/effects-shadows.spec.ts) prove the
 * pixels.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { extrusions } from "../src/backends/extrusions/backend";
import {
  shadowVector,
  SHADOW_MAX_LENGTH,
  SHADOW_FADE_FROM,
  DEFAULT_SHADOW_COLOR,
  DEFAULT_SHADOW_OPACITY,
} from "../src/backends/extrusions/shadows";
import { attachScene, validateScene } from "../src/scene";
import type { EffectDefinition } from "../src/contract";
import { resetWarnings } from "../src/log";

const RAD = Math.PI / 180;
/** The unit vector toward a sun at compass azimuth `az`, `alt` degrees up (east, north, up). */
const sun = (az: number, alt: number): [number, number, number] => [
  Math.sin(az * RAD) * Math.cos(alt * RAD),
  Math.cos(az * RAD) * Math.cos(alt * RAD),
  Math.sin(alt * RAD),
];

describe("shadowVector: k = −sun.xy / sun.z (KTD4)", () => {
  it("points away from the sun, one metre of shadow per metre of height at 45°", () => {
    const v = shadowVector(sun(135, 45))!; // sun in the south-east
    expect(v.k[0]).toBeCloseTo(-Math.SQRT1_2, 6); // shadow runs west…
    expect(v.k[1]).toBeCloseTo(Math.SQRT1_2, 6); // …and north
    expect(v.length).toBeCloseTo(1, 6);
    expect(v.coverage).toBe(1);
  });

  it("is −sun.xy / sun.z for any sun above the horizon (not / tan(altitude) on an unnormalised xy)", () => {
    for (const [az, alt] of [[10, 60], [200, 30], [300, 12]] as const) {
      const s = sun(az, alt);
      const v = shadowVector(s)!;
      expect(v.k[0]).toBeCloseTo(-s[0] / s[2], 6);
      expect(v.k[1]).toBeCloseTo(-s[1] / s[2], 6);
      expect(v.length).toBeCloseTo(1 / Math.tan(alt * RAD), 6);
    }
  });

  it("switches off at and below the horizon (R12): no vector, so no draws", () => {
    expect(shadowVector(sun(135, 0))).toBeNull();
    expect(shadowVector(sun(135, -3))).toBeNull();
    expect(shadowVector([0, 0, -1])).toBeNull();
  });

  it("clamps the length to 8 × height, keeping the direction (R12)", () => {
    expect(SHADOW_MAX_LENGTH).toBe(8);
    const v = shadowVector(sun(250, 2))!;
    expect(Math.hypot(v.k[0], v.k[1])).toBeCloseTo(8, 6);
    const s = sun(250, 2);
    expect(Math.atan2(v.k[1], v.k[0])).toBeCloseTo(Math.atan2(-s[1], -s[0]), 6);
    expect(v.length).toBeCloseTo(1 / Math.tan(2 * RAD), 6); // the true length, before the clamp
  });

  it("pins the fade: full to 4 × height, then smoothstep(4 / length) down to 0 at the horizon", () => {
    expect(SHADOW_FADE_FROM).toBe(4);
    const at = (length: number) => shadowVector([length, 0, 1])!.coverage; // sun.xy/sun.z = length
    expect(at(0)).toBe(1);
    expect(at(4)).toBe(1);
    expect(at(8)).toBeCloseTo(0.5, 9); // at the clamp
    expect(at(16)).toBeCloseTo(0.15625, 9);
    expect(at(1e6)).toBeLessThan(1e-9); // continuous into night: no pop at sunset
    let last = 1;
    for (let l = 4; l < 200; l *= 1.1) {
      const c = at(l);
      expect(c).toBeLessThanOrEqual(last);
      last = c;
    }
  });
});

describe("validateScene", () => {
  it("accepts shadows with defaults, and nothing at all", () => {
    expect(validateScene({})).toEqual([]);
    expect(validateScene({ lighting: { shadows: {} } })).toEqual([]);
    expect(validateScene({ lighting: { shadows: { color: "#123", opacity: 0, layers: ["a"] } } })).toEqual([]);
    expect(DEFAULT_SHADOW_COLOR).toBe("#1a1f2e");
    expect(DEFAULT_SHADOW_OPACITY).toBe(0.45);
  });

  it("names a bad colour, a bad opacity and an unknown key", () => {
    const issues = validateScene({ lighting: { shadows: { color: "red", opacity: 2, fragment: "x" } } } as never);
    const paths = issues.map((i) => i.path.join("."));
    expect(paths).toContain("lighting.shadows.color");
    expect(paths).toContain("lighting.shadows.opacity");
    expect(issues.some((i) => /fragment/.test(i.message))).toBe(true);
  });
});

// ---------------------------------------------------------------- fake map

class FakeWebGL2 {}

function fakeGl() {
  const counts = { createProgram: 0, drawElements: 0, drawArrays: 0, createFramebuffer: 0 };
  const status = { framebuffer: "complete" as "complete" | "incomplete" };
  const target = Object.create(FakeWebGL2.prototype) as object;
  const gl = new Proxy(target, {
    get(_t, prop) {
      if (prop === "createProgram") return () => (counts.createProgram++, {});
      if (prop === "createFramebuffer") return () => (counts.createFramebuffer++, {});
      if (prop === "drawElements") return () => void counts.drawElements++;
      if (prop === "drawArrays") return () => void counts.drawArrays++;
      if (prop === "getShaderParameter" || prop === "getProgramParameter") return () => true;
      if (prop === "FRAMEBUFFER_COMPLETE") return 0x8cd5;
      if (prop === "checkFramebufferStatus") return () => (status.framebuffer === "complete" ? 0x8cd5 : 0x8cd6);
      if (prop === "drawingBufferWidth") return 64;
      if (prop === "drawingBufferHeight") return 48;
      if (prop === "getParameter") return () => [0, 0, 64, 48];
      if (typeof prop === "string" && /^[A-Z_0-9]+$/.test(prop)) return 0;
      return () => ({});
    },
  });
  return { gl, counts, status };
}

function tileManager() {
  return { getVisibleCoordinates: vi.fn(() => [] as unknown[]), getTileByID: vi.fn(() => undefined) };
}

type Layer = { id: string; type: string; source?: string; sourceLayer?: string; paint: Record<string, unknown> };
type Custom = { prerender?: (gl: unknown, args: unknown) => void; render: (gl: unknown, args: unknown) => void };

function fakeMap() {
  const handlers = new Map<string, Set<(...a: unknown[]) => void>>();
  const { gl, counts, status } = fakeGl();
  const map = {
    gl,
    counts,
    status,
    light: { anchor: "map", position: [1.15, 135, 55] } as Record<string, unknown>,
    styleLoaded: true,
    layers: [] as Layer[],
    custom: new Map<string, Custom>(),
    style: { tileManagers: { bld: tileManager() } } as { tileManagers: Record<string, ReturnType<typeof tileManager>> },
    on(e: string, fn: (...a: unknown[]) => void) {
      if (!handlers.has(e)) handlers.set(e, new Set());
      handlers.get(e)!.add(fn);
    },
    off(e: string, fn: (...a: unknown[]) => void) {
      handlers.get(e)?.delete(fn);
    },
    once(e: string, fn: (...a: unknown[]) => void) {
      const w = (...a: unknown[]) => {
        map.off(e, w);
        fn(...a);
      };
      map.on(e, w);
    },
    fire(e: string) {
      for (const fn of [...(handlers.get(e) ?? [])]) fn();
    },
    getLayer: (id: string) => map.layers.find((l) => l.id === id),
    addLayer(layer: Layer & Custom, before?: string) {
      const at = before ? map.layers.findIndex((l) => l.id === before) : -1;
      map.layers.splice(at >= 0 ? at : map.layers.length, 0, { ...layer, paint: {} });
      if (layer.type === "custom") map.custom.set(layer.id, layer);
    },
    moveLayer(id: string, before?: string) {
      const layer = map.getLayer(id)!;
      map.layers = map.layers.filter((l) => l.id !== id);
      const at = before ? map.layers.findIndex((l) => l.id === before) : -1;
      map.layers.splice(at >= 0 ? at : map.layers.length, 0, layer);
    },
    removeLayer(id: string) {
      map.layers = map.layers.filter((l) => l.id !== id);
      map.custom.delete(id);
    },
    getLayersOrder: () => map.layers.map((l) => l.id),
    getStyle: () => ({ sources: { bld: { type: "vector" } }, layers: map.layers }),
    getSource: () => ({ maxzoom: 14 }),
    getFilter: () => undefined,
    getPaintProperty: (id: string, p: string) => map.getLayer(id)?.paint[p],
    setPaintProperty(id: string, p: string, v: unknown) {
      const l = map.getLayer(id)!;
      if (v === undefined) delete l.paint[p];
      else l.paint[p] = v;
    },
    getLight: () => map.light,
    getBearing: () => 0,
    getCanvas: () => ({ getContext: () => gl }),
    getProjection: () => ({ type: "mercator" }),
    getTerrain: () => null,
    getCenter: () => ({ lng: -74, lat: 40.7 }),
    getZoom: () => 15,
    isStyleLoaded: () => map.styleLoaded,
    loaded: () => map.styleLoaded,
    hasImage: () => false,
    triggerRepaint() {},
    /** A frame as MapLibre runs it: every prerender bottom-to-top, then every render. */
    frame(args: unknown = frameArgs) {
      const customs = map.layers.filter((l) => l.type === "custom").map((l) => map.custom.get(l.id)!);
      for (const c of customs) c.prerender?.(gl, args);
      for (const c of customs) c.render(gl, args);
    },
    loseContext() {
      const serialized = map.layers.filter((l) => l.type !== "custom").map((l) => ({ ...l, paint: { ...l.paint } }));
      map.fire("webglcontextlost");
      map.layers = [];
      map.custom.clear();
      return () => {
        map.layers = serialized;
        map.style = { tileManagers: { bld: tileManager() } };
        map.styleLoaded = false;
        map.fire("webglcontextrestored");
        map.styleLoaded = true;
        map.fire("idle");
      };
    },
  };
  map.layers.push(
    { id: "ground", type: "fill", source: "bld", sourceLayer: "landuse", paint: {} },
    { id: "plain", type: "fill-extrusion", source: "bld", sourceLayer: "building", paint: {} },
    { id: "buildings", type: "fill-extrusion", source: "bld", sourceLayer: "building", paint: {} },
    { id: "labels", type: "symbol", source: "bld", sourceLayer: "place", paint: {} }
  );
  return map;
}

const def = {
  type: "flat",
  backend: extrusions,
  params: z.object({}),
  fragment: "vec4 effect_color(EffectInput i) { return vec4(1.0); }",
} as unknown as EffectDefinition<unknown>;

const frameArgs = { defaultProjectionData: { mainMatrix: new Float32Array(16) } };
const tick = () => new Promise((r) => setTimeout(r, 0));
const SHADOWS = "::fx-shadows";

describe("the shadow layer on a map", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.stubGlobal("WebGL2RenderingContext", FakeWebGL2);
    vi.stubGlobal(
      "Worker",
      class {
        onmessage = null;
        onerror = null;
        postMessage() {}
        terminate() {}
      }
    );
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    resetWarnings();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function withEffect(map = fakeMap()) {
    const effect = extrusions.attach({ map: map as never, layerId: "buildings", definition: def, params: {}, options: {} });
    await tick();
    expect(effect.active).toBe(true);
    return { map, effect, fxId: effect.customLayerId! };
  }

  it("sits directly below the lowest casting layer's ::fx- layer, and stays installed at opacity 0", async () => {
    const { map, fxId } = await withEffect();
    const scene = attachScene(map as never, { lighting: { shadows: { opacity: 0 } } });
    expect(map.getLayersOrder()).toEqual(["ground", "plain", "buildings", SHADOWS, fxId, "labels"]);
    expect(scene.shadows?.active).toBe(true);
    scene.detach();
    expect(map.getLayersOrder()).toEqual(["ground", "plain", "buildings", fxId, "labels"]);
  });

  it("follows a caster that attaches after the scene", async () => {
    const map = fakeMap();
    const scene = attachScene(map as never, { lighting: { shadows: {} } });
    expect(map.getLayer(SHADOWS)).toBeUndefined(); // no caster, no slot
    const { fxId } = await withEffect(map);
    expect(map.getLayersOrder()).toEqual(["ground", "plain", "buildings", SHADOWS, fxId, "labels"]);
    scene.detach();
  });

  it("layers: casts from a plain extrusion — no ::fx- layer, its static layer untouched — and the slot is the lowest caster", async () => {
    const { map, fxId } = await withEffect();
    map.setPaintProperty("plain", "fill-extrusion-opacity", 0.9);
    const scene = attachScene(map as never, { lighting: { shadows: { layers: ["plain"] } } });
    await tick();
    expect(map.getLayersOrder()).toEqual(["ground", SHADOWS, "plain", "buildings", fxId, "labels"]);
    expect(map.getPaintProperty("plain", "fill-extrusion-opacity")).toBe(0.9);
    scene.detach();
    expect(map.getLayersOrder()).toEqual(["ground", "plain", "buildings", fxId, "labels"]);
    expect(map.getPaintProperty("plain", "fill-extrusion-opacity")).toBe(0.9);
  });

  it("layers: a layer that isn't a fill-extrusion warns once and casts nothing", async () => {
    const map = fakeMap();
    const scene = attachScene(map as never, { lighting: { shadows: { layers: ["labels", "missing"] } } });
    await tick();
    expect(map.getLayer(SHADOWS)).toBeUndefined();
    const lines = warn.mock.calls.map((c) => String(c[0]));
    expect(lines.filter((l) => /"labels"/.test(l))).toHaveLength(1);
    expect(lines.filter((l) => /"missing"/.test(l))).toHaveLength(1);
    scene.detach();
  });

  it("the shadow pass and the colour pass share one prepared frame (prepareFrame, reset per task)", async () => {
    const { map } = await withEffect();
    const scene = attachScene(map as never, { lighting: { shadows: {} } });
    const tm = map.style.tileManagers["bld"]!;
    map.frame(); // shadow prerender, then the effect's render
    expect(tm.getVisibleCoordinates).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    map.frame();
    expect(tm.getVisibleCoordinates).toHaveBeenCalledTimes(2);
    scene.detach();
  });

  it("below the horizon: no mask draw and no composite (R12)", async () => {
    const { map } = await withEffect();
    const scene = attachScene(map as never, { lighting: { shadows: {} } });
    map.light = { anchor: "map", position: [1.15, 135, 95] }; // 5° below
    map.counts.drawArrays = 0;
    map.frame();
    expect(map.counts.drawArrays).toBe(0);
    expect(scene.shadows!.stats.lastMaskDraws).toBe(0);
    expect(scene.shadows!.stats.composites).toBe(0);
    scene.detach();
  });

  it("comes back after a WebGL context loss, below the re-added effect layer", async () => {
    const { map, fxId } = await withEffect();
    const scene = attachScene(map as never, { lighting: { shadows: {} } });
    map.loseContext()();
    expect(map.getLayersOrder()).toEqual(["ground", "plain", "buildings", SHADOWS, fxId, "labels"]);
    expect(scene.shadows?.active).toBe(true);
    scene.detach();
  });

  it("a mask framebuffer that won't complete: one warning, no shadows, the effect still drawn", async () => {
    const { map, effect, fxId } = await withEffect();
    const scene = attachScene(map as never, { lighting: { shadows: {} } });
    map.status.framebuffer = "incomplete";
    // a caster with tiles to draw: fake one prepared frame
    map.frame();
    map.frame();
    await tick();
    const lines = warn.mock.calls.map((c) => String(c[0])).filter((l) => /shadows/.test(l));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^\[effects\] ground shadows are not drawn \(the shadow mask framebuffer is incomplete/);
    expect(map.getLayer(SHADOWS)).toBeUndefined();
    expect(scene.shadows?.active).toBe(false);
    expect(effect.active).toBe(true);
    expect(map.getLayer(fxId)).toBeDefined();
    scene.detach();
  });
});
