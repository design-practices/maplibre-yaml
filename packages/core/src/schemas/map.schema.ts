/**
 * @file Map block schemas for maplibre-yaml
 * @module @maplibre-yaml/core/schemas/map
 *
 * @description
 * Zod schemas for map configuration, controls, legends, and map blocks.
 *
 * @example
 * ```typescript
 * import { MapConfigSchema, MapBlockSchema } from '@maplibre-yaml/core/schemas';
 * ```
 */

import { z } from "zod/v3";
import {
  LngLatSchema,
  LngLatBoundsLikeSchema,
  MaxBoundsSchema,
  ZoomLevelSchema,
  ColorSchema,
  ColorOrExpressionSchema,
  ExpressionSchema,
} from "./base.schema";
import { LayerOrReferenceSchema, PopupContentSchema, checkLayersEffects } from "./layer.schema";
import { LayerSourceSchema } from "./source.schema";
import { markOpenSchema } from "../parser/validation-utils";
import { MapStyleSchema } from "./basemap.schema";
import { getEffectsHost, type ScreenPassBlock } from "../effects-host";

/**
 * Control position on the map.
 *
 * @remarks
 * Controls can be positioned in any of the four corners.
 */
export const ControlPositionSchema = z.enum([
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
]);

/** Inferred type for control position. */
export type ControlPosition = z.infer<typeof ControlPositionSchema>;

/**
 * MapLibre's `DragRotateOptions` (maplibre-gl 6.15, ml-vwz), as `config.dragRotate`
 * takes it beside `true`/`false`: the map turns around the point under the
 * pointer, or around its center — following the pointer like a wheel
 * (`circular`, the default) or with its horizontal movement (`linear`,
 * which replaces the deprecated `aroundCenter: false`). `movement` only goes
 * with `around: center`: a drag around the pointer always turns linearly.
 *
 * @example YAML
 * ```yaml
 * dragRotate: { around: pointer }
 * dragRotate: { around: center, movement: linear }
 * ```
 */
export const DragRotateOptionsSchema = z
  .union([
    z.object({ around: z.literal("pointer").describe("Turn around the point under the pointer") }).strict(),
    z
      .object({
        around: z.literal("center").describe("Turn around the map's center"),
        movement: z
          .enum(["circular", "linear"])
          .optional()
          .describe("circular: follow the pointer around the center; linear: follow its horizontal movement"),
      })
      .strict(),
  ])
  .describe("MapLibre DragRotateOptions: { around: pointer } or { around: center, movement: circular | linear }");

/** Inferred type for {@link DragRotateOptionsSchema}. */
export type DragRotateOptions = z.infer<typeof DragRotateOptionsSchema>;

/**
 * Individual control configuration.
 *
 * @remarks
 * Can be a boolean (uses default position) or an object with position.
 */
const ControlConfigSchema = z.union([
  z.boolean(),
  z.object({
    enabled: z.boolean().describe("Whether control is enabled"),
    position: ControlPositionSchema.optional().describe("Control position"),
  }),
]);

/**
 * Attribution control configuration.
 *
 * @remarks
 * Like {@link ControlConfigSchema} but with the attribution-specific
 * passthrough options MapLibre's `AttributionControl` accepts. Kept separate so
 * `compact` and `customAttribution` survive validation instead of being
 * stripped as unknown keys.
 */
const AttributionControlConfigSchema = z.union([
  z.boolean(),
  z.object({
    enabled: z.boolean().optional().describe("Whether control is enabled"),
    position: ControlPositionSchema.optional().describe("Control position"),
    compact: z
      .boolean()
      .optional()
      .describe("Render the attribution control in its compact form"),
    customAttribution: z
      .union([z.string(), z.array(z.string())])
      .optional()
      .describe("Additional attribution string(s) to display"),
  }),
]);

/**
 * Map controls configuration.
 *
 * @remarks
 * Configure which controls are displayed and their positions.
 *
 * **Available Controls:**
 * - `navigation` - Zoom and rotation controls (default: top-right)
 * - `geolocate` - User geolocation (default: top-right)
 * - `scale` - Distance scale (default: bottom-left)
 * - `fullscreen` - Fullscreen toggle (default: top-right)
 * - `attribution` - Attribution text (default: bottom-right)
 * - `parameters` - The parameters panel (default: top-left; shown when the
 *   document has parameters or labelled layers to show)
 * - `playback` - Play a `type: time` parameter (default: bottom-left)
 *
 * @example Enable All Controls
 * ```yaml
 * controls:
 *   navigation: true
 *   geolocate: true
 *   scale: true
 *   fullscreen: true
 * ```
 *
 * @example Custom Positions
 * ```yaml
 * controls:
 *   navigation:
 *     enabled: true
 *     position: top-left
 *   scale:
 *     enabled: true
 *     position: bottom-right
 * ```
 */
export const ControlsConfigSchema = z
  .object({
    navigation: ControlConfigSchema.optional().describe(
      "Navigation controls (zoom, rotation)",
    ),
    geolocate: ControlConfigSchema.optional().describe("Geolocation control"),
    scale: ControlConfigSchema.optional().describe("Scale control"),
    fullscreen: ControlConfigSchema.optional().describe("Fullscreen control"),
    attribution: AttributionControlConfigSchema.optional().describe(
      "Attribution control",
    ),
    globe: ControlConfigSchema.optional().describe(
      "Globe/mercator projection toggle (maplibre-gl >= 5.0.0)",
    ),
    terrain: ControlConfigSchema.optional().describe(
      "3D terrain on/off toggle — toggles the document's `terrain:`",
    ),
    // The params panel's corner (renderer/map-renderer.ts buildParamsPanel):
    // chrome like the rest, keyed like the rest. Shown only when the panel
    // has something to show; `false` hides it.
    parameters: z
      .union([
        z.boolean(),
        z.object({
          enabled: z.boolean().optional().describe("Whether the panel is shown (true)"),
          position: ControlPositionSchema.optional().describe("Panel position (top-left)"),
        }),
      ])
      .optional()
      .describe(
        "The parameters panel (`parameters:` controls and layer toggles): its corner, or false to hide it",
      ),
    // Plays a `type: time` parameter (ml-nb1.4 U8): renderer/playback-control.ts.
    playback: z
      .object({
        parameter: z.string().describe("The type: time parameter it plays"),
        position: ControlPositionSchema.optional().describe("Control position"),
        interval: z.number().positive().optional().describe("Milliseconds per step at 1× (1000)"),
        speeds: z.array(z.number().positive()).nonempty().optional().describe("Speed menu ([0.5, 1, 2, 4])"),
        loop: z.boolean().optional().describe("Wrap at the end (false)"),
        autoplay: z.boolean().optional().describe("Play on load (false)"),
      })
      .optional()
      .describe("Play, pause, step and speed for a type: time parameter"),
  })
  .describe("Map controls configuration");

/** Inferred type for controls config. */
export type ControlsConfig = z.infer<typeof ControlsConfigSchema>;

/**
 * Legend configuration.
 *
 * @remarks
 * The legend displays layer information and can be positioned anywhere.
 * If `items` is not provided, legend items are automatically extracted
 * from layers with `legend` configuration.
 *
 * @example Automatic Legend
 * ```yaml
 * legend:
 *   title: "Map Legend"
 *   position: top-left
 * ```
 *
 * @example Custom Legend Items
 * ```yaml
 * legend:
 *   title: "Features"
 *   position: top-left
 *   collapsed: false
 *   items:
 *     - color: "#ff0000"
 *       label: "High Priority"
 *       shape: circle
 *     - color: "#00ff00"
 *       label: "Low Priority"
 *       shape: circle
 * ```
 */
export const LegendConfigSchema = z
  .object({
    position:
      ControlPositionSchema.default("top-left").describe("Legend position"),
    title: z.string().optional().describe("Legend title"),
    collapsed: z.boolean().default(false).describe("Start collapsed"),
    items: z
      .array(
        z.object({
          color: z.string().describe("Item color"),
          label: z.string().describe("Item label"),
          shape: z
            .enum(["circle", "square", "line", "icon"])
            .default("square")
            .describe("Symbol shape"),
          icon: z
            .string()
            .optional()
            .describe("Icon name/URL (for shape: icon)"),
        }),
      )
      .optional()
      .describe("Custom legend items (overrides layer legends)"),
  })
  .describe("Legend configuration");

/** Inferred type for legend config. */
export type LegendConfig = z.infer<typeof LegendConfigSchema>;

/**
 * Fit the initial camera to a source's data (U14, ml-chh.9).
 *
 * @remarks
 * The data-driven sibling of `bounds:` — where `bounds` takes literal
 * coordinates, `fitTo` names a GeoJSON entry in `sources:` and the camera
 * frames whatever that source holds. It reuses the bounds walk the
 * `zoomToFeature` click interaction uses, applied to the whole source on
 * load instead of one clicked feature on click.
 *
 * - **Inline `data:`** — the bounds are known before the map exists, so the
 *   map is constructed already framed (no camera jump).
 * - **`url:`** — `<ml-map>` fetches the data before it builds the map and
 *   builds it already framed (ml-aot.75); a file slower than
 *   `MLMap.fitToWaitMs` (1.5 s) gets the map at the authored `center`/`zoom`,
 *   which jumps to the data's bounds once the fetch lands. Refreshes do not
 *   re-fit: the user owns the camera after load.
 * - **vector / raster / raster-dem** — not supported: tiled sources have no
 *   client-side extent before they render. The renderer warns once and keeps
 *   the authored camera.
 *
 * `center`/`zoom` stay required: they are the camera before the data
 * arrives, the camera when the fit cannot apply, and the fallback emit uses
 * when the data is not inline. `fitTo` wins over `bounds` when both are set.
 *
 * `fitTo: tracts` is shorthand for `fitTo: { source: tracts }`.
 *
 * On emit (`fallback` class) an inline source's bounds compile to a
 * concrete `center`/`zoom` computed for a 1024×768 reference viewport —
 * lossy, because a live map fits its own container.
 */
const FitToObjectSchema = z
  .object({
    source: z
      .string()
      .min(1)
      .describe(
        "Name of a source in `sources:` (GeoJSON, FlatGeobuf, GeoParquet or COG) whose data the camera frames"
      ),
    padding: z
      .number()
      .min(0)
      .optional()
      .describe(
        "Padding in pixels around the fitted bounds. Default: 8% of the map's shorter side (12-48 px), plus room for the attribution at the bottom"
      ),
    maxZoom: ZoomLevelSchema.optional().describe(
      "Upper zoom limit for the fit (a single point would otherwise zoom all the way in)"
    ),
  })
  .describe("Fit the initial camera to a source's data (GeoJSON, FlatGeobuf, GeoParquet or COG)");

/**
 * `fitTo:` — `{ source, padding?, maxZoom? }`, or just the source name
 * (`fitTo: tracts`, the shorthand for `fitTo: { source: tracts }`).
 */
export const FitToSchema = z
  .union([
    z
      .string()
      .min(1)
      .transform((source): z.output<typeof FitToObjectSchema> => ({ source }))
      .describe(
        "Name of a source in `sources:` (GeoJSON, FlatGeobuf, GeoParquet or COG); shorthand for { source: name }"
      ),
    FitToObjectSchema,
  ])
  .describe("Fit the initial camera to a source's data (GeoJSON, FlatGeobuf, GeoParquet or COG): { source, padding, maxZoom }, or a source name");

/** Inferred type for `fitTo`. */
export type FitToConfig = z.infer<typeof FitToSchema>;

/**
 * The camera's vertical field of view, in degrees (ml-7w4k).
 *
 * @remarks
 * Named after MapLibre's `Map#setVerticalFieldOfView` /
 * `getVerticalFieldOfView`: MapLibre has no field-of-view `MapOptions` key
 * and no style-spec root property, so this is the one name MapLibre gives
 * it. The range is the one MapLibre clamps to (0.1–150); unset, the map
 * keeps MapLibre's default, 36.87°. A narrow field of view moves the camera
 * far away, so parallel lines stay nearly parallel (toward an orthographic
 * view); a wide one exaggerates perspective.
 *
 * The renderer applies it with `setVerticalFieldOfView()` as the map is
 * built and on a live update. maplibre-gl 4 has no such method: there the
 * map keeps its default field of view, with one console warning. A
 * `style.json` cannot carry it, so `mlym emit` reports it with the other map
 * options (`runtime.map`, a host decision).
 *
 * @example
 * ```yaml
 * config:
 *   center: [-74.0128, 40.7046]
 *   zoom: 16
 *   pitch: 60
 *   verticalFieldOfView: 10   # near-orthographic
 * ```
 */
export const VerticalFieldOfViewSchema = z
  .number()
  .min(0.1)
  .max(150)
  .describe(
    "Camera's vertical field of view in degrees (0.1-150; MapLibre's default is 36.87), " +
      "as map.setVerticalFieldOfView() sets it. Needs maplibre-gl 5 or later"
  );

/**
 * Map configuration with MapLibre options.
 *
 * @remarks
 * Core map configuration including initial view, style, and interaction settings.
 * Uses `.passthrough()` to allow any MapLibre GL JS options.
 *
 * **Required:**
 * - `center` - Initial map center [lng, lat]
 * - `zoom` - Initial zoom level (0-24)
 *
 * **Optional (with global fallback):**
 * - `mapStyle` - MapLibre style URL or object. When omitted, inherits from
 *   global `config.defaultMapStyle`. Required if no global default is set.
 *
 * **View Options:**
 * - `pitch` - Camera tilt angle (0-85)
 * - `bearing` - Camera rotation (0-360)
 * - `verticalFieldOfView` - Camera's vertical field of view (0.1-150°)
 * - `bounds` - Fit to bounds
 * - `minZoom`, `maxZoom` - Zoom constraints
 * - `minPitch`, `maxPitch` - Pitch constraints
 * - `maxBounds` - Geographic bounds constraint
 *
 * **Interaction:**
 * - `interactive` - Enable/disable all interactions
 * - `scrollZoom`, `boxZoom`, `dragRotate`, `dragPan` - Individual controls
 * - `keyboard`, `doubleClickZoom`, `touchZoomRotate`, `touchPitch`
 *
 * @example Basic Map (explicit style)
 * ```yaml
 * config:
 *   center: [-74.006, 40.7128]
 *   zoom: 12
 *   mapStyle: "https://tiles.openfreemap.org/styles/liberty"
 * ```
 *
 * @example 3D View
 * ```yaml
 * config:
 *   center: [-122.4194, 37.7749]
 *   zoom: 15
 *   pitch: 60
 *   bearing: 30
 *   mapStyle: "https://tiles.openfreemap.org/styles/liberty"
 * ```
 *
 * @example Constrained Map
 * ```yaml
 * config:
 *   center: [-74.006, 40.7128]
 *   zoom: 12
 *   minZoom: 8
 *   maxZoom: 18
 *   maxBounds: [-74.3, 40.5, -73.7, 40.9]
 *   mapStyle: "https://tiles.openfreemap.org/styles/liberty"
 * ```
 *
 * @example Non-Interactive Map
 * ```yaml
 * config:
 *   center: [-74.006, 40.7128]
 *   zoom: 12
 *   interactive: false
 *   mapStyle: "https://tiles.openfreemap.org/styles/liberty"
 * ```
 *
 * @see {@link https://maplibre.org/maplibre-gl-js/docs/API/type-aliases/MapOptions/ | MapLibre Map Options}
 */
export const MapConfigSchema = z
  .object({
    // Required
    center: LngLatSchema.describe("Initial map center [longitude, latitude]"),
    zoom: ZoomLevelSchema.describe("Initial zoom level (0-24)"),
    mapStyle: MapStyleSchema.optional().describe(
      "MapLibre style URL, style object, or a Protomaps basemap ({ key or pmtiles, flavor, lang }: " +
        "Protomaps' hosted tiles with an API key, or a .pmtiles file — whose path alone gives the defaults). " +
        "Optional when global config.defaultMapStyle is set.",
    ),

    // View
    pitch: z
      .number()
      .min(0)
      .max(85)
      .default(0)
      .describe("Camera pitch angle in degrees (0-85)"),
    bearing: z
      .number()
      .min(-180)
      .max(180)
      .default(0)
      .describe("Camera bearing (rotation) in degrees (-180 to 180)"),
    verticalFieldOfView: VerticalFieldOfViewSchema.optional(),
    bounds: LngLatBoundsLikeSchema.optional().describe(
      "Fit the initial camera to these bounds: [west, south, east, north] or " +
        "[[west, south], [east, north]] (longitude first)"
    ),
    fitTo: FitToSchema.optional().describe(
      "Fit the initial camera to a source's data: GeoJSON, FlatGeobuf, GeoParquet or COG (wins over `bounds`)"
    ),

    // Constraints
    minZoom: ZoomLevelSchema.optional().describe("Minimum zoom level"),
    maxZoom: ZoomLevelSchema.optional().describe("Maximum zoom level"),
    minPitch: z.number().min(0).max(85).optional().describe("Minimum pitch"),
    maxPitch: z.number().min(0).max(85).optional().describe("Maximum pitch"),
    maxBounds: MaxBoundsSchema.optional(),

    // Interaction
    interactive: z.boolean().default(true).describe("Enable map interaction"),
    scrollZoom: z.boolean().optional().describe("Enable scroll to zoom"),
    boxZoom: z.boolean().optional().describe("Enable box zoom (shift+drag)"),
    dragRotate: z
      .union([z.boolean(), DragRotateOptionsSchema])
      .optional()
      .describe("Enable drag to rotate: true/false, or DragRotateOptions (maplibre-gl 6.15+)"),
    dragPan: z.boolean().optional().describe("Enable drag to pan"),
    keyboard: z.boolean().optional().describe("Enable keyboard shortcuts"),
    doubleClickZoom: z
      .boolean()
      .optional()
      .describe("Enable double-click zoom"),
    touchZoomRotate: z
      .boolean()
      .optional()
      .describe("Enable touch zoom/rotate"),
    touchPitch: z.boolean().optional().describe("Enable touch pitch"),

    // Display
    hash: z.boolean().optional().describe("Sync map state with URL hash"),
    attributionControl: z
      .boolean()
      .optional()
      .describe("Show attribution control"),
    logoPosition: ControlPositionSchema.optional().describe(
      "MapLibre logo position",
    ),
    fadeDuration: z
      .number()
      .optional()
      .describe("Fade duration in milliseconds"),
    crossSourceCollisions: z
      .boolean()
      .optional()
      .describe("Check for cross-source collisions"),

    // Rendering
    antialias: z.boolean().optional().describe("Enable antialiasing"),
    refreshExpiredTiles: z
      .boolean()
      .optional()
      .describe("Refresh expired tiles"),
    renderWorldCopies: z
      .boolean()
      .optional()
      .describe("Render multiple world copies"),
    locale: z.record(z.string()).optional().describe("Localization strings"),

    // Performance
    maxTileCacheSize: z.number().optional().describe("Maximum tiles to cache"),
    localIdeographFontFamily: z
      .string()
      .optional()
      .describe("Font for CJK characters"),
    trackResize: z.boolean().optional().describe("Track container resize"),
    preserveDrawingBuffer: z
      .boolean()
      .optional()
      .describe("Preserve drawing buffer"),
    failIfMajorPerformanceCaveat: z
      .boolean()
      .optional()
      .describe("Fail if major performance caveat"),
  })
  .passthrough()
  .describe("Map configuration with MapLibre options");

// The map `config` block is an intentional MapLibre `MapOptions` passthrough:
// exempt it from unknown-key warnings so unlisted-but-valid options are not
// flagged. Authored styling objects (layers/paint/sources/...) are NOT exempt.
markOpenSchema(MapConfigSchema);

/** Inferred type for map config. */
export type MapConfig = z.infer<typeof MapConfigSchema>;

/**
 * Runtime-tunable values carried at the document root.
 *
 * @remarks
 * `state` is a style-spec root property — MapLibre carries it natively and
 * expressions read it via `global-state` — so it compiles through to the
 * emitted style rather than degrading. It is accepted here ahead of the rest of
 * format v2's surface syntax, in the position v2 gives it, so an author who
 * adopts it today has nothing to move later.
 *
 * **The authored shape is the spec's own shape**, `{ key: { default: value } }`,
 * not a flat `{ key: value }`. This is the one place where "the erasable half
 * *is* the spec" is literally true — `state` compiles through verbatim, with no
 * transformation at all, unlike `visible` or `before`. Inventing a different
 * spelling for the single key where that claim is exact would undercut it.
 *
 * The sugar precedent set for GeoJSON does not transfer: `location:`/`region:`
 * exist as sugar to protect content collections people already wrote, and no
 * `state:` document exists yet. There is nothing to protect, so a second
 * authored form would cost two-ways-to-author and buy nothing.
 *
 * The `{default: ...}` wrapper is not gratuitous either — it is where the spec
 * expects to add per-key fields, and a flattened form could not follow.
 *
 * The spec's `state` carries defaults only: no label, no type, no range. The
 * metadata a control UI needs to render a picker lives in {@link
 * ParametersSchema} instead, which does *not* compile through.
 */
export const StateSchema = z
  .record(
    z
      .object({
        default: z.any().describe("Initial value, read by `global-state`"),
      })
      .passthrough()
  )
  .describe("Runtime-tunable values, keyed by name");

/**
 * One standalone marker (U5, R8).
 *
 * @remarks
 * Markers are the runtime half's answer to "put a pin here": DOM markers
 * live (`maplibregl.Marker`), lowered to a symbol layer + generated pin
 * sprite on export (the format's first exports-with-fallback construct). `size` is
 * a scale multiplier over MapLibre's default pin size, not pixels.
 */
export const MarkerSchema = z.object({
  at: LngLatSchema.describe("Marker position [lng, lat]"),
  color: ColorSchema.optional().describe(
    "Pin color (the default pin only; ignored when `icon` is set)"
  ),
  size: z
    .number()
    .positive()
    .optional()
    .describe("Scale multiplier for the pin (1 = MapLibre's default size)"),
  icon: z
    .string()
    .optional()
    .describe("Image URL replacing the default pin"),
  popup: PopupContentSchema.optional().describe(
    "Popup opened by clicking the marker (same structured content as layer popups)"
  ),
});

/** The document-root `markers:` list. */
export const MarkersSchema = z.array(MarkerSchema);

/**
 * One standalone popup, open at a coordinate (U14).
 *
 * @remarks
 * MapLibre's `display-a-popup`: a popup with no layer under it and no pin
 * above it. A marker with its pin hidden is NOT the same thing — a marker's
 * popup opens on click, so a pinless marker would be content nobody can
 * open. This construct is open from load and closes like any MapLibre popup.
 *
 * `content` is the same structured popup vocabulary layer and marker popups
 * use, rendered through the same `PopupBuilder(policy)` trust gate — there
 * is no feature, so `property:` lookups resolve empty and `str:` carries the
 * text. Export class: `no-export` (a popup is DOM, not cartography).
 */
export const StandalonePopupSchema = z.object({
  at: LngLatSchema.describe("Popup anchor position [lng, lat]"),
  content: PopupContentSchema.describe(
    "Popup content (same structured items as layer popups; `str:` for text)"
  ),
  closeButton: z
    .boolean()
    .optional()
    .describe("Show the close button (MapLibre default: true)"),
  closeOnClick: z
    .boolean()
    .optional()
    .describe("Close when the map is clicked (MapLibre default: true)"),
  maxWidth: z
    .string()
    .optional()
    .describe('CSS max-width of the popup, e.g. "300px" (MapLibre default: 240px)'),
});

/** The document-root `popups:` list. */
export const PopupsSchema = z.array(StandalonePopupSchema);

/** Inferred standalone popup type. */
export type StandalonePopupConfig = z.infer<typeof StandalonePopupSchema>;

/**
 * One full-frame pass of the experimental screen backend (ml-3mwb U8, R13):
 * a registered screen effect's `type`, its flat params, and an optional
 * `before: <layer-id>` that runs the pass below that layer so labels stay
 * crisp.
 *
 * @remarks
 * Like `effect:`, the params are the effect's own vocabulary: with
 * `@maplibre-yaml/effects` loaded they validate against its registered
 * schema at parse time (via the host's `validateScene`), with line numbers.
 * Documents never carry shader code (R20).
 */
export const ScreenPassSchema = z
  .object({
    type: z.string().min(1).describe("A registered screen effect, e.g. bloom"),
    before: z.string().optional().describe("Run the pass below this layer"),
  })
  .passthrough()
  .describe("A screen pass: `type` + flat params");
markOpenSchema(ScreenPassSchema);

/** The most screen passes a document runs (each is a full-frame draw every frame). */
export const SCREEN_PASS_MAX = 8;

/** The most distinct `before:` layers screen passes are placed at (each placement copies the frame again). */
export const SCREEN_BEFORE_MAX = 3;

/**
 * The `screen:` list (v1 root, v2 `runtime.screen`, a story's root):
 * full-frame passes in order, at most {@link SCREEN_PASS_MAX}, placed below
 * at most {@link SCREEN_BEFORE_MAX} distinct `before:` layers. Runtime-only:
 * `mlym emit` drops it with a lossy warning.
 */
export const ScreenSchema = z
  .array(ScreenPassSchema)
  .superRefine((passes, ctx) => {
    if (passes.length > SCREEN_PASS_MAX) {
      // At the first pass over the cap, so the error has its line.
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [SCREEN_PASS_MAX],
        message:
          `at most ${SCREEN_PASS_MAX} screen passes run over a frame (this list has ${passes.length}): each is a ` +
          "full-frame draw on every frame. Remove passes, or combine them into one effect.",
      });
    }
    const befores = new Set<string>();
    passes.forEach((pass, i) => {
      const before = pass.before;
      if (before === undefined || befores.has(before)) return;
      if (befores.size < SCREEN_BEFORE_MAX) {
        befores.add(before);
        return;
      }
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [i, "before"],
        message:
          `at most ${SCREEN_BEFORE_MAX} distinct before: layers ("${before}" is a fourth): each placement ` +
          `copies the frame again. Place this pass below one of ${[...befores].map((b) => `"${b}"`).join(", ")}.`,
      });
    });
    const host = getEffectsHost();
    if (!host?.validateScene) return;
    // Issue paths are scene-relative (["screen", i, ...]): drop the "screen".
    for (const issue of host.validateScene({ screen: passes as ScreenPassBlock[] })) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: issue.path.slice(1), message: issue.message });
    }
  })
  .describe("Experimental full-frame screen passes, run in order; live only");

/** Inferred `screen:` list type. */
export type ScreenConfig = z.infer<typeof ScreenSchema>;

/**
 * One named image (U6, R9) — for symbol-layer icons and `*-pattern` fills.
 *
 * @remarks
 * A bare string is the URL shorthand. Images live in the STYLE half: live,
 * the renderer loads and `addImage`s them before layers; on export they are
 * fetched at compile time and merged into the document sprite, with layer
 * references rewritten to `mlym:<name>` — a full compile, class `exports`.
 */
export const ImageConfigSchema = z.union([
  z.string().describe("Image URL (shorthand for `{ url }`)"),
  z.object({
    url: z.string().describe("Image URL"),
    sdf: z
      .boolean()
      .optional()
      .describe("Treat as a signed-distance-field icon (tintable via icon-color)"),
    pixelRatio: z
      .number()
      .positive()
      .optional()
      .describe("Source density — 2 means the file is @2x (half its pixels in CSS px)"),
  }),
]);

/**
 * The `images:` record. Names are restricted to sprite-safe characters — a
 * colon would collide with the `mlym:` sprite-namespace separator.
 */
export const ImagesSchema = z.record(
  z
    .string()
    .regex(
      // Sprite-safe characters only, and never a prototype-chain key —
      // `__proto__` as a record key silently vanishes through every plain
      // object assignment between YAML and the sprite index.
      /^(?!(?:__proto__|constructor|prototype)$)[a-zA-Z0-9_-]+$/,
      "Image names may only contain letters, digits, `-` and `_`, and may not be prototype-chain keys"
    ),
  ImageConfigSchema
);

/** Inferred image types. */
export type ImageConfig = z.infer<typeof ImageConfigSchema>;
export type ImagesConfig = z.infer<typeof ImagesSchema>;

/**
 * Map-level 3D terrain (U15, ml-chh.5) — the style spec's root `terrain`.
 *
 * @remarks
 * The authored shape IS the spec's shape: `source` names a `raster-dem`
 * source (one declared in `sources:`, or one the basemap supplies) and
 * `exaggeration` scales its heights. Style half: live, the renderer calls
 * `map.setTerrain` once the source exists; on export it compiles verbatim to
 * the style.json root (class `exports`), and the document's `terrain` wins
 * over one inherited from the basemap. maplibre-gl has carried terrain since
 * 2.2.0, so the whole supported peer range renders it.
 *
 * Give terrain its own `raster-dem` source rather than sharing the one a
 * `hillshade` layer reads — MapLibre's own examples do this, because one
 * source serving both purposes renders at reduced quality.
 *
 * @example
 * ```yaml
 * terrain:
 *   source: terrainSource
 *   exaggeration: 1.5
 * ```
 *
 * @see {@link https://maplibre.org/maplibre-style-spec/terrain/ | Style spec: terrain}
 */
export const TerrainSchema = z
  .object({
    source: z
      .string()
      .min(1)
      .describe("Name of the `raster-dem` source supplying elevation"),
    exaggeration: z
      .number()
      .min(0)
      .optional()
      .describe("Vertical exaggeration multiplier (spec default 1)"),
  })
  .describe("Map-level 3D terrain — the style spec's root `terrain`");

/** Inferred terrain type. */
export type TerrainConfig = z.infer<typeof TerrainSchema>;

/** A sky blend factor: 0–1, or a zoom expression producing one. */
const SkyBlendSchema = z.union([z.number().min(0).max(1), ExpressionSchema]);

/**
 * Sky, horizon, fog, and globe atmosphere (U15, ml-chh.7) — the style spec's
 * root `sky`.
 *
 * @remarks
 * Every property is the spec's own, spelled the spec's way, and each takes a
 * value or a zoom expression. Style half: live, `map.setSky`; on export it
 * compiles verbatim to the style.json root (class `exports`).
 *
 * Runtime minimums: `sky` needs maplibre-gl **4.5.0** (`Map#setSky`); on an
 * older runtime it warns once and the map renders without it.
 * `atmosphere-blend` only draws under `projection: { type: globe }`, so it
 * needs **5.0.0** in practice. The sky itself is only visible when the camera
 * can see the horizon — a pitched map — and fog only affects 3D terrain.
 *
 * @example
 * ```yaml
 * sky:
 *   sky-color: "#199EF3"
 *   horizon-color: "#ffffff"
 *   fog-color: "#ffffff"
 *   sky-horizon-blend: 0.5
 *   horizon-fog-blend: 0.5
 *   fog-ground-blend: 0.1
 * ```
 *
 * @see {@link https://maplibre.org/maplibre-style-spec/sky/ | Style spec: sky}
 */
export const SkySchema = z
  .object({
    "sky-color": ColorOrExpressionSchema.optional().describe(
      "Color of the sky above the horizon"
    ),
    "horizon-color": ColorOrExpressionSchema.optional().describe(
      "Color at the horizon, where sky meets fog"
    ),
    "fog-color": ColorOrExpressionSchema.optional().describe(
      "Color of the fog over distant 3D terrain"
    ),
    "sky-horizon-blend": SkyBlendSchema.optional().describe(
      "How far the horizon color blends up into the sky (0-1)"
    ),
    "horizon-fog-blend": SkyBlendSchema.optional().describe(
      "How far the horizon color blends down into the fog (0-1)"
    ),
    "fog-ground-blend": SkyBlendSchema.optional().describe(
      "Where fog starts over terrain: 0 at the camera, 1 at the horizon"
    ),
    "atmosphere-blend": SkyBlendSchema.optional().describe(
      "Globe atmosphere opacity (0-1); draws under globe projection only (maplibre-gl >= 5)"
    ),
  })
  .describe("Sky, horizon, fog, and globe atmosphere — the style spec's root `sky`");

/** Inferred sky type. */
export type SkyConfig = z.infer<typeof SkySchema>;

/**
 * Map projection (U15, ml-chh.6) — the style spec's root `projection`.
 *
 * @remarks
 * `mercator` (the default) or `globe`. Style half: live, `map.setProjection`;
 * on export it compiles verbatim to the style.json root (class `exports`).
 *
 * Globe needs maplibre-gl **5.0.0**. On a 4.x runtime there is no
 * `setProjection`: the document warns once and renders in mercator — a
 * declared absence at runtime, never a silent one.
 *
 * @example
 * ```yaml
 * projection:
 *   type: globe
 * ```
 *
 * @see {@link https://maplibre.org/maplibre-style-spec/projection/ | Style spec: projection}
 */
export const ProjectionSchema = z
  .object({
    type: z
      .enum(["mercator", "globe"])
      .describe("Projection: `mercator` (default) or `globe` (maplibre-gl >= 5.0.0)"),
  })
  .describe("Map projection — the style spec's root `projection`");

/** Inferred projection type. */
export type ProjectionConfig = z.infer<typeof ProjectionSchema>;

/**
 * The style-spec root `light` (U10′) — the single light that shades
 * `fill-extrusion` faces.
 *
 * @remarks
 * Spec-native, so it compiles straight through to the emitted style.json
 * root (class `exports`); live, the renderer applies it with `map.setLight`
 * once the style has loaded. Every property accepts a zoom expression, as
 * the spec allows. Closed object: an unknown key is a typo, never a
 * silently ignored setting.
 *
 * `sun` (ml-3mwb U3) is maplibre-yaml's one addition, and it is sugar: the
 * light from a sun position, by date, time and place or by azimuth and
 * altitude, resolved by the `sun` chunk (sun/light.ts) to `anchor: map`
 * and `position` live and on export alike. Its rules beyond this shape are
 * that chunk's checks (sun/checks.ts).
 *
 * @see {@link https://maplibre.org/maplibre-style-spec/light/ | MapLibre Light}
 */
export const LightSchema = z
  .object({
    anchor: z
      .union([z.enum(["map", "viewport"]), ExpressionSchema])
      .optional()
      .describe(
        "`map` fixes the light to the map (it turns with the bearing); `viewport` (default) fixes it to the screen"
      ),
    position: z
      .union([z.tuple([z.number(), z.number(), z.number()]), ExpressionSchema])
      .optional()
      .describe(
        "[radial, azimuthal°, polar°] — distance from the centre of the base of an object, direction clockwise from north (0° = north at anchor map), height above the horizon (0° = overhead). Default [1.15, 210, 30]"
      ),
    color: ColorOrExpressionSchema.optional().describe(
      "Light color (default white)"
    ),
    intensity: z
      .union([z.number().min(0).max(1), ExpressionSchema])
      .optional()
      .describe("Light intensity, 0–1; higher is more extreme contrast (default 0.5)"),
    sun: z
      .object({
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$|\{[^{}]+\}/)
          .optional()
          .describe("The local date, YYYY-MM-DD (omit it when time is a full date-time); or {key}, a type: time parameter's value"),
        time: z
          .string()
          .regex(/^(?:\d{4}-\d{2}-\d{2}T)?\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})?$|\{[^{}]+\}/)
          .optional()
          .describe(
            'The local time, HH:MM[:SS] ("15:00"), or a full local date-time YYYY-MM-DDTHH:MM[:SS]; an offset (Z, -04:00) replaces timezone; or {key}, a type: time parameter\'s value'
          ),
        timezone: z
          .string()
          .optional()
          .describe("The zone date and time are read in: an IANA name (America/New_York), UTC, or ±HH:MM. Required unless time carries an offset"),
        at: z
          .tuple([z.number(), z.number()])
          .optional()
          .describe("Where the sun is seen from, [lng, lat] (default: the map's initial centre)"),
        azimuth: z
          .number()
          .optional()
          .describe("Instead of date and time: the sun's direction, degrees clockwise from north"),
        altitude: z
          .number()
          .optional()
          .describe("With azimuth: the sun's height, degrees above the horizon (−90 to 90; below 0 is night)"),
      })
      .strict()
      .optional()
      .describe(
        "The light from a sun position: date, time and timezone (NOAA's solar position at `at`), or azimuth and altitude. " +
          "Compiles to anchor: map and position [1.15, azimuth, 90 − altitude]; not with position or anchor: viewport"
      ),
  })
  .strict();

/** Inferred light type. */
export type LightConfig = z.infer<typeof LightSchema>;

/**
 * Scene lighting drawn at runtime by `@maplibre-yaml/effects` (ml-3mwb U7,
 * R9) — v2 `runtime.lighting`, v1 root `lighting:`.
 *
 * @remarks
 * `shadows` turns on ground shadows cast away from the map's light (any
 * `light:`, `light.sun` included) by every `fill-extrusion` layer with an
 * extrusion effect, plus the plain `fill-extrusion` layers named in
 * `layers` (their static layer stays as drawn). Presence turns them on.
 * There is no style.json form: `mlym emit` drops the block as lossy.
 * Closed objects, so no key can carry shader code (R20).
 */
export const LightingSchema = z
  .object({
    shadows: z
      .object({
        color: z
          .string()
          .regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, "use a hex colour: #rgb or #rrggbb")
          .optional()
          .describe("Shadow colour, #rgb or #rrggbb (default #1a1f2e)"),
        opacity: z.number().min(0).max(1).optional().describe("Shadow opacity, 0–1 (default 0.45)"),
        layers: z
          .array(z.string())
          .optional()
          .describe("Plain fill-extrusion layer ids that also cast shadows (effect layers always do)"),
      })
      .strict()
      .optional()
      .describe("Ground shadows from extruded buildings, away from the light; needs @maplibre-yaml/effects"),
  })
  .strict();

/** Inferred scene-lighting type. */
export type LightingConfig = z.infer<typeof LightingSchema>;

/** Inferred marker type. */
export type MarkerConfig = z.infer<typeof MarkerSchema>;

/** Inferred type for the state block. */
export type State = z.infer<typeof StateSchema>;

/**
 * Presentation metadata for `state` keys.
 *
 * @remarks
 * The library owns the parameter's shape — type, range, label — and the host
 * owns how it is presented. Nothing here reaches the compiled style.
 *
 * There is deliberately no `default` here: the value lives in {@link
 * StateSchema}, where the style spec puts it. Carrying it in both places would
 * be two spellings of one fact with no rule about which wins.
 */
export const ParametersSchema = z
  .record(
    z
      .object({
        label: z.string().optional().describe("Human-readable control label"),
        type: z
          .string()
          .optional()
          .describe(
            "Params-panel control kind: `enum`/`select` (dropdown over `values`), " +
              "`range` (slider over `min`/`max`/`step`), `toggle` (checkbox), or `time` " +
              "(a dropdown over `values`, the frames whose value fills `{key}` in source " +
              "`url`/`tiles`; works below maplibre-gl 5.6 too). " +
              "When omitted it is inferred: `values` gives a dropdown, a boolean " +
              "default gives a toggle. Any other value shows a read-only row with the parameter's current value"
          ),
        values: z
          .array(z.any())
          .optional()
          .describe("Allowed values, for enum parameters; a time parameter's frames, in order, as strings"),
        labels: z
          .array(z.string())
          .optional()
          .describe("A time parameter's display text, one per value"),
        min: z.number().optional().describe("Lower bound, for range parameters"),
        max: z.number().optional().describe("Upper bound, for range parameters"),
        step: z.number().optional().describe("Increment, for range parameters"),
      })
      .passthrough()
  )
  .describe("Presentation metadata for state keys");

/** Inferred type for the parameters block. */
export type Parameters = z.infer<typeof ParametersSchema>;

/**
 * The map's name, for people who can't see it.
 *
 * @remarks
 * Screen readers announce it as the map's accessible name (the canvas's
 * `aria-label`, where MapLibre puts `locale["Map.Title"]`, "Map" by
 * default). Shown nowhere on the page. Exported as the style's `name`.
 *
 * @example
 * ```yaml
 * title: Heat vulnerability in the Bronx
 * ```
 */
export const MapTitleSchema = z
  .string()
  .describe(
    "The map's name, read out by screen readers as its accessible name (default: \"Map\", or locale Map.Title)"
  );

/**
 * What the map shows, in a sentence or two: the text alternative for a
 * reader who can't see it.
 *
 * @remarks
 * Linked to the map with `aria-describedby` (a visually hidden element).
 * Say what the map shows and what it means — "Census tracts shaded from
 * pale yellow (low) to dark red (high); the highest values cluster along the
 * Cross Bronx Expressway" — not how to use it.
 */
export const MapDescriptionSchema = z
  .string()
  .describe(
    "What the map shows, in a sentence or two — its text alternative, read by screen readers as the map's description"
  );

/**
 * Standard map block.
 *
 * @remarks
 * Creates a map within a page layout. Can be sized using CSS via
 * `className` and `style` properties.
 *
 * @example Basic Map Block
 * ```yaml
 * - type: map
 *   id: main-map
 *   config:
 *     center: [-74.006, 40.7128]
 *     zoom: 12
 *     mapStyle: "https://tiles.openfreemap.org/styles/liberty"
 *   layers:
 *     - id: points
 *       type: circle
 *       source:
 *         type: geojson
 *         url: "https://example.com/points.geojson"
 *       paint:
 *         circle-radius: 8
 *         circle-color: "#ff0000"
 * ```
 *
 * @example Map with Controls and Legend
 * ```yaml
 * - type: map
 *   id: interactive-map
 *   config:
 *     center: [-74.006, 40.7128]
 *     zoom: 12
 *     mapStyle: "https://tiles.openfreemap.org/styles/liberty"
 *   layers:
 *     - id: bikes
 *       type: line
 *       source:
 *         type: geojson
 *         url: "https://example.com/bikes.geojson"
 *   controls:
 *     navigation: true
 *     scale: true
 *   legend:
 *     title: "Map Features"
 *     position: top-left
 * ```
 *
 * @example Sized Map
 * ```yaml
 * - type: map
 *   id: small-map
 *   className: "map-container"
 *   style: "height: 400px; width: 100%;"
 *   config:
 *     center: [0, 0]
 *     zoom: 2
 *     mapStyle: "https://tiles.openfreemap.org/styles/liberty"
 * ```
 */
export const MapBlockSchema: z.ZodObject<any> = z
  .object({
    type: z.literal("map").describe("Block type"),
    id: z.string().describe("Unique block identifier"),
    version: z
      .literal(1)
      .optional()
      .describe("Format version — v1 documents may state `version: 1`"),
    className: z.string().optional().describe("CSS class name for container"),
    style: z.string().optional().describe("Inline CSS styles for container"),
    title: MapTitleSchema.optional(),
    description: MapDescriptionSchema.optional(),
    config: MapConfigSchema,
    sources: z
      .record(z.string(), LayerSourceSchema)
      .optional()
      .describe("Map sources"),
    // each layer's effect, validated with its layer type (ml-3mwb.7 U5)
    layers: z.array(LayerOrReferenceSchema).superRefine(checkLayersEffects(1)).default([]).describe("Map layers"),
    controls: ControlsConfigSchema.optional().describe("Map controls"),
    legend: z
      .union([LegendConfigSchema, z.literal(false)])
      .optional()
      .describe(
        "Legend configuration. A map with a classify: layer gets one automatically; false turns the legend off"
      ),
    state: StateSchema.optional().describe(
      "Runtime-tunable values, readable from expressions via `global-state`"
    ),
    parameters: ParametersSchema.optional().describe(
      "Presentation metadata for `state` keys — label, type, range"
    ),
    markers: MarkersSchema.optional().describe(
      "Standalone markers — DOM pins live, symbol layers + sprite on export"
    ),
    popups: PopupsSchema.optional().describe(
      "Standalone popups open at a coordinate — no layer, no marker"
    ),
    images: ImagesSchema.optional().describe(
      "Named images for symbol layers and patterns — loaded live, merged into the sprite on export"
    ),
    terrain: TerrainSchema.optional().describe(
      "3D terrain from a raster-dem source — setTerrain live, style.json `terrain` on export"
    ),
    sky: SkySchema.optional().describe(
      "Sky, fog, and globe atmosphere — setSky live (maplibre-gl >= 4.5), style.json `sky` on export"
    ),
    projection: ProjectionSchema.optional().describe(
      "Map projection (`globe` needs maplibre-gl >= 5) — style.json `projection` on export"
    ),
    light: LightSchema.optional().describe(
      "The style-spec light shading fill-extrusion faces — map.setLight live, style.json `light` on export"
    ),
    lighting: LightingSchema.optional().describe(
      "Runtime scene lighting: ground shadows (v2: `runtime.lighting`); needs @maplibre-yaml/effects, dropped on export"
    ),
    screen: ScreenSchema.optional().describe("Experimental full-frame screen passes (v2: runtime.screen)"),
  })
  .describe("Standard map block");

/** Inferred type for map block. */
export type MapBlock = z.infer<typeof MapBlockSchema>;

