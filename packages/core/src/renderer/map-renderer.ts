/**
 * @file Main map renderer for MapLibre YAML
 * @module @maplibre-yaml/core/renderer
 */

import { consoleText } from "../utils/console-text";
import type { LngLat } from 'maplibre-gl';
import { Map as MapLibreMap, AttributionControl, addProtocol, runtimeVersion, withWorkerUrlHint } from './maplibre-interop';
import { largeGeoJSONThreshold, lineGradientSources, type LargeGeoJSONOption } from './large-geojson';
import { installAttributionGuard, type AttributionGuard } from './attribution-guard';
import { sanitizeCustomAttribution, sanitizeSourcesAttribution } from '../utils/attribution';
import { createImageRefs, noteImageValue, noteLayerImageRefs } from '../utils/image-refs';
import { suggest } from '../utils/suggest';
import { safeUrl } from '../utils/html';
import type { z } from 'zod/v3';
import { MapConfigSchema, LayerSchema, LayerSourceSchema, ControlsConfigSchema, LegendConfigSchema } from '../schemas';
import {
  LayerManager,
  sourceUrls,
  containerUrls,
  type LayerManagerCallbacks,
  type LayerManagerDataOptions,
} from './layer-manager';
import { EventHandler, type EventHandlerCallbacks } from './event-handler';
import type { LegendBuilder } from './legend-builder';
import type { ClassifyRuntime } from './classify-runtime';
import { ExtensionPending, extensionSlot, requireExtension, type ExtrasExtension } from '../extension-slots';
import { loadExtensions, renderExtensionsLoading } from '../parser/extension-needs';
import { extrasFailureMessage, extrasNeededBy, hasExtrasControls, hasPanelContent, isToggleableLayer, parameterSeed, paramsPanelCorner, playbackParameter } from './extras-needs';
import { timeParameters } from './time-sources';
import { classifyRecordOf, effectiveLegend, type ClassifyRecord } from '../classify/record';

/** The legend a classified map gets when it declares none: the schema's defaults. */
const AUTO_LEGEND = { position: 'top-left', collapsed: false } as const satisfies Partial<LegendConfig>;
import type { MarkerConfig, StandalonePopupConfig, FitToConfig, ScreenConfig } from '../schemas/map.schema';
import type { ControlsManager } from './controls-manager';
import type { MarkersManager } from './markers-manager';
import { PopupsManager } from './popups-manager';
import { geojsonBounds, type Bounds } from '../interactions/geometry-bounds';
import type { InteractionHostHandlers } from '../interactions/types';
import { swappedCenter } from '../utils/swapped-center';
import { ALLOWED_ORIGINS_WORDS, COLOR_RELIEF_RUNTIME_FLOOR, FLOW_RUNTIME_FLOOR, STATE_RUNTIME_FLOOR, floorText, meetsVersion, originRefusal, isOriginEntry } from '../capabilities';
import { flowNeededBy, isFlowLayerType } from './flow-needs';
import { dragRotateForRuntime, globalStateForRuntime, maxBoundsForRuntime, stateDefault, verticalFieldOfViewNotice } from './map-options';
import { MAPLIBRE_FUNCTION_OPTIONS } from '../parser/document-checks';
import { CHROME_RANK, ChromeLayout, type ChromeCorner } from './chrome-layout';
import type { ParamsBuilder, ParamsPanelConfig, ParameterMeta } from './params-builder';
import type {
  ImageConfig,
  LightConfig,
  LightingConfig,
  TerrainConfig,
  SkyConfig,
  ProjectionConfig,
} from '../schemas/map.schema';
import { applyProjection, applySky, applyTerrain, type Scene3DMap } from './scene-3d';
import { configuredAttributionControl } from './attribution-control';
import type {
  AppliedDocument,
  DiffHints,
  DocumentOptions,
  RejectionKind,
  RuntimeHost,
  UpdateHost,
  UpdateResult,
  UpdateSummary,
} from './update/types';
import { NO_HINTS, emptySummary, needsRebuild } from './update/rebuild';
import { documentOrderMoves } from './update/order';
import { getDecoder, prefetchDecoder } from '../formats/decoders';
import { loadMessages } from '../components/messages-slot';
import { createStrings, type Strings } from '../i18n';
import { mapLanguage } from './popup-builder';
import { applyAccessibleName } from './accessible-name';
import { isProtocolRegistered, pmtilesUnavailable, prepareProtocols } from './cloud-protocols';
import { cogBoundsFor, cogHintFor } from '../formats/cog-protocol';
import { basemapRequestTransformer, type RequestTransformer } from './basemap-urls';
import { formatOfSource, schemeFormat, type CloudFormat } from '../formats/detect';
import {
  PROTOMAPS_TILEJSON,
  protomapsBasemapOf,
  withPageProtomapsKey,
  type ProtomapsBasemap,
} from '../schemas/basemap.schema';
import {
  ATTRIBUTION_RESERVE_NARROW,
  ATTRIBUTION_RESERVE_WIDE,
  bottomControlsReserve,
  fitToPadding,
  NARROW_MAP_WIDTH,
  type FitPadding,
} from '../utils/fit-padding';
import { archiveTileType, mltNotice } from '../formats/pmtiles';
import { fallbackBasemapStyle, prefetchProtomapsBasemap, PROTOMAPS_SOURCE_ID } from '../formats/protomaps-style';
import { geoParquetColumns } from '../formats/columns';
import { namedSourcesNeedingIds } from './highlight-paint';
import type { GridField } from './grid-host';

/** The document's source ids (named, and `<layer>-source` for inline ones) that read `format`. */
function sourceIdsReading(
  format: CloudFormat,
  sources: Record<string, unknown> | undefined,
  layers: Layer[]
): string[] {
  const ids = Object.entries(sources ?? {})
    .filter(([, source]) => formatOfSource(source) === format)
    .map(([id]) => id);
  for (const layer of layers) {
    const source = (layer as { source?: unknown }).source;
    if (source && typeof source === 'object' && formatOfSource(source) === format) {
      ids.push(`${layer.id}-source`);
    }
  }
  return ids;
}
import type { CapabilityPolicy } from "../capabilities.js";
import {
  denormalizeConfig,
  denormalizeLayers,
  denormalizeSources,
  denormalizeOptions,
  type MapModel,
} from "../model/index.js";

type MapConfig = z.infer<typeof MapConfigSchema>;
type Layer = z.infer<typeof LayerSchema>;
type LayerSource = z.infer<typeof LayerSourceSchema>;
type ControlsConfig = z.infer<typeof ControlsConfigSchema>;
type LegendConfig = z.infer<typeof LegendConfigSchema>;

/**
 * Whether the YAML `controls.attribution` control is configured.
 *
 * Uses the same bare-truthiness convention as every control branch in
 * `ControlsManager.addControls` — a `true` or any options object enables the
 * control; `false`/absent disables it. This MUST stay in lockstep with the ADD
 * decision in `ControlsManager`: if this predicate and that branch disagree
 * (e.g. one honors `enabled: false` and the other doesn't), a configured
 * attribution control and MapLibre's built-in default can both render.
 */
function isAttributionControlEnabled(controls?: ControlsConfig): boolean {
  const attribution = controls?.attribution;
  return attribution != null && attribution !== false;
}

/** The reader's "zoom in" line's class (see `MapRenderer.showZoomIn`). */
export const ZOOM_IN_CLASS = 'ml-map-zoom-in';

/**
 * The line's stylesheet, once per document: theme-aware colours (the page's
 * `color-scheme` through `Canvas` / `CanvasText`, or the author's custom
 * properties), and hidden under `[quiet]` — read live, since it is CSS.
 */
function ensureZoomInStyles(doc: Document): void {
  const id = 'ml-map-zoom-in-styles';
  if (doc.getElementById(id)) return;
  const style = doc.createElement('style');
  style.id = id;
  style.textContent =
    `.${ZOOM_IN_CLASS}{position:absolute;bottom:36px;left:50%;transform:translateX(-50%);z-index:4;` +
    'box-sizing:border-box;max-width:calc(100% - 24px);padding:4px 12px;border-radius:14px;' +
    'background:var(--ml-map-zoom-in-background,Canvas);color:var(--ml-map-zoom-in-color,CanvasText);' +
    'font:13px/1.4 system-ui,-apple-system,sans-serif;text-align:center;' +
    'box-shadow:0 1px 4px rgba(0,0,0,.3);pointer-events:none}' +
    `[quiet] .${ZOOM_IN_CLASS}{display:none}`;
  (doc.head ?? doc.documentElement).append(style);
}

/**
 * How a `fitTo` (U14) resolves against the document's named sources.
 *
 * - `bounds` — inline data, or an extent the host already knows (a COG
 *   header read ahead, ml-aot.120; a STAC catalog's bbox, ml-37r.10 R15):
 *   known before the map exists.
 * - `deferred` — a fetched geojson source: fit on its first data load.
 * - `tile-bounds` — a COG (ml-cnv.2): fit to the extent its reader reports
 *   once the source's metadata loads.
 * - `unsupported` — missing name, a tiled source with no known extent, or
 *   empty data: the authored center/zoom stand, with one warning naming why.
 */
type FitResolution =
  | { kind: 'bounds'; bounds: Bounds }
  | { kind: 'deferred' }
  | { kind: 'tile-bounds' }
  | { kind: 'unsupported'; reason: string; missing?: { suggestion?: string } };

function resolveFitTo(
  fitTo: FitToConfig,
  sources: Record<string, unknown> | undefined,
  known?: [number, number, number, number]
): FitResolution {
  const keep = 'keeping the authored center/zoom.';
  const source = sources?.[fitTo.source] as Record<string, unknown> | undefined;
  if (!source || typeof source !== 'object') {
    const suggestion = suggest(fitTo.source, Object.keys(sources ?? {}));
    return {
      kind: 'unsupported',
      reason:
        `\`fitTo.source\` \`${fitTo.source}\` names no entry in \`sources:\`` +
        (suggestion ? ` — did you mean \`${suggestion}\`?` : '') +
        ` (inline layer sources cannot be named — move it to \`sources:\`); ${keep}`,
      missing: { suggestion },
    };
  }
  // A known extent frames any source type (KTD6); fetched GeoJSON already in hand still wins below.
  const fromKnown: FitResolution | undefined = known && {
    kind: 'bounds',
    bounds: [[known[0], known[1]], [known[2], known[3]]] as Bounds,
  };
  if (
    (source['type'] === 'raster' || source['type'] === 'raster-dem') &&
    formatOfSource(source) === 'cog'
  ) {
    return fromKnown ?? { kind: 'tile-bounds' };
  }
  if (source['type'] !== 'geojson') {
    return (
      fromKnown ?? {
        kind: 'unsupported',
        reason:
          `\`fitTo.source\` \`${fitTo.source}\` is a ${String(source['type'])} source; only ` +
          `GeoJSON sources and COGs have an extent to fit (other tiled sources do not); ${keep}`,
      }
    );
  }
  const inline = source['data'] ?? source['prefetchedData'];
  if (inline !== undefined && !source['url']) {
    const bounds = geojsonBounds(inline);
    if (bounds) return { kind: 'bounds', bounds };
    return {
      kind: 'unsupported',
      reason: `\`fitTo.source\` \`${fitTo.source}\` has no coordinates to fit; ${keep}`,
    };
  }
  if (source['prefetchedData'] !== undefined) {
    const bounds = geojsonBounds(source['prefetchedData']);
    if (bounds) return { kind: 'bounds', bounds };
  }
  return fromKnown ?? { kind: 'deferred' };
}

/**
 * The reader's own plain-language failures (formats/errors), as they reach an
 * `error` event from a style's PMTiles (or COG) source — the file's, and the
 * reader's own: a reader file that couldn't be downloaded (`chunks/pmtiles.js`
 * offline, blocked, or missing from a self-hosted copy) or set up. A tile
 * error crosses MapLibre's worker boundary as a plain error, so the wording
 * is what is matched.
 */
const BASEMAP_FILE_FAILURE =
  /^`[^`]+` (didn't load \(|was served without range-request support|isn't a |is compressed|couldn't be read as )|^The browser couldn't read `|^The [^`]+? reader (\(`[^`]+`\) couldn't be downloaded|couldn't be set up)/;

/** MapLibre's error for a style layer whose `source-layer` the Protomaps file lacks. */
const MISSING_PROTOMAPS_LAYER = new RegExp(
  `^Source layer "[^"]*" does not exist on source "${PROTOMAPS_SOURCE_ID}"`
);

/**
 * What MapLibre's worker throws for an MLT tile with 64-bit integer columns
 * (decoded as BigInt): serialising one, or using one as a number (a
 * `promoteId` naming it) — V8's, Firefox's and Safari's words. Only the text
 * crosses the worker boundary.
 */
const BIGINT_FAILURE =
  /serialize a BigInt|BigInt value can't be serialized|cannot serialize BigInt|convert a BigInt value to a number|can't convert BigInt to number|Conversion from 'BigInt' to 'number'/i;

/**
 * What part of the document a reported error belongs to — the third argument
 * of {@link MapRendererOptions.onError}.
 *
 * @remarks
 * - `style`: the basemap style never loaded (a 404/403/CORS failure, a URL
 *   that is not a style, an invalid inline style). Always fatal: no layer can
 *   draw without it.
 * - `layer`: one document layer was rejected or could not be added (a bad
 *   paint value, a `source:` naming a source that does not exist). The rest
 *   of the map keeps working.
 * - `source`: one document source failed at runtime (tiles or a TileJSON
 *   that would not load).
 * - `classify`: a classified layer's computed breaks can't be computed (its
 *   source is read by view); the layer draws in its no-data colour.
 * - `classify-field`: a hint — a classified layer's field has no usable
 *   value in the loaded data, so every feature draws as no data.
 * - `layer-hint`: a hint — a layer was added, but not as written (a
 *   `before:` naming no layer on the map: it went on top).
 * - `source-hint`: a hint — a source draws, but its file is served in a
 *   way that makes it slow (a GeoTIFF that isn't cloud-optimized), or its
 *   live `merge` updates carry features with no `updateKey`.
 *
 * Errors with no context (a basemap tile, a glyph) are not the document's.
 */
export interface MapErrorContext {
  /**
   * `fit`: `config.fitTo.source` names no source; the map keeps its authored
   * camera. `center`: `config.center` looks written [latitude, longitude] —
   * far from the document's data, while the swapped pair lands on it.
   * `classify`: a layer's computed classes (`method:`) can't be computed,
   * because its source holds only the features in view; the layer draws in
   * its no-data colour. The error message is the whole notice.
   * `classify-field`: an author hint, not a failure — the loaded data has no
   * usable value for a classified layer's `field:` / `normalize:` (a
   * misspelt or wrong-case name, or text under numeric classes).
   * `basemap`: the basemap loaded, but something about it is wrong (a
   * Protomaps basemap `pmtiles:` file that is some other kind of PMTiles),
   * or it was replaced by a plain background: its generator didn't load, or
   * it names a URL the page's `allowedOrigins` refuse (`name`
   * `OriginRefused`). The error message is the whole notice.
   * `extras`: the map's extras code (`chunks/extras.js`, ml-7qa.5 U3)
   * couldn't be downloaded: the map draws without the legend, controls,
   * markers, images, params panel or 3D the document has. The error
   * message is the whole notice.
   * `source-hint`: an author hint, not a failure — a source draws, but its
   * file could be served better (a GeoTIFF that isn't cloud-optimized), or
   * its live `merge` updates carry features with no `updateKey` (kept, not
   * matched).
   */
  kind:
    | 'style'
    | 'layer'
    | 'source'
    | 'fit'
    | 'center'
    | 'classify'
    | 'classify-field'
    | 'basemap'
    | 'source-hint'
    | 'layer-hint'
    | 'extras';
  /**
   * For `source`: the source is the basemap's own (its PMTiles file failed),
   * not one the document declared.
   */
  basemap?: boolean;
  /** For `center`: the center as written. */
  center?: [number, number];
  /** The document layer, for `layer` and `classify` errors. */
  layerId?: string;
  /** The document source, for `source` errors; the name `fitTo.source` gave, for `fit`. */
  sourceId?: string;
  /** For `fit`: the closest source name, when one is close. */
  suggestion?: string;
  /** For `center`: the swapped pair, [longitude, latitude]. */
  swapped?: [number, number];
  /** The style URL, for `style` errors when the style was given as a URL. */
  url?: string;
  /**
   * For `layer` errors from an update (KTD1): the document layer's id is
   * held by a layer the host added, so the document's layer and its changes
   * were skipped — an author hint, not a draw failure.
   */
  reason?: 'host-layer-collision';
}

/**
 * Options for MapRenderer
 */
export interface MapRendererOptions {
  onLoad?: () => void;
  /**
   * `fatal` distinguishes load-aborting failures (source registration, layer
   * add — the document will never reach `load`) from runtime maplibre error
   * events (a 404'd tile, a missing sprite) that the map survives. Optional
   * second argument, so existing single-arg callbacks are unaffected. The
   * optional third, {@link MapErrorContext}, says which part of the document
   * failed — the basemap style (fatal), one layer, or one source — or is
   * absent for errors that are not the document's (a basemap tile).
   */
  onError?: (error: Error, fatal?: boolean, context?: MapErrorContext) => void;
  /**
   * The map's name (the document's `title:`): the canvas's accessible name,
   * in place of MapLibre's generic `locale["Map.Title"]` ("Map").
   */
  title?: string;
  /**
   * What the map shows (the document's `description:`): a visually hidden
   * element the canvas points at with `aria-describedby`.
   */
  description?: string;
  /** Controls declared in the YAML `controls:` block — added automatically on map load */
  controls?: ControlsConfig;
  /**
   * Legend declared in the YAML `legend:` block — built automatically on map
   * load. Absent with a `classify:` layer: an automatic legend; `false`: none.
   */
  legend?: LegendConfig | false;
  /**
   * Trust and runtime capabilities for this map.
   *
   * @remarks
   * Gates render-time behavior an author could otherwise abuse — most directly
   * whether an `!html` popup value renders as markup or as escaped text.
   * Omitted means untrusted: a host embedding a document it did not author gets
   * the safe default without opting into it.
   */
  capabilities?: CapabilityPolicy;
  /**
   * The host's handlers for `click.emit` / `hover.emit` events, by event
   * name (ml-1lz): `{ "select-site": (payload) => … }`.
   *
   * @remarks
   * Called only when {@link capabilities} says `trust: "trusted"` — the
   * policy opens the seam, this map says which events the host takes. An
   * event the map has no own key for is not dispatched (one console
   * warning); under an untrusted policy, or with no `capabilities`, every
   * emit is inert whatever this holds. `<ml-map trust>` supplies a map that
   * takes every event and re-dispatches it as `ml-map:emit`.
   */
  hostHandlers?: InteractionHostHandlers;
  /**
   * The page's Protomaps API key (`<ml-map protomaps-key>`, the Astro
   * components' `protomapsKey`; ml-wvt). It wins over a Protomaps basemap's
   * own `key:`, and gives one with neither `key:` nor `pmtiles:` the hosted
   * tiles; a `pmtiles:` basemap keeps its file. Never logged.
   */
  protomapsKey?: string;
  /**
   * The page's Google Maps key (`<ml-map google-maps-key>`, the Astro
   * components' `googleMapsKey`; ml-3mwb.7.17). It wins over a
   * `provider: google` 3D Tiles source's own `key:`. Never logged.
   */
  googleMapsKey?: string;
  /**
   * The document's `state:` block (`{ key: { default } }` per the style
   * spec). Applied on load via `setGlobalStateProperty` so `global-state`
   * expressions read the declared defaults — the live style is built from
   * `mapStyle` + addLayer, so the block cannot ride in on the style object.
   */
  state?: Record<string, unknown>;
  /** Standalone `markers:` — DOM pins added on load, removed on destroy. */
  markers?: MarkerConfig[];
  /** Standalone `popups:` (U14) — opened at their coordinates on load. */
  popups?: StandalonePopupConfig[];
  /**
   * The document's `screen:` passes (ml-3mwb U8). The renderer never draws
   * them (`@maplibre-yaml/effects` does, through `<ml-map>`); it carries the
   * block so a live update that changes it re-attaches the effects.
   */
  screen?: ScreenConfig;
  /**
   * Named images (`images:`) registered via `map.addImage` before layers are
   * added, so `icon-image`/`*-pattern` references resolve on first render.
   */
  images?: Record<string, ImageConfig>;
  /**
   * The style-spec `light` (U10′), applied with `map.setLight` on load —
   * the live style is built from `mapStyle` + addLayer, so the document's
   * light cannot ride in on the style object.
   */
  light?: LightConfig;
  /**
   * Scene lighting (`lighting:` / `runtime.lighting`, ml-3mwb U7). Not drawn
   * by the renderer: `<ml-map>` hands it to the effects host, and an update
   * that changes it re-attaches the effects.
   */
  lighting?: LightingConfig;
  /**
   * `parameters:` presentation metadata — rendered as the params panel
   * (U8), each control writing its state key via `setGlobalStateProperty`.
   * Loosely typed to match the schema's passthrough record; the panel
   * builder reads it as {@link ParameterMeta}.
   */
  parameters?: Record<string, unknown>;
  /**
   * Map-level 3D terrain (`terrain:`, U15). Applied via `map.setTerrain`
   * once its `raster-dem` source exists — the live style is built from
   * `mapStyle` + addLayer, so it cannot ride in on the style object.
   */
  terrain?: TerrainConfig;
  /** Sky / fog / atmosphere (`sky:`, U15) — `map.setSky`, maplibre-gl >= 4.5. */
  sky?: SkyConfig;
  /** Projection (`projection:`, U15) — `map.setProjection`, maplibre-gl >= 5. */
  projection?: ProjectionConfig;
  /**
   * Host-supplied chrome elements (U9 — `<ml-map>` slot children), mounted
   * into the shared corner system (KTD10) on load, after the built-in
   * legend and params panel so those keep the corner edge. The renderer
   * BORROWS these elements: destroy() removes the corner containers they sit
   * in, so a host that wants them back (re-render, error card) must move
   * them out first — `<ml-map>` parks them on itself.
   */
  chrome?: ChromeMount[];
  /**
   * Host-supplied legend element that REPLACES the built-in legend (the
   * `legend` slot). Mounted at `legend.position` (default `top-left`); the
   * auto legend is not built. Borrowed, like {@link chrome}.
   */
  legendElement?: HTMLElement;
  /**
   * Data loading the host already started for named sources (ml-aot.75):
   * `<ml-map>` fetches a `fitTo` source's `url:` before it builds the map,
   * and hands the load over here so the source's first load awaits it
   * instead of fetching again (one request), through the same fetcher and
   * cache. Optional; without it every source loads itself, as before.
   */
  sourceData?: LayerManagerDataOptions;
  /**
   * Large GeoJSON (ml-37r.18): a GeoJSON `url:` whose file is 16 MB or more
   * (decoded) is drawn from vector tiles cut in a worker — the page never
   * parses or holds it; `getMap()` shows a `vector` source whose layers
   * draw source-layer `_geojsonTileLayer`. `"main"` keeps every GeoJSON on
   * the main thread as before; `{ threshold }` moves the size (bytes).
   * Absent: `MLMap.largeGeoJSON`, the page's setting, else `"tile"`.
   */
  largeGeoJSON?: LargeGeoJSONOption;
  /**
   * Extents the host already knows, `[west, south, east, north]` by source
   * id: `<ml-map>` reads a `fitTo` COG's header before it builds the map
   * (ml-aot.120), and `resolveStacSources` reports each `stac:` source's
   * catalog bbox (ml-37r.10 R15), so the map is built framed on the source
   * — of any type — instead of jumping there once its data or metadata
   * loads. An inline layer source's id is `<layerId>-source`.
   */
  prefetchedExtents?: Record<string, [number, number, number, number]>;
  /**
   * Who owns the camera across updates (live documents, KTD13). `document`
   * (the default): a changed `center`, `zoom`, `bearing` or `pitch` eases
   * the map there and an added or re-targeted `fitTo` frames its source
   * once. `host`: the engine never moves the camera; the host re-applies
   * the document camera itself on `update:applied` when it wants it.
   */
  camera?: 'document' | 'host';
  /**
   * Detach and re-attach `@maplibre-yaml/effects` (live documents, KTD6b):
   * called by an update that adds or removes an `effect:` block, or rebuilds
   * or moves an effect-bearing layer, so the `::fx-` layers follow. `<ml-map>`
   * supplies it; a host rendering effects itself does the same.
   */
  onReattachEffects?: () => void;
  /**
   * `state:` values to apply after the document's defaults on load, as a
   * reader's writes (live documents, KTD8): a fallback rebuild carries the
   * previous map's current values across. Keys the document's `state:`
   * block does not declare are ignored, as `setState` refuses them.
   */
  initialState?: Record<string, unknown>;
  /**
   * Layer visibility a reader set through the panel, by layer id (KTD8):
   * applied once the layers are on the map and seeding the panel's toggles,
   * so a hidden layer stays hidden and unchecked across a rebuild.
   */
  initialVisibility?: Record<string, boolean>;
  /**
   * The camera to build the map at instead of the document's (KTD8): a
   * fallback rebuild carries the previous map's view across. The document's
   * own camera keys and `fitTo` stay in the applied document, unapplied, so
   * the next update diffs against the document, not the carried view.
   */
  initialCamera?: { center: [number, number]; zoom: number; bearing: number; pitch: number };
  /**
   * Built off the page for a fallback rebuild (KTD8): the host's
   * {@link chrome} and {@link legendElement} — borrowed from the map still
   * showing — are left where they are at style load and mounted by
   * {@link MapRenderer.mountHostChrome}, which the host calls when this map
   * takes the old one's place. A swap that never commits moves nothing.
   */
  deferChrome?: boolean;
}

/** One host-supplied chrome element and the corner it mounts into. */
export interface ChromeMount {
  position: ChromeCorner;
  element: HTMLElement;
}

/**
 * Events emitted by MapRenderer
 */
export interface MapRendererEvents {
  load: void;
  'layer:added': { layerId: string };
  'layer:removed': { layerId: string };
  'layer:data-loading': { layerId: string };
  'layer:data-loaded': { layerId: string; featureCount: number };
  'layer:data-error': { layerId: string; error: Error };
  /** A tile or image source whose TileJSON or image request failed loaded on a later try (a `reload()`); or a grid whose last load failed is in. */
  'source:retried': { sourceId: string };
  /**
   * A grid source's field is in (grid source, R15): decoded, swapped for a
   * changed file, or refit for a changed `range:` / `units:`. `getGrid` and
   * `gridReady` answer with it from now on.
   */
  'source:loaded': { sourceId: string };
  'layer:click': { layerId: string; feature: any; lngLat: LngLat };
  'layer:hover': { layerId: string; feature: any; lngLat: LngLat };
  'markers:added': { count: number };
  'marker:click': { index: number; at: [number, number] };
  'marker:icon-error': { index: number; icon: string };
  'image:error': { name: string; url: string };
  'parameter:change': { key: string; value: unknown };
  'layer:visibility': { layerId: string; visible: boolean };
  /** The `fitTo` camera (U14) framed its source's data. */
  'camera:fit': { source: string; bounds: Bounds };
  /**
   * A `classify:` layer's classes, as drawn: once when the layers settle,
   * and again whenever fetched data (re)computes them.
   */
  'layer:classified': { layerId: string; classify: ClassifyRecord };
  /** An update applied in place (live documents): what it did, by id. */
  'update:applied': { summary: UpdateSummary };
  /** An update was refused: the running map and document are unchanged. */
  'update:rejected': { kind: RejectionKind; errors: NonNullable<UpdateResult['errors']> };
  /** The document's `state:` values changed (`setState`, a panel write, an update's defaults): all of them, and the keys that changed. */
  'state:change': { values: Record<string, unknown>; changed: string[] };
}

/** Who set a `state:` value (KTD6): the document, the panel's midpoint seed, or a reader (`setState` or a panel write). */
type StateProvenance = 'default' | 'seed' | 'user';

/** The declared-absence line for a runtime below the state floor. */
const noStateSetter = (running: string | undefined) => `\`global-state\` needs ${floorText(STATE_RUNTIME_FLOOR, running)}`;

/**
 * Main class for rendering maps from configuration
 */
/** The document's option blocks, as `denormalizeOptions` names them. */
const DOCUMENT_OPTION_KEYS = [
  'title', 'description', 'controls', 'legend', 'state', 'parameters', 'markers',
  'popups', 'images', 'terrain', 'sky', 'projection', 'light', 'lighting', 'screen',
] as const satisfies readonly (keyof DocumentOptions)[];

/**
 * The document's option blocks out of the renderer options: the host's own
 * (`onError`, `chrome`, `sourceData`, ...) stay out, and an absent block
 * stays absent rather than becoming an `undefined` key.
 */
function documentOptions(options: MapRendererOptions): DocumentOptions {
  const picked: DocumentOptions = {};
  for (const key of DOCUMENT_OPTION_KEYS) {
    if (options[key] !== undefined) (picked as Record<string, unknown>)[key] = options[key];
  }
  return picked;
}

/** The renderer options with the document's blocks replaced by `next`'s: the host's own keep their values. */
function withDocumentOptions(options: MapRendererOptions, next: DocumentOptions): MapRendererOptions {
  const merged: Record<string, unknown> = { ...options };
  for (const key of DOCUMENT_OPTION_KEYS) delete merged[key];
  return { ...merged, ...next } as MapRendererOptions;
}

/**
 * The style-spec root keys {@link basemapUrls} reads, or knows name no URL
 * MapLibre fetches. Any other root key is scanned for URL-like strings
 * ({@link urlLike}), each checked as a container: defence in depth, as
 * MapLibre ignores root keys outside the style spec today.
 */
const STYLE_ROOT_KEYS = new Set([
  'version', 'name', 'metadata', 'center', 'centerAltitude', 'zoom', 'bearing', 'pitch', 'roll',
  'light', 'sky', 'projection', 'terrain', 'transition', 'state', 'sources', 'layers', 'sprite', 'glyphs', 'font-faces',
]);

/** How deep {@link urlStrings} reads an unknown root key before it gives up (fail closed). */
const URL_SCAN_DEPTH = 64;

/**
 * Whether a string could be requested as a URL from another origin — a
 * scheme followed by `/` or `\`, a fetchable scheme without one
 * (`https:host/x`, `data:`), a leading `//`, `\\` or `/\` — or carries what
 * the URL parser strips or rewrites (a backslash, a control character).
 * Plain text, including a `word:` prefix (`Roads: main`), is not.
 */
function urlLike(value: string): boolean {
  const s = value.trim();
  // eslint-disable-next-line no-control-regex
  return /^([a-z][a-z\d+\-.]*:[/\\]|(https?|wss?|data|blob|pmtiles|cog|ftp|file):|[/\\]{2})|\\|[\u0000-\u001F\u007F-\u009F]/i.test(s);
}

/**
 * Every URL-like string ({@link urlLike}) under `value`, read iteratively:
 * an object is read once (a cycle ends there), and `null` — refuse — when
 * the nesting is deeper than {@link URL_SCAN_DEPTH}.
 */
function urlStrings(value: unknown): string[] | null {
  const found: string[] = [];
  const seen = new WeakSet<object>();
  const stack: [unknown, number][] = [[value, 0]];
  while (stack.length > 0) {
    const [item, depth] = stack.pop()!;
    if (typeof item === 'string') {
      if (urlLike(item)) found.push(item);
    } else if (item && typeof item === 'object' && !seen.has(item)) {
      if (depth >= URL_SCAN_DEPTH) return null;
      seen.add(item);
      for (const child of Object.values(item)) stack.push([child, depth + 1]);
    }
  }
  return found;
}

/**
 * The URLs a basemap names (ml-k8l), as `[leaves, containers]`: a Protomaps
 * file; an inline style's source URLs and `font-faces` files — and, as
 * containers (files that name further URLs, so a `data:` one is refused), a
 * style URL, `glyphs`, `sprite` (one or a list), a tile source's TileJSON
 * `url`, and every URL-like string ({@link urlLike}) under a root key
 * outside {@link STYLE_ROOT_KEYS}. `null` when such a key nests deeper than
 * {@link URL_SCAN_DEPTH}: the caller refuses the basemap. Not what a
 * fetched style itself names.
 */
function basemapUrls(style: unknown, protomaps: ProtomapsBasemap | undefined): [unknown[], unknown[]] | null {
  // Protomaps' hosted tiles (key:, ml-wvt) are checked as the TileJSON URL
  // the map requests, its key redacted: the refusal quotes the URL.
  if (protomaps) {
    const tiles = protomaps.pmtiles ?? (protomaps.key && `${PROTOMAPS_TILEJSON}?key=…`);
    return [[tiles], [protomaps.glyphs, protomaps.sprite]];
  }
  if (!style || typeof style !== 'object') return [[], [style]];
  const root = style as Record<string, unknown>;
  const { glyphs, sprite, sources } = root;
  const specs = Object.values((sources ?? {}) as Record<string, unknown>).filter(
    (source): source is Record<string, unknown> => Boolean(source) && typeof source === 'object'
  );
  // `font-faces`: { name: url | { url, unicode-range } | [either…] } (style spec 24+).
  const faces = Object.values((root['font-faces'] ?? {}) as Record<string, unknown>)
    .flatMap((face) => (Array.isArray(face) ? face : [face]))
    .map((face) => (typeof face === 'string' ? face : (face as { url?: unknown } | null)?.url));
  // Root keys outside the style spec: every URL-like string in them, or null (too deep to read).
  const unknown = urlStrings(Object.fromEntries(Object.entries(root).filter(([key]) => !STYLE_ROOT_KEYS.has(key))));
  if (!unknown) return null;
  return [
    [...specs.flatMap(sourceUrls), ...faces],
    [
      glyphs,
      ...(Array.isArray(sprite) ? sprite.map((entry) => (entry as { url?: unknown } | null)?.url) : [sprite]),
      ...specs.flatMap(containerUrls),
      ...unknown,
    ],
  ];
}

/**
 * The document's sources without what the host put in them: a `fitTo`
 * prefetch's data rides in as `prefetchedData` on the source the host is
 * loading (`sourceData.pending`), and is not the document's — the next
 * update diffs against the document as written (KTD1).
 */
function documentSources(sources: Record<string, LayerSource> | undefined, options: MapRendererOptions): Record<string, LayerSource> {
  const own = { ...sources };
  for (const id of Object.keys(options.sourceData?.pending ?? {})) {
    const source = own[id];
    if (source && typeof source === 'object' && 'prefetchedData' in source) {
      const { prefetchedData: _prefetched, ...rest } = source as Record<string, unknown>;
      own[id] = rest as LayerSource;
    }
  }
  return own;
}

/** One queued update (KTD5): the next document, its hints, and the caller waiting on it. */
interface PendingUpdate {
  next: AppliedDocument;
  hints: DiffHints;
  resolve: (result: UpdateResult) => void;
}

export class MapRenderer {
  private map: MapLibreMap;
  /** How a failed request for Protomaps' hosted tiles is worded (the basemap chunk's, once loaded; ml-wvt). */
  private hostedFailure?: (message: string, key: string, status: unknown) => string;
  private layerManager: LayerManager;
  private eventHandler: EventHandler;
  /** The legend's builder, from the `extras` slot (ml-7qa.5 U3), created on the first legend. */
  private legendBuilder: LegendBuilder | null = null;
  private markersManager: MarkersManager | null = null;
  private popupsManager: PopupsManager | null = null;
  /** Layer types this runtime cannot render, warned once each (U14). */
  private warnedUnsupportedTypes = new Set<string>();
  /** Layers already told they need a newer maplibre-gl (`floorReason`; once per layer, AE3). */
  private warnedFloor = new Set<string>();
  /**
   * A WebGL context came back and the `flow` / `field` layers it took off
   * the map are not on it again yet: the restored style's `style.load`
   * retries (see {@link restoreFlowLayers}).
   */
  private flowRestorePending = false;
  /** A label layer had no text-font and the basemap named none (ml-aot.53). */
  private warnedNoTextFont = false;
  /** Image names the document's own layers can ask for (ml-aot.37). */
  private imageRefs = createImageRefs();
  /** The controls' manager, from the `extras` slot (ml-7qa.5 U3), created on the first control. */
  private controlsManager: ControlsManager | null = null;
  /** The document's `terrain:` at construction: what `controls.terrain` toggles. */
  private controlsTerrain: TerrainConfig | undefined;
  /**
   * The `extras` chunk this document needs (ml-7qa.5 U3: its legend,
   * controls, markers, images or params panel), downloading since the
   * renderer was built; `null` when it needs none or the slot was filled.
   * The chrome (and an `images:` document's layers) waits for it; nothing else.
   */
  private extrasLoading: Promise<void> | null = null;
  private markChromeApplied: () => void = () => undefined;
  /** Settles once the style-load step's chrome is applied (see {@link MapRenderer.chromeReady}). */
  private readonly chromeApplied = new Promise<void>((resolve) => (this.markChromeApplied = resolve));
  /** The `extras` chunk's failure was reported (once per map). */
  private extrasReported = false;
  /** The configured attribution control (`controls.attribution`), the entry's (never the extras'). */
  private attributionControl: { control: import('maplibre-gl').IControl } | null = null;
  private attributionGuard: AttributionGuard;
  private eventListeners: Map<string, Set<(data: any) => void>>;
  private isLoaded: boolean;
  private containerEl: HTMLElement | null;
  private controlsAdded: boolean;
  private legendBuilt: boolean;
  private paramsBuilt = false;
  /**
   * The library's UI strings for this document (`config.locale`, the same
   * table MapLibre reads for its controls).
   */
  private readonly strings: Strings;
  /** Sources whose view is too dense to read, and the line asking to zoom in. */
  private readonly denseSources = new Set<string>();
  private zoomInLine: HTMLElement | null = null;
  /** Lazily created on the first chrome mount (KTD10 corner system). */
  private chrome: ChromeLayout | null = null;
  /** Panel toggles made before the layer chain settles — applied after. */
  private pendingVisibility = new Map<string, boolean>();
  private layersAdded = false;
  /** Set by destroy(); late async continuations (image loads) check it. */
  private destroyed = false;
  /** `fitTo` (U14): the inline-data fit the constructor applied, if any. */
  private mapReadyFit: { source: string; bounds: Bounds } | null = null;
  /** `fitTo` (U14): set once the camera framed its source — never re-fit. */
  private fitApplied = false;
  /** ml-aot.65: check `config.center` against the document's inline data, on load. */
  private checkInlineCenter: (() => void) | null = null;
  private autoLegendContainer: HTMLElement | null;
  /** `classify:` layers whose breaks come from fetched data (0.9). */
  private classify: ClassifyRuntime | null = null;
  /** Where buildLegend() last drew, so classify can redraw it. */
  private legendTarget: { container: string | HTMLElement; layers: Layer[]; config?: LegendConfig } | null = null;
  /**
   * The normalized document this map shows (KTD1, live documents): the four
   * constructor arguments, kept so `update(next)` can diff against them
   * without reading map state. Host-supplied options are not part of it.
   * Not public: `getDocument()` is its reader, and the update engine the
   * only writer.
   */
  protected applied: AppliedDocument;
  /** The options this map was built with; the document's blocks follow `applied` across updates. */
  private options: MapRendererOptions;
  /** `fitTo`: the camera's source, as the constructor or the last update resolved it. */
  private fitTarget: { fitTo: FitToConfig; fit: FitResolution } | null = null;
  /** The params panel's mount and builder, kept so an update rebuilds into the same corner slot. */
  private paramsMount: HTMLElement | null = null;
  /** The corner `paramsMount` is in. */
  private paramsCorner: ChromeCorner | null = null;
  private paramsBuilder: ParamsBuilder | null = null;
  /** The `description:` element the canvas points at, replaced by an update. */
  private descriptionEl: HTMLElement | null = null;
  /** The update in flight and the one waiting behind it (KTD5: one in flight, at most one queued). */
  private updateInFlight: Promise<UpdateResult> | null = null;
  private queuedUpdate: PendingUpdate | null = null;
  /** Bumped per started update; stale continuations compare against it. */
  private updateGeneration = 0;
  /** The document's current `state:` values with who set them (KTD6); written again after every `style.load` (ml-u0l). */
  private stateValues = new Map<string, { value: unknown; provenance: StateProvenance }>();
  /** Layer visibility a reader set through the panel (provenance `user`): seeds the panel's toggles across a rebuild. */
  private visibility = new Map<string, boolean>();
  /** `initialState` and `setState` writes made before the map loads, applied after the defaults in the load handler. */
  private pendingState: Record<string, unknown> | null;
  /** The document's `type: time` parameters (key → values) and `state:` block: what fills `{key}` in source URLs (ml-nb1.4 U6). */
  private timeParams = new Map<string, unknown[]>();
  private timeOptions: Pick<MapRendererOptions, 'parameters' | 'state'> = {};
  /**
   * The light last applied, its centre, and the spec light it resolved to
   * (JSON): a time key's write relights a `light.sun` that names it
   * (ml-3mwb U6), and only when the resolved light changed.
   */
  private lit?: [LightConfig, unknown, string?];
  /**
   * The map's field of view before the document set one (MapLibre's
   * default, read from the map), restored when an update removes
   * `verticalFieldOfView` (ml-7w4k).
   */
  private defaultFieldOfView?: number;
  /** The "needs maplibre-gl 5" notice for `verticalFieldOfView` was printed (once per map). */
  private fieldOfViewWarned = false;
  /** A relight is queued for the end of this burst of time writes. */
  private relighting = false;
  /** The host's chrome went into the corner system (at style load, or at the host's commit under `deferChrome`). */
  private hostChromeMounted = false;
  /** Updates made before the document loads (KTD5), released by `load` — or by `destroy()`, as superseded. */
  private loadWaiters: (() => void)[] = [];


  /**
   * Construct a renderer from the v2 internal model.
   *
   * @remarks
   * The model is the shape the emitter is written against (R30), and this is
   * how the renderer consumes the same one. v0.5.0 keeps the v1 constructor as
   * the compatibility surface — it is public API with external callers, and
   * breaking it inside a minor is not on the table — so this factory
   * reassembles the v1 arguments rather than the managers being rewritten onto
   * new shapes.
   *
   * `<ml-map>` does not call this — it derives the same arguments inline, so
   * the component test double (which mocks `MapRenderer` as a bare function
   * with no statics) keeps working. This factory is for callers that already
   * hold a model. It differs from the inline path in one respect worth knowing:
   * caller `options` win over the model's `controls`/`legend`, so passing
   * `{ controls: undefined }` erases them.
   */
  static fromModel(
    container: string | HTMLElement,
    model: MapModel,
    options: MapRendererOptions = {}
  ): MapRenderer {
    return new MapRenderer(
      container,
      denormalizeConfig(model),
      denormalizeLayers(model),
      { ...denormalizeOptions(model), ...options },
      denormalizeSources(model)
    );
  }

  constructor(container: string | HTMLElement, config: MapConfig, layers: Layer[] = [], options: MapRendererOptions = {}, sources?: Record<string, LayerSource>) {
    this.eventListeners = new Map();
    this.isLoaded = false;
    this.containerEl = typeof container === 'string' ? document.getElementById(container) : container;
    this.controlsAdded = false;
    this.legendBuilt = false;
    this.autoLegendContainer = null;
    // One `locale:` table for MapLibre's controls and the library's own
    // strings (namespaced `maplibre-yaml.*`, which MapLibre ignores).
    this.strings = createStrings(config.locale);
    this.applied = { config, layers, sources: documentSources(sources, options), options: documentOptions(options) };
    this.options = options;
    this.controlsTerrain = options.terrain;
    // The map's extras (ml-7qa.5 U3): downloading from now, in parallel
    // with the style; the chrome applies them when they are in.
    const extrasNeeded = extrasNeededBy({ layers, options: this.applied.options }, { legendSlot: Boolean(options.legendElement) });
    if (extrasNeeded && !extensionSlot('extras')) {
      this.extrasLoading = loadExtensions(['extras'], { extras: extrasNeeded });
      this.extrasLoading.catch(() => undefined); // reported at `load`
    }
    this.pendingState = options.initialState ? { ...options.initialState } : null;
    this.useTime(this.applied.options);
    // A fallback rebuild's carried view (KTD8): built there, with the
    // document's camera kept in `applied` (above) and its `fitTo` not applied.
    const carried = options.initialCamera;
    if (carried) config = { ...config, ...carried };

    // When a `controls.attribution` control is configured, MapLibre's built-in
    // attribution must be disabled at construction time so the two don't
    // double-render. An explicit `config.attributionControl: true` conflicts;
    // the configured control wins, with a warning.
    const attributionControlConfigured = isAttributionControlEnabled(options.controls);
    if (attributionControlConfigured && config.attributionControl === true) {
      console.warn(
        '[maplibre-yaml] `controls.attribution` overrides `attributionControl: true`; ' +
          "MapLibre's built-in attribution is disabled to avoid a duplicate control.",
      );
    }

    // maplibre-gl v5 moved the WebGL context options into
    // `canvasContextAttributes`; v4 and earlier read them at the top level.
    // The YAML surface keeps the flat keys, and we hand MapLibre both shapes —
    // each major reads the one it knows and ignores the other — so
    // `preserveDrawingBuffer: true` keeps working across the peer range
    // instead of silently dying on v5 (U1 breakpoint audit).
    // Seed from an author-supplied canvasContextAttributes (config keys ride
    // the passthrough), so the flat keys layer over it instead of clobbering.
    const authorAttributes = (config as Record<string, unknown>)['canvasContextAttributes'];
    const contextAttributes: Record<string, unknown> =
      authorAttributes && typeof authorAttributes === 'object'
        ? { ...(authorAttributes as Record<string, unknown>) }
        : {};
    for (const key of ['antialias', 'preserveDrawingBuffer', 'failIfMajorPerformanceCaveat'] as const) {
      const value = config[key];
      if (value !== undefined) contextAttributes[key] = value;
    }

    // An inline style object's source attributions are document-authored;
    // sanitize them before MapLibre ever holds them (GHSA-jrc7-96c5-q579, see
    // utils/attribution.ts). A style URL is covered by the attribution guard.
    let mapStyle: unknown = config.mapStyle;
    // A Protomaps basemap from a `.pmtiles` file (ml-cnv.7): its style is
    // generated in the page, on demand, so the map is built without one and
    // given it when ready (below). `load` waits for it as for any style.
    let protomaps: ProtomapsBasemap | undefined = protomapsBasemapOf(mapStyle);
    // The page's key (ml-wvt) wins over the document's `key:`.
    if (protomaps) protomaps = withPageProtomapsKey(protomaps, options.protomapsKey);
    const hostedKey = protomaps?.pmtiles ? undefined : protomaps?.key;
    // A basemap naming a URL the page's allowedOrigins refuse (ml-k8l): never
    // requested. The document's layers draw on a plain background — with the
    // basemap's glyphs when they are allowed, so text layers still draw — and
    // the basemap's notice says why once the map has loaded (below).
    const policy = options.capabilities;
    const schemeless = (policy?.allowedOrigins ?? []).filter((entry) => !isOriginEntry(entry));
    if (schemeless.length > 0) {
      console.warn(
        `[maplibre-yaml] allowedOrigins entries without a scheme, or with a wildcard, are ignored: ` +
          `${schemeless.map((entry) => JSON.stringify(entry)).join(', ')}. An entry is an origin, such as "https://tiles.example.com".`
      );
    }
    // Read only under a list: a host without one never pays for the scan.
    const urls = policy?.allowedOrigins ? basemapUrls(mapStyle, protomaps) : undefined;
    const refusal =
      urls === null
        ? Object.assign(new Error(`a key of its inline style nests too deeply to check against ${ALLOWED_ORIGINS_WORDS}.`), {
            name: 'OriginRefused',
            url: '',
          })
        : urls && originRefusal(policy, ...urls);
    const basemapRefused = refusal
      ? Object.assign(new Error(`The basemap didn't load: ${refusal.message}`), { name: refusal.name, url: refusal.url })
      : undefined;
    if (basemapRefused) {
      const declared = protomaps ? protomaps.glyphs : (mapStyle as { glyphs?: unknown } | null)?.glyphs;
      const allowedGlyphs = (glyphs: unknown) => typeof glyphs === 'string' && !originRefusal(policy, [], [glyphs]);
      const standIn = fallbackBasemapStyle(
        allowedGlyphs(declared) ? { glyphs: declared as string } : {},
        typeof document !== 'undefined' ? document.baseURI : undefined
      );
      if (!allowedGlyphs(standIn['glyphs'])) delete standIn['glyphs'];
      mapStyle = standIn;
      protomaps = undefined;
    }
    if (mapStyle && typeof mapStyle === 'object' && 'sources' in mapStyle) {
      const styleObject = mapStyle as Record<string, unknown>;
      const sources = sanitizeSourcesAttribution(styleObject['sources']);
      if (sources !== styleObject['sources']) mapStyle = { ...styleObject, sources };
    }
    // `fitTo` (U14) is ours, not a MapLibre option: strip it from what the
    // constructor sees. Inline data resolves to bounds NOW, so the map is
    // constructed already framed (MapLibre's own `bounds` option — no
    // camera jump); fetched data fits once its first load lands (below).
    const { fitTo, ...mapConfig } = config as MapConfig & { fitTo?: FitToConfig };
    // An extent the host already knows — a COG's header read ahead
    // (ml-aot.120), a STAC catalog's bbox (R15) — frames the map now.
    let fit = fitTo ? resolveFitTo(fitTo, sources, options.prefetchedExtents?.[fitTo.source]) : null;
    if (fitTo && fit) this.fitTarget = { fitTo, fit };
    if (carried) {
      fit = null;
      this.fitApplied = true;
    }
    const initialFit =
      fit && fit.kind === 'bounds'
        ? {
            bounds: fit.bounds,
            fitBoundsOptions: {
              // The author's padding, else a margin for the map's size (ml-aot.124).
              padding: fitToPadding(fitTo!, {
                width: this.containerEl?.clientWidth ?? 0,
                height: this.containerEl?.clientHeight ?? 0,
              }),
              ...(fitTo!.maxZoom !== undefined ? { maxZoom: fitTo!.maxZoom } : {}),
            },
          }
        : {};
    if (fit && fit.kind === 'unsupported') console.warn(`[maplibre-yaml] ${fit.reason}`);

    // Cloud-native formats (ml-cnv): register the protocols this document's
    // sources need (PMTiles, COG) on the module the map is built from, and
    // start downloading their readers. Started before the map exists and
    // never waited for: each protocol handler waits for its own reader, so
    // no other source waits for a reader it doesn't use.
    const protocolsPrepared = prepareProtocols(sources, layers, mapStyle);

    // The document's `title:` is the map's accessible name. MapLibre names
    // its canvas from `locale["Map.Title"]`, so hand it the title there too:
    // MapLibre and the attribute set below then agree.
    const authorLocale = (config as { locale?: unknown }).locale;
    const locale =
      typeof options.title === 'string' && options.title.trim() !== ''
        ? {
            ...(authorLocale && typeof authorLocale === 'object' ? (authorLocale as Record<string, unknown>) : {}),
            'Map.Title': options.title,
          }
        : authorLocale;

    // Initialize MapLibre map
    // A basemap style loaded from a URL: its relative URLs (a self-hosted
    // `pmtiles://nyc.pmtiles`, sprite, glyphs) resolve against the style
    // itself (renderer/basemap-urls), and a `pmtiles://` source it asks for
    // while the protocol is unusable (maplibre-gl 3) is reported once.
    const hostTransform = (mapConfig as { transformRequest?: unknown }).transformRequest;
    let pmtilesReported = false;
    const transformRequest =
      typeof mapStyle === 'string'
        ? basemapRequestTransformer(
            mapStyle,
            typeof hostTransform === 'function' ? (hostTransform as RequestTransformer) : undefined,
            () => {
              const problem = pmtilesUnavailable();
              if (!problem || pmtilesReported) return;
              pmtilesReported = true;
              console.warn(`[maplibre-yaml] the basemap style uses PMTiles: ${problem.message}`);
              options.onError?.(problem, false, { kind: 'source', sourceId: 'basemap' });
            }
          )
        : undefined;

    // Options whose shape depends on the running maplibre-gl (ml-vwz,
    // map-options.ts): `dragRotate` options (6.15) and an open-longitude
    // `maxBounds` (6.16) degrade below their floor with one notice each, and
    // the document's `state:` defaults ride in as `globalState` from 6.14 so
    // the first frame reads them (the setter path still runs on load: a
    // `setStyle` resets global state, and older runtimes have no option).
    // A host's `config.globalState` is replaced by `state:` — one source of
    // truth (the parser warns at the key).
    const runtimeOptions = this.shapeMapOptions(mapConfig, options.state);

    this.map = new MapLibreMap({
      ...mapConfig,
      ...runtimeOptions,
      ...(transformRequest ? { transformRequest } : {}),
      ...(locale !== undefined ? { locale } : {}),
      ...initialFit,
      ...(Object.keys(contextAttributes).length > 0
        ? { canvasContextAttributes: contextAttributes }
        : {}),
      container: typeof container === 'string' ? container : container,
      style: (protomaps ? undefined : mapStyle) as any,
      center: config.center as [number, number],
      zoom: config.zoom,
      pitch: config.pitch ?? 0,
      bearing: config.bearing ?? 0,
      interactive: config.interactive ?? true,
      // The built-in control is ALWAYS disabled at construction; the renderer
      // adds the equivalent control itself just below. MapLibre adds its
      // built-in inside the constructor, which registers the control's data
      // listeners before any of ours could be — and the attribution guard has
      // to run first (see attribution-guard.ts).
      attributionControl: false,
    } as any);
    // The camera's field of view (ml-7w4k): MapLibre has no option for it,
    // only the setter, so it is set as soon as the map exists — before the
    // first frame. Below maplibre-gl 5 the map keeps its default, with one notice.
    if (config.verticalFieldOfView !== undefined) this.applyVerticalFieldOfView(config.verticalFieldOfView);
    // Accessible name and description on the canvas (every supported
    // maplibre-gl major; MapLibre's own role/label are extended, not fought).
    this.descriptionEl = applyAccessibleName(this.map, {
      ...(options.title !== undefined ? { title: options.title } : {}),
      ...(options.description !== undefined ? { description: options.description } : {}),
      strings: this.strings,
    });
    if (fitTo && fit && fit.kind === 'bounds') {
      this.mapReadyFit = { source: fitTo.source, bounds: fit.bounds };
    }
    // A fitTo.source typo leaves the map on its authored camera with only a
    // console line; tell the host too, so <ml-map> can say so on the page
    // (ml-aot.51). On load, when the host's notice has a map to sit on.
    if (fitTo && fit && fit.kind === 'unsupported' && fit.missing) {
      const missing = fit.missing;
      let reported = false;
      this.map.on('load', () => {
        if (reported || this.destroyed) return;
        reported = true;
        options.onError?.(new Error(fit.reason), false, {
          kind: 'fit',
          sourceId: fitTo.source,
          ...(missing.suggestion ? { suggestion: missing.suggestion } : {}),
        });
      });
    }
    if (basemapRefused) {
      let reported = false;
      this.map.on('load', () => {
        if (reported || this.destroyed) return;
        reported = true;
        console.warn(`[maplibre-yaml] ${basemapRefused.message}`);
        // The basemap kind, as a Protomaps basemap that can't be built: the message is the whole notice.
        options.onError?.(basemapRefused, false, { kind: 'basemap' });
      });
    }

    // COG sources (ml-cnv.2): once a source's metadata has loaded, its reader
    // knows the file's extent (fitTo) and whether it is cloud-optimized (an
    // author hint when not).
    this.watchSourceData(new Set(sourceIdsReading('cog', sources, layers)));

    this.attributionGuard = installAttributionGuard(this.map);

    // Stand-in for the built-in attribution control, added after the guard so
    // its listeners fire second. Unless `controls.attribution` supplies one
    // (added on load) or the author turned attribution off. An options object
    // under `attributionControl` (v2 `runtime.map` passes it through) is
    // honored as MapLibre would, with its customAttribution sanitized; so is a
    // top-level `customAttribution`, maplibre-gl 3's spelling of the option.
    const builtInAttribution = (config as Record<string, unknown>)['attributionControl'];
    if (!attributionControlConfigured && builtInAttribution !== false) {
      let controlOptions: Record<string, unknown> | undefined =
        builtInAttribution && typeof builtInAttribution === 'object'
          ? { ...(builtInAttribution as Record<string, unknown>) }
          : undefined;
      const topLevelCustom = (config as Record<string, unknown>)['customAttribution'];
      if (controlOptions && 'customAttribution' in controlOptions) {
        controlOptions['customAttribution'] = sanitizeCustomAttribution(
          controlOptions['customAttribution']
        ).value;
      } else if (topLevelCustom !== undefined) {
        controlOptions = {
          ...(controlOptions ?? {}),
          customAttribution: sanitizeCustomAttribution(topLevelCustom).value,
        };
      }
      // No options means MapLibre's own defaults, exactly as the built-in
      // would have used them (they differ across majors).
      this.map.addControl(
        controlOptions
          ? new AttributionControl(controlOptions as any)
          : new AttributionControl()
      );
    }

    // Initialize managers
    // `center: [lat, lng]` (ml-aot.65): once the document's data is known,
    // a center far from it whose swapped pair lands on it is reported (once).
    // Not when fitTo or bounds frame the camera: the center is not used then.
    let dataBounds: Bounds | null = null;
    let centerChecked = Boolean(fitTo) || (config as { bounds?: unknown }).bounds !== undefined;
    const unionBounds = (add: Bounds | null) => {
      if (!add) return;
      dataBounds = dataBounds
        ? [
            [Math.min(dataBounds[0][0], add[0][0]), Math.min(dataBounds[0][1], add[0][1])],
            [Math.max(dataBounds[1][0], add[1][0]), Math.max(dataBounds[1][1], add[1][1])],
          ]
        : add;
    };
    const inlineData = (source: unknown): unknown => {
      if (!source || typeof source !== 'object') return undefined;
      const s = source as Record<string, unknown>;
      return s['data'] && typeof s['data'] === 'object' ? s['data'] : s['prefetchedData'];
    };
    const checkCenter = () => {
      if (centerChecked || this.destroyed || !dataBounds) return;
      const swapped = swappedCenter(config.center, dataBounds);
      if (!swapped) return;
      centerChecked = true;
      const center = config.center as [number, number];
      console.warn(
        `[maplibre-yaml] config.center [${center[0]}, ${center[1]}] is far from this map's data, ` +
          `but [${swapped[0]}, ${swapped[1]}] is on it. Coordinates are [longitude, latitude].`
      );
      options.onError?.(new Error('config.center looks like [latitude, longitude]'), false, {
        kind: 'center',
        center: [center[0], center[1]],
        swapped,
      });
    };
    const checkInlineCenter = () => {
      for (const source of Object.values(sources ?? {})) unionBounds(geojsonBounds(inlineData(source) ?? null));
      for (const layer of layers) {
        const source = (layer as { source?: unknown }).source;
        if (source && typeof source === 'object') unionBounds(geojsonBounds(inlineData(source) ?? null));
      }
      checkCenter();
    };
    this.checkInlineCenter = checkInlineCenter;

    const layerCallbacks: LayerManagerCallbacks = {
      onDataLoading: (layerId) => this.emit('layer:data-loading', { layerId }),
      onDataLoaded: (layerId, featureCount) => {
        // Computed classify breaks follow the data (first load and refresh).
        try {
          this.classify?.dataLoaded(layerId);
        } catch (error) {
          console.warn(`[maplibre-yaml] classify on layer "${layerId}" failed:`, error);
        }
        // A fetched `fitTo` source frames the camera on its FIRST load only:
        // after that the user owns the camera, and a refresh must not yank it.
        this.fitDeferred();
        // Refreshed data means new features. Feature-state is keyed by id and
        // survives setData, so a retained highlight id would light up whichever
        // feature now holds it — a different one. Drop it; the next mousemove
        // re-applies the highlight under the cursor.
        this.eventHandler.resetFeatureState(layerId);
        if (!centerChecked) {
          // Advisory only: never let it get in the way of the data load.
          try {
            const sourceId = this.layerManager.getSourceIdForLayer?.(layerId);
            const data = sourceId ? this.layerManager.getSourceData?.(sourceId) : undefined;
            // A large GeoJSON drawn from tiles: the bounds its worker read (ml-37r.18).
            unionBounds(data ? geojsonBounds(data) : sourceId ? (this.layerManager.getSourceExtent?.(sourceId) ?? null) : null);
            checkCenter();
          } catch {
            /* the center check is a hint; skip it */
          }
        }
        this.emit('layer:data-loaded', { layerId, featureCount });
      },
      onDataError: (layerId, error) => this.emit('layer:data-error', { layerId, error }),
      // A source in a format this version can't read (ml-cnv): reported
      // once, against the source, like any non-fatal source failure.
      onSourceError: (sourceId, error) => {
        console.warn(`[maplibre-yaml] ${consoleText(error.message)}`);
        options.onError?.(error, false, { kind: 'source', sourceId });
      },
      // A grid's field is in (grid source, U3); one that had failed takes its notice with it.
      onSourceLoaded: (sourceId, recovered) => {
        if (recovered) this.emit('source:retried', { sourceId });
        this.emit('source:loaded', { sourceId });
      },
      // A `before:` naming no layer: the layer was added on top (ml-aot.119).
      onLayerHint: (layerId, message) => {
        console.warn(`[maplibre-yaml] ${consoleText(message)}`);
        options.onError?.(new Error(message), false, { kind: 'layer-hint', layerId });
      },
      // A live `merge` whose features have no key (ml-aot.141): they are
      // kept, not matched; the console always, the page while developing.
      onSourceHint: (sourceId, message) => {
        console.warn(`[maplibre-yaml] ${consoleText(message)}`);
        options.onError?.(new Error(message), false, { kind: 'source-hint', sourceId });
      },
      onViewTooDense: (sourceId, dense) => this.showZoomIn(sourceId, dense),
      // A flow or field layer that can't draw (no WebGL2, a shader that didn't
      // link) says so in its own words (U5): the console, and the map's notice
      // against the layer.
      onLayerWarning: (layerId, message) => {
        console.warn(`[maplibre-yaml] ${consoleText(message)}`);
        options.onError?.(new Error(message), false, { kind: 'layer', layerId });
      },
    };

    const eventCallbacks: EventHandlerCallbacks = {
      onClick: (layerId, feature, lngLat) => this.emit('layer:click', { layerId, feature, lngLat }),
      onHover: (layerId, feature, lngLat) => this.emit('layer:hover', { layerId, feature, lngLat }),
      // A highlight with no feature ids (ml-37r.15): an author hint, like a
      // `before:` that names no layer.
      onHint: layerCallbacks.onLayerHint!,
    };

    // GeoParquet reads only the columns the document references (ml-cnv.4):
    // decided here, where every layer that draws from a source is known.
    const parquetColumns = geoParquetColumns(sources, layers);
    // Large GeoJSON (ml-37r.18): tiled in a worker from maplibre-gl 4 on, unless the host says not.
    const version = runtimeVersion();
    const largeThreshold = largeGeoJSONThreshold(options.largeGeoJSON, version);
    this.layerManager = new LayerManager(this.map, layerCallbacks, {
      ...options.sourceData,
      ...(largeThreshold !== undefined
        ? {
            largeGeoJSON: {
              threshold: largeThreshold,
              addProtocol: addProtocol as never,
              version: version!,
              lineGradientSources: lineGradientSources(layers),
            },
          }
        : {}),
      isProtocolRegistered,
      columnsFor: (sourceId) => parquetColumns.get(sourceId),
      // Named sources are added before any layer: say up front which ones a
      // highlighted layer draws from, so they get feature ids (ml-aot.142).
      namedSourcesNeedingIds: namedSourcesNeedingIds(layers),
      // `allowedOrigins` (ml-k8l): a source naming a refused URL is never fetched.
      ...(options.capabilities ? { capabilities: options.capabilities } : {}),
      // 3D Tiles (ml-3mwb.7.17): the page's Google key, and the corners for Google's attribution block.
      tiles: { googleMapsKey: options.googleMapsKey, chrome: () => this.chromeLayout() },
      timeValue: (key) => this.timeValue(key),
      timeNext: (key) => {
        // The value after the current one, wrapping: the frame fetched ahead (ml-nb1.4 U7).
        const values = this.timeParams.get(key)?.map(String);
        const at = values?.indexOf(this.timeValue(key)!) ?? -1;
        return at < 0 ? undefined : values![(at + 1) % values!.length];
      },
    });
    this.classify = this.createClassify(layers, sources);
    this.eventHandler = new EventHandler(this.map, eventCallbacks, options.capabilities, options.hostHandlers);
    // The legend's builder and the controls' manager come from the `extras`
    // slot (ml-7qa.5 U3), created on first use.
    this.controlsTerrain = options.terrain;

    // Set up load handler. A cloud-native reader that can't be used (set up
    // or downloaded, ml-7qa.5) is reported on the sources that read it, with
    // a notice; everything else renders — without waiting for any reader.
    this.map.on('load', () => {
      if (protocolsPrepared) {
        const report = (failed: Map<CloudFormat, Error>) => {
          if (this.destroyed) return;
          for (const [format, error] of failed) {
            for (const sourceId of sourceIdsReading(format, sources, layers)) {
              options.onError?.(error, false, { kind: 'source', sourceId });
            }
          }
        };
        report(protocolsPrepared.failed);
        void protocolsPrepared.readers.then(report);
      }
      onStyleLoaded();
    });
    const onStyleLoaded = () => {
      this.isLoaded = true;

      // Flow and field layers' code (U5) downloads beside the grid chunk their
      // sources start below, not after the field is in.
      if (flowNeededBy(layers) && this.supportsLayerType('flow')) prefetchDecoder('flow');

      // Named sources are registered through LayerManager rather than added
      // raw here: it scrubs YAML-only keys and owns the refresh machinery, so
      // a named source declaring `refresh:` actually polls.
      // Guarded: a synchronous throw inside MapLibre's `load` handler is
      // otherwise swallowed by the event loop, and the document dies with an
      // empty basemap and no error anywhere — the ml-blj failure shape
      // (ml-tfd.8 contract audit).
      try {
        if (sources) {
          this.layerManager.registerSources(sources as Record<string, unknown>);
        }
      } catch (error) {
        options.onError?.(error as Error, true);
        return;
      }

      // Apply the document's `state:` defaults before layers are added, so a
      // layer whose filter/paint reads `global-state` never evaluates against
      // null. `setGlobalStateProperty` exists from maplibre-gl 5.6; on older
      // runtimes a declared `state:` block warns once instead of silently
      // doing nothing (the declared-absence posture, R5/U8).
      const setState = this.stateSetter();
      this.applyStateDefaults(options.state);
      // Then what a reader or a previous map set (KTD8): `initialState` and
      // writes queued before load, declared keys only, as the reader's own.
      const queued = this.pendingState;
      if (queued) {
        this.pendingState = null;
        for (const key in queued) if (!(key in (options.state ?? {}))) delete queued[key];
        this.emitStateChange(this.writeState(queued, 'user'));
      }
      for (const [layerId, visible] of Object.entries(options.initialVisibility ?? {})) {
        if (!layers.some((layer) => layer.id === layerId)) continue;
        this.visibility.set(layerId, visible);
        this.pendingVisibility.set(layerId, visible);
      }

      // Map-level 3D (U15). Projection and sky first — neither depends on a
      // source. Terrain needs its raster-dem source to exist: named sources
      // just registered above, and basemap sources arrived with the style,
      // so most documents resolve here; a miss retries once layers settle
      // (an inline layer source), and only that retry warns. Each setter is
      // feature-detected and degrades with one warning, never a throw.
      const map3d = this.map as unknown as Scene3DMap;
      if (options.projection) applyProjection(map3d, options.projection);
      if (options.sky) applySky(map3d, options.sky);
      const terrainPending =
        options.terrain !== undefined &&
        applyTerrain(map3d, options.terrain, false) === 'pending';
      // The document's light shades fill-extrusion faces from the first
      // frame. A rejected light (setLight validates against the spec) warns
      // and the document keeps rendering under the basemap's light.
      if (options.light) {
        try {
          this.applyLight(options.light, config.center);
        } catch (error) {
          console.warn('[maplibre-yaml] `light:` could not be applied:', error);
        }
      }

      // A `parameters:` control's first value (a slider's midpoint, a
      // toggle's false) is written now, by the entry (ml-7qa.5 U3 review):
      // a filter reading it never sees null while the panel's code loads.
      this.seedParameters(options.parameters, options.state);

      // The map's chrome: controls, legend, params panel, the host's slot
      // children, markers — in that order, since each corner stacks in
      // registration order and measures the controls already there. The
      // controls, legend, panel and markers are the `extras` chunk's
      // (ml-7qa.5 U3): applied now when it is here (always on the npm
      // build, and usually on the CDN: it downloads beside the style), else
      // the moment it arrives, while the sources, layers and `load` go on.
      // The attribution control is the entry's and never waits.
      const extrasPending = this.extrasLoading !== null && !extensionSlot('extras');
      const applyChromeNow = (failed: boolean) => {
        if (this.destroyed) return;
        // The guards keep manual addControls()/buildLegend() calls made
        // before load from being duplicated here.
        if (options.controls && !this.controlsAdded && !failed) {
          this.addControls(options.controls);
        }
        // A classified map without a `legend:` block gets one (0.9).
        const legend = effectiveLegend(options.legend, layers, AUTO_LEGEND);
        if (options.legendElement && !this.legendBuilt) {
          // The `legend` slot replaces the built-in legend outright (mounted
          // with the rest of the host's chrome, below, at the corner's edge).
          this.legendBuilt = true;
        } else if (!failed && legend && !this.legendBuilt) {
          this.buildLegend(this.createLegendContainer(legend), layers, legend);
        }

        // Params/toggle panel (U8, R11) — chrome, so a failure here warns and
        // the document keeps rendering (ml-blj): unlike sources, a broken
        // panel is not a broken map.
        try {
          this.buildParamsPanel(layers, options, setState);
        } catch (error) {
          console.warn('[maplibre-yaml] params panel failed to build:', error);
        }

        // Host chrome (U9 slots) mounts last: built-in pieces keep the corner
        // edge and author children stack after them (KTD10 registration order)
        // — unless this map is a swap's, built off the page: the host mounts
        // them when it commits (KTD8), and they stay on the old map until then.
        if (!options.deferChrome) this.mountHostChrome();

        // A narrow map opens MapLibre's compact attribution expanded, across
        // a bottom-left legend/slot (ml-aot.26) or scale bar (ml-aot.38):
        // start it collapsed instead, and again if a resize (phone rotation)
        // re-expands it, or its credit arriving with a source's data first
        // makes it compact (UI review L2; MapLibre's own `sourcedata` handler
        // runs before any `data` listener). (Constructing the layout touches no DOM.)
        const chrome = this.chromeLayout();
        chrome.collapseCompactAttribution();
        this.map.on('resize', () => this.chrome?.collapseCompactAttribution());
        this.map.on('data', () => this.chrome?.collapseCompactAttribution(true));

        // Standalone markers: DOM pins with the document's popup content run
        // through the same trust gate as every popup sink (U5).
        this.syncMarkers(options.markers);
        // Controls that came late may be taller than the margin a fit kept.
        if (extrasPending) this.refitForControls(fitTo);
      };
      // chromeReady() settles once this has run (or failed), whichever way the chunk went.
      const applyChrome = (failed: boolean) => {
        try {
          applyChromeNow(failed);
        } finally {
          this.markChromeApplied();
        }
      };
      if (!extrasPending) {
        applyChrome(false);
      } else {
        // The credit never waits: the configured attribution control now
        // (MapLibre's own is off), re-added after the other controls when
        // they come, in the order a synchronous add gives.
        if (options.controls && !this.controlsAdded) this.setAttributionControl(options.controls.attribution);
        this.chromeLayout().collapseCompactAttribution();
        this.extrasLoading!.then(
          () => applyChrome(false),
          (error: unknown) => {
            if (this.destroyed) return this.markChromeApplied();
            this.reportExtrasFailure(error, extrasNeeded);
            applyChrome(true);
          }
        );
      }
      // Standalone popups (U14): open at their coordinates, same trust gate.
      this.syncPopups(options.popups);

      // An inline-data fit was applied by the constructor; announce it now
      // that listeners (attached after construction) can hear it.
      if (this.mapReadyFit) {
        this.fitApplied = true;
        this.refitForControls(fitTo);
        this.emit('camera:fit', this.mapReadyFit);
      }

      // Declared images register BEFORE layers so icon-image/*-pattern
      // references resolve on first render (never rejects — a failed image
      // warns and the layer draws without it, per ml-blj).
      // The loader is the `extras` chunk's (ml-7qa.5 U3): an `images:`
      // document's layers wait for it, as they always waited for the images
      // (it downloads beside the style). Without it they draw without them.
      const images = options.images && Object.keys(options.images).length > 0 ? options.images : undefined;
      const loadImages = (extras: ExtrasExtension) =>
        extras.loadDocumentImages(this.map, this.allowedImages(images!), (name, url) => this.emit('image:error', { name, url }));
      const imagesReady = !images
        ? Promise.resolve()
        : extensionSlot('extras')
          ? loadImages(extensionSlot('extras')!)
          : (this.extrasLoading ?? loadExtensions(['extras'], { extras: 'images:' })).then(
              () => (this.destroyed ? undefined : loadImages(requireExtension('extras'))),
              () => undefined
            );

      // Add layers. Image loading pushes the adds behind network time, so a
      // destroy() during that window (SPA navigation, component unmount) must
      // stop the chain — adding layers to a removed map throws, and reporting
      // that as a fatal document error on a map the host disposed on purpose
      // would be noise.
      imagesReady
        .then(() => {
          if (this.destroyed) return;
          // One layer failing to add (a `source:` that names nothing) is a
          // layer problem, not a document one: report it against the layer
          // and let the rest of the map load (ml-aot.15). It used to reject
          // the whole document — the basemap stayed up, every other layer
          // drew, but `load` never fired and nothing said which layer broke.
          const addOne = (layer: Layer) =>
            this.addLayer(layer).catch((error: unknown) => {
              if (this.destroyed) return;
              options.onError?.(
                error instanceof Error ? error : new Error(String(error)),
                false,
                { kind: 'layer', layerId: layer.id }
              );
            });
          return Promise.all(layers.map(addOne)).then(() => {
            this.orderDocumentLayers(layers);
            this.layersAdded = true;
            if (terrainPending && options.terrain) {
              applyTerrain(map3d, options.terrain, true);
            }
            // Panel toggles made while layers were still loading apply now.
            for (const [layerId, visible] of this.pendingVisibility) {
              if (this.map.getLayer(layerId)) {
                this.layerManager.setVisibility(layerId, visible);
                this.emit('layer:visibility', { layerId, visible });
              } else {
                console.warn(
                  `[maplibre-yaml] cannot toggle layer "${layerId}" — it is not on the map.`
                );
              }
            }
            this.pendingVisibility.clear();
            this.checkInlineCenter?.();
            if (this.classify) {
              // Tell listeners (a story's pinned legend) the classes as drawn,
              // then catch up: data that landed before its layer was added,
              // and `data:` URLs MapLibre fetches by itself.
              for (const [layerId, record] of this.classify.records()) {
                this.emit('layer:classified', { layerId, classify: record });
              }
              void this.classify.layersReady();
            }
            this.emit('load', undefined);
            options.onLoad?.();
            this.releaseLoadWaiters();
          });
        })
        .catch((error) => {
          if (this.destroyed) return;
          options.onError?.(error, true);
        });
    };

    // An image name no declared image or sprite supplies: warn once per
    // name instead of letting MapLibre spam one warning per render. The set
    // is bounded because data-driven icon-image makes the id space
    // feature-data-sized — past the cap, one final note and silence.
    const MISSING_WARN_CAP = 100;
    for (const layer of layers) noteLayerImageRefs(this.imageRefs, layer);
    const missingWarned = new Set<string>();
    const warnMissing = (id: string) => {
      if (missingWarned.has(id) || missingWarned.size > MISSING_WARN_CAP) return;
      missingWarned.add(id);
      if (missingWarned.size > MISSING_WARN_CAP) {
        console.warn(
          `[maplibre-yaml] over ${MISSING_WARN_CAP} distinct missing image names; ` +
            'suppressing further missing-image warnings.'
        );
        return;
      }
      // MapLibre does not say which layer asked; only blame the document for
      // a name its own layers can produce (ml-aot.37). A basemap icon the
      // basemap's sprite lacks is MapLibre's own console warning already.
      // A declared image the extras' loader never registered (its chunk
      // didn't download): the map's notice says so already.
      if (this.extrasReported && this.applied.options.images?.[id] !== undefined) return;
      if (this.imageRefs.names.has(id)) {
        console.warn(
          `[maplibre-yaml] layer references image "${id}" but no images: entry, ` +
            'sprite, or addImage call supplies it.'
        );
      } else if (this.imageRefs.dynamic) {
        console.warn(
          `[maplibre-yaml] image "${id}" is missing. If one of your layers builds ` +
            'its icon name from feature data, add this image under images:; if it ' +
            "is a basemap icon, the basemap's sprite lacks it and you can ignore this."
        );
      }
    };
    this.map.on('styleimagemissing', (e: { id: string }) => {
      if (missingWarned.has(e.id) || missingWarned.size > MISSING_WARN_CAP) return;
      // A page's own styleimagemissing handler may supply the image (the
      // generate-a-missing-icon pattern, U16). Listeners run synchronously
      // in registration order and this one registered first, so defer the
      // verdict until every listener has had its turn.
      const map = this.map;
      queueMicrotask(() => {
        if (this.destroyed || map?.hasImage(e.id)) return;
        warnMissing(e.id);
      });
    });

    // Which runtime errors belong to the document: its own layers (named
    // in MapLibre's validation messages, or on the event) and its own
    // sources (named sources, plus the `<layer>-source` an inline one gets)
    // — read from the applied document, which updates move on (KTD1).
    const documentLayerIds = () => this.applied.layers.map((layer) => layer.id);
    const documentSourceIds = () =>
      new Set<string>([
        ...Object.keys(this.applied.sources),
        ...this.applied.layers
          .filter((layer) => layer.source && typeof layer.source === 'object')
          .map((layer) => `${layer.id}-source`),
      ]);
    const styleUrl = typeof config.mapStyle === 'string' ? config.mapStyle : undefined;
    let styleLoaded = false;
    this.map.on('style.load', () => {
      styleLoaded = true;
      // A new style resets global state (ml-u0l): every current value is
      // written again — after the renderer's own setStyle calls (a Protomaps
      // basemap, its labels left out, its fallback) and a host's alike. On
      // first load nothing is current yet; the load handler applies the
      // defaults once.
      const setState = this.stateSetter();
      if (setState) for (const [key, { value }] of this.stateValues) setState.call(this.map, key, value);
      // So does the light: a new style carries its own stylesheet light (a
      // switched basemap's, or — the style maplibre-gl 5 and 6 rebuild after
      // a WebGL context restore — the original stylesheet's), which would
      // replace the document's on the extrusions and the effects' sun and
      // shadows (ml-3mwb U7). A rejected light warns as on first load, and
      // the rest of this handler still runs.
      if (this.lit) {
        try {
          this.applyLight(this.lit[0], this.lit[1]);
        } catch (error) {
          console.warn('[maplibre-yaml] `light:` could not be applied:', error);
        }
      }
      // The style a restored WebGL context rebuilt has loaded: its flow and field layers go back on.
      if (this.flowRestorePending) this.restoreFlowLayers();
    });
    // maplibre-gl 6 destroys the style on a lost WebGL context and rebuilds
    // it from its serialization on restore, without custom layers ("cannot be
    // restored"): the document's flow and field layers are added again (U5).
    this.map.on('webglcontextrestored', () => {
      this.flowRestorePending = true;
      this.restoreFlowLayers();
    });
    const classify = (
      e: { sourceId?: unknown; tile?: unknown; layer?: { id?: unknown } },
      message: string
    ): MapErrorContext | undefined => {
      // Before the style has loaded, an error that is not about a source
      // or tile is the style itself failing: a 404/403, a CORS refusal, a
      // URL that returned something other than style JSON, or style
      // validation. MapLibre never fires `load` after it (ml-aot.14).
      if (!styleLoaded && !this.isLoaded && e.sourceId === undefined && e.tile === undefined) {
        if (/worker failed to load/i.test(message)) return undefined;
        return { kind: 'style', ...(styleUrl ? { url: styleUrl } : {}) };
      }
      const eventLayer = typeof e.layer?.id === 'string' ? e.layer.id : undefined;
      const layerIds = documentLayerIds();
      const layerId =
        (eventLayer && layerIds.includes(eventLayer) ? eventLayer : undefined) ??
        layerIds.find((id) => message.startsWith(`layers.${id}.`) || message.startsWith(`layers.${id}:`));
      if (layerId) return { kind: 'layer', layerId };
      if (typeof e.sourceId === 'string' && documentSourceIds().has(e.sourceId)) {
        return { kind: 'source', sourceId: e.sourceId };
      }
      // A basemap style's own PMTiles file that failed (a self-hosted
      // basemap with a wrong path, a server without range requests): the
      // reader's plain-language failure, worth the map's notice rather than
      // blank tiles. Other basemap tile errors stay off the page.
      if (typeof e.sourceId === 'string' && BASEMAP_FILE_FAILURE.test(message)) {
        return { kind: 'source', sourceId: e.sourceId, basemap: true };
      }
      // Protomaps' hosted TileJSON that failed (a refused key, ml-wvt): the
      // whole basemap is gone, so the map's notice. Its tiles' errors stay
      // off the page, as other basemap tiles' do.
      if (hostedKey && e.sourceId === PROTOMAPS_SOURCE_ID && !e.tile) {
        return { kind: 'source', sourceId: PROTOMAPS_SOURCE_ID, basemap: true };
      }
      return undefined;
    };

    // A vector source's PMTiles archive (its `pmtiles://` URL), if it is one.
    const pmtilesArchive = (sourceId: unknown): string | undefined => {
      const source =
        typeof sourceId === 'string' ? (this.map.getSource?.(sourceId) as { type?: unknown; url?: unknown } | undefined) : undefined;
      return source?.type === 'vector' && typeof source.url === 'string' && schemeFormat(source.url) === 'pmtiles' ? source.url : undefined;
    };
    // Sources told about their MLT tiles, once per source and archive for this
    // map (U4): a live `url:` change to another archive is told anew.
    const int64Told = new Set<string>();
    const mltHinted = new Set<string>();
    // A maplibre-gl below 6 draws no MLT (KTD11), and the shared protocol
    // handler can't say so: once an archive's TileJSON has loaded (its header
    // is read), a document vector source whose archive holds MLT tiles gets
    // one hint.
    const runtime = this.mapVersion();
    if (Number(runtime?.split('.')[0]) < 6) {
      this.map.on('sourcedata', (e: { sourceId?: unknown; sourceDataType?: unknown }) => {
        const archive = e.sourceDataType === 'metadata' ? pmtilesArchive(e.sourceId) : undefined;
        const sourceId = e.sourceId as string;
        const told = `${sourceId}\0${archive}`;
        if (!archive || mltHinted.has(told) || !documentSourceIds().has(sourceId)) return;
        mltHinted.add(told);
        void archiveTileType(archive).then(async (tileType) => {
          const hint = tileType === 6 ? await mltNotice(archive, runtime) : undefined;
          if (!hint || this.destroyed) return;
          console.warn(`[maplibre-yaml] ${consoleText(hint)}`);
          options.onError?.(new Error(hint), false, { kind: 'source-hint', sourceId });
        });
      });
    }

    // Handle errors. Runtime maplibre error events are non-fatal — the map
    // still reaches `load` after a failed tile/sprite/glyph request — except
    // a basemap style that never loaded (classified above).
    // maplibre-gl v6 types `e.error` as `{ message }` (ErrorLike), not
    // Error; normalise so onError's contract holds on every major.
    // MapLibre fires `load` from a render frame in which every source has
    // settled, and a source whose TileJSON request failed settles without
    // asking for another frame. When the failure comes late — a basemap's
    // `pmtiles://` source waiting on a reader file that then didn't download
    // — no frame follows, `load` never fires and `mapReady()` would wait
    // forever. One more frame after a pre-load error lets MapLibre see it.
    let mapLoadFired = false;
    this.map.on('load', () => {
      mapLoadFired = true;
    });
    this.map.on('error', (e) => {
      if (!mapLoadFired && !this.destroyed) this.map.triggerRepaint?.();
      const raw = e.error as unknown;
      let error =
        raw instanceof Error
          ? raw
          : Object.assign(
              new Error(
                (raw as { message?: unknown } | undefined)?.message != null
                  ? String((raw as { message: unknown }).message)
                  : String(raw)
              ),
              { cause: raw }
            );
      // A Protomaps basemap on a file that lacks some of its tile layers:
      // MapLibre reports each basemap layer naming one (dozens). Those are
      // the basemap's internals, not the document's; the file check
      // (loadProtomapsBasemap) says what is wrong, once.
      if (protomaps && MISSING_PROTOMAPS_LAYER.test(error.message)) return;
      // MLT tiles from a PMTiles archive with 64-bit integer columns (U4,
      // KTD10): every tile fails alike. One notice for the source, with the
      // fix; the rest dropped.
      const failed = (e as { sourceId?: unknown }).sourceId;
      // The empty stand-in of a refused source (ml-k8l) — its data: tile
      // blocked by a page CSP, say: the refusal was its source's one notice.
      if (typeof failed === 'string' && this.layerManager?.isStandIn(failed)) return;
      const archive = BIGINT_FAILURE.test(error.message) ? pmtilesArchive(failed) : undefined;
      if (archive && typeof failed === 'string') {
        const told = `${failed}\0${archive}`;
        if (!int64Told.has(told)) {
          int64Told.add(told);
          void mltNotice(archive).then((notice) => {
            if (this.destroyed) return;
            const reported = notice ? Object.assign(new Error(notice), { cause: raw }) : error;
            options.onError?.(reported, false, classify(e as never, reported.message));
          });
        }
        return;
      }
      const hinted = withWorkerUrlHint(error.message, runtimeVersion());
      if (hinted !== error.message) error = Object.assign(new Error(hinted), { cause: raw });
      // Protomaps' hosted tiles (ml-wvt): MapLibre quotes the URL, key and
      // all. The key is redacted (no `cause` carries it on), and a refused
      // key says what to check.
      if (hostedKey && failed === PROTOMAPS_SOURCE_ID) {
        // Worded by the basemap's chunk; without it (it failed to load), no URL to redact.
        error = new Error(
          this.hostedFailure?.(error.message, hostedKey, (raw as { status?: unknown } | undefined)?.status) ??
            "Protomaps' hosted basemap didn't load."
        );
      }
      const context = classify(e as never, error.message);
      // A document tile or image source whose TileJSON or image request
      // failed (no `tile` on the event: not a tile's 404) — a `pmtiles://` or
      // `cog://` reader chunk that didn't download, say: `reload()` retries it.
      const ours = context?.kind === 'source' && !context.basemap ? context.sourceId : undefined;
      if (ours && !(e as { tile?: unknown }).tile && typeof (this.map.getSource(ours) as { url?: unknown } | undefined)?.url === 'string') {
        this.layerManager.tileJsonFailed.add(ours);
      }
      // A basemap style that never loads is fatal: without it no layer can
      // draw and `load` never fires.
      options.onError?.(error, context?.kind === 'style', context);
      if (context?.basemap && context.sourceId && !mapLoadFired) {
        const sourceId = context.sourceId;
        setTimeout(() => this.dropDeadBasemapSource(sourceId), 0);
      }
    });

    if (protomaps) this.loadProtomapsBasemap(protomaps, options);
  }

  /** `fitTo`'s padding for the map as it is now: the author's, else the default for its size. */
  private fitPadding(fitTo: FitToConfig): number | FitPadding {
    const canvas = this.map?.getContainer?.();
    return fitToPadding(fitTo, {
      width: canvas?.clientWidth ?? 0,
      height: canvas?.clientHeight ?? 0,
      bottomReserve: bottomControlsReserve(canvas),
    });
  }

  /**
   * A basemap source whose file couldn't be read before the map loaded,
   * on a maplibre-gl that counts it as still loading (4.x: a source whose
   * TileJSON request failed never reports itself loaded, so MapLibre never
   * fires `load` and `mapReady()` would wait forever). Its layers can draw
   * nothing; they and the source are removed so the map loads. The notice
   * already said why. Later releases count the failed source as settled and
   * keep it.
   */
  private dropDeadBasemapSource(sourceId: string): void {
    if (this.destroyed || !this.map) return;
    const source = this.map.getSource(sourceId) as { loaded?: () => boolean } | undefined;
    if (!source || typeof source.loaded !== 'function' || source.loaded()) return;
    try {
      for (const layer of this.map.getStyle()?.layers ?? []) {
        if ((layer as { source?: unknown }).source === sourceId) this.map.removeLayer(layer.id);
      }
      this.map.removeSource(sourceId);
      this.map.triggerRepaint?.();
    } catch (error) {
      console.warn(`[maplibre-yaml] the basemap source "${sourceId}" could not be removed:`, error);
    }
  }

  /**
   * `images:` without the ones whose URL the page's allowedOrigins refuse
   * (ml-k8l): each is never requested, and is reported as an image that
   * failed to load is (a warning and `image:error`).
   */
  private allowedImages(images: Record<string, ImageConfig>): Record<string, ImageConfig> {
    const allowed: Record<string, ImageConfig> = {};
    for (const [name, config] of Object.entries(images)) {
      const url = typeof config === 'string' ? config : config.url;
      // The URL the loader requests (control characters stripped), not the raw string.
      const refused = originRefusal(this.options.capabilities, [safeUrl(url) ?? url]);
      if (!refused) allowed[name] = config;
      else {
        console.warn(`[maplibre-yaml] image "${name}": ${refused.message}`);
        this.emit('image:error', { name, url });
      }
    }
    return allowed;
  }

  /**
   * Generate a Protomaps basemap's style (`mapStyle: { pmtiles: … }`) and
   * give it to the map, which was built without a style: the
   * `protomaps-basemap` chunk builds it, checks the file and its fonts and
   * icons, and sets it (formats/protomaps-basemap.ts, ml-7qa.5 U3).
   * Relative URLs resolve against the page (`base` was applied to the
   * document already). A chunk that fails to download, or a shorthand it
   * can't build, leaves a plain background under the document's layers,
   * with the map's notice.
   */
  private loadProtomapsBasemap(spec: ProtomapsBasemap, options: MapRendererOptions): void {
    const map = this.map;
    // Usually started at parse time already (ml-map); harmless if so.
    prefetchProtomapsBasemap(spec);
    const pageUrl = typeof document !== 'undefined' ? document.baseURI : undefined;
    const fail = (error: unknown) => {
      // The generator didn't download (offline, a blocker, a self-hosted
      // copy without dist/chunks/): no basemap, but the document's own
      // layers still draw on a plain background, and the notice says why.
      if (this.destroyed) return;
      const cause = error instanceof Error ? error : new Error(String(error));
      map.setStyle(fallbackBasemapStyle(spec, pageUrl) as never);
      console.warn(`[maplibre-yaml] the basemap could not be built: ${consoleText(cause.message)}`);
      options.onError?.(cause, false, { kind: 'basemap' });
    };
    getDecoder('protomaps-basemap').then((chunk) => {
      if (this.destroyed) return;
      this.hostedFailure = chunk.hostedBasemapFailure;
      chunk.showProtomapsBasemap({
        map,
        spec,
        ...(pageUrl ? { pageUrl } : {}),
        destroyed: () => this.destroyed,
        documentImage: (id) => this.imageRefs.names.has(id) || this.imageRefs.dynamic,
        report: (error, context) => options.onError?.(error, false, context),
        fail,
      });
    }, fail);
  }

  /**
   * Get the underlying MapLibre map instance
   */
  getMap(): MapLibreMap {
    return this.map;
  }

  /**
   * Record an image property value the document sets at runtime (a story's
   * `setLayoutProperty` action, for example), so a missing image it names is
   * reported as the document's, not dismissed as a basemap sprite gap.
   * Values of non-image properties are ignored.
   *
   * @param property - The layout/paint property (`icon-image`, `fill-pattern`, …).
   * @param value - Its value: a name, a `{token}` string, or an expression.
   */
  noteImageReference(property: string, value: unknown): void {
    noteImageValue(this.imageRefs, property, value);
  }

  /**
   * Check if map is loaded
   */
  isMapLoaded(): boolean {
    return this.isLoaded;
  }

  /**
   * Add a layer to the map
   */
  async addLayer(layer: Layer): Promise<void> {
    const prepared = this.prepareLayer(layer);
    if (!prepared) return;
    await this.layerManager.addLayer(prepared);
    this.eventHandler.attachEvents(prepared);
    this.emit('layer:added', { layerId: prepared.id });
  }

  /**
   * The per-layer prelude every add shares — first render, `addLayer`, and
   * an update's adds and replacements (`UpdateHost.prepareLayer`): the
   * version gate, image references, protocol registration and the basemap
   * text font. Returns the layer to add; `undefined` when it is skipped
   * with its own warning; throws when its protocol can't be used.
   */
  private prepareLayer(layer: Layer): Layer | undefined {
    // Version-gated layer types declare absence below their floor (U14,
    // the U8 precedent): one warning per type, the layer skipped, the rest
    // of the document unaffected — instead of MapLibre rejecting it.
    const reason = this.floorReason(layer);
    if (reason) {
      // One warning per layer, naming it and the floor (AE3); the map's notice too.
      if (!this.warnedFloor.has(layer.id)) {
        this.warnedFloor.add(layer.id);
        const message = `Layer \`${layer.id}\` isn't drawn: ${reason}.`;
        console.warn(`[maplibre-yaml] ${consoleText(message)}`);
        this.options.onError?.(new Error(message), false, { kind: 'layer', layerId: layer.id });
      }
      return undefined;
    }
    if (!this.supportsLayerType(layer.type)) {
      if (!this.warnedUnsupportedTypes.has(layer.type)) {
        this.warnedUnsupportedTypes.add(layer.type);
        console.warn(
          `[maplibre-yaml] Layer "${layer.id}" and any other ${layer.type} layers aren't drawn: ` +
            `${layer.type} layers need ${floorText(COLOR_RELIEF_RUNTIME_FLOOR, this.mapVersion())}.`
        );
      }
      return undefined;
    }
    noteLayerImageRefs(this.imageRefs, layer);
    // A layer added after load may bring its own PMTiles source (ml-cnv).
    const prepared = prepareProtocols(undefined, [layer]);
    const [unusable] = prepared?.failed.values() ?? [];
    if (unusable) throw unusable;
    return this.withBasemapTextFont(layer);
  }

  /**
   * A label layer with no `text-font` gets the basemap's own font stack
   * (ml-aot.53). MapLibre's default ("Open Sans Regular, Arial Unicode MS
   * Regular") is missing from most basemaps' glyphs (OpenFreeMap serves Noto
   * Sans), which floods the console with glyph 404s and one warning per
   * character. When the basemap names no font, warn once with the fix.
   */
  private withBasemapTextFont(layer: Layer): Layer {
    if (layer.type !== 'symbol') return layer;
    const layout = (layer as { layout?: Record<string, unknown> }).layout;
    if (!layout || layout['text-field'] === undefined || layout['text-font'] !== undefined) return layer;
    const font = this.basemapTextFont();
    if (font) return { ...layer, layout: { ...layout, 'text-font': font } } as Layer;
    if (!this.warnedNoTextFont) {
      this.warnedNoTextFont = true;
      // Worded by the messages chunk (off the CDN entry); its first clause without it.
      const id = layer.id;
      void loadMessages().then((m) =>
        console.warn(`[maplibre-yaml] ${consoleText(m?.describeNoTextFont(id) ?? `Layer \`${id}\` shows text but has no \`text-font\`.`)}`)
      );
    }
    return layer;
  }

  /**
   * The basemap font stack to borrow: the first plain stack that is all
   * "Regular" faces, else the stack its labels use most (ml-aot.61). Not
   * simply the first: OpenFreeMap Liberty's first label layer is a water
   * label in Noto Sans Italic, which made every borrowed label italic.
   */
  private basemapTextFont(): string[] | undefined {
    let layers: Array<{ layout?: Record<string, unknown> }> = [];
    try {
      layers = ((this.map as unknown as { getStyle?: () => { layers?: unknown[] } })
        .getStyle?.()?.layers ?? []) as typeof layers;
    } catch {
      return undefined;
    }
    const stacks: string[][] = [];
    for (const styleLayer of layers) {
      let font = styleLayer?.layout?.['text-font'];
      if (Array.isArray(font) && font[0] === 'literal') font = font[1];
      if (Array.isArray(font) && font.length > 0 && font.every((f) => typeof f === 'string')) {
        stacks.push([...(font as string[])]);
      }
    }
    if (stacks.length === 0) return undefined;
    const regular = stacks.find((stack) => stack.every((f) => /regular/i.test(f)));
    if (regular) return regular;
    const counts = new Map<string, { stack: string[]; n: number }>();
    for (const stack of stacks) {
      const key = stack.join('\u0000');
      const entry = counts.get(key) ?? { stack, n: 0 };
      entry.n += 1;
      counts.set(key, entry);
    }
    let best: { stack: string[]; n: number } | undefined;
    for (const entry of counts.values()) if (!best || entry.n > best.n) best = entry;
    return best?.stack;
  }

  /** The running maplibre-gl version, as best the runtime reports it. */
  private mapVersion(): string | undefined {
    const fromMap = (this.map as unknown as { version?: unknown }).version;
    return typeof fromMap === 'string' ? fromMap : runtimeVersion();
  }

  /**
   * Why `layer` isn't drawn on this runtime, as the notice words it after
   * "isn't drawn: " — a `flow` / `field` layer below its floor, or a layer
   * reading `global-state` below 5.6 (which MapLibre would refuse) — or
   * `undefined`. The params panel offers no checkbox for such a layer.
   */
  private floorReason(layer: Layer): string | undefined {
    if (isFlowLayerType(layer.type) && !this.supportsLayerType(layer.type)) {
      return `${layer.type} layers need ${floorText(FLOW_RUNTIME_FLOOR, this.mapVersion())}`;
    }
    const l = layer as { paint?: unknown; layout?: unknown; filter?: unknown };
    if (!this.stateSetter() && JSON.stringify([l.paint, l.layout, l.filter]).includes('"global-state"')) {
      return `it reads \`global-state\`, which needs ${floorText(STATE_RUNTIME_FLOOR, this.mapVersion())}`;
    }
    return undefined;
  }

  /**
   * Whether the running maplibre-gl can render a layer type: `color-relief`
   * needs 5.6, `flow` and `field` 5.0 (the custom-layer contract with
   * `projectTile()`, KTD8). An unknown version is not a claim — the layer is
   * attempted and MapLibre (or the flow chunk) has the final word.
   */
  private supportsLayerType(type: string): boolean {
    const floor = type === 'color-relief' ? COLOR_RELIEF_RUNTIME_FLOOR : isFlowLayerType(type) ? FLOW_RUNTIME_FLOOR : undefined;
    if (floor === undefined) return true;
    const version = this.mapVersion();
    return version === undefined || meetsVersion(version, floor);
  }

  /**
   * Put the document's flow and field layers back after a restored WebGL
   * context (see the `webglcontextrestored` handler), in document order.
   * Until the restored style has loaded MapLibre refuses the add; its
   * `style.load` calls this again.
   */
  private restoreFlowLayers(): void {
    if (this.destroyed) return;
    try {
      const restored = this.layerManager.flows.restore();
      this.flowRestorePending = false;
      if (restored) this.orderDocumentLayers(this.applied.layers);
    } catch {
      // The style is still loading: its `style.load` retries.
    }
  }

  /**
   * Remove a layer from the map
   */
  removeLayer(layerId: string): void {
    this.eventHandler.detachEvents(layerId);
    this.layerManager.removeLayer(layerId);
    this.emit('layer:removed', { layerId });
  }

  /**
   * Set layer visibility
   */
  setLayerVisibility(layerId: string, visible: boolean): void {
    this.layerManager.setVisibility(layerId, visible);
  }

  /**
   * Set one paint property of a `flow` or `field` layer (a story chapter's
   * `setPaintProperty` action): MapLibre refuses paint on a custom layer, so
   * the value is merged into the layer's paint and handed to the layer
   * object, as a live update does. Answers false for any other layer, which
   * the caller paints through MapLibre.
   */
  setFlowLayerPaint(layerId: string, property: string, value: unknown): boolean {
    return this.layerManager.flows.setProperty(layerId, 'paint', property, value) === null;
  }

  /**
   * Update layer data
   */
  updateLayerData(layerId: string, data: GeoJSON.GeoJSON): void {
    // Same reasoning as the refresh path: replacing the data invalidates any
    // tracked feature id, so clear before the new features land.
    this.eventHandler.resetFeatureState(layerId);
    this.layerManager.updateData(layerId, data);
  }

  /**
   * Add controls to the map
   *
   * @remarks
   * Called automatically on map load when a `controls:` config was passed via
   * {@link MapRendererOptions}. Calling it manually marks controls as added so
   * the automatic invocation is skipped (no double-add).
   *
   * The controls but the attribution are the map's extras (ml-7qa.5 U3).
   * Imported from `@maplibre-yaml/core` they are added at once. On the CDN
   * script and in bundler builds of `/register` and `/components`, before
   * the extras have loaded, `controls.attribution` is added at once and the
   * others once `chunks/extras.js` is in (see {@link MapRenderer.extrasReady}).
   */
  addControls(config: ControlsConfig): void {
    this.controlsAdded = true;
    const extras = extensionSlot('extras');
    const others = hasExtrasControls(config);
    if (extras || !others) {
      if (extras && others) this.controls(extras).addControls(config, { attribution: false });
      this.setAttributionControl(config.attribution);
      return;
    }
    // The credit now; the other controls once the extras are here (ml-7qa.5
    // U3), then the credit again after them, in the order a synchronous add gives.
    this.setAttributionControl(config.attribution);
    this.withExtras('controls:', (loaded) => {
      this.controls(loaded).addControls(config, { attribution: false });
      this.setAttributionControl(config.attribution);
    });
  }

  /**
   * The configured attribution control (`controls.attribution`): replaced
   * by a fresh one, or removed (`undefined`/`false`). In the entry, never
   * the extras' (ml-7qa.5 U3 review): with `controls.attribution` MapLibre's
   * own control is off, so this is the map's only credit.
   */
  private setAttributionControl(attribution: unknown): void {
    if (this.attributionControl) {
      this.map.removeControl(this.attributionControl.control as never);
      this.attributionControl = null;
    }
    const configured = configuredAttributionControl(attribution);
    if (!configured) return;
    this.attributionGuard.scrub();
    this.map.addControl(configured.control as never, configured.position as never);
    this.attributionControl = { control: configured.control };
  }

  /**
   * Frame a `fitTo` again when the bottom controls (a long attribution on a
   * phone, a scale bar) turn out taller than the margin the first fit kept.
   */
  private refitForControls(fitTo: FitToConfig | undefined): void {
    if (!this.mapReadyFit || !fitTo || fitTo.padding !== undefined || this.destroyed) return;
    const container = this.map.getContainer?.();
    const measured = bottomControlsReserve(container);
    const assumed =
      (container?.clientWidth ?? 0) < NARROW_MAP_WIDTH ? ATTRIBUTION_RESERVE_NARROW : ATTRIBUTION_RESERVE_WIDE;
    if (measured !== undefined && measured > assumed) {
      this.map.fitBounds(this.mapReadyFit.bounds as never, this.fitOptions(fitTo));
    }
  }

  /**
   * Write the first value of each `parameters:` control whose key has none
   * yet (a range's midpoint, a toggle's `false`; see `parameterSeed`), as
   * the panel did when it was built, with the same events. In the entry
   * (ml-7qa.5 U3 review), so a filter reading the key never sees null while
   * the panel's code loads, or when it can't.
   */
  private seedParameters(
    parameters: Record<string, unknown> | undefined,
    state: Record<string, unknown> | undefined
  ): void {
    if (!parameters) return;
    // Below maplibre-gl 5.6 only a time parameter seeds: writeState records nothing else there.
    for (const [key, meta] of Object.entries(parameters)) {
      if (this.stateValues.has(key) || stateDefault(state?.[key]) !== undefined) continue;
      const seed = parameterSeed((meta ?? {}) as ParameterMeta);
      if (seed === undefined || !this.writeState({ [key]: seed }, 'seed').length) continue;
      this.emit('parameter:change', { key, value: seed });
      this.emitStateChange([key]);
    }
  }

  /**
   * Resolves once the map's extras — the legend's builder, the controls,
   * the markers, the images loader and the params panel — are loaded
   * (ml-7qa.5 U3). Imported from `@maplibre-yaml/core` they are loaded at
   * import, and this resolves at once; on the CDN script and in bundler
   * builds of `/register` and `/components` they are a file of their own
   * (`chunks/extras.js`), which this starts downloading if no map has yet.
   *
   * @throws (rejects) the download's error when the file can't be downloaded.
   */
  extrasReady(): Promise<void> {
    return extensionSlot('extras') ? Promise.resolve() : loadExtensions(['extras']);
  }

  /**
   * Resolves once the map's chrome — the document's controls, legend,
   * params panel and markers — is on the map (ml-7qa.5 U3): at style load
   * when the extras are already here or the document uses none, else once
   * `chunks/extras.js` has arrived and they have been added. Resolves too
   * when that file couldn't be downloaded (the map then has no such chrome,
   * and the failure is reported through `onError`). Never rejects.
   *
   * For code that inspects the map's controls or legend once it has loaded:
   * on the CDN build they may come after `load`.
   */
  chromeReady(): Promise<void> {
    return this.chromeApplied;
  }

  /** The controls' manager, created from the `extras` slot on first use. */
  private controls(extras: ExtrasExtension): ControlsManager {
    return (this.controlsManager ??= new extras.ControlsManager(this.map, {
      ...(this.controlsTerrain ? { terrain: this.controlsTerrain } : {}),
      beforeAttribution: () => this.attributionGuard.scrub(),
      // `controls.playback` (ml-nb1.4 U8): this renderer's public state methods, and narrow reads of the rest.
      playback: {
        host: this,
        strings: this.strings,
        parameters: () => this.timeOptions.parameters as Record<string, unknown> | undefined,
        mount: (corner, el) => this.chromeLayout().mount(corner, el, CHROME_RANK.playback),
      },
    }));
  }

  /** The legend's builder, created from the `extras` slot on first use. */
  private legend(extras: ExtrasExtension): LegendBuilder {
    return (this.legendBuilder ??= new extras.LegendBuilder({ strings: this.strings }));
  }

  /**
   * `apply` with the `extras` slot (ml-7qa.5 U3): now when it is filled,
   * else once its chunk arrives (a host calling `addControls()` or
   * `buildLegend()` itself); a chunk that doesn't download is reported
   * once, naming `neededBy`.
   */
  private withExtras(neededBy: string, apply: (extras: ExtrasExtension) => void): void {
    const extras = extensionSlot('extras');
    if (extras) {
      apply(extras);
      return;
    }
    void loadExtensions(['extras'], { extras: neededBy }).then(
      () => {
        if (!this.destroyed) apply(requireExtension('extras'));
      },
      (error: unknown) => {
        if (!this.destroyed) this.reportExtrasFailure(error, neededBy);
      }
    );
  }

  /**
   * The `extras` chunk couldn't be downloaded (ml-7qa.5 U3): the map draws
   * without what needed it, and one notice says what, once per map.
   */
  private reportExtrasFailure(error: unknown, neededBy: string | undefined): void {
    if (this.extrasReported) return;
    this.extrasReported = true;
    const message = extrasFailureMessage(error, neededBy);
    console.warn(`[maplibre-yaml] ${message}`);
    this.options.onError?.(Object.assign(new Error(message), { cause: error }), false, { kind: 'extras' });
  }

  /**
   * Build legend in container
   *
   * @remarks
   * Called automatically on map load when a `legend:` config was passed via
   * {@link MapRendererOptions}. Calling it manually marks the legend as built
   * so the automatic invocation is skipped (no double-build).
   *
   * The legend's builder is part of the map's extras (ml-7qa.5 U3): on the
   * CDN script and in bundler builds of `/register` and `/components`,
   * before they have loaded, the legend is drawn once `chunks/extras.js` is
   * in (see {@link MapRenderer.extrasReady}).
   */
  buildLegend(container: string | HTMLElement, layers: Layer[], config?: LegendConfig): void {
    this.legendBuilt = true;
    const target = { container, layers, ...(config ? { config } : {}) };
    this.legendTarget = target;
    this.withExtras('legend:', (extras) => {
      // Drawn later (the chunk was still on its way): only if it is still the legend to draw.
      if (this.legendTarget === target) this.legend(extras).build(container, layers, config);
    });
  }

  /**
   * Redraw the legend buildLegend() drew, after a `classify:` layer's classes
   * changed (computed breaks landed, a refresh moved them). A legend the
   * host replaced through the `legend` slot is the host's to update.
   */
  private redrawLegend(): void {
    const target = this.legendTarget;
    // No builder yet: nothing was drawn (buildLegend draws when the extras arrive).
    if (!target || this.destroyed || !this.legendBuilder) return;
    const el =
      typeof target.container === 'string' ? document.getElementById(target.container) : target.container;
    // Keep the reader's open/closed choice across a redraw (a refresh).
    const open = el?.querySelector('details')?.open;
    this.legendBuilder.build(target.container, target.layers, target.config);
    const details = el?.querySelector('details');
    if (details && open !== undefined) details.open = open;
  }

  /**
   * Build the params/toggle panel (U8, R11): `parameters:` metadata joined
   * with `state:` defaults, plus visibility checkboxes for layers with an
   * authored `label:` whose `toggleable` is not false. The label gate is
   * deliberate — `toggleable` defaults to true on every layer, so listing
   * all toggleable layers would put chrome on every map ever written; an
   * authored display label is the document saying "this layer is
   * user-facing". Registered in the corner system (KTD10) at
   * `controls.parameters.position` (top-left), under a legend sharing it;
   * `controls.parameters: false` hides it. A time parameter that
   * `controls.playback` plays is playback's: the panel leaves it out, so a
   * key never has two controls.
   */
  private buildParamsPanel(
    layers: Layer[],
    options: Pick<MapRendererOptions, 'parameters' | 'state' | 'controls'>,
    setState: ((name: string, value: unknown) => void) | undefined
  ): void {
    if (this.paramsBuilt) return;
    // A rebuilt panel's new parameters get their first value from the entry
    // too (the panel finds them set and writes nothing more).
    this.seedParameters(options.parameters as Record<string, unknown> | undefined, options.state);
    const toggleableLayers = layers.flatMap((layer) => {
      const l = layer as unknown as Record<string, unknown>;
      // A layer this runtime doesn't draw (`floorReason`) gets no checkbox: it has its notice.
      if (!isToggleableLayer(l) || this.floorReason(layer)) return [];
      // Hidden is hidden however it was spelled: `visible: false` or the
      // spec-native `layout: { visibility: "none" }` passthrough — unless
      // the reader toggled it, which outlives a rebuild (KTD6).
      const layout = l['layout'] as Record<string, unknown> | undefined;
      const id = String(l['id']);
      return [
        {
          id,
          label: l['label'] as string,
          visible: this.visibility.get(id) ?? (l['visible'] !== false && layout?.['visibility'] !== 'none'),
        },
      ];
    });
    // Playback's parameter is playback's control (one control per key).
    const owned = playbackParameter(options.controls, options.parameters);
    const parameters = Object.fromEntries(
      Object.entries((options.parameters ?? {}) as Record<string, ParameterMeta>).filter(([key]) => key !== owned)
    );
    const corner = paramsPanelCorner(options.controls);
    const panelConfig: ParamsPanelConfig = {
      ...(options.parameters ? { parameters } : {}),
      ...(options.state ? { state: options.state } : {}),
      values: this.getState(),
      toggleableLayers,
      stateSupported: typeof setState === 'function',
      runtime: this.mapVersion(),
    };
    // A rebuild with nothing left to show (or a hidden panel) takes its slot
    // out of the corner — an empty slot would still take a gap there — and
    // one moved to another corner (a live update) is mounted again there.
    if (this.paramsMount && (!corner || !hasPanelContent(panelConfig) || corner !== this.paramsCorner)) {
      this.chromeLayout().unmount(this.paramsMount);
      this.paramsMount = null;
    }
    this.paramsMount?.replaceChildren();
    if (!corner || !hasPanelContent(panelConfig)) return;
    // The panel's builder is the `extras` slot's (ml-7qa.5 U3): here for a
    // document with panel content, unless its chunk failed (reported).
    const extras = extensionSlot('extras');
    if (!extras) return;

    this.paramsBuilt = true;
    const mount = (this.paramsMount ??= this.mountParams(corner));
    (this.paramsBuilder ??= new extras.ParamsBuilder({
      strings: this.strings,
      language: mapLanguage(this.map),
    })).build(mount, panelConfig, {
      onStateChange: (key, value, seed) => {
        // One `parameter:change` per key (compatibility) and one `state:change`.
        if (this.destroyed || !this.writeState({ [key]: value }, seed ? 'seed' : 'user').length) return;
        this.emit('parameter:change', { key, value });
        this.emitStateChange([key]);
      },
      onToggleLayer: (layerId, visible) => {
        if (this.destroyed) return;
        this.visibility.set(layerId, visible);
        // The panel is interactive before the layer chain settles (images
        // load first) — a toggle made in that window is DEFERRED, not
        // dropped; one made against a layer that never landed warns.
        if (!this.map.getLayer(layerId)) {
          if (this.layersAdded) {
            console.warn(
              `[maplibre-yaml] cannot toggle layer "${layerId}" — it is not on the map.`
            );
            return;
          }
          this.pendingVisibility.set(layerId, visible);
          return;
        }
        this.layerManager.setVisibility(layerId, visible);
        this.emit('layer:visibility', { layerId, visible });
      },
    });
    // Below 5.6 the panel's own line says the controls aren't shown, and
    // `applyStateDefaults` said why on the console: no second console line.
  }

  /** The params panel's slot in the corner system, at `corner`: after a legend there, before playback and author slots. */
  private mountParams(corner: ChromeCorner): HTMLElement {
    const mount = document.createElement('div');
    this.chromeLayout().mount(corner, mount, CHROME_RANK.parameters);
    this.paramsCorner = corner;
    return mount;
  }

  /** Whether `values` names a key that is not a time parameter's (which work below maplibre-gl 5.6, ml-nb1.4 U6). */
  private notTime(values: object = {}): boolean {
    return Object.keys(values).some((key) => !this.timeParams.has(key));
  }

  /** MapLibre's `setGlobalStateProperty`, when the runtime has one (>= 5.6). */
  private stateSetter(): ((name: string, value: unknown) => void) | undefined {
    return (this.map as unknown as { setGlobalStateProperty?: (name: string, value: unknown) => void })
      .setGlobalStateProperty;
  }

  /**
   * Apply the document's `state:` defaults (`{ key: { default } }`) on
   * load. On a runtime without `setGlobalStateProperty` a declared block
   * warns once instead of silently doing nothing (the declared-absence
   * posture, R5/U8).
   */
  private applyStateDefaults(state: Record<string, unknown> | undefined): void {
    if (!state || Object.keys(state).length === 0) return;
    // Below 5.6 a time parameter's key is still recorded (it fills source URLs, ml-nb1.4 U6); the rest warn.
    if (typeof this.stateSetter() !== 'function' && this.notTime(state)) {
      console.warn(`[maplibre-yaml] this document declares \`state:\`, but ${noStateSetter(this.mapVersion())}; layers that read it aren't drawn.`);
    }
    this.syncState(state, Object.keys(state));
  }

  /**
   * The next document's defaults for `keys` (KTD6): a changed or new
   * default replaces the current value unless a reader set it; a key the
   * document no longer declares (or that declares nothing) is forgotten.
   *
   * @returns The keys whose current value changed.
   */
  private syncState(state: Record<string, unknown> | undefined, keys: readonly string[]): string[] {
    const changed: string[] = [];
    const defaults: Record<string, unknown> = {};
    for (const key of keys) {
      const value = stateDefault(state?.[key]);
      if (value === undefined) {
        if (this.stateValues.delete(key)) changed.push(key);
      } else if (this.stateValues.get(key)?.provenance !== 'user') {
        defaults[key] = value;
        changed.push(key);
      }
    }
    this.writeState(defaults, 'default');
    return changed;
  }

  /**
   * Record `values` as current under `provenance` and write them to the
   * map's global state.
   *
   * A time parameter's key (ml-nb1.4 U6) is recorded without one too, and
   * the sources whose URLs name it follow.
   *
   * @returns The keys recorded: every key with `setGlobalStateProperty`
   *   (>= 5.6), else the time keys — what a `state:change` may name.
   */
  private writeState(values: Record<string, unknown>, provenance: StateProvenance): string[] {
    const setState = this.stateSetter();
    const recorded: string[] = [];
    for (const [key, value] of Object.entries(values)) {
      const time = this.timeParams.has(key);
      if (!setState && !time) continue;
      recorded.push(key);
      this.stateValues.set(key, { value, provenance });
      if (time) {
        this.layerManager.timeChanged(key);
        // A `light.sun` reading a time key (ml-3mwb U6): relit once the burst is over, with the newest value.
        if (this.lit?.[0].sun && !this.relighting) {
          this.relighting = true;
          queueMicrotask(() => {
            this.relighting = false;
            try {
              if (!this.destroyed) this.applyLight(this.lit![0], this.lit![1], true);
            } catch (error) {
              console.warn('[maplibre-yaml] `light:` could not be applied:', error);
            }
          });
        }
      }
      if (setState) {
        try {
          setState.call(this.map, key, value);
        } catch (error) {
          // A host setStyle() in flight makes MapLibre throw "Style is not
          // done loading": the value is current and lands on `style.load`.
          console.warn('[maplibre-yaml] state write deferred to the next style load:', error);
        }
      }
    }
    return recorded;
  }

  /**
   * The document's time parameters and state defaults, which fill `{key}`
   * in source URLs (ml-nb1.4 U6); its `parameters:`, which playback reads.
   * An update moves them to the next document's before its operations run.
   */
  private useTime(options: Pick<MapRendererOptions, 'parameters' | 'state'>): void {
    this.timeParams = timeParameters(options.parameters as Record<string, unknown> | undefined);
    this.timeOptions = options;
  }

  /**
   * A time key's current value as it fills a URL: what was written, else a
   * write queued before load, else the `state:` default, else the first
   * value. `undefined` for a word that is not a time key.
   */
  private timeValue(key: string): string | undefined {
    const values = this.timeParams.get(key);
    if (!values) return undefined;
    const pending = this.pendingState;
    const value = this.stateValues.has(key)
      ? this.stateValues.get(key)!.value
      : pending && key in pending
        ? pending[key]
        : (stateDefault(this.timeOptions.state?.[key]) ?? values[0]);
    return String(value);
  }

  private emitStateChange(changed: string[]): void {
    if (changed.length) this.emit('state:change', { values: this.getState(), changed });
  }

  /**
   * The document's current `state:` values (live documents, KTD6): its
   * defaults, the panel's seeds and every write since, by key.
   */
  getState(): Record<string, unknown> {
    const values: Record<string, unknown> = {};
    for (const [key, entry] of this.stateValues) values[key] = entry.value;
    return values;
  }

  /**
   * Write `state:` values (live documents, R12): each goes through
   * `setGlobalStateProperty`, the params panel follows, and one
   * `state:change` fires. A key the document's `state:` block does not
   * declare refuses the whole call — nothing is written — as does a
   * `type: time` parameter's key with a value its `values:` don't list; a
   * write made before the map loads is applied once it does, after the
   * defaults.
   *
   * @throws When a key is undeclared, a time key's value is not one of its
   *   values, or the running maplibre-gl has no `setGlobalStateProperty`
   *   (below 5.6) for a key that is not a time parameter's.
   */
  setState(values: Record<string, unknown>): void {
    const declared = this.applied.options.state ?? {};
    const undeclared = Object.keys(values).filter((key) => !(key in declared));
    if (undeclared.length) {
      throw new Error(`[maplibre-yaml] setState: the document's \`state:\` block declares no ${undeclared.map((key) => `"${key}"`).join(', ')}`);
    }
    // A time key takes one of its declared values only (ml-nb1.4): its value goes into source URLs.
    const undeclaredValue = Object.keys(values).find((key) => this.timeParams.get(key)?.includes(values[key]) === false);
    if (undeclaredValue) throw new Error(`[maplibre-yaml] setState: "${undeclaredValue}" is not one of its values`);
    if (!this.isLoaded) {
      this.pendingState = { ...this.pendingState, ...values };
      return;
    }
    // Below 5.6 a call with any key but a time parameter's writes nothing (ml-nb1.4 U6).
    if (!this.stateSetter() && this.notTime(values)) {
      throw new Error(`[maplibre-yaml] setState: ${noStateSetter(this.mapVersion())}`);
    }
    this.emitStateChange(this.writeState(values, 'user'));
    // The panel's controls show the values in place (a playback step keeps focus and an open menu); rebuilt when one can't.
    if (this.paramsMount && !this.paramsBuilder?.setValues(values)) this.syncParamsPanel(this.applied.layers, this.applied.options);
  }

  /**
   * The classify runtime over `layers` and `sources`, wired to the legend,
   * the event bus and the error path; `null` when no layer is classified.
   * The runtime is the `classify` slot's (ml-7qa.5 U2), filled when a
   * document with a classified layer was parsed.
   */
  private createClassify(layers: Layer[], sources: Record<string, LayerSource> | undefined): ClassifyRuntime | null {
    if (!layers.some((layer) => classifyRecordOf(layer) !== undefined)) return null;
    const { ClassifyRuntime } = requireExtension('classify');
    return new ClassifyRuntime(
      this.map,
      layers as never,
      sources as Record<string, unknown> | undefined,
      (sourceId) => this.layerManager.getSourceData?.(sourceId),
      (layerId, record) => {
        this.redrawLegend();
        this.emit('layer:classified', { layerId, classify: record });
      },
      {
        readsByView: (sourceId) => this.layerManager.readsByView?.(sourceId) ?? false,
        // A GeoParquet source read by view: its breaks from the whole column (0.10 U3).
        wholeColumn: (sourceId, fields) => this.layerManager.wholeColumns?.(sourceId, fields),
        // A live url: change gives the source a new reader: its breaks come from the new file.
        readerToken: (sourceId) => this.layerManager.readerToken?.(sourceId),
        // A `data:` URL the page's allowedOrigins refuse is never fetched for breaks (ml-k8l).
        allowsUrl: (url) => !originRefusal(this.options.capabilities, [url]),
        onRefused: (layerId, sourceId, error) => {
          console.warn(`[maplibre-yaml] ${consoleText(error.message)}`);
          this.options.onError?.(error, false, { kind: 'classify', layerId, sourceId });
        },
        // An author hint: the console always, the page while developing.
        onFieldProblem: (layerId, message) => {
          console.warn(`[maplibre-yaml] ${consoleText(message)}`);
          this.options.onError?.(new Error(message), false, { kind: 'classify-field', layerId });
        },
      }
    );
  }

  /** Standalone `markers:`: the current ones go, the block's are added (none for an absent block). */
  private syncMarkers(markers: MarkerConfig[] | undefined): void {
    this.markersManager?.destroy();
    this.markersManager = null;
    if (!markers || markers.length === 0) return;
    // The `extras` slot's (ml-7qa.5 U3): here unless its chunk failed (reported).
    const extras = extensionSlot('extras');
    if (!extras) return;
    this.markersManager = new extras.MarkersManager(this.map, this.options.capabilities, {
      onMarkersAdded: (count) => this.emit('markers:added', { count }),
      onMarkerClick: (index, at) => this.emit('marker:click', { index, at }),
      onMarkerIconError: (index, icon) => this.emit('marker:icon-error', { index, icon }),
    });
    this.markersManager.add(markers);
  }

  /** Standalone `popups:`: the open ones close, the block's open (none for an absent block). */
  private syncPopups(popups: StandalonePopupConfig[] | undefined): void {
    this.popupsManager?.destroy();
    this.popupsManager = null;
    if (!popups || popups.length === 0) return;
    this.popupsManager = new PopupsManager(this.map, this.options.capabilities);
    this.popupsManager.add(popups);
  }

  /**
   * The legend over the next document's layers (live documents): redrawn in
   * place when it exists (the reader's open/closed choice kept), created
   * when the document gains one, removed when it loses it or the host's
   * `legend` slot stands in for it.
   */
  private syncLegend(layers: Layer[], legendOption: LegendConfig | false | undefined): void {
    if (this.options.legendElement) return;
    const legend = effectiveLegend(legendOption, layers, AUTO_LEGEND);
    const target = this.legendTarget;
    if (legend && target && this.autoLegendContainer && target.config?.position === legend.position) {
      this.legendTarget = { container: target.container, layers, config: legend };
      this.redrawLegend();
      return;
    }
    this.autoLegendContainer?.remove();
    this.autoLegendContainer = null;
    this.legendTarget = null;
    this.legendBuilt = false;
    if (legend) this.buildLegend(this.createLegendContainer(legend), layers, legend);
  }

  /** The params panel rebuilt into its slot from the next document, seeded from current values. */
  private syncParamsPanel(layers: Layer[], options: DocumentOptions): void {
    this.paramsBuilt = false;
    this.buildParamsPanel(layers, options, this.stateSetter());
  }

  /** The classify runtime re-seeded from the next document, created when the document gains its first classified layer. */
  private syncClassify(layers: Layer[], sources: Record<string, LayerSource>, layerIds: readonly string[]): void {
    if (!this.classify) {
      const runtime = this.createClassify(layers, sources);
      if (!runtime) return;
      this.classify = runtime;
    } else {
      this.classify.reseed(layers as never, sources, layerIds);
    }
    void this.classify.layersReady();
  }

  /** Rename and re-describe the map: MapLibre's own `Map.Title` and the canvas's `aria-*`. */
  private setTitle(title: string | undefined, description: string | undefined): void {
    const generic = this.strings('Map.Title');
    const named = title?.trim() ? title : undefined;
    const locale = (this.map as unknown as { _locale?: Record<string, unknown> })._locale;
    if (locale && typeof locale === 'object') locale['Map.Title'] = named ?? generic;
    const canvas = this.map.getCanvas?.();
    const described = this.descriptionEl;
    if (described && canvas) {
      const ids = (canvas.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((id) => id && id !== described.id);
      if (ids.length > 0) canvas.setAttribute('aria-describedby', ids.join(' '));
      else canvas.removeAttribute('aria-describedby');
    }
    described?.remove();
    if (!named) canvas?.setAttribute('aria-label', generic);
    this.descriptionEl = applyAccessibleName(this.map, {
      ...(named !== undefined ? { title: named } : {}),
      ...(description !== undefined ? { description } : {}),
      strings: this.strings,
    });
  }

  /**
   * The constructor options whose shape depends on the running maplibre-gl
   * (ml-vwz): `dragRotate`, `maxBounds` and `globalState`, each as
   * map-options.ts shapes it for `runtimeVersion()`, with its notice printed.
   * Only keys that need a word are returned, so the spread changes nothing else.
   */
  private shapeMapOptions(config: Record<string, unknown>, state: Record<string, unknown> | undefined): Record<string, unknown> {
    const version = runtimeVersion();
    const shaped: Record<string, unknown> = {};
    for (const [key, shape] of [['dragRotate', dragRotateForRuntime], ['maxBounds', maxBoundsForRuntime]] as const) {
      if (config[key] === undefined) continue;
      const { value, notice } = shape(config[key], version);
      if (notice) console.warn(`[maplibre-yaml] ${notice}`);
      shaped[key] = value;
    }
    // `config` is the constructor's own copy (a rest of the document's
    // config): a host's `globalState` never reaches MapLibre — `state:` is
    // the one source of truth (the parser says so at the key) — and a
    // function-typed option a document spelled as a value (the parser warns)
    // is dropped before MapLibre would call it.
    delete config['globalState'];
    // Not a MapLibre option (the setter applies it after construction, ml-7w4k).
    delete config['verticalFieldOfView'];
    for (const key of MAPLIBRE_FUNCTION_OPTIONS) if (key in config && typeof config[key] !== 'function') delete config[key];
    const globalState = globalStateForRuntime(state, version);
    if (globalState) shaped['globalState'] = globalState;
    return shaped;
  }

  /**
   * One map option with a setter whose value the runtime may need reshaped
   * (ml-vwz, live documents KTD7): `dragRotate` through the handler's
   * `enable(options)` / `disable()`, `maxBounds` through `setMaxBounds`
   * (`undefined`, a removed key, clears it). The same shaping as construction.
   * A removed `dragRotate` goes back to MapLibre's own default, which is
   * enabled only on an interactive map (`interactive && dragRotate`).
   * `verticalFieldOfView` goes through {@link applyVerticalFieldOfView}.
   */
  private applyMapOption(option: 'dragRotate' | 'maxBounds' | 'verticalFieldOfView', value: unknown): void {
    if (option === 'verticalFieldOfView') {
      this.applyVerticalFieldOfView(value as number | undefined);
      return;
    }
    const version = this.mapVersion();
    if (option === 'dragRotate') {
      const handler = (this.map as unknown as { dragRotate?: { enable?: (o?: unknown) => void; disable?: () => void } }).dragRotate;
      if (!handler) return;
      if (value === false || (value === undefined && this.applied.config.interactive === false)) {
        handler.disable?.();
        return;
      }
      const shaped = dragRotateForRuntime(value ?? true, version);
      if (shaped.notice) console.warn(`[maplibre-yaml] ${shaped.notice}`);
      handler.enable?.(shaped.value);
      return;
    }
    const shaped = maxBoundsForRuntime(value, version);
    if (shaped.notice) console.warn(`[maplibre-yaml] ${shaped.notice}`);
    (this.map as unknown as { setMaxBounds: (b: unknown) => void }).setMaxBounds(shaped.value ?? null);
  }

  /**
   * The document's `verticalFieldOfView` (ml-7w4k) through MapLibre's
   * `setVerticalFieldOfView()` — there is no map option — at construction
   * and on a live update; `undefined` (a removed key) restores the field of
   * view the map had before the document set one. Decided by the method,
   * not the version: maplibre-gl 4 has none, so the map keeps its default
   * and the first value it is handed prints one notice naming the floor.
   */
  private applyVerticalFieldOfView(value: number | undefined): void {
    const map = this.map as unknown as {
      getVerticalFieldOfView?: () => number;
      setVerticalFieldOfView?: (fov: number) => unknown;
    };
    if (typeof map.setVerticalFieldOfView !== 'function' || typeof map.getVerticalFieldOfView !== 'function') {
      if (value === undefined || this.fieldOfViewWarned) return;
      this.fieldOfViewWarned = true;
      console.warn(`[maplibre-yaml] ${verticalFieldOfViewNotice(value, this.mapVersion())}`);
      return;
    }
    this.defaultFieldOfView ??= map.getVerticalFieldOfView();
    const next = value ?? this.defaultFieldOfView;
    if (map.getVerticalFieldOfView() !== next) map.setVerticalFieldOfView(next);
  }

  /** One 3D, projection or light block applied in place, or cleared when the document dropped it. */
  private applyScene(option: 'projection' | 'sky' | 'terrain' | 'light', value: unknown): void {
    const map3d = this.map as unknown as Scene3DMap;
    switch (option) {
      case 'projection':
        applyProjection(map3d, (value ?? { type: 'mercator' }) as ProjectionConfig);
        return;
      case 'sky':
        if (value) applySky(map3d, value as SkyConfig);
        else map3d.setSky?.call(map3d, undefined as never);
        return;
      case 'terrain':
        if (value) applyTerrain(map3d, value as TerrainConfig, true);
        else map3d.setTerrain?.call(map3d, null);
        return;
      case 'light':
        // A rejected light (setLight validates) is the update's failure to record, not a warning.
        // The update engine hands a sun its `at` (the next document's centre).
        this.applyLight((value ?? {}) as LightConfig, undefined);
        return;
    }
  }

  /**
   * `map.setLight` with `light`, a `light.sun` resolved to the spec light it
   * stands for (ml-3mwb U3) at `center` unless it has its own `at`. The
   * parser loaded the `sun` chunk for such a document, so this is
   * synchronous and the first frame is lit right; a light handed over
   * without a parse waits for the chunk.
   *
   * A `{key}` in the sun's `date` or `time` takes the time key's current
   * value (ml-3mwb U6). A key's write comes back here (`writeState`) with
   * `changed`: MapLibre's light is set only when the one it resolves to
   * differs — a time write, never a document diff, so it works below
   * maplibre-gl 5.6 too.
   */
  private applyLight(light: LightConfig, center: unknown, changed?: boolean): void {
    const before = this.lit?.[2];
    this.lit = [light, center];
    const sun = light.sun ? extensionSlot('sun') : null;
    if (sun === undefined) {
      loadExtensions(['sun'])
        .then(() => this.destroyed || this.applyLight(light, center))
        .catch((error: unknown) => console.warn('[maplibre-yaml] `light:` could not be applied:', error));
      return;
    }
    const next = sun ? sun.resolveLight(light, center as number[], (key) => this.timeValue(key)) : light;
    const json = JSON.stringify(next);
    if (!changed || json !== before) this.map.setLight(next as never);
    this.lit[2] = json;
  }

  /**
   * A `fitTo` added or re-targeted by an update (KTD13): frame its source
   * once, now when its extent is known (inline data, a loader's extent,
   * fetched data already in), else when its data or metadata lands, as
   * first render does. A typo names no source: the authored camera stands.
   */
  private fitToSource(fitTo: FitToConfig, sources: Record<string, LayerSource>): void {
    const fit = resolveFitTo(fitTo, sources);
    this.fitTarget = { fitTo, fit };
    this.fitApplied = false;
    if (fit.kind === 'unsupported') throw new Error(fit.reason);
    if (fit.kind === 'bounds') {
      this.fitApplied = true;
      this.map.fitBounds(fit.bounds as never, this.fitOptions(fitTo));
      this.emit('camera:fit', { source: fitTo.source, bounds: fit.bounds });
    } else if (fit.kind === 'tile-bounds') {
      const source = this.map.getSource(fitTo.source) as { bounds?: unknown } | undefined;
      if (source) this.fitTileBounds(fitTo.source, source);
    } else {
      this.fitDeferred();
    }
  }

  /** `fitBounds` options for a `fitTo`: its padding, its `maxZoom`, no animation. */
  private fitOptions(fitTo: FitToConfig): { padding: number | FitPadding; maxZoom?: number; animate: false } {
    return {
      padding: this.fitPadding(fitTo),
      ...(fitTo.maxZoom !== undefined ? { maxZoom: fitTo.maxZoom } : {}),
      animate: false,
    };
  }

  /**
   * Once a source's metadata has loaded: a `fitTo` on a tiled source with an
   * extent (a COG) frames it, and a COG that isn't cloud-optimized is hinted.
   * Attached once per map (an update's `fitTo` may name a COG later).
   */
  private watchSourceData(cogSources: Set<string>): void {
    const hinted = new Set<string>();
    this.map.on('sourcedata', (e: { sourceId?: string; sourceDataType?: string }) => {
      if (this.destroyed || e.sourceDataType !== 'metadata' || !e.sourceId) return;
      if (this.layerManager.tileJsonFailed.delete(e.sourceId)) this.emit('source:retried', { sourceId: e.sourceId });
      const source = this.map.getSource(e.sourceId) as { url?: unknown; bounds?: unknown } | undefined;
      if (!source) return;
      this.fitTileBounds(e.sourceId, source);
      if (cogSources.has(e.sourceId) && !hinted.has(e.sourceId) && typeof source.url === 'string') {
        const hint = cogHintFor(source.url);
        if (hint) {
          hinted.add(e.sourceId);
          this.options.onError?.(new Error(hint), false, { kind: 'source-hint', sourceId: e.sourceId });
        }
      }
    });
  }

  /**
   * `fitTo` on a tiled source: frame the extent its reader reports, once —
   * for a COG, its header's (longitudes past ±180° for a file across 180°,
   * which its TileJSON bounds can't carry), else the TileJSON's.
   */
  private fitTileBounds(sourceId: string, source: { bounds?: unknown; url?: unknown }, header?: unknown): void {
    const target = this.fitTarget;
    if (!target || target.fit.kind !== 'tile-bounds' || sourceId !== target.fitTo.source || this.fitApplied) return;
    if (header === undefined && typeof source.url === 'string' && /^cog:\/\//i.test(source.url)) {
      void cogBoundsFor(source.url).then((bounds) => {
        if (!this.destroyed) this.fitTileBounds(sourceId, source, bounds ?? null);
      });
      return;
    }
    const { fitTo } = target;
    const b = header ?? source.bounds;
    if (Array.isArray(b) && b.length === 4 && b.every((n) => typeof n === 'number')) {
      const bounds: Bounds = [[b[0], b[1]], [b[2], b[3]]] as Bounds;
      this.fitApplied = true;
      this.map.fitBounds(bounds, this.fitOptions(fitTo));
      this.emit('camera:fit', { source: fitTo.source, bounds });
    }
  }

  /**
   * `fitTo` over fetched data: frame the source once its data is in (the
   * loader's own extent for a source read by view). Whether it fit.
   */
  private fitDeferred(): boolean {
    const target = this.fitTarget;
    if (!target || target.fit.kind !== 'deferred' || this.fitApplied) return false;
    const { fitTo } = target;
    const data = this.layerManager.getSourceData(fitTo.source);
    // A source read by view (FlatGeobuf or GeoParquet `load: viewport`,
    // ml-cnv.3/.4) holds only the part in view: frame the file's own extent.
    const bounds =
      this.layerManager.getSourceExtent?.(fitTo.source) ??
      (data ? geojsonBounds(data) : null);
    if (!bounds) return false;
    this.fitApplied = true;
    const fitOptions = this.fitOptions(fitTo);
    // ...and never further out than it is read: a citywide file
    // framed at zoom 9.9 opened blank under a `minzoom` of 10, and at
    // zoom 10 its view held 855,773 features — over the 150,000 one
    // read takes — so it opened on the "zoom in" line. Centred on the
    // extent, at the outermost zoom whose view the reader's index or
    // row-group statistics say is read (or the source's minzoom when
    // none is near; the author's maxZoom still caps it).
    const minzoom = this.layerManager.getViewMinzoom?.(fitTo.source);
    const camera =
      minzoom !== undefined ? this.map.cameraForBounds?.(bounds, fitOptions) : undefined;
    if (minzoom !== undefined && camera?.center && camera.zoom !== undefined) {
      const center = camera.center as { lng: number; lat: number };
      const container = this.map.getContainer?.();
      const fits = this.layerManager.getViewZoomThatFits?.(
        fitTo.source,
        [center.lng, center.lat],
        camera.zoom,
        container?.clientWidth ?? 0,
        container?.clientHeight ?? 0
      );
      let zoom = Math.max(camera.zoom, fits ?? minzoom);
      if (fitTo.maxZoom !== undefined) zoom = Math.min(zoom, Math.max(fitTo.maxZoom, minzoom, camera.zoom));
      if (zoom > camera.zoom) this.map.jumpTo({ center: camera.center, zoom });
      else this.map.fitBounds(bounds, fitOptions);
    } else {
      this.map.fitBounds(bounds, fitOptions);
    }
    this.emit('camera:fit', { source: fitTo.source, bounds });
    return true;
  }

  /**
   * The normalized document this map shows (KTD15): the shape the
   * constructor receives and `update()` takes, never the parsed `MapBlock`
   * (`<ml-map>.getDocument()` returns that). After `update:applied` it is
   * the next document, failures included: the document is the source of
   * truth (KTD7).
   */
  getDocument(): AppliedDocument {
    return this.applied;
  }

  /**
   * Put the document's layers in document order after first render (KTD3).
   * Layers are added in parallel so their data fetches overlap, and a layer
   * on a named source (registered already) reaches the map before one on an
   * inline source (whose source is added first): the same ordering rule an
   * update applies settles the stack, once, before `load` fires.
   */
  private orderDocumentLayers(layers: Layer[]): void {
    // Custom layers included (flow, field): `getStyle()` leaves them out.
    const onMap = this.layerManager.layerOrder();
    // Last to first (order.ts): each layer's successor is in place before the layer goes before it.
    for (const { layerId, beforeId } of documentOrderMoves(layers, onMap).reverse()) {
      try {
        this.layerManager.moveLayer(layerId, beforeId);
      } catch (error) {
        console.warn(`[maplibre-yaml] could not order layer "${layerId}":`, error);
      }
    }
  }

  /** Who owns the camera from the next update on (KTD13): `<ml-map camera>` changed on a running map. */
  setCameraOwner(owner: 'document' | 'host'): void {
    this.options = { ...this.options, camera: owner };
  }

  /**
   * This map's `allowedOrigins` check for a URL requested outside the
   * renderer — an effect's texture (ml-vhbt): the refusal, worded as the
   * renderer's own, or `undefined` when allowed (always, with no
   * `allowedOrigins`). Reads the policy at call time. `<ml-map>` passes it
   * to the effects host; a host attaching effects itself passes
   * `{ refuseUrl: (url) => renderer.refuseUrl(url) }`.
   */
  refuseUrl(url: string): Error | undefined {
    return originRefusal(this.options.capabilities, [url]);
  }

  /** The sources whose last load failed, for `hints.failedSources` (KTD11): `reload()` retries them. */
  failedSources(): ReadonlySet<string> {
    return this.layerManager.failedSources();
  }

  /**
   * A grid source's field (grid source, R14): the decoded, sampleable field
   * once it is in, `undefined` before that and for any other id. Never
   * mutated: a live update that changes the source hands out a new one
   * (`source:loaded` says when).
   */
  getGrid(sourceId: string): GridField | undefined {
    return this.layerManager.getGrid(sourceId);
  }

  /**
   * Whether the applied document has a `type: grid` source of this id,
   * decoded or not: tells "not decoded yet" from "no such source" without
   * awaiting `gridReady`. False before the style load registers the
   * document's sources, after the source is removed, and once destroyed.
   */
  hasGrid(sourceId: string): boolean {
    return this.layerManager.hasGrid(sourceId);
  }

  /**
   * A grid source's field once it is in (R14). Rejects with an Error naming
   * the id when the applied document has no grid source of that id; with
   * the source's `FormatError` when its load fails (a later `reload()`
   * gives new callers a fresh promise); and when the source is removed or
   * the renderer destroyed while the load is in flight. Does not wait for
   * `mapReady()`'s layers — only for the style load that registers sources.
   */
  async gridReady(sourceId: string): Promise<GridField> {
    const destroyed = () => new Error(`Grid source "${sourceId}": the map was destroyed, so there is no field to wait for.`);
    if (this.destroyed) throw destroyed();
    // Before the style loads nothing is registered yet: wait for the load (or for `destroy()`, which releases the waiters too).
    if (!this.layersAdded && !this.layerManager.hasGrid(sourceId)) {
      await new Promise<void>((resolve) => this.loadWaiters.push(resolve));
      if (this.destroyed) throw destroyed();
    }
    return this.layerManager.gridReady(sourceId);
  }

  /**
   * Resolves once every source the latest time-parameter write re-targeted
   * has settled (ml-nb1.4 U7): a grid on its frame's load or error, an
   * image on its preload, a tile template at once, a refused frame at once.
   * The value is the ids whose frame failed or was refused (each reported
   * through `onError`); at once, empty, when nothing is in flight.
   *
   * @internal Playback (U8) awaits it before its next step.
   */
  timeSettled(): Promise<string[]> {
    return this.layerManager.timeSettled();
  }

  /** Stop this map's pipelines (polling, by-view loaders): a fallback rebuild is replacing it (KTD8). */
  pause(): void {
    this.layerManager.pause();
  }

  /** The counterpart of {@link pause}: the rebuild failed and this map stays. */
  resume(): void {
    this.layerManager.resume();
  }

  /**
   * What a fallback rebuild seeds the next map with (KTD8): the `state:`
   * values a reader wrote (`setState`, the panel; not the document's defaults
   * or the panel's seeds, which the next document provides again) and the
   * panel's visibility overrides, as the next renderer's `initialState` and
   * `initialVisibility`.
   */
  rebuildSeed(): { initialState: Record<string, unknown>; initialVisibility: Record<string, boolean> } {
    const initialState: Record<string, unknown> = { ...this.pendingState };
    for (const [key, entry] of this.stateValues) if (entry.provenance === 'user') initialState[key] = entry.value;
    return { initialState, initialVisibility: Object.fromEntries(this.visibility) };
  }

  /**
   * Apply a changed document to the running map in place (live documents,
   * 0.10): layers, sources, runtime features and the camera follow the
   * difference between the applied document and `next`; nothing else is
   * touched, and a host's own layers are never moved or removed (R10).
   *
   * @remarks
   * Resolves when the outcome is final (KTD5): `applied` after the last
   * operation and re-sync (with `update:applied` fired), `fallback` when
   * `next` needs a rebuild (`mapStyle`, a constructor-only option) — decided
   * before anything is awaited, and nothing is mutated: the host rebuilds —,
   * `rejected` with `kind: 'chunk'` when the engine's file couldn't be
   * downloaded (`update:rejected` fired, map and document unchanged), or
   * `superseded` when a later `update()` replaced this one in the queue.
   * One update applies at a time; an update arriving mid-apply waits, and
   * only the last waiting one runs, against the document applied by then.
   * An update made before the map's own `load` waits for it.
   *
   * @param next - The normalized document, as the constructor takes it.
   * @param hints - What the documents don't say (KTD11): sources whose last
   *   load failed and whether `base` re-resolved URLs. Default: none, so an
   *   unchanged document is a no-op.
   */
  update(next: AppliedDocument, hints: DiffHints = NO_HINTS): Promise<UpdateResult> {
    if (this.destroyed) return Promise.resolve({ outcome: 'superseded' });
    if (this.updateInFlight) {
      this.queuedUpdate?.resolve({ outcome: 'superseded' });
      return new Promise<UpdateResult>((resolve) => {
        this.queuedUpdate = { next, hints, resolve };
      });
    }
    return this.startUpdate(next, hints);
  }

  /** Run one update now, then the queued one if any (last wins, KTD5). */
  private startUpdate(next: AppliedDocument, hints: DiffHints): Promise<UpdateResult> {
    const generation = ++this.updateGeneration;
    const run = this.performUpdate(next, hints, generation).finally(() => {
      if (this.updateInFlight === run) this.updateInFlight = null;
      const queued = this.queuedUpdate;
      if (!queued) return;
      this.queuedUpdate = null;
      queued.resolve(this.startUpdate(queued.next, queued.hints) as never);
    });
    this.updateInFlight = run;
    return run;
  }

  private async performUpdate(next: AppliedDocument, hints: DiffHints, generation: number): Promise<UpdateResult> {
    // Fallback is decided here, synchronously, before any await (KTD7).
    if (needsRebuild(this.applied.config, next.config)) return { outcome: 'fallback', summary: emptySummary(true) };
    const stale = () => this.destroyed || generation !== this.updateGeneration;
    // An update made before the document loads waits for the renderer's own
    // `load` — or for `destroy()`, which releases it as superseded.
    if (!this.layersAdded) await new Promise<void>((resolve) => this.loadWaiters.push(resolve));
    if (stale()) return { outcome: 'superseded' };
    let engine: Awaited<ReturnType<typeof getDecoder<'update'>>>;
    const nextExtras = extrasNeededBy(next, { legendSlot: Boolean(this.options.legendElement) });
    try {
      // With the engine: what drawing `next` reads from the extension slots,
      // when a host hands the renderer a document the parser never saw
      // (ml-7qa.5 U2: a classify record, a COG `colorRamp:`), and the map's
      // extras the next document uses (U3: a legend, a marker, a control…).
      [engine] = await Promise.all([
        getDecoder('update'),
        renderExtensionsLoading({ layers: next.layers, sources: next.sources }),
        // A file that can't be downloaded doesn't hold the update back
        // (review P2-b): the notice says what is missing, and everything
        // else applies (the renderer's hooks leave out what needs it).
        nextExtras && !extensionSlot('extras')
          ? loadExtensions(['extras'], { extras: nextExtras }).catch((error: unknown) => {
              if (!stale()) this.reportExtrasFailure(error, nextExtras);
            })
          : undefined,
      ]);
    } catch (error) {
      if (stale()) return { outcome: 'superseded' };
      // The seam rejects with the chunk wording (FormatError, code "chunk"); anything else is the same story to a host.
      const kind: RejectionKind = 'chunk';
      const errors = [{ kind, message: error instanceof Error ? error.message : String(error) }];
      this.emit('update:rejected', { kind, errors });
      return { outcome: 'rejected', errors };
    }
    if (stale()) return { outcome: 'superseded' };
    // The hover rule for named sources follows the next document (ml-aot.142): a
    // source the engine rebuilds for `generateId` gets its ids from these layers.
    this.layerManager.setNamedSourcesNeedingIds(namedSourcesNeedingIds(next.layers));
    // The next document's time parameters fill the source specs its operations hand the layer manager (ml-nb1.4 U6).
    this.useTime(next.options);
    // Not applied (the engine threw, or fell back to a rebuild): the map still shows the applied
    // document, so its time parameters fill again, and its templates, which the operations that
    // ran replaced with the next document's for the sources they touched (ml-91wu).
    const restoreTemplates = this.layerManager.saveTimeTemplates();
    const notApplied = () => {
      this.useTime(this.applied.options);
      restoreTemplates();
    };
    let result: Awaited<ReturnType<typeof engine.runUpdate>>;
    try {
      result = await engine.runUpdate(this.updateHost(), { applied: this.applied, next, hints });
    } catch (error) {
      notApplied();
      throw error;
    }
    // Destroyed meanwhile: updates run one at a time, so no newer one can supersede this one here.
    if (stale()) return { outcome: 'superseded' };
    if (result.summary.rebuild) {
      notApplied();
      return { outcome: 'fallback', summary: result.summary };
    }
    this.applied = next;
    this.options = withDocumentOptions(this.options, next.options);
    // An equal document is a no-op with no event (R8) — except on a reload,
    // which answers with what it did, possibly nothing (KTD11).
    if (result.changed || hints.reload) this.emit('update:applied', { summary: result.summary });
    return { outcome: 'applied', summary: result.summary };
  }

  /** What the engine chunk reaches the renderer through (KTD10). */
  private updateHost(): UpdateHost {
    const runtime: RuntimeHost = {
      syncLegend: (layers, legend) => this.syncLegend(layers, legend),
      syncParamsPanel: (layers, options) => this.syncParamsPanel(layers, options),
      syncMarkers: (markers) => this.syncMarkers(markers),
      syncPopups: (popups) => this.syncPopups(popups),
      syncClassify: (layers, sources, layerIds) => this.syncClassify(layers, sources, layerIds),
      syncState: (state, keys) => {
        const changed = this.syncState(state, keys);
        this.emitStateChange(changed);
        // The panel shows what the map reads: a changed default redraws it
        // now (the engine rebuilds it again from the next document when
        // its own inputs changed).
        if (changed.length && this.paramsMount) this.syncParamsPanel(this.applied.layers, this.applied.options);
      },
      setTitle: (title, description) => this.setTitle(title, description),
      loadImages: (images) =>
        // The `extras` slot's (ml-7qa.5 U3), loaded before the update for a document with `images:`.
        extensionSlot('extras')?.loadDocumentImages(this.map, this.allowedImages(images), (name, url) => this.emit('image:error', { name, url })) ??
        Promise.resolve(),
      applyScene: (option, value) => this.applyScene(option, value),
      applyMapOption: (option, value) => this.applyMapOption(option, value),
      fitTo: (fitTo, sources) => this.fitToSource(fitTo, sources),
    };
    return {
      map: this.map,
      layerManager: this.layerManager,
      eventHandler: this.eventHandler,
      // The controls' manager from the `extras` slot (ml-7qa.5 U3), loaded
      // before the update for a document that turns a control on: a block
      // that turns none on has nothing to add without it.
      controlsManager: {
        removeAllControls: () => {
          this.controlsManager?.removeAllControls();
          this.setAttributionControl(undefined);
        },
        addControls: (controls) => {
          const extras = extensionSlot('extras');
          if (extras && hasExtrasControls(controls)) this.controls(extras).addControls(controls, { attribution: false });
          // The credit is the entry's: added whether or not the extras are here.
          this.setAttributionControl(controls.attribution);
        },
      },
      camera: this.options.camera ?? 'document',
      runtime,
      onError: (error, context) => this.options.onError?.(error, false, context),
      reattachEffects: () => this.options.onReattachEffects?.(),
      prepareLayer: (layer) => this.prepareLayer(layer),
      emit: (event, payload) => {
        // A layer the update added again (replaced, or re-added after a host
        // removed it) carries the document's `visible`; the reader's panel
        // toggle outlives it (KTD6), as `pendingVisibility` does on load.
        if (event === 'layer:added') {
          const visible = this.visibility.get(payload.layerId);
          if (visible !== undefined && this.map.getLayer(payload.layerId)) this.layerManager.setVisibility(payload.layerId, visible);
        }
        this.emit(event, payload);
      },
    };
  }

  /**
   * Put the host's chrome into the corner system (KTD10): the `legend` slot
   * at its corner's edge, in the built-in legend's place, then the `chrome`
   * elements after the built-in pieces. Once: at style load, or, for a map
   * built off the page (`deferChrome`), when the host commits the swap
   * (KTD8) — right before it is shown, so the elements leave the old map
   * only then and never for a map that fails to load.
   */
  mountHostChrome(): void {
    if (this.hostChromeMounted || this.destroyed) return;
    this.hostChromeMounted = true;
    const { legendElement, chrome } = this.options;
    if (legendElement) {
      const legend = effectiveLegend(this.applied.options.legend, this.applied.layers, AUTO_LEGEND);
      this.chromeLayout().mount(legend?.position ?? 'top-left', legendElement, true);
    }
    for (const { position, element } of chrome ?? []) this.chromeLayout().mount(position, element);
  }

  /** The updates waiting for `load` go on (KTD5): the document loaded, or the map is gone. */
  private releaseLoadWaiters(): void {
    const waiters = this.loadWaiters;
    this.loadWaiters = [];
    for (const resolve of waiters) resolve();
  }

  /** The shared corner system (KTD10), created on first chrome mount. */
  private chromeLayout(): ChromeLayout {
    if (!this.chrome) {
      this.chrome = new ChromeLayout(this.containerEl ?? this.map.getContainer());
    }
    return this.chrome;
  }

  /**
   * Create a container for the auto legend, registered into the shared
   * corner system (KTD10) — same placement contract as the params panel
   * and (U9) author slots; same-corner occupants stack.
   */
  private createLegendContainer(config: LegendConfig): HTMLElement {
    const el = document.createElement('div');
    el.className = 'ml-map-legend';
    // At the corner's edge, ahead of the panel and playback, however late it is (re)built.
    this.chromeLayout().mount(config.position ?? 'top-left', el, CHROME_RANK.legend);
    this.autoLegendContainer = el;
    return el;
  }

  /**
   * Get the legend builder instance
   *
   * @remarks
   * The builder is part of the map's extras (ml-7qa.5 U3). Imported from
   * `@maplibre-yaml/core` it is always there. On the CDN script and in
   * bundler builds of `/register` and `/components` it is there once the
   * extras have loaded (a map with a legend, controls, markers, images or a
   * params panel loads them; {@link MapRenderer.extrasReady} waits for them).
   *
   * @throws {ExtensionPending} before the extras have loaded there; the call
   *   starts their download (`isExtensionPending()`, exported from
   *   `/register` and the CDN script, recognizes it).
   */
  getLegendBuilder(): LegendBuilder {
    const extras = extensionSlot('extras');
    if (!extras) {
      // Start the download, so `extrasReady()` (or a retry) finds it on its way.
      this.extrasReady().catch(() => undefined);
      throw new ExtensionPending(['extras']);
    }
    return this.legend(extras);
  }

  /**
   * Register an event listener
   */
  on<K extends keyof MapRendererEvents>(event: K, callback: (data: MapRendererEvents[K]) => void): void {
    if (!this.eventListeners.has(event)) {
      this.eventListeners.set(event, new Set());
    }
    this.eventListeners.get(event)!.add(callback);
  }

  /**
   * Unregister an event listener
   */
  off<K extends keyof MapRendererEvents>(event: K, callback: (data: MapRendererEvents[K]) => void): void {
    const listeners = this.eventListeners.get(event);
    if (listeners) {
      listeners.delete(callback);
    }
  }

  /**
   * Emit an event
   */
  private emit<K extends keyof MapRendererEvents>(event: K, data: MapRendererEvents[K]): void {
    const listeners = this.eventListeners.get(event);
    if (listeners) {
      for (const callback of listeners) {
        callback(data);
      }
    }
  }

  /**
   * The reader's "zoom in" line (ml-37r.17): shown over the map while any
   * source read by view draws nothing until the reader zooms in (below its
   * `minzoom`, or its view holds more features than one read takes), and
   * gone once every such source is read again — or loses its last layer.
   *
   * @remarks
   * Styled by a stylesheet, not inline (ml-cnv.32): `<ml-map quiet>` hides it
   * whenever the attribute is set, not only when the line was created, and
   * its colours follow the page's colour scheme (`Canvas` / `CanvasText`,
   * overridable with `--ml-map-zoom-in-background` / `--ml-map-zoom-in-color`).
   */
  private showZoomIn(sourceId: string, dense: boolean): void {
    const sources = this.denseSources;
    if (dense) sources.add(sourceId);
    else sources.delete(sourceId);
    if (!sources.size) {
      this.zoomInLine?.remove();
      this.zoomInLine = null;
    } else if (!this.zoomInLine) {
      const container = this.map.getContainer();
      ensureZoomInStyles(container.ownerDocument);
      const line = (this.zoomInLine = container.ownerDocument.createElement('div'));
      line.className = ZOOM_IN_CLASS;
      line.setAttribute('role', 'status');
      line.textContent = this.strings('maplibre-yaml.Notice.ZoomIn');
      container.append(line);
    }
  }

  /**
   * Destroy the map and clean up resources
   */
  destroy(): void {
    this.queuedUpdate?.resolve({ outcome: 'superseded' });
    this.queuedUpdate = null;
    this.destroyed = true;
    this.releaseLoadWaiters();
    this.markChromeApplied();
    this.classify?.destroy();
    this.classify = null;
    this.eventHandler.destroy();
    this.layerManager.destroy();
    this.markersManager?.destroy();
    this.markersManager = null;
    this.popupsManager?.destroy();
    this.popupsManager = null;
    this.controlsManager?.removeAllControls();
    if (this.attributionControl) this.map.removeControl(this.attributionControl.control as never);
    this.attributionControl = null;
    this.autoLegendContainer?.remove();
    this.autoLegendContainer = null;
    this.chrome?.destroy();
    this.chrome = null;
    this.zoomInLine?.remove();
    this.eventListeners.clear();
    this.attributionGuard.dispose();
    this.map.remove();
  }
}
