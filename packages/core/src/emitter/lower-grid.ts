/**
 * @file Grid sources on emit (ml-nb1.2, U5)
 * @module @maplibre-yaml/core/emitter/lower-grid
 *
 * @description
 * A `type: grid` source is a regular raster field maplibre-yaml decodes and
 * samples itself; MapLibre has no such source and refuses a style that
 * carries one. So the projection removes it from `style.sources` and keeps
 * its declaration under the style's root `metadata`, the slot the style spec
 * reserves for exactly this kind of carried-along data, keyed by source id
 * under {@link GRID_SOURCES_METADATA_KEY}. A maplibre-yaml renderer handed
 * the emitted style can recover the field from there.
 *
 * The drop is a `contract` warning, not a `lossy` one: only `flow` and
 * `field` layers draw a grid, and they are reported themselves, so a grid
 * nothing draws changes nothing the map shows, and `--strict` passes. The
 * lossy cases are the layers over a grid. A `flow` or `field` layer is drawn
 * by maplibre-yaml itself, a custom WebGL layer with no style.json form
 * (flow and field layers U5, KTD12): it is dropped as an effect without a
 * fallback is, `lossy` under its own construct (`layer.flow`,
 * `layer.field`), so `--strict` refuses — and its named grid stays under
 * `metadata`. Any other layer over a grid is rejected by the parser
 * (parser/grid-checks.ts), so the projection meets one only in a model from
 * older tooling or a hand-built one; it is dropped and reported the same
 * way, under `source.grid`.
 *
 * The projection and the `source.grid`, `layer.flow` and `layer.field`
 * export-class registrations draw their wording from here, so they cannot
 * drift.
 */

import type { EmitWarning } from "./project";
import { METADATA_KEY_GRID_SOURCES } from "../brand";

type Obj = Record<string, unknown>;

/** The root `metadata` key the emitted style keeps grid declarations under, by source id. */
export const GRID_SOURCES_METADATA_KEY = METADATA_KEY_GRID_SOURCES;

/** The registration's author-facing sentence (the docs table and the emit report). */
export const GRID_ON_EMIT =
  "A grid source is not a MapLibre source, so it is absent from the emitted style's " +
  `sources; its declaration is kept under metadata["${GRID_SOURCES_METADATA_KEY}"] ` +
  "for maplibre-yaml renderers to read. Only flow and field layers draw a grid, and " +
  "they are reported (and dropped, lossy) themselves, so a grid on its own loses " +
  "nothing the map shows.";

/** The `layer.flow` / `layer.field` registrations' sentence (the docs table and the emit report). */
export const FLOW_FIELD_ON_EMIT =
  "Flow and field layers are drawn by maplibre-yaml itself, as custom WebGL layers over a " +
  "grid source, and have no style.json form: the layer is absent from the emitted style " +
  "(lossy, so --strict refuses it). A named grid source's declaration stays under " +
  `metadata["${GRID_SOURCES_METADATA_KEY}"].`;

/** Whether a source spec (named or inline) declares a grid: the schema's predicate, the renderer's too. */
export { isGridSource } from "../schemas/source.schema";

/** The result of lowering one grid source. */
export interface GridLowering {
  /** What the stash carries: the declaration's style half, as written. */
  declaration: Obj;
  warning: EmitWarning;
}

/**
 * Lower one grid source: its declaration for the metadata stash, and the
 * contract warning that says where it went.
 *
 * @param id - The source id (the stash key).
 * @param spec - The source's style half (`type`, `url`, `encoding`, geometry,
 *   `range`, `units`, `nodata`, `attribution`, `bands`). Runtime keys
 *   (`cache`, `loading`) are the caller's to report, as on every source.
 * @param path - Dotted path for the warning (`sources.<id>`).
 */
export function lowerGridSource(id: string, spec: Obj, path: string): GridLowering {
  return {
    declaration: { ...spec },
    warning: {
      path,
      kind: "contract",
      construct: "source.grid",
      exportClass: "no-export",
      message:
        `grid source \`${id}\` is not a MapLibre source; it is kept under metadata for ` +
        `maplibre-yaml renderers (metadata["${GRID_SOURCES_METADATA_KEY}"].${id}) and is ` +
        "absent from style.sources.",
    },
  };
}

/**
 * The lossy warning for a layer drawn over a grid, which the emitted style
 * cannot carry (the layer is dropped).
 *
 * @param layerId - The layer's id.
 * @param sourceId - The named grid source, or `undefined` for an inline one.
 */
export function layerOverGridWarning(layerId: string, sourceId: string | undefined): EmitWarning {
  const which = sourceId === undefined ? "an inline grid source" : `grid source \`${sourceId}\``;
  return {
    path: `layers.${layerId}.source`,
    kind: "lossy",
    construct: "source.grid",
    exportClass: "no-export",
    message:
      `layer \`${layerId}\` draws ${which}, which has no style.json form: the layer is ` +
      "absent from the emitted style. Only flow and field layers draw a grid; read its " +
      "values from page code with getGrid(id).sample(lngLat) instead.",
  };
}

/**
 * The lossy warning for a `flow` or `field` layer, which the emitted style
 * cannot carry (the layer is dropped; KTD12).
 *
 * @param layerId - The layer's id.
 * @param type - `flow` or `field`.
 * @param sourceId - The named grid source, or `undefined` for an inline one.
 */
export function flowLayerWarning(layerId: string, type: "flow" | "field", sourceId: string | undefined): EmitWarning {
  const which = sourceId === undefined ? "an inline grid source" : `grid source \`${sourceId}\``;
  return {
    path: `layers.${layerId}`,
    kind: "lossy",
    construct: `layer.${type}`,
    exportClass: "no-export",
    message:
      `${type} layer \`${layerId}\` over ${which} is drawn by maplibre-yaml itself and has no ` +
      "style.json form: the layer is absent from the emitted style." +
      (sourceId === undefined ? "" : ` The source's declaration stays under metadata["${GRID_SOURCES_METADATA_KEY}"].`),
  };
}
