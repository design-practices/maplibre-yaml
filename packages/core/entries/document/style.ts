/**
 * The future `@nolli/document/style` subpath: the style block alone, its
 * schema, sugar lowering and emitter (companion
 * docs/plans/2026-12-28-002-package-map-and-upstream.md §3 seam 5). An
 * internal entry (bead ml-0vdf.23), not published.
 *
 * Its transitive imports must stay in the document package and off the
 * runtime-block side (chapters, popups, legends, live, effects params,
 * state: `RUNTIME_BLOCK_RULES` in scripts/lib/adr-002-package-map.mjs).
 * `scripts/adr-002-entry-graphs.mjs` checks that, against the allowlist in
 * `entries/allowlist.json`; `build:entries` builds it alone.
 *
 * The modules below are the map's style side (`STYLE_RULES`): the style
 * block's schemas, the GeoJSON sugar, and the emitter that projects the
 * model's style half to `style.json`.
 */

// The style block's schemas: base values, sources, layers, basemaps, `classify:`
export * from "../../src/schemas/base.schema";
export * from "../../src/schemas/source.schema";
export * from "../../src/schemas/layer.schema";
export * from "../../src/schemas/basemap.schema";
export * from "../../src/schemas/geojson.schema";
export * from "../../src/schemas/classify.schema";

// Sugar (location/locations/region/route) and its lowering
export {
  SUGAR_KEYS,
  detectSugarKey,
  project,
  expandGeoSugar,
  isSugarError,
  type SugarKey,
  type SugarError,
  type ExpandResult,
} from "../../src/model/sugar";
export { expandSugarInMapBlock, type SugarRemap, type ExpandSugarResult } from "../../src/parser/expand-sugar";

// The emitter
export {
  projectStyle,
  EmitError,
  mergeBasemap,
  resolveBasemap,
  applyRuntimeGate,
  lowerSourceFormat,
  attachSourceData,
  lowerGridSource,
  GRID_SOURCES_METADATA_KEY,
} from "../../src/emitter";
export type {
  EmitMode,
  EmitWarning,
  EmitWarningKind,
  EmitResult,
  ProjectStyleOptions,
  BasemapFetcher,
  BasemapTransport,
  ResolveBasemapOptions,
} from "../../src/emitter";

// Thematic classes: `classify:` lowers to paint expressions
export { compileClassify, resolveClassify, lowerClassifyInModel, listPalettes, findPalette, paletteColors } from "../../src/classify";
