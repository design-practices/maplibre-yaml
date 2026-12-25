/**
 * Large GeoJSON (ml-37r.18 U9, U11–U13): which sources may be tiled, the
 * host's setting, the fetch that stops parsing at the threshold, and the
 * layer manager's two outcomes — a `vector` source of the worker's tiles
 * (its layers on `_geojsonTileLayer`, its count and bounds from the worker)
 * or, when the page has no tiler, the file parsed here as before.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { keepsGeoJSON, largeGeoJSONDefault, largeGeoJSONThreshold, lineGradientSources, LARGE_GEOJSON_BYTES } from "../../src/renderer/large-geojson";
import { DataFetcher, isLargeResponse, type LargeResponse } from "../../src/data/data-fetcher";

const tiler = vi.hoisted(() => ({ open: null as null | ((addProtocol: unknown) => Promise<unknown>) }));
vi.mock("../../src/formats/lib/geojson-tiler", () => ({
  // A format chunk with no failure wording of its own (the seam reads the export).
  describeFailure: undefined,
  openTiler: (addProtocol: unknown) => (tiler.open ? tiler.open(addProtocol) : Promise.resolve(null)),
}));

import { LayerManager } from "../../src/renderer/layer-manager";

const enc = new TextEncoder();

/** A Response whose body arrives in `chunks`. */
function streamed(chunks: string[], init: { status?: number; headers?: Record<string, string> } = {}) {
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (i < chunks.length) controller.enqueue(enc.encode(chunks[i++]!));
      else controller.close();
    },
  });
  const status = init.status ?? 200;
  return { ok: status < 400, status, statusText: "", headers: new Headers(init.headers ?? {}), body } as unknown as Response;
}

const feature = (i: number) => JSON.stringify({ type: "Feature", properties: { i }, geometry: { type: "Point", coordinates: [i, i] } });
const collection = (n: number) => [`{"type":"FeatureCollection","features":[`, ...Array.from({ length: n }, (_, i) => (i ? "," : "") + feature(i)), "]}"];

describe("keepsGeoJSON: what a vector source can't stand in for", () => {
  const url = { type: "geojson", url: "/big.geojson" };
  it.each([
    ["cluster", { cluster: true }],
    ["clusterRadius", { clusterRadius: 40 }],
    ["clusterProperties", { clusterProperties: { sum: ["+", ["get", "n"]] } }],
    ["lineMetrics", { lineMetrics: true }],
    ["refresh", { refresh: { refreshInterval: 1000 } }],
    ["refreshInterval", { refreshInterval: 1000 }],
    ["updateStrategy", { updateStrategy: "merge" }],
    ["stream", { stream: { type: "sse", url: "/sse" } }],
    ["inline data", { data: { type: "FeatureCollection", features: [] } }],
    ["prefetchedData", { prefetchedData: { type: "FeatureCollection", features: [] } }],
    ["a FlatGeobuf file", { url: "/big.fgb" }],
    ["GeoParquet", { url: "/big.parquet" }],
    ["a time key in the URL", { url: "/big-{year}.geojson" }],
  ])("%s keeps the geojson source", (_name, extra) => {
    expect(keepsGeoJSON({ ...url, ...extra }, false)).toBe(true);
  });

  it("a line-gradient layer over it keeps it", () => {
    expect(keepsGeoJSON(url, true)).toBe(true);
    expect(lineGradientSources([{ source: "a", paint: { "line-gradient": ["get", "x"] } }, { source: "b", paint: {} }])).toEqual(new Set(["a"]));
  });

  it("a plain url: source may be tiled; cluster: false doesn't count", () => {
    expect(keepsGeoJSON(url, false)).toBe(false);
    expect(keepsGeoJSON({ ...url, cluster: false, generateId: true, promoteId: "id", maxzoom: 14, attribution: "x" }, false)).toBe(false);
  });
});

describe("largeGeoJSONThreshold: the host's setting", () => {
  afterEach(() => {
    largeGeoJSONDefault.option = undefined;
  });

  it("16 MB from maplibre-gl 4 on; nothing on 3 (no promise-form addProtocol)", () => {
    expect(LARGE_GEOJSON_BYTES).toBe(16_000_000);
    expect(largeGeoJSONThreshold(undefined, "4.7.1")).toBe(16_000_000);
    expect(largeGeoJSONThreshold(undefined, "6.23.1")).toBe(16_000_000);
    expect(largeGeoJSONThreshold(undefined, "3.6.2")).toBeUndefined();
    expect(largeGeoJSONThreshold(undefined, undefined)).toBeUndefined();
  });

  it("the renderer option wins over the page's; main turns tiling off", () => {
    largeGeoJSONDefault.option = { threshold: 1000 };
    expect(largeGeoJSONThreshold(undefined, "5.24.1")).toBe(1000);
    expect(largeGeoJSONThreshold("main", "5.24.1")).toBeUndefined();
    expect(largeGeoJSONThreshold({ mode: "tile", threshold: 50 }, "5.24.1")).toBe(50);
    largeGeoJSONDefault.option = "main";
    expect(largeGeoJSONThreshold(undefined, "6.12.0")).toBeUndefined();
    expect(largeGeoJSONThreshold("tile", "6.12.0")).toBe(16_000_000);
  });
});

describe("DataFetcher.fetchOrStream", () => {
  const fetchSpy = vi.fn();
  beforeEach(() => {
    fetchSpy.mockReset();
    vi.stubGlobal("fetch", fetchSpy);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("below the limit: parsed and cached exactly as fetch() does", async () => {
    fetchSpy.mockResolvedValueOnce(streamed(collection(3)));
    const fetcher = new DataFetcher();
    const result = await fetcher.fetchOrStream("/a.geojson", {}, 1_000_000);
    expect(isLargeResponse(result)).toBe(false);
    expect((result as { featureCount: number }).featureCount).toBe(3);
    // Cached: a second load makes no request.
    expect((await fetcher.fetch("/a.geojson")).fromCache).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("at the limit: the body is handed over unparsed, nothing cached; readRest() parses it as fetch() would", async () => {
    const chunks = collection(50);
    fetchSpy.mockResolvedValueOnce(streamed(chunks));
    const fetcher = new DataFetcher();
    const result = (await fetcher.fetchOrStream("/b.geojson", {}, 200)) as LargeResponse;
    expect(isLargeResponse(result)).toBe(true);
    const headBytes = result.head.reduce((n, c) => n + c.length, 0);
    expect(headBytes).toBeGreaterThanOrEqual(200);
    expect(headBytes).toBeLessThan(chunks.join("").length);
    expect(fetcher.getCacheStats().size).toBe(0);
    const data = await result.readRest();
    expect(data.features).toHaveLength(50);
    expect(fetcher.getCacheStats().size).toBe(1);
  });

  it("a body that doesn't start with an object is read and refused as today, past the limit too", async () => {
    const csv = ["name,lat,lon\n", ...Array.from({ length: 50 }, (_, i) => `p${i},1,2\n`)];
    fetchSpy.mockResolvedValueOnce(streamed(csv));
    await expect(new DataFetcher().fetchOrStream("/c.csv", {}, 100)).rejects.toThrow("CSV data from /c.csv is not supported");
  });

  it("a byte-order mark before the object still hands it over", async () => {
    fetchSpy.mockResolvedValueOnce(streamed(["﻿", ...collection(20)]));
    expect(isLargeResponse(await new DataFetcher().fetchOrStream("/d.geojson", {}, 100))).toBe(true);
  });

  it("HTTP errors are the same errors", async () => {
    fetchSpy.mockResolvedValue(streamed([], { status: 404 }));
    await expect(new DataFetcher({ retry: { enabled: false } as never }).fetchOrStream("/e.geojson", {}, 100)).rejects.toThrow(
      "HTTP 404:  for /e.geojson"
    );
  });
});

describe("LayerManager: a GeoJSON url: past the threshold", () => {
  let map: any;
  let callbacks: any;
  const fetchSpy = vi.fn();

  const LARGE = { threshold: 200, addProtocol: vi.fn(), version: "6.12.0" };

  beforeEach(() => {
    fetchSpy.mockReset();
    vi.stubGlobal("fetch", fetchSpy);
    const sources = new Map<string, any>();
    map = {
      addSource: vi.fn((id: string, spec: any) => sources.set(id, { ...spec, setData: vi.fn() })),
      getSource: vi.fn((id: string) => sources.get(id)),
      addLayer: vi.fn(),
      getLayer: vi.fn(),
      removeLayer: vi.fn(),
      removeSource: vi.fn((id: string) => sources.delete(id)),
      getStyle: () => ({ sources: {}, layers: [] }),
    };
    callbacks = { onDataLoading: vi.fn(), onDataLoaded: vi.fn(), onDataError: vi.fn() };
    tiler.open = null;
  });
  afterEach(() => vi.unstubAllGlobals());

  function fakeTiler(facts: { count: number; bbox?: [[number, number], [number, number]] } | Error) {
    const file = {
      tiles: "mlym-geojson://f1/{z}/{x}/{y}",
      source: vi.fn((config: any, ids: any) => ({ type: "vector", tiles: ["mlym-geojson://f1/{z}/{x}/{y}"], tileSize: 512, maxzoom: config.maxzoom ?? 18, ...(ids.promoteId ? { promoteId: ids.promoteId } : {}) })),
      read: vi.fn(async (body: LargeResponse, _config: unknown, ids: unknown) => {
        file.ids = ids;
        body.done();
        if (facts instanceof Error) throw facts;
        return facts;
      }),
      rows: vi.fn(async (names: string[]) => ({ type: "FeatureCollection", features: [{ type: "Feature", properties: { [names[0]!]: 1 }, geometry: null }] })),
      dispose: vi.fn(),
      ids: undefined as unknown,
    };
    tiler.open = vi.fn(async () => file);
    return file;
  }

  it("draws the worker's tiles: a vector source, its layers on _geojsonTileLayer, count and bounds from the worker", async () => {
    const file = fakeTiler({ count: 50, bbox: [[0, 0], [49, 49]] });
    fetchSpy.mockResolvedValueOnce(streamed(collection(50)));
    const manager = new LayerManager(map, callbacks, { largeGeoJSON: LARGE, namedSourcesNeedingIds: new Set(["big"]) });
    manager.registerSources({ big: { type: "geojson", url: "/big.geojson", maxzoom: 14 } });
    // The layer waits for the source to be placed, then names the tiles' layer.
    await manager.addLayer({ id: "lots", type: "fill", source: "big" } as never);
    expect(map.addSource).toHaveBeenCalledWith("big", expect.objectContaining({ type: "vector", tileSize: 512, maxzoom: 14 }));
    expect(map.addLayer).toHaveBeenCalledWith(expect.objectContaining({ id: "lots", source: "big", "source-layer": "_geojsonTileLayer" }), undefined);
    await vi.waitFor(() => expect(callbacks.onDataLoaded).toHaveBeenCalledWith("big", 50));
    // A highlighted layer over it: geojson-vt numbers the features, as MapLibre's geojson source does.
    expect(file.ids).toEqual({ generateId: true });
    expect(manager.getSourceData("big")).toBeUndefined();
    expect(manager.getSourceExtent("big")).toEqual([[0, 0], [49, 49]]);
    expect(manager.readsByView("big")).toBe(true);
    expect((await manager.wholeColumns("big", ["v"]))?.features).toHaveLength(1);
    // A url: edit rebuilds it (its next file is sized anew); removing it ends its worker.
    expect(await manager.setSourceUrl("big", { type: "geojson", url: "/other.geojson" })).toBe(false);
    manager.removeLayer("lots");
    manager.removeSource("big");
    expect(file.dispose).toHaveBeenCalled();
  });

  it("no tiler on the page: the file is parsed here and drawn from a geojson source, as before", async () => {
    tiler.open = vi.fn(async () => null);
    fetchSpy.mockResolvedValueOnce(streamed(collection(50)));
    const manager = new LayerManager(map, callbacks, { largeGeoJSON: LARGE });
    manager.registerSources({ big: { type: "geojson", url: "/big.geojson" } });
    await manager.addLayer({ id: "lots", type: "fill", source: "big" } as never);
    await vi.waitFor(() => expect(callbacks.onDataLoaded).toHaveBeenCalledWith("big", 50));
    const [, spec] = map.addSource.mock.calls.find(([id]: [string]) => id === "big");
    expect(spec.type).toBe("geojson");
    expect(spec.data.features).toHaveLength(50);
    expect(map.addLayer.mock.calls[0][0]["source-layer"]).toBeUndefined();
  });

  it("a small file: a geojson source with its data, as before", async () => {
    fakeTiler({ count: 0 });
    fetchSpy.mockResolvedValueOnce(streamed(collection(1)));
    const manager = new LayerManager(map, callbacks, { largeGeoJSON: LARGE });
    await manager.addLayer({ id: "dot", type: "circle", source: { type: "geojson", url: "/small.geojson" } } as never);
    expect(map.addSource).toHaveBeenCalledWith("dot-source", expect.objectContaining({ type: "geojson" }));
    expect(callbacks.onDataLoaded).toHaveBeenCalledWith("dot", 1);
    expect(tiler.open).not.toHaveBeenCalled();
  });

  it("a worker's read failure is the source's data error, the tiles stay (empty)", async () => {
    fakeTiler(Object.assign(new Error("Invalid JSON response from /big.geojson"), { url: "/big.geojson" }));
    fetchSpy.mockResolvedValueOnce(streamed(collection(50)));
    const manager = new LayerManager(map, callbacks, { largeGeoJSON: LARGE });
    await manager.addLayer({ id: "lots", type: "fill", source: { type: "geojson", url: "/big.geojson" } } as never);
    expect(callbacks.onDataError).toHaveBeenCalledWith("lots", expect.objectContaining({ message: "Invalid JSON response from /big.geojson" }));
    expect(map.addSource).toHaveBeenCalledWith("lots-source", expect.objectContaining({ type: "vector" }));
    expect(manager.failedSources().has("lots-source")).toBe(true);
  });

  it("a disqualified source keeps today's path: added at once, before its data", async () => {
    fetchSpy.mockResolvedValueOnce(streamed(collection(50)));
    const manager = new LayerManager(map, callbacks, { largeGeoJSON: LARGE });
    manager.registerSources({ c: { type: "geojson", url: "/big.geojson", cluster: true } });
    expect(map.addSource).toHaveBeenCalledWith("c", expect.objectContaining({ type: "geojson", cluster: true }));
  });
});

/**
 * A fetch Response the way the browser's behaves under its signal: `chunks`
 * arrive, then the body stalls until the request is aborted, which errors
 * it (and a fetch not yet answered rejects) with an AbortError.
 */
function abortableFetch(chunks: string[], { stall = true } = {}) {
  const signals: AbortSignal[] = [];
  const impl = vi.fn((_url: string, init?: { signal?: AbortSignal }) => {
    const signal = init!.signal!;
    signals.push(signal);
    const aborted = () => new DOMException("The operation was aborted.", "AbortError");
    if (signal.aborted) return Promise.reject(aborted());
    let i = 0;
    let stop: () => void = () => undefined;
    const stopped = new Promise<void>((resolve) => (stop = resolve));
    const body = new ReadableStream<Uint8Array>({
      // As a browser's fetch: an abort errors the body at once, wherever its reader is.
      start(controller) {
        signal.addEventListener("abort", () => {
          controller.error(aborted());
          stop();
        });
      },
      pull(controller) {
        if (i < chunks.length) return controller.enqueue(enc.encode(chunks[i++]!));
        if (!stall) return controller.close();
        return stopped;
      },
    });
    return Promise.resolve({ ok: true, status: 200, statusText: "", headers: new Headers(), body } as unknown as Response);
  });
  return { impl, signals };
}

describe("DataFetcher.fetchOrStream: aborts and retries (ml-r89)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("a caller's abort while the head downloads rejects, with no retry", async () => {
    const { impl, signals } = abortableFetch(collection(1).slice(0, 1));
    vi.stubGlobal("fetch", impl);
    const fetcher = new DataFetcher({ retry: { enabled: true, maxRetries: 3, initialDelay: 1, maxDelay: 2 } as never });
    const caller = new AbortController();
    const load = fetcher.fetchOrStream("/big.geojson", { signal: caller.signal }, 1_000_000);
    await vi.waitFor(() => expect(signals).toHaveLength(1));
    caller.abort();
    await expect(load).rejects.toThrow(/abort/i);
    expect(impl).toHaveBeenCalledTimes(1);
  });

  it("a timeout while the head downloads still retries", async () => {
    let calls = 0;
    const stalled = abortableFetch(collection(1).slice(0, 1));
    const whole = abortableFetch(collection(3), { stall: false });
    vi.stubGlobal("fetch", (url: string, init: { signal?: AbortSignal }) => (calls++ === 0 ? stalled.impl(url, init) : whole.impl(url, init)));
    const fetcher = new DataFetcher({ timeout: 30, retry: { enabled: true, maxRetries: 2, initialDelay: 1, maxDelay: 2 } as never });
    const result = await fetcher.fetchOrStream("/big.geojson", {}, 1_000_000);
    expect(calls).toBe(2);
    expect((result as { featureCount: number }).featureCount).toBe(3);
  });
});

describe("LayerManager: a large GeoJSON's read and the map's teardown (ml-r89) and live policy", () => {
  let map: any;
  let callbacks: any;
  const LARGE = { threshold: 200, addProtocol: vi.fn(), version: "6.12.0" };

  beforeEach(() => {
    const sources = new Map<string, any>();
    map = {
      addSource: vi.fn((id: string, spec: any) => sources.set(id, { ...spec, setData: vi.fn() })),
      getSource: vi.fn((id: string) => sources.get(id)),
      addLayer: vi.fn(),
      getLayer: vi.fn(),
      removeLayer: vi.fn(),
      removeSource: vi.fn((id: string) => sources.delete(id)),
      getStyle: () => ({ sources: {}, layers: [] }),
    };
    callbacks = { onDataLoading: vi.fn(), onDataLoaded: vi.fn(), onDataError: vi.fn(), onSourceError: vi.fn() };
    tiler.open = null;
  });
  afterEach(() => vi.unstubAllGlobals());

  /** A tiler whose read streams the body to its end, as the real one does. */
  function streamingTiler() {
    const file = {
      source: vi.fn(() => ({ type: "vector", tiles: ["mlym-geojson://f1/{z}/{x}/{y}"], tileSize: 512, maxzoom: 18 })),
      read: vi.fn(async (body: LargeResponse) => {
        try {
          for (;;) if ((await body.reader.read()).done) break;
          return { count: 50 };
        } finally {
          body.done();
        }
      }),
      rows: vi.fn(),
      dispose: vi.fn(),
    };
    tiler.open = vi.fn(async () => file);
    return file;
  }

  it("destroy while the head downloads aborts the download; its layer is never added, nothing is reported", async () => {
    streamingTiler();
    const { impl, signals } = abortableFetch(collection(1).slice(0, 1));
    vi.stubGlobal("fetch", impl);
    const manager = new LayerManager(map, callbacks, { largeGeoJSON: LARGE });
    manager.registerSources({ big: { type: "geojson", url: "/big.geojson" } });
    const adding = manager.addLayer({ id: "lots", type: "fill", source: "big" } as never);
    await vi.waitFor(() => expect(signals).toHaveLength(1));
    manager.destroy();
    await vi.waitFor(() => expect(signals[0]!.aborted).toBe(true));
    await expect(adding).resolves.toBeUndefined();
    expect(impl).toHaveBeenCalledTimes(1);
    expect(map.addSource).not.toHaveBeenCalled();
    expect(map.addLayer).not.toHaveBeenCalled();
    expect(callbacks.onDataError).not.toHaveBeenCalled();
    expect(tiler.open).not.toHaveBeenCalled();
  });

  it("destroy while the worker reads the file: its download is aborted and its tiler disposed, nothing more reported", async () => {
    const file = streamingTiler();
    const { impl, signals } = abortableFetch(collection(50).slice(0, 30));
    vi.stubGlobal("fetch", impl);
    const manager = new LayerManager(map, callbacks, { largeGeoJSON: LARGE });
    manager.registerSources({ big: { type: "geojson", url: "/big.geojson" } });
    await manager.addLayer({ id: "lots", type: "fill", source: "big" } as never);
    expect(map.addSource).toHaveBeenCalledWith("big", expect.objectContaining({ type: "vector" }));
    await vi.waitFor(() => expect(file.read).toHaveBeenCalled());
    manager.destroy();
    expect(file.dispose).toHaveBeenCalled();
    await vi.waitFor(() => expect(signals[0]!.aborted).toBe(true));
    await expect(file.read.mock.results[0]!.value).rejects.toThrow(/abort/i);
    expect(callbacks.onDataError).not.toHaveBeenCalled();
    expect(callbacks.onDataLoaded).not.toHaveBeenCalled();
  });

  it("a layer waiting on its source's placement is not added once the map is torn down", async () => {
    // A download that ignores its signal: it lands after the teardown.
    let answer!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))));
    const manager = new LayerManager(map, callbacks, { largeGeoJSON: LARGE });
    manager.registerSources({ big: { type: "geojson", url: "/big.geojson" } });
    const adding = manager.addLayer({ id: "lots", type: "fill", source: "big" } as never);
    await vi.waitFor(() => expect(answer).toBeTypeOf("function"));
    manager.destroy();
    answer(streamed(collection(1)));
    await expect(adding).resolves.toBeUndefined();
    expect(map.addSource).not.toHaveBeenCalled();
    expect(map.addLayer).not.toHaveBeenCalled();
    expect(callbacks.onDataLoaded).not.toHaveBeenCalled();
  });

  it("a prefetched large body for a source parsed here is cancelled, not read, when the map is torn down first", async () => {
    let answer!: (body: LargeResponse) => void;
    const body = { large: true, url: "/big.geojson", head: [], reader: {}, readRest: vi.fn(), done: vi.fn(), cancel: vi.fn() } as unknown as LargeResponse;
    const pending = new Promise<LargeResponse>((resolve) => (answer = resolve));
    const manager = new LayerManager(map, callbacks, { largeGeoJSON: LARGE, pending: { big: pending } });
    // cluster: keeps the geojson source, so the body would be parsed on the main thread.
    manager.registerSources({ big: { type: "geojson", url: "/big.geojson", cluster: true } });
    manager.destroy();
    answer(body);
    await vi.waitFor(() => expect(body.cancel).toHaveBeenCalled());
    expect(body.readRest).not.toHaveBeenCalled();
    expect(callbacks.onDataLoaded).not.toHaveBeenCalled();
    expect(callbacks.onDataError).not.toHaveBeenCalled();
  });

  it("allowedOrigins is read as it is now: a large file the policy no longer allows is never requested, nor tiled", async () => {
    streamingTiler();
    const { impl } = abortableFetch(collection(50), { stall: false });
    vi.stubGlobal("fetch", impl);
    let origins = ["https://data.example.com"];
    const policy = {
      trust: "untrusted" as const,
      get allowedOrigins() {
        return origins;
      },
    };
    const manager = new LayerManager(map, callbacks, { largeGeoJSON: LARGE, capabilities: policy });
    manager.registerSources({ big: { type: "geojson", url: "https://data.example.com/big.geojson" } });
    await manager.addLayer({ id: "lots", type: "fill", source: "big" } as never);
    await vi.waitFor(() => expect(callbacks.onDataLoaded).toHaveBeenCalledWith("big", 50));
    expect(impl).toHaveBeenCalledTimes(1);
    expect(tiler.open).toHaveBeenCalledTimes(1);

    // The host narrows the policy while the map runs; the source is rebuilt (a url: edit).
    origins = ["https://other.example.com"];
    manager.removeLayer("lots");
    manager.removeSource("big");
    manager.registerSources({ big: { type: "geojson", url: "https://data.example.com/big.geojson" } });
    await manager.addLayer({ id: "lots", type: "fill", source: "big" } as never);
    expect(impl).toHaveBeenCalledTimes(1);
    expect(tiler.open).toHaveBeenCalledTimes(1);
    expect(callbacks.onSourceError).toHaveBeenCalledWith("big", expect.objectContaining({ name: "OriginRefused" }));
    expect(map.getSource("big")?.type).not.toBe("vector");
  });
});
