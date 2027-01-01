/**
 * @file Load a document's GeoJSON at export time (`classify: { method }`)
 * @module @maplibre-yaml/cli/lib/data-loader
 *
 * @description
 * `mlym emit` bakes computed classify breaks into the style, so it needs the
 * data a `url:` source points at. An http(s) URL is fetched. A local path
 * resolves the way the published site would serve it: a relative path
 * against the document's folder, then the site root; a root-relative path
 * (`/data/tracts.geojson`) against the nearest `public/` folder above the
 * document (Astro, Vite) or the folder itself. Every path tried is named
 * when nothing is found.
 */

import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  decodeFlatGeobuf,
  decodeGeoParquet,
  formatFromUrl,
  type ClassifyDataLoader,
  type CloudFormat,
} from '@maplibre-yaml/core';
import { nodeTransport } from './transport.js';

/** No size cap on a data load at export (as before the transport; the runtime's caps are the page's). */
const NO_CAP = { maxBytes: Number.POSITIVE_INFINITY };

/** The folders from `dir` up towards the filesystem root (at most `limit`). */
function ancestors(dir: string, limit = 8): string[] {
  const out: string[] = [];
  let current = resolve(dir);
  for (let i = 0; i < limit; i++) {
    out.push(current);
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return out;
}

/** Candidate files for a local data URL, most specific first. */
export function localDataCandidates(url: string, documentPath?: string): string[] {
  const clean = decodeURIComponent(url.replace(/[?#].*$/, ''));
  if (clean.startsWith('file:')) return [fileURLToPath(clean)];
  const docDir = documentPath ? dirname(resolve(documentPath)) : process.cwd();
  const roots = [...new Set([...ancestors(docDir), resolve(process.cwd())])];
  const candidates: string[] = [];
  if (clean.startsWith('/')) {
    for (const dir of roots) candidates.push(join(dir, 'public', clean), join(dir, clean));
  } else {
    candidates.push(resolve(docDir, clean));
    for (const dir of roots) candidates.push(join(dir, 'public', clean));
  }
  return [...new Set(candidates)];
}

/**
 * Decode a whole FlatGeobuf or GeoParquet file to a GeoJSON FeatureCollection
 * (an overview file: its canonical level). `name` labels errors. Loads core's
 * reader chunk, in Node as in the browser; `mlym emit` and `mlym breaks`
 * both decode through here.
 */
export function decodeFeatureFile(
  bytes: Uint8Array,
  format: 'flatgeobuf' | 'geoparquet',
  name: string
): Promise<unknown> {
  return format === 'geoparquet' ? decodeGeoParquet(bytes, name) : decodeFlatGeobuf(bytes, name);
}

/**
 * Where to read `url` from: an http(s) URL as it is, else the first local
 * candidate that exists, as a `file:` URL (with its path, for messages).
 *
 * @throws When no candidate exists, naming the first few tried.
 */
export function locate(url: string, documentPath?: string): { href: string; path?: string } {
  if (/^https?:\/\//i.test(url)) return { href: url };
  const candidates = localDataCandidates(url, documentPath);
  const found = candidates.find((path) => existsSync(path));
  if (!found) {
    const shown = candidates.slice(0, 4).join(', ') + (candidates.length > 4 ? ', …' : '');
    throw new Error(`no file found (looked for ${shown})`);
  }
  return { href: pathToFileURL(found).href, path: found };
}

/** A failed remote read, in the words `mlym emit` reports: the server's status, or why the request failed. */
function remoteError(error: unknown): Error {
  const e = error as { status?: unknown; statusText?: unknown; message?: unknown } | null;
  if (typeof e?.status === 'number') {
    return new Error(`the server answered ${e.status} ${typeof e.statusText === 'string' ? e.statusText : ''}`.trim());
  }
  return new Error(`the request failed (${String(e?.message ?? error)})`);
}

/** Read a FlatGeobuf or GeoParquet file (http(s) or local, same rules as below) and decode it. */
async function loadFeatureFile(
  url: string,
  format: 'flatgeobuf' | 'geoparquet',
  documentPath?: string
): Promise<unknown> {
  const { href, path } = locate(url, documentPath);
  let bytes: ArrayBuffer;
  try {
    bytes = await nodeTransport.fetchWhole(href, NO_CAP);
  } catch (error) {
    if (path !== undefined) throw error;
    throw remoteError(error);
  }
  return decodeFeatureFile(new Uint8Array(bytes), format, url);
}

/**
 * A loader for `bakeClassify`: fetches http(s) URLs, reads local paths
 * relative to `documentPath`, both through the CLI's transport. Rejects
 * with a message that says what was tried.
 */
export function createDataLoader(documentPath?: string): ClassifyDataLoader {
  return async (url: string, options?: { format?: CloudFormat }) => {
    // A FlatGeobuf or GeoParquet file (ml-cnv.3/.4) is decoded to GeoJSON,
    // so classify breaks can be computed from it like from a .geojson file.
    // The source's `format:` wins over the URL (an extensionless API URL),
    // as in the browser.
    const format = options?.format ?? formatFromUrl(url);
    if (format === 'flatgeobuf' || format === 'geoparquet') {
      return loadFeatureFile(url, format, documentPath);
    }
    const { href, path } = locate(url, documentPath);
    try {
      // fetchWhole, not fetchJson: a classify data load has never sent the STAC reads' `Accept`.
      return JSON.parse(new TextDecoder().decode(await nodeTransport.fetchWhole(href, NO_CAP))) as unknown;
    } catch (error) {
      if (path !== undefined) throw new Error(`${path} is not valid JSON (${(error as Error).message})`);
      if ((error as Error | null)?.name === 'SyntaxError') throw new Error('the response is not JSON');
      throw remoteError(error);
    }
  };
}
