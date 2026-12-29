/**
 * @file Layer schemas for maplibre-yaml
 * @module @maplibre-yaml/core/schemas/layer
 *
 * @description
 * Zod schemas for all MapLibre layer types with paint/layout properties,
 * interactive events, popups, and legends.
 *
 * @example
 * ```typescript
 * import { LayerSchema, CircleLayerSchema } from '@maplibre-yaml/core/schemas';
 * ```
 */

import { z } from "zod/v3";
import {
  ColorSchema,
  ColorOrExpressionSchema,
  NumberOrExpressionSchema,
  ExpressionSchema,
  ZoomLevelSchema,
} from "./base.schema";
import { LayerSourceSchema } from "./source.schema";
import type { ClassifyConfig } from "./classify.schema";
import { classifySchema } from "../extension-slots";
import { markOpenSchema } from "../parser/validation-utils";
import { getEffectsHost, type EffectBlock } from "../effects-host";
import { LINK_TARGET_VALUES } from "../utils/html";

/**
 * The values of the style spec's `*-layer-blend` enum (`fill-layer-blend`,
 * `line-layer-blend`, `raster-layer-blend`): how a whole layer composites
 * over what is under it.
 *
 * @remarks
 * Copied from @maplibre/maplibre-gl-style-spec 26.8's `paint_fill`
 * (zod's enum wants a literal tuple for its type); a schema test holds the
 * copy equal to the installed spec. The keys need maplibre-gl
 * {@link LAYER_BLEND_RUNTIME_FLOOR | 6.18} or later: the renderer drops them
 * with one notice on an older runtime, and emit for a lower `--target`
 * reports them as lossy.
 */
export const LAYER_BLEND_VALUES = [
  "normal",
  "multiply",
  "color",
  "luminosity",
  "plus-lighter",
  "screen",
  "overlay",
] as const;

/** `fill-layer-blend` / `line-layer-blend` / `raster-layer-blend` (maplibre-gl 6.18+). */
const LayerBlendSchema = z
  .enum(LAYER_BLEND_VALUES)
  .describe(
    "How the whole layer blends over what is under it (MapLibre *-layer-blend; needs maplibre-gl 6.18 or later, older runtimes drop the key with a notice)"
  );

/**
 * Reference to a named source.
 *
 * @remarks
 * A layer's `source:` may point at a source declared in the document's
 * top-level `sources:` map using JSON-pointer syntax. The reference is resolved
 * at parse time (see {@link YAMLParser.resolveReferences}); a dangling
 * reference produces a clear error with a did-you-mean suggestion.
 *
 * @example
 * ```yaml
 * type: map
 * id: boundary-map
 * config:
 *   center: [-74.006, 40.7128]
 *   zoom: 10
 *   mapStyle: "https://tiles.openfreemap.org/styles/liberty"
 * sources:
 *   boundaries:
 *     type: geojson
 *     url: "https://example.com/boundaries.geojson"
 * layers:
 *   - id: outline
 *     type: line
 *     source: { $ref: "#/sources/boundaries" }
 * ```
 */
export const SourceReferenceSchema = z
  .object({
    $ref: z
      .string()
      .describe('Reference to a root-level source (e.g., "#/sources/name")'),
  })
  .describe("Source reference");

/** Inferred type for source reference. */
export type SourceReference = z.infer<typeof SourceReferenceSchema>;

/**
 * True for a popup link `href` the builder can render: an absolute URL, or a
 * relative reference (`/about`, `./notes.html`, `notes.html`, `#top`).
 *
 * @remarks
 * `z.string().url()` rejected relative paths although the builder renders
 * them. A string with whitespace that does not parse as a URL is still
 * rejected, so prose pasted into `href` is caught. Scheme safety is not
 * decided here: the builder's `safeUrl` renders a `javascript:` link as text.
 */
function isPopupLinkHref(value: string): boolean {
  const v = value.trim();
  if (v === "") return false;
  try {
    new URL(v);
    return true;
  } catch {
    // Relative: no whitespace, and nothing scheme-like before the first / ? #
    return !/\s/.test(v) && !/^[^/?#]*:/.test(v);
  }
}

const PopupLinkHrefSchema = z.string().refine(isPopupLinkHref, {
  message:
    'Expected a URL ("https://...", "mailto:...") or a relative path ("/page", "./page.html", "#section")',
});

/**
 * A popup link's `target`: one of {@link LINK_TARGET_VALUES}.
 *
 * @remarks
 * The enum carries the allowed values into the JSON Schema (editor
 * completion). The refine branch exists for the error message: an enum
 * mismatch aborts its branch, and inside the layer-or-reference union an
 * aborted branch collapses to "Value does not match any of the expected
 * formats" on the whole layer. A failed refine is non-fatal, so the union
 * reports it here, at `...popup.N.p.M.target`, naming the allowed values.
 */
const PopupLinkTargetSchema = z.union([
  z.enum(LINK_TARGET_VALUES),
  z.string().refine(() => false, {
    message: `target must be one of: ${LINK_TARGET_VALUES.join(", ")}`,
  }),
]);

/** A popup number format: MapLibre's `number-format` options. */
export interface PopupNumberFormat {
  locale?: string;
  currency?: string;
  unit?: string;
  "min-fraction-digits"?: number;
  "max-fraction-digits"?: number;
}

/**
 * MapLibre `number-format` options for a popup value, formatted with
 * `Intl.NumberFormat`.
 *
 * @remarks
 * The same names (and meaning) as the style spec's `number-format`
 * expression, so what an author learns for a label's `text-field` works in
 * a popup. Not `.passthrough()`: a misspelt option (`max-fractions-digits`)
 * warns as an unknown key.
 *
 * @example
 * ```yaml
 * format: { locale: de-DE, max-fraction-digits: 1 }   # 1.234.567,9
 * format: { currency: EUR }                          # €12.50 / 12,50 €
 * format: { unit: kilometer, max-fraction-digits: 0 } # 12 km
 * ```
 */
export const PopupNumberFormatSchema = z
  .object({
    locale: z
      .string()
      .min(1)
      .optional()
      .describe("BCP 47 language tag, e.g. de-DE. Default: the page's language"),
    currency: z
      .string()
      .regex(/^[A-Za-z]{3}$/, "currency is a three-letter ISO 4217 code, e.g. EUR or USD")
      .optional()
      .describe("ISO 4217 currency code (EUR, USD, JPY): format as money"),
    unit: z
      .string()
      .min(1)
      .optional()
      .describe("A unit Intl knows (kilometer, percent, celsius, ...); ignored with currency"),
    "min-fraction-digits": z
      .number()
      .int()
      .min(0)
      .max(20)
      .optional()
      .describe("At least this many decimals"),
    "max-fraction-digits": z
      .number()
      .int()
      .min(0)
      .max(20)
      .optional()
      .describe("At most this many decimals (rounds)"),
  })
  .describe("MapLibre number-format options");

/**
 * Content item for popup or dynamic text rendering.
 *
 * @remarks
 * Supports static strings, dynamic property interpolation, and fallback values.
 *
 * **Properties:**
 * - `str` - Static text string
 * - `property` - Feature property name to interpolate
 * - `else` - Fallback value if property is missing
 * - `format` - How a numeric `property` is written, with MapLibre's
 *   `number-format` options: `locale`, `currency`, `unit`,
 *   `min-fraction-digits`, `max-fraction-digits` (formatted with
 *   `Intl.NumberFormat`, in the page's language unless `locale` is given).
 *   The older d3-style string (`",.0f"`) still works.
 * - `href` - Link URL: absolute (`https:`, `http:`, `mailto:`, `tel:`) or a
 *   relative path (`/about`, `./notes.html`, `#top`). Other schemes, such as
 *   `javascript:`, render as plain text.
 * - `text` - Link text (falls back to `str`, then to the URL itself)
 * - `target` - Where the link opens: `_blank` (default, with
 *   `rel="noopener noreferrer"`), `_self`, `_parent` or `_top`
 * - `src` - Image source URL
 * - `alt` - Image alt text
 *
 * @example Static Text
 * ```yaml
 * - str: "Population: "
 * ```
 *
 * @example Dynamic Property
 * ```yaml
 * - property: name
 *   else: "Unknown"
 * ```
 *
 * @example Formatted Number
 * ```yaml
 * - property: population
 *   format: { max-fraction-digits: 0 }
 * - property: price
 *   format: { currency: EUR, locale: de-DE }
 * ```
 *
 * @example Link (`str` or `text` is the link text)
 * ```yaml
 * - str: "Wikipedia"
 *   href: "https://en.wikipedia.org/wiki/Chicago"
 *   target: _self
 * ```
 */
// Annotated: the `str` union pushes the inferred PopupContentItem type into the
// LayerSchema discriminated union, whose serialized type then exceeds TS's
// buffer (TS7056). Stating the type collapses it; the runtime shape is unchanged.
export const PopupContentItemSchema: z.ZodType<{
  str?: string | { $html: string };
  property?: string;
  else?: string;
  format?: string | PopupNumberFormat;
  href?: string;
  text?: string;
  /** Validated against LINK_TARGET_VALUES; typed as the input it accepts. */
  target?: string;
  src?: string;
  alt?: string;
  [key: string]: unknown;
}> = z
  .object({
    str: z
      .union([z.string(), z.object({ $html: z.string() }).passthrough()])
      .optional()
      .describe(
        "Static text, always shown as text. An `!html`-tagged value (`{ $html: … }` in JSON or TOML) " +
          "renders as markup only when the embedding page sets `allow-html` (`<ml-map allow-html>`, " +
          "Astro `allowHtml`); anywhere else, `trust` included, its tags are shown escaped"
      ),
    property: z.string().optional().describe("Feature property name"),
    else: z.string().optional().describe("Fallback value if property missing"),
    format: z
      .union([z.string(), PopupNumberFormatSchema])
      .optional()
      .describe(
        "How a numeric property is written: MapLibre number-format options (locale, currency, unit, min-fraction-digits, max-fraction-digits), or an older d3-style string such as \",.0f\""
      ),
    href: PopupLinkHrefSchema.optional().describe(
      "Link URL: absolute (https:, mailto:, ...) or a relative path"
    ),
    text: z
      .string()
      .optional()
      .describe("Link text (falls back to `str`, then to the URL)"),
    target: PopupLinkTargetSchema.optional().describe(
      "Where the link opens: _blank (default), _self, _parent or _top"
    ),
    src: z
      .string()
      .url()
      .optional()
      .describe(
        "Image source. Under the page's `allowed-origins`, an image from an origin it doesn't list is never requested"
      ),
    alt: z.string().optional().describe("Image alt text"),
  })
  .passthrough()
  .describe("Popup content item with static or dynamic values");

/** Inferred type for popup content item. */
export type PopupContentItem = z.infer<typeof PopupContentItemSchema>;

/**
 * Popup content structure.
 *
 * @remarks
 * Array of HTML elements where each element is `{ tagName: [items] }`.
 * Elements are rendered in order to build popup HTML.
 *
 * **Supported Tags:**
 * h1, h2, h3, h4, h5, h6, p, span, div, strong, em, code, pre,
 * a, img, ul, ol, li, blockquote, hr, br
 *
 * A link or image item is usually placed in `p:`/`div:`. Under `a:` or `img:`
 * it is emitted as-is (one element, not one wrapped in an empty tag).
 *
 * @example
 * ```yaml
 * popup:
 *   - h3:
 *       - property: name
 *         else: "Unknown"
 *   - p:
 *       - str: "Population: "
 *       - property: population
 *         format: ",.0f"
 *   - p:
 *       - str: "Learn more"
 *         href: "https://example.com"
 * ```
 *
 * **Output for `{ name: "NYC", population: 8336817 }`:**
 * ```html
 * <h3>NYC</h3>
 * <p>Population: 8,336,817</p>
 * <p><a href="https://example.com" target="_blank" rel="noopener noreferrer">Learn more</a></p>
 * ```
 */
export const PopupContentSchema = z
  .array(z.record(z.array(PopupContentItemSchema)))
  .describe("Popup content structure as array of HTML elements");

/** Inferred type for popup content. */
export type PopupContent = z.infer<typeof PopupContentSchema>;

/**
 * One entry in an `emit` payload: a declarative projection of a feature
 * property (or a literal) into a named payload key.
 *
 * @remarks
 * This is the popup content item's property-projection vocabulary
 * ({@link PopupContentItemSchema}) narrowed to the subset that makes sense for a
 * *data* payload rather than rendered markup:
 *
 * - `property` — the feature property to project.
 * - `else` — the fallback when that property is missing.
 * - `str` — a static literal value.
 *
 * The display- and markup-only fields (`format`, `href`, `src`, `alt`, `$html`)
 * are deliberately absent: a payload is data handed to a host callback, not HTML
 * to render, so a consumer formats it however it likes. And unlike the popup
 * item this schema is **not** `.passthrough()` — an executable, selector, or
 * GLSL-shaped field is stripped on parse and flagged as an unknown key, which is
 * the format law for `emit`: it names an event and projects properties, and no
 * field on it may carry code.
 */
// Annotated for the same reason as PopupContentItemSchema: without an explicit
// type the inferred shape propagates up through the emit config into the
// LayerSchema discriminated union and tips its serialized type over TS7056.
// Stating the type collapses it; the runtime shape is unchanged.
export const EmitPayloadItemSchema: z.ZodType<{
  property?: string;
  else?: string;
  str?: string;
}> = z
  .object({
    property: z.string().optional().describe("Feature property name to project"),
    else: z
      .string()
      .optional()
      .describe("Fallback value when the property is missing"),
    str: z.string().optional().describe("Static literal value"),
  })
  .describe("Declarative payload projection item");

/** Inferred type for an emit payload item. */
export type EmitPayloadItem = z.infer<typeof EmitPayloadItemSchema>;

/**
 * The `emit` interaction: dispatch a named host event with a declarative
 * payload projected from the clicked feature.
 *
 * @remarks
 * `event` is a required, plain string — the name resolved closed-world against
 * the host's handler map at attach time (an unregistered name is denied, never
 * dispatched). `payload` is a record of named keys, each an
 * {@link EmitPayloadItemSchema} projection. The format law: no field here may
 * accept executable code, a DOM selector, or GLSL — `emit` names an event and
 * projects feature properties declaratively.
 */
// Annotated for the same TS7056 reason as EmitPayloadItemSchema above.
export const EmitConfigSchema: z.ZodType<{
  event: string;
  payload?: Record<string, EmitPayloadItem>;
}> = z
  .object({
    event: z
      .string()
      .describe("Named event dispatched to the host handler map"),
    payload: z
      .record(EmitPayloadItemSchema)
      .optional()
      .describe(
        "Declarative payload: named keys projected from feature properties"
      ),
  })
  .describe(
    "Dispatch a named event with a declarative payload to the host. Inert unless the embedding page " +
      "trusts the document (`<ml-map trust>`, Astro `trust`); a document can't turn it on. Under " +
      "`trust` it arrives as an `ml-map:emit` DOM event, `detail: { event, payload }`"
  );

/** Inferred type for the emit interaction config. */
export type EmitConfig = z.infer<typeof EmitConfigSchema>;

/**
 * Interactive event configuration for layers.
 *
 * @remarks
 * Defines hover and click behaviors for map features.
 *
 * **Events:**
 * - `hover` - Cursor and highlight on mouseover
 * - `click` - Popup, actions, or navigation on click
 * - `mouseenter` - Custom action on mouse enter
 * - `mouseleave` - Custom action on mouse leave
 *
 * @example Hover Cursor
 * ```yaml
 * interactive:
 *   hover:
 *     cursor: pointer
 * ```
 *
 * @example Click Popup
 * ```yaml
 * interactive:
 *   click:
 *     popup:
 *       - h3:
 *           - property: name
 *       - p:
 *           - property: description
 * ```
 *
 * @example Click with FlyTo
 * ```yaml
 * interactive:
 *   click:
 *     flyTo:
 *       zoom: 15
 *       duration: 1000
 * ```
 */
// Annotated for the same TS7056 reason as the emit schemas above: `emit` now
// sits on BOTH the click and hover triggers (ml-fn9), and the doubled EmitConfig
// projection pushed the inferred interactive type — which every layer schema
// carries via BaseLayerPropertiesSchema — past TS's serialization buffer at the
// LayerSchema discriminated union. Stating the type collapses it back; the
// runtime shape is exactly what the `z.object` below validates.
export const InteractiveConfigSchema: z.ZodType<
  | {
      hover?: {
        cursor?: string;
        highlight?: boolean;
        emit?: EmitConfig;
        popup?: PopupContent;
        tolerance?: number;
      };
      click?: {
        popup?: PopupContent;
        action?: string;
        flyTo?: { center?: [number, number]; zoom?: number; duration?: number };
        zoomToFeature?: {
          padding?: number;
          maxZoom?: number;
          duration?: number;
        };
        emit?: EmitConfig;
        tolerance?: number;
      };
      mouseenter?: { action?: string };
      mouseleave?: { action?: string };
    }
  | undefined
> = z
  .object({
    hover: z
      .object({
        cursor: z
          .string()
          .optional()
          .describe('CSS cursor style (e.g., "pointer")'),
        highlight: z
          .boolean()
          .optional()
          .describe("Highlight feature on hover"),
        emit: EmitConfigSchema.optional().describe(
          "Dispatch a named host event with a declarative payload once per " +
            "feature entered on hover (per-feature dedupe, not per mousemove). " +
            "Inert unless the embedding page sets `trust` (`<ml-map trust>`, " +
            "Astro `trust`): then the page receives an `ml-map:emit` event, " +
            "`detail: { event, payload }`; without it nothing fires"
        ),
        popup: PopupContentSchema.optional().describe(
          "Popup shown while hovering a feature (no close button; dismissed " +
            "on leave). A pinned click popup suppresses hover popups until " +
            "it is dismissed. Touch has no hover: tap uses `click.popup`."
        ),
        tolerance: z
          .number()
          .finite()
          .min(0)
          .optional()
          .describe(
            "Pixels of slack around a feature: how far from it the pointer " +
              "may be and still count as on it (0 or absent: on the feature only)"
          ),
      })
      .optional()
      .describe("Hover behavior"),
    click: z
      .object({
        popup: PopupContentSchema.optional().describe(
          "Popup content to display"
        ),
        action: z.string().optional().describe("Custom action name to trigger"),
        flyTo: z
          .object({
            center: z
              .tuple([z.number(), z.number()])
              .optional()
              .describe(
                "Target center [longitude, latitude]; defaults to the clicked point"
              ),
            zoom: ZoomLevelSchema.optional().describe(
              "Target zoom level; MapLibre keeps the current zoom when unset"
            ),
            duration: z
              .number()
              .optional()
              .describe(
                "Animation duration in milliseconds; MapLibre's default when unset"
              ),
          })
          .optional()
          .describe("Fly to location on click"),
        zoomToFeature: z
          .object({
            padding: z
              .number()
              .optional()
              .describe("Padding in pixels around the fitted bounds"),
            maxZoom: ZoomLevelSchema.optional().describe(
              "Maximum zoom level when fitting the feature's bounds"
            ),
            duration: z
              .number()
              .optional()
              .describe("Animation duration in milliseconds"),
          })
          .optional()
          .describe("Fit the camera to the clicked feature's own bounds on click"),
        emit: EmitConfigSchema.optional().describe(
          "Dispatch a named host event with a declarative payload on click. " +
            "Inert unless the embedding page sets `trust` (`<ml-map trust>`, " +
            "Astro `trust`): then the page receives an `ml-map:emit` event, " +
            "`detail: { event, payload }`; without it nothing fires"
        ),
        tolerance: z
          .number()
          .finite()
          .min(0)
          .optional()
          .describe(
            "Pixels of slack around a feature: how far from it the pointer " +
              "may be and still count as on it (0 or absent: on the feature only)"
          ),
      })
      .optional()
      .describe("Click behavior"),
    mouseenter: z
      .object({
        action: z.string().optional().describe("Custom action on mouse enter"),
      })
      .optional()
      .describe(
        "Legacy mouse-enter trigger. Its only key, `action`, is deprecated " +
          "and never dispatched; use `hover` or listen for `ml-map:layer-hover`"
      ),
    mouseleave: z
      .object({
        action: z.string().optional().describe("Custom action on mouse leave"),
      })
      .optional()
      .describe(
        "Legacy mouse-leave trigger. Its only key, `action`, is deprecated " +
          "and never dispatched; use `hover` or listen for `ml-map:layer-hover`"
      ),
  })
  .optional()
  .describe("Interactive event configuration");

/** Inferred type for interactive config. */
export type InteractiveConfig = z.infer<typeof InteractiveConfigSchema>;

/**
 * Legend item for a layer.
 *
 * @remarks
 * Defines how the layer appears in the map legend.
 *
 * **Shape Options:**
 * - `circle` - Circular symbol
 * - `square` - Square symbol
 * - `line` - Line symbol
 * - `icon` - Custom icon
 *
 * @example
 * ```yaml
 * legend:
 *   color: "#ff0000"
 *   label: "Earthquakes"
 *   shape: circle
 * ```
 */
export const LegendItemSchema = z
  .object({
    color: z.string().describe("CSS color value"),
    label: z.string().describe("Legend label text"),
    shape: z
      .enum(["circle", "square", "line", "icon"])
      .default("square")
      .describe("Symbol shape"),
    icon: z.string().optional().describe("Icon name or URL (for shape: icon)"),
  })
  .describe("Legend item configuration");

/** Inferred type for legend item. */
export type LegendItem = z.infer<typeof LegendItemSchema>;

/**
 * A layer's `legend:` — its entry, or `false` to leave the layer out of the
 * legend (a classified layer's generated classes included).
 *
 * @example
 * ```yaml
 * legend: false
 * ```
 */
export const LayerLegendSchema = z
  .union([LegendItemSchema, z.literal(false)])
  .describe("This layer's legend entry, or false to leave it (and its classify classes) out of the legend");

/**
 * A layer's `effect:` block — **experimental** (0.7, `@maplibre-yaml/effects`).
 *
 * @remarks
 * Names a registered effect by `type`; every other key is a param (flat,
 * KTD6). The layer it sits on is the effect's static fallback: without the
 * effects package the layer renders as authored, and `mlym emit` exports it
 * with one `lossy` warning per effect.
 *
 * When `@maplibre-yaml/effects` is loaded, the params validate against the
 * registered effect's zod schema here, so a bad param is a positioned parse
 * error like any other — on a lone layer parsed with {@link LayerSchema} as
 * much as in a document, and whatever its sibling layers hold. Without it
 * the block is an open object and the validator reports one `unimplemented`
 * warning instead.
 *
 * The block does not know its layer's type, so it validates without one;
 * issues of severity `"warning"` are not errors and are skipped here. The
 * check that needs the type (an effect pinned to a backend that does not
 * draw this layer type, ml-3mwb.7 U5) is a parse warning the warning walker
 * reports, once per layer (`parser/effect-checks.ts`).
 *
 * @example
 * ```yaml
 * - id: buildings
 *   type: fill-extrusion
 *   source: omt
 *   source-layer: building
 *   paint: { fill-extrusion-color: "#ccc", fill-extrusion-height: ["get", "render_height"] }
 *   effect:
 *     type: tonal-hatch
 *     gain: 0.72
 * ```
 */
export const EffectConfigSchema = z
  .object({
    type: z
      .string()
      .min(1)
      .describe("A registered effect type, e.g. tonal-hatch or blueprint"),
  })
  .passthrough()
  .superRefine((value, ctx) => {
    const host = getEffectsHost();
    if (!host) return;
    for (const issue of host.validate(value as EffectBlock)) {
      if (issue.severity === "warning") continue;
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: issue.path,
        message: issue.message,
      });
    }
  })
  .describe(
    "Experimental: a registered shader effect (`type` + flat params) that " +
      "enhances this layer; the layer itself is the static fallback"
  );
// Params are the effect's own vocabulary, validated by its registered zod
// schema — never "unknown keys" to the generic walker.
markOpenSchema(EffectConfigSchema);

/** Inferred type for an `effect:` block. */
export type EffectConfig = z.infer<typeof EffectConfigSchema>;

// A layer's `source:` field, typed by an interface so every layer's
// declaration names it instead of expanding the whole source union in
// place: twelve inline copies ran the declaration build out of memory
// (ml-nb1.3). The interface adds nothing; `Layer` is unchanged.
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- an interface is what declarations print by name
interface LayerSourceField
  extends z.ZodUnion<[typeof LayerSourceSchema, typeof SourceReferenceSchema, z.ZodString]> {}
const LayerSourceFieldSchema: LayerSourceField = z
  .union([LayerSourceSchema, SourceReferenceSchema, z.string()])
  .describe(
    "Layer source: inline definition, { $ref: '#/sources/name' } reference, or named-source string"
  );

/**
 * Base properties shared by all layer types.
 *
 * @remarks
 * Common configuration that applies to every layer regardless of type.
 */
export const BaseLayerPropertiesSchema = z.object({
  id: z.string().describe("Unique layer identifier"),
  label: z.string().optional().describe("Human-readable layer label"),
  source: LayerSourceFieldSchema,
  "source-layer": z
    .string()
    .optional()
    .describe("Source layer name (for vector sources)"),
  minzoom: ZoomLevelSchema.optional().describe(
    "Minimum zoom level to show layer"
  ),
  maxzoom: ZoomLevelSchema.optional().describe(
    "Maximum zoom level to show layer"
  ),
  filter: ExpressionSchema.optional().describe("MapLibre filter expression"),
  visible: z.boolean().default(true).describe("Initial visibility state"),
  toggleable: z
    .boolean()
    .default(true)
    .describe("Allow users to toggle visibility"),
  before: z
    .string()
    .optional()
    .describe("Layer ID to insert this layer before"),
  interactive: InteractiveConfigSchema.describe(
    "Interactive event configuration"
  ),
  legend: LayerLegendSchema.optional(),
  effect: EffectConfigSchema.optional(),
  // Thematic classes (0.9, ml-6x0): compiles to a step/match paint
  // expression; the layer-type checks live in classify/checks.ts. The
  // schema is the `classify` slot's (extension-slots.ts, ml-7qa.5 U2): the
  // CDN entry loads it with the first document that has a `classify:`.
  classify: z.lazy((): z.ZodType<ClassifyConfig> => classifySchema()).optional(),
  metadata: z.record(z.any()).optional().describe("Custom metadata"),
});

/**
 * Circle layer for point data.
 *
 * @remarks
 * Renders points as circles. Supports data-driven styling via
 * MapLibre expressions for all paint properties.
 *
 * **Common Paint Properties:**
 * - `circle-radius` - Size in pixels
 * - `circle-color` - Fill color
 * - `circle-opacity` - Fill opacity (0-1)
 * - `circle-stroke-width` - Border width
 * - `circle-stroke-color` - Border color
 *
 * @example Basic Circle
 * ```yaml
 * - id: points
 *   type: circle
 *   source:
 *     type: geojson
 *     url: "https://example.com/points.geojson"
 *   paint:
 *     circle-radius: 8
 *     circle-color: "#ff0000"
 * ```
 *
 * @example Data-Driven Radius
 * ```yaml
 * paint:
 *   circle-radius:
 *     - interpolate
 *     - ["linear"]
 *     - ["get", "magnitude"]
 *     - 0
 *     - 4
 *     - 10
 *     - 20
 * ```
 *
 * @see {@link https://maplibre.org/maplibre-style-spec/layers/#circle | MapLibre Circle Layer}
 */
export const CircleLayerSchema = BaseLayerPropertiesSchema.extend({
  type: z.literal("circle").describe("Layer type"),
  paint: z
    .object({
      "circle-radius": NumberOrExpressionSchema.optional(),
      "circle-color": ColorOrExpressionSchema.optional(),
      "circle-blur": NumberOrExpressionSchema.optional(),
      "circle-opacity": NumberOrExpressionSchema.optional(),
      "circle-stroke-width": NumberOrExpressionSchema.optional(),
      "circle-stroke-color": ColorOrExpressionSchema.optional(),
      "circle-stroke-opacity": NumberOrExpressionSchema.optional(),
      "circle-pitch-scale": z.enum(["map", "viewport"]).optional(),
      "circle-pitch-alignment": z.enum(["map", "viewport"]).optional(),
      "circle-translate": z.tuple([z.number(), z.number()]).optional(),
      "circle-translate-anchor": z.enum(["map", "viewport"]).optional(),
    })
    .passthrough()
    .optional()
    .describe("Circle paint properties"),
  layout: z
    .object({})
    .passthrough()
    .optional()
    .describe("Circle layout properties"),
}).passthrough();

/** Inferred type for circle layer. */
export type CircleLayer = z.infer<typeof CircleLayerSchema>;

/**
 * Line layer for linear features.
 *
 * @remarks
 * Renders lines from LineString or Polygon geometries.
 * Supports dash patterns, gradients, and data-driven styling.
 *
 * @example Basic Line
 * ```yaml
 * - id: roads
 *   type: line
 *   source:
 *     type: geojson
 *     url: "https://example.com/roads.geojson"
 *   paint:
 *     line-color: "#333333"
 *     line-width: 2
 * ```
 *
 * @example Dashed Line
 * ```yaml
 * paint:
 *   line-color: "#0000ff"
 *   line-width: 3
 *   line-dasharray: [2, 1]
 * ```
 *
 * @see {@link https://maplibre.org/maplibre-style-spec/layers/#line | MapLibre Line Layer}
 */
export const LineLayerSchema = BaseLayerPropertiesSchema.extend({
  type: z.literal("line").describe("Layer type"),
  paint: z
    .object({
      "line-opacity": NumberOrExpressionSchema.optional(),
      "line-color": ColorOrExpressionSchema.optional(),
      "line-width": NumberOrExpressionSchema.optional(),
      "line-gap-width": NumberOrExpressionSchema.optional(),
      "line-offset": NumberOrExpressionSchema.optional(),
      "line-blur": NumberOrExpressionSchema.optional(),
      "line-dasharray": z.array(z.number()).optional(),
      "line-pattern": z.union([z.string(), ExpressionSchema]).optional(),
      "line-gradient": ColorOrExpressionSchema.optional(),
      "line-translate": z.tuple([z.number(), z.number()]).optional(),
      "line-translate-anchor": z.enum(["map", "viewport"]).optional(),
      "line-layer-blend": LayerBlendSchema.optional(),
    })
    .passthrough()
    .optional()
    .describe("Line paint properties"),
  layout: z
    .object({
      "line-cap": z.enum(["butt", "round", "square"]).optional(),
      "line-join": z.enum(["bevel", "round", "miter"]).optional(),
      "line-miter-limit": z.number().optional(),
      "line-round-limit": z.number().optional(),
      "line-sort-key": NumberOrExpressionSchema.optional(),
    })
    .passthrough()
    .optional()
    .describe("Line layout properties"),
}).passthrough();

/** Inferred type for line layer. */
export type LineLayer = z.infer<typeof LineLayerSchema>;

/**
 * Fill layer for polygon data.
 *
 * @remarks
 * Renders filled polygons with optional outlines.
 *
 * @example Basic Fill
 * ```yaml
 * - id: parks
 *   type: fill
 *   source:
 *     type: geojson
 *     url: "https://example.com/parks.geojson"
 *   paint:
 *     fill-color: "#228B22"
 *     fill-opacity: 0.5
 *     fill-outline-color: "#006400"
 * ```
 *
 * @see {@link https://maplibre.org/maplibre-style-spec/layers/#fill | MapLibre Fill Layer}
 */
export const FillLayerSchema = BaseLayerPropertiesSchema.extend({
  type: z.literal("fill").describe("Layer type"),
  paint: z
    .object({
      "fill-antialias": z.boolean().optional(),
      "fill-opacity": NumberOrExpressionSchema.optional(),
      "fill-color": ColorOrExpressionSchema.optional(),
      "fill-outline-color": ColorOrExpressionSchema.optional(),
      "fill-translate": z.tuple([z.number(), z.number()]).optional(),
      "fill-translate-anchor": z.enum(["map", "viewport"]).optional(),
      "fill-pattern": z.union([z.string(), ExpressionSchema]).optional(),
      "fill-layer-blend": LayerBlendSchema.optional(),
    })
    .passthrough()
    .optional()
    .describe("Fill paint properties"),
  layout: z
    .object({
      "fill-sort-key": NumberOrExpressionSchema.optional(),
    })
    .passthrough()
    .optional()
    .describe("Fill layout properties"),
}).passthrough();

/** Inferred type for fill layer. */
export type FillLayer = z.infer<typeof FillLayerSchema>;

/**
 * Symbol layer for icons and text.
 *
 * @remarks
 * Renders icons, text labels, or both. Most complex layer type with
 * extensive styling options for typography and icon placement.
 *
 * @example Icon
 * ```yaml
 * - id: markers
 *   type: symbol
 *   source:
 *     type: geojson
 *     url: "https://example.com/markers.geojson"
 *   layout:
 *     icon-image: "marker-15"
 *     icon-size: 1.5
 * ```
 *
 * @example Text Label
 * ```yaml
 * layout:
 *   text-field: ["get", "name"]
 *   text-size: 12
 *   text-anchor: top
 * paint:
 *   text-color: "#000000"
 *   text-halo-color: "#ffffff"
 *   text-halo-width: 2
 * ```
 *
 * @see {@link https://maplibre.org/maplibre-style-spec/layers/#symbol | MapLibre Symbol Layer}
 */
export const SymbolLayerSchema = BaseLayerPropertiesSchema.extend({
  type: z.literal("symbol").describe("Layer type"),
  layout: z
    .object({
      "symbol-placement": z.enum(["point", "line", "line-center"]).optional(),
      "symbol-spacing": z.number().optional(),
      "symbol-avoid-edges": z.boolean().optional(),
      "symbol-sort-key": NumberOrExpressionSchema.optional(),
      "symbol-z-order": z.enum(["auto", "viewport-y", "source"]).optional(),
      "icon-allow-overlap": z.boolean().optional(),
      "icon-ignore-placement": z.boolean().optional(),
      "icon-optional": z.boolean().optional(),
      "icon-rotation-alignment": z.enum(["map", "viewport", "auto"]).optional(),
      "icon-size": NumberOrExpressionSchema.optional(),
      "icon-text-fit": z.enum(["none", "width", "height", "both"]).optional(),
      "icon-text-fit-padding": z
        .tuple([z.number(), z.number(), z.number(), z.number()])
        .optional(),
      "icon-image": z.union([z.string(), ExpressionSchema]).optional(),
      "icon-rotate": NumberOrExpressionSchema.optional(),
      "icon-padding": z.number().optional(),
      "icon-keep-upright": z.boolean().optional(),
      "icon-offset": z.tuple([z.number(), z.number()]).optional(),
      "icon-anchor": z
        .enum([
          "center",
          "left",
          "right",
          "top",
          "bottom",
          "top-left",
          "top-right",
          "bottom-left",
          "bottom-right",
        ])
        .optional(),
      "icon-pitch-alignment": z.enum(["map", "viewport", "auto"]).optional(),
      "text-pitch-alignment": z.enum(["map", "viewport", "auto"]).optional(),
      "text-rotation-alignment": z.enum(["map", "viewport", "auto"]).optional(),
      "text-field": z.union([z.string(), ExpressionSchema]).optional(),
      "text-font": z.array(z.string()).optional(),
      "text-size": NumberOrExpressionSchema.optional(),
      "text-max-width": NumberOrExpressionSchema.optional(),
      "text-line-height": z.number().optional(),
      "text-letter-spacing": z.number().optional(),
      "text-justify": z.enum(["auto", "left", "center", "right"]).optional(),
      "text-radial-offset": z.number().optional(),
      "text-variable-anchor": z
        .array(
          z.enum([
            "center",
            "left",
            "right",
            "top",
            "bottom",
            "top-left",
            "top-right",
            "bottom-left",
            "bottom-right",
          ])
        )
        .optional(),
      "text-anchor": z
        .enum([
          "center",
          "left",
          "right",
          "top",
          "bottom",
          "top-left",
          "top-right",
          "bottom-left",
          "bottom-right",
        ])
        .optional(),
      "text-max-angle": z.number().optional(),
      "text-rotate": NumberOrExpressionSchema.optional(),
      "text-padding": z.number().optional(),
      "text-keep-upright": z.boolean().optional(),
      "text-transform": z.enum(["none", "uppercase", "lowercase"]).optional(),
      "text-offset": z.tuple([z.number(), z.number()]).optional(),
      "text-allow-overlap": z.boolean().optional(),
      "text-ignore-placement": z.boolean().optional(),
      "text-optional": z.boolean().optional(),
    })
    .passthrough()
    .optional()
    .describe("Symbol layout properties"),
  paint: z
    .object({
      "icon-opacity": NumberOrExpressionSchema.optional(),
      "icon-color": ColorOrExpressionSchema.optional(),
      "icon-halo-color": ColorOrExpressionSchema.optional(),
      "icon-halo-width": NumberOrExpressionSchema.optional(),
      "icon-halo-blur": NumberOrExpressionSchema.optional(),
      "icon-translate": z.tuple([z.number(), z.number()]).optional(),
      "icon-translate-anchor": z.enum(["map", "viewport"]).optional(),
      "text-opacity": NumberOrExpressionSchema.optional(),
      "text-color": ColorOrExpressionSchema.optional(),
      "text-halo-color": ColorOrExpressionSchema.optional(),
      "text-halo-width": NumberOrExpressionSchema.optional(),
      "text-halo-blur": NumberOrExpressionSchema.optional(),
      "text-translate": z.tuple([z.number(), z.number()]).optional(),
      "text-translate-anchor": z.enum(["map", "viewport"]).optional(),
    })
    .passthrough()
    .optional()
    .describe("Symbol paint properties"),
}).passthrough();

/** Inferred type for symbol layer. */
export type SymbolLayer = z.infer<typeof SymbolLayerSchema>;

/**
 * Raster layer for raster tiles or images.
 *
 * @remarks
 * Renders raster imagery with opacity and blending controls.
 *
 * @example
 * ```yaml
 * - id: satellite
 *   type: raster
 *   source:
 *     type: raster
 *     tiles: ["https://tile.example.com/{z}/{x}/{y}.png"]
 *   paint:
 *     raster-opacity: 0.8
 * ```
 *
 * @see {@link https://maplibre.org/maplibre-style-spec/layers/#raster | MapLibre Raster Layer}
 */
export const RasterLayerSchema = BaseLayerPropertiesSchema.extend({
  type: z.literal("raster").describe("Layer type"),
  paint: z
    .object({
      "raster-opacity": NumberOrExpressionSchema.optional(),
      "raster-hue-rotate": NumberOrExpressionSchema.optional(),
      "raster-brightness-min": NumberOrExpressionSchema.optional(),
      "raster-brightness-max": NumberOrExpressionSchema.optional(),
      "raster-saturation": NumberOrExpressionSchema.optional(),
      "raster-contrast": NumberOrExpressionSchema.optional(),
      "raster-resampling": z.enum(["linear", "nearest"]).optional(),
      "raster-fade-duration": z.number().optional(),
      "raster-layer-blend": LayerBlendSchema.optional(),
    })
    .passthrough()
    .optional()
    .describe("Raster paint properties"),
  layout: z
    .object({})
    .passthrough()
    .optional()
    .describe("Raster layout properties"),
}).passthrough();

/** Inferred type for raster layer. */
export type RasterLayer = z.infer<typeof RasterLayerSchema>;

/**
 * Fill extrusion layer for 3D buildings and structures.
 *
 * @remarks
 * Renders filled polygons extruded in 3D space.
 *
 * @example 3D Buildings
 * ```yaml
 * - id: buildings
 *   type: fill-extrusion
 *   source:
 *     type: vector
 *     url: "https://example.com/buildings.json"
 *   source-layer: buildings
 *   paint:
 *     fill-extrusion-color: "#aaaaaa"
 *     fill-extrusion-height: ["get", "height"]
 *     fill-extrusion-base: ["get", "min_height"]
 *     fill-extrusion-opacity: 0.8
 * ```
 *
 * @see {@link https://maplibre.org/maplibre-style-spec/layers/#fill-extrusion | MapLibre Fill Extrusion Layer}
 */
export const FillExtrusionLayerSchema = BaseLayerPropertiesSchema.extend({
  type: z.literal("fill-extrusion").describe("Layer type"),
  paint: z
    .object({
      "fill-extrusion-opacity": NumberOrExpressionSchema.optional(),
      "fill-extrusion-color": ColorOrExpressionSchema.optional(),
      "fill-extrusion-translate": z.tuple([z.number(), z.number()]).optional(),
      "fill-extrusion-translate-anchor": z.enum(["map", "viewport"]).optional(),
      "fill-extrusion-pattern": z.union([z.string(), ExpressionSchema]).optional(),
      "fill-extrusion-height": NumberOrExpressionSchema.optional(),
      "fill-extrusion-base": NumberOrExpressionSchema.optional(),
      "fill-extrusion-vertical-gradient": z.boolean().optional(),
    })
    .passthrough()
    .optional()
    .describe("Fill extrusion paint properties"),
  layout: z
    .object({})
    .passthrough()
    .optional()
    .describe("Fill extrusion layout properties"),
}).passthrough();

/** Inferred type for fill extrusion layer. */
export type FillExtrusionLayer = z.infer<typeof FillExtrusionLayerSchema>;

/**
 * Heatmap layer for point density visualization.
 *
 * @remarks
 * Renders point data as a smooth heatmap with color gradients.
 *
 * @example
 * ```yaml
 * - id: earthquakes-heat
 *   type: heatmap
 *   source:
 *     type: geojson
 *     url: "https://example.com/earthquakes.geojson"
 *   paint:
 *     heatmap-intensity: 1
 *     heatmap-radius: 20
 *     heatmap-color:
 *       - interpolate
 *       - ["linear"]
 *       - ["heatmap-density"]
 *       - 0
 *       - "rgba(0,0,255,0)"
 *       - 0.5
 *       - "yellow"
 *       - 1
 *       - "red"
 * ```
 *
 * @see {@link https://maplibre.org/maplibre-style-spec/layers/#heatmap | MapLibre Heatmap Layer}
 */
export const HeatmapLayerSchema = BaseLayerPropertiesSchema.extend({
  type: z.literal("heatmap").describe("Layer type"),
  paint: z
    .object({
      "heatmap-radius": NumberOrExpressionSchema.optional(),
      "heatmap-weight": NumberOrExpressionSchema.optional(),
      "heatmap-intensity": NumberOrExpressionSchema.optional(),
      "heatmap-color": ColorOrExpressionSchema.optional(),
      "heatmap-opacity": NumberOrExpressionSchema.optional(),
    })
    .passthrough()
    .optional()
    .describe("Heatmap paint properties"),
  layout: z
    .object({})
    .passthrough()
    .optional()
    .describe("Heatmap layout properties"),
}).passthrough();

/** Inferred type for heatmap layer. */
export type HeatmapLayer = z.infer<typeof HeatmapLayerSchema>;

/** A hillshade light number: one value, one per light (multidirectional), or an expression. */
const HillshadeLightNumberSchema = z
  .union([z.number(), z.array(z.number()).min(1), ExpressionSchema])
  .describe("A number, one number per light (multidirectional), or an expression");

/** A hillshade light color: one color, one per light (multidirectional), or an expression. */
const HillshadeLightColorSchema = z
  .union([ColorSchema, z.array(ColorSchema).min(1), ExpressionSchema])
  .describe("A color, one color per light (multidirectional), or an expression");

/**
 * Hillshade layer for terrain visualization.
 *
 * @remarks
 * Renders raster DEM data as hillshading.
 *
 * @example
 * ```yaml
 * - id: hillshade
 *   type: hillshade
 *   source:
 *     type: raster-dem
 *     url: "https://example.com/terrain.json"
 *   paint:
 *     hillshade-illumination-direction: 315
 *     hillshade-exaggeration: 0.5
 * ```
 *
 * @example Multidirectional (maplibre-gl >= 5.5.0) — one entry per light
 * ```yaml
 *   paint:
 *     hillshade-method: multidirectional
 *     hillshade-illumination-direction: [270, 315, 0, 45]
 *     hillshade-highlight-color: ["#FF4000", "#FFFF00", "#40ff00", "#00FF80"]
 *     hillshade-shadow-color: ["#00bfff", "#0000ff", "#bf00ff", "#FF0080"]
 * ```
 *
 * @see {@link https://maplibre.org/maplibre-style-spec/layers/#hillshade | MapLibre Hillshade Layer}
 */
export const HillshadeLayerSchema = BaseLayerPropertiesSchema.extend({
  type: z.literal("hillshade").describe("Layer type"),
  paint: z
    .object({
      // A number, or (maplibre-gl >= 5.5.0, `hillshade-method:
      // multidirectional`) one entry per light source.
      "hillshade-illumination-direction": HillshadeLightNumberSchema.optional(),
      "hillshade-illumination-altitude": HillshadeLightNumberSchema.optional(),
      "hillshade-illumination-anchor": z.enum(["map", "viewport"]).optional(),
      "hillshade-method": z
        .enum(["standard", "basic", "combined", "igor", "multidirectional"])
        .optional(),
      "hillshade-exaggeration": NumberOrExpressionSchema.optional(),
      "hillshade-shadow-color": HillshadeLightColorSchema.optional(),
      "hillshade-highlight-color": HillshadeLightColorSchema.optional(),
      "hillshade-accent-color": ColorOrExpressionSchema.optional(),
    })
    .passthrough()
    .optional()
    .describe("Hillshade paint properties"),
  layout: z
    .object({})
    .passthrough()
    .optional()
    .describe("Hillshade layout properties"),
}).passthrough();

/** Inferred type for hillshade layer. */
export type HillshadeLayer = z.infer<typeof HillshadeLayerSchema>;

/**
 * Color-relief layer: hypsometric tinting of a raster DEM (maplibre-gl ≥ 5.6).
 *
 * @remarks
 * Colors each DEM pixel by its elevation. `color-relief-color` is a color
 * ramp over the `["elevation"]` expression, exactly like `heatmap-color` is
 * a ramp over `["heatmap-density"]`. The source must be `raster-dem` — the
 * same sources hillshade layers draw from.
 *
 * **Runtime floor:** the layer type exists from maplibre-gl 5.6.0. On an
 * older runtime the renderer skips the layer with one warning (a declared
 * absence) instead of letting MapLibre reject the document; emit with a
 * `--target` below 5.6 reports the layer as `lossy`.
 *
 * @example
 * ```yaml
 * - id: relief
 *   type: color-relief
 *   source:
 *     type: raster-dem
 *     url: "https://demotiles.maplibre.org/terrain-tiles/tiles.json"
 *     tileSize: 256
 *   paint:
 *     color-relief-color:
 *       - interpolate
 *       - ["linear"]
 *       - ["elevation"]
 *       - 400
 *       - "rgb(4, 0, 108)"
 *       - 3500
 *       - "rgb(215, 5, 13)"
 * ```
 *
 * @see {@link https://maplibre.org/maplibre-style-spec/layers/#color-relief | MapLibre Color Relief Layer}
 */
export const ColorReliefLayerSchema = BaseLayerPropertiesSchema.extend({
  type: z.literal("color-relief").describe("Layer type (maplibre-gl >= 5.6)"),
  paint: z
    .object({
      "color-relief-color": ColorOrExpressionSchema.optional().describe(
        'Color ramp over ["elevation"] — an interpolate/step expression'
      ),
      "color-relief-opacity": NumberOrExpressionSchema.optional().describe(
        "Layer opacity (0-1)"
      ),
    })
    .passthrough()
    .optional()
    .describe("Color-relief paint properties"),
  layout: z
    .object({})
    .passthrough()
    .optional()
    .describe("Color-relief layout properties"),
}).passthrough();

/** Inferred type for color-relief layer. */
export type ColorReliefLayer = z.infer<typeof ColorReliefLayerSchema>;

/**
 * A `flow-color` / `field-color` value: one colour, or an `interpolate` ramp
 * over `["flow-speed"]` / `["field-value"]`.
 *
 * @remarks
 * The array branch is deliberately not {@link ExpressionSchema}: the inputs
 * are maplibre-yaml's own (KTD13), so the MapLibre operator walk would call
 * them unknown. The ramp's shape — input, interpolation, stops — is checked
 * in `parser/grid-checks.ts`, which words each mistake at the paint key.
 */
const GridRampSchema = z.union([ColorSchema, z.array(z.unknown())]);

/** A number from 0 to 1. */
const UnitIntervalSchema = z.number().min(0).max(1);

/**
 * The shared keys of a layer drawn by maplibre-yaml over a grid source
 * (`flow`, `field`): ordering, zoom range and visibility, but no
 * `source-layer`, `filter`, `classify`, `effect`, `interactive` or `legend`
 * — those describe features, and a grid has none. Written, they warn as
 * unknown keys.
 */
const GridLayerBaseSchema = BaseLayerPropertiesSchema.omit({
  "source-layer": true,
  filter: true,
  interactive: true,
  legend: true,
  effect: true,
  classify: true,
});

/**
 * Field layer: colours a scalar `grid` source (ml-nb1.3).
 *
 * @remarks
 * `field-color` is a colour ramp over `["field-value"]` — the grid's value
 * at each point — in the shape of `heatmap-color` over `["heatmap-density"]`.
 * Only `["linear"]` and `["exponential", base]` interpolation are supported.
 * maplibre-yaml draws the layer itself (a MapLibre custom layer), so the
 * paint object is closed: a MapLibre paint key warns as unknown.
 *
 * **Runtime floor:** maplibre-gl {@link FLOW_RUNTIME_FLOOR | 5.0.0} and
 * WebGL2; otherwise the layer is skipped with one warning.
 *
 * @example
 * ```yaml
 * - id: temperature
 *   type: field
 *   source:
 *     type: grid
 *     url: data/temperature.png
 *     encoding: scalar-r
 *     bounds: [-180, -90, 180, 90]
 *     range: [193, 328]
 *   paint:
 *     field-color:
 *       - interpolate
 *       - ["linear"]
 *       - ["field-value"]
 *       - 193
 *       - "#313695"
 *       - 328
 *       - "#a50026"
 *     field-opacity: 0.8
 * ```
 */
export const FieldLayerSchema = GridLayerBaseSchema.extend({
  type: z.literal("field").describe("Layer type: colours a scalar grid source"),
  paint: z
    .object({
      "field-color": GridRampSchema.optional().describe(
        'Colour ramp over ["field-value"]: ["interpolate", ["linear"] or ["exponential", base], ["field-value"], value, colour, ...], or one colour. Default: grey across the values'
      ),
      "field-opacity": UnitIntervalSchema.optional().describe("Layer opacity, 0 to 1. Default 1"),
    })
    .optional()
    .describe("Field paint properties"),
}).passthrough();

/** Inferred type for field layer. */
export type FieldLayer = z.infer<typeof FieldLayerSchema>;

/**
 * Flow layer: animates particles with fading trails over a vector `grid`
 * source (ml-nb1.3).
 *
 * @remarks
 * Particles move with the grid's two components (u east, v north). Every
 * knob is a value; `flow-color` is a colour, or a ramp over `["flow-speed"]`
 * (the particle's speed in the grid's units) with `["linear"]` or
 * `["exponential", base]` interpolation. maplibre-yaml draws the layer itself
 * (a MapLibre custom layer), so the paint object is closed.
 *
 * **Runtime floor:** maplibre-gl {@link FLOW_RUNTIME_FLOOR | 5.0.0} and
 * WebGL2; otherwise the layer is skipped with one warning.
 *
 * @example
 * ```yaml
 * - id: wind
 *   type: flow
 *   source:
 *     type: grid
 *     url: data/wind.png
 *     encoding: rg-uv
 *     bounds: [-180, -90, 180, 90]
 *     range: [-40, 40]
 *   paint:
 *     flow-count: 5000
 *     flow-trail: 0.9
 *     flow-color:
 *       - interpolate
 *       - ["linear"]
 *       - ["flow-speed"]
 *       - 0
 *       - "#ffffff"
 *       - 30
 *       - "#ff4000"
 * ```
 */
export const FlowLayerSchema = GridLayerBaseSchema.extend({
  type: z.literal("flow").describe("Layer type: animates particles over a vector grid source"),
  paint: z
    .object({
      "flow-count": z
        .number()
        .int()
        .min(1)
        .max(1_000_000)
        .optional()
        .describe("Number of particles, 1 to 1,000,000. Default 5000"),
      "flow-speed": z
        .number()
        .min(0)
        .optional()
        .describe("Multiplier on how fast particles move on screen; 0 holds them still. Default 1"),
      "flow-max-age": z
        .number()
        .positive()
        .optional()
        .describe("Seconds a particle lives before it respawns somewhere new. Default 3"),
      "flow-trail": UnitIntervalSchema.optional().describe(
        "The fraction of a trail's brightness that fades each second, 0 to 1: 0 never fades, 1 leaves no trail, 0.9 keeps 10% after one second. Default 0.9"
      ),
      "flow-color": GridRampSchema.optional().describe(
        'Particle colour, or a ramp over ["flow-speed"]: ["interpolate", ["linear"] or ["exponential", base], ["flow-speed"], speed, colour, ...]. Default "#ffffff"'
      ),
      "flow-size": z
        .number()
        .positive()
        .max(64)
        .optional()
        .describe("Particle width in pixels, up to 64. Default 1.5"),
      "flow-opacity": UnitIntervalSchema.optional().describe("Particle opacity, 0 to 1. Default 1"),
    })
    .optional()
    .describe("Flow paint properties"),
}).passthrough();

/** Inferred type for flow layer. */
export type FlowLayer = z.infer<typeof FlowLayerSchema>;

/**
 * 3D Tiles layer: draws a `3d-tiles` source's mesh (ml-3mwb.7.17).
 *
 * @remarks
 * Navara's layer type, since MapLibre has none. A registered 3D Tiles
 * renderer (`@maplibre-yaml/3d-tiles`) draws it as a MapLibre custom layer
 * under this layer's id, sharing MapLibre's depth with extrusions, under
 * labels placed after it. Without that package, below maplibre-gl
 * {@link TILES_RUNTIME_FLOOR | 5.24.0}, and in `mlym emit`, the layer's
 * `fallback:` renders instead, under the same id, with one notice.
 *
 * - `ground`: which height of the tileset (ellipsoidal metres) sits on the
 *   map's ground. `auto` (the default) is the lowest point of the
 *   tileset's root bounding volume. No geoid model.
 * - `paint`: `3d-tiles-opacity` (0 to 1) and `3d-tiles-color` (multiplied
 *   into the mesh's own colour). Closed: a MapLibre paint key warns.
 * - `fallback`: a MapLibre layer without `id`: what renders when the mesh
 *   cannot, and what `mlym emit` exports. It takes this layer's id,
 *   `before`, zoom range and visibility.
 *
 * No `filter`, `source-layer`, `interactive`, `legend` or `classify`: a
 * mesh has no features here. No `layout`: `visible:` is its visibility, as
 * on `flow` and `field` layers. Written, they warn as unknown keys.
 *
 * @example
 * ```yaml
 * - id: city
 *   type: 3d-tiles
 *   source: shinjuku
 *   ground: auto
 *   paint:
 *     3d-tiles-opacity: 1
 *   fallback:
 *     type: fill-extrusion
 *     source: buildings
 *     paint:
 *       fill-extrusion-color: "#bbb"
 *       fill-extrusion-height: 20
 * ```
 */
// The grid layers' base (no feature keys) with `effect:` back: an effect
// shades the mesh (the contract's "tiles" kind, plan 2026-12-29-001 U6).
export const TilesLayerSchema = GridLayerBaseSchema.extend({
  type: z.literal("3d-tiles").describe("Layer type: draws a 3d-tiles source's mesh"),
  effect: EffectConfigSchema.optional(),
  ground: z
    .union([z.literal("auto"), z.number()])
    .optional()
    .describe(
      "The tileset height (ellipsoidal metres) that sits on the map's ground, or auto (the root bounding volume's lowest point). Default auto"
    ),
  paint: z
    .object({
      "3d-tiles-opacity": UnitIntervalSchema.optional().describe("Mesh opacity, 0 to 1. Default 1"),
      "3d-tiles-color": ColorSchema.optional().describe('A colour multiplied into the mesh. Default "#ffffff"'),
    })
    .optional()
    .describe("3D Tiles paint properties"),
  fallback: z
    .record(z.unknown())
    .optional()
    .describe(
      "A MapLibre layer without id, drawn under this layer's id when the mesh is not (no 3D Tiles renderer on the page, an older maplibre-gl) and exported by mlym emit"
    ),
}).passthrough();

/** Inferred type for a 3D Tiles layer. */
export type TilesLayer = z.infer<typeof TilesLayerSchema>;

/**
 * Background layer for solid color backgrounds.
 *
 * @remarks
 * Renders a solid color or pattern as the map background.
 * Only one background layer is typically used per style.
 *
 * @example
 * ```yaml
 * - id: background
 *   type: background
 *   paint:
 *     background-color: "#f0f0f0"
 * ```
 *
 * @see {@link https://maplibre.org/maplibre-style-spec/layers/#background | MapLibre Background Layer}
 */
export const BackgroundLayerSchema = z
  .object({
    id: z.string().describe("Unique layer identifier"),
    type: z.literal("background").describe("Layer type"),
    paint: z
      .object({
        "background-color": ColorOrExpressionSchema.optional(),
        "background-pattern": z.union([z.string(), ExpressionSchema]).optional(),
        "background-opacity": NumberOrExpressionSchema.optional(),
      })
      .passthrough()
      .optional()
      .describe("Background paint properties"),
    layout: z
      .object({})
      .passthrough()
      .optional()
      .describe("Background layout properties"),
    metadata: z.record(z.any()).optional().describe("Custom metadata"),
  })
  .passthrough();

/** Inferred type for background layer. */
export type BackgroundLayer = z.infer<typeof BackgroundLayerSchema>;

/**
 * Union of all layer types.
 *
 * @remarks
 * Use the `type` field to determine which layer type is being used.
 *
 * @example
 * ```typescript
 * const layer: Layer = {
 *   id: 'my-layer',
 *   type: 'circle',
 *   source: { type: 'geojson', url: '...' },
 *   paint: { 'circle-radius': 8 }
 * };
 * ```
 */
// Annotated (TS7056): the tenth member (color-relief, U14) tipped the
// union's inferred type past the compiler's serialization limit. The
// annotation names each member by `typeof`, which serializes as a reference
// rather than an expansion — `Layer` stays exactly the inferred union.
type LayerUnionMembers = [
  typeof CircleLayerSchema,
  typeof LineLayerSchema,
  typeof FillLayerSchema,
  typeof SymbolLayerSchema,
  typeof RasterLayerSchema,
  typeof FillExtrusionLayerSchema,
  typeof HeatmapLayerSchema,
  typeof HillshadeLayerSchema,
  typeof ColorReliefLayerSchema,
  typeof BackgroundLayerSchema,
  typeof FlowLayerSchema,
  typeof FieldLayerSchema,
  typeof TilesLayerSchema,
];
export const LayerSchema: z.ZodDiscriminatedUnion<"type", LayerUnionMembers> =
  z.discriminatedUnion("type", [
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
  ]);

/** Inferred type for any layer. */
export type Layer = z.infer<typeof LayerSchema>;

/**
 * Layer reference by JSON pointer.
 *
 * @remarks
 * `{ $ref: "#/layers/name" }` names an entry of a top-level `layers:` record,
 * which no document has since `pages:` documents were removed (ml-cxo): a map
 * or story document's `layers:` is a list, so the reference resolves nowhere.
 * The branch stays in the schema on purpose. It lets a `- $ref:` entry reach
 * the source-refs check, which reports one worded error at the `$ref` line
 * instead of a generic union error. The emitted JSON schema marks it
 * `deprecated` (ml-3ik). A source `$ref` (`{ $ref: "#/sources/name" }`) still
 * resolves against the document's own `sources:`.
 */
export const LayerReferenceSchema = z
  .object({
    $ref: z
      .string()
      .describe(
        "Never resolves: no document has a layers: record. Write the layer " +
          "inline; reuse one with a YAML anchor (&name / *name)."
      ),
  })
  // The emitter marks this branch `deprecated` by these opening words
  // (scripts/emit-json-schema.ts, LAYER_REFERENCE_PREFIX). The browser build
  // strips schema descriptions (scripts/strip-describe.ts), so keep this a
  // string literal.
  .describe(
    "Layer reference: never resolves. A map or story document's layers: is a " +
      "list, so there is no #/layers/ record to point at. Write the layer " +
      "inline, and reuse one with a YAML anchor (&name / *name)."
  );

/** Inferred type for layer reference. */
export type LayerReference = z.infer<typeof LayerReferenceSchema>;

/**
 * Union of layer or layer reference.
 *
 * @remarks
 * Layers are written inline. The reference branch never resolves (see
 * {@link LayerReferenceSchema}); it is kept for its worded error.
 */
export const LayerOrReferenceSchema: z.ZodUnion<
  [typeof LayerSchema, typeof LayerReferenceSchema]
> = z.union([LayerSchema, LayerReferenceSchema]);

/** Inferred type for layer or reference. */
export type LayerOrReference = z.infer<typeof LayerOrReferenceSchema>;
