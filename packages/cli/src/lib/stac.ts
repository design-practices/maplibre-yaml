/**
 * @file Resolve a document's `stac:` sources from the command line (ml-37r.10 U4)
 * @module @maplibre-yaml/cli/lib/stac
 *
 * @description
 * A `stac:` source names a STAC catalog, collection or item instead of a
 * file; before `mlym emit` projects a style, and when `mlym validate
 * --resolve` asks, the catalog is read and the asset the source type reads
 * becomes its URL. The walk, the asset rules and the wording live in core
 * (`resolveStacSources`, one implementation with `<ml-map>`); this module
 * is the Node side of it — a `fetch` with the CLI's export timeout, `file:`
 * documents read from disk, the document's own location as the base for a
 * relative `stac:` — and the two things the CLI says about a failure: where
 * it is (`sources.<id>.stac`, or the layer's path for an inline source) and
 * what it is, in the resolver's words.
 */

import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  resolveStacSources,
  hasStacSources,
  type StacFormat,
  type StacResolveFailure,
  type StacResolveOptions,
  type StacResolveResult,
  type StacResolvedSource,
  type StacSourceType,
} from '@maplibre-yaml/core';
import { FETCH_TIMEOUT_MS } from './data-loader.js';

export { hasStacSources };

/** `fetchJson` as core's resolver wants it: a parsed JSON document, or a rejection it can classify. */
export type StacFetchJson = NonNullable<StacResolveOptions['fetchJson']>;

/**
 * One `GET` of a JSON document, for the resolver. Rejects the way the
 * resolver's host contract reads them: an `HTTP <status>` error carries
 * `status`, a body past `maxBytes` is `BodyTooLarge`, a body that isn't
 * JSON is the `SyntaxError`, and the caller's abort passes through. The
 * CLI's export timeout (the one `classify:` data loads under) applies to
 * every request. A `file:` URL — a `stac:` written as a path beside the
 * document — is read from disk the same way.
 */
export const fetchJsonNode: StacFetchJson = async (url, { signal, maxBytes } = {}) => {
  let text: string;
  if (/^file:/i.test(url)) {
    const bytes = await readFile(fileURLToPath(url));
    if (maxBytes !== undefined && bytes.byteLength > maxBytes) throw tooLarge(bytes.byteLength);
    text = bytes.toString('utf-8');
  } else if (/^https?:\/\//i.test(url)) {
    const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
    const response = await fetch(url, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { accept: 'application/json, application/geo+json;q=0.9, */*;q=0.1' },
    });
    if (!response.ok) {
      throw Object.assign(new Error(`HTTP ${response.status} ${response.statusText}`.trim()), {
        status: response.status,
        statusText: response.statusText,
      });
    }
    const declared = Number(response.headers.get('content-length'));
    if (maxBytes !== undefined && Number.isFinite(declared) && declared > maxBytes) throw tooLarge(declared);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (maxBytes !== undefined && bytes.byteLength > maxBytes) throw tooLarge(bytes.byteLength);
    text = new TextDecoder().decode(bytes);
  } else {
    throw new Error(`only http(s) URLs (or a file beside the document) can be read, not \`${url}\``);
  }
  return JSON.parse(text) as unknown;
};

function tooLarge(size: number): Error {
  return Object.assign(new Error(`the document is ${size} bytes`), { name: 'BodyTooLarge', size });
}

/**
 * Resolve every `stac:` source of a parsed document (v1 or v2, named and
 * inline) from Node. A relative `stac:` resolves against the document's
 * own location (as `url:` paths do at export). Nothing is fetched when the
 * document has no `stac:` source.
 *
 * @param document - The parsed document (`parseDocumentText(...).data`).
 * @param options.documentPath - The document's path on disk, the base for a relative `stac:`.
 * @param options.fetchJson - An injectable fetch (tests); default {@link fetchJsonNode}.
 */
export async function resolveDocumentStac<T>(
  document: T,
  options: { documentPath?: string | undefined; fetchJson?: StacFetchJson | undefined; signal?: AbortSignal | undefined } = {}
): Promise<StacResolveResult<T>> {
  if (!hasStacSources(document)) {
    return { document, resolved: [], failures: [], extents: {} };
  }
  return resolveStacSources(document, {
    ...(options.documentPath ? { baseUrl: pathToFileURL(resolve(options.documentPath)).href } : {}),
    fetchJson: options.fetchJson ?? fetchJsonNode,
    ...(options.signal ? { signal: options.signal } : {}),
  });
}

/** `could not resolve source "<id>": <the resolver's sentence>` — one emit error line. */
export function stacFailureLine(failure: StacResolveFailure): string {
  return `could not resolve source "${failure.sourceId}": ${failure.error.message}`;
}

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Where a `stac:` sits in the document, as a validation path: the named
 * source's `sources.<id>.stac`, or the inline source's
 * `layers.<i>.source.stac` when the failure names a layer; in format v2,
 * `style.sources.<id>.runtime.stac`. Falls back to the named form when the
 * layer isn't found.
 */
export function stacSourcePath(document: unknown, failure: { sourceId: string; layerId?: string | undefined }): string {
  const doc = isObject(document) ? document : {};
  // Format v2 keeps sources and layers under `style:`; v1 at the root.
  const [root, prefix] = isObject(doc['style']) && doc['sources'] === undefined ? [doc['style'], 'style.'] : [doc, ''];
  const stacKey = (source: unknown): string =>
    isObject(source) && isObject(source['runtime']) && source['runtime']['stac'] !== undefined ? 'runtime.stac' : 'stac';
  if (failure.layerId !== undefined && Array.isArray(root['layers'])) {
    const index = root['layers'].findIndex((layer) => isObject(layer) && layer['id'] === failure.layerId);
    const layer = index >= 0 ? (root['layers'][index] as Obj) : undefined;
    if (layer && isObject(layer['source'])) return `${prefix}layers.${index}.source.${stacKey(layer['source'])}`;
  }
  const sources = isObject(root['sources']) ? root['sources'] : {};
  return `${prefix}sources.${failure.sourceId}.${stacKey(sources[failure.sourceId])}`;
}

/**
 * The source types that read each format a `stac:` asset can name — core's
 * `FORMAT_INFO[format].types` (formats/detect.ts) plus plain GeoJSON, which
 * only a `geojson` source holds. Core's `typeReadsFormat` is not on its
 * public surface yet; this mirrors it until it is.
 */
const READERS: Readonly<Record<StacFormat, readonly StacSourceType[]>> = {
  geoparquet: ['geojson'],
  flatgeobuf: ['geojson'],
  geojson: ['geojson'],
  pmtiles: ['vector', 'raster', 'raster-dem'],
  cog: ['raster', 'raster-dem'],
};

/**
 * The resolved asset's format is one the source type cannot read (`asset:
 * visual` — PMTiles — on a `geojson` source): the sentence, or undefined
 * when the type reads it or the format is unknown (the renderer sniffs
 * the URL then, as for a plain `url:`).
 */
export function unreadableAssetMessage(source: StacResolvedSource): string | undefined {
  const { format, assetKey } = source.resolution;
  if (format === undefined) return undefined;
  const reads = READERS[format]?.includes(source.sourceType) ?? true;
  if (reads) return undefined;
  const asset = assetKey !== undefined ? `asset \`${assetKey}\`` : 'the asset';
  return `${asset} is ${format}, which a ${source.sourceType} source cannot read`;
}
