/**
 * Memory budgets (ml-06fe): the full-frame offscreen scale on high-DPR
 * screens, and the tile-mesh cache's eviction by count and by bytes — and
 * the fills and lines backends' caches under that byte budget (ml-9jwu). The
 * layers' use of the offscreen scale is pinned in screen.test.ts and
 * shadows.test.ts; the browser leg is e2e/effects-gallery-mobile.spec.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { offscreenScale, scaledSize } from "../src/backends/shared/budget";
import {
  cachedBytes,
  meshEvictions,
  MESH_CACHE_BYTES,
  MESH_CACHE_MAX,
  MESH_STALE_FRAMES,
  type CachedMesh,
} from "../src/backends/shared/mesh-cache";
import { attachFill } from "../src/backends/fills/impl";
import { fillDeps } from "../src/backends/fills/deps";
import { buildFillMesh, type FillBuildInput, type FillMeshData } from "../src/backends/fills/mesh-build";
import { attachLine } from "../src/backends/lines/impl";
import { lineDeps } from "../src/backends/lines/deps";
import { buildLineMesh, type LineBuildInput, type LineMeshData } from "../src/backends/lines/mesh-build";
import type { BackendContext, BackendHandle, EffectDefinition } from "../src/contract";
import { fakeMap, frameArgs, stubBrowser } from "./fake-map";
import { makeLineTile, makeTile } from "./helpers";

const mapAt = (ratio?: number) => (ratio === undefined ? {} : { getPixelRatio: () => ratio }) as never;

describe("offscreenScale: full-frame targets at most at DPR 2", () => {
  it("is 1 up to DPR 2 (and for a map without getPixelRatio), 2 / ratio above it", () => {
    expect(offscreenScale(mapAt())).toBe(1);
    expect(offscreenScale(mapAt(0.5))).toBe(1);
    expect(offscreenScale(mapAt(1))).toBe(1);
    expect(offscreenScale(mapAt(2))).toBe(1);
    expect(offscreenScale(mapAt(3))).toBeCloseTo(2 / 3, 10);
    expect(offscreenScale(mapAt(4))).toBe(0.5);
  });

  it("scaledSize rounds to whole pixels and never reaches 0", () => {
    expect(scaledSize(1170, 2532, 2 / 3)).toEqual([780, 1688]);
    expect(scaledSize(100, 80, 1)).toEqual([100, 80]);
    expect(scaledSize(1, 1, 0.1)).toEqual([1, 1]);
  });

  it("a 390×844 phone at DPR 3: one RGBA8 frame target drops from 11.3 MB to 5 MB", () => {
    const [w, h] = scaledSize(390 * 3, 844 * 3, offscreenScale(mapAt(3)));
    expect((390 * 3 * 844 * 3 * 4) / 2 ** 20).toBeCloseTo(11.3, 1);
    expect((w * h * 4) / 2 ** 20).toBeLessThan(5.1);
  });
});

describe("meshEvictions: the tile-mesh cache by count and by bytes", () => {
  const MB = 1024 * 1024;

  it("evicts nothing within both limits, however old", () => {
    const c = new Map<string, CachedMesh | null>([["a", { lastUsed: 0, bytes: MB }], ["b", null]]);
    expect(meshEvictions(c, 10_000)).toEqual([]);
  });

  it("over the count limit: the stale meshes and the empty entries go, recent ones stay (the old rule)", () => {
    const c = new Map<string, CachedMesh | null>();
    for (let i = 0; i <= MESH_CACHE_MAX; i++) c.set(`t${i}`, { lastUsed: i < 10 ? 0 : 2000, bytes: 1000 });
    c.set("empty", null);
    const out = meshEvictions(c, 2000);
    expect(out.sort()).toEqual(["empty", ...Array.from({ length: 10 }, (_, i) => `t${i}`)].sort());
  });

  it("over the byte budget: least recently used first, until under it — never a mesh drawn this frame", () => {
    const frame = 100;
    const quarter = MESH_CACHE_BYTES / 4;
    const c = new Map<string, CachedMesh | null>([
      ["old", { lastUsed: 10, bytes: quarter }],
      ["older", { lastUsed: 5, bytes: quarter }],
      ["recent", { lastUsed: 90, bytes: quarter }],
      ["now1", { lastUsed: frame, bytes: quarter }],
      ["now2", { lastUsed: frame, bytes: quarter }],
    ]);
    // 5 quarters is over by one: the least recently used goes
    expect(meshEvictions(c, frame)).toEqual(["older"]);
    const heavy = new Map<string, CachedMesh | null>([
      ["a", { lastUsed: 1, bytes: MESH_CACHE_BYTES }],
      ["b", { lastUsed: 2, bytes: MESH_CACHE_BYTES }],
      ["in-view", { lastUsed: frame, bytes: 3 * MESH_CACHE_BYTES }],
    ]);
    // even with everything else gone the view is over budget: it stays
    expect(meshEvictions(heavy, frame)).toEqual(["a", "b"]);
  });

  it("stale is unused for more than MESH_STALE_FRAMES frames", () => {
    const c = new Map<string, CachedMesh | null>();
    for (let i = 0; i <= MESH_CACHE_MAX; i++) c.set(`t${i}`, { lastUsed: 1000, bytes: 1 });
    expect(meshEvictions(c, 1000 + MESH_STALE_FRAMES)).toEqual([]);
    expect(meshEvictions(c, 1001 + MESH_STALE_FRAMES)).toHaveLength(MESH_CACHE_MAX + 1);
  });
});

describe("cachedBytes", () => {
  it("sums every mesh, empty entries weighing nothing", () => {
    const c = new Map<string, CachedMesh | null>([["a", { lastUsed: 0, bytes: 3 }], ["b", null], ["c", { lastUsed: 1, bytes: 4 }]]);
    expect(cachedBytes(c)).toBe(7);
    expect(cachedBytes(new Map())).toBe(0);
  });
});

/** A ring of `n` points around the tile centre, tile units. */
const ring = (n: number) =>
  Array.from({ length: n }, (_, i): [number, number] => {
    const a = (i / n) * 2 * Math.PI;
    return [2048 + Math.round(1500 * Math.cos(a)), 2048 + Math.round(1500 * Math.sin(a))];
  });

/**
 * The fills and lines backends' caches under the byte budget (ml-9jwu), the
 * real mesh builders answering in place of the worker. A pan along a row of
 * tiles, two in view at a time, against a budget of a few meshes — handed in
 * through the backend's deps; the default is the shared MESH_CACHE_BYTES.
 */
const BACKENDS = [
  {
    name: "fills",
    kind: "fill",
    layerType: "fill",
    deps: fillDeps,
    attach: (ctx: BackendContext<unknown>, maxBytes: number) =>
      attachFill(ctx, { ...fillDeps, meshEvictions: (c, f) => meshEvictions(c, f, MESH_CACHE_MAX, maxBytes) }),
    tile: () => makeTile("building", [{ rings: [ring(400)] }]),
    build: (msg: unknown) => buildFillMesh(msg as FillBuildInput),
    /** What the backend counts for one mesh: vertices and indices. */
    weigh: (m: unknown) => (m as FillMeshData).vertices.byteLength + (m as FillMeshData).indices.byteLength,
  },
  {
    name: "lines",
    kind: "line",
    layerType: "line",
    deps: lineDeps,
    attach: (ctx: BackendContext<unknown>, maxBytes: number) =>
      attachLine(ctx, { ...lineDeps, meshEvictions: (c, f) => meshEvictions(c, f, MESH_CACHE_MAX, maxBytes) }),
    tile: () => makeLineTile("building", [{ parts: [ring(400)] }]),
    build: (msg: unknown) => buildLineMesh(msg as LineBuildInput),
    /** What the backend counts for one mesh: instances and their along offsets (a float each). */
    weigh: (m: unknown) => {
      const l = m as LineMeshData;
      return l.instances.byteLength + l.count * 4;
    },
  },
] as const;

describe.each(BACKENDS)("$name backend: the mesh cache under its byte budget (ml-9jwu)", (b) => {
  const handles: BackendHandle[] = [];
  /** The tile columns (x from the first) each build was posted for. */
  const posted: number[] = [];
  const X0 = 9646;

  beforeEach(() => {
    posted.length = 0;
    // A clock that runs 20 ms between readings, as a loaded box can between
    // two uploads in one frame (ml-tcse): these tests count builds and draws
    // per frame, so they lift the frame's upload budget (buildBudgetMs, a
    // wall-time limit on uploads) rather than race it.
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (now += 20));
    stubBrowser((msg, w) => {
      const m = msg as { id: number; kind: string; x: number };
      posted.push(m.x - X0);
      const mesh = b.build(msg);
      setTimeout(() => w.onmessage!({ data: { id: m.id, kind: m.kind, mesh, ms: 0 } }));
    });
  });
  afterEach(() => {
    for (const h of handles.splice(0)) h.detach();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const def = {
    type: "flat",
    params: z.object({}),
    fragment: "vec4 effect_color(EffectInput i) { return vec4(1.0); }",
  } as unknown as EffectDefinition<unknown>;
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const coord = (x: number) => ({ key: `t${x}`, wrap: 0, overscaledZ: 15, canonical: { z: 15, x: X0 + x, y: 12319 } });

  /** An attached effect over a row of identical tiles, its budget `meshes` of them. */
  async function attached(meshes: number) {
    const map = fakeMap("static", b.layerType);
    const tile = b.tile();
    const raw = tile.buffer.slice(tile.byteOffset, tile.byteOffset + tile.byteLength) as ArrayBuffer;
    const tm = map.style.tileManagers["bld"]!;
    tm.getTileByID.mockImplementation(() => ({ state: "loaded", latestRawTileData: raw }));
    let view: number[] = [];
    tm.getVisibleCoordinates.mockImplementation(() => view.map(coord));
    const weight = b.weigh(b.build({ kind: b.kind, raw, sourceLayer: "building", z: 15, x: X0, y: 12319, zoom: 15 }));
    const budget = Math.floor(meshes * weight);
    const handle = b.attach({ map: map as never, layerId: "static", definition: def, params: {}, options: { buildBudgetMs: Infinity } }, budget);
    handles.push(handle);
    await settle();
    expect(handle.active).toBe(true);
    const fx = map.custom.get(handle.customLayerId!)!;
    const stats = handle.stats as Record<string, number>;
    /** Pan to `next`: a frame posts its builds, the answers arrive, the next frame uploads and draws them. */
    const show = async (next: number[]) => {
      view = next;
      fx.render(map.gl, frameArgs);
      await settle();
      await settle();
      fx.render(map.gl, frameArgs);
    };
    return { map, stats, show, weight, budget };
  }

  it("by default the backend evicts with the shared rule and budget (meshEvictions, MESH_CACHE_BYTES)", () => {
    expect(b.deps.meshEvictions).toBe(meshEvictions);
    expect(b.deps.cachedBytes).toBe(cachedBytes);
  });

  it("a long pan: the least recently used tiles out of view go past the budget; every tile in view still draws", async () => {
    const { map, stats, show, weight, budget } = await attached(4.5);
    expect(weight).toBeGreaterThan(1000);
    await show([0, 1]);
    expect(stats.meshBytes).toBe(2 * weight);
    for (let x = 1; x <= 12; x++) {
      await show([x, x + 1]);
      // the tiles in view draw however the cache was trimmed: no popping
      expect(stats.tilesDrawn, `view ${x}`).toBe(2);
      expect(stats.meshBytes, `view ${x}`).toBeLessThanOrEqual(budget);
      expect(stats.meshes, `view ${x}`).toBeLessThanOrEqual(4);
    }
    // 14 tiles built, 4 kept: 10 evicted, their GL buffers deleted
    expect(stats.builds).toBe(14);
    expect(stats.meshes).toBe(4);
    expect(stats.meshBytes).toBe(4 * weight);
    expect(map.counts.deleteBuffer).toBeGreaterThanOrEqual(10 * 2);
  });

  it("the most recently used stay: panning back to a kept tile draws it at once; an evicted one rebuilds on demand", async () => {
    const { stats, show } = await attached(4.5);
    for (let x = 0; x <= 6; x++) await show([x, x + 1]);
    expect(stats.builds).toBe(8);
    // tiles 4 and 5 were drawn two and three frames ago: still cached, nothing rebuilt
    posted.length = 0;
    await show([4, 5]);
    expect(posted).toEqual([]);
    expect(stats.builds).toBe(8);
    expect(stats.tilesDrawn).toBe(2);
    // tiles 0 and 1 left the cache long ago: requested again, drawn once built
    await show([0, 1]);
    expect(posted.sort()).toEqual([0, 1]);
    expect(stats.builds).toBe(10);
    expect(stats.tilesDrawn).toBe(2);
    expect(stats.meshes).toBe(4);
  });

  it("the tiles in view stay even when they alone are over the budget", async () => {
    const { stats, show, weight } = await attached(0.5);
    await show([0, 1]);
    await show([2, 3]);
    expect(stats.tilesDrawn).toBe(2);
    expect(stats.meshes).toBe(2);
    expect(stats.meshBytes).toBe(2 * weight);
  });
});
