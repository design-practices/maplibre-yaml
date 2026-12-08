/**
 * @file `CapabilityPolicy.allowedOrigins` enforced on the render path (ml-k8l)
 *
 * @description
 * `allowedOrigins` was declared and `allowsOrigin` existed, but nothing on
 * the render path called it: a host that set it got no enforcement. Here,
 * every place `MapRenderer` and `LayerManager` start or re-target a request
 * for a URL the document names is checked, and a refused URL is a per-source
 * failure (`onSourceError` / `onError` with the source, as a 404 is): never
 * requested, an empty source stood in on first add, the previous data kept
 * on a re-target, the rest of the map untouched. No `allowedOrigins`: no
 * change at all.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

vi.mock("maplibre-gl", () => {
  class MockMap {
    private events = new Map<string, Set<Function>>();
    public ctorOptions: any;
    public addLayer = vi.fn();
    public addSource = vi.fn();
    public removeLayer = vi.fn();
    public removeSource = vi.fn();
    public getLayer = vi.fn();
    public getSource = vi.fn();
    public setLayoutProperty = vi.fn();
    public addControl = vi.fn();
    public removeControl = vi.fn();
    public hasImage = vi.fn(() => false);
    public addImage = vi.fn();
    constructor(options?: any) {
      this.ctorOptions = options;
    }
    getCanvas() {
      return { style: { cursor: "" } };
    }
    on(event: string, callback: Function) {
      if (!this.events.has(event)) this.events.set(event, new Set());
      this.events.get(event)!.add(callback);
    }
    emit(event: string, data?: any) {
      this.events.get(event)?.forEach((cb) => cb(data));
    }
    off(event: string, callback: Function) {
      this.events.get(event)?.delete(callback);
    }
    remove() {}
  }
  const Ctor = vi.fn(() => ({}));
  const api = {
    Map: MockMap,
    NavigationControl: Ctor,
    GeolocateControl: Ctor,
    ScaleControl: Ctor,
    FullscreenControl: Ctor,
    AttributionControl: Ctor,
    Popup: Ctor,
    Marker: Ctor,
    getVersion: () => undefined,
    addProtocol: () => undefined,
    removeProtocol: () => undefined,
  };
  return { ...api, default: api };
});

import { allowsOrigin, originRefusal, type CapabilityPolicy } from "../../src/capabilities";
import { LayerManager } from "../../src/renderer/layer-manager";
import { MapRenderer } from "../../src/renderer/map-renderer";
import { PollingManager } from "../../src/data/polling-manager";
import { StreamManager } from "../../src/data/streaming/stream-manager";

const POLICY: CapabilityPolicy = { trust: "untrusted", allowedOrigins: ["https://data.test", "wss://live.test"] };
const EVIL = "https://evil.test";

const fc = (n: number) => ({
  type: "FeatureCollection" as const,
  features: Array.from({ length: n }, (_, i) => ({
    type: "Feature" as const,
    properties: { id: i },
    geometry: { type: "Point" as const, coordinates: [i, i] },
  })),
});
const EMPTY = { type: "FeatureCollection", features: [] };

const okResponse = (body: unknown) => ({
  ok: true,
  status: 200,
  statusText: "OK",
  headers: { get: () => null },
  json: async () => body,
});

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
};

const layer = (source: unknown, id = "pts", type = "circle") => ({ id, type, visible: true, toggleable: false, source }) as any;

/** The URLs `fetch` was asked for. */
const fetched = () => vi.mocked(fetch).mock.calls.map(([url]) => String(url));

describe("allowsOrigin: what allowedOrigins promises", () => {
  afterEach(() => document.querySelectorAll("base").forEach((b) => b.remove()));

  it("no allowedOrigins: every URL, even one with no origin", () => {
    const open: CapabilityPolicy = { trust: "untrusted" };
    for (const url of [`${EVIL}/x`, "file:///etc/x", "custom://x", "wss://x.test", "not a url"]) expect(allowsOrigin(open, url)).toBe(true);
  });

  it("an origin is scheme, host and port: a path on an entry is ignored, default ports are the same origin, nothing else matches", () => {
    const p: CapabilityPolicy = { trust: "untrusted", allowedOrigins: ["https://Data.test:443/some/path", "http://tiles.test:8080"] };
    expect(allowsOrigin(p, "https://data.test/a.geojson")).toBe(true);
    expect(allowsOrigin(p, "http://tiles.test:8080/0/0/0.pbf")).toBe(true);
    expect(allowsOrigin(p, "http://tiles.test/0/0/0.pbf")).toBe(false); // another port
    expect(allowsOrigin(p, "http://data.test/a.geojson")).toBe(false); // another scheme
    expect(allowsOrigin(p, "https://sub.data.test/a.geojson")).toBe(false); // no wildcards
    expect(allowsOrigin(p, "wss://data.test/feed")).toBe(false); // a WebSocket needs its own wss: entry
    expect(allowsOrigin(POLICY, "wss://live.test/feed")).toBe(true);
  });

  it("pmtiles:// and cog:// are checked as the file URL they wrap", () => {
    expect(allowsOrigin(POLICY, "pmtiles://https://data.test/a.pmtiles")).toBe(true);
    expect(allowsOrigin(POLICY, `pmtiles://${EVIL}/a.pmtiles`)).toBe(false);
    expect(allowsOrigin(POLICY, `cog://${EVIL}/a.tif`)).toBe(false);
  });

  it("data: is always allowed (nothing is requested); blob: has its maker's origin", () => {
    expect(allowsOrigin(POLICY, "data:application/json,{}")).toBe(true);
    expect(allowsOrigin(POLICY, "blob:https://data.test/1234")).toBe(true);
    expect(allowsOrigin(POLICY, `blob:${EVIL}/1234`)).toBe(false);
  });

  it("the page's own origin is always allowed, so a relative URL is too — unless <base> sends it elsewhere", () => {
    expect(allowsOrigin(POLICY, `${location.origin}/data/x.geojson`)).toBe(true);
    expect(allowsOrigin(POLICY, "/data/x.geojson")).toBe(true);
    expect(allowsOrigin(POLICY, "data/x.geojson")).toBe(true);
    const base = document.createElement("base");
    base.href = "https://cdn.test/maps/";
    document.head.appendChild(base);
    expect(allowsOrigin(POLICY, "data/x.geojson")).toBe(false);
    expect(allowsOrigin({ ...POLICY, allowedOrigins: ["https://cdn.test"] }, "data/x.geojson")).toBe(true);
  });

  it("a URL with no origin to compare is refused", () => {
    expect(allowsOrigin(POLICY, "file:///etc/x")).toBe(false);
    expect(allowsOrigin(POLICY, "custom://x/y")).toBe(false);
    expect(allowsOrigin(POLICY, "https://exa mple.test/x")).toBe(false);
  });

  it("the refusal names the URL and its origin", () => {
    expect(originRefusal(POLICY, [undefined, "https://data.test/ok", `${EVIL}/a.geojson`])?.message).toBe(
      "`https://evil.test/a.geojson` wasn't requested: its origin, https://evil.test, isn't in the page's allowedOrigins."
    );
    expect(originRefusal(POLICY, ["custom://x"])?.message).toBe(
      "`custom://x` wasn't requested: it has no origin to find in the page's allowedOrigins."
    );
    expect(originRefusal(POLICY, ["https://data.test/ok"])).toBeUndefined();
    expect(originRefusal({ trust: "untrusted" }, [`${EVIL}/a.geojson`])).toBeUndefined();
    expect(originRefusal(undefined, [`${EVIL}/a.geojson`])).toBeUndefined();
  });
});

describe("LayerManager: a refused URL is never requested, and fails only its own source", () => {
  let mockMap: any;
  let sources: Map<string, any>;
  let callbacks: any;
  let manager: LayerManager;

  const make = (policy: CapabilityPolicy | null) => {
    manager?.destroy();
    manager = new LayerManager(mockMap, callbacks, policy ? { capabilities: policy } : {});
    return manager;
  };
  const refusals = () => callbacks.onSourceError.mock.calls.map(([id, error]: [string, Error]) => [id, error.name, (error as { url?: string }).url]);

  beforeEach(() => {
    sources = new Map();
    mockMap = {
      addSource: vi.fn((id: string, spec: any) =>
        sources.set(id, { spec, setData: vi.fn(), setUrl: vi.fn(), setTiles: vi.fn() })
      ),
      getSource: vi.fn((id: string) => sources.get(id)),
      removeSource: vi.fn((id: string) => sources.delete(id)),
      addLayer: vi.fn(),
      getLayer: vi.fn(),
      removeLayer: vi.fn(),
      setLayoutProperty: vi.fn(),
      on: vi.fn(),
      off: vi.fn(),
    };
    callbacks = { onDataLoading: vi.fn(), onDataLoaded: vi.fn(), onDataError: vi.fn(), onSourceError: vi.fn() };
    vi.stubGlobal("fetch", vi.fn(async () => okResponse(fc(3))));
    make(POLICY);
  });

  afterEach(() => {
    manager.destroy();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("a refused GeoJSON url: never fetched, an empty source stands in, the layer still adds, one refusal on the source", async () => {
    await manager.addLayer(layer({ type: "geojson", url: `${EVIL}/a.geojson` }));
    await flush();
    expect(fetch).not.toHaveBeenCalled();
    expect(mockMap.addSource).toHaveBeenCalledWith("pts-source", { type: "geojson", data: EMPTY });
    expect(mockMap.addLayer).toHaveBeenCalledTimes(1);
    expect(refusals()).toEqual([["pts-source", "OriginRefused", `${EVIL}/a.geojson`]]);
    expect(callbacks.onSourceError.mock.calls[0][1].message).toContain("its origin, https://evil.test, isn't in the page's allowedOrigins");
    expect(callbacks.onDataError).not.toHaveBeenCalled();
    // `reload()` checks it again.
    expect(manager.failedSources().has("pts-source")).toBe(true);
  });

  it("an allowed URL, and a relative one, still load", async () => {
    await manager.addLayer(layer({ type: "geojson", url: "https://data.test/a.geojson" }, "a"));
    await manager.addLayer(layer({ type: "geojson", url: "data/b.geojson" }, "b"));
    expect(fetched()).toEqual(["https://data.test/a.geojson", expect.stringMatching(/data\/b\.geojson$/)]);
    expect(callbacks.onDataLoaded).toHaveBeenCalledWith("a", 3);
    expect(callbacks.onDataLoaded).toHaveBeenCalledWith("b", 3);
    expect(callbacks.onSourceError).not.toHaveBeenCalled();
  });

  it("no allowedOrigins: nothing changes — the same URL is fetched", async () => {
    make({ trust: "untrusted" });
    await manager.addLayer(layer({ type: "geojson", url: `${EVIL}/a.geojson` }));
    expect(fetched()).toEqual([`${EVIL}/a.geojson`]);
    make(null);
    await manager.addLayer(layer({ type: "geojson", url: `${EVIL}/b.geojson` }, "b"));
    expect(fetched()).toEqual([`${EVIL}/a.geojson`, `${EVIL}/b.geojson`]);
    expect(callbacks.onSourceError).not.toHaveBeenCalled();
  });

  it("a refused GeoJSON `data:` URL (MapLibre would fetch it) is refused the same way", async () => {
    await manager.addLayer(layer({ type: "geojson", data: `${EVIL}/a.geojson` }));
    expect(mockMap.addSource).toHaveBeenCalledWith("pts-source", { type: "geojson", data: EMPTY });
    expect(refusals()).toEqual([["pts-source", "OriginRefused", `${EVIL}/a.geojson`]]);
  });

  it("a refused named source with refresh: never fetched, never polled; its layers add over the stand-in", async () => {
    const start = vi.spyOn(PollingManager.prototype, "start");
    manager.registerSources({ quakes: { type: "geojson", url: `${EVIL}/q.geojson`, refresh: { refreshInterval: 60_000 } } });
    await manager.addLayer(layer("quakes", "a"));
    await manager.addLayer(layer("quakes", "b"));
    await flush();
    expect(fetch).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
    expect(mockMap.addLayer).toHaveBeenCalledTimes(2);
    expect(refusals()).toEqual([["quakes", "OriginRefused", `${EVIL}/q.geojson`]]);
    // Registering again (a re-render) does not say it twice.
    manager.registerSources({ quakes: { type: "geojson", url: `${EVIL}/q.geojson` } });
    expect(callbacks.onSourceError).toHaveBeenCalledTimes(1);
  });

  it("a refused poll re-target: the old data stays and the poll runs on at the old URL; the new URL is never requested", async () => {
    const spec = { type: "geojson", url: "https://data.test/q.geojson", refresh: { refreshInterval: 60_000 } };
    manager.registerSources({ quakes: spec });
    await manager.addLayer(layer("quakes"));
    await flush();
    const before = manager.getSourceData("quakes");
    expect(before?.features).toHaveLength(3);
    const polling = (manager as any).live.polling as PollingManager;
    expect(polling.has("quakes")).toBe(true);

    expect(await manager.setSourceUrl("quakes", { ...spec, url: `${EVIL}/q.geojson` })).toBe(true);
    await manager.retargetPipeline("quakes", { ...spec, url: `${EVIL}/q.geojson`, refresh: { refreshInterval: 5_000 } });
    await flush();
    expect(fetched().filter((url) => url.startsWith(EVIL))).toEqual([]);
    expect(manager.getSourceData("quakes")).toBe(before);
    expect(polling.has("quakes")).toBe(true);
    expect(refusals()).toEqual([
      ["quakes", "OriginRefused", `${EVIL}/q.geojson`],
      ["quakes", "OriginRefused", `${EVIL}/q.geojson`],
    ]);
    // An allowed re-target afterwards goes through.
    await manager.setSourceUrl("quakes", { ...spec, url: "https://data.test/r.geojson" });
    await flush();
    expect(fetched()).toContain("https://data.test/r.geojson");
  });

  it("a refused stream URL: the source never connects (sse or websocket); an allowed one does", async () => {
    const connect = vi.spyOn(StreamManager.prototype, "connect").mockResolvedValue(undefined);
    await manager.addLayer(
      layer({ type: "geojson", url: "https://data.test/q.geojson", refresh: { updateStrategy: "replace" }, stream: { type: "sse", url: `${EVIL}/feed` } }, "a")
    );
    await manager.addLayer(
      layer({ type: "geojson", url: "https://data.test/q.geojson", refresh: { updateStrategy: "replace" }, stream: { type: "websocket", url: "wss://evil.test/feed" } }, "b")
    );
    await flush();
    expect(connect).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(refusals()).toEqual([
      ["a-source", "OriginRefused", `${EVIL}/feed`],
      ["b-source", "OriginRefused", "wss://evil.test/feed"],
    ]);

    await manager.addLayer(
      layer({ type: "geojson", url: "https://data.test/q.geojson", refresh: { updateStrategy: "replace" }, stream: { type: "websocket", url: "wss://live.test/feed" } }, "c")
    );
    await flush();
    expect(connect).toHaveBeenCalledWith("c", expect.objectContaining({ url: "wss://live.test/feed" }));
  });

  it("a refused stream re-target: the stream already connected stays, the new one never connects", async () => {
    const connect = vi.spyOn(StreamManager.prototype, "connect").mockResolvedValue(undefined);
    const spec = { type: "geojson", url: "https://data.test/q.geojson", refresh: { updateStrategy: "replace" }, stream: { type: "websocket", url: "wss://live.test/feed" } };
    await manager.addLayer(layer(spec));
    await flush();
    expect(connect).toHaveBeenCalledTimes(1);
    await manager.retargetPipeline("pts-source", { ...spec, stream: { type: "websocket", url: "wss://evil.test/feed" } });
    await flush();
    expect(connect).toHaveBeenCalledTimes(1);
    expect(refusals()).toEqual([["pts-source", "OriginRefused", "wss://evil.test/feed"]]);
  });

  it("a refused cloud-native reader URL, read whole or by view: no reader opens, nothing is fetched", async () => {
    await manager.addLayer(layer({ type: "geojson", url: `${EVIL}/a.fgb`, format: "flatgeobuf", load: "viewport" }, "fgb"));
    await manager.addLayer(layer({ type: "geojson", url: `${EVIL}/a.parquet`, format: "geoparquet" }, "pq"));
    await flush();
    expect(fetch).not.toHaveBeenCalled();
    expect(manager.readsByView("fgb-source")).toBe(false);
    expect(refusals()).toEqual([
      ["fgb-source", "OriginRefused", `${EVIL}/a.fgb`],
      ["pq-source", "OriginRefused", `${EVIL}/a.parquet`],
    ]);
  });

  it("a re-target to a refused by-view reader URL: the source keeps its data, no read starts", async () => {
    const spec = { type: "geojson", url: "https://data.test/a.geojson" };
    await manager.addLayer(layer(spec));
    const before = manager.getSourceData("pts-source");
    vi.mocked(fetch).mockClear();
    await manager.setSourceUrl("pts-source", { ...spec, url: `${EVIL}/a.fgb`, format: "flatgeobuf", load: "viewport" });
    await manager.recreateLoader("pts-source", { ...spec, url: `${EVIL}/a.fgb`, format: "flatgeobuf", load: "viewport" });
    await flush();
    expect(fetch).not.toHaveBeenCalled();
    expect(manager.getSourceData("pts-source")).toBe(before);
    expect(refusals()).toEqual([["pts-source", "OriginRefused", `${EVIL}/a.fgb`]]);
  });

  it("MapLibre-native sources naming a refused URL (TileJSON, tiles, PMTiles, image, video) get an empty stand-in; an allowed one goes through", () => {
    const at = [[0, 1], [1, 1], [1, 0], [0, 0]];
    manager.registerSources({
      tj: { type: "vector", url: `${EVIL}/tiles.json` },
      xyz: { type: "raster", tiles: ["https://data.test/{z}/{x}/{y}.png", `${EVIL}/{z}/{x}/{y}.png`], tileSize: 256 },
      pm: { type: "vector", url: `pmtiles://${EVIL}/a.pmtiles` },
      dem: { type: "raster-dem", url: `${EVIL}/a.pmtiles` },
      img: { type: "image", url: `${EVIL}/a.png`, coordinates: at },
      vid: { type: "video", urls: ["https://data.test/a.mp4", `${EVIL}/a.webm`], coordinates: at },
      ok: { type: "raster", tiles: ["https://data.test/{z}/{x}/{y}.png"], tileSize: 256 },
    });
    expect(refusals().map(([id]: [string]) => id)).toEqual(["tj", "xyz", "pm", "dem", "img", "vid"]);
    for (const id of ["tj", "xyz", "pm", "dem", "img", "vid"]) {
      const spec = sources.get(id).spec;
      expect(spec.tiles).toEqual([expect.stringMatching(/^data:image\/png/)]);
      expect(spec.url).toBeUndefined();
    }
    expect(sources.get("tj").spec.type).toBe("vector");
    expect(sources.get("img").spec.type).toBe("raster");
    expect(sources.get("ok").spec.tiles).toEqual(["https://data.test/{z}/{x}/{y}.png"]);
  });

  it("a refused url / tiles re-target leaves the source as it was (no setUrl, no setTiles)", async () => {
    manager.registerSources({
      tj: { type: "vector", url: "https://data.test/tiles.json" },
      xyz: { type: "raster", tiles: ["https://data.test/{z}/{x}/{y}.png"], tileSize: 256 },
    });
    expect(await manager.setSourceUrl("tj", { type: "vector", url: `${EVIL}/tiles.json` })).toBe(true);
    expect(manager.setSourceTiles("xyz", { type: "raster", tiles: [`${EVIL}/{z}/{x}/{y}.png`], tileSize: 256 })).toBe(true);
    expect(sources.get("tj").setUrl).not.toHaveBeenCalled();
    expect(sources.get("xyz").setTiles).not.toHaveBeenCalled();
    expect(refusals().map(([id]: [string]) => id)).toEqual(["tj", "xyz"]);
    // A replacement the setters can't do is refused the same way: the source stays on the map.
    manager.replaceSource("tj", { type: "vector", url: `${EVIL}/other.json`, minzoom: 2 });
    expect(mockMap.removeSource).not.toHaveBeenCalled();
    expect(sources.get("tj").spec.url).toBe("https://data.test/tiles.json");
  });

  it("a refused grid source is never read", async () => {
    manager.registerSources({ field: { type: "grid", url: `${EVIL}/field.tif`, encoding: "geotiff" } });
    await flush();
    expect(fetch).not.toHaveBeenCalled();
    expect(manager.hasGrid("field")).toBe(false);
    expect(refusals()).toEqual([["field", "OriginRefused", `${EVIL}/field.tif`]]);
  });
});

describe("MapRenderer: the basemap, images: and the document's sources", () => {
  const CONFIG = { center: [0, 0] as [number, number], zoom: 2 };
  let container: HTMLDivElement;
  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn(async () => okResponse(fc(1))));
  });
  afterEach(() => {
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("a refused basemap style URL is never requested: a plain background, and the basemap's notice once loaded", () => {
    const onError = vi.fn();
    const renderer = new MapRenderer(container, { ...CONFIG, mapStyle: `${EVIL}/style.json` }, [], { capabilities: POLICY, onError });
    const map = renderer.getMap() as any;
    expect(map.ctorOptions.style).toEqual({ version: 8, sources: {}, layers: [expect.objectContaining({ type: "background" })] });
    expect(map.ctorOptions.transformRequest).toBeUndefined();
    expect(onError).not.toHaveBeenCalled();
    map.emit("load");
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ name: "OriginRefused", url: `${EVIL}/style.json` }), false, {
      kind: "source",
      sourceId: "basemap",
      basemap: true,
    });
    renderer.destroy();
  });

  it("a Protomaps basemap or an inline style naming a refused URL is refused the same way; an allowed style URL, or no policy, is untouched", () => {
    const pm = new MapRenderer(container, { ...CONFIG, mapStyle: { pmtiles: `${EVIL}/world.pmtiles` } as never }, [], { capabilities: POLICY });
    expect((pm.getMap() as any).ctorOptions.style).toMatchObject({ version: 8, sources: {} });
    pm.destroy();
    const inline = { version: 8, glyphs: `${EVIL}/{fontstack}/{range}.pbf`, sources: {}, layers: [] };
    const st = new MapRenderer(container, { ...CONFIG, mapStyle: inline as never }, [], { capabilities: POLICY });
    expect((st.getMap() as any).ctorOptions.style).not.toHaveProperty("glyphs");
    st.destroy();
    const ok = new MapRenderer(container, { ...CONFIG, mapStyle: "https://data.test/style.json" }, [], { capabilities: POLICY });
    expect((ok.getMap() as any).ctorOptions.style).toBe("https://data.test/style.json");
    ok.destroy();
    const open = new MapRenderer(container, { ...CONFIG, mapStyle: `${EVIL}/style.json` }, [], {});
    expect((open.getMap() as any).ctorOptions.style).toBe(`${EVIL}/style.json`);
    open.destroy();
  });

  it("a document source naming a refused URL reports through onError against that source, non-fatal; the allowed one loads", async () => {
    const onError = vi.fn();
    const layers = [
      layer({ type: "geojson", url: `${EVIL}/a.geojson` }, "refused"),
      layer({ type: "geojson", url: "https://data.test/b.geojson" }, "allowed"),
    ];
    const renderer = new MapRenderer(container, { ...CONFIG, mapStyle: "https://data.test/style.json" }, layers, { capabilities: POLICY, onError });
    (renderer.getMap() as any).emit("load");
    await flush();
    expect(fetched()).toEqual(["https://data.test/b.geojson"]);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ name: "OriginRefused" }), false, { kind: "source", sourceId: "refused-source" });
    renderer.destroy();
  });

  it("an `images:` URL the policy refuses is never requested: a warning and image:error, as a failed image; the allowed one loads", async () => {
    const created: HTMLImageElement[] = [];
    const createElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(((tag: string, options?: ElementCreationOptions) => {
      const element = createElement(tag, options);
      if (tag === "img") created.push(element as HTMLImageElement);
      return element;
    }) as typeof document.createElement);
    const renderer = new MapRenderer(container, { ...CONFIG, mapStyle: "https://data.test/style.json" }, [], {
      capabilities: POLICY,
      images: { bad: `${EVIL}/bad.png`, good: { url: "https://data.test/good.png" } } as never,
    });
    const errors: unknown[] = [];
    renderer.on("image:error", (event) => errors.push(event));
    (renderer.getMap() as any).emit("load");
    await flush();
    expect(created.map((img) => img.src)).toEqual(["https://data.test/good.png"]);
    expect(errors).toEqual([{ name: "bad", url: `${EVIL}/bad.png` }]);
    created.forEach((img) => img.dispatchEvent(new Event("error")));
    renderer.destroy();
  });
});
