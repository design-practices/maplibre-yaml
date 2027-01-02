/**
 * The future `@nolli/document` package's public surface, as an internal entry
 * inside core (ADR-002 migration sketch step 6, bead ml-0vdf.23). Not
 * published: no `package.json` export names it. It exists so the split can be
 * tested while everything is still one package:
 *
 *   - `scripts/adr-002-entry-graphs.mjs` walks this file's transitive imports
 *     and lists every one that leaves the document package (the allowlist in
 *     `entries/allowlist.json` ratchets them down);
 *   - `pnpm --filter @maplibre-yaml/core build:entries` builds it alone, with
 *     every runtime and formats file external, and prints its size.
 *
 * What is here: the root entry's (`src/index.ts`) exports whose source module
 * the package map (scripts/lib/adr-002-package-map.mjs; companion
 * docs/plans/2026-12-28-002-package-map-and-upstream.md §2) sends to the
 * document package. Parse, validate, diagnose, normalize, compile, emit,
 * convert; the schemas; the plugin slot and the reader interface. Imports
 * nothing from `entries/runtime.ts` or `entries/formats.ts`.
 */

// `classify:`, the source checks and `sun`, registered at import so the
// document API stays synchronous (the document side of extension-slots).
import "../src/extensions-eager";

// Schemas, parser, the model
export * from "../src/schemas";
export type { GridSourceConfig, TilesSourceConfig, TilesLayer } from "../src/types";
export * from "../src/parser";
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
  SUGAR_KEYS,
  detectSugarKey,
  project,
  expandGeoSugar,
  isSugarError,
} from "../src/model";
export type {
  MapModel,
  StyleHalf,
  RuntimeHalf,
  CameraModel,
  LayerModel,
  SourceModel,
  V1MapInput,
  SugarKey,
  SugarError,
  ExpandResult,
} from "../src/model";

// Extensions, the emitter, export classes
export { ExtensionRegistry } from "../src/extensions";
export type { ExtensionDefinition, ExtensionBlock, ExtensionWarning, ExtractResult } from "../src/extensions";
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
} from "../src/emitter";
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
  EmitMode,
  EmitWarning,
  EmitWarningKind,
  EmitResult,
  LayerPlacement,
  BasemapFetcher,
  BasemapTransport,
  ResolveBasemapOptions,
  ProjectStyleOptions,
} from "../src/emitter";
export {
  ExportClassRegistry,
  exportClasses,
  type ExportClass,
  type ExportClassDefinition,
  type ExportContext,
  type ExportLowering,
} from "../src/export";

// The plugin slot (companion §3 seam 1) and the reader interface (seam 2):
// the document package declares both; the formats plugin implements the reader.
export { registerPlugin, plugin, onPlugin, EFFECTS_PROTOCOL, TILES_PROTOCOL, READER_PROTOCOL, PLUGINS_KEY } from "../src/plugins";
export type { Registered, PluginKind, DocumentVersions } from "../src/plugins";
export { FORMAT_FAILURE_CODES } from "../src/formats/reader";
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
} from "../src/formats/reader";
export { checkRemote, REMOTE_CHECKS, NOT_CHECKED_NO_READER } from "../src/parser/check-remote";
export type {
  CheckRemoteOptions,
  RemoteCheck,
  RemoteCheckError,
  RemoteCheckResult,
  RemoteCheckWarning,
} from "../src/parser/check-remote";

// The effects and tiles hooks (kinds of the slot) and the `effect:` lowering
export { registerEffectsHost, getEffectsHost, onEffectsHost } from "../src/effects-host";
export type {
  EffectsHost,
  EffectBlock,
  EffectIssue,
  EffectLayerRef,
  EffectsAttachment,
  EffectScene,
  ScreenPassBlock,
  EffectsAttachOptions,
} from "../src/effects-host";
export { lowerEffectLayer, EFFECT_ON_EMIT } from "../src/emitter/lower-effects";
export type { EffectLowering } from "../src/emitter/lower-effects";
export { registerTilesHost, getTilesHost, onTilesHost } from "../src/tiles-host";
export type {
  TilesHost,
  TilesLayerSpec,
  TilesSourceSpec,
  TilesLayerContext,
  TilesLayerHandle,
} from "../src/tiles-host";

// Format detection, the failure type and the words (seam 3: codes cross, D owns the words)
export {
  CLOUD_FORMATS,
  SUPPORTED_FORMATS,
  formatFromUrl,
  formatOfSource,
  typeReadsFormat,
  type CloudFormat,
} from "../src/formats/detect";
export { FormatError, isFormatError } from "../src/formats/errors";
export type { FailureFormat, FormatFailure, FormatFailureCode } from "../src/formats/errors";
export {
  LARGE_DATA_DOCS,
  commandStem,
  indexedFlatGeobufCommand,
  overviewsCommand,
  pmtilesCommand,
  sortedParquetCommand,
} from "../src/formats/wording/large-data";

// Capability policy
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
} from "../src/capabilities";
export type { CapabilityPolicy, TrustContext } from "../src/capabilities";

// Languages and number formatting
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
} from "../src/i18n";
export type {
  StringKey,
  MapLibreStringKey,
  StringParams,
  Strings,
  NumberFormatOptions,
  NumberFormat,
} from "../src/i18n";

// Utils
export { escapeHtml, safeUrl, POPUP_TAGS, LINK_TARGETS, html, isHtmlMarker } from "../src/utils/html";
export type { HtmlMarker } from "../src/utils/html";
export {
  resolveMapConfig,
  resolveMapBlock,
  isMapConfigComplete,
  createSimpleMapConfig,
  ConfigResolutionError,
} from "../src/utils/config-resolver";
export {
  resolveDocumentUrl,
  normalizeDocumentBase,
  applyDocumentBase,
  applyDocumentBaseToLayer,
} from "../src/utils/document-base";

// Thematic classes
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
} from "../src/classify";
export type {
  ClassifyRecord,
  ClassifyCategory,
  ClassifyStats,
  ClassifyLegendEntry,
  ClassifyMethod,
  ClassifyDataLoader,
  ClassifyBakeError,
  PaletteData,
} from "../src/classify";

// Converting between YAML, JSON and TOML
export { convertDocument, UNREADABLE_CODES } from "../src/convert/index";
export type { ConvertOptions, ConvertResult, ConvertLoss, ConvertError } from "../src/convert/index";
