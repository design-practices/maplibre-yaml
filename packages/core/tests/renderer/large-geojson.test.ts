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

// The page's ceiling for a file read on the main thread, scaled down so a test file can reach it (ml-yor8).
vi.mock("../../src/renderer/large-geojson", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/renderer/large-geojson")>()),
  MAIN_THREAD_GEOJSON_BYTES: 5000,
}));

import { LayerManager } from "../../src/renderer/layer-manager";
import { propertyReads, readHints, reseat } from "../../src/formats/lib/geojson-tiler-layers";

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
  // A read without a size limit (tiling off, or a source that keeps the main thread) takes the text.
  const text = async () => chunks.join("");
  return { ok: status < 400, status, statusText: "", headers: new Headers(init.headers ?? {}), body, text } as unknown as Response;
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

/**
 * A map that keeps its sources and layers in order, as MapLibre does:
 * `getStyle()` serializes them, a layer goes below `before` (or on top).
 */
function orderedMap() {
  const sources = new Map<string, any>();
  const layers: any[] = [];
  const map = {
    addSource: vi.fn((id: string, spec: any) => {
      if (sources.has(id)) throw new Error(`There is already a source with ID "${id}".`);
      sources.set(id, { ...spec, setData: vi.fn() });
    }),
    getSource: vi.fn((id: string) => sources.get(id)),
    removeSource: vi.fn((id: string) => {
      if (layers.some((l) => l.source === id)) throw new Error(`Source "${id}" cannot be removed while layer is using it.`);
      sources.delete(id);
    }),
    addLayer: vi.fn((spec: any, before?: string) => {
      if (spec.source && !sources.has(spec.source)) throw new Error(`Source "${spec.source}" not found`);
      const at = before === undefined ? -1 : layers.findIndex((l) => l.id === before);
      if (at < 0) layers.push(structuredClone(spec));
      else layers.splice(at, 0, structuredClone(spec));
    }),
    getLayer: vi.fn((id: string) => layers.find((l) => l.id === id)),
    removeLayer: vi.fn((id: string) => layers.splice(layers.findIndex((l) => l.id === id), 1)),
    getLayersOrder: () => layers.map((l) => l.id),
    getStyle: () => ({
      sources: Object.fromEntries([...sources].map(([id, { setData: _, ...spec }]) => [id, spec])),
      layers: structuredClone(layers),
    }),
  };
  return { map, layers, sources };
}

/** What the tiler throws when its worker stops after it started (geojson-tiler.ts `TilerError`). */
const crash = (message = "Uncaught RangeError: Array buffer allocation failed") =>
  Object.assign(new Error(message), { name: "TilerError", code: "worker" });

describe("LayerManager: a tiler worker that stops after it started (ml-yor8)", () => {
  let callbacks: any;
  const fetchSpy = vi.fn();
  const LARGE = { threshold: 200, addProtocol: vi.fn(), version: "6.12.0" };
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    fetchSpy.mockReset();
    vi.stubGlobal("fetch", fetchSpy);
    callbacks = { onDataLoading: vi.fn(), onDataLoaded: vi.fn(), onDataError: vi.fn(), onLayerHint: vi.fn() };
    tiler.open = null;
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    warn.mockRestore();
  });

  /**
   * A tiler whose read settles as `outcome` says (an error with a worker's
   * code: its worker stopped); `stop()` makes its worker stop later;
   * `bytes` what it was handed. Its words are TiledFile's (geojson-tiler.test.ts).
   */
  function crashingTiler(outcome: { count: number } | Error, bytes = 1000) {
    let settle!: (error: Error) => void;
    const file = {
      bytes,
      crash: null as Error | null,
      crashed: new Promise<Error>((resolve) => (settle = resolve)),
      source: vi.fn(() => ({ type: "vector", tiles: ["mlym-geojson://f1/{z}/{x}/{y}"], tileSize: 512, maxzoom: 18 })),
      read: vi.fn(async (body: LargeResponse) => {
        body.done();
        if (outcome instanceof Error) {
          if (["worker", "internal"].includes((outcome as { code?: string }).code ?? "")) file.stop(outcome);
          throw outcome;
        }
        return outcome;
      }),
      rows: vi.fn(),
      dispose: vi.fn(),
      reseat,
      stop: (error: Error) => settle((file.crash = error)),
      stopped: (sourceId: string, url: string) => ({
        notice: `[maplibre-yaml] Source "${sourceId}": the worker tiling ${url} stopped (${file.crash!.message}), so the file is read on the page instead, as a small one is.`,
        tooLarge: new Error(`GeoJSON from ${url} is too large to read on the page (500 MB or more), and the worker that was tiling it stopped: ${file.crash!.message}`),
      }),
    };
    tiler.open = vi.fn(async () => file);
    return file;
  }

  async function drawn(map: any) {
    const manager = new LayerManager(map, callbacks, { largeGeoJSON: LARGE });
    manager.registerSources({ big: { type: "geojson", url: "/big.geojson" } });
    map.addSource("labels-src", { type: "vector", tiles: [] });
    map.addLayer({ id: "labels", type: "symbol", source: "labels-src" });
    await manager.addLayer({ id: "lots", type: "fill", source: "big", paint: { "fill-color": "#2a9d8f" } } as never, "labels");
    await manager.addLayer({ id: "outlines", type: "line", source: "big", filter: ["==", ["geometry-type"], "Polygon"] } as never, "labels");
    return manager;
  }

  it("stopped while it read: the file is read here once, the source and its layers back on a geojson source, in place; the console says why", async () => {
    const { map, layers, sources } = orderedMap();
    const file = crashingTiler(crash());
    fetchSpy.mockResolvedValueOnce(streamed(collection(40))).mockResolvedValueOnce(streamed(collection(40)));
    const manager = await drawn(map);
    await vi.waitFor(() => expect(callbacks.onDataLoaded).toHaveBeenCalledWith("big", 40));
    expect(sources.get("big").type).toBe("geojson");
    expect(sources.get("big").data.features).toHaveLength(40);
    // Each layer as it was — paint, filter — in its place, on the geojson source.
    expect(layers.map((l) => [l.id, l.source, l["source-layer"]])).toEqual([
      ["lots", "big", undefined],
      ["outlines", "big", undefined],
      ["labels", "labels-src", undefined],
    ]);
    expect(layers[0].paint).toEqual({ "fill-color": "#2a9d8f" });
    expect(layers[1].filter).toEqual(["==", ["geometry-type"], "Polygon"]);
    expect(file.dispose).toHaveBeenCalled();
    expect(manager.isTiled("big")).toBe(false);
    expect(manager.getSourceData("big")?.features).toHaveLength(40);
    expect(callbacks.onDataError).not.toHaveBeenCalled();
    expect(callbacks.onDataLoaded).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(tiler.open).toHaveBeenCalledTimes(1);
    const notices = warn.mock.calls.map(([m]) => String(m)).filter((m) => /stopped/.test(m));
    expect(notices).toEqual([
      '[maplibre-yaml] Source "big": the worker tiling /big.geojson stopped (Uncaught RangeError: Array buffer allocation failed), so the file is read on the page instead, as a small one is.',
    ]);
  });

  it("an error the worker threw (its own fault, not the file's) falls back the same way", async () => {
    const { map, sources } = orderedMap();
    crashingTiler(Object.assign(new Error("RangeError: Invalid array length"), { name: "TilerError", code: "internal" }));
    fetchSpy.mockResolvedValueOnce(streamed(collection(40))).mockResolvedValueOnce(streamed(collection(40)));
    await drawn(map);
    await vi.waitFor(() => expect(callbacks.onDataLoaded).toHaveBeenCalledWith("big", 40));
    expect(sources.get("big").type).toBe("geojson");
  });

  it("stopped on a file too large for the page: a data error that says so, nothing read again, the tiles stay (empty)", async () => {
    const { map, sources } = orderedMap();
    const file = crashingTiler(crash(), 6000);
    fetchSpy.mockResolvedValueOnce(streamed(collection(40)));
    const manager = await drawn(map);
    await vi.waitFor(() => expect(callbacks.onDataError).toHaveBeenCalled());
    expect(callbacks.onDataError.mock.calls[0][1].message).toBe(
      "GeoJSON from /big.geojson is too large to read on the page (500 MB or more), and the worker that was tiling it stopped: Uncaught RangeError: Array buffer allocation failed"
    );
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(sources.get("big").type).toBe("vector");
    expect(file.dispose).toHaveBeenCalled();
    expect(manager.failedSources().has("big")).toBe(true);
    expect(callbacks.onDataLoaded).not.toHaveBeenCalled();
  });

  it("a second read that reaches the page's limit stops there: the same data error", async () => {
    const { map, sources } = orderedMap();
    crashingTiler(crash());
    fetchSpy.mockResolvedValueOnce(streamed(collection(40))).mockResolvedValueOnce(streamed(collection(200)));
    await drawn(map);
    await vi.waitFor(() => expect(callbacks.onDataError).toHaveBeenCalled());
    expect(callbacks.onDataError.mock.calls[0][1].message).toMatch(/^GeoJSON from \/big\.geojson is too large to read on the page/);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(sources.get("big").type).toBe("vector");
  });

  it("stopped later, cutting a tile: read here then, the layers moved back", async () => {
    const { map, layers, sources } = orderedMap();
    const file = crashingTiler({ count: 40 });
    fetchSpy.mockResolvedValueOnce(streamed(collection(40))).mockResolvedValueOnce(streamed(collection(40)));
    const manager = await drawn(map);
    await vi.waitFor(() => expect(callbacks.onDataLoaded).toHaveBeenCalledWith("big", 40));
    expect(sources.get("big").type).toBe("vector");
    expect(layers.filter((l) => l.source === "big").map((l) => l["source-layer"])).toEqual(["_geojsonTileLayer", "_geojsonTileLayer"]);
    file.stop(crash("the tiler worker stopped"));
    await vi.waitFor(() => expect(sources.get("big").type).toBe("geojson"));
    expect(layers.map((l) => [l.id, l["source-layer"]])).toEqual([
      ["lots", undefined],
      ["outlines", undefined],
      ["labels", undefined],
    ]);
    expect(manager.isTiled("big")).toBe(false);
    expect(callbacks.onDataError).not.toHaveBeenCalled();
  });

  it("a worker stopping after its map was torn down changes nothing", async () => {
    const { map, sources } = orderedMap();
    const file = crashingTiler({ count: 40 });
    fetchSpy.mockResolvedValueOnce(streamed(collection(40)));
    const manager = await drawn(map);
    await vi.waitFor(() => expect(callbacks.onDataLoaded).toHaveBeenCalled());
    manager.destroy();
    file.stop(crash());
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(sources.get("big")?.type).not.toBe("geojson");
    expect(warn.mock.calls.some(([m]) => /stopped/.test(String(m)))).toBe(false);
  });
});

describe("LayerManager: a live url: edit across the size threshold (ml-yor8)", () => {
  let callbacks: any;
  const fetchSpy = vi.fn();
  const LARGE = { threshold: 200, addProtocol: vi.fn(), version: "6.12.0" };

  beforeEach(() => {
    fetchSpy.mockReset();
    vi.stubGlobal("fetch", fetchSpy);
    callbacks = { onDataLoading: vi.fn(), onDataLoaded: vi.fn(), onDataError: vi.fn() };
    tiler.open = null;
  });
  afterEach(() => vi.unstubAllGlobals());

  /** Each tiler opened, in order: f1, f2, … — reads its body to the end. */
  function files() {
    const opened: any[] = [];
    tiler.open = vi.fn(async () => {
      const n = opened.length + 1;
      const file = {
        bytes: 0,
        crashed: new Promise(() => undefined),
        source: vi.fn(() => ({ type: "vector", tiles: [`mlym-geojson://f${n}/{z}/{x}/{y}`], tileSize: 512, maxzoom: 18 })),
        read: vi.fn(async (body: LargeResponse) => {
          try {
            for (;;) if ((await body.reader.read()).done) break;
            return { count: 50, bbox: [[0, 0], [49, 49]] };
          } finally {
            body.done();
          }
        }),
        rows: vi.fn(),
        dispose: vi.fn(),
        reseat,
      };
      opened.push(file);
      return file;
    });
    return opened;
  }

  it("a small geojson source pointed at a large file is drawn from tiles: the source swapped, its layers moved onto them, nothing set on the main thread", async () => {
    const { map, layers, sources } = orderedMap();
    const opened = files();
    fetchSpy.mockResolvedValueOnce(streamed(collection(1))).mockResolvedValueOnce(streamed(collection(50)));
    const manager = new LayerManager(map, callbacks, { largeGeoJSON: LARGE, namedSourcesNeedingIds: new Set(["big"]) });
    manager.registerSources({ big: { type: "geojson", url: "/small.geojson" } });
    await manager.addLayer({ id: "lots", type: "fill", source: "big" } as never);
    await vi.waitFor(() => expect(callbacks.onDataLoaded).toHaveBeenCalledWith("big", 1));
    expect(sources.get("big").type).toBe("geojson");
    const small = sources.get("big");
    expect(tiler.open).not.toHaveBeenCalled();

    expect(await manager.setSourceUrl("big", { type: "geojson", url: "/large.geojson" })).toBe(true);
    await vi.waitFor(() => expect(callbacks.onDataLoaded).toHaveBeenCalledWith("lots", 50));
    expect(sources.get("big")).toMatchObject({ type: "vector", tiles: ["mlym-geojson://f1/{z}/{x}/{y}"] });
    expect(layers.map((l) => [l.id, l.source, l["source-layer"]])).toEqual([["lots", "big", "_geojsonTileLayer"]]);
    expect(small.setData).not.toHaveBeenCalled();
    expect(manager.isTiled("big")).toBe(true);
    expect(manager.getSourceData("big")).toBeUndefined();
    expect(manager.getSourceExtent("big")).toEqual([[0, 0], [49, 49]]);
    // The source's feature ids carry over to the worker's tiles.
    expect(opened[0].read.mock.calls[0][2]).toEqual({ generateId: true });
  });

  it("a tiled source pointed back at a small file is rebuilt as a geojson source: its worker ends, its tiles go with it", async () => {
    const { map, layers, sources } = orderedMap();
    const opened = files();
    fetchSpy
      .mockResolvedValueOnce(streamed(collection(50)))
      .mockResolvedValueOnce(streamed(collection(1)))
      .mockResolvedValueOnce(streamed(collection(50)));
    const manager = new LayerManager(map, callbacks, { largeGeoJSON: LARGE });
    manager.registerSources({ big: { type: "geojson", url: "/large.geojson" } });
    await manager.addLayer({ id: "lots", type: "fill", source: "big" } as never);
    await vi.waitFor(() => expect(callbacks.onDataLoaded).toHaveBeenCalledWith("big", 50));
    expect(sources.get("big").type).toBe("vector");

    // As the update applies it: no setter on a tiled source, so the source and its layers are rebuilt.
    const small = { type: "geojson", url: "/small.geojson" };
    expect(await manager.setSourceUrl("big", small)).toBe(false);
    manager.replaceSource("big", small);
    await manager.replaceLayer({ id: "lots", type: "fill", source: "big" } as never, undefined, { awaitData: false });
    await vi.waitFor(() => expect(callbacks.onDataLoaded).toHaveBeenCalledWith("big", 1));
    expect(opened[0].dispose).toHaveBeenCalled();
    expect(sources.get("big").type).toBe("geojson");
    expect(layers.map((l) => [l.id, l["source-layer"]])).toEqual([["lots", undefined]]);
    expect(manager.isTiled("big")).toBe(false);

    // And large again, in place: a new worker, new tile URLs (none of the old file's).
    expect(await manager.setSourceUrl("big", { type: "geojson", url: "/large2.geojson" })).toBe(true);
    await vi.waitFor(() => expect(sources.get("big").type).toBe("vector"));
    expect(sources.get("big").tiles).toEqual(["mlym-geojson://f2/{z}/{x}/{y}"]);
    expect(layers.map((l) => [l.id, l["source-layer"]])).toEqual([["lots", "_geojsonTileLayer"]]);
    expect(opened).toHaveLength(2);
    expect(opened[1].dispose).not.toHaveBeenCalled();
  });

  it('with the page\'s opt-out (largeGeoJSON: "main"), the edit is set in place on the main thread, as before', async () => {
    const { map, sources } = orderedMap();
    files();
    fetchSpy.mockResolvedValueOnce(streamed(collection(1))).mockResolvedValueOnce(streamed(collection(50)));
    const manager = new LayerManager(map, callbacks, {});
    manager.registerSources({ big: { type: "geojson", url: "/small.geojson" } });
    await manager.addLayer({ id: "lots", type: "fill", source: "big" } as never);
    expect(await manager.setSourceUrl("big", { type: "geojson", url: "/large.geojson" })).toBe(true);
    await vi.waitFor(() => expect(sources.get("big").setData).toHaveBeenCalled());
    expect(sources.get("big").setData.mock.calls[0][0].features).toHaveLength(50);
    expect(sources.get("big").type).toBe("geojson");
    expect(tiler.open).not.toHaveBeenCalled();
  });

  it("a disqualified source (cluster) pointed at a large file stays on the main thread", async () => {
    const { map, sources } = orderedMap();
    files();
    fetchSpy.mockResolvedValueOnce(streamed(collection(1))).mockResolvedValueOnce(streamed(collection(50)));
    const manager = new LayerManager(map, callbacks, { largeGeoJSON: LARGE });
    manager.registerSources({ c: { type: "geojson", url: "/small.geojson", cluster: true } });
    await manager.addLayer({ id: "dots", type: "circle", source: "c" } as never);
    expect(await manager.setSourceUrl("c", { type: "geojson", url: "/large.geojson", cluster: true })).toBe(true);
    await vi.waitFor(() => expect(sources.get("c").setData).toHaveBeenCalled());
    expect(sources.get("c").type).toBe("geojson");
    expect(tiler.open).not.toHaveBeenCalled();
  });

  it("the map torn down while an edit's large file streams: its worker ends, nothing reported", async () => {
    const { map, sources } = orderedMap();
    const opened = files();
    const { impl, signals } = abortableFetch(collection(50).slice(0, 20));
    let calls = 0;
    vi.stubGlobal("fetch", (url: string, init: { signal?: AbortSignal }) =>
      calls++ === 0 ? Promise.resolve(streamed(collection(1))) : impl(url, init)
    );
    const manager = new LayerManager(map, callbacks, { largeGeoJSON: LARGE });
    manager.registerSources({ big: { type: "geojson", url: "/small.geojson" } });
    await manager.addLayer({ id: "lots", type: "fill", source: "big" } as never);
    await manager.setSourceUrl("big", { type: "geojson", url: "/large.geojson" });
    await vi.waitFor(() => expect(sources.get("big").type).toBe("vector"));
    manager.destroy();
    expect(opened[0].dispose).toHaveBeenCalled();
    await vi.waitFor(() => expect(signals[0]!.aborted).toBe(true));
    expect(callbacks.onDataError).not.toHaveBeenCalled();
  });
});

describe("Nested and null property values on a tiled source (ml-yor8)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("propertyReads: the feature properties a layer's expressions read, not an object's members", () => {
    const reads = propertyReads({
      filter: ["all", ["has", "flag"], ["!has", "gone"], ["==", ["get", "district", ["get", "Zoning"]], "R6"]],
      paint: {
        "fill-color": ["match", ["at", 0, ["get", "overlays"]], 1, "red", "blue"],
        "fill-opacity": { property: "Ratio", stops: [[0, 0], [1, 1]] },
      },
      layout: { visibility: "visible" },
    });
    expect([...reads.get].sort()).toEqual(["Ratio", "Zoning", "overlays"]);
    expect([...reads.has].sort()).toEqual(["flag", "gone"]);
  });

  it("a layer reading a nested value, or testing has on a null one, is told once; the rest aren't", async () => {
    const { map } = orderedMap();
    const callbacks = { onDataLoading: vi.fn(), onDataLoaded: vi.fn(), onDataError: vi.fn(), onLayerHint: vi.fn() };
    const file = {
      bytes: 0,
      crashed: new Promise(() => undefined),
      source: vi.fn(() => ({ type: "vector", tiles: ["mlym-geojson://f1/{z}/{x}/{y}"], tileSize: 512, maxzoom: 18 })),
      read: vi.fn(async (body: LargeResponse) => {
        body.done();
        // Its layers are on the map before the file is read.
        await new Promise((r) => setTimeout(r, 5));
        return { count: 50 };
      }),
      kinds: vi.fn(async (fields: string[]) => Object.fromEntries(fields.map((f) => [f, { nested: f === "Zoning", nulls: f === "flag" }]))),
      // As TiledFile words them: the chunk's readHints over the worker's kinds.
      hints: (sourceId: string, layers: never[]) => readHints(sourceId, layers, (fields) => file.kinds(fields)),
      rows: vi.fn(),
      dispose: vi.fn(),
      reseat,
    };
    tiler.open = vi.fn(async () => file);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(streamed(collection(50))));
    const manager = new LayerManager(map, callbacks, { largeGeoJSON: { threshold: 200, addProtocol: vi.fn(), version: "6.12.0" } });
    manager.registerSources({ big: { type: "geojson", url: "/big.geojson" } });
    await manager.addLayer({
      id: "zoned",
      type: "fill",
      source: "big",
      paint: { "fill-color": ["match", ["get", "district", ["get", "Zoning"]], "R6", "red", "blue"] },
    } as never);
    await manager.addLayer({ id: "flagged", type: "line", source: "big", filter: ["has", "flag"] } as never);
    await manager.addLayer({ id: "plain", type: "line", source: "big", paint: { "line-width": ["get", "LandUse"] } } as never);
    await vi.waitFor(() => expect(callbacks.onLayerHint).toHaveBeenCalledTimes(2));
    expect(file.kinds).toHaveBeenCalledTimes(1);
    expect([...file.kinds.mock.calls[0]![0]].sort()).toEqual(["LandUse", "Zoning", "flag"]);
    const [[zoned, nested], [flagged, nulls]] = callbacks.onLayerHint.mock.calls as [string, string][];
    expect(zoned).toBe("zoned");
    expect(nested).toMatch(/^Layer `zoned` reads `Zoning`, which hold objects or arrays in source `big`/);
    expect(nested).toMatch(/largeGeoJSON: "main"/);
    expect(flagged).toBe("flagged");
    expect(nulls).toMatch(/^Layer `flagged` tests `has` on `flag`, which are null in some features of source `big`/);
  });
});
