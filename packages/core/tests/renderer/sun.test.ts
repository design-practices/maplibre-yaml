/**
 * @file The sun follows a time parameter, renderer-side (ml-3mwb U6, R4, KTD5)
 * @module @maplibre-yaml/core/tests/renderer
 *
 * @description
 * `light.sun.date` / `.time` may name a `type: time` parameter's key. A
 * write of that key (setState, playback, a chapter) recomputes the sun and
 * calls `map.setLight` — never a document diff — once per burst, newest
 * value winning, and not at all when the light it resolves to is the one
 * already set. It rides `writeState` beside the source re-target, so it
 * works without MapLibre's global-state setter (below 5.6).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("maplibre-gl", () => {
  type StyleLayer = { id: string; type: string; source?: string; paint: Record<string, unknown>; layout: Record<string, unknown> };
  class MockMap {
    private events = new Map<string, Set<Function>>();
    private layers: StyleLayer[] = [];
    private sources: Record<string, any> = {};
    public container: HTMLElement;
    public canvas: HTMLCanvasElement | null = null;
    public addControl = vi.fn();
    public removeControl = vi.fn();
    public easeTo = vi.fn();
    public fitBounds = vi.fn();
    public setFilter = vi.fn();
    public setLayerZoomRange = vi.fn();
    public setFeatureState = vi.fn();
    public removeFeatureState = vi.fn();
    public setLight = vi.fn();
    public triggerRepaint = vi.fn();
    public hasImage = vi.fn(() => false);
    public addImage = vi.fn();
    public setGlobalStateProperty = vi.fn();
    public setStyle = vi.fn();
    public _locale: Record<string, unknown> = {};
    constructor(options?: any) {
      this.container = options.container;
    }
    private find = (id: string) => this.layers.findIndex((l) => l.id === id);
    getContainer = () => this.container;
    getCanvasContainer = () => this.container;
    getCanvas() {
      if (!this.canvas) {
        this.canvas = document.createElement("canvas");
        this.container.appendChild(this.canvas);
      }
      return this.canvas;
    }
    getStyle = () => ({ layers: this.layers.map((l) => ({ ...l })), sources: { ...this.sources } });
    getLayer = (id: string) => this.layers[this.find(id)];
    addLayer = vi.fn((spec: any) => {
      this.layers.push({ paint: {}, layout: {}, ...spec });
    });
    removeLayer = vi.fn((id: string) => {
      this.layers.splice(this.find(id), 1);
    });
    moveLayer = vi.fn();
    addSource = vi.fn((id: string, spec: any) => {
      this.sources[id] = { ...spec, setData: vi.fn(), setTiles: vi.fn(), setUrl: vi.fn() };
    });
    removeSource = vi.fn((id: string) => {
      delete this.sources[id];
    });
    getSource = (id: string) => this.sources[id];
    setPaintProperty = vi.fn();
    setLayoutProperty = vi.fn();
    getLayoutProperty = () => undefined;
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

import { MapRenderer } from "../../src/renderer/map-renderer";
import { resolveLight } from "../../src/sun/light";
import type { AppliedDocument } from "../../src/renderer/update/types";
import type { Layer } from "../../src/schemas/layer.schema";

const config = { center: [-74.011, 40.7069] as [number, number], zoom: 15, mapStyle: "https://example.com/style.json" };
const HOURS = ["06:00", "12:00", "18:00"];
const SUN = { date: "2026-06-21", time: "{hour}", timezone: "America/New_York" };

const options = (extra: AppliedDocument["options"] = {}): AppliedDocument["options"] => ({
  state: { hour: { default: "06:00" } },
  parameters: { hour: { type: "time", values: HOURS } },
  light: { sun: SUN, intensity: 0.4 } as never,
  ...extra,
});

/** The spec light the sun at `hour` resolves to (the chunk's own code). */
const at = (hour: string, date = SUN.date) => resolveLight({ sun: { ...SUN, date, time: hour }, intensity: 0.4 }, config.center);

const doc = (opts = options(), sources: Record<string, unknown> = {}, layers: Layer[] = []): AppliedDocument => ({
  config,
  layers,
  sources: sources as never,
  options: opts,
});

let container: HTMLElement;

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

async function loaded(document: AppliedDocument, before?: (map: any) => void) {
  const renderer = new MapRenderer(container, document.config, document.layers, document.options, document.sources);
  const map = renderer.getMap() as any;
  before?.(map);
  const state: Array<{ changed: string[] }> = [];
  const updates: unknown[] = [];
  renderer.on("state:change", (e) => state.push(e));
  renderer.on("update:applied", (e) => updates.push(e));
  const ready = new Promise<void>((resolve) => renderer.on("load", resolve));
  map.emit("load");
  await ready;
  await flush();
  state.length = 0;
  return { renderer, map, state, updates };
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
});
afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("light.sun follows a time parameter", () => {
  it("the first frame is lit at the state default", async () => {
    const { map } = await loaded(doc());
    expect(map.setLight).toHaveBeenCalledTimes(1);
    expect(map.setLight).toHaveBeenLastCalledWith(at("06:00"));
  });

  it("a write of the key relights the map once, one state:change, no document update; the document keeps its template", async () => {
    const { renderer, map, state, updates } = await loaded(doc());
    map.setLight.mockClear();
    renderer.setState({ hour: "12:00" });
    await flush();
    expect(at("12:00")).not.toEqual(at("06:00"));
    expect(map.setLight.mock.calls).toEqual([[at("12:00")]]);
    expect(state.map((e) => e.changed)).toEqual([["hour"]]);
    expect(updates).toEqual([]);
    expect((renderer.getDocument().options.light as any).sun.time).toBe("{hour}");
  });

  it("a burst of writes relights once, with the newest value", async () => {
    const { renderer, map } = await loaded(doc());
    map.setLight.mockClear();
    renderer.setState({ hour: "12:00" });
    renderer.setState({ hour: "18:00" });
    await flush();
    expect(map.setLight.mock.calls).toEqual([[at("18:00")]]);
  });

  it("a write of the current value doesn't call setLight", async () => {
    const { renderer, map } = await loaded(doc());
    map.setLight.mockClear();
    renderer.setState({ hour: "06:00" });
    await flush();
    expect(map.setLight).not.toHaveBeenCalled();
  });

  it("below maplibre-gl 5.6 (no setGlobalStateProperty) the sun still steps", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { renderer, map } = await loaded(doc(), (m) => delete m.setGlobalStateProperty);
    expect(map.setLight).toHaveBeenLastCalledWith(at("06:00"));
    renderer.setState({ hour: "18:00" });
    await flush();
    expect(map.setLight).toHaveBeenLastCalledWith(at("18:00"));
  });

  it("one write moves a source URL and the sun that name the same key", async () => {
    const { renderer, map } = await loaded(
      doc(options(), { sat: { type: "raster", tiles: ["https://tiles.test/{hour}/{z}/{x}/{y}.png"] } }, [
        { id: "a", type: "raster", source: "sat" } as Layer,
      ])
    );
    renderer.setState({ hour: "12:00" });
    await flush();
    expect(map.getSource("sat").setTiles).toHaveBeenLastCalledWith(["https://tiles.test/12:00/{z}/{x}/{y}.png"]);
    expect(map.setLight).toHaveBeenLastCalledWith(at("12:00"));
  });

  it("a write of another time key leaves the light alone", async () => {
    const { renderer, map } = await loaded(
      doc(
        options({
          state: { hour: { default: "06:00" }, run: { default: "a" } },
          parameters: { hour: { type: "time", values: HOURS }, run: { type: "time", values: ["a", "b"] } },
        })
      )
    );
    map.setLight.mockClear();
    renderer.setState({ run: "b" });
    await flush();
    expect(map.setLight).not.toHaveBeenCalled();
  });

  it("after an update that changes the sun, the key still moves it", async () => {
    const { renderer, map } = await loaded(doc());
    const next = options({ light: { sun: { ...SUN, date: "2026-12-21" }, intensity: 0.4 } as never });
    const result = await renderer.update(doc(next));
    expect(result.summary?.failures).toEqual([]);
    expect(map.setLight).toHaveBeenLastCalledWith(at("06:00", "2026-12-21"));
    renderer.setState({ hour: "12:00" });
    await flush();
    expect(map.setLight).toHaveBeenLastCalledWith(at("12:00", "2026-12-21"));
  });
});

describe("resolveLight fills date and time from the time keys' values", () => {
  it("fills {key} with the answer", () => {
    const value = (key: string) => (key === "hour" ? "12:00" : undefined);
    expect(resolveLight({ sun: SUN }, config.center, value)).toEqual(resolveLight({ sun: { ...SUN, time: "12:00" } }, config.center));
  });
});
