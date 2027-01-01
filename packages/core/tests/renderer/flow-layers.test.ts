/**
 * `flow` and `field` layers in the renderer (flow and field layers U5): drawn
 * as MapLibre custom layers from the `flow` chunk under the document layer's
 * id, over a grid the grid manager holds (never `map.getSource`); paint
 * forwarded to the layer object, zoom range and visibility through
 * MapLibre's own setters; a new field for the source swapped in place (R11);
 * absence declared once per layer below the floor (AE3) or when the chunk
 * can't be downloaded (and `reload()` retries); re-added after a WebGL
 * context restore, which on maplibre-gl 6 destroys the style.
 *
 * The flow chunk and the grid chunk are faked through the seam: their GL
 * drawing and decoding are U2–U4's, tested there.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/** The fakes behind the seam, and the map double. */
const fx = vi.hoisted(() => {
  type Field = { kind: "scalar" | "vector"; url: string };
  const state = {
    /** Custom layers the fake flow chunk made, in order. */
    made: [] as any[],
    /** The flow chunk fails to download while true. */
    flowFails: false,
    /** Grid loads held until released, by URL. */
    held: new Map<string, () => void>(),
    hold: false,
    fields: [] as Field[],
  };
  function makeLayer(kind: "flow" | "field", host: any, spec: { id: string; paint?: Record<string, unknown> }) {
    const layer: any = {
      id: spec.id,
      type: "custom",
      renderingMode: "2d",
      kind,
      host,
      paint: spec.paint,
      onAdd: (..._args: unknown[]) => {
        layer.addedField = host.getField();
      },
      render: () => {},
      onRemove: () => {
        layer.removed = (layer.removed ?? 0) + 1;
      },
      setField: (field: unknown) => {
        layer.fields.push(field);
      },
      setPaint: (paint: unknown) => {
        layer.paints.push(paint);
      },
      fields: [] as unknown[],
      paints: [] as unknown[],
    };
    state.made.push(layer);
    return layer;
  }
  const flowChunk = {
    createFieldLayer: (host: any, spec: any) => makeLayer("field", host, spec),
    createFlowLayer: (host: any, spec: any) => makeLayer("flow", host, spec),
  };
  const gridChunk = {
    loadGrid: (spec: { url: string; encoding: string }) => {
      const field: Field = { kind: spec.encoding === "rg-uv" ? "vector" : "scalar", url: spec.url };
      state.fields.push(field);
      if (!state.hold) return Promise.resolve(field);
      return new Promise<Field>((resolve) => state.held.set(spec.url, () => resolve(field)));
    },
    refitGrid: (field: Field) => field,
  };

  type StyleLayer = { id: string; type: string; source?: string; paint: Record<string, unknown>; layout: Record<string, unknown>; custom?: any };
  /** A map double with a real layer order: custom layers stay out of `getStyle()`, as MapLibre serializes. */
  class MockMap {
    events = new Map<string, Set<Function>>();
    layers: StyleLayer[] = [{ id: "land", type: "fill", source: "basemap", paint: {}, layout: {} }];
    sources: Record<string, any> = { basemap: { type: "vector" } };
    ctorOptions: any;
    container: HTMLElement;
    canvas: HTMLCanvasElement | null = null;
    version = "6.12.0";
    styleLoaded = true;
    addControl = vi.fn();
    removeControl = vi.fn();
    easeTo = vi.fn();
    fitBounds = vi.fn();
    setFilter = vi.fn();
    setFeatureState = vi.fn();
    removeFeatureState = vi.fn();
    setLight = vi.fn();
    triggerRepaint = vi.fn();
    _locale: Record<string, unknown> = {};
    constructor(options: any = {}) {
      this.ctorOptions = options;
      this.container = options.container ?? document.createElement("div");
      if (options.__version) this.version = options.__version;
    }
    find = (id: string) => this.layers.findIndex((l) => l.id === id);
    mustFind = (id: string) => {
      const index = this.find(id);
      if (index < 0) throw new Error(`The layer '${id}' does not exist in the map's style.`);
      return index;
    };
    check = () => {
      if (!this.styleLoaded) throw new Error("Style is not done loading.");
    };
    order = () => this.layers.map((l) => l.id);
    getLayersOrder = () => this.layers.map((l) => l.id);
    getContainer = () => this.container;
    getCanvasContainer = () => this.container;
    getCanvas() {
      if (!this.canvas) {
        this.canvas = document.createElement("canvas");
        this.container.appendChild(this.canvas);
      }
      return this.canvas;
    }
    getStyle = () => ({
      layers: this.layers.filter((l) => l.type !== "custom").map((l) => ({ ...l })),
      sources: { ...this.sources },
    });
    getLayer = (id: string) => this.layers[this.find(id)];
    addLayer = vi.fn((spec: any, before?: string) => {
      this.check();
      if (this.find(spec.id) >= 0) throw new Error(`Layer "${spec.id}" already exists on this map.`);
      const entry: StyleLayer =
        spec.type === "custom"
          ? { id: spec.id, type: "custom", paint: {}, layout: {}, custom: spec }
          : { paint: {}, layout: {}, ...spec, paint: { ...(spec.paint ?? {}) }, layout: { ...(spec.layout ?? {}) } };
      if (before === undefined) this.layers.push(entry);
      else this.layers.splice(this.mustFind(before), 0, entry);
      if (spec.type === "custom") spec.onAdd(this, {});
    });
    removeLayer = vi.fn((id: string) => {
      const [entry] = this.layers.splice(this.mustFind(id), 1);
      entry?.custom?.onRemove(this, {});
    });
    moveLayer = vi.fn((id: string, before?: string) => {
      const [entry] = this.layers.splice(this.mustFind(id), 1);
      if (before === undefined) this.layers.push(entry!);
      else this.layers.splice(this.mustFind(before), 0, entry!);
    });
    addSource = vi.fn((id: string, spec: any) => {
      if (this.sources[id]) throw new Error("There is already a source with this ID");
      this.sources[id] = { ...spec, setData: vi.fn() };
    });
    removeSource = vi.fn((id: string) => {
      delete this.sources[id];
    });
    getSource = (id: string) => this.sources[id];
    setPaintProperty = vi.fn((id: string, property: string, value: unknown) => {
      const layer = this.layers[this.mustFind(id)]!;
      if (layer.type === "custom") throw new Error("Cannot set paint on a custom layer");
      layer.paint[property] = value;
    });
    setLayoutProperty = vi.fn((id: string, property: string, value: unknown) => {
      this.layers[this.mustFind(id)]!.layout[property] = value;
    });
    setLayerZoomRange = vi.fn();
    getLayoutProperty = (id: string, property: string) => this.layers[this.find(id)]?.layout[property];
    on(event: string, cb: Function) {
      if (!this.events.has(event)) this.events.set(event, new Set());
      this.events.get(event)!.add(cb);
    }
    once(event: string, cb: Function) {
      const wrapped = (data: unknown) => {
        this.off(event, wrapped);
        cb(data);
      };
      this.on(event, wrapped);
    }
    off(event: string, cb: Function) {
      this.events.get(event)?.delete(cb);
    }
    emit(event: string, data?: unknown) {
      [...(this.events.get(event) ?? [])].forEach((cb) => cb(data));
    }
    remove() {}
    /** maplibre-gl 6 on a lost context: the style is destroyed; restored, it is rebuilt from its serialization (no custom layers). */
    loseAndRestoreContext() {
      this.emit("webglcontextlost");
      this.layers = this.layers.filter((l) => l.type !== "custom");
      this.styleLoaded = false;
      this.emit("webglcontextrestored");
      this.styleLoaded = true;
      this.emit("style.load");
    }
  }
  return { state, flowChunk, gridChunk, MockMap };
});

vi.mock("maplibre-gl", () => {
  const AttributionControl = vi.fn(() => ({ type: "attribution" }));
  const NavigationControl = vi.fn(() => ({ type: "navigation" }));
  const mod = { Map: fx.MockMap, AttributionControl, NavigationControl, getVersion: () => "6.12.0" };
  return { default: mod, ...mod };
});

vi.mock("../../src/formats/decoders", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/formats/decoders")>();
  const realGetDecoder = real.getDecoder;
  const getDecoder = vi.fn(async (name: string) => {
    if (name === "flow") {
      if (fx.state.flowFails) {
        throw real.chunkFailure("flow" as never, new TypeError("Failed to fetch dynamically imported module: https://h.org/js/chunks/flow.js"), "https://h.org/js/chunks/flow.js");
      }
      return fx.flowChunk;
    }
    if (name === "grid") return fx.gridChunk;
    return realGetDecoder(name as never);
  });
  // The formats reader (ml-0vdf.9 U3) loads the grid chunk itself, and the setup file already
  // loaded it (register-extensions → parser/source-checks → data/resolve-stac) bound to the real
  // seam, before this mock existed: route the real seam through the same fake.
  vi.spyOn(real, "getDecoder").mockImplementation(getDecoder as typeof real.getDecoder);
  return { ...real, getDecoder, prefetchDecoder: vi.fn((name: string) => void getDecoder(name).catch(() => undefined)) };
});

import { LayerManager } from "../../src/renderer/layer-manager";
import { MapRenderer, type MapRendererOptions } from "../../src/renderer/map-renderer";
import { getDecoder, prefetchDecoder } from "../../src/formats/decoders";
import type { AppliedDocument } from "../../src/renderer/update/types";
import type { Layer } from "../../src/schemas/layer.schema";

const TEMP = { type: "grid", url: "https://data.test/temp.png", encoding: "scalar-r", bounds: [-180, -90, 180, 90], range: [193, 328] };
const WIND = { type: "grid", url: "https://data.test/wind.png", encoding: "rg-uv", bounds: [-180, -90, 180, 90], range: [-30, 30] };
const EMPTY = { type: "FeatureCollection", features: [] } as const;

async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
  await new Promise((done) => setTimeout(done, 0));
}

const field = (id: string, extra: Record<string, unknown> = {}) =>
  ({ id, type: "field", source: "temp", paint: { "field-opacity": 0.8 }, ...extra }) as unknown as Layer;
const flow = (id: string, extra: Record<string, unknown> = {}) =>
  ({ id, type: "flow", source: "wind", paint: { "flow-count": 1000 }, ...extra }) as unknown as Layer;
const circle = (id: string) => ({ id, type: "circle", source: { type: "geojson", data: EMPTY }, paint: { "circle-color": "#f00" } }) as unknown as Layer;

const madeFor = (id: string) => fx.state.made.filter((l) => l.id === id);
const lastMade = (id: string) => madeFor(id).at(-1);

beforeEach(() => {
  fx.state.made.length = 0;
  fx.state.fields.length = 0;
  fx.state.flowFails = false;
  fx.state.hold = false;
  fx.state.held.clear();
  vi.mocked(getDecoder).mockClear();
  vi.mocked(prefetchDecoder).mockClear();
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

// ---------------------------------------------------------------------------
// LayerManager
// ---------------------------------------------------------------------------

function managed(options: ConstructorParameters<typeof LayerManager>[2] = {}, callbacks: ConstructorParameters<typeof LayerManager>[1] = {}) {
  const map = new fx.MockMap();
  map.layers.push({ id: "roads", type: "line", source: "basemap", paint: {}, layout: {} });
  const manager = new LayerManager(map as never, callbacks, options);
  return { map, manager };
}

describe("LayerManager: flow and field layers over grid sources", () => {
  it("a field layer over a named grid is added under its own id, below before:, once the field is in", async () => {
    const { map, manager } = managed();
    fx.state.hold = true;
    manager.registerSources({ temp: TEMP });
    const added = manager.addLayer(field("t", { before: "roads" }));
    await flush();
    // Waiting for the field: nothing on the map yet, and MapLibre was never asked for the grid.
    expect(map.addLayer).not.toHaveBeenCalled();
    fx.state.held.get(TEMP.url)!();
    await added;
    expect(map.addLayer).toHaveBeenCalledTimes(1);
    const [spec, before] = map.addLayer.mock.calls[0]!;
    expect(spec).toMatchObject({ id: "t", type: "custom", kind: "field" });
    expect(before).toBe("roads");
    expect(map.order()).toEqual(["land", "t", "roads"]);
    expect(lastMade("t").paint).toEqual({ "field-opacity": 0.8 });
    expect(lastMade("t").addedField).toEqual({ kind: "scalar", url: TEMP.url });
    expect(map.addSource).not.toHaveBeenCalled();
  });

  it("a flow layer over an inline grid source: the grid goes to the grid manager under <id>-source", async () => {
    const { map, manager } = managed();
    await manager.addLayer({ id: "w", type: "flow", source: { ...WIND } } as unknown as Layer);
    expect(lastMade("w").kind).toBe("flow");
    expect(lastMade("w").host.getField()).toEqual({ kind: "vector", url: WIND.url });
    expect(manager.hasGrid("w-source")).toBe(true);
    expect(map.addSource).not.toHaveBeenCalled();
    // Removing the layer drops its inline grid.
    manager.removeLayer("w");
    expect(manager.hasGrid("w-source")).toBe(false);
    expect(map.order()).not.toContain("w");
  });

  it("applies minzoom/maxzoom and visible: false through MapLibre's own setters after the add", async () => {
    const { map, manager } = managed();
    manager.registerSources({ temp: TEMP });
    await manager.addLayer(field("t", { minzoom: 2, maxzoom: 9, visible: false }));
    expect(map.setLayerZoomRange).toHaveBeenCalledWith("t", 2, 9);
    expect(map.setLayoutProperty).toHaveBeenCalledWith("t", "visibility", "none");
  });

  it("two layers drawing one grid both get the new field when the source's URL changes; neither is removed (R11)", async () => {
    const { map, manager } = managed();
    manager.registerSources({ temp: TEMP });
    await manager.addLayer(field("a"));
    await manager.addLayer(field("b"));
    await manager.setSourceUrl("temp", { ...TEMP, url: "https://data.test/temp-2.png" });
    await flush();
    for (const id of ["a", "b"]) {
      expect(lastMade(id).fields).toEqual([{ kind: "scalar", url: "https://data.test/temp-2.png" }]);
    }
    expect(map.removeLayer).not.toHaveBeenCalled();
  });

  it("removeLayer releases the layer's grid subscription: a later swap reaches only the layer still drawing", async () => {
    const { manager } = managed();
    manager.registerSources({ temp: TEMP });
    await manager.addLayer(field("a"));
    await manager.addLayer(field("b"));
    const a = lastMade("a");
    manager.removeLayer("a");
    await manager.setSourceUrl("temp", { ...TEMP, url: "https://data.test/temp-3.png" });
    await flush();
    expect(a.fields).toEqual([]);
    expect(lastMade("b").fields).toHaveLength(1);
    expect(manager.sourceRefCount("temp")).toBe(1);
  });

  it("a layer removed while its field loads is never added", async () => {
    const { map, manager } = managed();
    fx.state.hold = true;
    manager.registerSources({ temp: TEMP });
    const added = manager.addLayer(field("t"));
    await flush();
    manager.removeLayer("t");
    fx.state.held.get(TEMP.url)!();
    await added;
    expect(map.addLayer).not.toHaveBeenCalled();
  });

  it("paint is forwarded to the layer object; zoom and visibility go through MapLibre's setters", async () => {
    const { map, manager } = managed();
    manager.registerSources({ temp: TEMP });
    await manager.addLayer(field("t"));
    manager.setLayerProperty("t", "paint", "field-opacity", 0.4);
    expect(lastMade("t").paints).toEqual([{ "field-opacity": 0.4 }]);
    manager.setLayerProperty("t", "paint", "field-opacity", undefined);
    expect(lastMade("t").paints.at(-1)).toEqual({});
    expect(map.setPaintProperty).not.toHaveBeenCalled();
    manager.setLayerProperty("t", "zoom", "minzoom", 3);
    expect(map.setLayerZoomRange).toHaveBeenCalledWith("t", 3, null);
    manager.setLayerProperty("t", "visibility", "visibility", "none");
    expect(map.setLayoutProperty).toHaveBeenCalledWith("t", "visibility", "none");
    manager.setVisibility("t", true);
    expect(map.setLayoutProperty).toHaveBeenLastCalledWith("t", "visibility", "visible");
  });

  it("a grid refused by allowedOrigins: the layer is added, draws nothing, nothing throws", async () => {
    const onSourceError = vi.fn();
    const { map, manager } = managed({ capabilities: { trust: "untrusted", allowedOrigins: ["https://elsewhere.test"] } as never }, { onSourceError });
    manager.registerSources({ temp: TEMP });
    await expect(manager.addLayer(field("t"))).resolves.toBeUndefined();
    await expect(manager.addLayer({ id: "i", type: "field", source: { ...TEMP } } as unknown as Layer)).resolves.toBeUndefined();
    expect(onSourceError).toHaveBeenCalledTimes(2);
    expect(lastMade("t").host.getField()).toBeUndefined();
    expect(lastMade("i").host.getField()).toBeUndefined();
    expect(map.order()).toEqual(["land", "roads", "t", "i"]);
  });

  it("a source: naming no grid is refused with the source's name", async () => {
    const { manager } = managed();
    manager.registerSources({ pts: { type: "geojson", data: EMPTY } });
    await expect(manager.addLayer(field("t", { source: "tmep" }))).rejects.toThrow("Source `tmep` doesn't exist. Declare it under `sources:` as a `type: grid` source.");
    await expect(manager.addLayer(field("u", { source: "pts" }))).rejects.toThrow("A field layer draws a grid source; `pts` is `type: geojson`.");
    // A failed add holds no claim on the source.
    expect(manager.sourceRefCount("pts")).toBe(0);
  });

  it("a flow chunk that can't be downloaded rejects the add with its chunk FormatError; the next add draws", async () => {
    const { map, manager } = managed();
    manager.registerSources({ temp: TEMP });
    fx.state.flowFails = true;
    const error = await manager.addLayer(field("t")).catch((e: unknown) => e);
    expect((error as { failure?: { code?: string } }).failure?.code).toBe("chunk");
    expect((error as Error).message).toMatch(/flow and field layers.*chunks\/flow\.js/);
    expect(map.order()).not.toContain("t");
    fx.state.flowFails = false;
    await manager.addLayer(field("t"));
    expect(map.order()).toContain("t");
  });

  it("an inline-source layer whose chunk failed, once removed, leaves no stale id in failedSources()", async () => {
    const { manager } = managed();
    fx.state.flowFails = true;
    await manager.addLayer({ id: "w", type: "flow", source: { ...WIND } } as unknown as Layer).catch(() => undefined);
    expect(manager.failedSources().has("w-source")).toBe(true);
    manager.removeLayer("w");
    expect(manager.failedSources().has("w-source")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// MapRenderer
// ---------------------------------------------------------------------------

const config = { center: [0, 0] as [number, number], zoom: 2, mapStyle: "https://example.com/style.json" };
const doc = (layers: Layer[], sources: Record<string, unknown> = { temp: TEMP, wind: WIND }): AppliedDocument =>
  ({ config, layers, sources, options: {} }) as AppliedDocument;

async function loaded(document: AppliedDocument, options: MapRendererOptions = {}, version?: string) {
  const container = window.document.createElement("div");
  window.document.body.appendChild(container);
  const renderer = new MapRenderer(container, document.config, document.layers, { ...document.options, ...options }, document.sources as never);
  const map = renderer.getMap() as any;
  if (version) map.version = version;
  const ready = new Promise<void>((resolve) => renderer.on("load", resolve));
  map.emit("load");
  await ready;
  return { renderer, map };
}

describe("MapRenderer: flow and field layers", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("starts the flow chunk at source registration, beside the grid chunk", async () => {
    await loaded(doc([field("t")]));
    expect(prefetchDecoder).toHaveBeenCalledWith("flow");
    const names = vi.mocked(getDecoder).mock.calls.map(([name]) => name);
    expect(names.indexOf("flow")).toBeLessThan(names.indexOf("grid"));
  });

  it("does not ask for the flow chunk for a document without a flow or field layer", async () => {
    await loaded(doc([circle("c")]));
    expect(vi.mocked(getDecoder).mock.calls.map(([name]) => name)).not.toContain("flow");
  });

  it("draws the document's flow and field layers in document order, legend-free", async () => {
    const { map } = await loaded(doc([field("t"), circle("c"), flow("w")]));
    expect(map.order()).toEqual(["land", "t", "c", "w"]);
    expect(map.order().filter((id: string) => map.getLayer(id).type === "custom")).toEqual(["t", "w"]);
  });

  it("Covers AE3: below maplibre-gl 5, one warning per layer naming it and the floor; nothing added; the rest draws; load fires", async () => {
    const onError = vi.fn();
    const container = document.createElement("div");
    const renderer = new MapRenderer(container, config, [field("t"), circle("c"), flow("w")], { onError }, { temp: TEMP, wind: WIND } as never);
    const map = renderer.getMap() as any;
    map.version = "4.7.1";
    const ready = new Promise<void>((resolve) => renderer.on("load", resolve));
    map.emit("load");
    await ready;
    expect(map.order()).toEqual(["land", "c"]);
    expect(map.addLayer.mock.calls.filter(([spec]: [any]) => spec.type === "custom")).toEqual([]);
    const lines = warn.mock.calls.map((call) => String(call[0])).filter((line) => line.includes("maplibre-gl 5.0 or later"));
    // The floor as major.minor and the page's own version, said once (ui-review W3, W12).
    expect(lines).toEqual([
      '[maplibre-yaml] Layer "t" isn\'t drawn: field layers need maplibre-gl 5.0 or later (this page runs 4.7.1).',
      '[maplibre-yaml] Layer "w" isn\'t drawn: flow layers need maplibre-gl 5.0 or later (this page runs 4.7.1).',
    ]);
    expect(onError.mock.calls.map(([error]) => error.message)).toEqual([
      "Layer `t` isn't drawn: field layers need maplibre-gl 5.0 or later (this page runs 4.7.1).",
      "Layer `w` isn't drawn: flow layers need maplibre-gl 5.0 or later (this page runs 4.7.1).",
    ]);
    expect(onError.mock.calls.map(([, fatal, context]) => [fatal, context])).toEqual([
      [false, { kind: "layer", layerId: "t" }],
      [false, { kind: "layer", layerId: "w" }],
    ]);
    // The chunk is never asked for below the floor.
    expect(vi.mocked(getDecoder).mock.calls.map(([name]) => name)).not.toContain("flow");
    // An update that re-adds the skipped layers says nothing again.
    await renderer.update(doc([field("t"), circle("c"), flow("w")]), { failedSources: new Set(), urlsRebased: false, reload: true });
    expect(warn.mock.calls.filter((call) => String(call[0]).includes("maplibre-gl 5.0 or later"))).toHaveLength(2);
    expect(map.order()).toEqual(["land", "c"]);
  });

  it("a blocked chunks/flow.js: one notice per layer; reload() with the chunk available draws them", async () => {
    fx.state.flowFails = true;
    const onError = vi.fn();
    const document_ = doc([field("t"), circle("c"), flow("w")]);
    const { renderer, map } = await loaded(document_, { onError });
    expect(map.order()).toEqual(["land", "c"]);
    const notices = onError.mock.calls.filter(([, , context]) => context?.kind === "layer");
    expect(notices.map(([, , context]) => context.layerId)).toEqual(["t", "w"]);
    expect(notices.every(([error]) => error.failure?.code === "chunk")).toBe(true);
    fx.state.flowFails = false;
    const result = await renderer.update(document_, { failedSources: renderer.failedSources(), urlsRebased: false, reload: true });
    expect(result.outcome).toBe("applied");
    expect(map.order()).toEqual(["land", "t", "c", "w"]);
  });

  it("update(): a changed field-opacity is forwarded in place; a changed grid url swaps the field in place; a removed layer goes", async () => {
    const { renderer, map } = await loaded(doc([field("t"), circle("c")]));
    const t = lastMade("t");
    const result = await renderer.update(doc([field("t", { paint: { "field-opacity": 0.3 } }), circle("c")]));
    expect(result.summary?.failures).toEqual([]);
    expect(t.paints).toEqual([{ "field-opacity": 0.3 }]);
    expect(map.removeLayer).not.toHaveBeenCalled();

    await renderer.update(doc([field("t", { paint: { "field-opacity": 0.3 } }), circle("c")], { temp: { ...TEMP, url: "https://data.test/temp-2.png" }, wind: WIND }));
    await flush();
    expect(t.fields).toEqual([{ kind: "scalar", url: "https://data.test/temp-2.png" }]);
    expect(map.removeLayer).not.toHaveBeenCalled();
    expect(madeFor("t")).toHaveLength(1);

    await renderer.update(doc([circle("c")], { temp: { ...TEMP, url: "https://data.test/temp-2.png" } }));
    expect(map.removeLayer).toHaveBeenCalledWith("t");
    expect(map.order()).toEqual(["land", "c"]);
  });

  it("webglcontextrestored (maplibre-gl 6 drops custom layers with the style): re-added in document order, with their visibility", async () => {
    const { renderer, map } = await loaded(doc([field("t"), circle("c"), flow("w", { minzoom: 2 })]));
    renderer.setLayerVisibility("t", false);
    const before = fx.state.made.length;
    map.setLayoutProperty.mockClear();
    map.setLayerZoomRange.mockClear();
    map.loseAndRestoreContext();
    await flush();
    expect(map.order()).toEqual(["land", "t", "c", "w"]);
    // Fresh layer objects: the old ones were told they are gone.
    expect(fx.state.made.length).toBe(before + 2);
    expect(madeFor("t")[0].removed).toBeGreaterThanOrEqual(1);
    expect(map.getLayer("t").custom).toBe(lastMade("t"));
    expect(map.setLayoutProperty).toHaveBeenCalledWith("t", "visibility", "none");
    expect(map.setLayerZoomRange).toHaveBeenCalledWith("w", 2, null);
  });

  it("a context restore that keeps the custom layers (maplibre-gl 4/5) re-adds nothing", async () => {
    const { map } = await loaded(doc([field("t")]));
    const calls = map.addLayer.mock.calls.length;
    map.emit("webglcontextlost");
    map.emit("webglcontextrestored");
    map.emit("style.load");
    await flush();
    expect(map.addLayer.mock.calls.length).toBe(calls);
  });

  it("setFlowLayerPaint (a story's setPaintProperty action) forwards merged paint to a flow or field layer; other layers answer false", async () => {
    const { renderer, map } = await loaded(doc([field("t"), circle("c")]));
    expect(renderer.setFlowLayerPaint("t", "field-opacity", 0.2)).toBe(true);
    expect(lastMade("t").paints.at(-1)).toEqual({ "field-opacity": 0.2 });
    expect(map.setPaintProperty).not.toHaveBeenCalled();
    expect(renderer.setFlowLayerPaint("c", "circle-color", "#0f0")).toBe(false);
    expect(renderer.setFlowLayerPaint("nope", "circle-color", "#0f0")).toBe(false);
  });

  it("the chunk's own absence notice (no WebGL2, …) reaches the console and the map's notice, against the layer", async () => {
    const onError = vi.fn();
    await loaded(doc([field("t")]), { onError });
    lastMade("t").host.warn("Layer `t` isn't drawn: no WebGL2; the rest of the map renders.");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Layer "t" isn\'t drawn'));
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining("no WebGL2") }), false, {
      kind: "layer",
      layerId: "t",
    });
  });
});
