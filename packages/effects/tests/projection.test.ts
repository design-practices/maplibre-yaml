/**
 * Projection plumbing for effects on the globe (ml-chh.20 U1;
 * backends/shared/projection.ts, adapter.ts `probeProjection`):
 *
 * - the FX_PROJECT macro's default expands to the expression every vertex
 *   stage wrote before it, so a Mercator program is the same program
 *   (tests/contract-inputs.test.ts hashes the expanded stages against their
 *   pre-macro baselines; e2e/effects-looks-unchanged.spec.ts keeps 0 px);
 * - a variant's source is `#version 300 es`, MapLibre's prelude and define,
 *   then FX_PROJECT, then the stage;
 * - each tile's projection uniforms: the fallback matrix composed as
 *   `placeTile` composes the main one, the mercator coords the same
 *   offset and scale, the rest copied;
 * - the street-zoom rule (Finding 1), on the layer backend whose globe
 *   cell is pending (extrusions): a globe map draws on MapLibre's
 *   `mercator` variant, suspends on the sphere with one warning and its
 *   static layer shown, and resumes. Fills and lines draw on the sphere
 *   (U3, U4): tests/fills-globe.test.ts, tests/lines-globe.test.ts.
 *
 * The browser half: e2e/effects-contract.spec.ts (frame × globe at z4 on
 * doc=globe, and the street-zoom test on doc=contract&projection=globe).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { buildVertexShader } from "../src/glsl";
import { DEPTH_VERTEX_SHADER } from "../src/backends/extrusions/depth-stage";
import { fillVertexShader } from "../src/backends/fills/impl";
import { lineVertexShader } from "../src/backends/lines/shader";
import { VariantGate, isMercatorVariant, variantUnsupported } from "../src/backends/shared/projection";
import { PROJECTION_UNIFORMS, probeProjection, setProjectionUniforms, tileProjection, variantSource } from "../src/backends/shared/globe";
import type { ProjectionData } from "../src/backends/shared/adapter";
import { placeTile } from "../src/backends/shared/pipeline";
import { extrusions } from "../src/backends/extrusions/impl";
import { attachFill } from "../src/backends/fills/impl";
import { fillDeps } from "../src/backends/fills/deps";
import { attachLine } from "../src/backends/lines/impl";
import { lineDeps } from "../src/backends/lines/deps";
import { resetWarnings } from "../src/log";
import type { BackendContext, BackendHandle, EffectDefinition } from "../src/contract";
import { fakeMap, frameArgs, stubBrowser } from "./fake-map";
import { FX_PROJECT_DEFAULT, expandProjection } from "./helpers";

const STAGES: Record<string, { src: string; was: string }> = {
  "extrusions (no table)": { src: buildVertexShader(0), was: "gl_Position = u_fx_matrix * vec4(pos, z, 1.0);" },
  "extrusions (3 texels)": { src: buildVertexShader(3), was: "gl_Position = u_fx_matrix * vec4(pos, z, 1.0);" },
  "the depth prepass": { src: DEPTH_VERTEX_SHADER, was: "gl_Position = u_fx_matrix * vec4(pos, z, 1.0);" },
  fills: { src: fillVertexShader(), was: "gl_Position = u_fx_matrix * vec4(pos, 0.0, 1.0);" },
  lines: { src: lineVertexShader(1), was: "gl_Position = u_fx_matrix * vec4(pos, 0.0, 1.0);" },
};

describe("FX_PROJECT: one projection macro in every vertex stage (KTD2)", () => {
  for (const [name, { src, was }] of Object.entries(STAGES)) {
    it(`${name}: the default is declared once, before main(), and expands to the expression the stage wrote before`, () => {
      expect(src.split(FX_PROJECT_DEFAULT).length - 1).toBe(1);
      expect(src.indexOf(FX_PROJECT_DEFAULT)).toBeLessThan(src.indexOf("void main()"));
      expect(src.match(/gl_Position = FX_PROJECT\([^)]*\);/g)).toHaveLength(1);
      const expanded = expandProjection(src);
      expect(expanded).not.toContain("FX_PROJECT");
      expect(expanded).toContain(`  ${was}\n}`);
    });
  }

  it("the colour pass and the depth prepass project with the same call, so invariant gl_Position still agrees", () => {
    const call = (s: string) => /gl_Position = (FX_PROJECT\([^)]*\));/.exec(s)![1];
    expect(call(DEPTH_VERTEX_SHADER)).toBe(call(buildVertexShader(0)));
    expect(DEPTH_VERTEX_SHADER).toContain("invariant gl_Position;");
  });
});

const SHADER_DATA = { variantName: "globe", vertexShaderPrelude: "uniform mat4 u_projection_matrix;\nvec4 projectTile(vec2 p) { return vec4(p, 0.0, 1.0); }", define: "#define GLOBE" };

describe("variantSource: a non-Mercator variant's program (KTD1)", () => {
  it("starts #version 300 es, the prelude, the define, then FX_PROJECT and the stage without its #version line", () => {
    const body = fillVertexShader();
    const src = variantSource(SHADER_DATA, body, false);
    expect(src.startsWith(`#version 300 es\n${SHADER_DATA.vertexShaderPrelude}\n${SHADER_DATA.define}\n`)).toBe(true);
    expect(src).toContain(`${SHADER_DATA.define}\n#define FX_PROJECT(p, z) projectTile(p)\n${body.slice("#version 300 es\n".length)}`);
    expect(src.match(/#version/g)).toHaveLength(1);
    // the stage's own default then stays out (#ifndef)
    expect(src.indexOf("#define FX_PROJECT(p, z) projectTile(p)")).toBeLessThan(src.indexOf(FX_PROJECT_DEFAULT));
  });

  it("extrusions project with projectTileFor3D and their height in metres", () => {
    expect(variantSource(SHADER_DATA, buildVertexShader(0), true)).toContain("#define FX_PROJECT(p, z) projectTileFor3D(p, z)\n");
    expect(variantSource(SHADER_DATA, DEPTH_VERTEX_SHADER, true)).toContain("#define FX_PROJECT(p, z) projectTileFor3D(p, z)\n");
  });

  it("refuses a stage that does not start with #version 300 es", () => {
    expect(() => variantSource(SHADER_DATA, "void main() {}", false)).toThrow(/#version 300 es/);
  });
});

/** A projection with distinct entries, so a transposed or misplaced value shows. */
function projectionData(): ProjectionData {
  const fallback = Array.from({ length: 16 }, (_, i) => (i * 7 + 3) % 11 - 5 + i / 16);
  return {
    mainMatrix: Float64Array.from({ length: 16 }, (_, i) => i + 0.5),
    fallbackMatrix: Float64Array.from(fallback),
    tileMercatorCoords: [0, 0, 1, 1],
    clippingPlane: [0.1, 0.2, 0.3, 0.4],
    projectionTransition: 0.25,
  };
}

describe("tileProjection: one tile's projection uniforms (Finding 3)", () => {
  const T = new Float64Array(16), M = new Float64Array(16);
  const tiles = [
    { z: 4, x: 4, y: 6, wrap: 0, extent: 8192, zScale: 1 },
    { z: 15, x: 9646, y: 12319, wrap: -1, extent: 4096, zScale: 0.0003 },
    { z: 0, x: 0, y: 0, wrap: 2, extent: 4096, zScale: 1 },
  ];

  for (const t of tiles) {
    it(`z${t.z}/${t.x}/${t.y} wrap ${t.wrap}: the fallback matrix is placeTile's composition, the mercator coords its offset and scale`, () => {
      const data = projectionData();
      const p = tileProjection(data, t, t.extent, t.zScale, T, M);
      // on Mercator the fallback is the main matrix: the per-tile fallback is exactly u_fx_matrix
      const anchor = { merc: [0.3, 0.4] as [number, number], metresPerMerc: 3e7 };
      const placed = placeTile(data.fallbackMatrix, t, t.extent, t.zScale, anchor, new Float64Array(16), new Float64Array(16));
      expect(Array.from(p.fallbackMatrix)).toEqual(Array.from(placed.matrix));
      const n = 2 ** t.z;
      const want = [(t.x + t.wrap * n) / n, t.y / n, 1 / (n * t.extent), 1 / (n * t.extent)];
      expect(Array.from(p.tileMercatorCoords)).toEqual(Array.from(Float32Array.from(want)));
      // a tile-unit position lands where placeTile's transform puts it
      for (const [px, py] of [[0, 0], [t.extent, t.extent], [1234, 3210]] as const) {
        expect(want[0]! + want[2]! * px).toBeCloseTo(T[12]! + T[0]! * px, 12);
        expect(want[1]! + want[3]! * py).toBeCloseTo(T[13]! + T[5]! * py, 12);
      }
      expect(Array.from(p.mainMatrix)).toEqual(Array.from(Float32Array.from(data.mainMatrix)));
      expect(Array.from(p.clippingPlane)).toEqual(Array.from(Float32Array.from(data.clippingPlane)));
      expect(p.transition).toBe(0.25);
    });
  }

  it("setProjectionUniforms sets each uniform the program has, and skips the ones a driver dropped", () => {
    const calls: Array<[string, unknown]> = [];
    const gl = {
      uniformMatrix4fv: (loc: unknown, _t: boolean, v: Float32Array) => calls.push([String(loc), Array.from(v)]),
      uniform4fv: (loc: unknown, v: Float32Array) => calls.push([String(loc), Array.from(v)]),
      uniform1f: (loc: unknown, v: number) => calls.push([String(loc), v]),
    } as unknown as WebGL2RenderingContext;
    const p = tileProjection(projectionData(), tiles[0]!, 8192, 1, T, M);
    setProjectionUniforms(gl, PROJECTION_UNIFORMS.map((n) => n as unknown as WebGLUniformLocation), p);
    expect(calls.map(([n]) => n)).toEqual([...PROJECTION_UNIFORMS]);
    expect(calls[4]![1]).toBe(0.25);
    calls.length = 0;
    setProjectionUniforms(gl, [null, "fb" as never, null, null, null], p);
    expect(calls).toEqual([["fb", Array.from(p.fallbackMatrix)]]);
  });
});

describe("probeProjection (adapter.ts): the custom-layer projection arguments", () => {
  const args = { shaderData: SHADER_DATA, defaultProjectionData: projectionData() };

  it("returns the shader data and the projection data of maplibre-gl 5 and 6", () => {
    expect(probeProjection(args)).toEqual({ shaderData: args.shaderData, data: args.defaultProjectionData });
    const f32 = { ...args.defaultProjectionData, mainMatrix: new Float32Array(16), fallbackMatrix: new Float32Array(16) };
    expect(probeProjection({ ...args, defaultProjectionData: f32 })?.data).toBe(f32);
  });

  it("null for maplibre-gl 4's bare matrix and for anything malformed", () => {
    for (const bad of [
      null,
      new Float32Array(16),
      frameArgs,
      { ...args, shaderData: { ...SHADER_DATA, define: undefined } },
      { ...args, defaultProjectionData: { ...args.defaultProjectionData, fallbackMatrix: [1, 2, 3] } },
      { ...args, defaultProjectionData: { ...args.defaultProjectionData, projectionTransition: "0" } },
    ]) {
      expect(probeProjection(bad)).toBeNull();
    }
  });
});

describe("VariantGate: the street-zoom rule (Finding 1)", () => {
  const globe = { shaderData: { variantName: "globe" } };
  const flat = { shaderData: { variantName: "mercator" } };
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it("the variant decides, not the map's projection type: mercator (or no shader data) draws, the sphere does not while the cell is pending", () => {
    expect(isMercatorVariant(flat)).toBe(true);
    expect(isMercatorVariant(frameArgs)).toBe(true);
    expect(isMercatorVariant(globe)).toBe(false);
    expect(variantUnsupported(flat, "extrusion")).toBeUndefined();
    expect(variantUnsupported(globe, "extrusion")).toBe("effects on extrusions are not available on globe yet");
    expect(variantUnsupported({ shaderData: { variantName: "vertical-perspective" } }, "extrusion")).toBe("effects on extrusions are not available on globe yet");
    // the frame's, the fill's and the line's globe cells are built (ml-chh.20 U1, U3, U4): screen passes, fills and lines draw on the sphere
    expect(variantUnsupported(globe, "frame")).toBeUndefined();
    expect(variantUnsupported(globe, "fill")).toBeUndefined();
    expect(variantUnsupported(globe, "line")).toBeUndefined();
  });

  it("a change applies one task after the frame that saw it, once; frames in between draw nothing", async () => {
    const applied: Array<string | undefined> = [];
    const gate = new VariantGate("extrusion", (r) => applied.push(r));
    expect(gate.draws(flat)).toBe(true);
    expect(gate.draws(globe)).toBe(false);
    expect(gate.draws(globe)).toBe(false);
    expect(applied).toEqual([]);
    await settle();
    expect(applied).toEqual(["effects on extrusions are not available on globe yet"]);
    expect(gate.reason).toBe("effects on extrusions are not available on globe yet");
    expect(gate.draws(flat)).toBe(false); // still applying: the static layer shows this frame
    await settle();
    expect(applied).toEqual(["effects on extrusions are not available on globe yet", undefined]);
    expect(gate.draws(flat)).toBe(true);
    // a flicker within one task applies nothing
    gate.draws(globe);
    gate.draws(flat);
    await settle();
    expect(applied).toHaveLength(2);
  });
});

// ------------------------------------------------------------ the backends

const BACKENDS = [
  { name: "extrusions", layerType: "fill-extrusion", opacity: "fill-extrusion-opacity", label: "extrusions", attach: (ctx: BackendContext<unknown>) => extrusions.attach(ctx) },
  { name: "fills", layerType: "fill", opacity: "fill-opacity", label: "fills", attach: (ctx: BackendContext<unknown>) => attachFill(ctx, fillDeps) },
  { name: "lines", layerType: "line", opacity: "line-opacity", label: "lines", attach: (ctx: BackendContext<unknown>) => attachLine(ctx, lineDeps) },
] as const;

// fills and lines draw on the sphere (their globe cells are built, U3, U4): tests/fills-globe.test.ts, tests/lines-globe.test.ts
describe.each(BACKENDS.filter((b) => b.name === "extrusions"))("$name on a globe map: draws on the mercator variant, suspends on the sphere, resumes", (b) => {
  const def = {
    type: "flat",
    params: z.object({}),
    fragment: "vec4 effect_color(EffectInput i) { return vec4(1.0); }",
  } as unknown as EffectDefinition<unknown>;
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const handles: BackendHandle[] = [];
  const warnings = () => (console.warn as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) => String(c[0]));
  const at = (variantName: string) => ({ ...frameArgs, shaderData: { variantName, vertexShaderPrelude: "", define: "" } });

  beforeEach(() => {
    resetWarnings();
    stubBrowser();
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    for (const h of handles.splice(0)) h.detach();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function attached() {
    const map = fakeMap("static", b.layerType);
    map.getProjection = () => ({ type: "globe" });
    map.setPaintProperty("static", b.opacity, 0.7);
    const handle = b.attach({ map: map as never, layerId: "static", definition: def, params: {}, options: {} });
    handles.push(handle);
    await settle();
    const fxId = handle.customLayerId!;
    const render = (variant: string) => map.custom.get(fxId)!.render(map.gl, at(variant));
    return { map, handle, fxId, render };
  }

  it("attaches on a globe map and draws on the mercator variant: its layer in the slot, the static layer hidden, no warning", async () => {
    const { map, handle, fxId, render } = await attached();
    render("mercator");
    await settle();
    expect(handle.active).toBe(true);
    expect(handle.reason).toBeUndefined();
    expect(map.getLayersOrder()).toEqual(["static", fxId, "labels"]);
    expect(map.getPaintProperty("static", b.opacity)).toBe(0);
    expect(warnings()).toEqual([]);
  });

  it("on the sphere: suspended with one warning in the guard's globe wording, the static layer shown; back on mercator it draws again", async () => {
    const { map, handle, fxId, render } = await attached();
    render("mercator");
    render("globe");
    await settle();
    const reason = `effects on ${b.label} are not available on globe yet`;
    expect(handle.active).toBe(false);
    expect(handle.reason).toBe(reason);
    expect(map.getPaintProperty("static", b.opacity)).toBe(0.7); // the static layer, as authored
    expect(map.getLayersOrder()).toEqual(["static", fxId, "labels"]); // kept installed: the next frame says the variant
    expect(warnings()).toEqual([`[effects] flat on "static" is not drawn (${reason}); the static layer renders instead — its declared fallback.`]);
    await expect(handle.ready()).resolves.toBeUndefined();

    render("mercator");
    await settle();
    expect(handle.active).toBe(true);
    expect(handle.reason).toBeUndefined();
    expect(map.getPaintProperty("static", b.opacity)).toBe(0);

    render("globe");
    await settle();
    expect(handle.active).toBe(false);
    expect(warnings()).toHaveLength(1); // one warning, however often the sphere comes back
    render("mercator");
    await settle();
    expect(handle.active).toBe(true);
  });

  it("a context restore while on the sphere keeps the static layer shown; the mercator variant then hides it and draws", async () => {
    const { map, handle, fxId, render } = await attached();
    render("globe");
    await settle();
    expect(map.getPaintProperty("static", b.opacity)).toBe(0.7);

    map.loseContext()();
    expect(map.getLayersOrder()).toEqual(["static", fxId, "labels"]);
    render("globe");
    await settle();
    expect(map.getPaintProperty("static", b.opacity)).toBe(0.7);
    expect(handle.active).toBe(false);

    render("mercator");
    await settle();
    expect(handle.active).toBe(true);
    expect(map.getPaintProperty("static", b.opacity)).toBe(0);
  });

  it("detach on the sphere leaves the static layer as authored", async () => {
    const { map, handle, render } = await attached();
    render("globe");
    await settle();
    handle.detach();
    expect(map.getPaintProperty("static", b.opacity)).toBe(0.7);
    expect(map.getLayersOrder()).toEqual(["static", "labels"]);
  });
});
