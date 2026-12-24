/**
 * The extrusions backend across a WebGL context loss (ml-o6il), against a
 * fake map that does what maplibre-gl 5.x and 6.x do: on loss the style is
 * destroyed; on restore it is rebuilt from its serialization with NEW tile
 * managers and without custom layers. The browser leg (e2e/effects.spec.ts
 * test 9) proves the pixels; this pins the lifecycle.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { extrusions } from "../src/backends/extrusions/backend";
import type { EffectDefinition } from "../src/contract";

class FakeWebGL2 {}

/** A WebGL2 context whose every call succeeds; counts program creation. */
function fakeGl() {
  const counts = { createProgram: 0 };
  const target = Object.create(FakeWebGL2.prototype) as object;
  const gl = new Proxy(target, {
    get(_t, prop) {
      if (prop === "createProgram") return () => (counts.createProgram++, {});
      if (prop === "getShaderParameter" || prop === "getProgramParameter") return () => true;
      if (typeof prop === "string" && /^[A-Z_0-9]+$/.test(prop)) return 0;
      return () => ({});
    },
  });
  return { gl, counts };
}

function tileManager() {
  return {
    getVisibleCoordinates: vi.fn(() => [] as unknown[]),
    getTileByID: vi.fn(() => undefined),
  };
}

type Layer = { id: string; type: string; source?: string; sourceLayer?: string; paint: Record<string, unknown> };

/** Just enough of a maplibre-gl Map for the backend. */
function fakeMap() {
  const handlers = new Map<string, Set<(...a: unknown[]) => void>>();
  const { gl, counts } = fakeGl();
  const map = {
    gl,
    counts,
    styleLoaded: true,
    layers: [] as Layer[],
    custom: new Map<string, { render: (gl: unknown, args: unknown) => void }>(),
    style: { tileManagers: { bld: tileManager() } } as { tileManagers: Record<string, ReturnType<typeof tileManager>> },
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
    addLayer(layer: Layer & { render?: (gl: unknown, args: unknown) => void }, before?: string) {
      const at = before ? map.layers.findIndex((l) => l.id === before) : -1;
      map.layers.splice(at >= 0 ? at : map.layers.length, 0, { ...layer, paint: {} });
      if (layer.type === "custom") map.custom.set(layer.id, layer as never);
    },
    removeLayer(id: string) {
      map.layers = map.layers.filter((l) => l.id !== id);
      map.custom.delete(id);
    },
    getLayersOrder: () => map.layers.map((l) => l.id),
    getStyle: () => ({ sources: { bld: { type: "vector" } }, layers: map.layers }),
    getSource: () => ({ maxzoom: 14 }),
    getFilter: () => undefined,
    getPaintProperty: (id: string, p: string) => map.getLayer(id)?.paint[p],
    setPaintProperty(id: string, p: string, v: unknown) {
      const l = map.getLayer(id)!;
      if (v === undefined) delete l.paint[p];
      else l.paint[p] = v;
    },
    getLight: () => undefined,
    getBearing: () => 0,
    getCanvas: () => ({ getContext: () => gl, clientHeight: 600 }),
    getContainer: () => ({ clientHeight: 600 }),
    getPitch: () => 0,
    getProjection: () => ({ type: "mercator" }),
    getTerrain: () => null,
    getCenter: () => ({ lng: -74, lat: 40.7 }),
    getZoom: () => 15,
    isStyleLoaded: () => map.styleLoaded,
    loaded: () => map.styleLoaded,
    hasImage: () => false,
    triggerRepaint() {},
    /** What MapLibre does: destroy the style on loss, rebuild it from its serialization on restore. */
    loseContext() {
      const serialized = map.layers.filter((l) => l.type !== "custom").map((l) => ({ ...l, paint: { ...l.paint } }));
      map.fire("webglcontextlost");
      map.layers = [];
      map.custom.clear();
      return () => {
        map.layers = serialized;
        map.style = { tileManagers: { bld: tileManager() } };
        map.styleLoaded = false;
        map.fire("webglcontextrestored");
        map.styleLoaded = true;
        map.fire("idle");
      };
    },
  };
  map.layers.push(
    { id: "buildings", type: "fill-extrusion", source: "bld", sourceLayer: "building", paint: {} },
    { id: "labels", type: "symbol", source: "bld", sourceLayer: "place", paint: {} }
  );
  return map;
}

const def = {
  type: "flat",
  backend: extrusions,
  params: z.object({}),
  fragment: "vec4 fx_shade(FxSurface s) { return vec4(1.0); }",
} as unknown as EffectDefinition<unknown>;

const frameArgs = { defaultProjectionData: { mainMatrix: new Float32Array(16) } };

describe("extrusions backend: WebGL context loss and restore (ml-o6il)", () => {
  beforeEach(() => {
    vi.stubGlobal("WebGL2RenderingContext", FakeWebGL2);
    vi.stubGlobal(
      "Worker",
      class {
        onmessage = null;
        onerror = null;
        postMessage() {}
        terminate() {}
      }
    );
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function attached(map = fakeMap()) {
    const handle = extrusions.attach({ map: map as never, layerId: "buildings", definition: def, params: {}, options: {} });
    await new Promise((r) => setTimeout(r, 0));
    expect(handle.active).toBe(true);
    return { map, handle, fxId: handle.customLayerId! };
  }

  it("re-adds its layer, reads the REBUILT tile manager and recompiles its programs", async () => {
    const { map, fxId } = await attached();
    const before = map.style.tileManagers["bld"]!;
    map.custom.get(fxId)!.render(map.gl, frameArgs);
    expect(before.getVisibleCoordinates).toHaveBeenCalledTimes(1);
    expect(map.counts.createProgram).toBe(2); // effect + depth prepass

    map.loseContext()();

    expect(map.getLayersOrder()).toEqual(["buildings", fxId, "labels"]);
    const after = map.style.tileManagers["bld"]!;
    await Promise.resolve(); // a new frame: MapLibre renders each in its own task (prepareFrame, U7)
    map.custom.get(fxId)!.render(map.gl, frameArgs);
    expect(after.getVisibleCoordinates).toHaveBeenCalledTimes(1);
    expect(before.getVisibleCoordinates).toHaveBeenCalledTimes(1); // the destroyed manager is not read again
    expect(map.counts.createProgram).toBe(4);
  });

  it("keeps the static layer hidden, and detach restores its own opacity, not the serialized 0", async () => {
    const authored = fakeMap();
    authored.setPaintProperty("buildings", "fill-extrusion-opacity", 0.8);
    const { map, handle } = await attached(authored);
    expect(map.getPaintProperty("buildings", "fill-extrusion-opacity")).toBe(0);

    map.loseContext()();

    expect(map.getPaintProperty("buildings", "fill-extrusion-opacity")).toBe(0);
    handle.detach();
    expect(map.getPaintProperty("buildings", "fill-extrusion-opacity")).toBe(0.8);
    expect(map.getLayersOrder()).toEqual(["buildings", "labels"]);
  });
});
