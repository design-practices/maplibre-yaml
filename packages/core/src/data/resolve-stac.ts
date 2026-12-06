/**
 * @file `resolveStacSources`: a document's `stac:` sources become `url` (STAC sources, U3)
 * @module @maplibre-yaml/core/data/resolve-stac
 *
 * @description
 * A `stac:` source names a STAC catalog, collection or item instead of a
 * file (R1). Before a map is built, every such source — named under
 * `sources:` or inline on a layer — is resolved to the one asset its
 * `type:` reads (R18): the result is a structural copy of the document in
 * which each resolved source has the asset's absolute `url`, no `stac`
 * (the two are exclusive, so the copy parses as a document again), the
 * `format` the asset's media type named when the source had none, the
 * catalog's attribution when the source had none (R16), and a COG's
 * 256-pixel tiles; plus the known extents `fitTo` frames with (R15) and
 * the per-source failures, each the plain-language `FormatError` the
 * chunk worded (R13). A failed source is left as it was.
 *
 * The walk itself is the `stac` on-demand chunk (formats/lib/stac.ts),
 * loaded only when the document has a `stac:` source (R14); this module
 * is main-bundle glue: the host object (one JSON fetch with a cap, URL
 * resolution, the error factory), the scan and the write-back. `<ml-map>`
 * calls it before constructing its renderer, `mlym emit` and `mlym
 * validate --resolve` call it in Node, and a JS host does the same before
 * `new MapRenderer(...)`.
 */

import type { StacHost, StacLimits } from "../renderer/stac-host";
import type { StacResolution, StacSourceType, StacSpec } from "../formats/lib/stac";
import { getDecoder } from "../formats/decoders";
import { fetchWhole } from "../formats/http";
import { formatError } from "../formats/errors";
import { COG_TILE_SIZE } from "../formats/cog-spec";

type Obj = Record<string, unknown>;
type Extent = [number, number, number, number];

/** Options for {@link resolveStacSources}. */
export interface StacResolveOptions {
  /**
   * What a relative `stac` href resolves against. Default: the page
   * (`document.baseURI`) in a browser; in Node a relative href needs one.
   */
  baseUrl?: string;
  /** One JSON `GET`, parsed. Default: formats/http `fetchWhole` + `JSON.parse` (Node 18+ and browsers). */
  fetchJson?: StacHost["fetchJson"];
  /** Aborts every resolution still running; the call then rejects with the reason. */
  signal?: AbortSignal;
  /** The caps; the chunk's defaults where absent, with a 20 s timeout per source. */
  limits?: Partial<StacLimits>;
  /** Sources resolved at a time (default 4). */
  concurrency?: number;
  /** Set `attribution` from the catalog when the source has none (default true). */
  attribution?: boolean;
}

/** One source resolved: by its id (an inline source's is `<layerId>-source`, as the renderer names it). */
export interface StacResolvedSource {
  sourceId: string;
  layerId?: string;
  sourceType: StacSourceType;
  resolution: StacResolution;
}

/** One source that didn't resolve: a `FormatError` from the chunk, else whatever was thrown. */
export interface StacResolveFailure {
  sourceId: string;
  layerId?: string;
  error: Error;
}

/** What {@link resolveStacSources} returns. */
export interface StacResolveResult<T> {
  /** The document with every resolved source rewritten; the input itself when it has no `stac:` source. */
  document: T;
  resolved: StacResolvedSource[];
  failures: StacResolveFailure[];
  /** Known extents by source id, `[west, south, east, north]`: the item bbox, else the collection extent (R15). */
  extents: Record<string, Extent>;
}

const STAC_TYPES = new Set(["geojson", "vector", "raster", "raster-dem"]);

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** A source's `stac`, on the source (v1) or under its `runtime` (a v2 source object). */
function stacOf(source: unknown): unknown {
  if (!isObj(source)) return undefined;
  const runtime = source["runtime"];
  return source["stac"] ?? (isObj(runtime) ? runtime["stac"] : undefined);
}

/** A `stac:` source and where it sits, so the copy can be written. */
interface Site {
  sourceId: string;
  layerId?: string;
  source: Obj;
  spec: StacSpec;
  type: StacSourceType;
  /** Write the resolved source into `root`: the copy's holder of `sources` and `layers`. */
  write(root: Obj, next: Obj): void;
}

/** Where a document keeps `sources` and `layers`: at the root (v1), or under `style:` (format v2). */
const isV2 = (doc: Obj): boolean => isObj(doc["style"]) && doc["sources"] === undefined;

function sitesOf(doc: unknown): Site[] {
  const sites: Site[] = [];
  const add = (sourceId: string, source: unknown, write: Site["write"], layerId?: string) => {
    const stac = stacOf(source);
    if (stac === undefined || !isObj(source) || !STAC_TYPES.has(source["type"] as string)) return;
    const spec = (typeof stac === "string" ? { href: stac } : stac) as StacSpec;
    sites.push({ sourceId, source, spec, type: source["type"] as StacSourceType, write, ...(layerId ? { layerId } : {}) });
  };
  if (!isObj(doc)) return sites;
  const root = isV2(doc) ? (doc["style"] as Obj) : doc;
  const sources = root["sources"];
  if (isObj(sources)) {
    for (const id of Object.keys(sources)) add(id, sources[id], (out, next) => ((out["sources"] as Obj)[id] = next));
  }
  const layers = root["layers"];
  if (Array.isArray(layers)) {
    layers.forEach((layer, i) => {
      if (!isObj(layer) || typeof layer["id"] !== "string") return;
      const id = layer["id"];
      add(`${id}-source`, layer["source"], (out, next) => ((out["layers"] as unknown[])[i] = { ...layer, source: next }), id);
    });
  }
  return sites;
}

/** Whether `document` (a parsed map document, v1 or v2) has a `stac:` source, named or inline: cheap, synchronous, no chunk. */
export function hasStacSources(document: unknown): boolean {
  return sitesOf(document).length > 0;
}

/** The source as the renderer reads it: `url` for `stac`, plus what the resolution derived. */
function resolvedSource(source: Obj, r: StacResolution, attribution: boolean): Obj {
  const { stac: _stac, runtime, ...rest } = source;
  const next: Obj = { ...rest, url: r.url };
  // A v2 source (`runtime:`) keeps `format` under it: its body is the style half, and style.json has no `format`.
  let kept: Obj = next;
  if (isObj(runtime)) {
    kept = { ...runtime };
    delete kept["stac"];
  }
  if (r.format && r.format !== "geojson" && kept["format"] === undefined) kept["format"] = r.format;
  if (kept !== next && Object.keys(kept).length) next["runtime"] = kept;
  if (attribution && r.attribution && next["attribution"] === undefined) next["attribution"] = r.attribution;
  // A COG draws 256-pixel tiles: the schema's 512 default (or none) gives way, as applyCogDefaults does at parse time.
  if (r.format === "cog" && (next["tileSize"] === undefined || next["tileSize"] === 512)) next["tileSize"] = COG_TILE_SIZE;
  return next;
}

/**
 * Resolve every `stac:` source of a parsed map document (R18): named
 * `sources:` and inline `layers[].source` objects, at the root (v1) or
 * under `style:` with `stac` in the source's `runtime` (format v2).
 * Returns the input itself, without loading the chunk, when it has none.
 *
 * @throws The abort reason when `options.signal` aborts; every other
 *   failure is listed per source in `failures`.
 */
export async function resolveStacSources<T>(input: T, options: StacResolveOptions = {}): Promise<StacResolveResult<T>> {
  const sites = sitesOf(input);
  const result: StacResolveResult<T> = { document: input, resolved: [], failures: [], extents: {} };
  if (sites.length === 0) return result;
  const { signal } = options;
  let resolveStac;
  try {
    ({ resolveStac } = await getDecoder("stac"));
  } catch (error) {
    // The chunk didn't load (a `chunk` FormatError, worded): every stac source says so.
    for (const { sourceId, layerId } of sites) result.failures.push({ sourceId, ...(layerId ? { layerId } : {}), error: error as Error });
    return result;
  }
  const base = options.baseUrl ?? (typeof document === "undefined" ? undefined : document.baseURI);
  const host: StacHost = {
    fetchJson:
      options.fetchJson ??
      (async (url, o) => JSON.parse(new TextDecoder().decode((await fetchWhole(url, { signal: o.signal, maxWholeBytes: o.maxBytes })).bytes))),
    absoluteUrl: (href, b) => {
      try {
        return new URL(href, b ?? base).href;
      } catch {
        throw new Error(`\`${href}\` is relative and no baseUrl was given`);
      }
    },
    formatError,
    limits: { timeoutMs: 20_000, ...options.limits },
  };
  const doc = input as unknown as Obj;
  // The structural copy: the document, its `style:` (v2), its sources and layers.
  const out: Obj = { ...doc };
  const root: Obj = isV2(doc) ? (out["style"] = { ...(doc["style"] as Obj) }) : out;
  if (isObj(root["sources"])) root["sources"] = { ...root["sources"] };
  if (Array.isArray(root["layers"])) root["layers"] = [...root["layers"]];
  const one = async ({ sourceId, layerId, source, spec, type, write }: Site) => {
    const at = layerId ? { sourceId, layerId } : { sourceId };
    try {
      const resolution = await resolveStac(spec, type, host, signal);
      write(root, resolvedSource(source, resolution, options.attribution !== false));
      result.resolved.push({ ...at, sourceType: type, resolution });
      if (resolution.bbox) result.extents[sourceId] = resolution.bbox;
    } catch (error) {
      if (signal?.aborted) throw (signal as { reason?: unknown }).reason ?? error;
      result.failures.push({ ...at, error: error instanceof Error ? error : new Error(String(error)) });
    }
  };
  let next = 0;
  const worker = async () => {
    for (let i: number; (i = next++) < sites.length; ) await one(sites[i]!);
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, options.concurrency ?? 4), sites.length) }, worker));
  result.document = out as unknown as T;
  return result;
}
