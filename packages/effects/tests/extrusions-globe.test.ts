/**
 * Extrusions on the globe (ml-chh.20 U5; backends/extrusions/impl.ts, the
 * lazy globe chunk shared/globe.ts):
 *
 * - the first frame of a globe variant imports the globe chunk once; until
 *   it arrives the static layer shows, with no warning; then the effect
 *   draws — no suspension, no warning, its static layer hidden;
 * - on the sphere the colour pass and the depth prepass each draw with the
 *   variant's program (`variantSource`: MapLibre's prelude, `FX_PROJECT` as
 *   `projectTileFor3D`, so their `invariant gl_Position` agree), and every
 *   tile is placed for both with the same projection uniforms, the frame's
 *   metres → mercator height factor in its fallback matrix (Finding 4);
 * - its mesh requests carry MapLibre's fill-extrusion granularity (its fill
 *   setting: 128 / 2^z, at least 2), and 0 on the `mercator` variant (the
 *   Mercator mesh, byte-identical: tests/extrusions-subdivide.test.ts);
 * - crossing z12 shows no hole: the tile's other mesh draws while this
 *   variant's builds;
 * - a seam patch of a cut wall reaches its grid cuts (globe.ts `patchSplits`).
 *
 * The browser half: e2e/effects-contract.spec.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { extrusions } from "../src/backends/extrusions/impl";
import { buildTileMesh, type BuildInput } from "../src/backends/extrusions/mesh-build";
import { DEPTH_VERTEX_SHADER } from "../src/backends/extrusions/depth-stage";
import { buildVertexShader } from "../src/glsl";
import { EARTH_CIRCUMFERENCE } from "../src/backends/shared/pipeline";
import { VERTEX_BYTES, VB, writeUv, writeFacew } from "../src/backends/extrusions/vertex-format";
import { resetWarnings } from "../src/log";
import type { BackendHandle, EffectDefinition } from "../src/contract";
import { fakeMap, frameArgs, globeArgs, stubBrowser } from "./fake-map";
import { makeTile } from "./helpers";

/** The globe chunk's imports, the gate holding the first back, and each tile it places: the pass, its tile, extent and height factor. */
const chunk = vi.hoisted(() => ({
  loads: 0,
  gate: Promise.resolve(),
  placed: [] as Array<{ depth: boolean; tile: string; extent: number; zScale: number }>,
}));
const placed = chunk.placed;
let release: () => void = () => {};
/** The real chunk (the mocked one is what the backend imports). */
const globe = await vi.importActual<typeof import("../src/backends/shared/globe")>("../src/backends/shared/globe");

vi.mock("../src/backends/shared/globe", async (importOriginal) => {
  chunk.loads++;
  const real = await importOriginal<typeof import("../src/backends/shared/globe")>();
  await chunk.gate;
  class Recording extends real.GlobePrograms {
    override frame(...a: Parameters<typeof real.GlobePrograms.prototype.frame>) {
      const v = super.frame(...a);
      const depth = a[6] === "depth";
      return (
        v && {
          ...v,
          place: (t: { z: number; x: number; y: number; wrap: number }, e: number, s: number) => {
            placed.push({ depth, tile: `${t.z}/${t.x}/${t.y}`, extent: e, zScale: s });
            v.place(t, e, s);
          },
        }
      );
    }
  }
  return { ...real, GlobePrograms: Recording };
});

const def = {
  type: "flat",
  params: z.object({}),
  fragment: "vec4 effect_color(EffectInput i) { return vec4(1.0); }",
} as unknown as EffectDefinition<unknown>;
const settle = () => new Promise((r) => setTimeout(r, 0));
const flatArgs = { ...frameArgs, shaderData: { variantName: "mercator", vertexShaderPrelude: "", define: "" } };

describe("extrusions on the globe (ml-chh.20 U5)", () => {
  const handles: BackendHandle[] = [];
  const posted: BuildInput[] = [];

  beforeEach(() => {
    resetWarnings();
    posted.length = 0;
    placed.length = 0;
    stubBrowser((msg, w) => {
      const m = msg as BuildInput & { id: number; kind?: undefined };
      posted.push(m);
      const mesh = buildTileMesh(m);
      setTimeout(() => w.onmessage!({ data: { id: m.id, kind: m.kind, mesh, ms: 0 } }));
    });
  });
  afterEach(() => {
    for (const h of handles.splice(0)) h.detach();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const warnings = () => (console.warn as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) => String(c[0]));

  /** An extrusion effect on a globe map over one tile at `zoom`. */
  async function attached(zoom = 4) {
    const map = fakeMap("buildings", "fill-extrusion");
    map.getProjection = () => ({ type: "globe" });
    map.setPaintProperty("buildings", "fill-extrusion-opacity", 0.8);
    map.setPaintProperty("buildings", "fill-extrusion-height", 300000);
    const tile = makeTile("building", [{ rings: [[[100, 100], [3900, 200], [3800, 3900], [200, 3800]]] }]);
    const raw = tile.buffer.slice(tile.byteOffset, tile.byteOffset + tile.byteLength) as ArrayBuffer;
    const tm = map.style.tileManagers["bld"]!;
    tm.getTileByID.mockImplementation(() => ({ state: "loaded", latestRawTileData: raw }));
    tm.getVisibleCoordinates.mockImplementation(() => [{ key: "t", wrap: 0, overscaledZ: zoom, canonical: { z: zoom, x: 4, y: 6 } }]);
    const handle = extrusions.attach({ map: map as never, layerId: "buildings", definition: def, params: {}, options: { buildBudgetMs: Infinity } });
    handles.push(handle);
    await settle();
    const fx = map.custom.get(handle.customLayerId!)!;
    const stats = handle.stats as Record<string, number>;
    /** Frames on `args` until its builds are answered, uploaded and drawn (and the globe chunk, if needed, loaded). */
    const frames = async (args: unknown) => {
      // (a loaded machine can take many tasks to import the chunk and answer the build)
      for (let i = 0; i < 3 || (stats.tilesDrawn === 0 && i < 200); i++) {
        fx.render(map.gl, args);
        await settle();
        await settle();
      }
    };
    return { map, handle, fx, stats, frames };
  }

  // first: the chunk's one import happens here, held until released
  it("the first sphere frame imports the globe chunk once; the static layer shows meanwhile, no warning; then the effect draws", async () => {
    chunk.gate = new Promise<void>((r) => (release = r));
    const { map, handle, fx, stats } = await attached();
    fx.render(map.gl, flatArgs);
    expect(map.getPaintProperty("buildings", "fill-extrusion-opacity")).toBe(0);
    expect(chunk.loads).toBe(0); // the mercator variant never imports it
    fx.render(map.gl, globeArgs);
    fx.render(map.gl, globeArgs);
    await settle();
    await vi.waitFor(() => expect(chunk.loads).toBe(1));
    expect(map.getPaintProperty("buildings", "fill-extrusion-opacity")).toBe(0.8);
    expect(stats.tilesDrawn).toBe(0);
    expect(handle.active).toBe(true);
    expect(warnings()).toEqual([]);
    release();
    await vi.waitFor(() => expect(map.getPaintProperty("buildings", "fill-extrusion-opacity")).toBe(0));
    for (let i = 0; i < 3 || (stats.tilesDrawn === 0 && i < 200); i++) {
      fx.render(map.gl, globeArgs);
      await settle();
      await settle();
    }
    expect(stats.tilesDrawn).toBe(1);
    expect(chunk.loads).toBe(1);
    expect(handle.active).toBe(true);
    expect(warnings()).toEqual([]);
  });

  it("on the sphere: the colour pass and the depth prepass draw with the variant's programs, no warning, the static layer hidden", async () => {
    const { map, handle, stats, frames } = await attached();
    await frames(globeArgs);
    expect(handle.active).toBe(true);
    expect(handle.reason).toBeUndefined();
    expect(warnings()).toEqual([]);
    expect(map.getPaintProperty("buildings", "fill-extrusion-opacity")).toBe(0);
    expect(stats.tilesDrawn).toBe(1);
    const { vertexShaderPrelude, define } = globeArgs.shaderData;
    const head = `#version 300 es\n${vertexShaderPrelude}\n${define}\n#define FX_PROJECT(p, z) projectTileFor3D(p, z)\n`;
    const VERSION = "#version 300 es\n";
    // the Mercator programs linked first, unchanged; then each pass's globe variant
    const colour = map.counts.sources.filter((s) => s.includes("out vec3 fx_v_world;"));
    const depth = map.counts.sources.filter((s) => s.includes("void main() {\n  vec2 pos = a_posz.xy * u_fx_unit;\n  float z") && !s.includes("fx_v_world"));
    expect(colour).toEqual([buildVertexShader(0), head + buildVertexShader(0).slice(VERSION.length)]);
    expect(depth).toEqual([DEPTH_VERTEX_SHADER, head + DEPTH_VERTEX_SHADER.slice(VERSION.length)]);
  });

  it("each tile is placed for both passes with the same projection uniforms, its heights in metres (zMerc in the fallback matrix)", async () => {
    const { frames } = await attached();
    await frames(globeArgs);
    const last = placed.slice(-2);
    expect(last.map((p) => p.depth)).toEqual([true, false]);
    const zMerc = 1 / (EARTH_CIRCUMFERENCE * Math.cos((40.7 * Math.PI) / 180));
    for (const p of last) expect(p).toEqual({ depth: p.depth, tile: "4/4/6", extent: 4096, zScale: zMerc });
    // the fallback matrix carries it on z, as placeTile composes the Mercator matrix
    const tp = globe.tileProjection(globeArgs.defaultProjectionData, { z: 4, x: 4, y: 6, wrap: 0 }, 4096, zMerc, new Float64Array(16), new Float64Array(16));
    const id = new Float64Array(16);
    id[0] = id[5] = id[10] = id[15] = 1;
    const ident = globe.tileProjection({ ...globeArgs.defaultProjectionData, fallbackMatrix: id }, { z: 4, x: 4, y: 6, wrap: 0 }, 4096, zMerc, new Float64Array(16), new Float64Array(16));
    expect(ident.fallbackMatrix[10]).toBe(Math.fround(zMerc));
    expect(tp.tileMercatorCoords[2]).toBeCloseTo(1 / (16 * 4096), 12);
  });

  it("its mesh requests carry MapLibre's fill-extrusion granularity on the sphere, and 0 on the mercator variant", async () => {
    for (const [zoom, g] of [[0, 128], [4, 8], [6, 2], [9, 2]] as const) {
      posted.length = 0;
      const { frames } = await attached(zoom);
      await frames(globeArgs);
      expect(posted.map((p) => p.granularity), `z${zoom}`).toEqual([g]);
    }
    posted.length = 0;
    const { frames } = await attached(15);
    await frames(flatArgs);
    expect(posted.map((p) => p.granularity)).toEqual([0]);
  });

  it("a block 300 km tall on the sphere: its mesh stores heights ÷ zs, and the passes multiply it back", async () => {
    const { frames } = await attached();
    await frames(globeArgs);
    const m = buildTileMesh(posted[0]!)!;
    expect(m.zs).toBeCloseTo((300000 * 16) / 65535, 6);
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
    expect(warnings()).toEqual([]);
  });

  it("a live projection change does not suspend it: the guard checks only the globe's floor", async () => {
    const { map, handle, frames } = await attached();
    await frames(globeArgs);
    const order = map.getLayersOrder();
    map.fire("projectiontransition");
    expect(handle.active).toBe(true);
    expect(map.getLayersOrder()).toEqual(order);
    expect(warnings()).toEqual([]);
  });
});

describe("patchSplits: a seam patch of a cut wall reaches its grid cuts (globe.ts)", () => {
  it("writes each cut's bottom and top: A's bytes 8–19 with u at its share of the patched span", () => {
    const verts = new Uint8Array(4 * VERTEX_BYTES);
    const dv = new DataView(verts.buffer);
    // A bottom, B bottom, B top, A top: patched u 0.2 → 0.6, v 0/0/1/1, the whole wall 120 m
    [[0.2, 0], [0.6, 0], [0.6, 1], [0.2, 1]].forEach(([u, v], k) => {
      writeUv(dv, k * VERTEX_BYTES, u!, v!);
      writeFacew(dv, k * VERTEX_BYTES, 120);
      dv.setUint16(k * VERTEX_BYTES + VB.fh, 0x5140, true);
      dv.setInt8(k * VERTEX_BYTES + VB.nrm, 127);
    });
    const writes: Array<{ offset: number; bytes: Uint8Array }> = [];
    const gl = { ARRAY_BUFFER: 1, bufferSubData: (_t: number, offset: number, b: Uint8Array) => writes.push({ offset, bytes: b }) } as unknown as WebGL2RenderingContext;
    // wall 7's cuts at vertices 40 (a quarter along) and 42 (half way); another wall's cut ignored
    globe.patchSplits(gl, 7, verts, Float64Array.of(7, 40, 0.25, 9, 50, 0.5, 7, 42, 0.5));
    expect(writes.map((w) => w.offset)).toEqual([40, 41, 42, 43].map((i) => i * VERTEX_BYTES + VB.uv));
    for (const [n, w] of writes.entries()) {
      const r = new DataView(w.bytes.buffer, w.bytes.byteOffset, w.bytes.byteLength);
      expect(w.bytes.length).toBe(12);
      const share = n < 2 ? 0.25 : 0.5;
      expect(r.getUint16(0, true) / 65535).toBeCloseTo(0.2 + 0.4 * share, 4);
      expect(r.getUint16(2, true)).toBe(n % 2 ? 65535 : 0); // bottom, then top
      // a_fh, a_nrm and the patched a_facew are A's
      expect(Array.from(w.bytes.subarray(4))).toEqual(Array.from(verts.subarray((n % 2 ? 3 : 0) * VERTEX_BYTES + VB.fh, (n % 2 ? 3 : 0) * VERTEX_BYTES + VB.fidx)));
    }
  });
});
