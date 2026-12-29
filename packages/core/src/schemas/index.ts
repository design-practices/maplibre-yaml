/**
 * @file Central export file for all MapLibre YAML schemas
 * @module @maplibre-yaml/core/schemas
 *
 * @description
 * This module provides a centralized export point for all Zod schemas used in the
 * MapLibre YAML configuration system. These schemas validate and type-check YAML
 * configurations for creating interactive map applications.
 *
 * ## Schema Categories
 *
 * ### Base Schemas
 * Foundational schemas for coordinates, colors, and expressions used throughout
 * the configuration system.
 *
 * ### Source Schemas
 * Schemas for defining data sources (GeoJSON, vector tiles, raster tiles, etc.)
 * that provide data to map layers.
 *
 * ### Layer Schemas
 * Schemas for all MapLibre layer types (circle, line, fill, symbol, etc.) including
 * paint properties, layout properties, popups, and legends.
 *
 * ### Content Schemas
 * Schemas for rich HTML content items (text, images, iframes).
 *
 * ### Map Schemas
 * Schemas for map blocks, including configuration, controls, and legends.
 *
 * ### Scrollytelling Schemas
 * Schemas for narrative scrollytelling experiences with chapters and actions.
 *
 * ### Global Config Schema
 * Site-wide map defaults (the Astro integration's `loadGlobalMapConfig`).
 *
 * @example
 * Basic schema usage
 * ```typescript
 * import { MapBlockSchema } from '@maplibre-yaml/core/schemas';
 *
 * const block = {
 *   type: 'map',
 *   id: 'main-map',
 *   config: {
 *     center: [0, 0],
 *     zoom: 2,
 *     mapStyle: 'https://example.com/style.json'
 *   }
 * };
 *
 * const validated = MapBlockSchema.parse(block);
 * ```
 *
 * @example
 * Type inference from schemas
 * ```typescript
 * import { z } from 'zod/v3';
 * import { LayerSchema, MapBlockSchema } from '@maplibre-yaml/core/schemas';
 *
 * type Layer = z.infer<typeof LayerSchema>;
 * type MapBlock = z.infer<typeof MapBlockSchema>;
 * ```
 */

// Base schemas
export {
  LongitudeSchema,
  LatitudeSchema,
  LngLatSchema,
  LngLatBoundsSchema,
  LngLatBoundsLikeSchema,
  MaxBoundsSchema,
  ColorSchema,
  ExpressionSchema,
  NumberOrExpressionSchema,
  ColorOrExpressionSchema,
  ZoomLevelSchema,
} from "./base.schema";
export type { LngLatBoundsLike, MaxBounds } from "./base.schema";

// Source schemas
export {
  StreamConfigSchema,
  LoadingConfigSchema,
  GeoJSONSourceSchema,
  VectorSourceSchema,
  RasterSourceSchema,
  RasterDEMSourceSchema,
  ImageSourceSchema,
  VideoSourceSchema,
  GridSourceSchema,
  GRID_ENCODINGS,
  TilesSourceSchema,
  TILES_PROVIDERS,
  isTilesSource,
  LayerSourceSchema,
} from "./source.schema";

// GeoJSON schema (U4 — RFC 7946, applied as a hard error under format v2)
export {
  PositionSchema,
  BBoxSchema,
  PointSchema,
  MultiPointSchema,
  LineStringSchema,
  MultiLineStringSchema,
  PolygonSchema,
  MultiPolygonSchema,
  GeometrySchema,
  FeatureSchema,
  FeatureCollectionSchema,
  GeoJSONSchema,
  MAX_GEOMETRY_COLLECTION_DEPTH,
} from "./geojson.schema";

// Layer schemas
export {
  PopupContentItemSchema,
  PopupContentSchema,
  EmitPayloadItemSchema,
  EmitConfigSchema,
  InteractiveConfigSchema,
  LegendItemSchema,
  LayerLegendSchema,
  BaseLayerPropertiesSchema,
  CircleLayerSchema,
  LineLayerSchema,
  FillLayerSchema,
  SymbolLayerSchema,
  RasterLayerSchema,
  FillExtrusionLayerSchema,
  HeatmapLayerSchema,
  HillshadeLayerSchema,
  ColorReliefLayerSchema,
  BackgroundLayerSchema,
  FlowLayerSchema,
  FieldLayerSchema,
  TilesLayerSchema,
  LayerSchema,
  LayerReferenceSchema,
  LayerOrReferenceSchema,
  LAYER_BLEND_VALUES,
} from "./layer.schema";

// Thematic classes (`classify:`, 0.9)
export {
  ClassifySchema,
  DEFAULT_CLASS_COUNT,
  MAX_CLASS_COUNT,
} from "./classify.schema";
export type { ClassifyConfig } from "./classify.schema";

// Content schemas
export {
  ValidTagNames,
  ContentElementSchema,
  ContentItemSchema,
} from "./content.schema";

// Map schemas
export {
  ControlPositionSchema,
  DragRotateOptionsSchema,
  ControlsConfigSchema,
  LegendConfigSchema,
  MapConfigSchema,
  MapBlockSchema,

  StateSchema,
  MarkerSchema,
  MarkersSchema,
  StandalonePopupSchema,
  PopupsSchema,
  FitToSchema,
  ImageConfigSchema,
  ImagesSchema,
  TerrainSchema,
  SkySchema,
  ProjectionSchema,
  LightSchema,
  ParametersSchema,
  ScreenPassSchema,
  ScreenSchema,
} from "./map.schema";
export type {
  ControlPosition,
  DragRotateOptions,
  ControlsConfig,
  LegendConfig,
  MapConfig,
  MapBlock,

  State,
  Parameters,
  MarkerConfig,
  StandalonePopupConfig,
  ScreenConfig,
  FitToConfig,
  ImageConfig,
  ImagesConfig,
  TerrainConfig,
  SkyConfig,
  ProjectionConfig,
  LightConfig,
} from "./map.schema";

// The basemap value: a style URL, a style object, or a Protomaps basemap (0.9)
export {
  MapStyleSchema,
  ProtomapsBasemapSchema,
  PROTOMAPS_FLAVORS,
  PROTOMAPS_LANGUAGES,
  isProtomapsBasemap,
  protomapsBasemapOf,
  // Protomaps' hosted tiles (ml-wvt)
  PROTOMAPS_TILEJSON,
  withPageProtomapsKey,
} from "./basemap.schema";
export type { ProtomapsBasemap, ProtomapsFlavor } from "./basemap.schema";

// Format-v2 map schema (U2 — validation only)
export {
  SourceRuntimeSchema,
  SourceV2Schema,
  LayerRuntimeSchema,
  LayerV2Schema,
  StyleV2Schema,
  RuntimeMapSchema,
  RuntimeV2Schema,
  MapBlockV2Schema,
} from "./map-v2.schema";
export type { MapBlockV2 } from "./map-v2.schema";

// Scrollytelling schemas and types
export {
  ChapterActionSchema,
  ChapterLayersSchema,
  ChapterSchema,
  ScrollytellingBlockSchema,
} from "./scrollytelling.schema";
export type { Chapter, ChapterAction, ChapterLayers, ScrollytellingBlock } from "./scrollytelling.schema";

// Site-wide map defaults (the Astro integration's `loadGlobalMapConfig`)
export { GlobalConfigSchema } from "./global-config.schema";
export type { GlobalConfig } from "./global-config.schema";

// `LayerSchema`'s `classify:` key reads its schema from a slot the CDN entry
// fills on first use (ml-7qa.5 U2): importing the schemas fills it, so
// `LayerSchema.parse(...)` validates a `classify:` block as before.
import { ClassifySchema as classifySchemaForSlot } from "./classify.schema";
import { registerClassifySchema } from "../extension-slots";
registerClassifySchema(classifySchemaForSlot);
