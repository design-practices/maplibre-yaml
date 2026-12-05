/**
 * @file Check the COG sources of an exported style against the stock plugin (reprojection U5, R15)
 *
 * @description
 * An exported style draws a COG through `cog://`, the dialect of
 * `@geomatico/maplibre-cog-protocol`, which draws Web Mercator (EPSG:3857)
 * files only. maplibre-yaml's own runtime also draws a COG in
 * longitude/latitude (EPSG:4326) or in a projected CRS it has a definition
 * for (warped in the browser), so a document that shows one on the page
 * exports a style the stock plugin draws blank or misplaced. `mlym emit`
 * reads each COG's header (its first 64 KB: a local read, or one ranged
 * request) and reports a file that is not Web Mercator as `lossy`, so
 * `--strict` refuses it. A header it can't read is not reported: the
 * export's contract note about the plugin stands, and nothing is guessed.
 */

import { open } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { cogRuntimeDraws, readCogHeader, type EmitWarning } from '@maplibre-yaml/core';
import { localDataCandidates } from './data-loader.js';

/** The bytes a COG header fits in (the reader's own first read). */
const HEAD_BYTES = 64 * 1024;

/** How long one header read may take at export. */
const FETCH_TIMEOUT_MS = 30_000;

/** Reads up to `length` bytes from the start of a file (injectable for tests). */
export type HeadReader = (url: string, length: number, documentPath?: string) => Promise<Uint8Array>;

/** The default reader: one ranged request for an http(s) URL; otherwise the first existing local candidate. */
export const defaultHeadReader: HeadReader = async (url, length, documentPath) => {
  if (/^https?:\/\//i.test(url)) {
    const response = await fetch(url, {
      headers: { Range: `bytes=0-${length - 1}` },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    // A server without range support sends the whole file: keep the start only.
    const reader = response.body?.getReader();
    if (!reader) return new Uint8Array(await response.arrayBuffer()).subarray(0, length);
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (size < length) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
    }
    await reader.cancel().catch(() => undefined);
    const bytes = new Uint8Array(Math.min(size, length));
    let at = 0;
    for (const chunk of chunks) {
      const part = chunk.subarray(0, bytes.length - at);
      bytes.set(part, at);
      at += part.length;
      if (at >= bytes.length) break;
    }
    return bytes;
  }
  const found = localDataCandidates(url, documentPath).find((file) => existsSync(file));
  if (!found) throw new Error('no file found');
  const handle = await open(found, 'r');
  try {
    const bytes = new Uint8Array(length);
    const { bytesRead } = await handle.read(bytes, 0, length, 0);
    return bytes.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
};

/** The file a `cog://` URL names: the scheme and the plugin's `#` options removed. */
export function cogFileUrl(url: string): string {
  return url.replace(/^cog:\/\//i, '').replace(/#.*$/, '');
}

/**
 * Read the header of every `cog://` source in an emitted style and warn
 * (`lossy`) for a file the stock COG plugin can't draw in place.
 *
 * @returns One warning per COG source whose header says it is not Web Mercator.
 */
export async function checkCogSources(
  style: Record<string, unknown>,
  options: { documentPath?: string; reader?: HeadReader } = {}
): Promise<EmitWarning[]> {
  const reader = options.reader ?? defaultHeadReader;
  const sources = (style['sources'] ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const warnings: EmitWarning[] = [];
  for (const [id, source] of Object.entries(sources)) {
    const url = source?.['url'];
    if (typeof url !== 'string' || !/^cog:\/\//i.test(url)) continue;
    const file = cogFileUrl(url);
    let header: ReturnType<typeof readCogHeader>;
    try {
      header = readCogHeader(await reader(file, HEAD_BYTES, options.documentPath));
    } catch {
      continue;
    }
    if (typeof header === 'string' || header.webMercator) continue;
    const crs = header.crs === 'user-defined' || !header.crs ? 'a projection described by parameters' : header.crs;
    // What the runtime draws: longitude/latitude, or a projection it builds
    // (a code in its table, a citation's WKT, or GeoKeys in a method it
    // includes) — asked of core's projection module, as the runtime asks it.
    const runtimeDraws = await cogRuntimeDraws(header).catch(() => false);
    warnings.push({
      path: `sources.${id}.url`,
      kind: 'lossy',
      construct: 'format.cog',
      exportClass: 'exports',
      message: runtimeDraws
        ? `\`${file}\` is in ${crs}; the style draws it only with maplibre-yaml's runtime, not the stock ` +
          'maplibre-cog-protocol, which draws Web Mercator (EPSG:3857) files only. For a style any MapLibre page ' +
          'draws, write it in Web Mercator: `gdalwarp -t_srs EPSG:3857 -of COG in.tif out.tif`.'
        : `\`${file}\` is in ${crs}; the stock maplibre-cog-protocol draws Web Mercator (EPSG:3857) files only, ` +
          'so the style draws it blank or misplaced. Write it in Web Mercator: ' +
          '`gdalwarp -t_srs EPSG:3857 -of COG in.tif out.tif`.',
    });
  }
  return warnings;
}
