/**
 * @file `MapRenderer` and STAC sources (STAC sources, U3; R15, R17)
 * @module @maplibre-yaml/core/tests/renderer
 *
 * @description
 * - `fitTo` accepts a known extent (`prefetchedExtents`) for ANY source
 *   type: a vector PMTiles source declared through a catalog is framed
 *   from the catalog bbox instead of "only GeoJSON sources and COGs have an
 *   extent" (KTD6); fetched GeoJSON already in hand still wins.
 * - A source handed to the renderer with `stac` still on it (a JS host that
 *   skipped `resolveStacSources`) is reported per source, naming the helper,
 *   and MapLibre is never asked to add a source without a url: an empty
 *   placeholder of the same type stands in, and the source counts as failed.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("maplibre-gl", () => {
  class MockMap {
    private events = new Map<string, Set<Function>>();
    public ctorOptions: any;
    public container: HTMLElement;
    public addControl = vi.fn();
    public removeControl = vi.fn();
    public easeTo = vi.fn();
    public fitBounds = vi.fn();
    public setFilter = vi.fn();
    public setFeatureState = vi.fn();
    public removeFeatureState = vi.fn();
    public triggerRepaint = vi.fn();
    public hasImage = vi.fn(() => false);
    public addImage = vi.fn();
    public setGlobalStateProperty = vi.fn();
    public _locale: Record<string, unknown> = {};
    private layers: any[] = [];
    private sources: Record<string, any> = {};
    constructor(options?: any) {
      this.ctorOptions = options;
      this.container = options.container;
    }
    getContainer = () => this.container;
    getCanvasContainer = () => this.container;
    getCanvas = () => document.createElement("canvas");
    getStyle = () => ({ layers: [...this.layers], sources: { ...this.sources } });
    getLayer = (id: string) => this.layers.find((l) => l.id === id);
    addLayer = vi.fn((spec: any) => {
      this.layers.push({ paint: {}, layout: {}, ...spec });
    });
    removeLayer = vi.fn();
    moveLayer = vi.fn();
    addSource = vi.fn((id: string, spec: any) => {
      this.sources[id] = { ...spec, setData: vi.fn() };
    });
    removeSource = vi.fn();
    getSource = (id: string) => this.sources[id];
    setPaintProperty = vi.fn();
    setLayoutProperty = vi.fn();
    getLayoutProperty = vi.fn();
    on(event: string, cb: Function) {
      if (!this.events.has(event)) this.events.set(event, new Set());
      this.events.get(event)!.add(cb);
    }
    off(event: string, cb: Function) {
      this.events.get(event)?.delete(cb);
    }
    emit(event: string, data?: unknown) {
      this.events.get(event)?.forEach((cb) => cb(data));
    }
    remove() {}
  }
  const AttributionControl = vi.fn(() => ({ type: "attribution" }));
  const NavigationControl = vi.fn(() => ({ type: "navigation" }));
  return {
    default: { Map: MockMap, AttributionControl, NavigationControl, Popup: vi.fn(), Marker: vi.fn() },
    Map: MockMap,
    AttributionControl,
    NavigationControl,
    Popup: vi.fn(),
    Marker: vi.fn(),
  };
});

import { MapRenderer, type MapRendererOptions } from "../../src/renderer/map-renderer";
import type { MapConfig } from "../../src/schemas/map.schema";

const BASE = { center: [0, 0], zoom: 2, mapStyle: "https://example.com/style.json" } as MapConfig;
const BBOX: [number, number, number, number] = [10, 42, 10.4, 42.3];
const VECTOR = { type: "vector", tiles: ["https://tiles.test/{z}/{x}/{y}.pbf"] };

let container: HTMLElement;
let warn: ReturnType<typeof vi.spyOn>;

function render(config: Partial<MapConfig>, layers: unknown[], options: MapRendererOptions, sources?: Record<string, unknown>) {
  const renderer = new MapRenderer(container, { ...BASE, ...config } as MapConfig, layers as never, options, sources as never);
  const map = renderer.getMap() as any;
  return { renderer, map, ctor: map.ctorOptions as Record<string, unknown> };
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  warn.mockRestore();
  document.body.innerHTML = "";
});

describe("fitTo from a known extent (R15, KTD6)", () => {
  it("a vector source with a prefetched extent is framed at construction, with no 'only GeoJSON' warning", () => {
    const { ctor } = render({ fitTo: { source: "outlines" } } as never, [], { prefetchedExtents: { outlines: BBOX } }, { outlines: VECTOR });
    expect(ctor["bounds"]).toEqual([
      [10, 42],
      [10.4, 42.3],
    ]);
    expect(warn.mock.calls.map(String).join("\n")).not.toMatch(/only GeoJSON/);
  });

  it("without an extent a vector source is still unsupported: the authored camera stands, with the warning", () => {
    const { ctor } = render({ fitTo: { source: "outlines" } } as never, [], {}, { outlines: VECTOR });
    expect(ctor["bounds"]).toBeUndefined();
    expect(warn.mock.calls.map(String).join("\n")).toMatch(/only GeoJSON sources and COGs/);
  });

  it("a geojson url source with a known extent is framed on it before any data; data already in hand wins", () => {
    const geojson = { type: "geojson", url: "/d.parquet", format: "geoparquet" };
    const ahead = render({ fitTo: { source: "d" } } as never, [], { prefetchedExtents: { d: BBOX } }, { d: geojson });
    expect(ahead.ctor["bounds"]).toEqual([
      [10, 42],
      [10.4, 42.3],
    ]);
    const data = { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [1, 2] } }] };
    const inHand = render({ fitTo: { source: "d" } } as never, [], { prefetchedExtents: { d: BBOX } }, { d: { ...geojson, prefetchedData: data } });
    expect(inHand.ctor["bounds"]).toEqual([
      [1, 2],
      [1, 2],
    ]);
  });

  it("a COG's extent read ahead still frames it (the ml-aot.120 path)", () => {
    const cog = { type: "raster", url: "/i.tif", format: "cog" };
    const { ctor } = render({ fitTo: { source: "i" } } as never, [], { prefetchedExtents: { i: BBOX } }, { i: cog });
    expect(ctor["bounds"]).toEqual([
      [10, 42],
      [10.4, 42.3],
    ]);
  });
});

describe("a source still carrying stac (R17)", () => {
  async function loadedWith(sources: Record<string, unknown> | undefined, layers: unknown[]) {
    const onError = vi.fn();
    const { renderer, map } = render({}, layers, { onError }, sources);
    const ready = new Promise<void>((resolve) => renderer.on("load", () => resolve()));
    map.emit("load");
    await ready;
    await new Promise((r) => setTimeout(r, 10));
    return { renderer, map, onError };
  }

  it("a named vector source: one per-source notice naming resolveStacSources, a placeholder added instead, the source failed", async () => {
    const { renderer, map, onError } = await loadedWith(
      { cat: { type: "vector", stac: "https://host/collection.json" } },
      [{ id: "outlines", type: "line", source: "cat", "source-layer": "districts" }]
    );
    const sourceErrors = onError.mock.calls.filter(([, , ctx]) => ctx?.kind === "source");
    expect(sourceErrors).toHaveLength(1);
    const [error, fatal, ctx] = sourceErrors[0]!;
    expect(ctx).toEqual({ kind: "source", sourceId: "cat" });
    expect(fatal).toBe(false);
    expect(error.name).toBe("StacUnresolved");
    expect(error.message).toMatch(/stac:/);
    expect(error.message).toMatch(/resolveStacSources\(\)/);
    // MapLibre never saw `stac`, nor a vector source without url or tiles.
    expect(map.addSource).toHaveBeenCalledTimes(1);
    const [id, spec] = map.addSource.mock.calls[0]!;
    expect(id).toBe("cat");
    expect(spec.type).toBe("vector");
    expect(spec.stac).toBeUndefined();
    expect(spec.url).toBeUndefined();
    expect(Array.isArray(spec.tiles)).toBe(true);
    // A vector source MapLibre accepts: its tileSize must be 512 (ml-11b).
    expect(spec.tileSize === undefined || spec.tileSize === 512).toBe(true);
    // The layer over it still draws (nothing), and the source is retried by reload().
    expect(map.addLayer).toHaveBeenCalledWith(expect.objectContaining({ id: "outlines", source: "cat" }), undefined);
    expect([...renderer.failedSources()]).toEqual(["cat"]);
  });

  it("an inline geojson source: the notice against `<layerId>-source`, an empty geojson source added", async () => {
    const { map, onError, renderer } = await loadedWith(undefined, [
      { id: "districts", type: "fill", source: { type: "geojson", stac: { href: "https://host/collection.json" } } },
    ]);
    const sourceErrors = onError.mock.calls.filter(([, , ctx]) => ctx?.kind === "source");
    expect(sourceErrors.map(([, , ctx]) => ctx.sourceId)).toEqual(["districts-source"]);
    expect(sourceErrors[0]![0].name).toBe("StacUnresolved");
    expect(map.addSource).toHaveBeenCalledWith("districts-source", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    expect(map.addLayer).toHaveBeenCalledWith(expect.objectContaining({ id: "districts" }), undefined);
    expect([...renderer.failedSources()]).toEqual(["districts-source"]);
  });

  it("a resolved source (url set, stac gone) is added as any other", async () => {
    const { map, onError, renderer } = await loadedWith({ cat: { type: "vector", url: "https://host/tiles.json" } }, []);
    expect(onError.mock.calls.filter(([, , ctx]) => ctx?.kind === "source")).toEqual([]);
    expect(map.addSource).toHaveBeenCalledWith("cat", { type: "vector", url: "https://host/tiles.json" });
    expect([...renderer.failedSources()]).toEqual([]);
  });
});
