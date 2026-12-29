/**
 * The static layer's lifecycle under both custom-layer backends (shared:
 * backends/shared/static-layer.ts): a WebGL context loss and restore
 * (ml-o6il), and the page editing the static layer while an effect draws
 * over it — its visibility, its opacity, its filter. Against the fake map
 * of tests/fake-map.ts; the browser legs are e2e/effects.spec.ts test 9 and
 * e2e/effects-fills.spec.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { extrusions } from "../src/backends/extrusions/impl";
import { attachFill } from "../src/backends/fills/impl";
import { fillDeps } from "../src/backends/fills/deps";
import { attachLine } from "../src/backends/lines/impl";
import { lineDeps } from "../src/backends/lines/deps";
import { resetWarnings } from "../src/log";
import type { BackendContext, BackendHandle, EffectDefinition } from "../src/contract";
import { fakeMap, frameArgs, stubBrowser, type FakeMap } from "./fake-map";

type Post = { id: number; kind?: string; filter?: unknown };

const BACKENDS = [
  {
    name: "extrusions",
    layerType: "fill-extrusion",
    opacity: "fill-extrusion-opacity",
    attach: (ctx: BackendContext<unknown>) => extrusions.attach(ctx),
  },
  {
    name: "fills",
    layerType: "fill",
    opacity: "fill-opacity",
    attach: (ctx: BackendContext<unknown>) => attachFill(ctx, fillDeps),
  },
] as const;

const coord = { key: "t", wrap: 0, overscaledZ: 15, canonical: { z: 15, x: 9646, y: 12319 } };

describe.each(BACKENDS)("$name backend: the static layer's lifecycle", (b) => {
  let posts: Post[] = [];
  let worker: { onmessage: ((e: { data: unknown }) => void) | null } | null = null;
  /** Answer every build posted so far, as the current worker does (echoing `kind`). */
  const answer = (echo = true) => {
    const all = posts;
    posts = [];
    for (const p of all) worker!.onmessage!({ data: { id: p.id, mesh: null, ms: 0, ...(echo ? { kind: p.kind } : {}) } });
  };
  const settle = () => new Promise((r) => setTimeout(r, 0));
  /** Every handle a test attached: detached after it, so the shared worker pool never outlives a test. */
  const handles: BackendHandle[] = [];

  beforeEach(() => {
    posts = [];
    stubBrowser((msg, w) => {
      posts.push(msg as Post);
      worker = w;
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

  /** One loaded tile, with bytes unless `bytes` is false (then a tile with data whose bytes MapLibre no longer exposes). */
  function withTile(map: FakeMap, bytes = true) {
    const tm = map.style.tileManagers["bld"]!;
    tm.getVisibleCoordinates.mockImplementation(() => [coord]);
    tm.getTileByID.mockImplementation(() =>
      bytes ? { state: "loaded", latestRawTileData: new ArrayBuffer(8) } : { state: "loaded", latestRawTileData: null, latestFeatureIndex: {} }
    );
    return tm;
  }

  async function attached(map: FakeMap = fakeMap("static", b.layerType)) {
    const handle: BackendHandle = b.attach({ map: map as never, layerId: "static", definition: def, params: {}, options: {} });
    handles.push(handle);
    await settle();
    expect(handle.active).toBe(true);
    const fxId = handle.customLayerId!;
    return { map, handle, fxId, render: () => map.custom.get(fxId)!.render(map.gl, frameArgs) };
  }

  // ------------------------------------------------------------ context loss

  it("after a context restore: re-adds its layer above the static one, reads the rebuilt tile manager, recompiles", async () => {
    const { map, fxId, render } = await attached();
    const before = map.style.tileManagers["bld"]!;
    render();
    const programs = map.counts.createProgram;
    expect(programs).toBeGreaterThan(0);

    map.loseContext()();

    expect(map.getLayersOrder()).toEqual(["static", fxId, "labels"]);
    const after = map.style.tileManagers["bld"]!;
    render();
    expect(after.getVisibleCoordinates).toHaveBeenCalledTimes(1);
    expect(before.getVisibleCoordinates).toHaveBeenCalledTimes(1);
    expect(map.counts.createProgram).toBe(programs * 2);
  });

  it("after a context restore the static layer stays hidden, and detach restores its AUTHORED opacity", async () => {
    const authored = fakeMap("static", b.layerType);
    authored.setPaintProperty("static", b.opacity, 0.7);
    const { map, handle } = await attached(authored);
    expect(map.getPaintProperty("static", b.opacity)).toBe(0);

    map.loseContext()();

    expect(map.getPaintProperty("static", b.opacity)).toBe(0);
    handle.detach();
    expect(map.getPaintProperty("static", b.opacity)).toBe(0.7);
    expect(map.getLayersOrder()).toEqual(["static", "labels"]);
  });

  it("a suspended (terrain) effect re-acquires the tiles on restore, so a later resume draws from the rebuilt manager", async () => {
    const { map, fxId, render } = await attached();
    let terrain = true;
    map.getTerrain = (() => (terrain ? { source: "dem" } : null)) as never;
    map.fire("terrain");
    expect(map.getLayersOrder()).toEqual(["static", "labels"]);

    map.loseContext()();
    expect(map.getLayersOrder()).toEqual(["static", "labels"]); // still suspended: nothing installed

    terrain = false;
    map.fire("terrain");
    expect(map.getLayersOrder()).toEqual(["static", fxId, "labels"]);
    const after = map.style.tileManagers["bld"]!;
    render();
    expect(after.getVisibleCoordinates).toHaveBeenCalledTimes(1);
  });

  it("the no-raw-bytes watchdog restarts on a context loss (the rebuilt tiles get their own 30 frames)", async () => {
    const { map, handle, render } = await attached();
    withTile(map, false);
    for (let i = 0; i < 20; i++) render();
    map.loseContext()();
    withTile(map, false);
    for (let i = 0; i < 20; i++) render();
    await settle();
    expect(handle.active).toBe(true);
  });

  // ------------------------------------------------------------ page edits

  it("draws nothing while the page hides the static layer (visibility: none), and again once shown", async () => {
    const { map, render } = await attached();
    const tm = withTile(map);
    render();
    expect(tm.getVisibleCoordinates).toHaveBeenCalledTimes(1);

    map.setLayoutProperty("static", "visibility", "none");
    map.fire("styledata");
    render();
    expect(tm.getVisibleCoordinates).toHaveBeenCalledTimes(1);

    map.setLayoutProperty("static", "visibility", "visible");
    map.fire("styledata");
    render();
    expect(tm.getVisibleCoordinates).toHaveBeenCalledTimes(2);
  });

  it("a page opacity edit keeps the static layer hidden and becomes what detach restores", async () => {
    const authored = fakeMap("static", b.layerType);
    authored.setPaintProperty("static", b.opacity, 0.7);
    const { map, handle } = await attached(authored);

    map.setPaintProperty("static", b.opacity, 0.4);
    map.fire("styledata");
    expect(map.getPaintProperty("static", b.opacity)).toBe(0);
    map.fire("styledata"); // its own re-hide is not read back as the page's value
    expect(map.getPaintProperty("static", b.opacity)).toBe(0);

    handle.detach();
    expect(map.getPaintProperty("static", b.opacity)).toBe(0.4);
  });

  it("a page opacity reset (undefined) is restored as unset", async () => {
    const authored = fakeMap("static", b.layerType);
    authored.setPaintProperty("static", b.opacity, 0.7);
    const { map, handle } = await attached(authored);
    map.setPaintProperty("static", b.opacity, undefined);
    map.fire("styledata");
    expect(map.getPaintProperty("static", b.opacity)).toBe(0);
    handle.detach();
    expect(map.getPaintProperty("static", b.opacity)).toBeUndefined();
  });

  it("a page setFilter rebuilds every tile with the new filter; builds in flight under the old one are dropped", async () => {
    const authored = fakeMap("static", b.layerType);
    authored.setFilter("static", ["==", ["get", "kind"], "park"]);
    const { map, render } = await attached(authored);
    withTile(map);
    render();
    expect(posts.map((p) => p.filter)).toEqual([["==", ["get", "kind"], "park"]]);
    answer();
    await settle();
    render();
    render();
    expect(posts).toEqual([]); // built: nothing re-posted

    map.setFilter("static", ["==", ["get", "kind"], "wood"]);
    map.fire("styledata");
    render();
    expect(posts.map((p) => p.filter)).toEqual([["==", ["get", "kind"], "wood"]]);

    // an edit while that build is in flight: its result is dropped, the tile rebuilds again
    map.setFilter("static", ["==", ["get", "kind"], "meadow"]);
    map.fire("styledata");
    render();
    expect(posts.map((p) => p.filter)).toEqual([
      ["==", ["get", "kind"], "wood"],
      ["==", ["get", "kind"], "meadow"],
    ]);
    answer();
    await settle();
    render();
    render();
    expect(posts).toEqual([]);

    map.fire("styledata"); // an unrelated style change: no rebuild
    render();
    expect(posts).toEqual([]);
  });
});

/**
 * The no-raw-bytes guard (ml-6cc.1), under all three tile backends: loaded
 * tiles that hold data (a feature index) but never expose
 * `tile.latestRawTileData` for 30 frames mean the internal is gone — the
 * effect declares absence. A GeoJSON tile with none of the source's
 * features is loaded with no bytes and no feature index: empty, nothing to
 * draw, and the effect stays active (and ready) however long it is in view.
 */
describe.each([
  ...BACKENDS,
  {
    name: "lines",
    layerType: "line",
    opacity: "line-opacity",
    attach: (ctx: BackendContext<unknown>) => attachLine(ctx, lineDeps),
  },
] as const)("$name backend: the no-raw-bytes guard", (b) => {
  let posts: unknown[] = [];
  const handles: BackendHandle[] = [];
  const settle = () => new Promise((r) => setTimeout(r, 0));
  beforeEach(() => {
    posts = [];
    resetWarnings();
    stubBrowser((msg) => posts.push(msg));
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

  /** Attach, show `tile` in view for `frames` frames, and let a deferred absence land. */
  async function inView(tile: Record<string, unknown>, frames: number) {
    const map = fakeMap("static", b.layerType);
    const handle = b.attach({ map: map as never, layerId: "static", definition: def, params: {}, options: {} });
    handles.push(handle);
    await settle();
    expect(handle.active).toBe(true);
    const tm = map.style.tileManagers["bld"]!;
    tm.getVisibleCoordinates.mockImplementation(() => [coord]);
    tm.getTileByID.mockImplementation(() => tile);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    // one task per frame, as MapLibre runs them (extrusions prepare a frame once per task)
    for (let i = 0; i < frames; i++) {
      const fx = map.custom.get(handle.customLayerId!);
      if (!fx) break; // absent: its layer removed
      fx.render(map.gl, frameArgs);
      await settle();
    }
    return { handle, warn };
  }

  it("declares absence once loaded tiles with a feature index expose no bytes for 30 frames (the internal gone)", async () => {
    const { handle, warn } = await inView({ state: "loaded", latestRawTileData: null, latestFeatureIndex: {} }, 40);
    expect(handle.active).toBe(false);
    expect(handle.reason).toMatch(/expose no raw bytes \(tile\.latestRawTileData\)/);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("an empty GeoJSON tile (no bytes, no feature index) is nothing to draw: active after 60 frames, no warning, no build", async () => {
    const { handle, warn } = await inView({ state: "loaded", latestRawTileData: undefined, buckets: {} }, 60);
    expect(handle.active).toBe(true);
    expect(handle.reason).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
    expect(posts).toEqual([]);
    // nothing to build: the visible tiles are built
    await expect(handle.ready()).resolves.toBeUndefined();
  });
});

describe("fills backend: a stale mesh worker", () => {
  beforeEach(() => stubBrowser());
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("a worker that does not echo kind \"fill\" (a pre-U10 self-hosted copy) declares absence, naming it", async () => {
    let posted: { id: number } | null = null;
    let w: { onmessage: ((e: { data: unknown }) => void) | null } | null = null;
    vi.unstubAllGlobals();
    stubBrowser((msg, worker) => {
      posted = msg as { id: number };
      w = worker;
    });
    const map = fakeMap("static", "fill");
    const handle = attachFill({
      map: map as never,
      layerId: "static",
      definition: {
        type: "flat",
        params: z.object({}),
        fragment: "vec4 effect_color(EffectInput i) { return vec4(1.0); }",
      } as unknown as EffectDefinition<unknown>,
      params: {},
      options: { workerUrl: "/old/extrusions-worker.js" },
    }, fillDeps);
    await new Promise((r) => setTimeout(r, 0));
    const tm = map.style.tileManagers["bld"]!;
    tm.getVisibleCoordinates.mockImplementation(() => [coord]);
    tm.getTileByID.mockImplementation(() => ({ state: "loaded", latestRawTileData: new ArrayBuffer(8) }));
    map.custom.get(handle.customLayerId!)!.render(map.gl, frameArgs);
    expect(posted).not.toBeNull();
    // what a pre-U10 worker answers: an extrusion mesh, no `kind`
    w!.onmessage!({ data: { id: posted!.id, mesh: { vertices: new Uint8Array(0) }, ms: 1 } });
    await vi.waitFor(() => expect(handle.active).toBe(false));
    expect(handle.reason).toMatch(/\/old\/extrusions-worker\.js.*does not build fill meshes/);
    expect(map.getLayersOrder()).toEqual(["static", "labels"]);
    handle.detach();
  });
});
