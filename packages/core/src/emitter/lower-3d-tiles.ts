/**
 * @file 3D Tiles sources and layers on emit (ml-3mwb.7.17 U2, KTD9)
 * @module @maplibre-yaml/core/emitter/lower-3d-tiles
 *
 * @description
 * A `3d-tiles` layer has no style.json form: a 3D Tiles renderer draws it as
 * a custom layer. So `mlym emit` exports its `fallback:` — a MapLibre layer
 * under the 3D Tiles layer's id, zoom range and visibility — or drops it
 * when it has none; one `lossy` warning either way (construct
 * `layer.3d-tiles`), so `--strict` refuses (R20).
 *
 * A `3d-tiles` source is not a MapLibre source: it is absent from
 * `style.sources`, and its declaration rides the style's root `metadata`
 * under {@link TILES_SOURCES_METADATA_KEY}, keyed by source id (the grid
 * sources' precedent), for a renderer that can draw it (a maplibre-yaml
 * page, a future Navara target). A Google key there is a credential: the
 * declaration carries {@link GOOGLE_MAPS_KEY_PLACEHOLDER} unless the caller
 * asked to include it (`mlym emit --include-key`, which covers every
 * provider's key). A Google source adds a contract warning with the terms
 * a page showing it must keep (R11).
 *
 * Emit never requests a tileset or a tile: the declaration is the URL as
 * written. Any later bundling or offline mode must refuse
 * `provider: google` (Google's terms forbid caching or rehosting tiles,
 * ToS 3.2.3(a)/(b)).
 */

import type { EmitWarning } from "./project";
import { GOOGLE_MAPS_KEY_PLACEHOLDER, TILES_SOURCES_METADATA_KEY } from "../tiles-words";

type Obj = Record<string, unknown>;

const isObject = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** The `source.3d-tiles` registration's sentence (the docs table and the emit report). */
export const TILES_SOURCE_ON_EMIT =
  "A 3D Tiles source is not a MapLibre source, so it is absent from the emitted style's sources; " +
  `its declaration is kept under metadata["${TILES_SOURCES_METADATA_KEY}"] (a Google key replaced by ` +
  `${GOOGLE_MAPS_KEY_PLACEHOLDER} unless --include-key). Only 3d-tiles layers draw one, and they are ` +
  "reported themselves.";

/** The `layer.3d-tiles` registration's sentence. */
export const TILES_LAYER_ON_EMIT =
  "A 3d-tiles layer is drawn by a 3D Tiles renderer as a custom layer and has no style.json form: " +
  "the emitted style carries its fallback: layer under the same id instead, or nothing when it has " +
  "none (lossy, so --strict refuses it).";

export { TILES_SOURCES_METADATA_KEY };

/** The result of lowering one `3d-tiles` source. */
export interface TilesSourceLowering {
  /** What the metadata stash carries: the declaration, key replaced unless included. */
  declaration: Obj;
  warnings: EmitWarning[];
}

/**
 * Lower one `3d-tiles` source: its declaration for the metadata stash, and
 * the warnings that say where it went (and, for Google, what a page
 * showing it must keep).
 *
 * @param id - The source id (the stash key).
 * @param spec - The source as written.
 * @param path - Dotted path for the warnings (`sources.<id>`).
 * @param includeKey - Write a Google `key:` as written (`--include-key`).
 */
export function lowerTilesSource(id: string, spec: Obj, path: string, includeKey: boolean): TilesSourceLowering {
  const declaration: Obj = { ...spec };
  const warnings: EmitWarning[] = [
    {
      path,
      kind: "contract",
      construct: "source.3d-tiles",
      exportClass: "no-export",
      message:
        `3d-tiles source \`${id}\` is not a MapLibre source; it is kept under metadata for 3D Tiles ` +
        `renderers (metadata["${TILES_SOURCES_METADATA_KEY}"].${id}) and is absent from style.sources.`,
    },
  ];
  if (spec["provider"] === "google") {
    const written = typeof spec["key"] === "string";
    if (written && !includeKey) declaration["key"] = GOOGLE_MAPS_KEY_PLACEHOLDER;
    warnings.push({
      path: `${path}.key`,
      kind: "contract",
      construct: "source.3d-tiles",
      exportClass: "no-export",
      message:
        `3d-tiles source \`${id}\` is Google Photorealistic 3D Tiles. ` +
        (written
          ? includeKey
            ? "Its declaration carries the document's Google Maps key (--include-key): anyone who can read the style can use it. "
            : `Its key is left out: the declaration reads ${GOOGLE_MAPS_KEY_PLACEHOLDER} (emit with --include-key to write it). `
          : "The document has no key: (the page supplies it). ") +
        "A page that draws it must show Google's attribution (the Google Maps logo or text, and the " +
        "tiles' copyright line), must not show it with or near a non-Google map, and must not cache " +
        "or export the tiles (Google Maps Platform Terms of Service 3.2.3).",
    });
  }
  return { declaration, warnings };
}

/** The result of lowering one `3d-tiles` layer. */
export interface TilesLayerLowering {
  /** The fallback under the layer's id, or `null` when the layer is dropped. */
  layer: Obj | null;
  warning: EmitWarning;
}

/**
 * Lower one `3d-tiles` layer (its style half, after `transformLayer`): its
 * `fallback:` under the layer's id, zoom range and visibility, or `null`.
 *
 * @param spec - The layer's style half (`id`, `type`, `source`, `paint`,
 *   `fallback`, `ground`, zoom range, `layout.visibility`).
 */
export function lowerTilesLayer(spec: Obj): TilesLayerLowering {
  const id = String(spec["id"] ?? "");
  const fallback = spec["fallback"];
  const has = isObject(fallback);
  const warning: EmitWarning = {
    path: `layers.${id}`,
    kind: "lossy",
    construct: "layer.3d-tiles",
    exportClass: "exports-with-fallback",
    message: has
      ? `3d-tiles layer \`${id}\` is drawn by a 3D Tiles renderer and has no style.json form: the ` +
        `emitted style carries its fallback (a ${String(fallback["type"])} layer) under id \`${id}\` instead.`
      : `3d-tiles layer \`${id}\` is drawn by a 3D Tiles renderer and has no style.json form, and it has ` +
        "no fallback: to export: the layer is absent from the emitted style.",
  };
  if (!has) return { layer: null, warning };
  const layer: Obj = { ...fallback, id };
  for (const key of ["minzoom", "maxzoom"]) if (spec[key] !== undefined) layer[key] = spec[key];
  const visibility = isObject(spec["layout"]) ? spec["layout"]["visibility"] : undefined;
  if (visibility === "none") layer["layout"] = { ...(isObject(layer["layout"]) ? layer["layout"] : {}), visibility };
  return { layer, warning };
}
