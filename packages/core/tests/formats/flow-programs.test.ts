/**
 * @file The flow chunk's program cache and custom-layer lifecycle (flow and field layers U2)
 *
 * @description
 * Projection comes only from MapLibre's custom-layer prelude (KTD3): a
 * program is assembled from `#version 300 es`, `shaderData.vertexShaderPrelude`,
 * `shaderData.define` and a body, compiled the first time its
 * `shaderData.variantName` is seen and cached after; with
 * `KHR_parallel_shader_compile` the layer skips drawing (keeping the repaint
 * loop alive) until the link completes. Uniforms the prelude doesn't declare
 * (Mercator declares only `u_projection_matrix`) are skipped, and 6.x's
 * float64 matrices go up as float32. Without WebGL2, or on a maplibre-gl
 * whose render arguments carry no `shaderData` (4.x), the layer warns once and
 * draws nothing (R9). These run against a fake context that records calls.
 */

import { describe, it, expect, vi } from "vitest";
import { ProgramCache, fragmentSource, setProjectionUniforms, vertexSource } from "../../src/formats/lib/flow/programs";
import { GridGlLayer, createFieldLayer, createFlowLayer } from "../../src/formats/lib/flow/index";
import type { FlowHost, ProjectionData, RenderArgs, ShaderData } from "../../src/formats/lib/flow/host";
import type { GridField } from "../../src/renderer/grid-host";

const COMPLETION_STATUS_KHR = 0x91b1;

interface FakeGl {
  gl: WebGL2RenderingContext;
  calls: { name: string; args: unknown[] }[];
  count(name: string): number;
  /** Whether the next completion polls answer done (parallel compile). */
  complete: boolean;
  /** Whether links succeed. */
  links: boolean;
  /** The uniform names the "linked" program declares; others answer null. */
  declared: Set<string>;
}

function fakeGl(options: { parallel?: boolean; webgl2?: boolean } = {}): FakeGl {
  const state: FakeGl = {
    gl: undefined as unknown as WebGL2RenderingContext,
    calls: [],
    count: (name) => state.calls.filter((c) => c.name === name).length,
    complete: false,
    links: true,
    declared: new Set(["u_projection_matrix", "u_projection_fallback_matrix", "u_projection_tile_mercator_coords", "u_projection_clipping_plane", "u_projection_transition"]),
  };
  let ids = 0;
  const constants: Record<string, number> = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    TEXTURE_2D: 0x0de1,
    R32F: 0x822e,
    RG32F: 0x8230,
    RED: 0x1903,
    RG: 0x8227,
    RGBA: 0x1908,
    RGBA8: 0x8058,
    FLOAT: 0x1406,
    UNSIGNED_BYTE: 0x1401,
    NEAREST: 0x2600,
    LINEAR: 0x2601,
    CLAMP_TO_EDGE: 0x812f,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    UNPACK_ALIGNMENT: 0x0cf5,
    INTERLEAVED_ATTRIBS: 0x8c8c,
    SEPARATE_ATTRIBS: 0x8c8d,
  };
  const record =
    (name: string, answer?: (...args: unknown[]) => unknown) =>
    (...args: unknown[]) => {
      state.calls.push({ name, args });
      return answer?.(...args);
    };
  const gl: Record<string, unknown> = {
    ...constants,
    getExtension: record("getExtension", (name) => (name === "KHR_parallel_shader_compile" && options.parallel ? { COMPLETION_STATUS_KHR } : null)),
    createShader: record("createShader", () => ({ shader: ++ids })),
    shaderSource: record("shaderSource"),
    compileShader: record("compileShader"),
    getShaderParameter: record("getShaderParameter", () => true),
    getShaderInfoLog: record("getShaderInfoLog", () => "ERROR: 0:1: bad"),
    deleteShader: record("deleteShader"),
    createProgram: record("createProgram", () => ({ program: ++ids })),
    attachShader: record("attachShader"),
    transformFeedbackVaryings: record("transformFeedbackVaryings"),
    linkProgram: record("linkProgram"),
    getProgramParameter: record("getProgramParameter", (_p, pname) =>
      pname === COMPLETION_STATUS_KHR ? state.complete : pname === constants.LINK_STATUS ? state.links : true
    ),
    getProgramInfoLog: record("getProgramInfoLog", () => "link failed"),
    deleteProgram: record("deleteProgram"),
    useProgram: record("useProgram"),
    getUniformLocation: record("getUniformLocation", (_p, name) => (state.declared.has(name as string) ? { uniform: name } : null)),
    getAttribLocation: record("getAttribLocation", () => 0),
    uniformMatrix4fv: record("uniformMatrix4fv"),
    uniform4fv: record("uniform4fv"),
    uniform1f: record("uniform1f"),
    createTexture: record("createTexture", () => ({ texture: ++ids })),
    deleteTexture: record("deleteTexture"),
    bindTexture: record("bindTexture"),
    texParameteri: record("texParameteri"),
    texImage2D: record("texImage2D"),
    pixelStorei: record("pixelStorei"),
    drawArrays: record("drawArrays"),
    isContextLost: () => false,
  };
  if (options.webgl2 !== false) {
    gl.texStorage2D = record("texStorage2D");
    gl.createTransformFeedback = record("createTransformFeedback", () => ({ tf: ++ids }));
  }
  state.gl = gl as unknown as WebGL2RenderingContext;
  return state;
}

const MERCATOR: ShaderData = {
  variantName: "mercator",
  define: "#define PROJECTION_MERCATOR",
  vertexShaderPrelude: "const float PI = 3.141592653589793;\nuniform mat4 u_projection_matrix;\nvec4 projectTile(vec2 p) { return u_projection_matrix * vec4(p, 0.0, 1.0); }",
};
const GLOBE: ShaderData = {
  variantName: "globe",
  define: "#define GLOBE",
  vertexShaderPrelude: "const float PI = 3.141592653589793;\nuniform mat4 u_projection_matrix;\nout highp float v_projection_tile_x;\nvec4 projectTile(vec2 p) { return vec4(p, 0.0, 1.0); }",
};

function projection(): ProjectionData {
  return {
    mainMatrix: Float64Array.from({ length: 16 }, (_, i) => i + 0.5),
    fallbackMatrix: Float64Array.from({ length: 16 }, (_, i) => -i),
    tileMercatorCoords: [0, 0, 1, 1],
    clippingPlane: [0, 0, 1, 0],
    projectionTransition: 0.25,
  };
}

const args = (shaderData: ShaderData = MERCATOR): RenderArgs => ({ shaderData, defaultProjectionData: projection() });

const SOURCES = { draw: { vertex: "in vec2 a_pos;\nvoid main() { gl_Position = projectTile(a_pos); }", fragment: "out vec4 o;\nvoid main() { o = vec4(1.0); }" } };

describe("shader assembly", () => {
  it("is #version 300 es, the prelude, the define, then the body; the prelude's varyings are never redeclared", () => {
    const src = vertexSource(GLOBE, SOURCES.draw.vertex);
    expect(src.startsWith("#version 300 es\n")).toBe(true);
    expect(src).toBe(`#version 300 es\n${GLOBE.vertexShaderPrelude}\n${GLOBE.define}\n${SOURCES.draw.vertex}`);
    expect(src.match(/v_projection_tile_x/g)).toHaveLength(1);
    expect(fragmentSource("void main() {}").startsWith("#version 300 es\nprecision highp float;\n")).toBe(true);
  });
});

describe("ProgramCache", () => {
  it("compiles a projected program the first time its variant is seen, and reuses it after", () => {
    const f = fakeGl();
    const cache = new ProgramCache(f.gl, SOURCES, () => {});
    const a = cache.get("draw", MERCATOR);
    expect(a).not.toBeNull();
    expect(f.count("linkProgram")).toBe(1);
    expect(cache.get("draw", MERCATOR)).toBe(a);
    expect(f.count("linkProgram")).toBe(1);
    // The globe variant is another program, compiled on its first sight.
    const b = cache.get("draw", GLOBE);
    expect(b).not.toBe(a);
    expect(f.count("linkProgram")).toBe(2);
    cache.get("draw", GLOBE);
    cache.get("draw", MERCATOR);
    expect(f.count("linkProgram")).toBe(2);
    // The shader text carried the variant's prelude.
    const sources = f.calls.filter((c) => c.name === "shaderSource").map((c) => c.args[1] as string);
    expect(sources.some((s) => s.includes("#define GLOBE"))).toBe(true);
    expect(sources.some((s) => s.includes("#define PROJECTION_MERCATOR"))).toBe(true);
  });

  it("an unprojected program (no prelude) is compiled once, whatever the variant", () => {
    const f = fakeGl();
    const cache = new ProgramCache(f.gl, { step: { vertex: "void main() {}", fragment: "void main() {}", projected: false, feedback: { varyings: ["v_pos"], mode: "separate" } } }, () => {});
    expect(cache.get("step", MERCATOR)).not.toBeNull();
    expect(cache.get("step", GLOBE)).not.toBeNull();
    expect(f.count("linkProgram")).toBe(1);
    const tf = f.calls.find((c) => c.name === "transformFeedbackVaryings")!;
    expect(tf.args[1]).toEqual(["v_pos"]);
    expect(tf.args[2]).toBe(0x8c8d);
    const src = f.calls.find((c) => c.name === "shaderSource")!.args[1] as string;
    expect(src).not.toContain("projectTile");
  });

  it("with KHR_parallel_shader_compile, answers null until the link completes, without blocking on status", () => {
    const f = fakeGl({ parallel: true });
    const cache = new ProgramCache(f.gl, SOURCES, () => {});
    expect(cache.get("draw", MERCATOR)).toBeNull();
    expect(cache.get("draw", MERCATOR)).toBeNull();
    // Not linked again while pending, and no blocking compile-status query.
    expect(f.count("linkProgram")).toBe(1);
    expect(f.count("getShaderParameter")).toBe(0);
    f.complete = true;
    expect(cache.get("draw", MERCATOR)).not.toBeNull();
    expect(f.count("linkProgram")).toBe(1);
  });

  it("a failed link reports once with the driver's log, and stays null", () => {
    const f = fakeGl();
    f.links = false;
    const onError = vi.fn();
    const cache = new ProgramCache(f.gl, SOURCES, onError);
    expect(cache.get("draw", MERCATOR)).toBeNull();
    expect(cache.get("draw", MERCATOR)).toBeNull();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]![0]).toMatch(/link failed|bad/);
    expect(f.count("linkProgram")).toBe(1);
  });

  it("dispose deletes every program it made", () => {
    const f = fakeGl();
    const cache = new ProgramCache(f.gl, SOURCES, () => {});
    cache.get("draw", MERCATOR);
    cache.get("draw", GLOBE);
    cache.dispose();
    expect(f.count("deleteProgram")).toBe(2);
  });
});

describe("setProjectionUniforms", () => {
  it("sets what the program declares, skips what it doesn't (Mercator's prelude has only u_projection_matrix), and converts float64 to float32", () => {
    const f = fakeGl();
    f.declared = new Set(["u_projection_matrix"]);
    const program = new ProgramCache(f.gl, SOURCES, () => {}).get("draw", MERCATOR)!;
    setProjectionUniforms(f.gl, program, projection());
    expect(f.count("uniformMatrix4fv")).toBe(1);
    expect(f.count("uniform4fv")).toBe(0);
    expect(f.count("uniform1f")).toBe(0);
    const m = f.calls.find((c) => c.name === "uniformMatrix4fv")!.args[2];
    expect(m).toBeInstanceOf(Float32Array);
    expect([...(m as Float32Array)]).toEqual(Array.from({ length: 16 }, (_, i) => i + 0.5));
  });

  it("sets all five on the globe", () => {
    const f = fakeGl();
    const program = new ProgramCache(f.gl, SOURCES, () => {}).get("draw", GLOBE)!;
    setProjectionUniforms(f.gl, program, projection());
    expect(f.count("uniformMatrix4fv")).toBe(2);
    expect(f.count("uniform4fv")).toBe(2);
    expect(f.calls.find((c) => c.name === "uniform1f")!.args[1]).toBe(0.25);
  });

  it("looks each location up once per program", () => {
    const f = fakeGl();
    const program = new ProgramCache(f.gl, SOURCES, () => {}).get("draw", GLOBE)!;
    setProjectionUniforms(f.gl, program, projection());
    setProjectionUniforms(f.gl, program, projection());
    expect(f.count("getUniformLocation")).toBe(5);
  });
});

// ---------------------------------------------------------------------------
// The layer
// ---------------------------------------------------------------------------

type Listener = (...a: unknown[]) => void;

function fakeHost(field?: GridField) {
  const listeners = new Map<string, Set<Listener>>();
  const warn = vi.fn();
  const map = {
    triggerRepaint: vi.fn(),
    on: vi.fn((type: string, fn: Listener) => void (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(fn)),
    off: vi.fn((type: string, fn: Listener) => void listeners.get(type)?.delete(fn)),
  };
  let current = field;
  const host: FlowHost = { map, warn, getField: () => current };
  return {
    host,
    warn,
    map,
    fire: (type: string) => [...(listeners.get(type) ?? [])].forEach((fn) => fn()),
    listening: (type: string) => listeners.get(type)?.size ?? 0,
    setCurrent: (f: GridField | undefined) => (current = f),
  };
}

function scalarField(): GridField {
  return {
    kind: "scalar",
    grid: { nx: 2, ny: 1, lo1: 0, la1: 0, dx: 1, dy: 1 },
    nx: 2,
    ny: 1,
    values: () => ({ value: Float32Array.from([0, 10]), missing: new Uint8Array(2) }),
  } as unknown as GridField;
}

/** A layer whose draw is observable. */
class Probe extends GridGlLayer {
  draws: string[] = [];
  constructor(host: FlowHost) {
    super(host, { id: "probe", kind: "field", sources: SOURCES, fallbackColor: "#808080", rampKey: "field-color" });
  }
  protected override draw(_gl: WebGL2RenderingContext, a: RenderArgs): void {
    const p = this.program("draw", a.shaderData);
    if (p) this.draws.push(a.shaderData.variantName);
  }
}

describe("GridGlLayer", () => {
  it("is a MapLibre custom layer whose id is the document layer's", () => {
    const { host } = fakeHost();
    for (const layer of [createFieldLayer(host, { id: "temp" }), createFlowLayer(host, { id: "wind" })]) {
      expect(layer.type).toBe("custom");
      expect(layer.renderingMode).toBe("2d");
      expect(typeof layer.onAdd).toBe("function");
      expect(typeof layer.render).toBe("function");
      expect(typeof layer.onRemove).toBe("function");
      expect(typeof layer.setField).toBe("function");
      expect(typeof layer.setPaint).toBe("function");
    }
    expect(createFieldLayer(host, { id: "temp" }).id).toBe("temp");
    // Only the flow layer draws offscreen (its trails, U4).
    expect("prerender" in createFieldLayer(host, { id: "temp" })).toBe(false);
    expect(typeof createFlowLayer(host, { id: "wind" }).prerender).toBe("function");
  });

  it("without WebGL2, warns once and draws nothing", () => {
    const h = fakeHost(scalarField());
    const f = fakeGl({ webgl2: false });
    const layer = new Probe(h.host);
    layer.onAdd({}, f.gl);
    layer.render(f.gl, args());
    layer.render(f.gl, args());
    expect(layer.draws).toEqual([]);
    expect(h.warn).toHaveBeenCalledTimes(1);
    expect(h.warn.mock.calls[0]![0]).toMatch(/"probe".*not drawn.*WebGL2.*the rest of the map renders/);
    expect(f.count("createProgram")).toBe(0);
  });

  it("on render arguments with no shaderData (maplibre-gl 4), warns once and draws nothing", () => {
    const h = fakeHost(scalarField());
    const f = fakeGl();
    const layer = new Probe(h.host);
    layer.onAdd({}, f.gl);
    const matrix = new Float32Array(16);
    (layer.render as (gl: WebGL2RenderingContext, m: unknown) => void)(f.gl, matrix);
    (layer.render as (gl: WebGL2RenderingContext, m: unknown) => void)(f.gl, matrix);
    expect(layer.draws).toEqual([]);
    expect(h.warn).toHaveBeenCalledTimes(1);
    expect(h.warn.mock.calls[0]![0]).toMatch(/maplibre-gl 5/);
  });

  it("draws nothing until its program links, keeping the repaint loop alive; then draws", () => {
    const h = fakeHost(scalarField());
    const f = fakeGl({ parallel: true });
    const layer = new Probe(h.host);
    layer.onAdd({}, f.gl);
    h.map.triggerRepaint.mockClear();
    layer.render(f.gl, args());
    expect(layer.draws).toEqual([]);
    expect(h.map.triggerRepaint).toHaveBeenCalled();
    f.complete = true;
    layer.render(f.gl, args());
    expect(layer.draws).toEqual(["mercator"]);
    // A globe frame meets a new variant: pending again, then drawn.
    f.complete = false;
    layer.render(f.gl, args(GLOBE));
    expect(layer.draws).toEqual(["mercator"]);
    f.complete = true;
    layer.render(f.gl, args(GLOBE));
    expect(layer.draws).toEqual(["mercator", "globe"]);
    expect(h.warn).not.toHaveBeenCalled();
  });

  it("uploads the host's field as a float texture and the ramp as RGBA8, once each", () => {
    const h = fakeHost(scalarField());
    const f = fakeGl();
    const layer = new Probe(h.host);
    layer.onAdd({}, f.gl);
    layer.render(f.gl, args());
    layer.render(f.gl, args());
    const uploads = f.calls.filter((c) => c.name === "texImage2D");
    expect(uploads).toHaveLength(2);
    expect(uploads.map((u) => u.args[2])).toEqual(expect.arrayContaining([0x822e, 0x8058])); // R32F, RGBA8
  });

  it("setField swaps the drawn field in place (R11): a new upload, a repaint, no new program", () => {
    const h = fakeHost(scalarField());
    const f = fakeGl();
    const layer = new Probe(h.host);
    layer.onAdd({}, f.gl);
    layer.render(f.gl, args());
    const links = f.count("linkProgram");
    h.map.triggerRepaint.mockClear();
    layer.setField(scalarField());
    expect(h.map.triggerRepaint).toHaveBeenCalled();
    layer.render(f.gl, args());
    expect(f.calls.filter((c) => c.name === "texImage2D" && c.args[2] === 0x822e)).toHaveLength(2);
    expect(f.count("linkProgram")).toBe(links);
  });

  it("draws nothing with no field yet, and starts once one is set", () => {
    const h = fakeHost();
    const f = fakeGl();
    const layer = new Probe(h.host);
    layer.onAdd({}, f.gl);
    layer.render(f.gl, args());
    expect(layer.draws).toEqual([]);
    layer.setField(scalarField());
    layer.render(f.gl, args());
    expect(layer.draws).toEqual(["mercator"]);
  });

  it("an unreadable ramp colour warns once and draws with the fallback", () => {
    const h = fakeHost(scalarField());
    const f = fakeGl();
    const layer = new Probe(h.host);
    layer.setPaint({ "field-color": ["interpolate", ["linear"], ["field-value"], 0, "var(--x)", 1, "red"] });
    layer.onAdd({}, f.gl);
    layer.render(f.gl, args());
    layer.render(f.gl, args());
    expect(h.warn).toHaveBeenCalledTimes(1);
    expect(h.warn.mock.calls[0]![0]).toMatch(/field-color.*var\(--x\)/);
    expect(layer.draws).toEqual(["mercator", "mercator"]);
  });

  it("rebuilds its GL resources after a context loss, since MapLibre does not call onAdd again", () => {
    const h = fakeHost(scalarField());
    const f = fakeGl();
    const layer = new Probe(h.host);
    layer.onAdd({}, f.gl);
    expect(h.listening("webglcontextlost")).toBe(1);
    expect(h.listening("webglcontextrestored")).toBe(1);
    layer.render(f.gl, args());
    expect(f.count("linkProgram")).toBe(1);
    h.fire("webglcontextlost");
    layer.render(f.gl, args()); // lost: nothing
    expect(layer.draws).toEqual(["mercator"]);
    h.fire("webglcontextrestored");
    expect(h.map.triggerRepaint).toHaveBeenCalled();
    layer.render(f.gl, args());
    expect(f.count("linkProgram")).toBe(2);
    expect(f.calls.filter((c) => c.name === "texImage2D")).toHaveLength(4);
    expect(layer.draws).toEqual(["mercator", "mercator"]);
  });

  it("onRemove releases its GL resources and listeners, and a re-add works", () => {
    const h = fakeHost(scalarField());
    const f = fakeGl();
    const layer = new Probe(h.host);
    layer.onAdd({}, f.gl);
    layer.render(f.gl, args());
    layer.onRemove({}, f.gl);
    expect(f.count("deleteProgram")).toBe(1);
    expect(f.count("deleteTexture")).toBe(2);
    expect(h.listening("webglcontextlost")).toBe(0);
    layer.render(f.gl, args());
    expect(layer.draws).toEqual(["mercator"]);
    layer.onAdd({}, f.gl);
    layer.render(f.gl, args());
    expect(layer.draws).toEqual(["mercator", "mercator"]);
  });
});
