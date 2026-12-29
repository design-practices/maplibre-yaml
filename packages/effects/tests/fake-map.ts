/**
 * Just enough of a maplibre-gl Map for the custom-layer backends, doing what
 * maplibre-gl 5.x and 6.x do across a WebGL context loss: on loss the style
 * is destroyed; on restore it is rebuilt from its serialization with NEW
 * tile managers and without custom layers. Style edits (`setPaintProperty`,
 * `setFilter`, `setLayoutProperty`) do not fire `styledata` on their own —
 * MapLibre fires it from the next frame — so a test calls `map.fire("styledata")`.
 */
import { vi } from "vitest";

export class FakeWebGL2 {}

/** A WebGL2 context whose every call succeeds; counts program creation, keeps each shader's source. */
export function fakeGl() {
  const counts = { createProgram: 0, deleteBuffer: 0, sources: [] as string[] };
  const target = Object.create(FakeWebGL2.prototype) as object;
  const gl = new Proxy(target, {
    get(_t, prop) {
      if (prop === "createProgram") return () => (counts.createProgram++, {});
      if (prop === "deleteBuffer") return () => void counts.deleteBuffer++;
      if (prop === "shaderSource") return (_s: unknown, src: string) => void counts.sources.push(src);
      if (prop === "getShaderParameter" || prop === "getProgramParameter") return () => true;
      if (typeof prop === "string" && /^[A-Z_0-9]+$/.test(prop)) return 0;
      return () => ({});
    },
  });
  return { gl, counts };
}

export function tileManager() {
  return {
    getVisibleCoordinates: vi.fn(() => [] as unknown[]),
    getTileByID: vi.fn(() => undefined as unknown),
  };
}

export type Layer = {
  id: string;
  type: string;
  source?: string;
  sourceLayer?: string;
  paint: Record<string, unknown>;
  layout?: Record<string, unknown>;
  filter?: unknown;
};

/** A map whose first layer (`id`, `type`) draws from vector source "bld" under a symbol layer "labels". */
export function fakeMap(id = "buildings", type = "fill-extrusion") {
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
    getLayer: (lid: string) => map.layers.find((l) => l.id === lid),
    addLayer(layer: Layer & { render?: (gl: unknown, args: unknown) => void }, before?: string) {
      const at = before ? map.layers.findIndex((l) => l.id === before) : -1;
      map.layers.splice(at >= 0 ? at : map.layers.length, 0, { ...layer, paint: {} });
      if (layer.type === "custom") map.custom.set(layer.id, layer as never);
    },
    removeLayer(lid: string) {
      map.layers = map.layers.filter((l) => l.id !== lid);
      map.custom.delete(lid);
    },
    getLayersOrder: () => map.layers.map((l) => l.id),
    getStyle: () => ({ sources: { bld: { type: "vector" } }, layers: map.layers }),
    getSource: () => ({ maxzoom: 14 }),
    getFilter: (lid: string) => map.getLayer(lid)?.filter,
    setFilter(lid: string, f: unknown) {
      map.getLayer(lid)!.filter = f ?? undefined;
    },
    getPaintProperty: (lid: string, p: string) => map.getLayer(lid)?.paint[p],
    setPaintProperty(lid: string, p: string, v: unknown) {
      const l = map.getLayer(lid)!;
      if (v === undefined) delete l.paint[p];
      else l.paint[p] = v;
    },
    getLayoutProperty: (lid: string, p: string) => map.getLayer(lid)?.layout?.[p],
    setLayoutProperty(lid: string, p: string, v: unknown) {
      const l = map.getLayer(lid)!;
      l.layout = { ...l.layout, [p]: v };
    },
    getLight: () => undefined,
    getBearing: () => 0,
    getCanvas: () => ({ getContext: () => gl }),
    getContainer: () => ({}),
    getProjection: () => ({ type: "mercator" }),
    getTerrain: () => null,
    getCenter: () => ({ lng: -74, lat: 40.7 }),
    getZoom: () => 15,
    isStyleLoaded: () => map.styleLoaded,
    loaded: () => map.styleLoaded,
    hasImage: () => false,
    getImage: () => null,
    triggerRepaint() {},
    /** What MapLibre does: destroy the style on loss, rebuild it from its serialization on restore. */
    loseContext() {
      const serialized = map.layers
        .filter((l) => l.type !== "custom")
        .map((l) => ({ ...l, paint: { ...l.paint }, layout: { ...l.layout } }));
      map.fire("webglcontextlost");
      map.layers = [];
      map.custom.clear();
      return () => {
        map.layers = serialized;
        map.style = { tileManagers: { bld: tileManager() } };
        map.styleLoaded = false;
        map.fire("webglcontextrestored");
        map.styleLoaded = true;
        map.fire("styledata");
        map.fire("idle");
      };
    },
  };
  map.layers.push(
    { id, type, source: "bld", sourceLayer: "building", paint: {} },
    { id: "labels", type: "symbol", source: "bld", sourceLayer: "place", paint: {} }
  );
  return map;
}

export type FakeMap = ReturnType<typeof fakeMap>;

/** The custom-layer render arguments maplibre-gl 5 passes. */
export const frameArgs = { defaultProjectionData: { mainMatrix: new Float32Array(16) } };

/**
 * The render arguments of a globe variant (maplibre-gl 5.24 and later, on
 * the sphere): its shader data and the whole custom-layer projection data.
 */
export const globeArgs = {
  shaderData: {
    variantName: "globe",
    vertexShaderPrelude: "uniform mat4 u_projection_matrix;\nvec4 projectTile(vec2 p) { return u_projection_matrix * vec4(p, 0.0, 1.0); }",
    define: "#define GLOBE",
  },
  defaultProjectionData: {
    mainMatrix: new Float64Array(16),
    fallbackMatrix: new Float64Array(16),
    tileMercatorCoords: [0, 0, 1, 1],
    clippingPlane: [0, 0, 1, 0],
    projectionTransition: 0,
  },
};

/** Stub the browser globals the backends touch (WebGL2, Worker); quiet the absence warnings. */
export function stubBrowser(onPost?: (msg: unknown, worker: { onmessage: ((e: { data: unknown }) => void) | null }) => void) {
  vi.stubGlobal("WebGL2RenderingContext", FakeWebGL2);
  vi.stubGlobal(
    "Worker",
    class {
      onmessage: ((e: { data: unknown }) => void) | null = null;
      onerror = null;
      postMessage(msg: unknown) {
        onPost?.(msg, this);
      }
      terminate() {}
    }
  );
  vi.spyOn(console, "warn").mockImplementation(() => {});
}
