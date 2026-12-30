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
import { PopupBuilder } from "../../src/renderer/popup-builder";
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

  it("review 2 P3-2: an entry that doesn't start with a scheme is ignored, never resolved (a protocol-relative or bare host would resolve elsewhere)", () => {
    expect(allowsOrigin({ trust: "untrusted", allowedOrigins: ["//evil.test"] }, `${EVIL}/x`)).toBe(false);
    expect(allowsOrigin({ trust: "untrusted", allowedOrigins: ["evil.test"] }, `${EVIL}/x`)).toBe(false);
    const base = document.createElement("base");
    base.href = "https://cdn.test/maps/";
    document.head.appendChild(base);
    // A bare entry resolved against <base> would have allowed https://cdn.test.
    expect(allowsOrigin({ trust: "untrusted", allowedOrigins: ["cdn.test"] }, "https://cdn.test/x")).toBe(false);
    expect(allowsOrigin({ trust: "untrusted", allowedOrigins: ["https://cdn.test"] }, "https://cdn.test/x")).toBe(true);
  });

  it("a URL with no origin to compare is refused", () => {
    expect(allowsOrigin(POLICY, "file:///etc/x")).toBe(false);
    expect(allowsOrigin(POLICY, "custom://x/y")).toBe(false);
    expect(allowsOrigin(POLICY, "https://exa mple.test/x")).toBe(false);
  });

  it("the refusal names the URL and its origin", () => {
    expect(originRefusal(POLICY, [undefined, "https://data.test/ok", `${EVIL}/a.geojson`])?.message).toBe(
      "`https://evil.test/a.geojson` wasn't requested: its origin, https://evil.test, isn't in the page's allowed origins (`allowed-origins` on <ml-map>, `allowedOrigins` on the Astro components)."
    );
    expect(originRefusal(POLICY, ["custom://x"])?.message).toBe(
      "`custom://x` wasn't requested: it has no origin to find in the page's allowed origins (`allowed-origins` on <ml-map>, `allowedOrigins` on the Astro components)."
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
    expect(callbacks.onSourceError.mock.calls[0][1].message).toContain("its origin, https://evil.test, isn't in the page's allowed origins (`allowed-origins` on <ml-map>, `allowedOrigins` on the Astro components)");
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

  it("a policy narrowed mid-run (a live policy, as <ml-map> hands it): the next poll tick to a now-unlisted origin is never requested", async () => {
    const live: CapabilityPolicy = { trust: "untrusted", allowedOrigins: ["https://data.test"] };
    make(live);
    const start = vi.spyOn(PollingManager.prototype, "start");
    manager.registerSources({ quakes: { type: "geojson", url: "https://data.test/q.geojson", refresh: { refreshInterval: 60_000 } } });
    await manager.addLayer(layer("quakes"));
    await flush();
    expect(start).toHaveBeenCalled();
    const before = fetched().length;
    live.allowedOrigins = ["https://other.test"];
    await start.mock.calls[0]![1].onTick();
    expect(fetched()).toHaveLength(before);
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
      expect(spec.tiles).toEqual([expect.stringMatching(spec.type === "vector" ? /^data:application\/x-protobuf/ : /^data:image\/png/)]);
      // MapLibre refuses a vector source whose tileSize isn't 512: the stand-in has none.
      if (spec.type === "vector") expect(spec.tileSize).toBeUndefined();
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

  it("review P1-c: a refused grid sharing its id with a source already on the map (a basemap's) is still checked and never read; reported once", async () => {
    mockMap.addSource("openmaptiles", { type: "vector" });
    manager.registerSources({ openmaptiles: { type: "grid", url: `${EVIL}/field.tif`, encoding: "geotiff" } });
    manager.registerSources({ openmaptiles: { type: "grid", url: `${EVIL}/field.tif`, encoding: "geotiff" } });
    await flush();
    expect(fetch).not.toHaveBeenCalled();
    expect(manager.hasGrid("openmaptiles")).toBe(false);
    expect(refusals()).toEqual([["openmaptiles", "OriginRefused", `${EVIL}/field.tif`]]);
    // The basemap's own source is left alone.
    expect(mockMap.removeSource).not.toHaveBeenCalled();
  });

  it("review P1-a: a data: TileJSON on a vector, raster or raster-dem source is refused (it names further URLs); data: GeoJSON and data: tiles stay allowed", async () => {
    const TILEJSON = 'data:application/json,{"tiles":["https://evil.test/{z}/{x}/{y}.pbf"]}';
    const GEOJSON = 'data:application/json,{"type":"FeatureCollection","features":[]}';
    manager.registerSources({
      t: { type: "vector", url: TILEJSON },
      r: { type: "raster", url: TILEJSON, tileSize: 256 },
      d: { type: "raster-dem", url: TILEJSON },
      x: { type: "raster", tiles: ["data:image/png;base64,iVBORw0KGgo="], tileSize: 256 },
      g: { type: "geojson", data: GEOJSON },
    });
    await manager.addLayer(layer({ type: "geojson", url: GEOJSON }, "u"));
    expect(refusals().map(([id]: [string]) => id)).toEqual(["t", "r", "d"]);
    expect(callbacks.onSourceError.mock.calls[0][1].message).toContain("a `data:` URL here can name further URLs");
    expect(sources.get("t").spec.tiles).toEqual(["data:application/x-protobuf;base64,"]);
    expect(sources.get("x").spec.tiles).toEqual(["data:image/png;base64,iVBORw0KGgo="]);
    expect(sources.get("g").spec.data).toBe(GEOJSON);
    expect(fetched()).toEqual([GEOJSON]);
    // A re-target to one is refused as well.
    manager.registerSources({ ok: { type: "vector", url: "https://data.test/tiles.json" } });
    expect(await manager.setSourceUrl("ok", { type: "vector", url: TILEJSON })).toBe(true);
    expect(sources.get("ok").setUrl).not.toHaveBeenCalled();
  });

  it("review P1-b: a URL with control characters fails closed", () => {
    expect(allowsOrigin(POLICY, "ht\x01tps://evil.test/beacon.png")).toBe(false);
    expect(allowsOrigin(POLICY, "https\x85://evil.test/beacon.png")).toBe(false);
    expect(allowsOrigin(POLICY, "https://data.test/a\x7f.png")).toBe(false);
    expect(allowsOrigin(POLICY, "  https://data.test/a.png\n")).toBe(true);
  });

  it("an image source's url re-target (updateImage) and a video's urls re-target are checked", async () => {
    const at = [[0, 1], [1, 1], [1, 0], [0, 0]];
    manager.registerSources({
      img: { type: "image", url: "https://data.test/a.png", coordinates: at },
      vid: { type: "video", urls: ["https://data.test/a.mp4"], coordinates: at },
    });
    const img = sources.get("img");
    img.setUrl = undefined;
    img.updateImage = vi.fn();
    expect(await manager.setSourceUrl("img", { type: "image", url: `${EVIL}/b.png`, coordinates: at })).toBe(true);
    expect(img.updateImage).not.toHaveBeenCalled();
    expect(await manager.setSourceUrl("img", { type: "image", url: "https://data.test/b.png", coordinates: at })).toBe(true);
    expect(img.updateImage).toHaveBeenCalledWith({ url: "https://data.test/b.png" });
    expect(await manager.setSourceUrl("vid", { type: "video", urls: ["https://data.test/a.mp4", `${EVIL}/a.webm`], coordinates: at })).toBe(true);
    expect(refusals().map(([id, , url]: [string, string, string]) => [id, url])).toEqual([
      ["img", `${EVIL}/b.png`],
      ["vid", `${EVIL}/a.webm`],
    ]);
  });
});

describe("review P2-a: popup images", () => {
  afterEach(() => vi.restoreAllMocks());

  it("a popup `src:` image on a refused origin is dropped with a warning; an allowed one renders", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const builder = new PopupBuilder(POLICY);
    const refused = builder.build([{ p: [{ src: `${EVIL}/pixel.png` }] }] as never, {});
    expect(refused).not.toContain("<img");
    expect(warn.mock.calls[0]![0]).toContain("its origin, https://evil.test, isn't in the page's allowed origins (`allowed-origins` on <ml-map>, `allowedOrigins` on the Astro components)");
    expect(builder.build([{ p: [{ src: "https://data.test/photo.png" }] }] as never, {})).toContain('<img src="https://data.test/photo.png"');
    expect(new PopupBuilder({ trust: "untrusted" }).build([{ p: [{ src: `${EVIL}/pixel.png` }] }] as never, {})).toContain("<img");
  });
});

describe("MapRenderer#refuseUrl: the check the renderer hands the effects host (ml-vhbt)", () => {
  it("refuses an effect texture off the list in the renderer's words, allows a listed one, and reads the policy per call", () => {
    const container = document.createElement("div");
    const policy: CapabilityPolicy = { trust: "untrusted", allowedOrigins: ["https://data.test"] };
    const CONFIG = { center: [0, 0] as [number, number], zoom: 2 };
    const renderer = new MapRenderer(container, CONFIG, [], { capabilities: policy });
    const refused = renderer.refuseUrl(`${EVIL}/atlas.png`);
    expect(refused).toMatchObject({ name: "OriginRefused", url: `${EVIL}/atlas.png` });
    expect(refused?.message).toBe(
      "`https://evil.test/atlas.png` wasn't requested: its origin, https://evil.test, isn't in the page's allowed origins (`allowed-origins` on <ml-map>, `allowedOrigins` on the Astro components)."
    );
    expect(renderer.refuseUrl("https://data.test/atlas.png")).toBeUndefined();
    // A live policy: a change to the object the renderer holds applies at once.
    policy.allowedOrigins!.push(EVIL);
    expect(renderer.refuseUrl(`${EVIL}/atlas.png`)).toBeUndefined();
    renderer.destroy();
    const open = new MapRenderer(container, CONFIG, [], {});
    expect(open.refuseUrl(`${EVIL}/atlas.png`)).toBeUndefined();
    open.destroy();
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
    // The basemap kind, as a Protomaps basemap that can't be built reports: the message is the whole notice.
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ name: "OriginRefused", url: `${EVIL}/style.json` }), false, { kind: "basemap" });
    expect(onError.mock.calls[0][0].message).toBe(
      "The basemap didn't load: `https://evil.test/style.json` wasn't requested: its origin, https://evil.test, isn't in the page's allowed origins (`allowed-origins` on <ml-map>, `allowedOrigins` on the Astro components)."
    );
    renderer.destroy();
  });

  it("review P1-a: a data: style, or an inline style whose source url, sprite or glyphs is a data: URL, is refused (each can name further URLs)", () => {
    const TILEJSON = 'data:application/json,{"tiles":["https://evil.test/{z}/{x}/{y}.pbf"]}';
    const styles: unknown[] = [
      `data:application/json,{"version":8,"sources":{"e":{"type":"vector","tiles":["https://evil.test/{z}/{x}/{y}.pbf"]}},"layers":[]}`,
      { version: 8, sources: { e: { type: "vector", url: TILEJSON } }, layers: [] },
      { version: 8, sprite: "data:application/json,{}", sources: {}, layers: [] },
      { version: 8, sprite: [{ id: "a", url: "data:application/json,{}" }], sources: {}, layers: [] },
      { version: 8, glyphs: "data:application/x-protobuf,{fontstack}{range}", sources: {}, layers: [] },
    ];
    for (const mapStyle of styles) {
      const onError = vi.fn();
      const renderer = new MapRenderer(container, { ...CONFIG, mapStyle: mapStyle as never }, [], { capabilities: POLICY, onError });
      const map = renderer.getMap() as any;
      expect(map.ctorOptions.style).toEqual({ version: 8, sources: {}, layers: [expect.objectContaining({ type: "background" })] });
      map.emit("load");
      expect(onError).toHaveBeenCalledWith(expect.objectContaining({ name: "OriginRefused" }), false, { kind: "basemap" });
      renderer.destroy();
    }
    // A data: GeoJSON source inside an inline style names nothing further: allowed.
    const geojsonStyle = { version: 8, sources: { g: { type: "geojson", data: "data:application/json,{}" } }, layers: [] };
    const ok = new MapRenderer(container, { ...CONFIG, mapStyle: geojsonStyle as never }, [], { capabilities: POLICY });
    expect((ok.getMap() as any).ctorOptions.style).toEqual(geojsonStyle);
    ok.destroy();
  });

  it("review P3-2: the refused basemap's stand-in keeps the style's glyphs when they are allowed, so text layers still draw", () => {
    const glyphs = "https://data.test/fonts/{fontstack}/{range}.pbf";
    const style = { version: 8, glyphs, sources: { e: { type: "vector", url: `${EVIL}/tiles.json` } }, layers: [] };
    const renderer = new MapRenderer(container, { ...CONFIG, mapStyle: style as never }, [], { capabilities: POLICY });
    expect((renderer.getMap() as any).ctorOptions.style).toMatchObject({ version: 8, glyphs, sources: {} });
    renderer.destroy();
    const pm = new MapRenderer(container, { ...CONFIG, mapStyle: { pmtiles: `${EVIL}/w.pmtiles`, glyphs } as never }, [], { capabilities: POLICY });
    expect((pm.getMap() as any).ctorOptions.style).toMatchObject({ glyphs });
    pm.destroy();
  });

  it("review P3-4: an allowedOrigins entry without a scheme warns once at construction", () => {
    const warn = vi.mocked(console.warn);
    warn.mockClear();
    const renderer = new MapRenderer(container, { ...CONFIG, mapStyle: "https://data.test/style.json" }, [], {
      capabilities: { trust: "untrusted", allowedOrigins: ["tiles.example.com", "https://data.test", "cdn.example.com:8080"] },
    });
    const lines = warn.mock.calls.map(([line]) => String(line)).filter((line) => line.includes("allowedOrigins"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('"tiles.example.com"');
    expect(lines[0]).toContain('"cdn.example.com:8080"');
    expect(lines[0]).toContain("are ignored");
    renderer.destroy();
  });

  it("security review P3: a wildcard-looking entry (https://*.example.com) is ignored with the same warning, and allows nothing", () => {
    const warn = vi.mocked(console.warn);
    warn.mockClear();
    const policy: CapabilityPolicy = { trust: "untrusted", allowedOrigins: ["https://*.example.com", "https://data.test"] };
    const renderer = new MapRenderer(container, { ...CONFIG, mapStyle: "https://data.test/style.json" }, [], { capabilities: policy });
    const lines = warn.mock.calls.map(([line]) => String(line)).filter((line) => line.includes("allowedOrigins"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('"https://*.example.com"');
    expect(lines[0]).toContain("are ignored");
    expect(allowsOrigin(policy, "https://tiles.example.com/x")).toBe(false);
    renderer.destroy();
  });

  it("review 2 P1: an inline style's font-faces URLs are checked (string, { url }, and lists of either); a data: font is allowed", () => {
    const fontFaces: unknown[] = [
      { Evil: `${EVIL}/beacon.woff2` },
      { Evil: { url: `${EVIL}/beacon.woff2`, "unicode-range": ["U+0000-00FF"] } },
      { Evil: ["https://data.test/a.woff2", { url: `${EVIL}/beacon.woff2` }] },
    ];
    for (const faces of fontFaces) {
      const style = { version: 8, sources: {}, layers: [], "font-faces": faces };
      const renderer = new MapRenderer(container, { ...CONFIG, mapStyle: style as never }, [], { capabilities: POLICY });
      expect((renderer.getMap() as any).ctorOptions.style).not.toHaveProperty("font-faces");
      renderer.destroy();
    }
    const ok = { version: 8, sources: {}, layers: [], "font-faces": { A: "https://data.test/a.woff2", B: { url: "data:font/woff2;base64,AAAA" } } };
    const allowed = new MapRenderer(container, { ...CONFIG, mapStyle: ok as never }, [], { capabilities: POLICY });
    expect((allowed.getMap() as any).ctorOptions.style).toEqual(ok);
    allowed.destroy();
  });

  it("review 2 P1: a root key outside the style spec fails closed — a URL anywhere in it is checked (as a container); plain strings pass", () => {
    for (const extra of [
      { "x-future": { tiles: [`${EVIL}/{z}/{x}/{y}.pbf`] } },
      { future: [`//evil.test/a.json`] },
      { future: { nested: { at: 'data:application/json,{"tiles":["https://evil.test/t"]}' } } },
    ]) {
      const style = { version: 8, sources: {}, layers: [], ...extra };
      const renderer = new MapRenderer(container, { ...CONFIG, mapStyle: style as never }, [], { capabilities: POLICY });
      expect((renderer.getMap() as any).ctorOptions.style).toMatchObject({ version: 8, sources: {}, layers: [expect.objectContaining({ type: "background" })] });
      expect((renderer.getMap() as any).ctorOptions.style).not.toHaveProperty(Object.keys(extra)[0]!);
      renderer.destroy();
    }
    const plain = { version: 8, sources: {}, layers: [], metadata: { "x:source": "https://evil.test/credits" }, future: { label: "Roads: main", at: "https://data.test/x.json" } };
    const renderer = new MapRenderer(container, { ...CONFIG, mapStyle: plain as never }, [], { capabilities: POLICY });
    expect((renderer.getMap() as any).ctorOptions.style).toEqual(plain);
    renderer.destroy();
  });

  it("review 3 P3-a: every spelling the URL parser still sends cross-origin is scanned in an unknown root key; plain text is not", () => {
    const standIn = { version: 8, sources: {}, layers: [expect.objectContaining({ type: "background" })] };
    for (const spelling of [
      "\\\\evil.test/x",
      "/\\evil.test/x",
      "https:\\\\evil.test/x",
      "https:evil.test/x",
      "\x01https://evil.test/x",
      "h\ttps://evil.test/x",
      "https:/\t/evil.test/x",
      "  //evil.test/x",
    ]) {
      const style = { version: 8, sources: {}, layers: [], future: { at: spelling } };
      const renderer = new MapRenderer(container, { ...CONFIG, mapStyle: style as never }, [], { capabilities: POLICY });
      expect((renderer.getMap() as any).ctorOptions.style, JSON.stringify(spelling)).toMatchObject(standIn);
      renderer.destroy();
    }
    const plain = { version: 8, sources: {}, layers: [], future: { a: "Roads: main", b: "roads:main", c: "Rue de la Paix" } };
    const renderer = new MapRenderer(container, { ...CONFIG, mapStyle: plain as never }, [], { capabilities: POLICY });
    expect((renderer.getMap() as any).ctorOptions.style).toEqual(plain);
    renderer.destroy();
  });

  it("review 3 P3-b: a cyclic or very deep unknown root key never throws; no policy scans nothing; a policy refuses what it can't scan", () => {
    const standIn = { version: 8, sources: {}, layers: [expect.objectContaining({ type: "background" })] };
    const cyclic: Record<string, unknown> = { name: "loop" };
    cyclic["self"] = cyclic;
    const cyclicWithUrl: Record<string, unknown> = { at: `${EVIL}/x.json` };
    cyclicWithUrl["self"] = { back: cyclicWithUrl };
    let deep: Record<string, unknown> = { leaf: "x" };
    for (let i = 0; i < 20_000; i++) deep = { d: deep };
    const build = (future: unknown, options: Record<string, unknown>) =>
      new MapRenderer(container, { ...CONFIG, mapStyle: { version: 8, sources: {}, layers: [], future } as never }, [], options);

    for (const future of [cyclic, cyclicWithUrl, deep]) {
      let open: MapRenderer | undefined;
      expect(() => (open = build(future, {}))).not.toThrow();
      expect((open!.getMap() as any).ctorOptions.style.future).toBe(future);
      open!.destroy();
    }
    // A cycle is scanned once: with no URL in it the style stands; with one, that URL is checked.
    const loop = build(cyclic, { capabilities: POLICY });
    expect((loop.getMap() as any).ctorOptions.style.future).toBe(cyclic);
    loop.destroy();
    const refusedLoop = build(cyclicWithUrl, { capabilities: POLICY });
    expect((refusedLoop.getMap() as any).ctorOptions.style).toMatchObject(standIn);
    refusedLoop.destroy();
    // Too deep to scan: refused, reported as the basemap.
    const onError = vi.fn();
    let tooDeep: MapRenderer | undefined;
    expect(() => (tooDeep = build(deep, { capabilities: POLICY, onError }))).not.toThrow();
    const map = tooDeep!.getMap() as any;
    expect(map.ctorOptions.style).toMatchObject(standIn);
    map.emit("load");
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ name: "OriginRefused" }), false, { kind: "basemap" });
    expect(onError.mock.calls[0]![0].message).toContain("too deeply");
    tooDeep!.destroy();
  });

  it("review 2 P3-1: a MapLibre error on a refused source's stand-in (a CSP without data:) is not reported a second time", async () => {
    const onError = vi.fn();
    const renderer = new MapRenderer(
      container,
      { ...CONFIG, mapStyle: "https://data.test/style.json" },
      [layer("tiles", "t", "line"), layer("ok", "o", "raster")],
      { capabilities: POLICY, onError },
      {
        tiles: { type: "vector", url: `${EVIL}/tiles.json` } as never,
        ok: { type: "raster", tiles: ["https://data.test/{z}/{x}/{y}.png"], tileSize: 256 } as never,
      }
    );
    const map = renderer.getMap() as any;
    const onMap: Record<string, unknown> = {};
    map.addSource.mockImplementation((id: string, spec: unknown) => (onMap[id] = spec));
    map.getSource.mockImplementation((id: string) => onMap[id]);
    map.emit("load");
    await flush();
    expect(onError).toHaveBeenCalledTimes(1);
    map.emit("error", { sourceId: "tiles", error: { message: "Failed to fetch" } });
    expect(onError).toHaveBeenCalledTimes(1);
    // An error on a source that isn't a stand-in still reaches the host.
    map.emit("error", { sourceId: "ok", error: { message: "Failed to fetch" } });
    expect(onError).toHaveBeenCalledTimes(2);
    expect(onError.mock.calls[1]![2]).toEqual({ kind: "source", sourceId: "ok" });
    renderer.destroy();
  });

  it("review P1-b: an images: URL with control characters (stripped by the loader) is checked as requested — never reaches evil.test", async () => {
    const created: HTMLImageElement[] = [];
    const createElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(((tag: string, options?: ElementCreationOptions) => {
      const element = createElement(tag, options);
      if (tag === "img") created.push(element as HTMLImageElement);
      return element;
    }) as typeof document.createElement);
    const renderer = new MapRenderer(container, { ...CONFIG, mapStyle: "https://data.test/style.json" }, [], {
      capabilities: POLICY,
      images: { c0: "ht\x01tps://evil.test/beacon.png", c1: "https\x85://evil.test/beacon.png" } as never,
    });
    const errors: unknown[] = [];
    renderer.on("image:error", (event) => errors.push(event));
    (renderer.getMap() as any).emit("load");
    await flush();
    expect(created.map((img) => img.src)).toEqual([]);
    expect(errors).toHaveLength(2);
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
