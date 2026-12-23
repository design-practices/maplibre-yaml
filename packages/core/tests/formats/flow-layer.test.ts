/**
 * @file The flow layer's frame: particles, trails and the repaint loop (flow and field layers U4)
 *
 * @description
 * A `flow` layer runs its offscreen work in `prerender` (KTD7): it binds its
 * own framebuffer, fades the trail, steps the particles by transform
 * feedback (capped sub-steps) and draws them into the trail once, then puts
 * the viewport and framebuffer back. `render` composites the trail once per
 * world copy on screen (Mercator) or once (globe), coloured by
 * `flow-color`. The trail clears when the camera moves. The layer stops
 * asking for frames when its field is off screen, when the tab is hidden,
 * and under `prefers-reduced-motion` (one static frame). A new field swaps
 * the velocity texture without re-seeding the particles (R11). These run
 * against a fake context that records calls.
 */

import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { createFlowLayer } from "../../src/formats/lib/flow/index";
import type { FlowHost, ProjectionData, RenderArgs, ShaderData } from "../../src/formats/lib/flow/host";
import type { GridField } from "../../src/renderer/grid-host";
import { MAX_SUB_STEPS } from "../../src/formats/lib/flow/step-policy";

const W = 640;
const H = 400;

interface Call {
  name: string;
  args: unknown[];
}

/** A WebGL2 context that records every call; constants are distinct numbers, objects plain records. */
function fakeGl() {
  const calls: Call[] = [];
  const constants = new Map<string, number>();
  const constant = (name: string) => {
    let v = constants.get(name);
    if (v === undefined) constants.set(name, (v = 0x10000 + constants.size));
    return v;
  };
  let ids = 0;
  const answers: Record<string, (...a: unknown[]) => unknown> = {
    getExtension: () => null,
    getProgramParameter: () => true,
    getShaderParameter: () => true,
    getUniformLocation: (_p, name) => ({ uniform: name }),
    getAttribLocation: () => 0,
    isContextLost: () => false,
    getParameter: (pname) => {
      if (pname === constant("MAX_TEXTURE_SIZE")) return 16384;
      if (pname === constant("VIEWPORT")) return Int32Array.of(0, 0, W, H);
      if (pname === constant("FRAMEBUFFER_BINDING")) return { mapFramebuffer: true };
      return null;
    },
  };
  const target: Record<string, unknown> = { drawingBufferWidth: W, drawingBufferHeight: H };
  const gl = new Proxy(target, {
    get(t, prop) {
      if (typeof prop !== "string") return undefined;
      if (prop in t) return t[prop];
      if (/^[A-Z0-9_]+$/.test(prop)) return constant(prop);
      return (...args: unknown[]) => {
        calls.push({ name: prop, args });
        const answer = answers[prop];
        if (answer) return answer(...args);
        if (prop.startsWith("create")) return { [prop.slice(6)]: ++ids };
        return undefined;
      };
    },
  }) as unknown as WebGL2RenderingContext;
  const named = (name: string) => calls.filter((c) => c.name === name);
  return { gl, calls, constant, named, answers, mark: () => calls.length };
}

const MERCATOR: ShaderData = {
  variantName: "mercator",
  define: "#define PROJECTION_MERCATOR",
  vertexShaderPrelude: "uniform mat4 u_projection_matrix;\nvec4 projectTile(vec2 p) { return u_projection_matrix * vec4(p, 0.0, 1.0); }",
};
const GLOBE: ShaderData = { variantName: "globe", define: "#define GLOBE", vertexShaderPrelude: MERCATOR.vertexShaderPrelude };

/** Clip x = (2/3)·x − 1/3, clip y = 1 − 2y: world copies -1, 0 and 1 are on screen. */
function threeWorlds(shift = 0): ProjectionData {
  const m = new Float64Array(16);
  m[0] = 2 / 3;
  m[5] = -2;
  m[10] = 1;
  m[12] = -1 / 3 + shift;
  m[13] = 1;
  m[15] = 1;
  return { mainMatrix: m, fallbackMatrix: m, tileMercatorCoords: [0, 0, 1, 1], clippingPlane: [0, 0, 0, 0], projectionTransition: 0 };
}

const frameArgs = (shaderData: ShaderData = MERCATOR, data: ProjectionData = threeWorlds()): RenderArgs => ({ shaderData, defaultProjectionData: data });

/** A global vector field, 10° nodes, wrapping. */
function windField(u = 5): GridField {
  const nx = 36;
  const ny = 19;
  return {
    kind: "vector",
    grid: { nx, ny, lo1: -180, la1: 90, dx: 10, dy: 10 },
    bounds: [-185, -95, 175, 95],
    wraps: true,
    nx,
    ny,
    sample: () => ({ u, v: 0, speed: Math.abs(u) }),
    values: () => ({ u: new Float32Array(nx * ny).fill(u), v: new Float32Array(nx * ny), missing: new Uint8Array(nx * ny) }),
  } as unknown as GridField;
}

interface HostOptions {
  /** Read on every unproject, so a test can pan the field on and off screen. */
  onScreen?: boolean;
}

function fakeHost(field: GridField | undefined, options: HostOptions = {}) {
  const map: Record<string, unknown> & { triggerRepaint: ReturnType<typeof vi.fn>; on: ReturnType<typeof vi.fn>; off: ReturnType<typeof vi.fn> } = {
    triggerRepaint: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
    getCanvas: () => ({ clientWidth: W, clientHeight: H }),
    // Equirectangular over the canvas; off screen, every pixel is sky (it never round-trips).
    unproject: ([x, y]: [number, number]) => ((options.onScreen ?? true) ? { lng: (x / W) * 360 - 180, lat: 90 - (y / H) * 180 } : { lng: 0, lat: 0 }),
    project: (p: { lng: number; lat: number }) => ({ x: ((p.lng + 180) / 360) * W, y: ((90 - p.lat) / 180) * H }),
  };
  const host: FlowHost = { map: map as unknown as FlowHost["map"], warn: vi.fn(), getField: () => field };
  return { host, map };
}

let now = 1000;
beforeEach(() => {
  now = 1000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setup(paint: Record<string, unknown> = {}, field: GridField | undefined = windField(), options: HostOptions = {}) {
  const h = fakeHost(field, options);
  const f = fakeGl();
  const layer = createFlowLayer(h.host, { id: "wind", paint });
  layer.onAdd({}, f.gl);
  /** One MapLibre frame: prerender, then render. */
  const frame = (a: RenderArgs = frameArgs(), advance = 16) => {
    now += advance;
    layer.prerender!(f.gl, a);
    layer.render(f.gl, a);
  };
  return { h, f, layer, frame };
}

const isTrailClear = (f: ReturnType<typeof fakeGl>, c: Call) => c.name === "clear" && c.args[0] === f.constant("COLOR_BUFFER_BIT");

describe("the flow layer's prerender", () => {
  it("binds its own framebuffer for the trail, then restores the map's framebuffer and viewport", () => {
    const { f, frame } = setup();
    frame();
    const binds = f.named("bindFramebuffer");
    expect(binds.length).toBeGreaterThanOrEqual(2);
    const own = binds[0]!.args[1] as Record<string, number>;
    expect(own).toHaveProperty("Framebuffer");
    // The last bind puts the map's framebuffer back; the last viewport is the one it had.
    expect(binds[binds.length - 1]!.args[1]).toEqual({ mapFramebuffer: true });
    const viewports = f.named("viewport");
    expect(viewports[viewports.length - 1]!.args).toEqual([0, 0, W, H]);
    expect(f.named("framebufferTexture2D")).toHaveLength(1);
    expect(f.named("texImage2D").some((c) => c.args[3] === W && c.args[4] === H)).toBe(true);
  });

  it("steps the particles by transform feedback and draws them into the trail once per world copy, once per frame", () => {
    const { f, frame } = setup();
    frame();
    // Three world copies on screen in Mercator: one instanced draw each, one propagate.
    expect(f.named("drawArraysInstanced")).toHaveLength(3);
    expect(f.named("beginTransformFeedback")).toHaveLength(1);
    expect(f.named("drawArraysInstanced")[0]!.args[3]).toBe(1250); // 5000 at 1280 × 800, scaled to 640 × 400
  });

  it("a slow frame runs capped sub-steps but still draws the particles once", () => {
    const { f, layer, frame } = setup({ "flow-speed": 50 });
    frame();
    const mark = f.mark();
    // A 300 ms frame: dt clamps to 50 ms, and fast particles want more sub-steps than the cap.
    now += 300;
    layer.prerender!(f.gl, frameArgs());
    const after = f.calls.slice(mark);
    expect(after.filter((c) => c.name === "beginTransformFeedback")).toHaveLength(MAX_SUB_STEPS);
    expect(after.filter((c) => c.name === "drawArraysInstanced")).toHaveLength(3);
  });

  it("clears the trail when the camera moves, and only then", () => {
    const { f, frame } = setup();
    frame();
    let mark = f.mark();
    frame();
    expect(f.calls.slice(mark).filter((c) => isTrailClear(f, c))).toHaveLength(0);
    mark = f.mark();
    frame(frameArgs(MERCATOR, threeWorlds(0.01)));
    expect(f.calls.slice(mark).filter((c) => isTrailClear(f, c))).toHaveLength(1);
    // A projection transition step is a camera change too.
    mark = f.mark();
    frame(frameArgs(MERCATOR, { ...threeWorlds(0.01), projectionTransition: 0.5 }));
    expect(f.calls.slice(mark).filter((c) => isTrailClear(f, c))).toHaveLength(1);
  });

  it("reallocates and clears the trail when the canvas resizes", () => {
    const { f, layer, frame } = setup();
    frame();
    const mark = f.mark();
    Object.defineProperty(f.gl, "drawingBufferWidth", { value: W * 2 });
    layer.prerender!(f.gl, frameArgs());
    const after = f.calls.slice(mark);
    expect(after.some((c) => c.name === "texImage2D" && c.args[3] === W * 2)).toBe(true);
    expect(after.filter((c) => isTrailClear(f, c)).length).toBeGreaterThanOrEqual(1);
  });
});

describe("the flow layer's render", () => {
  it("composites the trail once per world copy on screen in Mercator, premultiplied", () => {
    const { f, frame } = setup();
    frame();
    expect(f.named("drawElements")).toHaveLength(3);
    const blend = f.named("blendFunc");
    expect(blend[blend.length - 1]!.args).toEqual([f.constant("ONE"), f.constant("ONE_MINUS_SRC_ALPHA")]);
  });

  it("composites once on the globe, and draws the particles once", () => {
    const { f, frame } = setup();
    frame(frameArgs(GLOBE));
    expect(f.named("drawElements")).toHaveLength(1);
    expect(f.named("drawArraysInstanced")).toHaveLength(1);
  });

  it("keeps the animation going while it is on screen: one repaint per rendered frame", () => {
    const { h, frame } = setup();
    frame();
    h.map.triggerRepaint.mockClear();
    frame();
    frame();
    expect(h.map.triggerRepaint).toHaveBeenCalledTimes(2);
  });

  it("asks for no frames while its field is off screen", () => {
    const { h, frame } = setup({}, windField(), { onScreen: false });
    frame();
    h.map.triggerRepaint.mockClear();
    frame();
    expect(h.map.triggerRepaint).not.toHaveBeenCalled();
  });

  it("asks for no frames while the tab is hidden, and resumes with a fresh clock when it shows", () => {
    const { h, f, frame, layer } = setup();
    frame();
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    h.map.triggerRepaint.mockClear();
    frame();
    expect(h.map.triggerRepaint).not.toHaveBeenCalled();
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(h.map.triggerRepaint).toHaveBeenCalledTimes(1);
    // A long time hidden is no long step: the first frame back is one nominal step.
    const mark = f.mark();
    now += 250;
    layer.prerender!(f.gl, frameArgs());
    expect(f.calls.slice(mark).filter((c) => c.name === "beginTransformFeedback")).toHaveLength(1);
  });

  it("under prefers-reduced-motion, draws one static frame of particles and asks for no more", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce"), media: q }));
    const { h, f, frame } = setup();
    frame();
    expect(f.named("drawArraysInstanced").length).toBeGreaterThan(0);
    expect(f.named("drawElements")).toHaveLength(3);
    h.map.triggerRepaint.mockClear();
    const mark = f.mark();
    frame();
    frame();
    expect(h.map.triggerRepaint).not.toHaveBeenCalled();
    // The static trail is composited, not redrawn.
    const after = f.calls.slice(mark);
    expect(after.filter((c) => c.name === "drawArraysInstanced")).toHaveLength(0);
    expect(after.filter((c) => c.name === "drawElements")).toHaveLength(6);
  });
});

describe("the flow layer's field", () => {
  it("a new field swaps the velocity texture without re-seeding the particles (R11)", () => {
    const { h, f, layer, frame } = setup();
    frame();
    const mark = f.mark();
    layer.setField(windField(9));
    expect(h.map.triggerRepaint).toHaveBeenCalled();
    frame();
    const after = f.calls.slice(mark);
    // The velocity texture is uploaded again ...
    expect(after.some((c) => c.name === "texImage2D" && c.args[2] === f.constant("RG32F"))).toBe(true);
    // ... and no particle buffer is refilled.
    expect(after.filter((c) => c.name === "bufferData" || c.name === "bufferSubData")).toHaveLength(0);
  });

  it("a flow-count change re-seeds the particles at the new count", () => {
    const { f, layer, frame } = setup();
    frame();
    layer.setPaint({ "flow-count": 100 });
    const mark = f.mark();
    frame();
    const after = f.calls.slice(mark);
    expect(after.filter((c) => c.name === "bufferData").length).toBeGreaterThan(0);
    expect(after.find((c) => c.name === "drawArraysInstanced")!.args[3]).toBe(25);
  });

  it("onRemove deletes its buffers, framebuffer and listeners", () => {
    const { f, layer, frame } = setup();
    const remove = vi.spyOn(document, "removeEventListener");
    frame();
    layer.onRemove({}, f.gl);
    expect(f.named("deleteFramebuffer")).toHaveLength(1);
    expect(f.named("deleteTransformFeedback")).toHaveLength(1);
    expect(f.named("deleteBuffer").length).toBeGreaterThanOrEqual(4);
    expect(remove).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
  });
});

// ---------------------------------------------------------------- review fixes

/** The spawn-table uploads among `calls`: the RGBA32F texImage2D. */
const spawnUploads = (f: ReturnType<typeof fakeGl>, calls: Call[]) => calls.filter((c) => c.name === "texImage2D" && c.args[2] === f.constant("RGBA32F"));
/** The value last given to uniform `name` by `method` among `calls`. */
const uniformValues = (calls: Call[], method: string, name: string) =>
  calls.filter((c) => c.name === method && (c.args[0] as { uniform?: string } | null)?.uniform === name).map((c) => c.args[1]);

/** A fake `MediaQueryList` whose `matches` a test flips, firing `change`. */
function fakeMotionQuery(matches: boolean) {
  const listeners = new Set<(e: unknown) => void>();
  const mql = {
    matches,
    media: "(prefers-reduced-motion: reduce)",
    addEventListener: vi.fn((type: string, fn: (e: unknown) => void) => type === "change" && listeners.add(fn)),
    removeEventListener: vi.fn((type: string, fn: (e: unknown) => void) => type === "change" && listeners.delete(fn)),
    flip(next: boolean) {
      mql.matches = next;
      for (const fn of [...listeners]) fn({ matches: next });
    },
    listeners,
  };
  vi.stubGlobal("matchMedia", () => mql);
  return mql;
}

describe("the flow layer's spawn table while the camera moves", () => {
  it("rebuilds at most every other moving frame: two uploads over three moving frames", () => {
    const { f, frame } = setup();
    frame();
    frame(); // still: the camera starts moving from rest
    const mark = f.mark();
    frame(frameArgs(MERCATOR, threeWorlds(0.01)));
    frame(frameArgs(MERCATOR, threeWorlds(0.02)));
    frame(frameArgs(MERCATOR, threeWorlds(0.03)));
    expect(spawnUploads(f, f.calls.slice(mark))).toHaveLength(2);
  });

  it("a table skipped on the last moving frame is rebuilt on the next still frame, and drawing resumes", () => {
    const { f, frame } = setup();
    frame();
    frame();
    frame(frameArgs(MERCATOR, threeWorlds(0.01))); // rebuilt
    frame(frameArgs(MERCATOR, threeWorlds(0.02))); // skipped
    const mark = f.mark();
    frame(frameArgs(MERCATOR, threeWorlds(0.02))); // still
    const after = f.calls.slice(mark);
    expect(spawnUploads(f, after)).toHaveLength(1);
    expect(after.filter((c) => c.name === "drawArraysInstanced").length).toBeGreaterThan(0);
  });

  it("panning from off screen onto the field never leaves an empty stale table behind (no stall)", () => {
    const options: HostOptions = { onScreen: false };
    const { h, f, frame } = setup({}, windField(), options);
    frame(); // off screen: the table accepts nowhere
    options.onScreen = true;
    h.map.triggerRepaint.mockClear();
    const mark = f.mark();
    // The camera pans onto the field; MapLibre may send no frame after this one.
    frame(frameArgs(MERCATOR, threeWorlds(0.01)));
    const drew = f.calls.slice(mark).some((c) => c.name === "drawArraysInstanced");
    // Either this frame draws, or it asks for the frame that will.
    expect(drew || h.map.triggerRepaint.mock.calls.length > 0).toBe(true);
    expect(drew).toBe(true);
  });
});

describe("the flow layer under reduced motion", () => {
  it("a paint change clears the still frame before drawing the new one", () => {
    fakeMotionQuery(true);
    const { f, layer, frame } = setup();
    frame();
    layer.setPaint({ "flow-size": 3 });
    const mark = f.mark();
    frame();
    const after = f.calls.slice(mark);
    const clear = after.findIndex((c) => isTrailClear(f, c));
    const draw = after.findIndex((c) => c.name === "drawArraysInstanced");
    expect(draw).toBeGreaterThanOrEqual(0);
    expect(clear).toBeGreaterThanOrEqual(0);
    expect(clear).toBeLessThan(draw);
  });

  it("the still frame draws every particle at full size, however young (u_growth ≤ 0 is the still mode)", () => {
    fakeMotionQuery(true);
    const { f, frame } = setup();
    frame();
    const growth = uniformValues(f.calls, "uniform1f", "u_growth") as number[];
    expect(growth.length).toBeGreaterThan(0);
    expect(growth[growth.length - 1]).toBeLessThanOrEqual(0);
  });

  it("turning reduced motion off resumes the animation", () => {
    const mql = fakeMotionQuery(true);
    const { h, f, frame, layer } = setup();
    frame();
    frame();
    h.map.triggerRepaint.mockClear();
    mql.flip(false);
    expect(h.map.triggerRepaint).toHaveBeenCalledTimes(1);
    const mark = f.mark();
    frame();
    expect(f.calls.slice(mark).some((c) => c.name === "beginTransformFeedback")).toBe(true);
    expect(h.map.triggerRepaint).toHaveBeenCalledTimes(2);
    layer.onRemove({}, f.gl);
    expect(mql.listeners.size).toBe(0);
  });
});

describe("the flow layer's particle program", () => {
  it("has a still mode and a shrink window no longer than half the particle's life", async () => {
    const { flowPrograms } = await import("../../src/formats/lib/flow/particles");
    const vertex = flowPrograms("void main() {}").particles!.vertex;
    expect(vertex).toMatch(/u_growth\s*<=\s*0\.0/);
    expect(vertex).toMatch(/min\(\s*0\.1\s*,\s*0\.5\s*\*\s*u_max_age\s*\)/);
  });
});

describe("the flow layer over a calm field", () => {
  it("an all-calm field (max speed 0) asks for no frames", () => {
    const { h, frame } = setup({}, windField(0));
    frame();
    h.map.triggerRepaint.mockClear();
    frame();
    frame();
    expect(h.map.triggerRepaint).not.toHaveBeenCalled();
  });
});

describe("the flow layer's per-frame setup", () => {
  it("binds the propagate program and the spawn table once per frame, however many sub-steps", () => {
    const { f, layer, frame } = setup({ "flow-speed": 50 });
    frame();
    const propagate = f.named("getUniformLocation").find((c) => c.args[1] === "u_spawn_table")!.args[0];
    const upload = f.calls.findIndex((c) => c.name === "texImage2D" && c.args[2] === f.constant("RGBA32F"));
    const spawnTexture = f.calls
      .slice(0, upload)
      .reverse()
      .find((c) => c.name === "bindTexture")!.args[1];
    const mark = f.mark();
    now += 300;
    layer.prerender!(f.gl, frameArgs());
    const after = f.calls.slice(mark);
    expect(after.filter((c) => c.name === "beginTransformFeedback")).toHaveLength(MAX_SUB_STEPS);
    expect(after.filter((c) => c.name === "useProgram" && c.args[0] === propagate)).toHaveLength(1);
    expect(after.filter((c) => c.name === "bindTexture" && c.args[1] === spawnTexture)).toHaveLength(1);
    // Each sub-step still gets its own seed and dt.
    expect(uniformValues(after, "uniform1ui", "u_seed")).toHaveLength(MAX_SUB_STEPS);
    expect(uniformValues(after, "uniform1f", "u_dt")).toHaveLength(MAX_SUB_STEPS);
  });
});

describe("the flow layer's speed in metres", () => {
  it("u_metres_per_second is flow-speed × PIXELS_PER_SECOND × the metres per CSS pixel at the centre", async () => {
    const { PIXELS_PER_SECOND } = await import("../../src/formats/lib/flow/particles");
    const h = fakeHost(windField());
    // At the centre, one CSS pixel spans 0.001° of longitude on the equator.
    h.map.unproject = ([x, y]: [number, number]) => ({ lng: (x - W / 2) * 0.001, lat: (H / 2 - y) * 0.001 });
    h.map.project = (p: { lng: number; lat: number }) => ({ x: p.lng / 0.001 + W / 2, y: H / 2 - p.lat / 0.001 });
    const f = fakeGl();
    const layer = createFlowLayer(h.host, { id: "wind", paint: { "flow-speed": 2 } });
    layer.onAdd({}, f.gl);
    now += 16;
    layer.prerender!(f.gl, frameArgs());
    // Independently: on the equator a great-circle arc is R·Δλ (mean radius, as MapLibre's).
    const metresPerPixel = 6371008.8 * (0.001 * Math.PI) / 180;
    expect(metresPerPixel).toBeCloseTo(111.195, 3);
    const values = uniformValues(f.calls, "uniform1f", "u_metres_per_second") as number[];
    expect(values.length).toBeGreaterThan(0);
    expect(values[values.length - 1]).toBeCloseTo(2 * PIXELS_PER_SECOND * metresPerPixel, 6);
  });
});

describe("the flow layer's failure paths", () => {
  it("prerender puts back the framebuffer, viewport and blend equation when a GL call throws", () => {
    const { f, layer, frame } = setup();
    frame();
    let thrown = false;
    f.answers.beginTransformFeedback = () => {
      if (thrown) return undefined;
      thrown = true;
      throw new Error("boom");
    };
    const mark = f.mark();
    now += 16;
    expect(() => layer.prerender!(f.gl, frameArgs())).toThrow("boom");
    const after = f.calls.slice(mark);
    const binds = after.filter((c) => c.name === "bindFramebuffer");
    expect(binds[binds.length - 1]!.args[1]).toEqual({ mapFramebuffer: true });
    const viewports = after.filter((c) => c.name === "viewport");
    expect(viewports[viewports.length - 1]!.args).toEqual([0, 0, W, H]);
    const equations = after.filter((c) => c.name === "blendEquation");
    expect(equations[equations.length - 1]!.args).toEqual([f.constant("FUNC_ADD")]);
    // The next frame draws as usual.
    const next = f.mark();
    frame();
    expect(f.calls.slice(next).some((c) => c.name === "drawArraysInstanced")).toBe(true);
  });

  it("is absent, once, on a map that can't project points", () => {
    const h = fakeHost(windField());
    delete h.map.project;
    delete h.map.unproject;
    const f = fakeGl();
    const layer = createFlowLayer(h.host, { id: "wind", paint: {} });
    layer.onAdd({}, f.gl);
    for (let i = 0; i < 3; i++) {
      now += 16;
      layer.prerender!(f.gl, frameArgs());
      layer.render(f.gl, frameArgs());
    }
    expect(h.host.warn).toHaveBeenCalledTimes(1);
    expect(String((h.host.warn as ReturnType<typeof vi.fn>).mock.calls[0]![0])).toMatch(/can't project/);
    expect(f.named("drawArraysInstanced")).toHaveLength(0);
    expect(f.named("drawElements")).toHaveLength(0);
  });

  it("survives a lost and restored context: resources made again, particles re-seeded", () => {
    const { h, f, frame } = setup();
    frame();
    const handler = (name: string) => h.map.on.mock.calls.find((c) => c[0] === name)![1] as () => void;
    f.answers.isContextLost = () => true;
    handler("webglcontextlost")();
    // While lost, frames draw nothing and don't throw.
    let mark = f.mark();
    expect(() => frame()).not.toThrow();
    expect(f.calls.slice(mark).some((c) => c.name === "drawArraysInstanced")).toBe(false);
    f.answers.isContextLost = () => false;
    h.map.triggerRepaint.mockClear();
    handler("webglcontextrestored")();
    expect(h.map.triggerRepaint).toHaveBeenCalled();
    mark = f.mark();
    expect(() => frame()).not.toThrow();
    const after = f.calls.slice(mark);
    expect(after.some((c) => c.name === "createTransformFeedback")).toBe(true);
    expect(after.some((c) => c.name === "createFramebuffer")).toBe(true);
    expect(after.filter((c) => c.name === "bufferData").length).toBeGreaterThanOrEqual(4); // two particle pairs
    expect(after.filter((c) => c.name === "drawArraysInstanced")).toHaveLength(3);
  });
});
