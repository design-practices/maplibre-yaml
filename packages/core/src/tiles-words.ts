/**
 * @file The words of the 3D Tiles rules (ml-3mwb.7.17), shared by the checks and emit
 * @module @maplibre-yaml/core/tiles-words
 *
 * @description
 * The sentences and names the `3d-tiles` checks and the emitter share. Only
 * lazy code imports it (the `source-checks` chunk, and the emitter, which
 * the CDN entry does not carry). The map's notices are the `3d-tiles`
 * chunk's own (renderer/tiles-layers.ts): one module per chunk, so neither
 * chunk carries a copy of the other's code.
 */

import { METADATA_KEY_TILES_SOURCES } from "./brand";

/** What `mlym emit` writes in place of a Google Maps key unless asked to include it. */
export const GOOGLE_MAPS_KEY_PLACEHOLDER = "YOUR_GOOGLE_MAPS_KEY";

/** The root `metadata` key the emitted style keeps 3D Tiles source declarations under, by source id. */
export const TILES_SOURCES_METADATA_KEY = METADATA_KEY_TILES_SOURCES;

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
