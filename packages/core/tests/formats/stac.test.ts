// @vitest-environment node
/**
 * The STAC resolver chunk (STAC sources, U2): a `stac:` becomes the one
 * asset a source type reads, driven through an in-memory host over the
 * hermetic fixture catalog (docs/public/gallery-assets/stac, U5) served at
 * `http://fixtures.test/gallery-assets/…`, so the catalog's relative hrefs —
 * `../../../cloud-native/*.parquet` included — resolve as they do on a
 * page. Every acceptance example at the resolver level (AE1–AE5), each
 * selection fallback, `asset:` and `version:`, the walk and the item
 * lookup with their caps, the memo, aborts, the byte cap, schemes, media
 * types and attribution.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { StacHost, StacLimits } from "../../src/renderer/stac-host";
import { formatError, isFormatError, type FormatFailure } from "../../src/formats/errors";
import { BodyTooLarge } from "../../src/formats/http";
import {
  clearStacMemo,
  formatOfMediaType,
  MEDIA_TYPE_FORMATS,
  resolveStac,
  STAC_LIMITS,
  type StacSourceType,
  type StacSpec,
} from "../../src/formats/lib/stac";

const ASSETS_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../../../docs/public/gallery-assets");
const ORIGIN = "http://fixtures.test/gallery-assets/";
const STAC = `${ORIGIN}stac/`;
const CLOUD = `${ORIGIN}cloud-native/`;
const CATALOG = `${STAC}catalog.json`;
const DISTRICTS = `${STAC}boundaries/districts/collection.json`;
const IMAGERY = `${STAC}raster/imagery/collection.json`;
const R1 = `${STAC}raster/imagery/r1/r1.json`;
const R2 = `${STAC}raster/imagery/r2/r2.json`;
const PAGE = "http://page.test/maps/index.html";

type Obj = Record<string, unknown>;
type Served = unknown | ((options: { signal?: AbortSignal | undefined; maxBytes?: number | undefined }) => unknown);

/** A fixture document from disk, as a fresh object to edit. */
const fixture = (url: string): Obj => JSON.parse(readFileSync(join(ASSETS_DIR, url.slice(ORIGIN.length)), "utf8")) as Obj;

const http404 = (url: string) => Object.assign(new Error(`HTTP 404: Not Found for ${url}`), { url, status: 404 });
const abortError = () => new DOMException("The operation was aborted.", "AbortError");

/**
 * The in-memory host: the fixture tree from disk under `ORIGIN`, `overrides`
 * (a document, or a function that produces or throws one) before it, the
 * real `formatError`, and `new URL` for resolution against the page.
 */
function makeHost(options: { overrides?: Record<string, Served>; limits?: Partial<StacLimits> } = {}) {
  const overrides = options.overrides ?? {};
  const fetchJson = vi.fn(async (url: string, opts: { signal?: AbortSignal | undefined; maxBytes?: number | undefined }): Promise<unknown> => {
    if (opts.signal?.aborted) throw abortError();
    if (Object.prototype.hasOwnProperty.call(overrides, url)) {
      const served = overrides[url];
      return typeof served === "function" ? (served as (o: typeof opts) => unknown)(opts) : served;
    }
    if (!url.startsWith(ORIGIN)) throw http404(url);
    const file = join(ASSETS_DIR, url.slice(ORIGIN.length));
    if (!existsSync(file)) throw http404(url);
    const bytes = readFileSync(file);
    if (opts.maxBytes !== undefined && bytes.byteLength > opts.maxBytes) throw new BodyTooLarge(bytes.byteLength);
    return JSON.parse(bytes.toString("utf8"));
  });
  const host: StacHost = {
    fetchJson,
    absoluteUrl: (href, base) => new URL(href, base ?? PAGE).href,
    formatError,
    ...(options.limits ? { limits: options.limits } : {}),
  };
  const fetched = () => fetchJson.mock.calls.map(([url]) => url);
  return { host, fetchJson, fetched };
}

/** The rejection of `promise`, which must be a FormatError. */
async function failure(promise: Promise<unknown>): Promise<Error & { failure: FormatFailure }> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e
  );
  expect(isFormatError(error), String(error)).toBe(true);
  return error as Error & { failure: FormatFailure };
}

/** A `resolveStac` over a fresh host, returning both. */
function resolver(options: Parameters<typeof makeHost>[0] = {}) {
  const made = makeHost(options);
  return { ...made, resolve: (spec: StacSpec, type: StacSourceType = "geojson", signal?: AbortSignal) => resolveStac(spec, type, made.host, signal) };
}

beforeEach(() => clearStacMemo());

// ---------------------------------------------------------------------------

describe("media types (R11)", () => {
  it("maps every listed media type to its format", () => {
    for (const [type, format] of Object.entries(MEDIA_TYPE_FORMATS)) expect(formatOfMediaType(type), type).toBe(format);
    expect(formatOfMediaType("application/vnd.apache.parquet")).toBe("geoparquet");
    expect(formatOfMediaType("application/vnd.pmtiles")).toBe("pmtiles");
    expect(formatOfMediaType("application/vnd.flatgeobuf")).toBe("flatgeobuf");
    expect(formatOfMediaType("application/flatgeobuf")).toBe("flatgeobuf");
    expect(formatOfMediaType("application/geo+json")).toBe("geojson");
  });

  it("matches the essence and parameters case-insensitively, in any order, ignoring extra ones", () => {
    expect(formatOfMediaType("IMAGE/TIFF; profile=cloud-optimized; application=geotiff")).toBe("cog");
    expect(formatOfMediaType('image/tiff;application="GeoTIFF";profile=Cloud-Optimized')).toBe("cog");
    expect(formatOfMediaType("image/tiff; application=geotiff; profile=cloud-optimized; charset=binary")).toBe("cog");
    expect(formatOfMediaType("Application/GEO+JSON; charset=utf-8")).toBe("geojson");
  });

  it("a GeoTIFF that doesn't say cloud-optimized, an unknown type, or no type names no format", () => {
    expect(formatOfMediaType("image/tiff; application=geotiff")).toBeUndefined();
    expect(formatOfMediaType("image/tiff")).toBeUndefined();
    expect(formatOfMediaType("application/zip")).toBeUndefined();
    expect(formatOfMediaType(undefined)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------

describe("AE1: a geojson source over a collection href", () => {
  it("resolves to the data GeoParquet asset's absolute URL, with the collection's bbox and attribution", async () => {
    const { resolve } = resolver();
    const r = await resolve({ href: DISTRICTS });
    expect(r).toEqual({
      url: `${CLOUD}districts.parquet`,
      format: "geoparquet",
      attribution: "maplibre-yaml fixtures · CC0-1.0",
      bbox: [10, 42, 10.4, 42.3],
      pmtilesLayers: undefined,
      documentUrl: DISTRICTS,
      assetKey: "data",
    });
  });

  it("a relative href resolves against the page (the host's absoluteUrl without a base)", async () => {
    const { resolve, fetched } = resolver({ overrides: { "http://page.test/maps/data/collection.json": fixture(DISTRICTS) } });
    const r = await resolve({ href: "data/collection.json" });
    expect(fetched()).toEqual(["http://page.test/maps/data/collection.json"]);
    // The asset's `../../../cloud-native/…` is resolved against the collection's own URL.
    expect(r.url).toBe("http://page.test/cloud-native/districts.parquet");
    expect(r.documentUrl).toBe("http://page.test/maps/data/collection.json");
  });

  it("matching `collection:` on a collection href is accepted; another id is refused naming both", async () => {
    const { resolve } = resolver();
    await expect(resolve({ href: DISTRICTS, collection: "boundaries/districts" })).resolves.toMatchObject({ assetKey: "data" });
    const e = await failure(resolve({ href: DISTRICTS, collection: "boundaries/counties" }));
    expect(e.failure).toMatchObject({ code: "stac-collection", wanted: "boundaries/counties", children: ["boundaries/districts"] });
    expect(e.message).toBe(`\`${DISTRICTS}\` is collection \`boundaries/districts\`, not \`boundaries/counties\`.`);
  });
});

describe("geojson selection: GeoParquet, then FlatGeobuf, then GeoJSON, among `data` assets (R8)", () => {
  const without = (...keys: string[]) => {
    const doc = fixture(DISTRICTS);
    for (const key of keys) delete (doc["assets"] as Obj)[key];
    return doc;
  };

  it("falls back to the FlatGeobuf data asset", async () => {
    const { resolve } = resolver({ overrides: { [DISTRICTS]: without("data") } });
    expect(await resolve({ href: DISTRICTS })).toMatchObject({ url: `${CLOUD}districts.fgb`, format: "flatgeobuf", assetKey: "data-fgb" });
  });

  it("then to a GeoJSON data asset (by media type, or by extension)", async () => {
    const doc = without("data", "data-fgb");
    (doc["assets"] as Obj)["geojson"] = { href: "./districts.geojson", type: "application/geo+json", roles: ["data"] };
    const { resolve } = resolver({ overrides: { [DISTRICTS]: doc } });
    expect(await resolve({ href: DISTRICTS })).toMatchObject({ url: `${STAC}boundaries/districts/districts.geojson`, format: "geojson", assetKey: "geojson" });

    const byExtension = without("data", "data-fgb");
    (byExtension["assets"] as Obj)["plain"] = { href: "./districts.geojson", roles: ["data"] };
    clearStacMemo();
    const other = resolver({ overrides: { [DISTRICTS]: byExtension } });
    // No media type: the chunk names no format; the host reads the URL as today.
    expect(await other.resolve({ href: DISTRICTS })).toMatchObject({ assetKey: "plain", format: undefined });
  });

  it("a PMTiles-only asset isn't taken for a geojson source: the failure lists the assets as key (format, roles)", async () => {
    const { resolve } = resolver({ overrides: { [DISTRICTS]: without("data", "data-fgb") } });
    const e = await failure(resolve({ href: DISTRICTS }));
    expect(e.failure).toMatchObject({
      code: "stac-asset",
      format: "stac",
      url: DISTRICTS,
      document: { kind: "collection", id: "boundaries/districts" },
      sourceType: "geojson",
      assets: [
        { key: "visual", format: "pmtiles", roles: ["visual"] },
        { key: "version-2026-01-01", format: "geoparquet", roles: ["archive"] },
        { key: "source", format: "application/zip", roles: ["source"] },
      ],
    });
    expect(e.message).toBe(
      "Collection `boundaries/districts` has no asset for a geojson source; it has: visual (pmtiles, visual), " +
        "version-2026-01-01 (geoparquet, archive), source (application/zip, source)."
    );
  });

  it("a data asset with a role other than `data` is not a candidate", async () => {
    const doc = without("data", "data-fgb");
    (doc["assets"] as Obj)["thumb"] = { href: "./d.parquet", type: "application/vnd.apache.parquet", roles: ["thumbnail"] };
    const { resolve } = resolver({ overrides: { [DISTRICTS]: doc } });
    const e = await failure(resolve({ href: DISTRICTS }));
    expect(e.failure.code).toBe("stac-asset");
  });
});

// ---------------------------------------------------------------------------

describe("AE2: a vector source over the same collection", () => {
  it("takes the `rel: pmtiles` link, carrying its pmtiles:layers (R12)", async () => {
    const { resolve } = resolver();
    const r = await resolve({ href: DISTRICTS }, "vector");
    expect(r).toMatchObject({ url: `${CLOUD}districts.pmtiles`, format: "pmtiles", pmtilesLayers: ["districts", "points"], documentUrl: DISTRICTS });
    expect(r.assetKey).toBeUndefined();
    expect(r.bbox).toEqual([10, 42, 10.4, 42.3]);
  });

  it("without the link, a PMTiles asset with role visual, then data", async () => {
    const noLink = fixture(DISTRICTS);
    noLink["links"] = (noLink["links"] as Obj[]).filter((l) => l["rel"] !== "pmtiles");
    const { resolve } = resolver({ overrides: { [DISTRICTS]: noLink } });
    expect(await resolve({ href: DISTRICTS }, "vector")).toMatchObject({ url: `${CLOUD}districts.pmtiles`, assetKey: "visual", pmtilesLayers: undefined });

    const dataOnly = fixture(DISTRICTS);
    dataOnly["links"] = noLink["links"];
    delete (dataOnly["assets"] as Obj)["visual"];
    (dataOnly["assets"] as Obj)["tiles"] = { href: "./tiles.pmtiles", type: "application/vnd.pmtiles", roles: ["data"] };
    clearStacMemo();
    const other = resolver({ overrides: { [DISTRICTS]: dataOnly } });
    expect(await other.resolve({ href: DISTRICTS }, "vector")).toMatchObject({ assetKey: "tiles" });
  });

  it("a collection with no tiles at all is a stac-asset failure for a vector source", async () => {
    const { resolve } = resolver();
    const e = await failure(resolve({ href: IMAGERY }, "vector"));
    expect(e.failure).toMatchObject({ code: "stac-asset", sourceType: "vector", itemCount: 2 });
    expect(e.message).toBe(
      "Collection `raster/imagery` has no asset for a vector source; it has: overview (cog, visual, overview). " +
        "Its 2 items hold the data: name one with `item:`."
    );
  });
});

// ---------------------------------------------------------------------------

describe("AE3: a raster source through the catalog to an item", () => {
  it("walks two child hops, finds the item and resolves its COG, with the item bbox and the collection's attribution", async () => {
    const { resolve, fetched } = resolver();
    const r = await resolve({ href: CATALOG, collection: "raster/imagery", item: "r1" }, "raster");
    expect(r).toEqual({
      url: `${CLOUD}imagery.cog.tif`,
      format: "cog",
      attribution: "maplibre-yaml fixtures · CC-BY-4.0",
      bbox: [10, 42, 10.4, 42.3],
      pmtilesLayers: undefined,
      documentUrl: R1,
      assetKey: "data",
    });
    expect(fetched()).toContain(`${STAC}raster/catalog.json`);
    expect(fetched()).toContain(IMAGERY);
    // The item named is fetched first (its href carries the id); the other never.
    expect(fetched()).toContain(R1);
    expect(fetched()).not.toContain(R2);
  });

  it("another item, another scene; raster-dem follows the same rules", async () => {
    const { resolve } = resolver();
    expect(await resolve({ href: CATALOG, collection: "raster/imagery", item: "r2" }, "raster")).toMatchObject({ url: `${CLOUD}elevation.cog.tif`, documentUrl: R2 });
    expect(await resolve({ href: IMAGERY, item: "r2" }, "raster-dem")).toMatchObject({ url: `${CLOUD}elevation.cog.tif` });
  });

  it("a raster source on the collection itself takes the overview COG (role visual/overview) with the extent as bbox", async () => {
    const { resolve } = resolver();
    const r = await resolve({ href: IMAGERY }, "raster");
    expect(r).toMatchObject({ url: `${CLOUD}imagery.cog.tif`, format: "cog", assetKey: "overview", bbox: [10, 42, 10.4, 42.3], documentUrl: IMAGERY });
  });

  it("a `data` COG wins over an overview; a non-COG data asset is skipped", async () => {
    const doc = fixture(IMAGERY);
    (doc["assets"] as Obj)["scene"] = { href: "./scene.tif", type: "image/tiff; application=geotiff; profile=cloud-optimized", roles: ["data"] };
    (doc["assets"] as Obj)["table"] = { href: "./table.parquet", type: "application/vnd.apache.parquet", roles: ["data"] };
    const { resolve } = resolver({ overrides: { [IMAGERY]: doc } });
    expect(await resolve({ href: IMAGERY }, "raster")).toMatchObject({ assetKey: "scene" });
  });

  it("a collection whose data is in its items says how many and that item: names one (R9)", async () => {
    const doc = fixture(IMAGERY);
    delete doc["assets"];
    const { resolve } = resolver({ overrides: { [IMAGERY]: doc } });
    const e = await failure(resolve({ href: IMAGERY }, "raster"));
    expect(e.failure).toMatchObject({ code: "stac-asset", itemCount: 2, assets: [] });
    expect(e.message).toBe("Collection `raster/imagery` has no asset for a raster source; it has: none. Its 2 items hold the data: name one with `item:`.");
  });
});

// ---------------------------------------------------------------------------

describe("the collection walk (R6)", () => {
  it("a catalog href needs `collection:`: the failure lists the collections found", async () => {
    const { resolve } = resolver();
    const e = await failure(resolve({ href: CATALOG }));
    expect(e.failure).toMatchObject({
      code: "stac-collection",
      url: CATALOG,
      document: { kind: "catalog", id: "fixtures" },
      wanted: undefined,
      children: ["boundaries/districts", "boundaries/s3-only", "raster/imagery"],
    });
    expect(e.message).toBe("Catalog `fixtures` is a catalog: add `collection:` naming one of its collections (boundaries/districts, boundaries/s3-only, raster/imagery).");
  });

  it("an unknown collection lists the ids found, with did-you-mean", async () => {
    const { resolve } = resolver();
    const e = await failure(resolve({ href: CATALOG, collection: "raster/imagary" }, "raster"));
    expect(e.failure).toMatchObject({ code: "stac-collection", wanted: "raster/imagary", children: ["boundaries/districts", "boundaries/s3-only", "raster/imagery"], suggestion: "raster/imagery" });
    expect(e.message).toBe("Catalog `fixtures` has no collection `raster/imagary`; it has: boundaries/districts, boundaries/s3-only, raster/imagery. Did you mean `raster/imagery`?");
  });

  it("fetches each document once (a child linked from two catalogs), breadth-first, and stops at maxDocuments", async () => {
    const root = "http://c.test/catalog.json";
    const cat = (id: string, children: string[]): Obj => ({ type: "Catalog", stac_version: "1.1.0", id, links: children.map((href) => ({ rel: "child", href })) });
    const col = (id: string): Obj => ({ type: "Collection", stac_version: "1.1.0", id, links: [], assets: {} });
    const overrides: Record<string, Served> = {
      [root]: cat("root", ["./a/catalog.json", "./b/catalog.json"]),
      "http://c.test/a/catalog.json": cat("a", ["../shared/collection.json", "./deep/catalog.json"]),
      "http://c.test/b/catalog.json": cat("b", ["../shared/collection.json"]),
      "http://c.test/shared/collection.json": col("shared"),
      "http://c.test/a/deep/catalog.json": cat("deep", ["./deeper/collection.json"]),
      "http://c.test/a/deep/deeper/collection.json": col("deeper"),
    };
    const diamond = resolver({ overrides });
    const e = await failure(diamond.resolve({ href: root, collection: "nowhere" }));
    expect(e.failure).toMatchObject({ code: "stac-collection", children: ["shared", "deeper"] });
    expect(diamond.fetched()).toEqual([
      root,
      "http://c.test/a/catalog.json",
      "http://c.test/b/catalog.json",
      "http://c.test/shared/collection.json",
      "http://c.test/a/deep/catalog.json",
      "http://c.test/a/deep/deeper/collection.json",
    ]);

    clearStacMemo();
    const capped = resolver({ overrides, limits: { maxDocuments: 3 } });
    const under = await failure(capped.resolve({ href: root, collection: "deeper" }));
    expect(under.failure).toMatchObject({ code: "stac-collection", wanted: "deeper", children: [] });
    expect(capped.fetched()).toHaveLength(3);
    expect(under.message).toBe("Catalog `root` has no collection `deeper`; it has: none.");
  });

  it("an item href with a `collection:` that isn't the item's is refused", async () => {
    const { resolve } = resolver();
    const e = await failure(resolve({ href: R1, collection: "raster/other" }, "raster"));
    expect(e.failure).toMatchObject({ code: "stac-collection", document: { kind: "item", id: "r1" }, children: ["raster/imagery"] });
    expect(e.message).toBe(`\`${R1}\` is an item of collection \`raster/imagery\`, not \`raster/other\`.`);
    clearStacMemo();
    await expect(resolver().resolve({ href: R1, collection: "raster/imagery" }, "raster")).resolves.toMatchObject({ assetKey: "data" });
  });
});

// ---------------------------------------------------------------------------

describe("the item lookup (R7)", () => {
  it("tries the links whose path carries the id first", async () => {
    const { resolve, fetched } = resolver();
    expect(await resolve({ href: IMAGERY, item: "r2" }, "raster")).toMatchObject({ url: `${CLOUD}elevation.cog.tif` });
    expect(fetched()).toEqual([IMAGERY, R2]);
  });

  it("AE5: an item the collection doesn't have lists the first item ids", async () => {
    const { resolve, fetched } = resolver();
    const e = await failure(resolve({ href: IMAGERY, item: "r9" }, "raster"));
    expect(e.failure).toMatchObject({ code: "stac-item", url: IMAGERY, document: { kind: "collection", id: "raster/imagery" }, wanted: "r9", items: ["r1", "r2"] });
    expect(e.message).toBe("Collection `raster/imagery` has no item `r9`; its items are: r1, r2.");
    expect(fetched()).toEqual([IMAGERY, R1, R2]);
  });

  it("then the rest in order, when hrefs don't carry the id; the cap lists unfetched items by file name", async () => {
    const doc = fixture(IMAGERY);
    doc["links"] = [
      { rel: "item", href: "./first.json" },
      { rel: "item", href: "./second.json" },
      { rel: "item", href: "./third.json" },
    ];
    const item = (id: string): Obj => ({ ...fixture(R1), id });
    const overrides: Record<string, Served> = {
      [IMAGERY]: doc,
      [`${STAC}raster/imagery/first.json`]: item("r1"),
      [`${STAC}raster/imagery/second.json`]: item("r2"),
      [`${STAC}raster/imagery/third.json`]: item("r3"),
    };
    const ordered = resolver({ overrides });
    expect(await ordered.resolve({ href: IMAGERY, item: "r2" }, "raster")).toMatchObject({ documentUrl: `${STAC}raster/imagery/second.json` });
    expect(ordered.fetched()).toEqual([IMAGERY, `${STAC}raster/imagery/first.json`, `${STAC}raster/imagery/second.json`]);

    clearStacMemo();
    const capped = resolver({ overrides, limits: { maxItemFetches: 1 } });
    const e = await failure(capped.resolve({ href: IMAGERY, item: "r3" }, "raster"));
    expect(e.failure).toMatchObject({ code: "stac-item", items: ["r1", "second", "third"] });
    expect(capped.fetched()).toHaveLength(2);
  });

  it("a collection with no items says so", async () => {
    const { resolve } = resolver();
    const e = await failure(resolve({ href: DISTRICTS, item: "r1" }));
    expect(e.failure).toMatchObject({ code: "stac-item", items: [] });
    expect(e.message).toBe("Collection `boundaries/districts` has no item `r1`; its items are: none.");
  });

  it("an item href is checked against `item:`", async () => {
    const { resolve } = resolver();
    await expect(resolve({ href: R1, item: "r1" }, "raster")).resolves.toMatchObject({ documentUrl: R1 });
    const e = await failure(resolve({ href: R1, item: "r2" }, "raster"));
    expect(e.failure).toMatchObject({ code: "stac-item", document: { kind: "item", id: "r1" }, items: ["r1"] });
    expect(e.message).toBe(`\`${R1}\` is item \`r1\`, not \`r2\`.`);
  });
});

// ---------------------------------------------------------------------------

describe("asset: by key, then by role (R8, R9)", () => {
  it("a key wins, whatever the type rules would pick", async () => {
    const { resolve } = resolver();
    expect(await resolve({ href: DISTRICTS, asset: "data-fgb" })).toMatchObject({ url: `${CLOUD}districts.fgb`, format: "flatgeobuf", assetKey: "data-fgb" });
    // A key the type can read (a format it can't is refused: see "an explicit asset: must be a format the type reads").
    expect(await resolve({ href: DISTRICTS, asset: "visual" }, "vector")).toMatchObject({ format: "pmtiles", assetKey: "visual" });
    // An absolute https href is kept as it is.
    expect(await resolve({ href: DISTRICTS, asset: "source" })).toMatchObject({ url: "https://example.invalid/districts.zip", format: undefined });
  });

  it("then a role carried by exactly one asset", async () => {
    const { resolve } = resolver();
    expect(await resolve({ href: DISTRICTS, asset: "archive" })).toMatchObject({ url: `${CLOUD}districts-native.parquet`, assetKey: "version-2026-01-01" });
  });

  it("a role several assets carry is ambiguous: name one by key", async () => {
    const doc = fixture(DISTRICTS);
    (doc["assets"] as Obj)["version-2026-02-02"] = { href: "./v2.parquet", type: "application/vnd.apache.parquet", roles: ["archive"] };
    const { resolve } = resolver({ overrides: { [DISTRICTS]: doc } });
    const e = await failure(resolve({ href: DISTRICTS, asset: "archive" }));
    expect(e.failure).toMatchObject({ code: "stac-asset", wanted: "archive", ambiguous: true });
    expect(e.failure.assets?.map((a) => a.key)).toEqual(["version-2026-01-01", "version-2026-02-02"]);
    expect(e.message).toBe(
      "Collection `boundaries/districts` has several assets with role `archive`: version-2026-01-01 (geoparquet, archive), " +
        "version-2026-02-02 (geoparquet, archive); name one by key."
    );
  });

  it("a miss lists the assets with did-you-mean on keys", async () => {
    const { resolve } = resolver();
    const e = await failure(resolve({ href: DISTRICTS, asset: "dat" }));
    expect(e.failure).toMatchObject({ code: "stac-asset", wanted: "dat", suggestion: "data" });
    expect(e.message).toBe(
      "Collection `boundaries/districts` has no asset `dat` (as a key or a role); it has: data (geoparquet, data), " +
        "data-fgb (flatgeobuf, data), visual (pmtiles, visual), version-2026-01-01 (geoparquet, archive), " +
        "source (application/zip, source). Did you mean `data`?"
    );
    const far = await failure(resolve({ href: DISTRICTS, asset: "thumbnail" }));
    expect(far.failure.suggestion).toBeUndefined();
    expect(far.message).not.toContain("Did you mean");
  });
});

// ---------------------------------------------------------------------------

describe("AE4: version: pins an archive asset", () => {
  it("resolves to version-<version>, whose format the type must read", async () => {
    const { resolve } = resolver();
    expect(await resolve({ href: DISTRICTS, version: "2026-01-01" })).toMatchObject({
      url: `${CLOUD}districts-native.parquet`,
      format: "geoparquet",
      assetKey: "version-2026-01-01",
    });
    // The same archive asset for a vector source: GeoParquet isn't tiles.
    const e = await failure(resolve({ href: DISTRICTS, version: "2026-01-01" }, "vector"));
    expect(e.failure).toMatchObject({ code: "stac-asset", sourceType: "vector", assets: [{ key: "version-2026-01-01", format: "geoparquet", roles: ["archive"] }] });
    expect(e.message).toBe("Collection `boundaries/districts` has no asset for a vector source; it has: version-2026-01-01 (geoparquet, archive).");
  });

  it("an unknown version lists the versions the collection has", async () => {
    const { resolve } = resolver();
    const e = await failure(resolve({ href: DISTRICTS, version: "2026-08-26" }));
    expect(e.failure).toMatchObject({ code: "stac-version", wanted: "2026-08-26", versions: ["2026-01-01"], document: { kind: "collection", id: "boundaries/districts" } });
    expect(e.message).toBe("Collection `boundaries/districts` has no `version-2026-08-26` asset; its versions are: 2026-01-01.");
    const none = await failure(resolve({ href: IMAGERY, version: "2026-01-01" }, "raster"));
    expect(none.failure).toMatchObject({ code: "stac-version", versions: [] });
    expect(none.message).toBe("Collection `raster/imagery` has no `version-2026-01-01` asset; its versions are: none.");
  });

  it("asset: narrows within the version", async () => {
    const { resolve } = resolver();
    expect(await resolve({ href: DISTRICTS, version: "2026-01-01", asset: "archive" })).toMatchObject({ assetKey: "version-2026-01-01" });
    const e = await failure(resolve({ href: DISTRICTS, version: "2026-01-01", asset: "data" }));
    expect(e.failure).toMatchObject({ code: "stac-asset", wanted: "data" });
  });
});

// ---------------------------------------------------------------------------

describe("hrefs and schemes (R10)", () => {
  it("an s3:// asset is refused in plain words", async () => {
    const doc = fixture(DISTRICTS);
    (doc["assets"] as Obj)["data"] = { href: "s3://bucket/districts.parquet", type: "application/vnd.apache.parquet", roles: ["data"] };
    const { resolve } = resolver({ overrides: { [DISTRICTS]: doc } });
    const e = await failure(resolve({ href: DISTRICTS }));
    expect(e.failure).toMatchObject({ code: "stac-scheme", url: DISTRICTS, wanted: "data", href: "s3://bucket/districts.parquet" });
    expect(e.message).toBe("Collection `boundaries/districts` keeps asset `data` at `s3://bucket/districts.parquet`, which browsers cannot fetch; publish it over https.");
  });

  it("a link's href is resolved against the document too, and http: is accepted", async () => {
    const doc = fixture(DISTRICTS);
    doc["links"] = [{ rel: "pmtiles", href: "http://tiles.test/d.pmtiles", "pmtiles:layers": ["districts"] }];
    const { resolve } = resolver({ overrides: { [DISTRICTS]: doc } });
    expect(await resolve({ href: DISTRICTS }, "vector")).toMatchObject({ url: "http://tiles.test/d.pmtiles", format: "pmtiles", pmtilesLayers: ["districts"] });
  });
});

// ---------------------------------------------------------------------------

describe("fetching: the memo, the caps and aborts (R13)", () => {
  it("fetches each absolute URL once, shared across resolutions and source types", async () => {
    const { resolve, fetchJson, fetched } = resolver();
    await resolve({ href: DISTRICTS });
    await resolve({ href: DISTRICTS }, "vector");
    await resolve({ href: DISTRICTS, asset: "data-fgb" });
    expect(fetched()).toEqual([DISTRICTS]);
    expect(fetchJson).toHaveBeenCalledTimes(1);
    expect(fetchJson.mock.calls[0]![1]).toMatchObject({ maxBytes: STAC_LIMITS.maxBytes });
  });

  it("a failed fetch is not kept: the next resolution asks again", async () => {
    let attempts = 0;
    const { resolve, fetchJson } = resolver({
      overrides: {
        [DISTRICTS]: () => {
          if (attempts++ === 0) throw http404(DISTRICTS);
          return fixture(DISTRICTS);
        },
      },
    });
    const e = await failure(resolve({ href: DISTRICTS }));
    expect(e.failure).toMatchObject({ code: "http", format: "stac", status: 404, url: DISTRICTS });
    expect(e.message).toBe(`\`${DISTRICTS}\` didn't load (404 Not Found).`);
    expect(await resolve({ href: DISTRICTS })).toMatchObject({ assetKey: "data" });
    expect(fetchJson).toHaveBeenCalledTimes(2);
  });

  it("the byte cap is handed to the host and its refusal worded as too-large", async () => {
    const { resolve, fetchJson } = resolver({ limits: { maxBytes: 100 } });
    const e = await failure(resolve({ href: DISTRICTS }));
    expect(fetchJson.mock.calls[0]![1]).toMatchObject({ maxBytes: 100 });
    expect(e.failure).toMatchObject({ code: "too-large", format: "stac", url: DISTRICTS, limits: { bytes: 100 }, sizeIsFile: true });
    expect(e.failure.size).toBeGreaterThan(100);
    expect(e.message).toMatch(/^`[^`]+` is \d+(\.\d)? MB, more than a page loads whole \(0\.0 MB transferred\)\.$/);
  });

  it("a refused fetch is CORS or unreachable; a body that isn't JSON or isn't STAC says so", async () => {
    const { resolve } = resolver({
      overrides: {
        "http://a.test/c.json": () => {
          throw new TypeError("Failed to fetch");
        },
        "http://b.test/c.json": () => {
          throw new SyntaxError("Unexpected token < in JSON at position 0");
        },
        "http://c.test/c.json": { id: "x", links: [] },
        "http://d.test/c.json": [1, 2],
      },
    });
    // In Node (no `document`) a refused fetch is the host, not CORS, and the wording says so (U3).
    const down = await failure(resolve({ href: "http://a.test/c.json" }));
    expect(down.failure).toMatchObject({ code: "stac-unreachable", format: "stac", detail: "Failed to fetch" });
    expect(down.message).toBe("`http://a.test/c.json` couldn't be reached (Failed to fetch). Check the address, and that the catalog's host is up.");
    // Node's fetch names the cause: carried as the detail.
    const refused = await failure(
      resolver({
        overrides: {
          "http://e.test/c.json": () => {
            throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED", message: "connect ECONNREFUSED" } });
          },
        },
      }).resolve({ href: "http://e.test/c.json" })
    );
    expect(refused.failure).toMatchObject({ code: "stac-unreachable", detail: "ECONNREFUSED" });
    expect(refused.message).toContain("couldn't be reached (ECONNREFUSED)");
    // In a browser (a `document`), the same rejection is a CORS refusal or an unreachable host.
    vi.stubGlobal("document", {});
    try {
      const cors = await failure(resolve({ href: "http://a.test/c.json" }));
      expect(cors.failure).toMatchObject({ code: "cors", format: "stac" });
      expect(cors.message).toContain("Access-Control-Allow-Origin");
      expect(cors.message).not.toContain("Range");
    } finally {
      vi.unstubAllGlobals();
    }
    const json = await failure(resolve({ href: "http://b.test/c.json" }));
    expect(json.failure).toMatchObject({ code: "stac-fetch", detail: "not JSON" });
    expect(json.message).toBe(
      "`http://b.test/c.json` couldn't be read as a STAC catalog, collection or item (not JSON). `stac:` takes the URL of a `catalog.json`, `collection.json` or item JSON."
    );
    const type = await failure(resolve({ href: "http://c.test/c.json" }));
    expect(type.failure).toMatchObject({ code: "stac-fetch", detail: "its `type` is missing, not Catalog, Collection or Feature" });
    const array = await failure(resolve({ href: "http://d.test/c.json" }));
    expect(array.failure).toMatchObject({ code: "stac-fetch", detail: "a JSON array, not an object" });
  });

  /** A document that never arrives until `signal` aborts (then rejects with the AbortError). */
  const pending = (seen: { signal?: AbortSignal }) => (opts: { signal?: AbortSignal | undefined }) =>
    new Promise<unknown>((_, reject) => {
      seen.signal = opts.signal;
      opts.signal?.addEventListener("abort", () => reject(abortError()), { once: true });
    });

  it("an aborted signal rejects with the AbortError, cancels the fetch and drops the memo entry", async () => {
    const seen: { signal?: AbortSignal } = {};
    const { resolve, fetchJson } = resolver({ overrides: { [DISTRICTS]: pending(seen) } });
    const controller = new AbortController();
    const promise = resolve({ href: DISTRICTS }, "geojson", controller.signal);
    await Promise.resolve();
    expect(seen.signal?.aborted).toBe(false);
    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
    expect(seen.signal?.aborted).toBe(true);
    // Not memoized: the next resolution fetches again.
    const second = resolve({ href: DISTRICTS });
    await Promise.resolve();
    expect(fetchJson).toHaveBeenCalledTimes(2);
    seen.signal?.dispatchEvent(new Event("abort"));
    await second.catch(() => undefined);
  });

  it("a signal already aborted starts no fetch", async () => {
    const { resolve, fetchJson } = resolver();
    const controller = new AbortController();
    controller.abort();
    await expect(resolve({ href: DISTRICTS }, "geojson", controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchJson).not.toHaveBeenCalled();
  });

  it("one waiter's abort leaves a shared fetch to the other", async () => {
    const seen: { signal?: AbortSignal } = {};
    let deliver: (() => void) | undefined;
    const { resolve } = resolver({
      overrides: {
        [DISTRICTS]: (opts: { signal?: AbortSignal | undefined }) =>
          new Promise<unknown>((resolveDoc) => {
            seen.signal = opts.signal;
            deliver = () => resolveDoc(fixture(DISTRICTS));
          }),
      },
    });
    const a = new AbortController();
    const first = resolve({ href: DISTRICTS }, "geojson", a.signal);
    const second = resolve({ href: DISTRICTS }, "vector", new AbortController().signal);
    await Promise.resolve();
    a.abort();
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    expect(seen.signal?.aborted).toBe(false);
    deliver!();
    expect(await second).toMatchObject({ url: `${CLOUD}districts.pmtiles` });
  });

  it("a timeout in the limits ends the resolution as a stac-fetch failure", async () => {
    const seen: { signal?: AbortSignal } = {};
    const { resolve } = resolver({ overrides: { [DISTRICTS]: pending(seen) }, limits: { timeoutMs: 20 } });
    const e = await failure(resolve({ href: DISTRICTS }));
    expect(e.failure).toMatchObject({ code: "stac-fetch", url: DISTRICTS, detail: "timed out after 0.02 s" });
    expect(e.message).toContain("(timed out after 0.02 s)");
    expect(seen.signal?.aborted).toBe(true);
  });
});

// ---------------------------------------------------------------------------

describe("attribution (R16) and bbox (R15)", () => {
  it("names producers and licensors (never hosts), then the SPDX license", async () => {
    const { resolve } = resolver();
    const r = await resolve({ href: DISTRICTS });
    expect(r.attribution).toBe("maplibre-yaml fixtures · CC0-1.0");
    expect(r.attribution).not.toContain("e2e server");
  });

  it("joins several providers with ', ', drops a placeholder license, and is absent when there is nothing to say", async () => {
    const doc = fixture(DISTRICTS);
    doc["providers"] = [
      { name: "Agency", roles: ["producer"] },
      { name: "Office", roles: ["licensor", "host"] },
      { name: "Agency", roles: ["processor", "licensor"] },
      { name: "CDN", roles: ["host"] },
    ];
    doc["license"] = "proprietary";
    const { resolve } = resolver({ overrides: { [DISTRICTS]: doc } });
    expect((await resolve({ href: DISTRICTS })).attribution).toBe("Agency, Office");

    for (const license of ["various", "other", "OTHER"]) {
      const only = fixture(DISTRICTS);
      delete only["providers"];
      only["license"] = license;
      clearStacMemo();
      expect((await resolver({ overrides: { [DISTRICTS]: only } }).resolve({ href: DISTRICTS })).attribution, license).toBeUndefined();
    }

    const licensed = fixture(DISTRICTS);
    delete licensed["providers"];
    clearStacMemo();
    expect((await resolver({ overrides: { [DISTRICTS]: licensed } }).resolve({ href: DISTRICTS })).attribution).toBe("CC0-1.0");
  });

  it("an item reached directly borrows its collection's providers and license (one more fetch, through the collection link)", async () => {
    const { resolve, fetched } = resolver();
    const r = await resolve({ href: R1 }, "raster");
    expect(r).toMatchObject({ url: `${CLOUD}imagery.cog.tif`, attribution: "maplibre-yaml fixtures · CC-BY-4.0", bbox: [10, 42, 10.4, 42.3] });
    expect(fetched()).toEqual([R1, IMAGERY]);
  });

  it("an item with its own providers and license needs no collection fetch; its properties count too", async () => {
    const own = fixture(R1);
    (own["properties"] as Obj)["providers"] = [{ name: "Scene maker", roles: ["producer"] }];
    (own["properties"] as Obj)["license"] = "ODbL-1.0";
    const { resolve, fetched } = resolver({ overrides: { [R1]: own } });
    expect((await resolve({ href: R1 }, "raster")).attribution).toBe("Scene maker · ODbL-1.0");
    expect(fetched()).toEqual([R1]);
  });

  it("an item's license with the collection's providers combine; a collection that doesn't load leaves the item's own facts", async () => {
    const own = fixture(R1);
    own["license"] = "ODbL-1.0";
    const { resolve } = resolver({ overrides: { [R1]: own } });
    expect((await resolve({ href: R1 }, "raster")).attribution).toBe("maplibre-yaml fixtures · ODbL-1.0");

    const orphan = fixture(R1);
    delete orphan["bbox"];
    clearStacMemo();
    const broken = resolver({
      overrides: {
        [R1]: orphan,
        [IMAGERY]: () => {
          throw http404(IMAGERY);
        },
      },
    });
    const r = await broken.resolve({ href: R1 }, "raster");
    expect(r.bbox).toBeUndefined();
    expect(r.attribution).toBeUndefined();
    expect(r.url).toBe(`${CLOUD}imagery.cog.tif`);
  });

  it("the item bbox wins over the collection extent; a 3-D bbox loses its heights", async () => {
    const item = fixture(R1);
    item["bbox"] = [10.1, 42.1, 0, 10.2, 42.2, 100];
    const { resolve } = resolver({ overrides: { [R1]: item } });
    expect((await resolve({ href: CATALOG, collection: "raster/imagery", item: "r1" }, "raster")).bbox).toEqual([10.1, 42.1, 10.2, 42.2]);

    const col = fixture(IMAGERY);
    (col["extent"] as Obj)["spatial"] = { bbox: [[-180, -90, 180, 90]] };
    const noBox = fixture(R2);
    delete noBox["bbox"];
    clearStacMemo();
    const other = resolver({ overrides: { [IMAGERY]: col, [R2]: noBox } });
    expect((await other.resolve({ href: IMAGERY, item: "r2" }, "raster")).bbox).toEqual([-180, -90, 180, 90]);
  });
});

// ---------------------------------------------------------------------------
// Review round (ml-37r.10): schemes on links, the memo after content
// failures, explicit asset: readability, the per-resolution byte cap,
// signal-less waiters, pmtiles:// link hrefs.
// ---------------------------------------------------------------------------

describe("links follow only http(s) or the root's own scheme", () => {
  it("a remote catalog's file: child is refused as stac-scheme, and never fetched", async () => {
    const cat = fixture(CATALOG);
    cat["links"] = [{ rel: "child", href: "file:///etc/passwd" }];
    const { resolve, fetched } = resolver({ overrides: { [CATALOG]: cat } });
    const e = await failure(resolve({ href: CATALOG, collection: "x" }));
    expect(e.failure).toMatchObject({ code: "stac-scheme", url: CATALOG, href: "file:///etc/passwd" });
    expect(fetched()).toEqual([CATALOG]);
  });

  it("a remote collection's file: item link and an item's file: collection link are refused too", async () => {
    const col = fixture(IMAGERY);
    col["links"] = [{ rel: "item", href: "file:///tmp/r1.json" }];
    const { resolve } = resolver({ overrides: { [IMAGERY]: col } });
    expect((await failure(resolve({ href: IMAGERY, item: "r1" }, "raster"))).failure).toMatchObject({ code: "stac-scheme", href: "file:///tmp/r1.json" });

    clearStacMemo();
    const item = fixture(R1);
    item["links"] = [{ rel: "collection", href: "file:///tmp/collection.json" }];
    delete item["bbox"];
    const other = resolver({ overrides: { [R1]: item } });
    expect((await failure(other.resolve({ href: R1 }, "raster"))).failure).toMatchObject({ code: "stac-scheme", href: "file:///tmp/collection.json" });
    expect(other.fetched()).toEqual([R1]);
  });

  it("a file: root walks its file: children and takes its file: assets (the CLI's local catalog)", async () => {
    const FILE = `file://${ASSETS_DIR}/`;
    const fetchJson = vi.fn(async (url: string) => JSON.parse(readFileSync(fileURLToPath(url), "utf8")));
    const host: StacHost = { fetchJson, absoluteUrl: (href, base) => new URL(href, base ?? FILE).href, formatError };
    const r = await resolveStac({ href: `${FILE}stac/catalog.json`, collection: "boundaries/districts" }, "geojson", host);
    expect(r.url).toBe(`${FILE}cloud-native/districts.parquet`);
    expect(fetchJson).toHaveBeenCalledWith(`${FILE}stac/boundaries/catalog.json`, expect.anything());
  });
});

describe("the memo after a content failure", () => {
  const without = (...keys: string[]) => {
    const doc = fixture(DISTRICTS);
    for (const key of keys) delete (doc["assets"] as Obj)[key];
    return doc;
  };
  it("a collection fixed in place is read afresh on the next resolution", async () => {
    let fixed = false;
    const { resolve, fetchJson } = resolver({
      overrides: { [DISTRICTS]: () => (fixed ? fixture(DISTRICTS) : without("data", "data-fgb", "visual", "version-2026-01-01")) },
    });
    expect((await failure(resolve({ href: DISTRICTS, asset: "data" }))).failure.code).toBe("stac-asset");
    fixed = true;
    expect(await resolve({ href: DISTRICTS, asset: "data" })).toMatchObject({ assetKey: "data" });
    expect(fetchJson).toHaveBeenCalledTimes(2);
  });
});

describe("an explicit asset: must be a format the type reads", () => {
  it("asset: visual (PMTiles) on a geojson source is a stac-asset failure with the listing", async () => {
    const { resolve } = resolver();
    const e = await failure(resolve({ href: DISTRICTS, asset: "visual" }));
    expect(e.failure).toMatchObject({ code: "stac-asset", wanted: "visual", sourceType: "geojson", detail: "pmtiles" });
    expect(e.message).toContain("asset `visual` is pmtiles, which a geojson source cannot read");
    expect(e.message).toContain("data (geoparquet, data)");
    // An unknown format is not judged: the host reads the URL as today.
    expect(await resolve({ href: DISTRICTS, asset: "source" })).toMatchObject({ assetKey: "source" });
  });
});

describe("the per-resolution byte cap", () => {
  it("documents past maxTotalBytes together end the walk as too-large", async () => {
    const { resolve } = resolver({ limits: { maxTotalBytes: 1500 } });
    const e = await failure(resolve({ href: CATALOG, collection: "raster/imagery", item: "r1" }, "raster"));
    expect(e.failure).toMatchObject({ code: "too-large", format: "stac", limits: { bytes: 1500 } });
    expect(e.failure.size).toBeGreaterThan(1500);
  });

  it("defaults to 32 MiB", () => {
    expect(STAC_LIMITS.maxTotalBytes).toBe(32 * 1024 * 1024);
  });
});

describe("a waiter without a signal", () => {
  it("is counted: another waiter's abort leaves the shared fetch running", async () => {
    const seen: { signal?: AbortSignal } = {};
    let deliver: (() => void) | undefined;
    const { resolve } = resolver({
      overrides: {
        [DISTRICTS]: (opts: { signal?: AbortSignal | undefined }) =>
          new Promise<unknown>((resolveDoc) => {
            seen.signal = opts.signal;
            deliver = () => resolveDoc(fixture(DISTRICTS));
          }),
      },
    });
    const plain = resolve({ href: DISTRICTS }, "geojson");
    const a = new AbortController();
    const aborted = resolve({ href: DISTRICTS }, "vector", a.signal);
    await Promise.resolve();
    a.abort();
    await expect(aborted).rejects.toMatchObject({ name: "AbortError" });
    expect(seen.signal?.aborted).toBe(false);
    deliver!();
    expect(await plain).toMatchObject({ assetKey: "data" });
  });
});

describe("a rel: pmtiles link written as pmtiles://", () => {
  it("is read as its https URL, format pmtiles", async () => {
    const doc = fixture(DISTRICTS);
    doc["links"] = [{ rel: "pmtiles", href: "pmtiles://https://tiles.test/d.pmtiles", "pmtiles:layers": ["districts"] }];
    const { resolve } = resolver({ overrides: { [DISTRICTS]: doc } });
    expect(await resolve({ href: DISTRICTS }, "vector")).toMatchObject({ url: "https://tiles.test/d.pmtiles", format: "pmtiles" });
  });
});
