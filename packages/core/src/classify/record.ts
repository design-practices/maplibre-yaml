/**
 * @file A classify record as the renderer reads it: the light half of `classify:`
 * @module @maplibre-yaml/core/classify/record
 *
 * @description
 * What every map reads about `classify:` whether or not a document uses it:
 * the layer `metadata` key the compiled record rides under, the record's
 * shape, and whether a layer list asks for an automatic legend. Pure and
 * small, so the CDN entry carries it; the compiler, palettes, checks and
 * the live runtime are the `classify` chunk (ml-7qa.5 U2), which a map
 * whose layers carry no record never loads. `./compile` re-exports all of it.
 */

import type { ClassifyMethod } from "./breaks";
import type { NumberFormatOptions } from "../i18n/number-format";
import { METADATA_KEY_CLASSIFY } from "../brand";

/** The layer `metadata` key the compiled classify block is recorded under (`brand.ts`). */
export const CLASSIFY_METADATA_KEY = METADATA_KEY_CLASSIFY;

/** One category of a categorical record. */
export interface ClassifyCategory {
  /** The value as `to-string` reads it (`1`, `true`, `residential`). */
  value: string;
  color: string;
}

/** Facts one pass over the data established (absent for tiled sources). */
export interface ClassifyStats {
  /** Features read. */
  count: number;
  /** Features with no data (null, missing, empty, non-numeric). */
  noData: number;
  /** Smallest and largest numeric value (numeric classify). */
  min?: number;
  max?: number;
  /** Features whose category is not listed (categorical classify). */
  other?: number;
}

/**
 * A resolved `classify:` block — what the compiled expression means.
 *
 * @remarks
 * Recorded in the emitted style as `layer.metadata["maplibre-yaml:classify"]`.
 * Plain JSON: colours are hex, the palette name is canonical, `breaks` are
 * the thresholds actually drawn (computed ones included).
 */
export interface ClassifyRecord {
  field: string;
  /** Numeric: the field is divided by this property (a rate). */
  normalize?: string;
  /** Numeric: the rate is multiplied by this (per 100,000 …). */
  multiply?: number;
  kind: "numeric" | "categorical";
  /** The colour property the classes drive; absent when only `radius` is classified. */
  property?: string;
  /** Numeric: computed-break method, and the class count it was asked for. */
  method?: ClassifyMethod;
  classes?: number;
  /** Numeric: `step` thresholds. Absent while a `method:` waits for its data. */
  breaks?: number[];
  /** Numeric: one colour per class. */
  colors?: string[];
  /** The palette the colours came from (named, or the default). */
  palette?: string;
  reverse?: boolean;
  /** Numeric, circle layers: one `circle-radius` per class. */
  radius?: number[];
  /** Categorical: the listed values and their colours. */
  categories?: ClassifyCategory[];
  /** Categorical: colour for unlisted values, or `"hide"`. */
  other?: string;
  /** Colour for no-data features, or `"hide"`. */
  noData: string;
  /** Legend number format. */
  format?: NumberFormatOptions;
  /** What the data showed, when it was read (GeoJSON sources). */
  stats?: ClassifyStats;
}

/** Whether a record still waits for its data to compute breaks. */
export function isPending(record: ClassifyRecord): boolean {
  return record.kind === "numeric" && record.breaks === undefined;
}

/**
 * Whether any layer is classified — compiled (metadata record) or still a raw
 * `classify:` block (a story's own `layers:`) — and in the legend: a layer
 * with `legend: false` asks for no legend lines.
 */
export function hasClassifiedLayer(layers: readonly unknown[] | undefined): boolean {
  return (layers ?? []).some(
    (layer) =>
      layer !== null &&
      typeof layer === "object" &&
      (layer as Record<string, unknown>)["legend"] !== false &&
      (classifyRecordOf(layer) !== undefined ||
        typeof (layer as Record<string, unknown>)["classify"] === "object")
  );
}

/** Whether any layer has a legend entry of its own (`legend: { label, color }`). */
export function hasLayerLegendEntry(layers: readonly unknown[] | undefined): boolean {
  return (layers ?? []).some((layer) => {
    if (layer === null || typeof layer !== "object") return false;
    const entry = (layer as Record<string, unknown>)["legend"];
    return entry !== null && typeof entry === "object";
  });
}

/**
 * Whether a map without a `legend:` block gets one anyway (0.9): a layer is
 * classified (a thematic map without its key is not readable), or a layer
 * wrote its own legend entry — which, without a block, used to show nowhere.
 */
export function wantsAutomaticLegend(layers: readonly unknown[] | undefined): boolean {
  return hasClassifiedLayer(layers) || hasLayerLegendEntry(layers);
}

/**
 * The legend a map builds (0.9): the authored `legend:` block; else, when a
 * layer is classified or has its own legend entry, an automatic one with the
 * schema's defaults; `legend: false` — none.
 */
export function effectiveLegend<T extends object>(
  legend: T | false | undefined,
  layers: readonly unknown[] | undefined,
  automatic: T
): T | undefined {
  if (legend === false) return undefined;
  if (legend !== undefined) return legend;
  return wantsAutomaticLegend(layers) ? automatic : undefined;
}

/** The record a layer (spec or renderer layer) carries in its metadata, if any. */
export function classifyRecordOf(layer: unknown): ClassifyRecord | undefined {
  if (!layer || typeof layer !== "object") return undefined;
  const metadata = (layer as Record<string, unknown>)["metadata"];
  if (!metadata || typeof metadata !== "object") return undefined;
  const record = (metadata as Record<string, unknown>)[CLASSIFY_METADATA_KEY];
  if (!record || typeof record !== "object") return undefined;
  const r = record as ClassifyRecord;
  return typeof r.field === "string" && (r.kind === "numeric" || r.kind === "categorical")
    ? r
    : undefined;
}
