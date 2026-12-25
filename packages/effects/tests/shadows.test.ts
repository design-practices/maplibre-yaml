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
import { extrusions } from "../src/backends/extrusions/impl";
import {
  shadowVector,
  SHADOW_MAX_LENGTH,
  SHADOW_FADE_FROM,
  DEFAULT_SHADOW_COLOR,
  DEFAULT_SHADOW_OPACITY,
} from "../src/backends/extrusions/shadows";
import { attachScene, validateScene } from "../src/scene";
import { attachEffects } from "../src/attach";
import { EffectRegistry } from "../src/registry";
import { castersOf } from "../src/backends/extrusions/casters";
import { SHADOW_COMPOSITE_SHADER } from "../src/backends/extrusions/shadow-layer";
import { buildTileMesh, type BuildInput } from "../src/backends/extrusions/mesh-build";
import type { EffectDefinition } from "../src/contract";
import { resetWarnings } from "../src/log";
import { makeTile } from "./helpers";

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

type Shader = { src?: string };
type Program = { srcs: string[] };
type Loc = { program: Program; name: string };

/** A WebGL2 double: counts draws, remembers shader sources, logs uniforms and VAO binds. */
function fakeGl() {
  const counts = { createProgram: 0, drawElements: 0, drawArrays: 0, createFramebuffer: 0 };
  const status = {
    framebuffer: "complete" as "complete" | "incomplete",
    /** Fail to compile the effects' colour shaders (not the shadow pass's). */
    failEffect: false,
  };
  let program: Program | null = null;
  let vao: unknown = null;
  /** The VAO bound at each drawArrays. */
  const drawArraysVao: unknown[] = [];
  /** Uniform writes while the shadow mask program is in use. */
  const mask: Record<string, number[]> = {};
  const size = { w: 64, h: 48 };
  const isMask = (p: Program | null) => !!p && p.srcs.some((src) => src.includes("u_fx_k"));
  const record = (loc: Loc | null, values: number[]) => {
    if (loc && isMask(loc.program)) mask[loc.name] = values;
  };
  /** Live GL objects by kind: create* adds one, delete* of a live one removes it (ml-06fe: no leaks). */
  const live = new Map<string, Set<object>>();
  const track = (kind: string, obj: object) => {
    if (!live.has(kind)) live.set(kind, new Set());
    live.get(kind)!.add(obj);
    return obj;
  };
  /** texStorage2D sizes, [w, h]. */
  const storage: Array<[number, number]> = [];
  const target = Object.create(FakeWebGL2.prototype) as object;
  const gl = new Proxy(target, {
    get(_t, prop) {
      if (typeof prop === "string" && /^delete(Texture|Buffer|Framebuffer|Renderbuffer|VertexArray|Program)$/.test(prop)) {
        return (obj: object) => void live.get(prop.slice(6))?.delete(obj);
      }
      if (prop === "texStorage2D") return (_t: number, _l: number, _f: number, w: number, h: number) => void storage.push([w, h]);
      if (prop === "createProgram") return (): Program => (counts.createProgram++, track("Program", { srcs: [] }) as Program);
      if (typeof prop === "string" && /^create(Texture|Buffer|Framebuffer|Renderbuffer|VertexArray)$/.test(prop)) {
        return () => {
          if (prop === "createFramebuffer") counts.createFramebuffer++;
          return track(prop.slice(6), prop === "createVertexArray" ? { vao: true } : {});
        };
      }
      if (prop === "createShader") return (): Shader => ({});
      if (prop === "shaderSource") return (sh: Shader, src: string) => void (sh.src = src);
      if (prop === "attachShader") return (p: Program, sh: Shader) => void p.srcs.push(sh.src ?? "");
      if (prop === "useProgram") return (p: Program | null) => void (program = p);
      if (prop === "getUniformLocation") return (p: Program, name: string): Loc => ({ program: p, name });
      if (prop === "uniform1f") return (loc: Loc | null, v: number) => record(loc, [v]);
      if (prop === "uniform2f") return (loc: Loc | null, a: number, b: number) => record(loc, [a, b]);
      if (prop === "bindVertexArray") return (v: unknown) => void (vao = v);
      if (prop === "drawElements") return () => void counts.drawElements++;
      if (prop === "drawArrays") return () => void (counts.drawArrays++, drawArraysVao.push(vao));
      if (prop === "getShaderParameter") return (sh: Shader) => !(status.failEffect && sh.src?.includes("effect_color"));
      if (prop === "getProgramParameter") return () => true;
      if (prop === "FRAMEBUFFER_COMPLETE") return 0x8cd5;
      if (prop === "checkFramebufferStatus") return () => (status.framebuffer === "complete" ? 0x8cd5 : 0x8cd6);
      if (prop === "drawingBufferWidth") return size.w;
      if (prop === "drawingBufferHeight") return size.h;
      if (prop === "getParameter") return () => [0, 0, size.w, size.h];
      if (typeof prop === "string" && /^[A-Z_0-9]+$/.test(prop)) return 0;
      return () => ({});
    },
  });
  const liveCounts = () => Object.fromEntries([...live].map(([k, v]) => [k, v.size] as const).filter(([, n]) => n));
  return { gl, counts, status, mask, drawArraysVao, size, storage, liveCounts, current: () => program };
}

/** The z14 tile under the fake map's centre, with one 60 m block (h) per name. */
const TILE = { z: 14, x: Math.floor(((-74 + 180) / 360) * 2 ** 14), y: 0 };
TILE.y = Math.floor(((1 - Math.log(Math.tan(Math.PI / 4 + (40.7 * Math.PI) / 360)) / Math.PI) / 2) * 2 ** 14);
function tileBytes(): ArrayBuffer {
  const bytes = makeTile("building", [
    { id: 1, properties: { h: 60 }, rings: [[[1000, 1000], [1400, 1000], [1400, 1400], [1000, 1400]]] },
  ]);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** A tile manager with nothing loaded, or (`tiles`) the one block tile, loaded. */
function tileManager(tiles = false) {
  const coord = { key: "t", wrap: 0, overscaledZ: 15, canonical: { ...TILE } };
  const raw = tiles ? tileBytes() : null;
  return {
    getVisibleCoordinates: vi.fn(() => (tiles ? [coord] : []) as unknown[]),
    getTileByID: vi.fn(() => (tiles ? { latestRawTileData: raw, state: "loaded" } : undefined)),
  };
}

/** Every build the mesh "workers" were asked for. */
const builds: BuildInput[] = [];

/** A mesh worker that builds in-process (the real mesher, a task later). */
class InProcessWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror = null;
  postMessage(msg: BuildInput & { id: number }) {
    const { id, ...input } = msg;
    builds.push(input);
    setTimeout(() => this.onmessage?.({ data: { id, mesh: buildTileMesh(input), ms: 0 } }));
  }
  terminate() {}
}

type Layer = {
  id: string;
  type: string;
  source?: string;
  sourceLayer?: string;
  paint: Record<string, unknown>;
  layout?: Record<string, unknown>;
  filter?: unknown;
};
type Custom = {
  prerender?: (gl: unknown, args: unknown) => void;
  render: (gl: unknown, args: unknown) => void;
  onAdd?: (map: unknown, gl: unknown) => void;
  onRemove?: (map: unknown, gl: unknown) => void;
};

function fakeMap({ tiles = false, pixelRatio }: { tiles?: boolean; pixelRatio?: number } = {}) {
  const handlers = new Map<string, Set<(...a: unknown[]) => void>>();
  const fake = fakeGl();
  const { gl, counts, status } = fake;
  const map = {
    gl,
    fake,
    counts,
    status,
    center: { lng: -74, lat: 40.7 },
    ...(pixelRatio !== undefined ? { getPixelRatio: () => pixelRatio } : {}),
    light: { anchor: "map", position: [1.15, 135, 55] } as Record<string, unknown>,
    styleLoaded: true,
    layers: [] as Layer[],
    custom: new Map<string, Custom>(),
    style: { tileManagers: { bld: tileManager(tiles) } } as { tileManagers: Record<string, ReturnType<typeof tileManager>> },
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
      if (layer.type === "custom") {
        map.custom.set(layer.id, layer);
        layer.onAdd?.(map, gl);
      }
    },
    moveLayer(id: string, before?: string) {
      const layer = map.getLayer(id)!;
      map.layers = map.layers.filter((l) => l.id !== id);
      const at = before ? map.layers.findIndex((l) => l.id === before) : -1;
      map.layers.splice(at >= 0 ? at : map.layers.length, 0, layer);
    },
    removeLayer(id: string) {
      map.layers = map.layers.filter((l) => l.id !== id);
      // as MapLibre does: a removed custom layer frees what it holds
      map.custom.get(id)?.onRemove?.(map, gl);
      map.custom.delete(id);
    },
    getLayersOrder: () => map.layers.map((l) => l.id),
    getStyle: () => ({ sources: { bld: { type: "vector" } }, layers: map.layers }),
    getSource: () => ({ maxzoom: 14 }),
    getFilter: (id: string) => map.getLayer(id)?.filter,
    setFilter(id: string, f: unknown) {
      map.getLayer(id)!.filter = f;
    },
    getLayoutProperty: (id: string, p: string) => map.getLayer(id)?.layout?.[p],
    setLayoutProperty(id: string, p: string, v: unknown) {
      const l = map.getLayer(id)!;
      l.layout = { ...l.layout, [p]: v };
    },
    getPaintProperty: (id: string, p: string) => map.getLayer(id)?.paint[p],
    setPaintProperty(id: string, p: string, v: unknown) {
      const l = map.getLayer(id)!;
      if (v === undefined) delete l.paint[p];
      else l.paint[p] = v;
    },
    getLight: () => map.light,
    getBearing: () => 0,
    getCanvas: () => ({ getContext: () => gl, clientHeight: 600 }),
    getContainer: () => ({ clientHeight: 600 }),
    getPitch: () => 0,
    getProjection: () => ({ type: "mercator" }),
    getTerrain: () => null,
    getCenter: () => map.center,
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
        map.style = { tileManagers: { bld: tileManager(tiles) } };
        map.styleLoaded = false;
        map.fire("webglcontextrestored");
        map.styleLoaded = true;
        map.fire("idle");
      };
    },
  };
  map.layers.push(
    { id: "ground", type: "fill", source: "bld", sourceLayer: "landuse", paint: {} },
    { id: "plain", type: "fill-extrusion", source: "bld", sourceLayer: "building", paint: { "fill-extrusion-height": ["get", "h"] } },
    { id: "buildings", type: "fill-extrusion", source: "bld", sourceLayer: "building", paint: { "fill-extrusion-height": ["get", "h"] } },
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
/** attachScene, once its lazy shadow pass has loaded. */
async function attached(map: unknown, scene: Parameters<typeof attachScene>[1], options?: Parameters<typeof attachScene>[2]) {
  const handle = attachScene(map as never, scene, options);
  await vi.waitFor(() => expect(handle.shadows).not.toBeNull());
  return handle;
}
/** Frames and tasks until the fake map's tile is meshed, uploaded and drawn. */
async function built(map: ReturnType<typeof fakeMap>) {
  for (let i = 0; i < 3; i++) {
    map.frame();
    await tick();
    await tick();
  }
  map.frame();
}
const SHADOWS = "::fx-shadows";

describe("the shadow layer on a map", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.stubGlobal("WebGL2RenderingContext", FakeWebGL2);
    vi.stubGlobal("Worker", InProcessWorker);
    builds.length = 0;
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
    const scene = await attached(map, { lighting: { shadows: { opacity: 0 } } });
    expect(map.getLayersOrder()).toEqual(["ground", "plain", "buildings", SHADOWS, fxId, "labels"]);
    expect(scene.shadows?.active).toBe(true);
    scene.detach();
    expect(map.getLayersOrder()).toEqual(["ground", "plain", "buildings", fxId, "labels"]);
  });

  it("follows a caster that attaches after the scene", async () => {
    const map = fakeMap();
    const scene = await attached(map, { lighting: { shadows: {} } });
    expect(map.getLayer(SHADOWS)).toBeUndefined(); // no caster, no slot
    const { fxId } = await withEffect(map);
    expect(map.getLayersOrder()).toEqual(["ground", "plain", "buildings", SHADOWS, fxId, "labels"]);
    scene.detach();
  });

  it("layers: casts from a plain extrusion — no ::fx- layer, its static layer untouched — and the slot is the lowest caster", async () => {
    const { map, fxId } = await withEffect();
    map.setPaintProperty("plain", "fill-extrusion-opacity", 0.9);
    const scene = await attached(map, { lighting: { shadows: { layers: ["plain"] } } });
    await tick();
    expect(map.getLayersOrder()).toEqual(["ground", SHADOWS, "plain", "buildings", fxId, "labels"]);
    expect(map.getPaintProperty("plain", "fill-extrusion-opacity")).toBe(0.9);
    scene.detach();
    expect(map.getLayersOrder()).toEqual(["ground", "plain", "buildings", fxId, "labels"]);
    expect(map.getPaintProperty("plain", "fill-extrusion-opacity")).toBe(0.9);
  });

  it("layers: a layer that isn't a fill-extrusion warns once and casts nothing", async () => {
    const map = fakeMap();
    const scene = await attached(map, { lighting: { shadows: { layers: ["labels", "missing"] } } });
    await tick();
    expect(map.getLayer(SHADOWS)).toBeUndefined();
    const lines = warn.mock.calls.map((c) => String(c[0]));
    expect(lines.filter((l) => /"labels"/.test(l))).toHaveLength(1);
    expect(lines.filter((l) => /"missing"/.test(l))).toHaveLength(1);
    scene.detach();
  });

  it("the shadow pass and the colour pass share one prepared frame (prepareFrame, reset per task)", async () => {
    const { map } = await withEffect();
    const scene = await attached(map, { lighting: { shadows: {} } });
    const tm = map.style.tileManagers["bld"]!;
    map.frame(); // shadow prerender, then the effect's render
    expect(tm.getVisibleCoordinates).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    map.frame();
    expect(tm.getVisibleCoordinates).toHaveBeenCalledTimes(2);
    scene.detach();
  });

  it("below the horizon: no mask draw and no composite (R12) — with tiles to draw, so the horizon is what stops them", async () => {
    const { map, effect } = await withEffect(fakeMap({ tiles: true }));
    const scene = await attached(map, { lighting: { shadows: {} } });
    await built(map);
    // the sun up: the same tiles do draw (the test can see a draw)
    expect(scene.shadows!.stats.lastMaskDraws).toBeGreaterThan(0);
    const composites = scene.shadows!.stats.composites;
    expect(composites).toBeGreaterThan(0);
    map.light = { anchor: "map", position: [1.15, 135, 95] }; // 5° below
    map.counts.drawArrays = 0;
    map.frame();
    expect(effect.stats.tilesDrawn).toBeGreaterThan(0); // the buildings still draw
    expect(map.counts.drawArrays).toBe(0);
    expect(scene.shadows!.stats.lastMaskDraws).toBe(0);
    expect(scene.shadows!.stats.composites).toBe(composites);
    scene.detach();
    effect.detach();
  });

  it("comes back after a WebGL context loss, below the re-added effect layer", async () => {
    const { map, fxId } = await withEffect();
    const scene = await attached(map, { lighting: { shadows: {} } });
    map.loseContext()();
    expect(map.getLayersOrder()).toEqual(["ground", "plain", "buildings", SHADOWS, fxId, "labels"]);
    expect(scene.shadows?.active).toBe(true);
    scene.detach();
  });

  it("a mask framebuffer that won't complete: one warning, no shadows, the effect still drawn — with tiles to draw", async () => {
    const { map, effect, fxId } = await withEffect(fakeMap({ tiles: true }));
    const scene = await attached(map, { lighting: { shadows: {} } });
    map.status.framebuffer = "incomplete";
    await built(map);
    await tick();
    const lines = warn.mock.calls.map((c) => String(c[0])).filter((l) => /shadows/.test(l));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^\[effects\] ground shadows are not drawn \(the shadow mask framebuffer is incomplete/);
    expect(map.getLayer(SHADOWS)).toBeUndefined();
    expect(scene.shadows?.active).toBe(false);
    expect(scene.shadows!.stats.maskDraws).toBe(0);
    expect(effect.active).toBe(true);
    expect(effect.stats.tilesDrawn).toBeGreaterThan(0);
    expect(map.getLayer(fxId)).toBeDefined();
    scene.detach();
    effect.detach();
  });

  it("the shadow offset uses metres per tile unit at the CURRENT centre latitude, as the heights do (not the attach latitude)", async () => {
    const { map, effect } = await withEffect(fakeMap({ tiles: true }));
    const scene = await attached(map, { lighting: { shadows: {} } });
    await built(map);
    const C = 40075016.68557849;
    const factor = (lat: number) => (C * Math.cos((lat * Math.PI) / 180)) / (2 ** TILE.z * 4096);
    expect(map.fake.mask["u_fx_mpu"]![0]).toBeCloseTo(factor(40.7), 6);
    map.center = { lng: -74, lat: 60 }; // a fly north; the effect stays attached
    map.frame();
    expect(map.fake.mask["u_fx_mpu"]![0]).toBeCloseTo(factor(60), 6);
    const draw = castersOf(map as never)[0]!.prepareFrame(map.gl as never, frameArgs)!.draws[0]!;
    expect(draw.groundMpu).toBeCloseTo(factor(60), 6);
    // the colour pass keeps its anchor metres (fx_v_world must not drift with the camera)
    expect(draw.mpu).toBeCloseTo(factor(40.7), 6);
    scene.detach();
    effect.detach();
  });

  it("layers: a caster whose layer is visibility: none casts nothing, and its frame isn't even prepared", async () => {
    const map = fakeMap({ tiles: true });
    const scene = await attached(map, { lighting: { shadows: { layers: ["plain"] } } });
    await tick();
    await built(map);
    expect(scene.shadows!.stats.lastMaskDraws).toBeGreaterThan(0);
    const tm = map.style.tileManagers["bld"]!;
    map.setLayoutProperty("plain", "visibility", "none");
    const reads = tm.getVisibleCoordinates.mock.calls.length;
    await Promise.resolve();
    map.frame();
    expect(scene.shadows!.stats.lastMaskDraws).toBe(0);
    expect(tm.getVisibleCoordinates.mock.calls.length).toBe(reads);
    map.setLayoutProperty("plain", "visibility", "visible");
    await Promise.resolve();
    map.frame();
    expect(scene.shadows!.stats.lastMaskDraws).toBeGreaterThan(0);
    scene.detach();
  });

  it("an effect caster whose ::fx- layer is visibility: none casts nothing", async () => {
    const { map, effect, fxId } = await withEffect(fakeMap({ tiles: true }));
    const scene = await attached(map, { lighting: { shadows: {} } });
    await built(map);
    expect(scene.shadows!.stats.lastMaskDraws).toBeGreaterThan(0);
    map.setLayoutProperty(fxId, "visibility", "none");
    await Promise.resolve();
    map.frame();
    expect(scene.shadows!.stats.lastMaskDraws).toBe(0);
    scene.detach();
    effect.detach();
  });

  it("layers: a changed height, base or filter on the static layer is meshed again (styledata), so the shadow follows it", async () => {
    const map = fakeMap({ tiles: true });
    const scene = await attached(map, { lighting: { shadows: { layers: ["plain"] } } });
    await tick();
    await built(map);
    const n = builds.length;
    expect(n).toBeGreaterThan(0);
    // an unrelated style change remeshes nothing
    map.setPaintProperty("plain", "fill-extrusion-color", "#f00");
    map.fire("styledata");
    await built(map);
    expect(builds.length).toBe(n);
    const taller = ["*", 2, ["get", "h"]];
    map.setPaintProperty("plain", "fill-extrusion-height", taller);
    map.fire("styledata");
    await built(map);
    expect(builds.length).toBe(n + 1);
    expect(builds.at(-1)!.height).toEqual(taller);
    map.setPaintProperty("plain", "fill-extrusion-base", 5);
    map.fire("styledata");
    await built(map);
    expect(builds.at(-1)!.base).toBe(5);
    const filter = ["==", ["get", "h"], 60];
    map.setFilter("plain", filter);
    map.fire("styledata");
    await built(map);
    expect(builds.length).toBe(n + 3);
    expect(builds.at(-1)!.filter).toEqual(filter);
    expect(scene.shadows!.stats.lastMaskDraws).toBeGreaterThan(0); // the rebuilt mesh draws
    scene.detach();
  });

  it("layers: an effect on a listed layer that later declares absence hands its shadow to a shadow-only caster", async () => {
    const map = fakeMap({ tiles: true });
    const registry = new EffectRegistry();
    registry.register({ ...def, fallback: (_p: unknown, layer: unknown) => layer } as never);
    const fx = attachEffects(map as never, [{ layerId: "buildings", effect: { type: "flat" } }], {}, registry);
    await tick();
    const effect = fx.effects[0]!;
    expect(effect.active).toBe(true);
    const scene = await attached(map, { lighting: { shadows: { layers: ["buildings"] } } });
    expect(castersOf(map as never).map((c) => c.slotId)).toEqual([effect.handle!.customLayerId]);
    map.status.failEffect = true; // its colour shader won't compile: absence on the first frame
    map.frame();
    await tick();
    expect(effect.active).toBe(false);
    await tick();
    expect(castersOf(map as never).map((c) => [c.layerId, c.slotId])).toEqual([["buildings", "buildings"]]);
    expect(map.getLayersOrder()).toEqual(["ground", "plain", SHADOWS, "buildings", "labels"]);
    await built(map);
    expect(scene.shadows!.stats.lastMaskDraws).toBeGreaterThan(0);
    scene.detach();
    fx.detach();
    expect(castersOf(map as never)).toEqual([]);
  });

  it("re-places itself when the casting layer is moved from outside (styledata)", async () => {
    const { map, fxId, effect } = await withEffect();
    const scene = await attached(map, { lighting: { shadows: {} } });
    map.moveLayer(fxId); // to the top, as a host's moveLayer would
    map.fire("styledata");
    await tick();
    expect(map.getLayersOrder()).toEqual(["ground", "plain", "buildings", "labels", SHADOWS, fxId]);
    scene.detach();
    effect.detach();
  });

  it("a second frame in the same task with a new camera prepares again (the cache keys on the matrix and zoom)", async () => {
    const { map, effect } = await withEffect();
    const scene = await attached(map, { lighting: { shadows: {} } });
    const tm = map.style.tileManagers["bld"]!;
    map.frame();
    expect(tm.getVisibleCoordinates).toHaveBeenCalledTimes(1);
    const moved = new Float32Array(16);
    moved[0] = 2;
    map.frame({ defaultProjectionData: { mainMatrix: moved } }); // no microtask between: e.g. map.redraw()
    expect(tm.getVisibleCoordinates).toHaveBeenCalledTimes(2);
    map.frame({ defaultProjectionData: { mainMatrix: moved } }); // the same camera: shared
    expect(tm.getVisibleCoordinates).toHaveBeenCalledTimes(2);
    scene.detach();
    effect.detach();
  });

  it("the composite draws with its own VAO bound (no attribute state of the caller's), and a resized drawing buffer reallocates the mask", async () => {
    const { map, effect } = await withEffect(fakeMap({ tiles: true }));
    const scene = await attached(map, { lighting: { shadows: {} } });
    await built(map);
    expect(map.fake.drawArraysVao.length).toBeGreaterThan(0);
    expect(map.fake.drawArraysVao.every((v) => v !== null && v !== undefined)).toBe(true);
    expect([scene.shadows!.stats.maskW, scene.shadows!.stats.maskH]).toEqual([64, 48]);
    const fbos = map.counts.createFramebuffer;
    map.fake.size.w = 128; // a devicePixelRatio change or a resize
    map.fake.size.h = 96;
    await Promise.resolve();
    map.frame();
    expect([scene.shadows!.stats.maskW, scene.shadows!.stats.maskH]).toEqual([128, 96]);
    expect(map.counts.createFramebuffer).toBe(fbos + 1);
    await Promise.resolve();
    map.frame();
    expect(map.counts.createFramebuffer).toBe(fbos + 1); // the same size: kept
    scene.detach();
    effect.detach();
  });
});

describe("memory on high-DPR screens and across detach (ml-06fe)", () => {
  beforeEach(() => {
    vi.stubGlobal("WebGL2RenderingContext", FakeWebGL2);
    vi.stubGlobal("Worker", InProcessWorker);
    builds.length = 0;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    resetWarnings();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("at DPR 3 the shadow mask is drawn at DPR 2 and sampled up; at DPR 2 it is the drawing buffer's size", async () => {
    for (const [ratio, want] of [[3, [43, 32]], [2, [64, 48]]] as const) {
      const map = fakeMap({ tiles: true, pixelRatio: ratio });
      const effect = extrusions.attach({ map: map as never, layerId: "buildings", definition: def, params: {}, options: {} });
      await tick();
      const scene = await attached(map, { lighting: { shadows: {} } });
      await built(map);
      expect([scene.shadows!.stats.maskW, scene.shadows!.stats.maskH], `DPR ${ratio}`).toEqual(want);
      expect(map.fake.storage, `DPR ${ratio}`).toContainEqual(want);
      scene.detach();
      effect.detach();
    }
  });

  it("the composite samples the mask by its fraction of the frame, so a smaller mask covers the whole frame", () => {
    expect(SHADOW_COMPOSITE_SHADER).not.toContain("texelFetch");
    expect(SHADOW_COMPOSITE_SHADER).toContain("gl_FragCoord.xy / u_fx_size");
  });

  it("an effect with shadows, built and drawn, then detached: every GL object it created is deleted", async () => {
    const map = fakeMap({ tiles: true, pixelRatio: 3 });
    const effect = extrusions.attach({ map: map as never, layerId: "buildings", definition: def, params: {}, options: {} });
    await tick();
    const scene = await attached(map, { lighting: { shadows: {} } });
    await built(map);
    expect(scene.shadows!.stats.composites).toBeGreaterThan(0);
    expect(map.fake.liveCounts()["Texture"], "the mask, at least").toBeGreaterThan(0);
    scene.detach();
    effect.detach();
    expect(map.fake.liveCounts()).toEqual({});
  });
});
