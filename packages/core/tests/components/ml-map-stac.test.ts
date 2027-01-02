/**
 * @file `<ml-map>` resolves `stac:` sources before building the map (STAC sources, U3; R13, R15, R17)
 * @module @maplibre-yaml/core/tests/components
 *
 * @description
 * The renderer is constructed only once every `stac:` source — named and
 * inline — is resolved, with the resolved document (url set, stac gone) and
 * the catalog extents as `prefetchedExtents`, so `fitTo` frames the map
 * before any data. A source that doesn't resolve is a per-source notice in
 * the usual voice, the map is built without it, and `reload()` resolves it
 * again; `update()` with a changed `stac` re-resolves. The renderer is a
 * double (as in ml-map-update.test.ts); the catalog is the fixture tree
 * under docs/public/gallery-assets/stac, served by a `fetch` stub.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

vi.mock("maplibre-gl", () => {
  const Map = vi.fn(() => ({ on: vi.fn(), off: vi.fn(), remove: vi.fn() }));
  return { default: { Map }, Map };
});

let hintsOn = true;
vi.mock("../../src/components/author-hints", () => ({
  showAuthorHints: () => hintsOn,
  authorHintsDecision: () => ({ show: hintsOn, reason: "test" }),
}));

interface FakeRenderer {
  config: any;
  layers: any[];
  options: any;
  sources: any;
  handlers: Map<string, Array<(payload?: any) => void>>;
  update: ReturnType<typeof vi.fn>;
  destroy: ReturnType<typeof vi.fn>;
  failedSources: ReturnType<typeof vi.fn>;
  getDocument(): any;
  getMap(): any;
  on(name: string, fn: (payload?: any) => void): void;
  emit(name: string, payload?: any): void;
  load(): void;
}

const renderers: FakeRenderer[] = [];
const summary = () => ({ added: [], removed: [], moved: [], replaced: [], propertiesSet: [], sourcesReplaced: [], cameraMoved: false, rebuild: false, failures: [] });

vi.mock("../../src/renderer/map-renderer", () => ({
  MapRenderer: vi.fn().mockImplementation((_container, config, layers, options, sources) => {
    const handlers = new Map<string, Array<(payload?: any) => void>>();
    const map = {
      on: vi.fn(), off: vi.fn(), once: vi.fn(), remove: vi.fn(), resize: vi.fn(), jumpTo: vi.fn(),
      getCenter: () => ({ lng: 0, lat: 0 }), getZoom: () => 1, getBearing: () => 0, getPitch: () => 0,
    };
    let loaded = false;
    const r: FakeRenderer = {
      config,
      layers,
      options,
      sources,
      handlers,
      update: vi.fn(async (next: any, hints?: { reload?: boolean }) => {
        const changed = JSON.stringify([next.config, next.layers, next.sources]) !== JSON.stringify([r.config, r.layers, r.sources ?? {}]);
        r.config = next.config;
        r.layers = next.layers;
        r.sources = next.sources;
        const s = summary();
        if (changed || hints?.reload) r.emit("update:applied", { summary: s });
        return { outcome: "applied", summary: s };
      }),
      destroy: vi.fn(),
      failedSources: vi.fn(() => new Set<string>()),
      getDocument: () => ({ config: r.config, layers: r.layers, sources: r.sources ?? {}, options: r.options }),
      getMap: () => map,
      on(name, fn) {
        handlers.set(name, [...(handlers.get(name) ?? []), fn]);
      },
      emit(name, payload) {
        for (const fn of handlers.get(name) ?? []) fn(payload);
      },
      load() {
        loaded = true;
        r.emit("load");
      },
    };
    (r as any).isMapLoaded = () => loaded;
    (r as any).pause = vi.fn();
    (r as any).resume = vi.fn();
    (r as any).setCameraOwner = vi.fn();
    // The fallback rebuild's seams (a basemap change, KTD8).
    (r as any).rebuildSeed = () => ({});
    (r as any).mountHostChrome = vi.fn();
    renderers.push(r);
    return r;
  }),
}));

// The vitest setup fills the extension slots (tests/helpers/register-extensions.ts),
// which imports the STAC resolver, and with it the decoders, before this
// file's mock: start from fresh modules so the mock reaches them, and fill
// the slots again below (ml-7qa.5 U2).
vi.hoisted(() => vi.resetModules());

vi.mock("../../src/formats/decoders", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/formats/decoders")>();
  return { ...actual, getDecoder: vi.fn(actual.getDecoder) };
});

import { getDecoder } from "../../src/formats/decoders";
// The slots filled again, on the modules this file's mocks reach.
import "../../src/extensions-eager";
// …and the runtime's own (`extras`, `messages`), split off in the ADR-002 decoders split step 4.
import "../../src/runtime-extensions-eager";
import { FormatError } from "../../src/formats/errors";
import { MLMap } from "../../src/components/ml-map";
import { clearStacMemo } from "../../src/formats/lib/stac";

const ASSETS_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../../../docs/public/gallery-assets");
const PAGE = new URL(document.baseURI).origin;
const CLOUD = `${PAGE}/gallery-assets/cloud-native/`;
const DISTRICTS = "/gallery-assets/stac/boundaries/districts/collection.json";
const IMAGERY = "/gallery-assets/stac/raster/imagery/collection.json";
const BBOX = [10, 42, 10.4, 42.3];

/** `fetch` over the fixture tree; `down` paths answer 404. */
const down = new Set<string>();
/** A path whose fetch never answers; the signals it was given. */
const HANG = "/gallery-assets/stac/hang/collection.json";
const hung: (AbortSignal | null | undefined)[] = [];
const fetched: string[] = [];
function stubFetch() {
  globalThis.fetch = vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input), document.baseURI);
    fetched.push(url.pathname);
    if (url.pathname === HANG) {
      hung.push(init?.signal);
      return new Promise<Response>(() => undefined);
    }
    const file = join(ASSETS_DIR, url.pathname.replace(/^\/gallery-assets\//, ""));
    if (down.has(url.pathname) || !url.pathname.startsWith("/gallery-assets/") || !existsSync(file)) {
      return new Response("not here", { status: 404, statusText: "Not Found" });
    }
    return new Response(readFileSync(file), { status: 200, headers: { "content-type": "application/json" } });
  }) as any;
}

const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const first = () => renderers[0]!;
const noticeText = (el: MLMap) => el.querySelector(".ml-map-notice")?.textContent?.replace(/\s+/g, " ").trim() ?? "";

const doc = (over: Record<string, unknown> = {}) => ({
  type: "map",
  id: "m",
  config: { mapStyle: "https://example.com/a.json", center: [0, 0], zoom: 1, fitTo: { source: "outlines" } },
  sources: {
    districts: { type: "geojson", stac: DISTRICTS },
    outlines: { type: "vector", stac: { href: DISTRICTS } },
  },
  layers: [
    { id: "districts", type: "fill", source: "districts" },
    { id: "outlines", type: "line", source: "outlines", "source-layer": "districts" },
    { id: "imagery", type: "raster", source: { type: "raster", stac: { href: IMAGERY, item: "r1" } } },
  ],
  ...over,
});

function mount(config: unknown): MLMap {
  const el = document.createElement("ml-map") as MLMap;
  // The attribute, so `reload()` has a document to re-read.
  el.setAttribute("config", JSON.stringify(config));
  document.body.appendChild(el);
  return el;
}

const realFetch = globalThis.fetch;
let errorSpy: ReturnType<typeof vi.spyOn>;
let warnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  document.body.innerHTML = "";
  renderers.length = 0;
  fetched.length = 0;
  hung.length = 0;
  down.clear();
  clearStacMemo();
  hintsOn = true;
  stubFetch();
  if (!customElements.get("ml-map")) customElements.define("ml-map", MLMap);
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  errorSpy.mockRestore();
  warnSpy.mockRestore();
  globalThis.fetch = realFetch;
});

describe("first render (R17, R15)", () => {
  it("constructs the renderer only after every stac source resolved, with urls in place of stac and the extents", async () => {
    const el = mount(doc());
    // Synchronously after mount: the catalog is being read, no map yet.
    await Promise.resolve();
    expect(renderers).toHaveLength(0);
    await settle(80);
    expect(renderers).toHaveLength(1);
    expect(fetched).toContain(DISTRICTS);
    const { sources, layers, options } = first();
    // (`fetchStrategy` is the schema's default on every geojson source.)
    expect(sources.districts).toMatchObject({
      type: "geojson",
      url: `${CLOUD}districts.parquet`,
      format: "geoparquet",
      attribution: "maplibre-yaml fixtures · CC0-1.0",
    });
    expect(sources.districts.stac).toBeUndefined();
    expect(sources.outlines).toMatchObject({ type: "vector", url: `${CLOUD}districts.pmtiles`, format: "pmtiles" });
    expect(sources.outlines.stac).toBeUndefined();
    expect(layers[2].source).toMatchObject({ type: "raster", url: `${CLOUD}imagery.cog.tif`, format: "cog", tileSize: 256 });
    expect(layers[2].source.stac).toBeUndefined();
    // Known extents by source id, inline as `<layerId>-source`: fitTo frames before data (R15).
    expect(options.prefetchedExtents).toEqual({ districts: BBOX, outlines: BBOX, "imagery-source": BBOX });
    expect(noticeText(el)).toBe("");
  });

  it("a document without stac sources is built synchronously, as before, without touching the network", () => {
    mount(doc({ sources: { pts: { type: "geojson", url: "/pts.geojson" } }, layers: [{ id: "pts", type: "circle", source: "pts" }], config: { mapStyle: "https://example.com/a.json", center: [0, 0], zoom: 1 } }));
    expect(renderers).toHaveLength(1);
    expect(fetched).toEqual([]);
  });

  it("a source that doesn't resolve: the map is built without it, with the source's notice in the usual voice; reload() resolves it again", async () => {
    down.add(DISTRICTS);
    const el = mount(doc());
    await settle(80);
    expect(renderers).toHaveLength(1);
    const notice = noticeText(el);
    // (Backticks render as code; the text reads without them.)
    expect(notice).toMatch(/Source districts didn't load: .*collection\.json didn't load \(404 Not Found\)/);
    expect(notice).toMatch(/Source outlines didn't load/);
    expect(notice).not.toMatch(/imagery/);
    // The raster, through another catalog, resolved.
    expect(first().layers[2].source.url).toBe(`${CLOUD}imagery.cog.tif`);
    expect(first().options.prefetchedExtents).toEqual({ "imagery-source": BBOX });
    // The failed sources are left as written: the renderer reports them, never MapLibre.
    expect(first().sources.districts).toMatchObject({ type: "geojson", stac: DISTRICTS });
    expect(first().sources.districts.url).toBeUndefined();
    expect(errorSpy.mock.calls.map(String).join("\n")).toMatch(/districts/);

    first().load();
    down.delete(DISTRICTS);
    await el.reload();
    await settle(80);
    expect(renderers).toHaveLength(1);
    expect(first().update).toHaveBeenCalledTimes(1);
    const [next] = first().update.mock.calls[0]!;
    expect(next.sources.districts).toMatchObject({ url: `${CLOUD}districts.parquet`, format: "geoparquet" });
    expect(next.sources.districts.stac).toBeUndefined();
    expect(next.sources.outlines.url).toBe(`${CLOUD}districts.pmtiles`);
  });

  it("the renderer's own 'unresolved stac' report for a source the element already reported is not shown twice", async () => {
    down.add(DISTRICTS);
    const el = mount(doc());
    await settle(80);
    const before = el.querySelectorAll(".ml-map-notice li").length;
    // What a MapRenderer says about a source still carrying `stac` (see map-renderer-stac.test.ts).
    first().options.onError(Object.assign(new Error("names a STAC catalog"), { name: "StacUnresolved" }), false, { kind: "source", sourceId: "districts" });
    expect(el.querySelectorAll(".ml-map-notice li").length).toBe(before);
  });
});

describe("update() re-resolves (R13)", () => {
  it("a changed stac on a running map resolves again and reaches update() as a changed url, with stac gone", async () => {
    const el = mount(doc());
    await settle(80);
    first().load();
    const next = doc();
    (next.sources.districts as any).stac = { href: DISTRICTS, version: "2026-01-01" };
    el.config = next as any;
    await settle(80);
    expect(renderers).toHaveLength(1);
    expect(first().update).toHaveBeenCalledTimes(1);
    const [applied] = first().update.mock.calls[0]!;
    expect(applied.sources.districts).toMatchObject({ url: `${CLOUD}districts-native.parquet`, format: "geoparquet" });
    expect(applied.sources.districts.stac).toBeUndefined();
    // The unchanged sources resolve to the same urls: nothing else moves.
    expect(applied.sources.outlines.url).toBe(`${CLOUD}districts.pmtiles`);
  });

  it("an unchanged document is a no-op: the catalog is read from the memo, no second fetch", async () => {
    const el = mount(doc());
    await settle(80);
    first().load();
    const reads = fetched.length;
    el.config = doc() as any;
    await settle(80);
    expect(fetched.length).toBe(reads);
    expect(first().update).toHaveBeenCalledTimes(0);
  });
});

describe("a vector source from a `rel: pmtiles` link names its layers (R12)", () => {
  it("one hint per source names the layers without source-layer and the archive's layer names; layers with one are not named", async () => {
    const el = mount(
      doc({
        layers: [
          { id: "outlines", type: "line", source: "outlines" },
          { id: "labels", type: "symbol", source: "outlines" },
          { id: "fills", type: "fill", source: "outlines", "source-layer": "districts" },
          { id: "inl", type: "circle", source: { type: "vector", stac: DISTRICTS } },
        ],
      })
    );
    await settle(80);
    expect(renderers).toHaveLength(1);
    const notice = noticeText(el);
    expect(notice).toContain("Layers outlines, labels read tiles from outlines without source-layer:; the archive has: districts, points.");
    expect(notice).toContain("Layer inl reads tiles from inl-source without source-layer:; the archive has: districts, points.");
    expect(notice).not.toMatch(/fills/);
    expect(notice).not.toMatch(/didn't load/);
    expect(el.querySelectorAll(".ml-map-notice li")).toHaveLength(2);
    // On the console too, as every author hint is.
    expect(warnSpy.mock.calls.map(String).join("\n")).toMatch(/Layers `outlines`, `labels` read tiles from `outlines`/);
  });

  it("is an author hint: not on the page where hints are off; nothing for a geojson source", async () => {
    hintsOn = false;
    const el = mount(doc({ layers: [{ id: "outlines", type: "line", source: "outlines" }, { id: "districts", type: "fill", source: "districts" }] }));
    await settle(80);
    expect(renderers).toHaveLength(1);
    expect(noticeText(el)).toBe("");
    expect(warnSpy.mock.calls.map(String).join("\n")).toMatch(/without `source-layer:`/);
    expect(warnSpy.mock.calls.map(String).join("\n")).not.toMatch(/`districts` without/);
  });
});

describe("review round: notices that must not go missing", () => {
  it("the stac chunk doesn't load: every stac source says so on the notice", async () => {
    vi.mocked(getDecoder).mockImplementation(((name: string) =>
      Promise.reject(new FormatError({ code: "chunk", format: name as never, url: `chunks/${name}.js`, detail: "offline" }))) as never);
    try {
      const el = mount(doc());
      await settle(80);
      expect(renderers).toHaveLength(1);
      const notice = noticeText(el);
      for (const id of ["districts", "outlines", "imagery-source"]) expect(notice).toMatch(new RegExp(`Source ${id} didn't load: .*chunks/stac\\.js`));
    } finally {
      vi.mocked(getDecoder).mockReset();
      vi.mocked(getDecoder).mockImplementation((await vi.importActual<typeof import("../../src/formats/decoders")>("../../src/formats/decoders")).getDecoder);
    }
  });

  it("the renderer's unresolved-stac report shows for a source the element hasn't reported", async () => {
    const el = mount(doc());
    await settle(80);
    const before = el.querySelectorAll(".ml-map-notice li").length;
    first().options.onError(Object.assign(new Error("its `stac:` wasn't resolved"), { name: "StacUnresolved" }), false, { kind: "source", sourceId: "ghost" });
    expect(el.querySelectorAll(".ml-map-notice li").length).toBe(before + 1);
  });

  it("a basemap change keeps the stac failure on the notice once the new map shows", async () => {
    down.add(DISTRICTS);
    const el = mount(doc());
    await settle(80);
    first().load();
    expect(noticeText(el)).toMatch(/Source districts didn't load/);
    el.config = doc({ config: { ...doc().config, mapStyle: "https://example.com/b.json" } }) as any;
    await settle(80);
    expect(renderers).toHaveLength(2);
    renderers[1]!.load();
    await settle();
    expect(el.getRenderer()).toBe(renderers[1]);
    expect(noticeText(el)).toMatch(/Source districts didn't load/);
  });

  it("an update's resolution is cancelled when the element goes", async () => {
    const el = mount(doc());
    await settle(80);
    first().load();
    const next = doc();
    (next.sources.districts as any).stac = HANG;
    el.config = next as any;
    await settle(30);
    expect(hung).toHaveLength(1);
    el.remove();
    expect(hung[0]?.aborted).toBe(true);
  });
});
