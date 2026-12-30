// @vitest-environment node
/**
 * `resolveStacSources` (STAC sources, U3; R18): the exported, Node-safe
 * helper every host shares. Driven with an injected `fetchJson` over the
 * hermetic fixture catalog (docs/public/gallery-assets/stac), as the chunk's
 * own tests are: named and inline sources resolved and rewritten (`url`
 * set, `stac` removed, `format`, `attribution`, a COG's `tileSize`), extents
 * keyed by the renderer's source ids, failures listed per source, the
 * concurrency cap, aborts, and a document without `stac:` returned as-is
 * without the chunk.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// The vitest setup fills the extension slots (tests/helpers/register-extensions.ts),
// which imports the STAC resolver, and with it the decoders, before this
// file's mock: start from fresh modules so the mock reaches them (ml-7qa.5 U2).
vi.hoisted(() => vi.resetModules());

vi.mock("../../src/formats/decoders", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/formats/decoders")>();
  return { ...actual, getDecoder: vi.fn(actual.getDecoder) };
});

import { getDecoder } from "../../src/formats/decoders";
import { clearStacMemo } from "../../src/formats/lib/stac";
import { isFormatError } from "../../src/formats/errors";
import { hasStacSources, resolveStacSources, type StacResolveOptions } from "../../src/data/resolve-stac";

const ASSETS_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../../../docs/public/gallery-assets");
const ORIGIN = "http://fixtures.test/gallery-assets/";
const STAC = `${ORIGIN}stac/`;
const CLOUD = `${ORIGIN}cloud-native/`;
const CATALOG = `${STAC}catalog.json`;
const DISTRICTS = `${STAC}boundaries/districts/collection.json`;
const PAGE = "http://page.test/maps/index.html";

type Obj = Record<string, unknown>;
type Served = unknown | ((options: { signal?: AbortSignal | undefined }) => unknown);

const http404 = (url: string) => Object.assign(new Error(`HTTP 404: Not Found for ${url}`), { url, status: 404 });

/** The fixture tree from disk under `ORIGIN`, `overrides` before it; counts the fetches in flight. */
function makeFetch(overrides: Record<string, Served> = {}) {
  let inFlight = 0;
  let peak = 0;
  const fetchJson = vi.fn(async (url: string, opts: { signal?: AbortSignal | undefined }): Promise<unknown> => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    try {
      if (Object.prototype.hasOwnProperty.call(overrides, url)) {
        const served = overrides[url];
        return typeof served === "function" ? await (served as (o: typeof opts) => unknown)(opts) : served;
      }
      if (!url.startsWith(ORIGIN)) throw http404(url);
      const file = join(ASSETS_DIR, url.slice(ORIGIN.length));
      if (!existsSync(file)) throw http404(url);
      return JSON.parse(readFileSync(file, "utf8"));
    } finally {
      inFlight--;
    }
  });
  return { fetchJson, peak: () => peak };
}

const resolve = <T>(doc: T, options: StacResolveOptions = {}, overrides?: Record<string, Served>) => {
  const made = makeFetch(overrides);
  return { ...made, result: resolveStacSources(doc, { fetchJson: made.fetchJson, baseUrl: PAGE, ...options }) };
};

const DOC = {
  type: "map",
  id: "m",
  config: { center: [0, 0], zoom: 1, mapStyle: "s.json", fitTo: { source: "districts" } },
  sources: {
    districts: { type: "geojson", stac: DISTRICTS },
    outlines: { type: "vector", stac: { href: DISTRICTS } },
    plain: { type: "geojson", url: "/plain.geojson" },
  },
  layers: [
    { id: "districts", type: "fill", source: "districts" },
    { id: "outlines", type: "line", source: "outlines", "source-layer": "districts" },
    {
      id: "imagery",
      type: "raster",
      source: { type: "raster", stac: { href: CATALOG, collection: "raster/imagery", item: "r1" }, tileSize: 512 },
    },
  ],
};

beforeEach(() => {
  clearStacMemo();
  vi.mocked(getDecoder).mockClear();
});

describe("hasStacSources", () => {
  it("sees a named source's stac, an inline source's, and a v2 source object's runtime.stac", () => {
    expect(hasStacSources(DOC)).toBe(true);
    expect(hasStacSources({ layers: [{ id: "a", type: "fill", source: { type: "geojson", stac: DISTRICTS } }] })).toBe(true);
    expect(hasStacSources({ sources: { a: { type: "geojson", runtime: { stac: DISTRICTS } } } })).toBe(true);
  });
  it("is false for a document without one, a non-object, or a stac on a type the resolver has no rules for", () => {
    expect(hasStacSources({ sources: { a: { type: "geojson", url: "x" } }, layers: [] })).toBe(false);
    expect(hasStacSources(null)).toBe(false);
    expect(hasStacSources("stac")).toBe(false);
    expect(hasStacSources({ sources: { a: { type: "image", stac: DISTRICTS } } })).toBe(false);
  });
});

describe("resolveStacSources", () => {
  it("rewrites named and inline sources: url set, stac removed, format and attribution derived, a COG's tileSize", async () => {
    const { result, fetchJson } = resolve(DOC);
    const r = await result;
    expect(r.failures).toEqual([]);
    expect(r.document).not.toBe(DOC);
    expect(r.document.sources.districts).toEqual({
      type: "geojson",
      url: `${CLOUD}districts.parquet`,
      format: "geoparquet",
      attribution: "maplibre-yaml fixtures · CC0-1.0",
    });
    expect(r.document.sources.outlines).toEqual({
      type: "vector",
      url: `${CLOUD}districts.pmtiles`,
      format: "pmtiles",
      attribution: "maplibre-yaml fixtures · CC0-1.0",
    });
    expect(r.document.sources.plain).toBe(DOC.sources.plain);
    expect(r.document.layers[2]!.source).toEqual({
      type: "raster",
      url: `${CLOUD}imagery.cog.tif`,
      format: "cog",
      attribution: "maplibre-yaml fixtures · CC-BY-4.0",
      tileSize: 256,
    });
    expect(r.document.layers[0]).toBe(DOC.layers[0]);
    expect(r.document.config).toBe(DOC.config);
    // The input is untouched.
    expect(DOC.sources.districts).toEqual({ type: "geojson", stac: DISTRICTS });
    expect((DOC.layers[2]!.source as Obj)["stac"]).toBeDefined();
    // Extents by the renderer's ids: an inline source is `<layerId>-source`.
    expect(r.extents).toEqual({
      districts: [10, 42, 10.4, 42.3],
      outlines: [10, 42, 10.4, 42.3],
      "imagery-source": [10, 42, 10.4, 42.3],
    });
    expect(r.resolved.map((s) => [s.sourceId, s.layerId, s.sourceType]).sort()).toEqual([
      ["districts", undefined, "geojson"],
      ["imagery-source", "imagery", "raster"],
      ["outlines", undefined, "vector"],
    ]);
    // Each document once, across every source (the chunk's memo, R13).
    const urls = fetchJson.mock.calls.map(([u]) => u);
    expect(new Set(urls).size).toBe(urls.length);
    expect(urls.filter((u) => u === DISTRICTS)).toHaveLength(1);
  });

  it("a geojson media type leaves format unset; an authored format, attribution and tileSize stand", async () => {
    const collection = JSON.parse(readFileSync(join(ASSETS_DIR, "stac/boundaries/districts/collection.json"), "utf8")) as Obj;
    const assets = collection["assets"] as Record<string, Obj>;
    const geojsonOnly = { ...collection, links: [], assets: { data: { ...assets["data"]!, href: "../../../cloud-native/districts.geojson", type: "application/geo+json" } } };
    const doc = {
      sources: {
        a: { type: "geojson", stac: DISTRICTS },
        b: { type: "geojson", stac: `${STAC}boundaries/other/collection.json`, format: "flatgeobuf", attribution: "Mine" },
        c: { type: "raster", stac: { href: CATALOG, collection: "raster/imagery", item: "r1" }, tileSize: 128 },
      },
    };
    const r = await resolve(doc, {}, { [DISTRICTS]: geojsonOnly, [`${STAC}boundaries/other/collection.json`]: geojsonOnly }).result;
    expect(r.failures).toEqual([]);
    expect(r.document.sources.a).toEqual({ type: "geojson", url: `${CLOUD}districts.geojson`, attribution: "maplibre-yaml fixtures · CC0-1.0" });
    expect(r.document.sources.b).toEqual({ type: "geojson", url: `${CLOUD}districts.geojson`, format: "flatgeobuf", attribution: "Mine" });
    expect((r.document.sources.c as Obj)["tileSize"]).toBe(128);
  });

  it("attribution: false leaves the attribution alone", async () => {
    const r = await resolve({ sources: { a: { type: "geojson", stac: DISTRICTS } } }, { attribution: false }).result;
    expect(r.document.sources.a).toEqual({ type: "geojson", url: `${CLOUD}districts.parquet`, format: "geoparquet" });
  });

  it("a format v2 document: style.sources and style.layers scanned, stac resolved out of each source's runtime", async () => {
    const v2 = {
      type: "map",
      version: 2,
      id: "m",
      runtime: { map: { center: [0, 0], zoom: 1 } },
      style: {
        basemap: "https://example.com/style.json",
        sources: { districts: { type: "geojson", runtime: { stac: DISTRICTS, cache: true } } },
        layers: [
          { id: "d", type: "fill", source: "districts" },
          { id: "imagery", type: "raster", source: { type: "raster", runtime: { stac: { href: CATALOG, collection: "raster/imagery", item: "r1" } } } },
        ],
      },
    };
    expect(hasStacSources(v2)).toBe(true);
    const r = await resolve(v2).result;
    expect(r.failures).toEqual([]);
    expect(r.document).not.toBe(v2);
    expect(r.document.style).not.toBe(v2.style);
    expect(r.document.runtime).toBe(v2.runtime);
    // A v2 source body is the style half: the derived `format` is a runtime key (no `format` in style.json).
    expect(r.document.style.sources.districts).toEqual({
      type: "geojson",
      url: `${CLOUD}districts.parquet`,
      attribution: "maplibre-yaml fixtures · CC0-1.0",
      runtime: { cache: true, format: "geoparquet" },
    });
    expect(r.document.style.layers[1]!.source).toEqual({
      type: "raster",
      url: `${CLOUD}imagery.cog.tif`,
      attribution: "maplibre-yaml fixtures · CC-BY-4.0",
      tileSize: 256,
      runtime: { format: "cog" },
    });
    expect(r.document.style.layers[0]).toBe(v2.style.layers[0]);
    expect(v2.style.sources.districts.runtime.stac).toBe(DISTRICTS);
    expect(r.extents).toEqual({ districts: [10, 42, 10.4, 42.3], "imagery-source": [10, 42, 10.4, 42.3] });
    expect(r.resolved.map((s) => [s.sourceId, s.layerId])).toEqual([
      ["districts", undefined],
      ["imagery-source", "imagery"],
    ]);
  });

  it("a v2 source object's runtime.stac is resolved and removed, the rest of runtime kept", async () => {
    const r = await resolve({ sources: { a: { type: "geojson", runtime: { stac: DISTRICTS, cache: true } } } }).result;
    expect(r.document.sources.a).toEqual({
      type: "geojson",
      url: `${CLOUD}districts.parquet`,
      attribution: "maplibre-yaml fixtures · CC0-1.0",
      runtime: { cache: true, format: "geoparquet" },
    });
  });

  it("lists each failure by source with the chunk's FormatError, leaving that source as it was", async () => {
    const doc = {
      sources: { ok: { type: "geojson", stac: DISTRICTS }, gone: { type: "vector", stac: `${STAC}missing.json` } },
      layers: [{ id: "bad", type: "fill", source: { type: "geojson", stac: { href: DISTRICTS, asset: "nope" } } }],
    };
    const r = await resolve(doc).result;
    expect(r.resolved.map((s) => s.sourceId)).toEqual(["ok"]);
    expect(r.failures.map((f) => [f.sourceId, f.layerId]).sort()).toEqual([
      ["bad-source", "bad"],
      ["gone", undefined],
    ]);
    for (const f of r.failures) expect(isFormatError(f.error), f.error.message).toBe(true);
    expect(r.failures.find((f) => f.sourceId === "gone")!.error.message).toMatch(/missing\.json.*404/);
    expect(r.document.sources.gone).toBe(doc.sources.gone);
    expect(r.document.layers[0]).toBe(doc.layers[0]);
    expect(r.extents).toEqual({ ok: [10, 42, 10.4, 42.3] });
  });

  it("resolves at most `concurrency` sources at a time (default 4)", async () => {
    const collection = JSON.parse(readFileSync(join(ASSETS_DIR, "stac/boundaries/districts/collection.json"), "utf8")) as Obj;
    const overrides: Record<string, Served> = {};
    const sources: Record<string, unknown> = {};
    for (let i = 0; i < 9; i++) {
      const href = `${STAC}c${i}/collection.json`;
      overrides[href] = () => new Promise((done) => setTimeout(() => done(collection), 5));
      sources[`s${i}`] = { type: "geojson", stac: href };
    }
    const two = resolve({ sources }, { concurrency: 2 }, overrides);
    expect((await two.result).failures).toEqual([]);
    expect(two.peak()).toBe(2);
    clearStacMemo(); // the same documents again, fetched again
    const four = resolve({ sources }, {}, overrides);
    expect((await four.result).failures).toEqual([]);
    expect(four.peak()).toBe(4);
  });

  it("rejects with the abort reason when the signal aborts", async () => {
    const controller = new AbortController();
    const overrides = {
      [DISTRICTS]: (o: { signal?: AbortSignal | undefined }) =>
        new Promise((_, reject) => o.signal?.addEventListener("abort", () => reject(o.signal!.reason))),
    };
    const { result } = resolve({ sources: { a: { type: "geojson", stac: DISTRICTS } } }, { signal: controller.signal }, overrides);
    controller.abort();
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
  });

  it("a document without stac sources is returned as-is, without loading the chunk or fetching", async () => {
    const doc = { sources: { a: { type: "geojson", url: "/a.geojson" } }, layers: [{ id: "a", type: "fill", source: "a" }] };
    const { result, fetchJson } = resolve(doc);
    const r = await result;
    expect(r.document).toBe(doc);
    expect(r).toEqual({ document: doc, resolved: [], failures: [], extents: {} });
    expect(fetchJson).not.toHaveBeenCalled();
    expect(getDecoder).not.toHaveBeenCalled();
  });

  it("a relative href needs baseUrl in Node: without one the source fails and says so; with one it resolves", async () => {
    const doc = { sources: { a: { type: "geojson", stac: "stac/boundaries/districts/collection.json" } } };
    const none = await resolveStacSources(doc, { fetchJson: makeFetch().fetchJson });
    expect(none.failures).toHaveLength(1);
    expect(none.failures[0]!.error.message).toMatch(/baseUrl/);
    const based = await resolveStacSources(doc, { fetchJson: makeFetch().fetchJson, baseUrl: ORIGIN });
    expect(based.failures).toEqual([]);
    expect((based.document.sources.a as Obj)["url"]).toBe(`${CLOUD}districts.parquet`);
  });
});

describe("the stac chunk doesn't load", () => {
  it("every stac source is a failure carrying the chunk's FormatError; the document is returned as it was", async () => {
    const { FormatError } = await import("../../src/formats/errors");
    vi.mocked(getDecoder).mockImplementationOnce((() =>
      Promise.reject(new FormatError({ code: "chunk", format: "stac", url: "chunks/stac.js", detail: "offline" }))) as never);
    const doc = {
      sources: { a: { type: "geojson", stac: DISTRICTS } },
      layers: [{ id: "i", type: "raster", source: { type: "raster", stac: DISTRICTS } }],
    };
    const r = await resolve(doc).result;
    expect(r.document).toBe(doc);
    expect(r.resolved).toEqual([]);
    expect(r.failures.map((f) => [f.sourceId, f.layerId])).toEqual([
      ["a", undefined],
      ["i-source", "i"],
    ]);
    expect(isFormatError(r.failures[0]!.error)).toBe(true);
    expect(r.failures[0]!.error.message).toContain("chunks/stac.js");
  });
});

describe("allowedOrigins (ml-k8l): every hop and the asset are checked before they are requested", () => {
  const ALLOW = { capabilities: { trust: "untrusted" as const, allowedOrigins: ["http://fixtures.test"] } };
  const ELSEWHERE = "http://elsewhere.test/";
  const read = (path: string) => readFileSync(join(ASSETS_DIR, path), "utf8");

  it("a catalog on an allowed origin resolves as before", async () => {
    const r = await resolve(DOC, ALLOW).result;
    expect(r.failures).toEqual([]);
    expect((r.document.sources.districts as Obj)["url"]).toBe(`${CLOUD}districts.parquet`);
  });

  it("a refused root: never fetched, the source fails with the refusal and is left as it was", async () => {
    const doc = { sources: { a: { type: "geojson", stac: DISTRICTS } }, layers: [] };
    const { result, fetchJson } = resolve(doc, { capabilities: { trust: "untrusted", allowedOrigins: ["http://other.test"] } });
    const r = await result;
    expect(fetchJson).not.toHaveBeenCalled();
    expect(r.document.sources.a).toBe(doc.sources.a);
    expect(r.failures).toHaveLength(1);
    expect(r.failures[0]!.error.name).toBe("OriginRefused");
    expect(r.failures[0]!.error.message).toBe(
      `\`${DISTRICTS}\` wasn't requested: its origin, http://fixtures.test, isn't in the page's allowed origins (\`allowed-origins\` on <ml-map>, \`allowedOrigins\` on the Astro components).`
    );
  });

  it("a refused hop (a child catalog on another origin): the walk stops there, unfetched", async () => {
    const catalog = JSON.parse(read("stac/catalog.json").replace("./raster/catalog.json", `${ELSEWHERE}raster/catalog.json`));
    const doc = { layers: [{ id: "imagery", type: "raster", source: { type: "raster", stac: { href: CATALOG, collection: "raster/imagery", item: "r1" } } }] };
    const { result, fetchJson } = resolve(doc, ALLOW, { [CATALOG]: catalog });
    const r = await result;
    expect(fetchJson.mock.calls.map(([url]) => url).filter((url) => url.startsWith(ELSEWHERE))).toEqual([]);
    expect(r.failures.map((f) => [f.sourceId, f.error.name])).toEqual([["imagery-source", "OriginRefused"]]);
    expect(r.failures[0]!.error.message).toContain("its origin, http://elsewhere.test, isn't in the page's allowed origins (`allowed-origins` on <ml-map>, `allowedOrigins` on the Astro components)");
  });

  it("a refused asset href: the source fails with the refusal, its url never set", async () => {
    const collection = JSON.parse(read("stac/boundaries/districts/collection.json").replaceAll("../../../cloud-native/", `${ELSEWHERE}cloud-native/`));
    const doc = { sources: { districts: { type: "geojson", stac: DISTRICTS } }, layers: [] };
    const r = await resolve(doc, ALLOW, { [DISTRICTS]: collection }).result;
    expect(r.document.sources.districts).toBe(doc.sources.districts);
    expect(r.failures.map((f) => f.error.name)).toEqual(["OriginRefused"]);
    expect(r.failures[0]!.error.message).toBe(
      `\`${ELSEWHERE}cloud-native/districts.parquet\` wasn't requested: its origin, http://elsewhere.test, isn't in the page's allowed origins (\`allowed-origins\` on <ml-map>, \`allowedOrigins\` on the Astro components).`
    );
  });
});
