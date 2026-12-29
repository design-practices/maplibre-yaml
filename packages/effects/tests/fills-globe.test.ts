/**
 * Fills on the globe (ml-chh.20 U3; backends/fills/impl.ts, the lazy globe
 * chunk shared/globe.ts):
 *
 * - the first frame of a globe variant imports the globe chunk (deps'
 *   `loadGlobe`, once); until it arrives the static layer shows, with no
 *   warning; then the effect draws — no suspension, no warning, its static
 *   layer hidden — with the variant's program (`variantSource`: MapLibre's
 *   prelude, `FX_PROJECT` as `projectTile`) and each tile's projection
 *   uniforms, and its mesh requests carry MapLibre's fill granularity
 *   (128 / 2^z, at least 2);
 * - on the `mercator` variant the program and the requests are today's
 *   (granularity 0: the Mercator mesh, byte-identical, tests/subdivide.test.ts),
 *   and the chunk is never imported;
 * - crossing z12 shows no hole: the same tile's mesh of the other
 *   granularity draws while this variant's builds, and both stay cached;
 * - a live projection change no longer suspends a fill on a globe map.
 *
 * The browser half: e2e/effects-contract.spec.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { attachFill, fillVertexShader } from "../src/backends/fills/impl";
import { fillDeps } from "../src/backends/fills/deps";
import { buildFillMesh, type FillBuildInput } from "../src/backends/fills/mesh-build";
import * as globe from "../src/backends/shared/globe";
import { resetWarnings } from "../src/log";
import type { BackendHandle, EffectDefinition } from "../src/contract";
import { fakeMap, frameArgs, globeArgs, stubBrowser } from "./fake-map";
import { makeTile } from "./helpers";

const def = {
  type: "flat",
  params: z.object({}),
  fragment: "vec4 effect_color(EffectInput i) { return vec4(1.0); }",
} as unknown as EffectDefinition<unknown>;
const settle = () => new Promise((r) => setTimeout(r, 0));
const flatArgs = { ...frameArgs, shaderData: { variantName: "mercator", vertexShaderPrelude: "", define: "" } };
const STAGE = "layout(location = 0) in vec2 a_pos;";

describe("fills on the globe (ml-chh.20 U3)", () => {
  const handles: BackendHandle[] = [];
  const posted: FillBuildInput[] = [];
  /** Each tile placed on the sphere: its canonical coordinates. */
  const placed: Array<{ z: number; x: number; y: number }> = [];
  let loads = 0;

  beforeEach(() => {
    resetWarnings();
    posted.length = 0;
    placed.length = 0;
    loads = 0;
    stubBrowser((msg, w) => {
      const m = msg as FillBuildInput & { id: number };
      posted.push(m);
      const mesh = buildFillMesh(m);
      setTimeout(() => w.onmessage!({ data: { id: m.id, kind: m.kind, mesh, ms: 0 } }));
    });
  });
  afterEach(() => {
    for (const h of handles.splice(0)) h.detach();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const warnings = () => (console.warn as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) => String(c[0]));

  /** The globe chunk as the deps load it, recording each tile it places; `gate` holds the import back. */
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

  /** A fill effect on a globe map over one tile at `z`. */
  async function attached(z = 4, gate?: Promise<void>) {
    const map = fakeMap("parks", "fill");
    map.getProjection = () => ({ type: "globe" });
    map.setPaintProperty("parks", "fill-opacity", 0.7);
    const tile = makeTile("building", [{ rings: [[[100, 100], [3900, 200], [3800, 3900], [200, 3800]]] }]);
    const raw = tile.buffer.slice(tile.byteOffset, tile.byteOffset + tile.byteLength) as ArrayBuffer;
    const tm = map.style.tileManagers["bld"]!;
    tm.getTileByID.mockImplementation(() => ({ state: "loaded", latestRawTileData: raw }));
    tm.getVisibleCoordinates.mockImplementation(() => [{ key: "t", wrap: 0, overscaledZ: z, canonical: { z, x: 4, y: 6 } }]);
    const deps = { ...fillDeps, loadGlobe: loadGlobe(gate) as unknown as typeof fillDeps.loadGlobe };
    const handle = attachFill({ map: map as never, layerId: "parks", definition: def, params: {}, options: { buildBudgetMs: Infinity } }, deps);
    handles.push(handle);
    await settle();
    const fx = map.custom.get(handle.customLayerId!)!;
    const stats = handle.stats as Record<string, number>;
    /** Frames on `args` until its builds are answered, uploaded and drawn (and the globe chunk, if needed, loaded). */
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
    expect(map.getPaintProperty("parks", "fill-opacity")).toBe(0);
    expect(loads).toBe(0); // the mercator variant never imports it
    fx.render(map.gl, globeArgs);
    fx.render(map.gl, globeArgs);
    await settle();
    expect(loads).toBe(1);
    expect(map.getPaintProperty("parks", "fill-opacity")).toBe(0.7);
    expect(stats.tilesDrawn).toBe(0);
    expect(handle.active).toBe(true);
    expect(warnings()).toEqual([]);
    release();
    await settle();
    await settle();
    expect(map.getPaintProperty("parks", "fill-opacity")).toBe(0);
    for (let i = 0; i < 3; i++) {
      fx.render(map.gl, globeArgs);
      await settle();
      await settle();
    }
    expect(stats.tilesDrawn).toBe(1);
    expect(loads).toBe(1);
    expect(warnings()).toEqual([]);
  });

  it("on the sphere: draws with the variant's program, no warning, the static layer hidden", async () => {
    const { map, handle, stats, frames } = await attached();
    await frames(globeArgs);
    expect(handle.active).toBe(true);
    expect(handle.reason).toBeUndefined();
    expect(warnings()).toEqual([]);
    expect(map.getPaintProperty("parks", "fill-opacity")).toBe(0);
    expect(stats.tilesDrawn).toBe(1);
    const { vertexShaderPrelude, define } = globeArgs.shaderData;
    // the Mercator program (linked first, the globe variant's uniform names come from it), then the globe variant's
    const vs = map.counts.sources.filter((s) => s.includes(STAGE));
    expect(vs).toHaveLength(2);
    expect(vs[0]).toBe(fillVertexShader());
    expect(vs[1]!.startsWith(`#version 300 es\n${vertexShaderPrelude}\n${define}\n#define FX_PROJECT(p, z) projectTile(p)\n`)).toBe(true);
    expect(vs[1]).toContain(fillVertexShader().slice("#version 300 es\n".length));
  });

  it("each tile on the sphere is placed with its own projection uniforms, every frame", async () => {
    const { frames } = await attached();
    await frames(globeArgs);
    expect(placed.length).toBeGreaterThanOrEqual(1);
    expect(placed[placed.length - 1]).toEqual({ z: 4, x: 4, y: 6 });
    const n = 16;
    const p = globe.tileProjection(globeArgs.defaultProjectionData, { z: 4, x: 4, y: 6, wrap: 0 }, 4096, 1, new Float64Array(16), new Float64Array(16));
    expect(Array.from(p.tileMercatorCoords)).toEqual(Array.from(Float32Array.of(4 / n, 6 / n, 1 / (n * 4096), 1 / (n * 4096))));
  });

  it("its mesh requests carry MapLibre's fill granularity on the sphere, and 0 on the mercator variant", async () => {
    for (const [z, g] of [[0, 128], [4, 8], [6, 2], [9, 2]] as const) {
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

  it("crossing z12 shows no hole: the same tile's other-granularity mesh draws while this variant's builds; both stay cached", async () => {
    const { fx, map, stats, frames } = await attached();
    await frames(globeArgs);
    expect(stats.tilesDrawn).toBe(1);
    expect(posted).toHaveLength(1);
    // the first flat frame: the subdivided mesh draws in the tile's place, the flat one is requested
    fx.render(map.gl, flatArgs);
    expect(stats.tilesDrawn).toBe(1);
    expect(posted).toHaveLength(2);
    expect(posted[1]!.granularity).toBe(0);
    await settle();
    await settle();
    fx.render(map.gl, flatArgs);
    expect(stats.meshes).toBe(2);
    // back on the sphere: drawn at once from the cache, nothing rebuilt
    fx.render(map.gl, globeArgs);
    expect(stats.tilesDrawn).toBe(1);
    expect(posted).toHaveLength(2);
    expect(map.counts.createProgram).toBe(2); // one per variant
  });

  it("a live projection change does not suspend it: the guard checks only the globe's floor", async () => {
    const { map, handle, frames } = await attached();
    await frames(globeArgs);
    const order = map.getLayersOrder();
    map.fire("projectiontransition");
    expect(handle.active).toBe(true);
    expect(map.getLayersOrder()).toEqual(order);
    map.getProjection = () => ({ type: "mercator" });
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
