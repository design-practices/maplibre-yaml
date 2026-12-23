/**
 * @file A Protomaps basemap's style, on demand (0.9, ml-cnv.7; ml-7qa.5 U3)
 * @module @maplibre-yaml/core/formats/protomaps-style
 *
 * @description
 * `mapStyle: { pmtiles: data/nyc.pmtiles, flavor: dark, lang: es }` (or
 * `{ key: … }` for Protomaps' hosted tiles, ml-wvt) becomes a full MapLibre
 * style, built by the `protomaps-basemap` chunk
 * (formats/protomaps-basemap.ts: the `@protomaps/basemaps` generator, the
 * style, the file checks and the renderer's loader), reached only through
 * `getDecoder("protomaps-basemap")`. What stays here is what the entry
 * needs without it: the generated style's source id (the parser and the
 * renderer's error routing read it), the download's early start, and the
 * stand-in style a page shows when the chunk can't be downloaded.
 *
 * Shared by the renderer (in the page, URLs made absolute against it) and
 * by `mlym emit` (in Node, URLs written as given).
 */

import type { ProtomapsBasemap } from "../schemas/basemap.schema";
import { protomapsBasemapOf } from "../schemas/basemap.schema";
import { absolutizeTileTemplate } from "../utils/tile-url";
import { getDecoder, prefetchDecoder } from "./decoders";

/** The id of the generated style's one source (the name Protomaps' own examples use). */
export const PROTOMAPS_SOURCE_ID = "protomaps";

/** Protomaps' hosted fonts and sprites (github.com/protomaps/basemaps-assets). */
export const PROTOMAPS_ASSETS = "https://protomaps.github.io/basemaps-assets";

/** Default glyph template. */
export const PROTOMAPS_GLYPHS = `${PROTOMAPS_ASSETS}/fonts/{fontstack}/{range}.pbf`;

/** How the URLs in the shorthand are written into the style. */
export interface ProtomapsStyleOptions {
  /**
   * The page URL relative paths resolve against (`document.baseURI`, after
   * `base` has been applied to the document). Omitted (emit), every URL is
   * written as given.
   */
  pageUrl?: string;
  /** The page's language at the map (`lang`), the label default when the basemap has it. */
  pageLanguage?: string;
}

/**
 * Build the full style for a Protomaps basemap shorthand.
 *
 * @throws Error for a flavor this version doesn't have (validation refuses
 *   it first; this guards a programmatic config); a `FormatError`
 *   (code `"chunk"`) when the generator's chunk fails to load.
 */
export async function protomapsStyle(
  spec: ProtomapsBasemap,
  options: ProtomapsStyleOptions = {}
): Promise<Record<string, unknown>> {
  const { buildProtomapsStyle } = await getDecoder("protomaps-basemap");
  return buildProtomapsStyle(spec, options);
}

/**
 * Start downloading what a Protomaps basemap needs (the style generator, and
 * the PMTiles reader for a `.pmtiles` file — not for Protomaps' hosted
 * tiles) when `basemap` is one, as soon as the document is known: the
 * basemap is on the critical path to the first frame. Never rejects; the
 * renderer reports a failure when it awaits them.
 */
export function prefetchProtomapsBasemap(basemap: unknown): void {
  const spec = protomapsBasemapOf(basemap);
  if (!spec) return;
  prefetchDecoder("protomaps-basemap");
  if (spec.pmtiles !== undefined) prefetchDecoder("pmtiles");
}

/**
 * A stand-in style for when the basemap can't be built (its generator
 * didn't download): a plain background, so the document's own layers still
 * draw. `glyphs` stays, so the document's text layers keep working.
 */
export function fallbackBasemapStyle(spec: Pick<ProtomapsBasemap, "glyphs">, pageUrl?: string): Record<string, unknown> {
  const glyphs =
    typeof spec.glyphs === "string" ? (pageUrl ? absolutizeTileTemplate(spec.glyphs, pageUrl) : spec.glyphs) : PROTOMAPS_GLYPHS;
  return {
    version: 8,
    glyphs,
    sources: {},
    layers: [{ id: "background", type: "background", paint: { "background-color": "#eeeeee" } }],
  };
}
