/**
 * @file The STAC resolver, as the `stac` on-demand chunk (STAC sources, U2)
 * @module @maplibre-yaml/core/formats/lib/stac
 *
 * @description
 * A `stac:` source names a STAC catalog, collection or item instead of a
 * file. This chunk (`chunks/stac.js`) turns that into the one asset the
 * source `type:` can read, as an absolute `url`, after which the existing
 * cloud-native path runs unchanged:
 *
 * 1. **Walk** (R6): the href's JSON is fetched; a catalog is walked through
 *    its `child` links breadth-first, each document once and at most
 *    `maxDocuments` of them, to the collection whose `id` is `collection:`.
 *    A catalog href needs `collection:`; a collection href's own `id` must
 *    match it when given.
 * 2. **Item** (R7): with `item:`, the collection's `item` links are fetched
 *    in order — those whose path carries `/<item>.json` or `/<item>/` first —
 *    until an item with that `id` answers, at most `maxItemFetches` of them.
 * 3. **Asset** (R8): `version:` narrows the assets to `version-<version>`;
 *    `asset:` takes a key, then a role; else the type's own rules — a
 *    `geojson` source takes a `data` asset that is GeoParquet, then
 *    FlatGeobuf, then GeoJSON; a `vector` source the `rel: pmtiles` link
 *    (with its `pmtiles:layers`, R12), then a PMTiles asset with role
 *    `visual`, then `data`; a `raster` or `raster-dem` source a COG with role
 *    `data`, then `visual` or `overview`.
 * 4. **Href** (R10, R11): resolved against the document that holds it;
 *    `http:` and `https:` only, or the root document's own scheme (a local
 *    `file:` catalog in the CLI) — for every link the walk follows too. The format comes from the media type
 *    ({@link MEDIA_TYPE_FORMATS}), else the host reads the extension as today.
 *
 * The resolution also carries what the host frames and credits with: the
 * item `bbox`, else the collection's `extent.spatial.bbox[0]` (R15), and an
 * attribution from the providers with roles `producer` or `licensor` and
 * the SPDX `license` (R16). Each absolute JSON URL is fetched once per page
 * ({@link clearStacMemo} for tests), the promise shared by every waiter, and
 * dropped again on failure so `reload()` asks afresh (R13).
 *
 * Imports core as types only, plus two leaves it carries a copy of
 * (formats/detect for the extension table, utils/suggest for did-you-mean);
 * what it needs from core — the fetch, URL resolution, the plain-language
 * failure — comes in as a {@link StacHost} (renderer/stac-host.ts). Every
 * failure is a `FormatFailure` of format `stac`, worded by the message
 * catalogue in the main bundle.
 */

import type { CloudFormat } from "../detect";
import type { FormatFailure, StacAssetFact } from "../errors";
import type { StacHost, StacLimits } from "../../renderer/stac-host";
import { formatFromUrl, schemeFormat, stripScheme } from "../detect";
import { suggest } from "../../utils/suggest";

export type { StacHost, StacLimits };
// This chunk words the failures it raises (ml-7qa.5 U4): the seam registers it as the chunk loads.
export { describeStacReaderFailure as describeFailure } from "../wording/stac";

/** The normalized `stac:` of a source: a string `stac:` is `{ href }`. */
export interface StacSpec {
  /** The URL of a STAC catalog, collection or item JSON. */
  href: string;
  /** A collection id, when `href` is a catalog (or to check a collection's own). */
  collection?: string | undefined;
  /** An item id among the collection's `item` links. */
  item?: string | undefined;
  /** An asset key, else a role. */
  asset?: string | undefined;
  /** The suffix of a `version-<version>` asset key (Portolan's archive assets). */
  version?: string | undefined;
}

/** The source types a `stac:` may sit on. */
export type StacSourceType = "geojson" | "vector" | "raster" | "raster-dem";

/** A format a media type names: a cloud-native one, or plain GeoJSON. */
export type StacFormat = CloudFormat | "geojson";

/** What a `stac:` resolves to. */
export interface StacResolution {
  /** The asset's absolute URL (`http:` or `https:`). */
  url: string;
  /** The format the asset's media type names; absent, the host reads the URL as today. */
  format?: StacFormat | undefined;
  /** Providers and license, when the documents carry any (the host applies it unless the source has one). */
  attribution?: string | undefined;
  /** The item `bbox`, else the collection extent, `[west, south, east, north]`. */
  bbox?: [number, number, number, number] | undefined;
  /** A `rel: pmtiles` link's `pmtiles:layers`: the layer names its tiles hold. */
  pmtilesLayers?: string[] | undefined;
  /** The URL of the document the asset was taken from (an item's or a collection's). */
  documentUrl: string;
  /** The asset's key; absent for a `rel: pmtiles` link. */
  assetKey?: string | undefined;
}

/** The caps a resolution runs under unless the host says otherwise (R13). */
export const STAC_LIMITS: StacLimits = { maxDocuments: 64, maxItemFetches: 200, maxBytes: 8 * 1024 * 1024, maxTotalBytes: 32 * 1024 * 1024 };

// ---------------------------------------------------------------------------
// Media types (R11)
// ---------------------------------------------------------------------------

/**
 * The media types an asset or link may declare, and the format each names.
 * Matched on the essence and the parameters listed here, case-insensitively
 * and in any order; a media type with more parameters than listed still
 * matches (`image/tiff; application=geotiff; profile=cloud-optimized;
 * charset=binary` is still a COG).
 */
export const MEDIA_TYPE_FORMATS: Readonly<Record<string, StacFormat>> = {
  "application/vnd.apache.parquet": "geoparquet",
  "application/vnd.pmtiles": "pmtiles",
  "image/tiff; application=geotiff; profile=cloud-optimized": "cog",
  "application/vnd.flatgeobuf": "flatgeobuf",
  "application/flatgeobuf": "flatgeobuf",
  "application/geo+json": "geojson",
};

interface MediaType {
  essence: string;
  params: Map<string, string>;
}

/** `type/subtype; a=b; c="d"` → its lower-cased essence and parameters. */
function parseMediaType(type: string): MediaType {
  const [essence = "", ...rest] = type.split(";");
  const params = new Map<string, string>();
  for (const part of rest) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    params.set(part.slice(0, eq).trim().toLowerCase(), part.slice(eq + 1).trim().replace(/^"(.*)"$/, "$1").toLowerCase());
  }
  return { essence: essence.trim().toLowerCase(), params };
}

const KNOWN_TYPES = Object.entries(MEDIA_TYPE_FORMATS).map(([type, format]) => [parseMediaType(type), format] as const);

/** The format a media type names, or undefined for one the table doesn't list. */
export function formatOfMediaType(type: unknown): StacFormat | undefined {
  if (typeof type !== "string") return undefined;
  const given = parseMediaType(type);
  for (const [known, format] of KNOWN_TYPES) {
    if (known.essence !== given.essence) continue;
    let fits = true;
    for (const [k, v] of known.params) {
      if (given.params.get(k) !== v) {
        fits = false;
        break;
      }
    }
    if (fits) return format;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

type Kind = "catalog" | "collection" | "item";

/** A fetched STAC document, with the URL it came from (what its hrefs resolve against). */
interface Loaded {
  doc: Obj;
  kind: Kind;
  url: string;
}

interface Link {
  href: string;
  type?: string | undefined;
  layers?: string[] | undefined;
}

/** The document's links with `rel`, in order, those with a string `href`. */
function linksOf(doc: Obj, rel: string): Link[] {
  if (!Array.isArray(doc["links"])) return [];
  const out: Link[] = [];
  for (const link of doc["links"]) {
    if (!isObject(link) || link["rel"] !== rel) continue;
    const href = str(link["href"]);
    if (href === undefined) continue;
    const layers = link["pmtiles:layers"];
    out.push({
      href,
      type: str(link["type"]),
      layers: Array.isArray(layers) ? layers.filter((l): l is string => typeof l === "string") : undefined,
    });
  }
  return out;
}

/** An asset of a document, with the format its media type or extension names. */
interface Asset {
  key: string;
  href: string;
  type?: string | undefined;
  roles: string[];
  format?: StacFormat | undefined;
}

/** The document's assets with a string `href`, in key order. */
function assetsOf(doc: Obj): Asset[] {
  const assets = doc["assets"];
  if (!isObject(assets)) return [];
  const out: Asset[] = [];
  for (const [key, asset] of Object.entries(assets)) {
    if (!isObject(asset)) continue;
    const href = str(asset["href"]);
    if (href === undefined) continue;
    const type = str(asset["type"]);
    const roles = Array.isArray(asset["roles"]) ? asset["roles"].filter((r): r is string => typeof r === "string") : [];
    const format = formatOfMediaType(type) ?? formatFromUrl(href) ?? (/\.geojson(?:[?#]|$)/i.test(href) ? "geojson" : undefined);
    out.push({ key, href, type, roles, format });
  }
  return out;
}

/** The `type` of a STAC 1.x document, as the kind the resolver works in. */
function kindOf(doc: Obj): Kind | undefined {
  switch (doc["type"]) {
    case "Catalog":
      return "catalog";
    case "Collection":
      return "collection";
    case "Feature":
      return "item";
    default:
      return undefined;
  }
}

/** The `document` fact for a failure about `node`. */
function documentFact(node: Loaded): FormatFailure["document"] {
  return { kind: node.kind, id: str(node.doc["id"]) };
}

/** `v` as `[west, south, east, north]`: a 2-D bbox, or a 3-D one with its heights dropped. */
function bbox4(v: unknown): [number, number, number, number] | undefined {
  if (!Array.isArray(v) || !v.every((n) => typeof n === "number" && Number.isFinite(n))) return undefined;
  const b = v as number[];
  if (b.length === 4) return [b[0]!, b[1]!, b[2]!, b[3]!];
  if (b.length === 6) return [b[0]!, b[1]!, b[3]!, b[4]!];
  return undefined;
}

/** A collection's overall extent: `extent.spatial.bbox[0]`. */
function collectionBbox(doc: Obj | undefined): [number, number, number, number] | undefined {
  const extent = doc?.["extent"];
  const spatial = isObject(extent) ? extent["spatial"] : undefined;
  const bbox = isObject(spatial) ? spatial["bbox"] : undefined;
  return Array.isArray(bbox) ? bbox4(bbox[0]) : undefined;
}

/** The decoded path of an absolute URL, for the item-id shortcut. */
function pathOf(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname);
  } catch {
    return url.replace(/[?#].*$/, "");
  }
}

/** A URL's file name without its extension. */
function stemOf(url: string): string {
  const name = pathOf(url).split("/").filter(Boolean).pop() ?? url;
  return name.replace(/\.[^.]+$/, "");
}

// ---------------------------------------------------------------------------
// Fetching: one promise per absolute URL per page, shared by every waiter
// (R13). A waiter's abort leaves the fetch to the others; the last waiter's
// cancels it. A failed fetch is dropped, so the next resolution asks again;
// so is every document a resolution read when what they hold failed it
// (a collection fixed in place answers `reload()`).
// ---------------------------------------------------------------------------

interface Memo {
  promise: Promise<unknown>;
  controller: AbortController;
  waiting: number;
  settled: boolean;
}

const memo = new Map<string, Memo>();

/** Forget every fetched document (tests; a page never needs to). */
export function clearStacMemo(): void {
  memo.clear();
}

/** The `AbortError` a signal stands for: its reason, else a fresh one. */
function abortReason(signal: AbortSignal): unknown {
  const reason = (signal as { reason?: unknown }).reason;
  if (reason !== undefined) return reason;
  return typeof DOMException !== "undefined"
    ? new DOMException("The operation was aborted.", "AbortError")
    : Object.assign(new Error("The operation was aborted."), { name: "AbortError" });
}

/** A timed-out resolution's reason: aborts the fetches, and is worded as a `stac-fetch` failure. */
function timeoutReason(ms: number): Error {
  return Object.assign(new Error(`timed out after ${ms / 1000} s`), { name: "TimeoutError" });
}

const isAbort = (error: unknown): boolean => (error as { name?: unknown } | null)?.name === "AbortError";

/** The document at `url`, fetched once per page, awaited under `signal`. */
function fetchDocument(url: string, host: StacHost, limits: StacLimits, signal: AbortSignal | undefined): Promise<unknown> {
  if (signal?.aborted) return Promise.reject(abortReason(signal));
  let entry = memo.get(url);
  if (!entry) {
    const controller = new AbortController();
    const made: Memo = { controller, waiting: 0, settled: false, promise: Promise.resolve() };
    made.promise = host.fetchJson(url, { signal: controller.signal, maxBytes: limits.maxBytes }).then(
      (doc) => {
        made.settled = true;
        return doc;
      },
      (error: unknown) => {
        made.settled = true;
        if (memo.get(url) === made) memo.delete(url);
        throw error;
      }
    );
    memo.set(url, made);
    entry = made;
  }
  // Every waiter counts, with a signal or without: only the last one's abort cancels the fetch.
  const shared = entry;
  shared.waiting++;
  return new Promise((resolve, reject) => {
    let active = true;
    const leave = () => {
      if (!active) return;
      active = false;
      signal?.removeEventListener("abort", onAbort);
      shared.waiting--;
    };
    const onAbort = () => {
      leave();
      if (shared.waiting === 0 && !shared.settled) {
        shared.controller.abort();
        if (memo.get(url) === shared) memo.delete(url);
      }
      reject(abortReason(signal!));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    shared.promise.then(
      (doc) => {
        leave();
        resolve(doc);
      },
      (error: unknown) => {
        leave();
        reject(error);
      }
    );
  });
}

/** What the host's fetch threw, as the catalogue's failure (aborts pass through). */
function classify(error: unknown, url: string, host: StacHost, limits: StacLimits): unknown {
  // An abort, or a URL the page's allowedOrigins refused (ml-k8l, worded by core).
  if (isAbort(error) || (error as { name?: unknown } | null)?.name === "OriginRefused") return error;
  const e = error as { name?: unknown; status?: unknown; statusText?: unknown; size?: unknown; message?: unknown } | null;
  const base = { format: "stac" as const, url };
  if (typeof e?.status === "number") {
    return host.formatError({ ...base, code: "http", status: e.status, statusText: str(e.statusText) });
  }
  if (e?.name === "BodyTooLarge") {
    return host.formatError({
      ...base,
      code: "too-large",
      size: typeof e.size === "number" ? e.size : undefined,
      limits: { bytes: limits.maxBytes },
      sizeIsFile: true,
    });
  }
  if (e?.name === "SyntaxError") return host.formatError({ ...base, code: "stac-fetch", detail: "not JSON" });
  if (e?.name === "TimeoutError") return host.formatError({ ...base, code: "stac-fetch", detail: String(e.message) });
  // Node's fetch says why (`cause.code`: ECONNREFUSED, ENOTFOUND…); a
  // browser's can't tell a CORS refusal from a host that is down. Without a
  // `document` there is no page for CORS to protect: the host is what failed.
  const cause = (e as { cause?: { code?: unknown; message?: unknown } } | null)?.cause;
  const code = typeof cause?.code === "string" ? cause.code : undefined;
  if (code !== undefined || typeof document === "undefined") {
    return host.formatError({ ...base, code: "stac-unreachable", detail: code ?? String(cause?.message ?? e?.message ?? error) });
  }
  return host.formatError({ ...base, code: "cors", detail: String(e?.message ?? error) });
}

/** One resolution's state: what it runs under, the root's scheme, what it has read. */
interface Ctx {
  host: StacHost;
  limits: StacLimits;
  signal: AbortSignal | undefined;
  /** The root document's scheme (`https:`, or `file:` for the CLI's local catalog). */
  scheme: string;
  /** The URLs read, dropped from the memo when what they hold fails the resolution. */
  touched: string[];
  /** The bytes of JSON read so far (R13's per-resolution cap). */
  bytes: number;
}

/** A URL's scheme, lower-cased, with its colon. */
const schemeOf = (url: string): string => url.slice(0, url.indexOf(":") + 1).toLowerCase();

/**
 * `href` made absolute against `node`'s URL, refused as `stac-scheme`
 * unless it is `http:`, `https:` or the root's own scheme: a remote catalog
 * can't send the walk to a `file:` path, a local catalog walks its own.
 */
function follow(href: string, node: Loaded, ctx: Ctx, wanted?: string): string {
  const url = ctx.host.absoluteUrl(href, node.url);
  const scheme = schemeOf(url);
  if (scheme === "http:" || scheme === "https:" || scheme === ctx.scheme) return url;
  throw ctx.host.formatError({ code: "stac-scheme", format: "stac", url: node.url, document: documentFact(node), wanted, href: url });
}

const sizes = new WeakMap<object, number>();

/** The STAC document at `url`: fetched, parsed, and of a kind the resolver works in. */
async function loadDocument(url: string, ctx: Ctx): Promise<Loaded> {
  const { host, limits } = ctx;
  let raw: unknown;
  try {
    raw = await fetchDocument(url, host, limits, ctx.signal);
  } catch (error) {
    throw classify(error, url, host, limits);
  }
  ctx.touched.push(url);
  if (typeof raw === "object" && raw !== null) {
    let size = sizes.get(raw);
    if (size === undefined) sizes.set(raw, (size = JSON.stringify(raw).length));
    ctx.bytes += size;
    if (limits.maxTotalBytes && ctx.bytes > limits.maxTotalBytes) {
      throw host.formatError({ code: "too-large", format: "stac", url, size: ctx.bytes, limits: { bytes: limits.maxTotalBytes }, sizeIsFile: true });
    }
  }
  if (!isObject(raw)) {
    throw host.formatError({ code: "stac-fetch", format: "stac", url, detail: Array.isArray(raw) ? "a JSON array, not an object" : "not a JSON object" });
  }
  const kind = kindOf(raw);
  if (!kind) {
    throw host.formatError({
      code: "stac-fetch",
      format: "stac",
      url,
      detail: `its \`type\` is ${raw["type"] === undefined ? "missing" : JSON.stringify(raw["type"])}, not Catalog, Collection or Feature`,
    });
  }
  return { doc: raw, kind, url };
}

// ---------------------------------------------------------------------------
// The walk (R6) and the item lookup (R7)
// ---------------------------------------------------------------------------

/**
 * The collection `wanted` under `root`, breadth-first through `child` links,
 * each document once and at most `maxDocuments` in all. Without `wanted`,
 * or when the cap is reached first, the failure lists the collection ids
 * the walk found.
 */
async function findCollection(root: Loaded, wanted: string | undefined, ctx: Ctx): Promise<Loaded> {
  const { host, limits } = ctx;
  const found: string[] = [];
  const seen = new Set<string>([root.url]);
  const queue: string[] = [];
  const visit = (node: Loaded) => {
    const id = str(node.doc["id"]);
    if (node.kind === "collection" && id !== undefined) found.push(id);
    for (const link of linksOf(node.doc, "child")) {
      const url = follow(link.href, node, ctx);
      if (!seen.has(url)) {
        seen.add(url);
        queue.push(url);
      }
    }
  };
  visit(root);
  let fetched = 1;
  while (queue.length > 0 && fetched < limits.maxDocuments) {
    const node = await loadDocument(queue.shift()!, ctx);
    fetched++;
    if (wanted !== undefined && node.kind === "collection" && node.doc["id"] === wanted) return node;
    visit(node);
  }
  throw host.formatError({
    code: "stac-collection",
    format: "stac",
    url: root.url,
    document: documentFact(root),
    wanted,
    children: found,
    suggestion: wanted === undefined ? undefined : suggest(wanted, found),
  });
}

/**
 * The item `wanted` among `collection`'s `item` links: the links whose path
 * carries `/<wanted>.json` or `/<wanted>/` are fetched first, then the rest
 * in order, at most `maxItemFetches` in all. The failure lists the first
 * twenty items by id (or by file name, where one wasn't fetched).
 */
async function findItem(collection: Loaded, wanted: string, ctx: Ctx): Promise<Loaded> {
  const links = [...new Set(linksOf(collection.doc, "item").map((link) => follow(link.href, collection, ctx)))];
  const likely = links.filter((url) => {
    const path = pathOf(url);
    return path.includes(`/${wanted}.json`) || path.includes(`/${wanted}/`);
  });
  const ordered = [...likely, ...links.filter((url) => !likely.includes(url))];
  const ids = new Map<string, string>();
  let fetched = 0;
  for (const url of ordered) {
    if (fetched >= ctx.limits.maxItemFetches) break;
    const node = await loadDocument(url, ctx);
    fetched++;
    const id = str(node.doc["id"]);
    if (node.kind === "item" && id === wanted) return node;
    if (id !== undefined) ids.set(url, id);
  }
  throw ctx.host.formatError({
    code: "stac-item",
    format: "stac",
    url: collection.url,
    document: documentFact(collection),
    wanted,
    items: links.slice(0, 20).map((url) => ids.get(url) ?? stemOf(url)),
  });
}

// ---------------------------------------------------------------------------
// Asset selection (R8, R9)
// ---------------------------------------------------------------------------

/** The chosen asset or link: what the resolution is built from. */
interface Picked {
  href: string;
  type?: string | undefined;
  key?: string | undefined;
  layers?: string[] | undefined;
}

/** The formats a source type reads. */
const READS: Record<StacSourceType, readonly StacFormat[]> = {
  geojson: ["geoparquet", "flatgeobuf", "geojson"],
  vector: ["pmtiles"],
  raster: ["cog", "pmtiles"],
  "raster-dem": ["cog", "pmtiles"],
};

/** An asset as a `stac-asset` listing names it. */
function assetFact(a: Asset): StacAssetFact {
  return { key: a.key, format: a.format ?? a.type, roles: a.roles };
}

/** The first of `assets` carrying `format` and any of `roles`. */
function firstWith(assets: Asset[], format: StacFormat, roles: readonly string[]): Asset | undefined {
  return assets.find((a) => a.format === format && roles.some((r) => a.roles.includes(r)));
}

/** The type's own rules over `assets` (and, for `vector`, the document's `rel: pmtiles` link). */
function byType(target: Loaded, assets: Asset[], sourceType: StacSourceType, withLinks: boolean): Picked | undefined {
  switch (sourceType) {
    case "geojson":
      for (const format of READS.geojson) {
        const a = firstWith(assets, format, ["data"]);
        if (a) return a;
      }
      return undefined;
    case "vector": {
      const link = withLinks ? linksOf(target.doc, "pmtiles")[0] : undefined;
      // `pmtiles://https://…` is MapLibre's spelling of the same archive.
      if (link) return { href: stripScheme(link.href), type: link.type ?? "application/vnd.pmtiles", layers: link.layers };
      return firstWith(assets, "pmtiles", ["visual"]) ?? firstWith(assets, "pmtiles", ["data"]);
    }
    case "raster":
    case "raster-dem":
      return firstWith(assets, "cog", ["data"]) ?? firstWith(assets, "cog", ["visual", "overview"]);
  }
}

/** The asset or link of `target` for the source, by `version:`, `asset:`, then the type's rules. */
function pickAsset(target: Loaded, sourceType: StacSourceType, spec: StacSpec, host: StacHost): Picked {
  const all = assetsOf(target.doc);
  const fail = (extra: Partial<FormatFailure>) =>
    host.formatError({
      code: "stac-asset",
      format: "stac",
      url: target.url,
      document: documentFact(target),
      sourceType,
      assets: all.map(assetFact),
      ...extra,
    });
  let candidates = all;
  if (spec.version !== undefined) {
    const key = `version-${spec.version}`;
    candidates = all.filter((a) => a.key === key);
    if (candidates.length === 0) {
      throw host.formatError({
        code: "stac-version",
        format: "stac",
        url: target.url,
        document: documentFact(target),
        wanted: spec.version,
        versions: all.filter((a) => a.key.startsWith("version-")).map((a) => a.key.slice("version-".length)),
      });
    }
  }
  if (spec.asset !== undefined) {
    const wanted = spec.asset;
    const byRole = candidates.filter((a) => a.roles.includes(wanted));
    const chosen = candidates.find((a) => a.key === wanted) ?? (byRole.length === 1 ? byRole[0] : undefined);
    // A format the type can't read is refused here, not drawn empty; an unknown one is left to the URL, as for `url:`.
    if (chosen?.format !== undefined && !READS[sourceType].includes(chosen.format)) throw fail({ wanted, detail: chosen.format });
    if (chosen) return chosen;
    if (byRole.length > 1) throw fail({ wanted, assets: byRole.map(assetFact), ambiguous: true });
    throw fail({ wanted, suggestion: suggest(wanted, candidates.map((a) => a.key)) });
  }
  if (spec.version !== undefined) {
    // The one archive asset: the type must read its format; its role is `archive`.
    const archive = candidates[0]!;
    if (archive.format !== undefined && READS[sourceType].includes(archive.format)) return archive;
    throw fail({ assets: candidates.map(assetFact) });
  }
  const picked = byType(target, candidates, sourceType, true);
  if (picked) return picked;
  const itemCount = target.kind === "collection" && spec.item === undefined ? linksOf(target.doc, "item").length : 0;
  throw fail(itemCount > 0 ? { itemCount } : {});
}

// ---------------------------------------------------------------------------
// Attribution (R16)
// ---------------------------------------------------------------------------

/** `license` values that aren't an SPDX identifier (STAC 1.0's and 1.1's placeholders). */
const NOT_SPDX = new Set(["proprietary", "various", "other"]);

/** The provider names with roles `producer` or `licensor`, in order, once each. */
function providerNames(doc: Obj | undefined): string[] {
  const providers = doc?.["providers"];
  if (!Array.isArray(providers)) return [];
  const names: string[] = [];
  for (const p of providers) {
    if (!isObject(p)) continue;
    const name = str(p["name"]);
    const roles = Array.isArray(p["roles"]) ? p["roles"] : [];
    if (name && (roles.includes("producer") || roles.includes("licensor")) && !names.includes(name)) names.push(name);
  }
  return names;
}

/** The provider names of the first of `docs` that names any, and the first SPDX license among them. */
function credits(docs: (Obj | undefined)[]): { names: string[]; license: string | undefined } {
  let names: string[] = [];
  let license: string | undefined;
  for (const doc of docs) {
    if (names.length === 0) names = providerNames(doc);
    const id = str(doc?.["license"]);
    if (license === undefined && id && !NOT_SPDX.has(id.toLowerCase())) license = id;
  }
  return { names, license };
}

/**
 * "Producer, Licensor · SPDX-ID" from `docs` (an item, its `properties`,
 * then its collection — each half from the first document that has it);
 * undefined when none does.
 */
function attributionOf(docs: (Obj | undefined)[]): string | undefined {
  const { names, license } = credits(docs);
  const parts = [names.join(", "), license ?? ""].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

// ---------------------------------------------------------------------------
// The resolution
// ---------------------------------------------------------------------------

/** `signal` with a timeout folded in, when the limits ask for one. */
function withTimeout(signal: AbortSignal | undefined, ms: number | undefined): { signal: AbortSignal | undefined; dispose: () => void } {
  if (!ms || !(ms > 0)) return { signal, dispose: () => undefined };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(timeoutReason(ms)), ms);
  const onAbort = () => controller.abort(signal ? abortReason(signal) : undefined);
  if (signal?.aborted) onAbort();
  else signal?.addEventListener("abort", onAbort, { once: true });
  return {
    signal: controller.signal,
    dispose: () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    },
  };
}

/**
 * Resolve a source's `stac:` to the asset a source of `sourceType` reads.
 *
 * @throws {FormatError} (format `stac`) for every failure but an abort,
 *   which rejects with the signal's reason: `http`, `cors`, `too-large` or
 *   `stac-fetch` for a document that didn't load, `stac-collection`,
 *   `stac-item`, `stac-asset`, `stac-version` and `stac-scheme` for one that
 *   did (each listing what the document has).
 */
export async function resolveStac(spec: StacSpec, sourceType: StacSourceType, host: StacHost, signal?: AbortSignal): Promise<StacResolution> {
  const limits: StacLimits = { ...STAC_LIMITS, ...host.limits };
  const timed = withTimeout(signal, limits.timeoutMs);
  const root = host.absoluteUrl(spec.href);
  const ctx: Ctx = { host, limits, signal: timed.signal, scheme: schemeOf(root), touched: [], bytes: 0 };
  try {
    return await resolve(root, spec, sourceType, ctx);
  } catch (error) {
    // What the documents hold failed it (not their transport): read them afresh next time.
    if (/^stac-(?!unreachable)/.test((error as { failure?: { code?: string } }).failure?.code ?? "")) {
      for (const url of ctx.touched) memo.delete(url);
    }
    throw error;
  } finally {
    timed.dispose();
  }
}

async function resolve(root: string, spec: StacSpec, sourceType: StacSourceType, ctx: Ctx): Promise<StacResolution> {
  const { host } = ctx;
  const first = await loadDocument(root, ctx);
  let collection: Loaded | undefined;
  let target: Loaded;
  switch (first.kind) {
    case "catalog":
      collection = await findCollection(first, spec.collection, ctx);
      target = collection;
      break;
    case "collection": {
      const id = str(first.doc["id"]);
      if (spec.collection !== undefined && id !== spec.collection) {
        throw host.formatError({
          code: "stac-collection",
          format: "stac",
          url: first.url,
          document: documentFact(first),
          wanted: spec.collection,
          children: id === undefined ? [] : [id],
        });
      }
      collection = first;
      target = first;
      break;
    }
    case "item": {
      const of = str(first.doc["collection"]);
      if (spec.collection !== undefined && of !== undefined && of !== spec.collection) {
        throw host.formatError({ code: "stac-collection", format: "stac", url: first.url, document: documentFact(first), wanted: spec.collection, children: [of] });
      }
      const id = str(first.doc["id"]);
      if (spec.item !== undefined && id !== spec.item) {
        throw host.formatError({ code: "stac-item", format: "stac", url: first.url, document: documentFact(first), wanted: spec.item, items: id === undefined ? [] : [id] });
      }
      target = first;
    }
  }
  if (target.kind === "collection" && spec.item !== undefined) target = await findItem(target, spec.item, ctx);

  const picked = pickAsset(target, sourceType, spec, host);
  // http(s), or a local catalog's own `file:` (the CLI inlines or references it as a local path).
  const url = follow(stripScheme(picked.href), target, ctx, picked.key);

  // An item reached directly: its collection (the `collection` link, else
  // `parent`) frames and credits it when the item itself doesn't. Best
  // effort — a collection that doesn't load leaves the item's own facts.
  const item = target.kind === "item" ? target : undefined;
  const properties = isObject(item?.doc["properties"]) ? (item.doc["properties"] as Obj) : undefined;
  let bbox = item ? bbox4(item.doc["bbox"]) : undefined;
  const own = item ? credits([item.doc, properties]) : undefined;
  if (item && own && collection === undefined && (bbox === undefined || own.names.length === 0 || own.license === undefined)) {
    const link = linksOf(item.doc, "collection")[0] ?? linksOf(item.doc, "parent")[0];
    if (link) {
      collection = await loadDocument(follow(link.href, item, ctx), ctx).then(
        (node) => (node.kind === "collection" ? node : undefined),
        (error: unknown) => {
          if (isAbort(error)) throw error;
          return undefined;
        }
      );
    }
  }
  bbox ??= collectionBbox(collection?.doc);
  const attribution = attributionOf([item?.doc, properties, collection?.doc]);

  return {
    url,
    format: formatOfMediaType(picked.type) ?? schemeFormat(picked.href),
    attribution,
    bbox,
    pmtilesLayers: picked.layers,
    documentUrl: target.url,
    assetKey: picked.key,
  };
}
