/**
 * @file The Map constructor sees the runtime's shape of each 6.x option (ml-vwz)
 * @module @maplibre-yaml/core/tests/renderer
 *
 * @description
 * What `MapRenderer` hands `new Map(...)` and the live-update setters, by
 * the running maplibre-gl version (`getVersion()`):
 *
 * - `state:` defaults ride in as `globalState` from 6.14 (the first frame
 *   reads them) and are still written with `setGlobalStateProperty` on load
 *   (a `setStyle` resets them, and live updates go through the setter);
 *   below 6.14 only the setter path.
 * - `dragRotate: { around: 'pointer' }` passes through from 6.15; below it
 *   the map gets `true` and one warning.
 * - `maxBounds: [-Infinity, s, Infinity, n]` passes through from 6.16;
 *   below it the longitude closes just inside ±180 (MapLibre before 6.19
 *   collapses an exact 360° span, ml-a91w) and one warning.
 * - a live update of `dragRotate` goes through `map.dragRotate.enable /
 *   disable`, of `maxBounds` through `setMaxBounds`, both with the same
 *   runtime shaping.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const runtime = vi.hoisted(() => ({ version: "6.18.0" }));

vi.mock("maplibre-gl", () => {
  class MockMap {
    private events = new Map<string, Set<Function>>();
    public ctorOptions: any;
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
    public setMaxBounds = vi.fn();
    public setMinZoom = vi.fn();
    public setMaxZoom = vi.fn();
    public dragRotate = { enable: vi.fn(), disable: vi.fn() };
    public setStyle = vi.fn();
    // The field of view's methods are maplibre-gl 5's (ml-7w4k): a 4.x map has neither.
    public fov = 36.86989764584402;
    public getVerticalFieldOfView?: () => number = vi.fn(() => this.fov);
    public setVerticalFieldOfView?: (fov: number) => unknown = vi.fn((fov: number) => {
      this.fov = Math.min(150, Math.max(0.1, fov));
      return this;
    });
    public _locale: Record<string, unknown> = {};
    private layers: any[] = [];
    private sources: Record<string, any> = {};
    constructor(options?: any) {
      this.ctorOptions = options;
      this.container = options.container;
      if (Number(runtime.version.split(".")[0]) < 5) {
        this.getVerticalFieldOfView = undefined;
        this.setVerticalFieldOfView = undefined;
      }
    }
    getContainer = () => this.container;
    getCanvasContainer = () => this.container;
    getCanvas() {
      if (!this.canvas) {
        this.canvas = document.createElement("canvas");
        this.container.appendChild(this.canvas);
      }
      return this.canvas;
    }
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
  const Popup = vi.fn();
  const Marker = vi.fn();
  const getVersion = () => runtime.version;
  return {
    default: { Map: MockMap, AttributionControl, NavigationControl, Popup, Marker, getVersion },
    Map: MockMap,
    AttributionControl,
    NavigationControl,
    Popup,
    Marker,
    getVersion,
  };
});

import { MapRenderer, type MapRendererOptions } from "../../src/renderer/map-renderer";
import type { MapConfig } from "../../src/schemas/map.schema";
import { ALMOST_180 } from "../../src/renderer/map-options";

const BASE: MapConfig = { center: [0, 0], zoom: 2, mapStyle: "https://example.com/style.json" } as MapConfig;
const STATE = { year: { default: 2010 } };

let container: HTMLElement;
let warn: ReturnType<typeof vi.spyOn>;

function render(config: Partial<MapConfig>, options: MapRendererOptions = {}) {
  const renderer = new MapRenderer(container, { ...BASE, ...config } as MapConfig, [], options);
  const map = renderer.getMap() as any;
  return { renderer, map, ctor: map.ctorOptions as Record<string, unknown> };
}

/** The renderer after its map's `load` fired. */
async function loaded(config: Partial<MapConfig>, options: MapRendererOptions = {}) {
  const r = render(config, options);
  const ready = new Promise<void>((resolve) => r.renderer.on("load", resolve));
  r.map.emit("load");
  await ready;
  return r;
}

const warnings = () => warn.mock.calls.map((c) => String(c[0]));

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  runtime.version = "6.18.0";
});
afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("state: defaults at construction (globalState, 6.14)", () => {
  it("on 6.14 the constructor gets the defaults as globalState, and load still writes them", async () => {
    runtime.version = "6.14.0";
    const { ctor, map } = await loaded({}, { state: STATE });
    expect(ctor["globalState"]).toEqual({ year: 2010 });
    expect(map.setGlobalStateProperty.mock.calls).toEqual([["year", 2010]]);
  });

  it("on 5.x the constructor gets no globalState; the setter applies the defaults on load", async () => {
    runtime.version = "5.6.0";
    const { ctor, map } = await loaded({}, { state: STATE });
    expect("globalState" in ctor).toBe(false);
    expect(map.setGlobalStateProperty.mock.calls).toEqual([["year", 2010]]);
  });

  it("a document without state: adds no globalState on any runtime", () => {
    runtime.version = "6.18.0";
    expect("globalState" in render({}).ctor).toBe(false);
  });

  it("a host's config.globalState is replaced by the document's state: defaults (one source of truth)", () => {
    runtime.version = "6.18.0";
    const { ctor } = render({ globalState: { year: 1999, other: 1 } } as never, { state: STATE });
    expect(ctor["globalState"]).toEqual({ year: 2010 });
  });

  it("a host globalState without state: is dropped (the parser's 'is not read' holds), on any runtime", () => {
    for (const version of ["6.18.0", "5.6.0"]) {
      runtime.version = version;
      const { ctor } = render({ globalState: { year: 1999 } } as never);
      expect("globalState" in ctor, version).toBe(false);
      const declared = render({ globalState: { year: 1999 } } as never, { state: { year: {} } });
      expect("globalState" in declared.ctor, `${version}, no default`).toBe(false);
    }
  });
});

describe("function-typed map options (transformStyle, transformRequest, ...)", () => {
  it("a non-function value never reaches the constructor; a function does", () => {
    const fn = () => undefined;
    const { ctor } = render({ transformStyle: "style.json", transformCameraUpdate: 1, transformConstrain: fn } as never);
    expect("transformStyle" in ctor).toBe(false);
    expect("transformCameraUpdate" in ctor).toBe(false);
    expect(ctor["transformConstrain"]).toBe(fn);
  });

  it("a non-function transformRequest is dropped too (the renderer's own wrapper only wraps a function)", () => {
    const { ctor } = render({ transformRequest: { url: "x" }, mapStyle: { version: 8, sources: {}, layers: [] } } as never);
    expect("transformRequest" in ctor).toBe(false);
  });
});

describe("dragRotate (6.15: around pointer / center)", () => {
  it("on 6.15 the options object reaches the constructor as written", () => {
    runtime.version = "6.15.0";
    const value = { around: "pointer" as const };
    expect(render({ dragRotate: value } as never).ctor["dragRotate"]).toEqual(value);
    expect(warnings()).toEqual([]);
  });

  it("on 6.12 the constructor gets true and one warning names the floor", () => {
    runtime.version = "6.12.0";
    const { ctor } = render({ dragRotate: { around: "center", movement: "linear" } } as never);
    expect(ctor["dragRotate"]).toBe(true);
    const notice = warnings().filter((w) => w.includes("dragRotate"));
    expect(notice).toHaveLength(1);
    expect(notice[0]).toContain("6.15.0");
  });

  it("booleans pass through unchanged on any runtime", () => {
    runtime.version = "6.12.0";
    expect(render({ dragRotate: false }).ctor["dragRotate"]).toBe(false);
    expect(warnings()).toEqual([]);
  });
});

describe("maxBounds with an open longitude (6.16)", () => {
  const OPEN = [-Infinity, 40.5, Infinity, 40.9] as unknown as MapConfig["maxBounds"];

  it("on 6.16 the open bounds reach the constructor as written", () => {
    runtime.version = "6.16.0";
    expect(render({ maxBounds: OPEN }).ctor["maxBounds"]).toEqual([-Infinity, 40.5, Infinity, 40.9]);
    expect(warnings()).toEqual([]);
  });

  it("on 6.12 the longitude closes just inside ±180 and one warning names the floor", () => {
    runtime.version = "6.12.0";
    expect(render({ maxBounds: OPEN }).ctor["maxBounds"]).toEqual([-ALMOST_180, 40.5, ALMOST_180, 40.9]);
    const notice = warnings().filter((w) => w.includes("maxBounds"));
    expect(notice).toHaveLength(1);
    expect(notice[0]).toContain("6.16.0");
  });

  it("below 6.19 a whole-world span closes just inside ±180 without a warning (MapLibre #9018)", () => {
    runtime.version = "6.12.0";
    expect(render({ maxBounds: [-180, 40.5, 180, 40.9] }).ctor["maxBounds"]).toEqual([-ALMOST_180, 40.5, ALMOST_180, 40.9]);
    expect(warnings()).toEqual([]);
  });

  it("finite bounds pass through unchanged", () => {
    runtime.version = "6.12.0";
    expect(render({ maxBounds: [-74.3, 40.5, -73.7, 40.9] }).ctor["maxBounds"]).toEqual([-74.3, 40.5, -73.7, 40.9]);
    expect(warnings()).toEqual([]);
  });
});

describe("live updates (the runtime host)", () => {
  it("a changed dragRotate enables or disables the handler with the runtime's shape; no rebuild", async () => {
    runtime.version = "6.18.0";
    const { renderer, map } = await loaded({ dragRotate: true });
    const next = { config: { ...BASE, dragRotate: { around: "pointer" } }, layers: [], sources: {}, options: {} };
    const result = await renderer.update(next as never);
    expect(result.outcome).toBe("applied");
    expect(map.dragRotate.enable).toHaveBeenCalledWith({ around: "pointer" });
    const off = await renderer.update({ ...next, config: { ...BASE, dragRotate: false } } as never);
    expect(off.outcome).toBe("applied");
    expect(map.dragRotate.disable).toHaveBeenCalledTimes(1);
  });

  it("a changed dragRotate object below the floor enables plainly, with the one notice", async () => {
    runtime.version = "6.12.0";
    const { renderer, map } = await loaded({ dragRotate: true });
    await renderer.update({ config: { ...BASE, dragRotate: { around: "pointer" } }, layers: [], sources: {}, options: {} } as never);
    expect(map.dragRotate.enable).toHaveBeenCalledWith(true);
    expect(warnings().filter((w) => w.includes("dragRotate"))).toHaveLength(1);
  });

  it("a removed dragRotate key on an interactive: false map disables, as MapLibre would at construction", async () => {
    runtime.version = "6.18.0";
    const { renderer, map } = await loaded({ interactive: false, dragRotate: true });
    await renderer.update({ config: { ...BASE, interactive: false }, layers: [], sources: {}, options: {} } as never);
    expect(map.dragRotate.disable).toHaveBeenCalledTimes(1);
    expect(map.dragRotate.enable).not.toHaveBeenCalled();
    // On an interactive map the default is enabled.
    const on = await loaded({ dragRotate: false });
    await on.renderer.update({ config: { ...BASE }, layers: [], sources: {}, options: {} } as never);
    expect(on.map.dragRotate.enable).toHaveBeenCalledWith(true);
  });

  it("a changed maxBounds goes through setMaxBounds with the runtime's shape", async () => {
    runtime.version = "6.12.0";
    const { renderer, map } = await loaded({});
    await renderer.update({ config: { ...BASE, maxBounds: [-Infinity, 40.5, Infinity, 40.9] }, layers: [], sources: {}, options: {} } as never);
    expect(map.setMaxBounds).toHaveBeenCalledWith([-ALMOST_180, 40.5, ALMOST_180, 40.9]);
    runtime.version = "6.18.0";
    await renderer.update({ config: { ...BASE, maxBounds: [-Infinity, 40.5, Infinity, 40.9] }, layers: [], sources: {}, options: {} } as never);
    await renderer.update({ config: { ...BASE }, layers: [], sources: {}, options: {} } as never);
    expect(map.setMaxBounds).toHaveBeenLastCalledWith(null);
  });
});

describe("verticalFieldOfView (setVerticalFieldOfView, maplibre-gl 5; ml-7w4k)", () => {
  const DEFAULT_FOV = 36.86989764584402;
  const update = (renderer: MapRenderer, config: Partial<MapConfig>) =>
    renderer.update({ config: { ...BASE, ...config }, layers: [], sources: {}, options: {} } as never);

  it("is set as the map is built (before load), and never reaches the constructor", () => {
    runtime.version = "6.12.0";
    const { ctor, map } = render({ verticalFieldOfView: 10 });
    expect("verticalFieldOfView" in ctor).toBe(false);
    expect(map.setVerticalFieldOfView.mock.calls).toEqual([[10]]);
    expect(map.getVerticalFieldOfView()).toBe(10);
    expect(warnings()).toEqual([]);
  });

  it("unset, the map keeps MapLibre's default and the setter is never called", async () => {
    runtime.version = "6.12.0";
    const { map } = await loaded({});
    expect(map.setVerticalFieldOfView).not.toHaveBeenCalled();
    expect(map.getVerticalFieldOfView()).toBe(DEFAULT_FOV);
  });

  it("a live update sets a changed value in place (no rebuild); a removed key restores the map's default", async () => {
    runtime.version = "6.12.0";
    const { renderer, map } = await loaded({ verticalFieldOfView: 10 });
    const changed = await update(renderer, { verticalFieldOfView: 30 });
    expect(changed.outcome).toBe("applied");
    expect(changed.summary.rebuild).toBe(false);
    expect(map.getVerticalFieldOfView()).toBe(30);
    const removed = await update(renderer, {});
    expect(removed.outcome).toBe("applied");
    expect(map.getVerticalFieldOfView()).toBe(DEFAULT_FOV);
    // ... and one added later, on a map built without it
    const fresh = await loaded({});
    await update(fresh.renderer, { verticalFieldOfView: 20 });
    expect(fresh.map.getVerticalFieldOfView()).toBe(20);
    await update(fresh.renderer, {});
    expect(fresh.map.getVerticalFieldOfView()).toBe(DEFAULT_FOV);
    expect(warnings()).toEqual([]);
  });

  it("an unchanged value sets nothing on an update", async () => {
    runtime.version = "6.12.0";
    const { renderer, map } = await loaded({ verticalFieldOfView: 10 });
    await update(renderer, { verticalFieldOfView: 10, minZoom: 3 });
    expect(map.setVerticalFieldOfView.mock.calls).toEqual([[10]]);
  });

  it("on maplibre-gl 4 (no setter) the map keeps its default: one warning naming the floor, never a throw", async () => {
    runtime.version = "4.7.1";
    const { renderer, map } = await loaded({ verticalFieldOfView: 10 });
    expect(map.setVerticalFieldOfView).toBeUndefined();
    const notice = warnings().filter((w) => w.includes("verticalFieldOfView"));
    expect(notice).toHaveLength(1);
    expect(notice[0]).toContain("`verticalFieldOfView: 10`");
    expect(notice[0]).toContain("maplibre-gl 5.0.0 or later");
    expect(notice[0]).toContain("running 4.7.1");
    expect(notice[0]).toContain("MapLibre's default field of view");
    // a live update neither throws nor warns again; removing the key is silent
    const changed = await update(renderer, { verticalFieldOfView: 30 });
    expect(changed.outcome).toBe("applied");
    expect(changed.summary.failures).toEqual([]);
    await update(renderer, {});
    expect(warnings().filter((w) => w.includes("verticalFieldOfView"))).toHaveLength(1);
  });

  it("on maplibre-gl 4 a document without the key warns nothing", async () => {
    runtime.version = "4.7.1";
    await loaded({});
    expect(warnings().filter((w) => w.includes("verticalFieldOfView"))).toEqual([]);
  });
});
