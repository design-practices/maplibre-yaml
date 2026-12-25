/**
 * @file The static layer's own expressions, evaluated off the main thread
 * @module @maplibre-yaml/effects/backends/extrusions
 *
 * @description
 * The effect draws the SAME buildings, at the SAME heights, as the static
 * layer it replaces — so it evaluates that layer's own `filter`,
 * `fill-extrusion-height` and `fill-extrusion-base` with MapLibre's
 * style-spec evaluator, never a hard-coded schema field (no
 * `render_height` assumptions: any source schema works).
 *
 * Zoom-dependent values follow MapLibre's composite-expression scheme
 * exactly: a tile at (overscaled) zoom `z` evaluates each feature at `z`
 * and `z + 1`, and the renderer interpolates between the two with
 * `interpolationFactor(mapZoom, z, z + 1)` clamped to [0, 1] — so a zoom
 * ramp in the static layer (Tangram's height exaggeration, say) animates
 * identically under the effect.
 *
 * Features are evaluated as MapLibre's buckets evaluate them: with the
 * tile's canonical id and the feature's geometry (so `within` and
 * `distance` work), and — for paint values and attribute bindings — with
 * the source's `promoteId` value as the feature's `id` (see
 * {@link evaluationFeature}).
 *
 * Runs in the mesh worker; also importable on the main thread (tests).
 */

import {
  normalizePropertyExpression,
  featureFilter,
  createExpression,
  Color,
  type StylePropertySpecification,
} from "@maplibre/maplibre-gl-style-spec";
import type { AttributeSlot } from "../shared/feature-table";

/** How a value changes with zoom, for the main thread's interpolation. */
export interface ZoomInterp {
  /** False for constant/data-only values: lo == hi, factor irrelevant. */
  zoomDependent: boolean;
  /** Absent for step-like (non-interpolated) expressions: factor 0. */
  type?:
    | { name: "linear" }
    | { name: "exponential"; base: number }
    | { name: "cubic-bezier"; controlPoints: [number, number, number, number] };
}

/** The tile a feature is evaluated in (MapLibre's canonical tile id). */
export interface CanonicalTile {
  z: number;
  x: number;
  y: number;
}

/** A compiled numeric paint property. */
export interface CompiledNumber {
  evaluate(zoom: number, feature: unknown, canonical?: CanonicalTile): number;
  interp: ZoomInterp;
}

/** MapLibre's tile geometry extent: `within`/`distance` read geometry in these units. */
const EVALUATION_EXTENT = 8192;

/**
 * A vector-tile feature as MapLibre's buckets hand it to the evaluator:
 * `type`, `properties`, `id` (the `promoteId` value when the source declares
 * one — MapLibre's `featureIndex.getId`, booleans as numbers), and its
 * geometry rescaled to MapLibre's 8192-unit extent, computed on first use.
 */
export function evaluationFeature(
  feature: { type: number; id?: number; properties: Record<string, unknown> },
  rings: () => ReadonlyArray<ReadonlyArray<{ x: number; y: number }>>,
  extent: number,
  promoteId?: string
): { type: number; id: unknown; properties: Record<string, unknown>; readonly geometry: Array<Array<{ x: number; y: number }>> } {
  let id: unknown = feature.id;
  if (promoteId) {
    id = feature.properties[promoteId];
    if (typeof id === "boolean") id = Number(id);
  }
  let geometry: Array<Array<{ x: number; y: number }>> | undefined;
  const scale = EVALUATION_EXTENT / extent;
  return {
    type: feature.type,
    id,
    properties: feature.properties,
    get geometry() {
      geometry ??= rings().map((ring) => ring.map((p) => ({ x: Math.round(p.x * scale), y: Math.round(p.y * scale) })));
      return geometry;
    },
  };
}

/** The style-spec property spec shared by fill-extrusion-height/-base. */
const EXTRUSION_SPEC = {
  type: "number",
  default: 0,
  minimum: 0,
  units: "meters",
  "property-type": "data-driven",
  expression: { interpolated: true, parameters: ["zoom", "feature", "feature-state"] },
  transition: true,
} as unknown as StylePropertySpecification;

/**
 * Compile `fill-extrusion-height` / `-base` (authored value, possibly
 * undefined → the spec default 0).
 *
 * @throws with the style-spec's own message when the expression is invalid.
 */
export function compileExtrusionValue(value: unknown, rootKey: string): CompiledNumber {
  return compileNumberProperty(value, rootKey, EXTRUSION_SPEC, 0);
}

/**
 * Compile a numeric paint or layout property against its style-spec
 * property spec (the line backend: `line-width`, `line-blur`,
 * `line-miter-limit`…). An absent value is the spec default `fallback`.
 *
 * @throws with the style-spec's own message when the expression is invalid.
 */
export function compileNumberProperty(
  value: unknown,
  rootKey: string,
  spec: StylePropertySpecification,
  fallback: number
): CompiledNumber {
  if (value === undefined || value === null) {
    return { evaluate: () => fallback, interp: { zoomDependent: false } };
  }
  const expr = normalizePropertyExpression(
    value as never,
    rootKey,
    spec
  ) as unknown as {
    kind: string;
    interpolationType?: { name: string; base?: number; controlPoints?: number[] } | null;
    evaluate(globals: { zoom: number }, feature?: unknown, featureState?: unknown, canonical?: CanonicalTile): unknown;
  };
  const zoomDependent = expr.kind === "camera" || expr.kind === "composite";
  let type: ZoomInterp["type"];
  const it = expr.interpolationType;
  if (zoomDependent && it) {
    if (it.name === "exponential") type = { name: "exponential", base: it.base ?? 1 };
    else if (it.name === "cubic-bezier" && it.controlPoints?.length === 4)
      type = { name: "cubic-bezier", controlPoints: it.controlPoints as [number, number, number, number] };
    else type = { name: "linear" };
  }
  return {
    evaluate(zoom, feature, canonical) {
      const v = Number(expr.evaluate({ zoom }, feature, undefined, canonical));
      return Number.isFinite(v) ? v : fallback;
    },
    interp: { zoomDependent, ...(type ? { type } : {}) },
  };
}

/**
 * Compile an enum layout property (`line-join`, `line-cap`); evaluates to
 * one of `values`, the spec default `fallback` for anything else.
 *
 * @throws with the style-spec's own message when the expression is invalid.
 */
export function compileEnumProperty<T extends string>(
  value: unknown,
  rootKey: string,
  values: readonly T[],
  fallback: T,
  dataDriven: boolean
): (zoom: number, feature: unknown, canonical?: CanonicalTile) => T {
  if (value === undefined || value === null) return () => fallback;
  const spec = {
    type: "enum",
    values: Object.fromEntries(values.map((v) => [v, {}])),
    default: fallback,
    "property-type": dataDriven ? "data-driven" : "data-constant",
    expression: { interpolated: false, parameters: dataDriven ? ["zoom", "feature"] : ["zoom"] },
  } as unknown as StylePropertySpecification;
  const expr = normalizePropertyExpression(value as never, rootKey, spec) as unknown as {
    evaluate(globals: { zoom: number }, feature?: unknown, featureState?: unknown, canonical?: CanonicalTile): unknown;
  };
  return (zoom, feature, canonical) => {
    const v = expr.evaluate({ zoom }, feature, undefined, canonical);
    return (values as readonly unknown[]).includes(v) ? (v as T) : fallback;
  };
}

/** Compile the static layer's filter (absent = every feature passes). */
export function compileFilter(
  filter: unknown,
  rootKey: string
): (zoom: number, feature: unknown, canonical?: CanonicalTile) => boolean {
  if (filter === undefined || filter === null) return () => true;
  const compiled = featureFilter(filter as never, rootKey);
  return (zoom, feature, canonical) => compiled.filter({ zoom } as never, feature as never, canonical as never);
}

/** One attribute binding, compiled: its channel values for a feature, or null (absent). */
export interface CompiledAttribute {
  slot: AttributeSlot;
  evaluate(zoom: number, feature: unknown, canonical?: CanonicalTile): number[] | null;
}

/**
 * Compile an attribute binding (R5): any style-spec expression, or a
 * literal. The result is coerced by the attribute's type: a number, any
 * style-spec colour (straight RGBA), or one of a category's declared values
 * (its index; matched strictly, so `1` and `"1"` are different values). A
 * value that doesn't coerce, null, or an evaluation error reads as absent.
 *
 * @throws with the style-spec's message when the binding doesn't compile.
 */
export function compileAttribute(slot: AttributeSlot, binding: unknown, rootKey: string): CompiledAttribute {
  const parsed = createExpression(binding as never, rootKey);
  if (parsed.result !== "success") {
    throw new Error((parsed.value as Array<{ message: string }>).map((e) => e.message).join("; "));
  }
  const expr = parsed.value as unknown as {
    evaluate(globals: { zoom: number }, feature?: unknown, featureState?: unknown, canonical?: CanonicalTile): unknown;
  };
  const coerce = (v: unknown): number[] | null => {
    if (v === null || v === undefined) return null;
    if (slot.type === "number") {
      const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
      return Number.isFinite(n) ? [n] : null;
    }
    if (slot.type === "category") {
      const i = slot.values!.indexOf(v as string | number | boolean);
      return i >= 0 ? [i] : null;
    }
    const c = v instanceof Color ? v : typeof v === "string" ? Color.parse(v) : undefined;
    if (!c) return null;
    // style-spec colours are premultiplied; attributes hand out straight RGBA
    const a = c.a;
    return a > 0 ? [c.r / a, c.g / a, c.b / a, a] : [0, 0, 0, 0];
  };
  return {
    slot,
    evaluate(zoom, feature, canonical) {
      try {
        return coerce(expr.evaluate({ zoom }, feature, undefined, canonical));
      } catch {
        return null;
      }
    },
  };
}
