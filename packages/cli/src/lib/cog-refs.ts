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

import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { cogRuntimeDraws, readCogHeader, type EmitWarning } from '@maplibre-yaml/core';
import { localDataCandidates } from './data-loader.js';
import { nodeTransport } from './transport.js';

/** The bytes a COG header fits in (the reader's own first read). */
const HEAD_BYTES = 64 * 1024;

/**
 * The largest file read whole for its header when the server ignores
 * `Range:` (`python -m http.server`). Past it the header isn't read, and a
 * header that isn't read is not reported.
 */
const WHOLE_FALLBACK_BYTES = 16 * 1024 * 1024;

/** Reads up to `length` bytes from the start of a file (injectable for tests). */
export type HeadReader = (url: string, length: number, documentPath?: string) => Promise<Uint8Array>;

/**
 * The default reader, through the CLI's transport: one ranged read of an
 * http(s) URL (the whole file, up to {@link WHOLE_FALLBACK_BYTES}, from a
 * server that ignores ranges); otherwise the first existing local
 * candidate.
 */
export const defaultHeadReader: HeadReader = async (url, length, documentPath) => {
  let href = url;
  if (!/^https?:\/\//i.test(url)) {
    const found = localDataCandidates(url, documentPath).find((file) => existsSync(file));
    if (!found) throw new Error('no file found');
    href = pathToFileURL(found).href;
  }
  try {
    const file = await nodeTransport.open(href);
    return new Uint8Array(await file.slice(0, Math.min(length, file.byteLength)));
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code !== 'no-range') throw error;
    return new Uint8Array(await nodeTransport.fetchWhole(href, { maxBytes: WHOLE_FALLBACK_BYTES })).subarray(0, length);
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
