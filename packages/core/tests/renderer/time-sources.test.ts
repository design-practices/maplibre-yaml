/**
 * @file A time parameter fills `{key}` in source URLs, renderer-side (ml-nb1.4, U6, KTD9)
 * @module @maplibre-yaml/core/tests/renderer
 *
 * @description
 * A `type: time` parameter's key is a `state:` key whose value fills
 * `{key}` in a source's `url` or `tiles`. The fill happens wherever a source
 * spec enters the layer manager (first add, an update's source ops), so the
 * first render fetches the filled URL and an update that changes only a
 * grid's `range:` keeps it; a key change re-targets every source using it
 * through the existing setters, once per burst (last write wins), with one
 * `state:change` per write; MapLibre's own tile tokens pass through; a
 * filled URL `allowedOrigins` refuses is reported and the old data stays;
 * and all of it works without MapLibre's global-state setter (below 5.6).
 * `getDocument()` keeps the template.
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
      // As MapLibre: an image source has updateImage and no setUrl.
      const setters = spec.type === "image" ? { updateImage: vi.fn() } : { setTiles: vi.fn(), setUrl: vi.fn() };
      this.sources[id] = { ...spec, setData: vi.fn(), ...setters };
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

/**
 * The update engine, real unless a test makes it answer with a rebuild
 * (ml-91wu), or run for real and then answer with a rebuild or throw
 * (`afterReal`: it has touched the sources by then).
 */
const engine = vi.hoisted(() => ({ forceRebuild: false, afterReal: undefined as undefined | "rebuild" | "throw" }));
vi.mock("../../src/renderer/update/index", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/renderer/update/index")>();
  const { emptySummary } = await import("../../src/renderer/update/rebuild");
  return {
    ...real,
    // Read by the chunk loader; the real module has none.
    describeFailure: undefined,
    runUpdate: async (host: Parameters<typeof real.runUpdate>[0], request: Parameters<typeof real.runUpdate>[1]) => {
      if (engine.forceRebuild) return { changed: true, summary: emptySummary(true) };
      const result = await real.runUpdate(host, request);
      if (engine.afterReal === "throw") throw new Error("the engine failed partway");
      return engine.afterReal === "rebuild" ? { changed: true, summary: emptySummary(true) } : result;
    },
  };
});

import { MapRenderer, type MapRendererOptions } from "../../src/renderer/map-renderer";
import { GridSourceManager } from "../../src/renderer/grid-sources";
import { fillTemplates, templateKeys } from "../../src/renderer/time-sources";
import type { AppliedDocument } from "../../src/renderer/update/types";
import type { Layer } from "../../src/schemas/layer.schema";

const config = { center: [0, 0] as [number, number], zoom: 2, mapStyle: "https://example.com/style.json" };

const TIME = {
  state: { time: { default: "t0" } },
  parameters: { time: { type: "time", values: ["t0", "t1", "t2", "t3"], labels: ["Zero", "One", "Two", "Three"] } },
};

const grid = (url: string, extra: Record<string, unknown> = {}) => ({
  type: "grid",
  url,
  encoding: "rg-uv",
  bounds: [-180, -90, 180, 90],
  range: [-30, 30],
  ...extra,
});

const raster = (id: string, source: string): Layer => ({ id, type: "raster", source } as Layer);

function doc(sources: Record<string, unknown>, layers: Layer[] = [], options: AppliedDocument["options"] = TIME): AppliedDocument {
  return { config, layers, sources, options };
}

let container: HTMLElement;
let gridUpdates: ReturnType<typeof vi.spyOn>;

/** The URLs the grid manager was handed, per source, in order. */
const gridUrls = (id: string) =>
  gridUpdates.mock.calls.filter(([sourceId]) => sourceId === id).map(([, spec]) => (spec as { url: string }).url);

async function loaded(document: AppliedDocument, hostOptions: MapRendererOptions = {}, before?: (map: any) => void) {
  const renderer = new MapRenderer(container, document.config, document.layers, { ...document.options, ...hostOptions }, document.sources);
  const map = renderer.getMap() as any;
  before?.(map);
  const state: Array<{ values: Record<string, unknown>; changed: string[] }> = [];
  renderer.on("state:change", (e) => state.push(e));
  const ready = new Promise<void>((resolve) => renderer.on("load", resolve));
  map.emit("load");
  await ready;
  await flush();
  state.length = 0;
  return { renderer, map, state };
}

/** Let the coalesced re-target (a microtask) and any awaited setter run. */
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  // The grid manager is the grid's setter: record what it is handed, fetch nothing.
  gridUpdates = vi.spyOn(GridSourceManager.prototype, "update").mockImplementation(() => undefined);
  // And its next-frame warm-up too: a real prefetch awaits the grid chunk's
  // import, then calls fetch(). On a loaded runner (CI) that import lands
  // tests later, so one test's prefetches reached a later test's fetch stub
  // (the GeoJSON gatedFetch saw wind-t1.png, ok.test/w.png, ...).
  vi.spyOn(GridSourceManager.prototype, "prefetch").mockImplementation(() => undefined);
});
afterEach(() => {
  engine.forceRebuild = false;
  engine.afterReal = undefined;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the template engine", () => {
  it("fills only the keys it is given and leaves MapLibre's tokens alone", () => {
    const value = (key: string) => (key === "time" ? "2024" : undefined);
    expect(fillTemplates({ type: "raster", tiles: ["https://t/{time}/{z}/{x}/{y}{ratio}.png"] }, value)).toEqual({
      type: "raster",
      tiles: ["https://t/2024/{z}/{x}/{y}{ratio}.png"],
    });
    expect(fillTemplates({ type: "image", url: "a/{time}/{foo}.png" }, value)).toEqual({ type: "image", url: "a/2024/{foo}.png" });
  });

  it("returns the very spec when nothing fills, and never adds a key the spec lacks", () => {
    const spec = { type: "raster", tiles: ["https://t/{z}/{x}/{y}.png"] };
    expect(fillTemplates(spec, () => "x")).not.toBe(spec); // {z} is a key too, to the engine: the caller decides which fill
    const plain = { type: "geojson", data: {} };
    expect(fillTemplates(plain, () => "x")).toBe(plain);
    expect("url" in fillTemplates({ type: "raster", tiles: ["{a}"] }, () => "x")).toBe(false);
  });

  it("templateKeys lists the {word}s of a url and its tiles", () => {
    expect([...templateKeys({ url: "a/{time}/{z}", tiles: ["{run}/{time}"] })].sort()).toEqual(["run", "time", "z"]);
  });
});

describe("first render", () => {
  it("fetches the filled URL: a grid gets its default frame, a tile source its filled tiles with {z}/{x}/{y} kept", async () => {
    const { map } = await loaded(
      doc({ wind: grid("data/wind-{time}.png"), sat: { type: "raster", tiles: ["https://tiles.test/{time}/{z}/{x}/{y}.png"] } }, [raster("sat-layer", "sat")])
    );
    expect(gridUrls("wind")).toEqual(["data/wind-t0.png"]);
    const added = map.addSource.mock.calls.find(([id]: [string]) => id === "sat")![1];
    expect(added.tiles).toEqual(["https://tiles.test/t0/{z}/{x}/{y}.png"]);
  });

  it("a key without a state default starts at the first value", async () => {
    await loaded(doc({ wind: grid("data/wind-{time}.png") }, [], { ...TIME, state: { time: {} } }));
    expect(gridUrls("wind")).toEqual(["data/wind-t0.png"]);
  });

  it("an initialState value (a rebuild's carried write) is the first frame fetched", async () => {
    await loaded(doc({ wind: grid("data/wind-{time}.png") }), { initialState: { time: "t2" } });
    expect(gridUrls("wind")).toEqual(["data/wind-t2.png"]);
  });
});

describe("a key change", () => {
  it("AE4: two grid sources using {time} both re-target on one write, and one state:change fires", async () => {
    const { renderer, state } = await loaded(doc({ wind: grid("data/wind-{time}.png"), temp: grid("data/temp-{time}.png", { encoding: "scalar-r" }) }));
    renderer.setState({ time: "t1" });
    await flush();
    expect(gridUrls("wind")).toEqual(["data/wind-t0.png", "data/wind-t1.png"]);
    expect(gridUrls("temp")).toEqual(["data/temp-t0.png", "data/temp-t1.png"]);
    expect(state).toEqual([{ values: { time: "t1" }, changed: ["time"] }]);
  });

  it("a tile source gets setTiles with {time} filled and {z}/{x}/{y} kept; a TileJSON url gets setUrl; an image updateImage", async () => {
    // The image is preloaded through a detached Image before updateImage (U7): this one loads at once.
    vi.stubGlobal(
      "Image",
      class {
        onload: (() => void) | null = null;
        set src(_url: string) {
          queueMicrotask(() => this.onload?.());
        }
      }
    );
    const { renderer, map } = await loaded(
      doc(
        {
          sat: { type: "raster", tiles: ["https://tiles.test/{time}/{z}/{x}/{y}.png"] },
          tj: { type: "raster", url: "https://tiles.test/{time}.json" },
          img: { type: "image", url: "https://img.test/{time}.png", coordinates: [[0, 1], [1, 1], [1, 0], [0, 0]] },
        },
        [raster("a", "sat"), raster("b", "tj"), raster("c", "img")]
      )
    );
    renderer.setState({ time: "t3" });
    await flush();
    expect(map.getSource("sat").setTiles).toHaveBeenCalledWith(["https://tiles.test/t3/{z}/{x}/{y}.png"]);
    expect(map.getSource("tj").setUrl).toHaveBeenCalledWith("https://tiles.test/t3.json");
    expect(map.getSource("img").updateImage).toHaveBeenCalledWith({ url: "https://img.test/t3.png" });
  });

  it("a source without the key is left alone, and a write of the current value re-targets nothing", async () => {
    const { renderer, map } = await loaded(
      doc({ wind: grid("data/wind-{time}.png"), plain: { type: "raster", tiles: ["https://tiles.test/{z}/{x}/{y}.png"] } }, [raster("a", "plain")])
    );
    renderer.setState({ time: "t0" });
    await flush();
    expect(gridUrls("wind")).toEqual(["data/wind-t0.png"]);
    expect(map.getSource("plain").setTiles).not.toHaveBeenCalled();
  });

  it("three rapid writes coalesce: only the last frame is applied", async () => {
    const { renderer, state } = await loaded(doc({ wind: grid("data/wind-{time}.png") }));
    renderer.setState({ time: "t1" });
    renderer.setState({ time: "t2" });
    renderer.setState({ time: "t3" });
    await flush();
    expect(gridUrls("wind")).toEqual(["data/wind-t0.png", "data/wind-t3.png"]);
    expect(state.map((e) => e.values["time"])).toEqual(["t1", "t2", "t3"]);
  });

  it("a filled URL allowedOrigins refuses is reported, per frame, and the old data stays", async () => {
    const onError = vi.fn();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { renderer, map } = await loaded(
      doc({ sat: { type: "raster", tiles: ["https://{time}.test/{z}/{x}/{y}.png"] } }, [raster("a", "sat")], {
        ...TIME,
        parameters: { time: { type: "time", values: ["ok", "evil", "bad"] } },
        state: { time: { default: "ok" } },
      }),
      { onError, capabilities: { trust: "untrusted", allowedOrigins: ["https://ok.test"] } }
    );
    expect(map.addSource.mock.calls.find(([id]: [string]) => id === "sat")![1].tiles).toEqual(["https://ok.test/{z}/{x}/{y}.png"]);
    renderer.setState({ time: "evil" });
    await flush();
    renderer.setState({ time: "bad" });
    await flush();
    expect(map.getSource("sat").setTiles).not.toHaveBeenCalled();
    const refusals = onError.mock.calls.filter(([, , context]) => context?.sourceId === "sat").map(([error]) => (error as { url?: string }).url);
    expect(refusals).toEqual(["https://evil.test/{z}/{x}/{y}.png", "https://bad.test/{z}/{x}/{y}.png"]);
    // Back to an allowed frame: the source was never moved off it, so nothing to set.
    renderer.setState({ time: "ok" });
    await flush();
    expect(map.getSource("sat").setTiles).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("a refused first frame is reported and never fetched", async () => {
    const onError = vi.fn();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await loaded(doc({ wind: grid("https://{time}.test/w.png") }, [], {
      ...TIME,
      parameters: { time: { type: "time", values: ["evil", "ok"] } },
      state: { time: { default: "evil" } },
    }), { onError, capabilities: { trust: "untrusted", allowedOrigins: ["https://ok.test"] } });
    expect(gridUrls("wind")).toEqual([]);
    const refusals = onError.mock.calls.filter(([, , context]) => context?.sourceId === "wind").map(([error]) => (error as { url?: string }).url);
    expect(refusals).toEqual(["https://evil.test/w.png"]);
  });
});

describe("below maplibre-gl 5.6 (no setGlobalStateProperty)", () => {
  it("a time write records the value, fires state:change and re-targets; a non-time key still throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { renderer, state } = await loaded(
      doc({ wind: grid("data/wind-{time}.png") }, [], { ...TIME, state: { ...TIME.state, year: { default: 2010 } } }),
      {},
      (map) => delete map.setGlobalStateProperty
    );
    expect(renderer.getState()).toEqual({ time: "t0" });
    renderer.setState({ time: "t2" });
    await flush();
    expect(renderer.getState()).toEqual({ time: "t2" });
    expect(state).toEqual([{ values: { time: "t2" }, changed: ["time"] }]);
    expect(gridUrls("wind")).toEqual(["data/wind-t0.png", "data/wind-t2.png"]);
    expect(() => renderer.setState({ year: 2020 })).toThrow(/`global-state` needs maplibre-gl 5\.6 or later/);
    expect(() => renderer.setState({ time: "t1", year: 2020 })).toThrow(/`global-state` needs maplibre-gl 5\.6 or later/);
    expect(renderer.getState()).toEqual({ time: "t2" });
    warn.mockRestore();
  });

  it("the panel shows the time dropdown (not the notice) and seeds without a setter", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { renderer } = await loaded(
      doc({ wind: grid("data/wind-{time}.png") }, [], { ...TIME, state: { time: {} } }),
      {},
      (map) => delete map.setGlobalStateProperty
    );
    expect(renderer.getState()).toEqual({ time: "t0" });
    expect(container.querySelector(".ml-map-params select")).not.toBeNull();
    expect(container.querySelector(".ml-map-params-notice")).toBeNull();
  });
});

describe("the params panel", () => {
  it("renders a time parameter as a dropdown over its values, showing labels", async () => {
    await loaded(doc({ wind: grid("data/wind-{time}.png") }));
    const select = container.querySelector(".ml-map-params select") as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual(["Zero", "One", "Two", "Three"]);
    expect(select.options[select.selectedIndex]!.textContent).toBe("Zero");
  });

  it("a panel change re-targets the templated sources and fires one state:change", async () => {
    const { state } = await loaded(doc({ wind: grid("data/wind-{time}.png") }));
    const select = container.querySelector(".ml-map-params select") as HTMLSelectElement;
    select.value = "2";
    select.dispatchEvent(new Event("change"));
    await flush();
    expect(gridUrls("wind")).toEqual(["data/wind-t0.png", "data/wind-t2.png"]);
    expect(state).toEqual([{ values: { time: "t2" }, changed: ["time"] }]);
  });
});

describe("updates and the document", () => {
  it("an update changing only a templated grid's range: keeps the filled URL", async () => {
    const first = doc({ wind: grid("data/wind-{time}.png") });
    const { renderer } = await loaded(first);
    renderer.setState({ time: "t1" });
    await flush();
    const result = await renderer.update(doc({ wind: grid("data/wind-{time}.png", { range: [-40, 40] }) }));
    expect(result.outcome).toBe("applied");
    const last = gridUpdates.mock.calls.filter(([id]) => id === "wind").at(-1)![1] as { url: string; range: number[] };
    expect(last.url).toBe("data/wind-t1.png");
    expect(last.range).toEqual([-40, 40]);
  });

  it("an update that drops the template stops the source following the key", async () => {
    const { renderer } = await loaded(doc({ wind: grid("data/wind-{time}.png") }));
    await renderer.update(doc({ wind: grid("data/wind-fixed.png") }));
    renderer.setState({ time: "t2" });
    await flush();
    expect(gridUrls("wind")).toEqual(["data/wind-t0.png", "data/wind-fixed.png"]);
  });

  it("getDocument() returns the template, never the filled URL", async () => {
    const { renderer } = await loaded(doc({ wind: grid("data/wind-{time}.png") }));
    renderer.setState({ time: "t2" });
    await flush();
    expect((renderer.getDocument().sources["wind"] as { url: string }).url).toBe("data/wind-{time}.png");
  });
});

describe("review fixes (ml-nb1.4)", () => {
  const PLAYBACK = { ...TIME, controls: { playback: { parameter: "time" } } } as AppliedDocument["options"];
  /** The params panel's time dropdown (the playback control is an `.ml-map-params` too). */
  const panelSelect = () => container.querySelector(".ml-map-params:not(.ml-map-playback) select") as HTMLSelectElement;

  it("an update adding a time parameter and controls.playback together shows the control", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { renderer } = await loaded(doc({ wind: grid("data/wind.png") }, [], {}));
    const result = await renderer.update(doc({ wind: grid("data/wind-{time}.png") }, [], PLAYBACK));
    expect(result.outcome).toBe("applied");
    expect(warn).not.toHaveBeenCalledWith(expect.stringMatching(/not a type: time/));
    const control = container.querySelector(".ml-map-playback");
    expect(control).not.toBeNull();
    expect(control!.querySelector("[data-playback=value]")!.textContent).toBe("Zero");
  });

  it("playback owns its time parameter: the panel omits it, and a step keeps focus on playback's jump menu, which shows the new value", async () => {
    await loaded(doc({ wind: grid("data/wind-{time}.png") }, [], PLAYBACK));
    // One control for the key on the page: playback's, not a second dropdown in the panel.
    expect(panelSelect()).toBeNull();
    expect(container.querySelectorAll(".ml-map-params:not(.ml-map-playback)")).toHaveLength(0);
    const jump = container.querySelector('[data-playback="jump"]') as HTMLSelectElement;
    jump.focus();
    const forward = container.querySelector('[data-playback="forward"]') as HTMLButtonElement;
    expect(forward.disabled).toBe(false);
    forward.click();
    await flush();
    expect(gridUrls("wind")).toEqual(["data/wind-t0.png", "data/wind-t1.png"]);
    expect(document.activeElement).toBe(jump);
    expect(jump.options[jump.selectedIndex]!.textContent).toBe("One");
  });

  it("with playback owning the time key the panel keeps the document's other parameters, and stays in step when either writes", async () => {
    const options = {
      ...PLAYBACK,
      state: { ...TIME.state, mode: { default: "a" } },
      parameters: { ...TIME.parameters, mode: { type: "select", values: ["a", "b"] } },
    } as AppliedDocument["options"];
    const { renderer } = await loaded(doc({ wind: grid("data/wind-{time}.png") }, [], options));
    const panel = container.querySelector(".ml-map-params:not(.ml-map-playback)")!;
    expect(panel.querySelectorAll("select")).toHaveLength(1);
    const mode = panel.querySelector("select") as HTMLSelectElement;
    mode.focus();
    // The jump menu writes the time key: the panel is not rebuilt (focus stays), playback follows.
    const jump = container.querySelector('[data-playback="jump"]') as HTMLSelectElement;
    jump.value = "3";
    jump.dispatchEvent(new Event("change"));
    await flush();
    expect(renderer.getState()["time"]).toBe("t3");
    expect(mode.isConnected).toBe(true);
    expect(document.activeElement).toBe(mode);
    // A panel write leaves playback where it is.
    mode.value = "1";
    mode.dispatchEvent(new Event("change"));
    expect(renderer.getState()).toEqual({ time: "t3", mode: "b" });
    expect(jump.options[jump.selectedIndex]!.textContent).toBe("Three");
  });

  it("an update removing controls.playback gives the time parameter its panel dropdown back", async () => {
    const { renderer } = await loaded(doc({ wind: grid("data/wind-{time}.png") }, [], PLAYBACK));
    expect(panelSelect()).toBeNull();
    await renderer.update(doc({ wind: grid("data/wind-{time}.png") }));
    expect(container.querySelector(".ml-map-playback")).toBeNull();
    expect(panelSelect()).not.toBeNull();
    expect(panelSelect().options[panelSelect().selectedIndex]!.textContent).toBe("Zero");
  });

  it("a source without the setter it needs is reported once, and its write settles naming it", async () => {
    const onError = vi.fn();
    const { renderer, map } = await loaded(
      doc(
        {
          sat: { type: "raster", tiles: ["https://tiles.test/{time}/{z}/{x}/{y}.png"] },
          tj: { type: "raster", url: "https://tiles.test/{time}.json" },
        },
        [raster("a", "sat"), raster("b", "tj")]
      ),
      { onError }
    );
    // As maplibre-gl 3.x: a raster source without setUrl / setTiles.
    delete map.getSource("sat").setTiles;
    delete map.getSource("tj").setUrl;
    renderer.setState({ time: "t1" });
    expect((await renderer.timeSettled()).sort()).toEqual(["sat", "tj"]);
    renderer.setState({ time: "t2" });
    expect((await renderer.timeSettled()).sort()).toEqual(["sat", "tj"]);
    const reported = onError.mock.calls.map(([, , context]) => context?.sourceId).filter(Boolean).sort();
    expect(reported).toEqual(["sat", "tj"]);
  });

  it("below 5.6, a write queued before load names only the keys it recorded in state:change", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const d = doc({ wind: grid("data/wind-{time}.png") }, [], { ...TIME, state: { ...TIME.state, mode: { default: "x" } } });
    const renderer = new MapRenderer(container, d.config, d.layers, d.options, d.sources);
    const map = renderer.getMap() as any;
    delete map.setGlobalStateProperty;
    const state: Array<{ values: Record<string, unknown>; changed: string[] }> = [];
    renderer.on("state:change", (e) => state.push(e));
    renderer.setState({ time: "t2", mode: "y" });
    const ready = new Promise<void>((resolve) => renderer.on("load", resolve));
    map.emit("load");
    await ready;
    await flush();
    expect(state.map((e) => e.changed)).toEqual([["time"]]);
    expect(renderer.getState()).toEqual({ time: "t2" });
  });

  it("an update the engine answers with a rebuild leaves the applied document's time parameters in force (ml-91wu)", async () => {
    const { renderer } = await loaded(doc({ wind: grid("data/wind-{time}.png") }));
    engine.forceRebuild = true;
    const next = {
      state: { time: { default: "u0" } },
      parameters: { time: { type: "time", values: ["u0", "u1"] } },
    } as AppliedDocument["options"];
    const result = await renderer.update(doc({ wind: grid("data/wind-{time}.png") }, [], next));
    expect(result.outcome).toBe("fallback");
    // The map still shows the applied document: its values, not the next's.
    expect(() => renderer.setState({ time: "t2" })).not.toThrow();
    await flush();
    expect(gridUrls("wind").at(-1)).toBe("data/wind-t2.png");
    expect(() => renderer.setState({ time: "u1" })).toThrow(/"time" is not one of its values/);
  });

  for (const answer of ["rebuild", "throw"] as const) {
    it(`an update whose engine touched a source and then ${answer === "rebuild" ? "answered with a rebuild" : "threw"} leaves the applied document's template to fill a later step (ml-91wu)`, async () => {
      const { renderer } = await loaded(doc({ wind: grid("data/wind-{time}.png") }));
      engine.afterReal = answer;
      const update = renderer.update(doc({ wind: grid("data/gust-{time}.png") }));
      if (answer === "throw") await expect(update).rejects.toThrow("the engine failed partway");
      else expect((await update).outcome).toBe("fallback");
      // The engine re-targeted the source to the next document's template before it gave up.
      expect(gridUrls("wind")).toContain("data/gust-t0.png");
      renderer.setState({ time: "t2" });
      await flush();
      expect(gridUrls("wind").at(-1)).toBe("data/wind-t2.png");
    });
  }

  it("an image preload still in flight when an update fixes the url never applies its old frame (ml-ic6y)", async () => {
    const pending: Array<() => void> = [];
    vi.stubGlobal(
      "Image",
      class {
        onload: (() => void) | null = null;
        set src(_url: string) {
          pending.push(() => this.onload?.());
        }
      }
    );
    const coordinates = [[0, 1], [1, 1], [1, 0], [0, 0]];
    const { renderer, map } = await loaded(
      doc({ img: { type: "image", url: "https://img.test/{time}.png", coordinates } }, [raster("c", "img")])
    );
    renderer.setState({ time: "t2" });
    await flush();
    // The t2 frame's preload (and the next frame's warm-up) are still out.
    expect(pending.length).toBeGreaterThan(0);
    const result = await renderer.update(doc({ img: { type: "image", url: "https://img.test/fixed.png", coordinates } }, [raster("c", "img")]));
    expect(result.outcome).toBe("applied");
    const updateImage = map.getSource("img").updateImage;
    expect(updateImage).toHaveBeenLastCalledWith({ url: "https://img.test/fixed.png" });
    for (const land of pending.splice(0)) land();
    await flush();
    expect(updateImage).toHaveBeenLastCalledWith({ url: "https://img.test/fixed.png" });
    expect(updateImage).not.toHaveBeenCalledWith({ url: "https://img.test/t2.png" });
  });

  for (const setter of ["setSourceTiles", "retargetPipeline"] as const) {
    it(`a re-target through ${setter} owns the source: an image preload still in flight never applies its old frame (ml-ic6y)`, async () => {
      const pending: Array<() => void> = [];
      vi.stubGlobal(
        "Image",
        class {
          onload: (() => void) | null = null;
          set src(_url: string) {
            pending.push(() => this.onload?.());
          }
        }
      );
      const coordinates = [[0, 1], [1, 1], [1, 0], [0, 0]];
      const { renderer, map } = await loaded(
        doc({ img: { type: "image", url: "https://img.test/{time}.png", coordinates } }, [raster("c", "img")])
      );
      renderer.setState({ time: "t2" });
      await flush();
      expect(pending.length).toBeGreaterThan(0);
      const layers = (renderer as any).layerManager;
      // The update's own re-target of the source, through this setter, before the preload lands.
      if (setter === "setSourceTiles") layers.setSourceTiles("img", { type: "raster", tiles: ["https://img.test/{z}/{x}/{y}.png"] });
      else await layers.retargetPipeline("img", { type: "image", url: "https://img.test/fixed.png", coordinates });
      for (const land of pending.splice(0)) land();
      await flush();
      expect(map.getSource("img").updateImage).not.toHaveBeenCalledWith({ url: "https://img.test/t2.png" });
    });
  }

  it("setState refuses a time value its parameter does not declare, writing nothing", async () => {
    const d = doc({ wind: grid("data/wind-{time}.png") }, [], { ...TIME, state: { ...TIME.state, year: { default: 2010 } } });
    const { renderer, map, state } = await loaded(d);
    map.setGlobalStateProperty.mockClear();
    expect(() => renderer.setState({ year: 2020, time: "t9" })).toThrow(/"time" is not one of its values/);
    expect(() => renderer.setState({ time: 1 })).toThrow(/"time"/);
    expect(() => renderer.setState({ time: "../../etc" })).toThrow(/"time"/);
    await flush();
    expect(renderer.getState()).toEqual({ time: "t0", year: 2010 });
    expect(state).toEqual([]);
    expect(map.setGlobalStateProperty).not.toHaveBeenCalled();
    expect(gridUrls("wind")).toEqual(["data/wind-t0.png"]);
    // Before load too: nothing is queued.
    const early = new MapRenderer(container, d.config, d.layers, d.options, d.sources);
    expect(() => early.setState({ time: "t9" })).toThrow(/"time"/);
    early.destroy();
  });
});

describe("a GeoJSON url: with a time key (ml-tfyn)", () => {
  const fc = (name: string) => ({ type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Point", coordinates: [0, 0] }, properties: { name } }] });
  /** fetch, each response released by hand: the URLs asked for, in order. */
  function gatedFetch() {
    const asked: string[] = [];
    const gates = new Map<string, (ok: boolean) => void>();
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        asked.push(url);
        return new Promise((resolve) => {
          gates.set(url, (ok) =>
            resolve({
              ok,
              status: ok ? 200 : 404,
              statusText: ok ? "OK" : "Not Found",
              headers: { get: () => null },
              json: async () => fc(url),
            })
          );
        });
      })
    );
    const release = (url: string, ok = true) => {
      const gate = gates.get(url);
      if (!gate) throw new Error(`not asked for: ${url}`);
      gates.delete(url);
      gate(ok);
    };
    return { asked, release };
  }
  const NAMED = (url = "https://data.test/quakes-{time}.geojson") => ({ quakes: { type: "geojson", url } });
  const CIRCLE = [{ id: "q", type: "circle", source: "quakes" } as Layer];
  /** The first render, its first frame released once asked for. */
  async function started(net: ReturnType<typeof gatedFetch>, hostOptions: MapRendererOptions = {}, sources: Record<string, unknown> = NAMED()) {
    const out = loaded(doc(sources, CIRCLE), hostOptions);
    for (let i = 0; i < 20 && net.asked.length === 0; i++) await new Promise((r) => setTimeout(r, 0));
    for (const url of [...net.asked]) net.release(url);
    const ready = await out;
    for (let i = 0; i < 5; i++) await flush();
    return ready;
  }
  const lastData = (map: any) => map.getSource("quakes").setData.mock.calls.at(-1)?.[0]?.features?.[0]?.properties?.name;
  /** Let the fetcher's promise chain run. */
  const drain = async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  };

  it("the first render fetches the filled URL; a key change fetches the next frame and sets its data", async () => {
    const net = gatedFetch();
    const { renderer, map } = await started(net);
    expect(net.asked).toEqual(["https://data.test/quakes-t0.geojson"]);
    expect(lastData(map)).toBe("https://data.test/quakes-t0.geojson");
    renderer.setState({ time: "t1" });
    await drain();
    expect(net.asked).toEqual(["https://data.test/quakes-t0.geojson", "https://data.test/quakes-t1.geojson"]);
    net.release("https://data.test/quakes-t1.geojson");
    await drain();
    expect(lastData(map)).toBe("https://data.test/quakes-t1.geojson");
    // getDocument() keeps the template.
    expect((renderer.getDocument().sources["quakes"] as { url: string }).url).toBe("https://data.test/quakes-{time}.geojson");
  });

  it("timeSettled waits for the frame's data, so playback steps once it is drawn", async () => {
    const net = gatedFetch();
    const { renderer, map } = await started(net);
    renderer.setState({ time: "t1" });
    let settled = false;
    void renderer.timeSettled().then(() => (settled = true));
    await drain();
    expect(settled).toBe(false);
    net.release("https://data.test/quakes-t1.geojson");
    expect(await renderer.timeSettled()).toEqual([]);
    expect(lastData(map)).toBe("https://data.test/quakes-t1.geojson");
  });

  it("a frame that fails to load is named by timeSettled, reported as a data error, and the shown data stays", async () => {
    const onError = vi.fn();
    const net = gatedFetch();
    const { renderer, map } = await started(net);
    renderer.on("layer:data-error", onError);
    renderer.setState({ time: "t1" });
    await drain();
    net.release("https://data.test/quakes-t1.geojson", false);
    expect(await renderer.timeSettled()).toEqual(["quakes"]);
    expect(lastData(map)).toBe("https://data.test/quakes-t0.geojson");
    expect(onError.mock.calls[0]![0].error.message).toContain("quakes-t1.geojson");
  });

  it("an older frame landing after a newer one is not applied", async () => {
    const net = gatedFetch();
    const { renderer, map } = await started(net);
    renderer.setState({ time: "t1" });
    await drain();
    renderer.setState({ time: "t2" });
    await drain();
    net.release("https://data.test/quakes-t2.geojson");
    await drain();
    net.release("https://data.test/quakes-t1.geojson");
    await renderer.timeSettled();
    await drain();
    expect(lastData(map)).toBe("https://data.test/quakes-t2.geojson");
  });

  it("a newer frame aborts the older frame's download, which reports no error (review ml-tfyn)", async () => {
    const net = gatedFetch();
    const { renderer, map } = await started(net);
    // From here, each request's signal, and a download that rejects when it is aborted, as fetch does.
    const signals = new Map<string, AbortSignal>();
    const answers = new Map<string, () => void>();
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: { signal?: AbortSignal }) => {
        signals.set(url, init!.signal!);
        return new Promise((resolve, reject) => {
          init!.signal!.addEventListener("abort", () => reject(new DOMException("The operation was aborted.", "AbortError")));
          answers.set(url, () =>
            resolve({ ok: true, status: 200, statusText: "OK", headers: { get: () => null }, json: async () => fc(url) })
          );
        });
      })
    );
    const onError = vi.fn();
    renderer.on("layer:data-error", onError);
    renderer.setState({ time: "t1" });
    await drain();
    renderer.setState({ time: "t2" });
    await drain();
    const t1 = "https://data.test/quakes-t1.geojson";
    const t2 = "https://data.test/quakes-t2.geojson";
    expect([...signals.keys()]).toEqual([t1, t2]);
    expect(signals.get(t1)!.aborted).toBe(true);
    expect(signals.get(t2)!.aborted).toBe(false);
    answers.get(t2)!();
    expect(await renderer.timeSettled()).toEqual([]);
    await drain();
    expect(onError).not.toHaveBeenCalled();
    expect(lastData(map)).toBe(t2);
  });

  it("allowedOrigins is checked per frame: a refused frame is reported, never fetched, and the data stays", async () => {
    const onError = vi.fn();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const net = gatedFetch();
    const { renderer, map } = await started(
      net,
      { onError, capabilities: { trust: "untrusted", allowedOrigins: ["https://t0.test", "https://t2.test"] } },
      NAMED("https://{time}.test/quakes.geojson")
    );
    expect(lastData(map)).toBe("https://t0.test/quakes.geojson");
    renderer.setState({ time: "t1" });
    expect(await renderer.timeSettled()).toEqual(["quakes"]);
    expect(net.asked).toEqual(["https://t0.test/quakes.geojson"]);
    const refusals = onError.mock.calls.filter(([, , context]) => context?.sourceId === "quakes").map(([error]) => (error as { url?: string }).url);
    expect(refusals).toEqual(["https://t1.test/quakes.geojson"]);
    expect(lastData(map)).toBe("https://t0.test/quakes.geojson");
    renderer.setState({ time: "t2" });
    await drain();
    net.release("https://t2.test/quakes.geojson");
    expect(await renderer.timeSettled()).toEqual([]);
    expect(lastData(map)).toBe("https://t2.test/quakes.geojson");
  });

  it("an inline source on a layer follows the key too", async () => {
    const net = gatedFetch();
    const layers = [{ id: "q", type: "circle", source: { type: "geojson", url: "https://data.test/inline-{time}.geojson" } } as unknown as Layer];
    const out = loaded(doc({}, layers));
    for (let i = 0; i < 20 && net.asked.length === 0; i++) await new Promise((r) => setTimeout(r, 0));
    net.release("https://data.test/inline-t0.geojson");
    const { renderer, map } = await out;
    renderer.setState({ time: "t3" });
    await drain();
    net.release("https://data.test/inline-t3.geojson");
    expect(await renderer.timeSettled()).toEqual([]);
    expect(map.getSource("q-source").setData.mock.calls.at(-1)[0].features[0].properties.name).toBe("https://data.test/inline-t3.geojson");
  });

  it("the first frame is waited for, as a grid's and an image's are: playback's first step follows it", async () => {
    const net = gatedFetch();
    const renderer = new MapRenderer(container, config, CIRCLE, TIME, NAMED());
    const map = renderer.getMap() as any;
    map.emit("load");
    await drain();
    expect(net.asked).toEqual(["https://data.test/quakes-t0.geojson"]);
    let settled = false;
    void renderer.timeSettled().then(() => (settled = true));
    await drain();
    expect(settled).toBe(false);
    net.release("https://data.test/quakes-t0.geojson");
    await renderer.timeSettled();
    expect(lastData(map)).toBe("https://data.test/quakes-t0.geojson");
    renderer.destroy();
  });

  it("the next frame is not fetched ahead: only a grid warms a cache", async () => {
    const net = gatedFetch();
    const { renderer } = await started(net);
    renderer.setState({ time: "t1" });
    await drain();
    expect(net.asked).toEqual(["https://data.test/quakes-t0.geojson", "https://data.test/quakes-t1.geojson"]);
    net.release("https://data.test/quakes-t1.geojson");
    await renderer.timeSettled();
  });
});
