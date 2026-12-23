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
  return { gl, calls, constant, named, mark: () => calls.length };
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

function fakeHost(field: GridField | undefined, options: { onScreen?: boolean } = {}) {
  const onScreen = options.onScreen ?? true;
  const map = {
    triggerRepaint: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
    getCanvas: () => ({ clientWidth: W, clientHeight: H }),
    // Equirectangular over the canvas; off screen, every pixel is sky (it never round-trips).
    unproject: ([x, y]: [number, number]) => (onScreen ? { lng: (x / W) * 360 - 180, lat: 90 - (y / H) * 180 } : { lng: 0, lat: 0 }),
    project: (p: { lng: number; lat: number }) => ({ x: ((p.lng + 180) / 360) * W, y: ((90 - p.lat) / 180) * H }),
  };
  const host: FlowHost = { map, warn: vi.fn(), getField: () => field };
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

function setup(paint: Record<string, unknown> = {}, field: GridField | undefined = windField(), options: { onScreen?: boolean } = {}) {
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
