/**
 * @file The words of the 3D Tiles rules (ml-3mwb.7.17), shared by the checks, the renderer chunk and emit
 * @module @maplibre-yaml/core/tiles-words
 *
 * @description
 * One place for every sentence the `3d-tiles` source and layer can produce,
 * so a validation error, the map's notice and the emit report say the same
 * thing. Only lazy code imports it (the `source-checks` and `3d-tiles`
 * chunks, and the emitter): a document without 3D Tiles never downloads
 * these strings in the CDN entry.
 */

import { TILES_RUNTIME_FLOOR } from "./capabilities";

/** The package that draws a `3d-tiles` layer (name provisional: ADR-002). */
export const TILES_PACKAGE = "@maplibre-yaml/3d-tiles";

/** Where the page's Google Maps key goes, as messages name it. */
export const GOOGLE_PAGE_KEY = "google-maps-key on <ml-map>, googleMapsKey on the Astro components";

/** What `mlym emit` writes in place of a Google Maps key unless asked to include it. */
export const GOOGLE_MAPS_KEY_PLACEHOLDER = "YOUR_GOOGLE_MAPS_KEY";

/** The root `metadata` key the emitted style keeps 3D Tiles source declarations under, by source id. */
export const TILES_SOURCES_METADATA_KEY = "maplibre-yaml:3d-tiles-sources";

/** A `provider: google` document with a basemap that draws something (ToS 3.2.3(e)). */
export const GOOGLE_BASEMAP_MESSAGE =
  "Google Photorealistic 3D Tiles (provider: google) may not be shown with or near a non-Google map " +
  "(Google Maps Platform Terms of Service 3.2.3(e)), so this document can't have a basemap that draws " +
  "anything: Google's mesh is the basemap. Use an inline style with no sources, such as " +
  '{ version: 8, sources: {}, layers: [{ id: bg, type: background, paint: { background-color: "#000" } }] }. ' +
  "Your own data layers on top are fine.";

/** `terrain:` with a `3d-tiles` layer (DECISION 9: pending in 0.12). */
export const TILES_TERRAIN_MESSAGE =
  "3D Tiles over terrain is not built yet: the mesh is drawn on the map's flat ground, not on the terrain " +
  "(and Google's mesh carries its own ground, so terrain under it draws the ground twice). Remove terrain:, " +
  "or expect the mesh to float or sink where the terrain is not at sea level.";

/** The `3d-tiles` layer's notice when nothing on the page draws it. */
export function tilesNoHostMessage(layerId: string, fallback: boolean): string {
  return `The 3d-tiles layer "${layerId}" is not drawn: load ${TILES_PACKAGE} on the page to draw it. ${fallbackWords(fallback)}`;
}

/** The `3d-tiles` layer's notice below {@link TILES_RUNTIME_FLOOR}. */
export function tilesFloorMessage(layerId: string, running: string | undefined, fallback: boolean): string {
  return (
    `The 3d-tiles layer "${layerId}" is not drawn: it needs maplibre-gl ${TILES_RUNTIME_FLOOR} or later` +
    (running ? ` (running ${running})` : "") +
    `. ${fallbackWords(fallback)}`
  );
}

/** The `3d-tiles` layer's notice for a Google source with no key on the page or in the document. */
export function tilesKeylessMessage(layerId: string, fallback: boolean): string {
  return (
    `The 3d-tiles layer "${layerId}" is not drawn: its provider: google source has no key, and the page ` +
    `supplies none (${GOOGLE_PAGE_KEY}). ${fallbackWords(fallback)}`
  );
}

/** What the map shows instead. */
export function fallbackWords(fallback: boolean): string {
  return fallback ? "Its fallback: layer is shown instead." : "Nothing is drawn in its place (it has no fallback:).";
}
