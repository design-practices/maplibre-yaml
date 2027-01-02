/**
 * Declarative web maps with YAML configuration: the schemas, parser,
 * renderer, interactions, and data layer behind `<ml-map>`.
 *
 * The `<ml-map>` element itself lives in `@maplibre-yaml/core/components`
 * (or auto-registers via `@maplibre-yaml/core/register`); the Zod schemas are
 * also available standalone from `@maplibre-yaml/core/schemas`.
 *
 * @module @maplibre-yaml/core
 */

// `classify:` and the source checks, registered at import (ml-7qa.5 U2):
// every API here is synchronous, as before. Only the CDN entry and
// `/register` load them on first use.
import "./extensions-eager";
// …and the runtime's own (`extras`, `messages`: ADR-002 decoders split, step 4).
import "./runtime-extensions-eager";

// Schemas
export * from "./schemas";
// The grid source's declaration type (grid source, ml-nb1.2), inferred from GridSourceSchema.
export type { GridSourceConfig, TilesSourceConfig, TilesLayer } from "./types";

// Parser
export * from "./parser";

// Renderer
export * from "./renderer";

// Interactions — the named-interaction registry (types + built-in entries).
// Previously barrel-private inside renderer/; made public here.
export * from "./interactions";

// Data
export * from "./data";

// UI
export * from "./ui";

// The v2 internal model — public because it is the emitter's input type
// (`projectStyle(model)`), so exporting requires it. Named rather than
// `export *`, so widening the surface is a deliberate edit, not a side effect
// of adding a file under model/.
export {
  normalizeMapBlock,
  toModel,
  readV2Block,
  normalizeLayer,
  normalizeSource,
  denormalizeConfig,
  denormalizeLayers,
  denormalizeSources,
  denormalizeOptions,
  SOURCE_RUNTIME_KEYS,
  LAYER_RUNTIME_KEYS,
} from "./model";
export type {
  MapModel,
  StyleHalf,
  RuntimeHalf,
  CameraModel,
  LayerModel,
  SourceModel,
  V1MapInput,
} from "./model";
// GeoJSON authoring sugar (location/locations/region/route) — surfaced at the
// package root so `@maplibre-yaml/astro` can single-source its base-Feature
// shape against the core expander (U4/ml-4jq). U1 exported these from
// `./model` but not from the package root, which uses explicit named
// re-exports rather than `export *`; without this line the API is unreachable
// from `@maplibre-yaml/core`.
export {
  SUGAR_KEYS,
  detectSugarKey,
  project,
  expandGeoSugar,
  isSugarError,
} from "./model";
export type { SugarKey, SugarError, ExpandResult } from "./model";

// Extension registry — validated, normalized `x-*` blocks
export { ExtensionRegistry } from "./extensions";
export type {
  ExtensionDefinition,
  ExtensionBlock,
  ExtensionWarning,
  ExtractResult,
} from "./extensions";

// Emitter — projects the model's style half to spec-valid style.json
export {
  projectStyle,
  EmitError,
  mergeBasemap,
  resolveBasemap,
  applyRuntimeGate,
  DOCUMENT_SPRITE_ID,
  contentHash8,
  assetName,
  hatchTileSvg,
  pinSvg,
  lowerMarkers,
  buildMarkersLowering,
  MARKERS_SOURCE_ID,
  MARKERS_LAYER_ID,
  lowerFitTo,
  buildFitToLowering,
  cameraForBounds,
  FIT_TO_REFERENCE_VIEWPORT,
  DEFAULT_PIN_COLOR,
  buildSpriteIndex,
  attachSpriteAssets,
  attachSpriteImages,
  dedupeAssets,
  finalizeSpriteBaseUrl,
  imageAssetName,
  DEFAULT_PIN_WIDTH,
  DEFAULT_PIN_HEIGHT,
  lowerSourceFormat,
  attachSourceData,
  lowerGridSource,
  GRID_SOURCES_METADATA_KEY,
} from "./emitter";
export type {
  EmitDataRef,
  GridLowering,
  EmitAsset,
  EmitImageRef,
  HatchTileOptions,
  PinOptions,
  LoweredMarkers,
  MarkersLowering,
  LoweredFitTo,
  FitToLowering,
  SpriteIndexEntry,
  SpriteLayoutItem,
  SpriteSheetLayout,
} from "./emitter";
export {
  ExportClassRegistry,
  exportClasses,
  type ExportClass,
  type ExportClassDefinition,
  type ExportContext,
  type ExportLowering,
} from "./export";
export type {
  EmitMode,
  EmitWarning,
  EmitWarningKind,
  EmitResult,
  LayerPlacement,
  BasemapFetcher,
  BasemapTransport,
  ResolveBasemapOptions,
  ProjectStyleOptions,
} from "./emitter";

// The plugin slot (experimental, 0.13; RFC 2026-12-28-003 §3) — one realm-global
// registry every optional package registers in, a list per kind, an integer
// protocol per kind that core checks. The effects and tiles hooks below are
// its kind-shaped faces.
export { registerPlugin, plugin, onPlugin, EFFECTS_PROTOCOL, TILES_PROTOCOL, READER_PROTOCOL, PLUGINS_KEY } from "./plugins";
export type { Registered, PluginKind, DocumentVersions } from "./plugins";

// The reader interface (experimental, 0.13; RFC 2026-12-28-003 §4, ml-0vdf.9):
// a host's Transport, the formats plugin's Reader built on it, and the failure
// codes that cross between them. Core's own reader registers under the slot's
// `reader` kind; `plugin("reader")?.impl.createReader(transport)` builds one.
export { FORMAT_FAILURE_CODES } from "./formats/reader";
// Core's reader joins the slot as the package loads (ml-0vdf.9 U3), as it does through the map's grid sources.
import "./formats/register-reader";
// The checked phase of validation (experimental, 0.13; RFC 2026-12-28-003 §4c as
// amended, ml-0vdf.9 U4): the checks that need bytes, run through a Reader the
// caller supplies; without one, a "not checked: no reader" note per check.
export { checkRemote, REMOTE_CHECKS, NOT_CHECKED_NO_READER } from "./parser/check-remote";
export type {
  CheckRemoteOptions,
  RemoteCheck,
  RemoteCheckError,
  RemoteCheckResult,
  RemoteCheckWarning,
} from "./parser/check-remote";
export type {
  Transport,
  TransportOptions,
  BoundedTransportOptions,
  Reader,
  ReaderPlugin,
  ReaderOptions,
  Probe,
  ProbeHint,
  ReadOptions,
  ReadCallbacks,
  StacRef,
  StacOptions,
  GridOptions,
  GridDecodeSpec,
  GridLimits,
  SizeLimits,
  ColumnChoice,
} from "./formats/reader";

// Effects host hook (experimental, 0.7) — how @maplibre-yaml/effects plugs in
// without core importing it. Also the `effect:` lowering the emitter uses.
export {
  registerEffectsHost,
  getEffectsHost,
  onEffectsHost,
} from "./effects-host";
export type {
  EffectsHost,
  EffectBlock,
  EffectIssue,
  EffectLayerRef,
  EffectsAttachment,
  EffectScene,
  ScreenPassBlock,
  EffectsAttachOptions,
} from "./effects-host";
export { lowerEffectLayer, EFFECT_ON_EMIT } from "./emitter/lower-effects";
export type { EffectLowering } from "./emitter/lower-effects";

// 3D Tiles host hook (experimental, 0.12, ml-3mwb.7.17) — how a 3D Tiles
// renderer (@maplibre-yaml/3d-tiles) plugs in without core importing three.js.
export { registerTilesHost, getTilesHost, onTilesHost } from "./tiles-host";
export type {
  TilesHost,
  TilesLayerSpec,
  TilesSourceSpec,
  TilesLayerContext,
  TilesLayerHandle,
} from "./tiles-host";

// Cloud-native formats (0.9, ml-cnv): detection (shared by validation, the
// renderer and the emitter), the plain-language error type, and the
// FlatGeobuf and GeoParquet decoders `mlym emit` converts files with.
export {
  CLOUD_FORMATS,
  SUPPORTED_FORMATS,
  formatFromUrl,
  formatOfSource,
  typeReadsFormat,
  type CloudFormat,
} from "./formats/detect";
export { FormatError, isFormatError } from "./formats/errors";
export type { FailureFormat, FormatFailure, FormatFailureCode } from "./formats/errors";
// Thin async wrappers: the readers are on-demand modules (bundle headroom, U5).
export { decodeFlatGeobuf, decodeGeoParquet } from "./renderer/cloud-sources";
// The facts `mlym prepare` reports, from a footer or header alone, through
// any AsyncBuffer (large data round 2 U6, KTD12): Node-safe, on demand too.
export { readFlatGeobufFacts, readGeoParquetFacts } from "./renderer/cloud-sources";
export type { AsyncBuffer, FlatGeobufFacts, GeoParquetFacts, GeoParquetLevelFacts } from "./renderer/cloud-sources";
// A GeoTIFF header's facts from its first bytes (a dependency-free leaf):
// `mlym emit` checks that a cog:// source is in Web Mercator, the only CRS
// the stock COG plugin draws (reprojection U5, R15).
export { readCogHeader } from "./formats/cog-header";
// Whether maplibre-yaml's runtime draws it (a projected COG through the
// projection module, on demand): the wording of emit's warning (U7).
export { cogRuntimeDraws } from "./formats/cog-runtime";
export type { CogHeader } from "./formats/cog-header";
// Grid sources (grid source, U4): the field page code samples, and
// `decodeGrid` for tooling — a thin async wrapper over the `grid` on-demand
// module, so the entry never imports the chunk (formats/grid.ts).
export type { GridField, ScalarGridField, VectorGridField, GridPosition, VectorSample, GridGeometry } from "./formats/grid-host";
export { decodeGrid } from "./formats/grid";
// STAC sources (ml-37r.10, U3): the one resolver every host shares — a
// document's `stac:` sources become `url` before its renderer is built. The
// chunk is loaded only when a document has one (formats/decoders.ts).
export { hasStacSources, resolveStacSources } from "./data/resolve-stac";
export type { StacResolveOptions, StacResolveResult, StacResolvedSource, StacResolveFailure } from "./data/resolve-stac";
export type { StacHost, StacLimits } from "./formats/stac-host";
export type { StacResolution, StacSpec, StacSourceType, StacFormat } from "./formats/lib/stac";
// The producer commands the browser's large-file hints name, so `mlym prepare`
// prints the same command per route (large data round 2 U7).
export {
  LARGE_DATA_DOCS,
  commandStem,
  indexedFlatGeobufCommand,
  overviewsCommand,
  pmtilesCommand,
  sortedParquetCommand,
} from "./formats/wording/large-data";

// Capability policy — what a document may do, given where it is compiled
export {
  STATE_RUNTIME_FLOOR,
  TERRAIN_RUNTIME_FLOOR,
  SKY_RUNTIME_FLOOR,
  GLOBE_RUNTIME_FLOOR,
  COLOR_RELIEF_RUNTIME_FLOOR,
  FLOW_RUNTIME_FLOOR,
  TILES_RUNTIME_FLOOR,
  LAYER_BLEND_RUNTIME_FLOOR,
  SPARSE_SOURCE_RUNTIME_FLOOR,
  GLOBAL_STATE_OPTION_RUNTIME_FLOOR,
  DRAG_ROTATE_OPTIONS_RUNTIME_FLOOR,
  MAX_BOUNDS_OPEN_LONGITUDE_RUNTIME_FLOOR,
  VERTICAL_FIELD_OF_VIEW_RUNTIME_FLOOR,
  MLT_INT64_RUNTIME_FLOOR,
  DEFAULT_POLICY,
  meetsVersion,
  supportsState,
  allowsHtml,
  allowsOrigin,
  originRefusal,
} from "./capabilities";
export type { CapabilityPolicy, TrustContext } from "./capabilities";

// Languages and accessibility (0.9): the one UI string table, overridable
// through `locale:`, and number formatting with MapLibre's `number-format`
// vocabulary (popups, the params panel, generated legend labels).
export {
  STRINGS_PREFIX,
  DEFAULT_STRINGS,
  MAPLIBRE_STRINGS,
  createStrings,
  defaultStrings,
  fillPlaceholders,
  documentLocale,
  elementLanguage,
  formatNumber,
  toIntlNumberFormatOptions,
  legacyNumberFormat,
} from "./i18n";
export type {
  StringKey,
  MapLibreStringKey,
  StringParams,
  Strings,
  NumberFormatOptions,
  NumberFormat,
} from "./i18n";

// Utils
export { escapeHtml, safeUrl, POPUP_TAGS, LINK_TARGETS, html, isHtmlMarker } from "./utils/html";
export type { HtmlMarker } from "./utils/html";
export { EventEmitter } from "./utils/event-emitter";
export type { EventHandler } from "./utils/event-emitter";
export {
  resolveMapConfig,
  resolveMapBlock,
  isMapConfigComplete,
  createSimpleMapConfig,
  ConfigResolutionError,
} from "./utils/config-resolver";
// `<ml-map base>` (ml-aot.30): the resolver behind it, for hosts that render
// documents or media themselves (`<ml-scrollytelling>` chapter media, say).
export {
  resolveDocumentUrl,
  normalizeDocumentBase,
  applyDocumentBase,
  applyDocumentBaseToLayer,
} from "./utils/document-base";

// Thematic classes (`classify:`, 0.9): the compiler, palettes, break
// methods, and the emit-time bake `mlym emit` runs.
export {
  CLASSIFY_METADATA_KEY,
  CLASSIFY_COLOR_PROPERTIES,
  resolveClassify,
  withData as classifyWithData,
  compileClassify,
  classifyRecordOf,
  classifyLegendEntries,
  classLabels,
  computeBreaks,
  quantileBreaks,
  equalBreaks,
  jenksBreaks,
  listPalettes,
  findPalette,
  paletteColors,
  lowerClassifyInModel,
  bakeClassify,
} from "./classify";
export type {
  ClassifyRecord,
  ClassifyCategory,
  ClassifyStats,
  ClassifyLegendEntry,
  ClassifyMethod,
  ClassifyDataLoader,
  ClassifyBakeError,
  PaletteData,
} from "./classify";

// Converting a document between YAML, JSON and TOML (`mlym convert`, the
// playground's toggle). The printers are a lazy chunk; no element imports this.
export { convertDocument, UNREADABLE_CODES } from "./convert/index";
export type { ConvertOptions, ConvertResult, ConvertLoss, ConvertError } from "./convert/index";

// Note: Components are exported separately via './components' entry point
// to avoid auto-registering custom elements when not needed
