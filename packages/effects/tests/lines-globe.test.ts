/**
 * Lines on the globe (ml-chh.20 U4; backends/lines/impl.ts, the lazy globe
 * chunk's `lineStages` in shared/globe.ts):
 *
 * - the stages: `lineStages` finds each of its edits exactly once in every
 *   line stage, ahead of the author's code, and the edited vertex stage
 *   writes every varying the edited fragment reads; the Mercator stages are
 *   not touched (tests/contract-inputs.test.ts keeps their hashes);
 * - the backend: the first sphere frame imports the globe chunk once, the
 *   static layer showing meanwhile without a warning, then the effect draws
 *   with the edited stages and each tile's projection uniforms; its
 *   requests carry MapLibre's line granularity (512 / 2^z, none below 2)
 *   and 0 on the mercator variant; its tile units per pixel are divided by
 *   MapLibre's pixel scale; crossing z12 shows no hole.
 *
 * The mesh: tests/lines-subdivide.test.ts. The browser half:
 * e2e/effects-contract.spec.ts (line × globe at z4, the stroke's width at
 * 60°N, tile edges, the transition, the lazy chunk).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { attachLine } from "../src/backends/lines/impl";
import { lineDeps } from "../src/backends/lines/deps";
import { buildLineMesh, type LineBuildInput } from "../src/backends/lines/mesh-build";
import { buildLineFragmentShader, lineVertexShader } from "../src/backends/lines/shader";
import * as globe from "../src/backends/shared/globe";
import { assembleFragment } from "../src/glsl";
import { attributeLayout } from "../src/backends/shared/feature-table";
import { resetWarnings } from "../src/log";
import type { BackendHandle, EffectDefinition } from "../src/contract";
import { fakeMap, frameArgs, globeArgs, stubBrowser } from "./fake-map";
import { makeLineTile } from "./helpers";

describe("lineStages: the line stages on the sphere (U4)", () => {
  const plain = "vec4 effect_color(EffectInput i) { return vec4(i.uv, i.along, 1.0); }";
  const layout = attributeLayout({ floors: { type: "number" }, tint: { type: "color" } });
  const stages = [1, layout.texels].map((texels) => [
    lineVertexShader(texels),
    buildLineFragmentShader(plain, [], [], texels > 1 ? layout : null, texels, assembleFragment),
  ]) as Array<[string, string]>;
  const declared = (src: string, q: "in" | "out") =>
    [...src.matchAll(new RegExp(`^(flat )?${q} (\\w+) (fx_v_\\w+);`, "gm"))].map((m) => `${m[1] ?? ""}${m[2]} ${m[3]}`).sort();

  it("every edit's text is in its stage once, ahead of the author's code", () => {
    for (const [vs, fs] of stages) {
      const author = fs.lastIndexOf(plain);
      for (const [stage, find] of globe.LINE_EDITS) {
        const src = stage ? fs : vs;
        expect(src.split(find).length - 1, find).toBe(1);
        if (stage) expect(src.indexOf(find), find).toBeLessThan(author);
      }
      const [, gfs] = globe.lineStages(vs, fs);
      expect(gfs.trimEnd().endsWith(plain)).toBe(true);
    }
    expect(() => globe.lineStages("#version 300 es\nvoid main() {}", stages[0]![1])).toThrow(/the line stage has no/);
  });

  it("the edited vertex stage writes every varying the edited fragment reads; the sphere's: k, depth, a_sub", () => {
    for (const [vs, fs] of stages) {
      const [gvs, gfs] = globe.lineStages(vs, fs);
      const reads = declared(gfs, "in");
      expect(reads).toEqual(expect.arrayContaining(["float fx_v_k", "float fx_v_depth", "flat vec2 fx_v_sub"]));
      expect(reads.length).toBe(declared(fs, "in").length + 3);
      expect(declared(gvs, "out")).toEqual(expect.arrayContaining(reads));
      const main = gvs.slice(gvs.indexOf("void main()"));
      for (const r of reads) expect(main, r).toMatch(new RegExp(`^\\s*${r.split(" ").pop()} = `, "m"));
    }
  });

  it("the outset × projectLineThickness, a cut's corners across its segment, the joint from the interpolated position (D6)", () => {
    const [gvs, gfs] = globe.lineStages(...stages[0]!);
    expect(gvs).toContain("projectLineThickness(atB ? B.y : A.y)");
    expect(gvs).toContain("layout(location = 15) in vec2 a_sub;");
    expect(gvs).toContain("return k == 0u || k == 6u ?");
    expect(gfs).toContain("vec2 P = Q;");
    expect(gfs).toContain("if (kA >= 3u && kA < 6u)");
    expect(gfs).toContain("float tpp = u_fx_tpp * fx_v_k;");
    expect(gfs).toContain("i.uv = vec2(fx_v_sub.y > 0.0 ? clamp((fx_v_sub.x + t) / fx_v_sub.y,");
    expect(gfs).toContain("i.faceSize = vec2(fx_v_sub.y * u_fx_mpu,");
    expect(gfs).toContain("keep = keep && fx_v_depth <= 1.0;");
  });
});

// ------------------------------------------------------------ the backend

const def = {
  type: "flat",
  params: z.object({}),
  fragment: "vec4 effect_color(EffectInput i) { return vec4(1.0); }",
} as unknown as EffectDefinition<unknown>;
const settle = () => new Promise((r) => setTimeout(r, 0));
const flatArgs = { ...frameArgs, shaderData: { variantName: "mercator", vertexShaderPrelude: "", define: "" } };
const STAGE = "layout(location = 0) in vec4 a_seg;";

describe("lines on the globe (ml-chh.20 U4)", () => {
  const handles: BackendHandle[] = [];
  const posted: LineBuildInput[] = [];
  const placed: Array<{ z: number; x: number; y: number }> = [];
  let loads = 0;

  beforeEach(() => {
    resetWarnings();
    posted.length = 0;
    placed.length = 0;
    loads = 0;
    stubBrowser((msg, w) => {
      const m = msg as LineBuildInput & { id: number };
      posted.push(m);
      const mesh = buildLineMesh(m);
      setTimeout(() => w.onmessage!({ data: { id: m.id, kind: m.kind, mesh, ms: 0 } }));
    });
  });
  afterEach(() => {
    for (const h of handles.splice(0)) h.detach();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const warnings = () => (console.warn as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) => String(c[0]));

  function loadGlobe(gate?: Promise<void>) {
    return async () => {
      loads++;
      await gate;
      class Recording extends globe.GlobePrograms {
        override frame(...a: Parameters<globe.GlobePrograms["frame"]>) {
          const v = super.frame(...a);
          return v && { ...v, place: (t: { z: number; x: number; y: number; wrap: number }, e: number, s: number) => (placed.push({ z: t.z, x: t.x, y: t.y }), v.place(t, e, s)) };
        }
      }
      return { ...globe, GlobePrograms: Recording };
    };
  }

  async function attached(z = 4, gate?: Promise<void>) {
    const map = fakeMap("roads", "line");
    map.getProjection = () => ({ type: "globe" });
    map.setPaintProperty("roads", "line-opacity", 0.7);
    const tile = makeLineTile("building", [{ parts: [[[100, 100], [3900, 200], [3800, 3900]]] }]);
    const raw = tile.buffer.slice(tile.byteOffset, tile.byteOffset + tile.byteLength) as ArrayBuffer;
    const tm = map.style.tileManagers["bld"]!;
    tm.getTileByID.mockImplementation(() => ({ state: "loaded", latestRawTileData: raw }));
    tm.getVisibleCoordinates.mockImplementation(() => [{ key: "t", wrap: 0, overscaledZ: z, canonical: { z, x: 4, y: 6 } }]);
    const deps = { ...lineDeps, loadGlobe: loadGlobe(gate) as unknown as typeof lineDeps.loadGlobe };
    const handle = attachLine({ map: map as never, layerId: "roads", definition: def, params: {}, options: { buildBudgetMs: Infinity } }, deps);
    handles.push(handle);
    await settle();
    const fx = map.custom.get(handle.customLayerId!)!;
    const stats = handle.stats as Record<string, number>;
    const frames = async (args: unknown) => {
      for (let i = 0; i < 3; i++) {
        fx.render(map.gl, args);
        await settle();
        await settle();
      }
    };
    return { map, handle, fx, stats, frames };
  }

  it("the first sphere frame imports the globe chunk once; the static layer shows meanwhile, no warning; then the effect draws", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { map, handle, fx, stats } = await attached(4, gate);
    fx.render(map.gl, flatArgs);
    expect(map.getPaintProperty("roads", "line-opacity")).toBe(0);
    expect(loads).toBe(0);
    fx.render(map.gl, globeArgs);
    fx.render(map.gl, globeArgs);
    await settle();
    expect(loads).toBe(1);
    expect(map.getPaintProperty("roads", "line-opacity")).toBe(0.7);
    expect(stats.tilesDrawn).toBe(0);
    expect(handle.active).toBe(true);
    expect(warnings()).toEqual([]);
    release();
    await settle();
    await settle();
    expect(map.getPaintProperty("roads", "line-opacity")).toBe(0);
    for (let i = 0; i < 3; i++) {
      fx.render(map.gl, globeArgs);
      await settle();
      await settle();
    }
    expect(stats.tilesDrawn).toBe(1);
    expect(loads).toBe(1);
    expect(warnings()).toEqual([]);
  });

  it("on the sphere: draws with the variant's program over the edited stages, each tile placed, no warning", async () => {
    const { map, handle, stats, frames } = await attached();
    await frames(globeArgs);
    expect(handle.active).toBe(true);
    expect(handle.reason).toBeUndefined();
    expect(warnings()).toEqual([]);
    expect(stats.tilesDrawn).toBe(1);
    expect(placed[placed.length - 1]).toEqual({ z: 4, x: 4, y: 6 });
    const { vertexShaderPrelude, define } = globeArgs.shaderData;
    const vs = map.counts.sources.filter((s) => s.includes(STAGE));
    expect(vs).toHaveLength(2);
    expect(vs[0]).toBe(lineVertexShader(1)); // the Mercator program: today's stage
    expect(vs[1]!.startsWith(`#version 300 es\n${vertexShaderPrelude}\n${define}\n#define FX_PROJECT(p, z) projectTile(p)\n`)).toBe(true);
    expect(vs[1]).toContain("projectLineThickness");
    expect(map.counts.sources.some((s) => s.includes("vec2 P = Q;"))).toBe(true);
  });

  it("its mesh requests carry MapLibre's line granularity on the sphere (none below 2), and 0 on the mercator variant", async () => {
    for (const [z, g] of [[0, 512], [4, 32], [8, 2], [9, 0], [11, 0]] as const) {
      posted.length = 0;
      const { frames } = await attached(z);
      await frames(globeArgs);
      expect(posted.map((p) => p.granularity), `z${z}`).toEqual([g]);
    }
    posted.length = 0;
    const { frames } = await attached(15);
    await frames(flatArgs);
    expect(posted.map((p) => p.granularity)).toEqual([0]);
  });

  it("crossing z12 shows no hole: the same tile's other mesh draws while this variant's builds; both stay cached", async () => {
    const { fx, map, stats, frames } = await attached();
    await frames(globeArgs);
    expect(stats.tilesDrawn).toBe(1);
    expect(posted).toHaveLength(1);
    fx.render(map.gl, flatArgs);
    expect(stats.tilesDrawn).toBe(1);
    expect(posted).toHaveLength(2);
    expect(posted[1]!.granularity).toBe(0);
    await settle();
    await settle();
    fx.render(map.gl, flatArgs);
    expect(stats.meshes).toBe(2);
    fx.render(map.gl, globeArgs);
    expect(stats.tilesDrawn).toBe(1);
    expect(posted).toHaveLength(2);
    expect(map.counts.createProgram).toBe(2);
  });

  it("divides the tile units per pixel by MapLibre's pixel scale on the sphere: 1 / cos(centre latitude), toward 1 through the transition", async () => {
    const { map } = await attached();
    const programs = new globe.GlobePrograms(lineDeps, () => {});
    const at = (projectionTransition: number) =>
      programs.frame(map.gl as never, { ...globeArgs, defaultProjectionData: { ...globeArgs.defaultProjectionData, projectionTransition } }, lineVertexShader(1), "#version 300 es\nflat in vec4 fx_v_line;\nfloat hw = fx_v_line.x, outset = fx_v_line.y;\nvec2 P = vec2(a12 * b2 - b1 * a22, a21 * b1 - a11 * b2) / (a11 * a22 - a12 * a21);\nif (kA >= 3u)\nif (kB >= 3u)\nfloat tpp = u_fx_tpp;\nlen > 0.0 ? clamp(t / len,\nvec2(len * u_fx_mpu,", {}, false, "t", true)!;
    expect(at(1).pixelScale(60)).toBeCloseTo(2, 12);
    expect(at(0.5).pixelScale(60)).toBeCloseTo(1.5, 12);
    expect(at(0).pixelScale(60)).toBe(1);
    expect(at(1).pixelScale(0)).toBe(1);
  });

  it("a live projection change does not suspend it", async () => {
    const { map, handle, frames } = await attached();
    await frames(globeArgs);
    const order = map.getLayersOrder();
    map.fire("projectiontransition");
    expect(handle.active).toBe(true);
    expect(map.getLayersOrder()).toEqual(order);
    expect(warnings()).toEqual([]);
  });

  it("a context restore on the sphere recompiles both programs, without a second import or a warning", async () => {
    const { map, handle, frames } = await attached();
    await frames(globeArgs);
    const fxId = handle.customLayerId!;
    map.loseContext()();
    await settle();
    const before = map.counts.createProgram;
    map.custom.get(fxId)!.render(map.gl, globeArgs);
    expect(handle.active).toBe(true);
    expect(map.counts.createProgram).toBe(before + 2);
    expect(loads).toBe(1);
    expect(warnings()).toEqual([]);
  });
});
