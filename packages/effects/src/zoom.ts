/**
 * @file Screen-pass params that follow the zoom (ml-5ya9)
 * @module @maplibre-yaml/effects
 *
 * @description
 * A numeric screen-pass param (bloom's `intensity`, vignette's `strength`,
 * pixelate's `size`…) takes a number or a MapLibre zoom expression — the
 * same two forms a style's zoom functions use:
 *
 * ```yaml
 * size: ["interpolate", ["linear"], ["zoom"], 12, 1, 13, 2]
 * size: ["interpolate", ["exponential", 2], ["zoom"], 12, 1, 16, 8]
 * size: ["step", ["zoom"], 1, 13, 2]
 * ```
 *
 * The expression is evaluated once per frame, at the map's zoom, exactly as
 * MapLibre evaluates it (clamped outside the stops; `exponential`'s factor
 * is the style spec's `exponentialInterpolation`). Only `["zoom"]` can drive
 * a param: a pass runs over the whole frame, so there is no feature to read.
 *
 * This is a small evaluator for exactly these forms rather than the style
 * spec's `createExpression`: validation runs at parse time, in the main
 * bundle, where the style spec's evaluator would weigh more than everything
 * else in it (it runs only inside the mesh worker). The unit tests hold it to
 * `createExpression`'s own results.
 *
 * Params are found by their schema: a key whose schema is a `z.number()`
 * (through `.default()`, `.optional()`, `.nullable()` and refinements) takes
 * an expression. Any other key keeps its schema as written.
 *
 * @experimental
 */

import type { ZodType, ZodTypeDef } from "zod/v3";

/** A validation problem, at a path relative to the param. */
export interface ZoomIssue {
  path: (string | number)[];
  message: string;
}

/** A compiled zoom expression. @experimental */
export interface ZoomNumber {
  /** The value at `zoom`. */
  evaluate(zoom: number): number;
  /** Every output value, with its index in the expression (for range checks). */
  readonly outputs: ReadonlyArray<{ index: number; value: number }>;
}

const FORMS =
  '["interpolate", ["linear"], ["zoom"], z0, v0, z1, v1, …], ' +
  '["interpolate", ["exponential", base], ["zoom"], …] or ["step", ["zoom"], v0, z1, v1, …]';

/** True for a value written as an expression: an array whose first item is an operator name. */
export function looksLikeExpression(value: unknown): value is unknown[] {
  return Array.isArray(value) && typeof value[0] === "string" && /^[a-z][a-z0-9-]*$/i.test(value[0]);
}

const isZoom = (v: unknown) => Array.isArray(v) && v.length === 1 && v[0] === "zoom";
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** MapLibre's `exponentialInterpolation` (style spec, interpolate.ts). */
function factor(base: number, input: number, lower: number, upper: number): number {
  const difference = upper - lower;
  const progress = input - lower;
  if (difference === 0) return 0;
  if (base === 1) return progress / difference;
  return (Math.pow(base, progress) - 1) / (Math.pow(base, difference) - 1);
}

/** The index of the last stop ≤ input (stops ascending, input inside them). */
function stopAtOrBelow(stops: readonly number[], input: number): number {
  let i = 0;
  while (i + 1 < stops.length && stops[i + 1]! <= input) i++;
  return i;
}

/**
 * Compile a zoom expression for a numeric param, or say what is wrong with
 * it (paths index into the expression).
 *
 * @experimental
 */
export function compileZoomNumber(value: unknown[]): { value: ZoomNumber; issues?: undefined } | { value?: undefined; issues: ZoomIssue[] } {
  const fail = (message: string, ...path: number[]) => ({ issues: [{ path, message }] });
  const op = value[0];
  if (op !== "interpolate" && op !== "step") {
    return fail(
      `"${String(op)}" can't drive a screen-pass param: a number param takes a number or a zoom expression, ${FORMS}.`,
      0
    );
  }
  // MapLibre's own argument checks, in its words.
  if (value.length - 1 < 4) return fail(`Expected at least 4 arguments, but found only ${value.length - 1}.`);
  if ((value.length - 1) % 2 !== 0) return fail("Expected an even number of arguments.");

  let base = 1;
  const inputAt = op === "interpolate" ? 2 : 1;
  if (op === "interpolate") {
    const interp = value[1];
    if (!Array.isArray(interp) || interp.length === 0) return fail("Expected an interpolation type expression.", 1);
    if (interp[0] === "linear") {
      if (interp.length !== 1) return fail('["linear"] takes no arguments.', 1);
    } else if (interp[0] === "exponential") {
      if (!num(interp[1]) || interp.length !== 2) return fail("Exponential interpolation requires a numeric base.", 1, 1);
      base = interp[1];
    } else if (interp[0] === "cubic-bezier") {
      return fail('"cubic-bezier" interpolation is not supported for screen-pass params: use ["linear"] or ["exponential", base].', 1, 0);
    } else {
      return fail(`Unknown interpolation type ${String(interp[0])}: use ["linear"] or ["exponential", base].`, 1, 0);
    }
  }
  if (!isZoom(value[inputAt])) {
    return fail(
      `only ["zoom"] can drive a screen-pass param (it is evaluated once per frame, over the whole frame), ` +
        `not ${JSON.stringify(value[inputAt])}.`,
      inputAt
    );
  }

  // interpolate: [op, interp, ["zoom"], z0, v0, z1, v1, …]; step: [op, ["zoom"], v0, z1, v1, …].
  // Either way the input/output pairs start at index 3.
  const stops: number[] = [];
  const outs: Array<{ index: number; value: number }> = [];
  const output = (at: number) => {
    const out = value[at];
    if (!num(out)) return `expected a number here (an output of the zoom expression), not ${JSON.stringify(out)}.`;
    outs.push({ index: at, value: out });
    return null;
  };
  if (op === "step") {
    const bad = output(2);
    if (bad) return fail(bad, 2);
    stops.push(-Infinity);
  }
  for (let i = 3; i < value.length; i += 2) {
    const label = value[i];
    if (!num(label)) {
      return fail(
        `Input/output pairs for "${op}" expressions must be defined using literal numeric values (not computed expressions) for the input values.`,
        i
      );
    }
    if (stops.length && stops[stops.length - 1]! >= label) {
      return fail(`Input/output pairs for "${op}" expressions must be arranged with input values in strictly ascending order.`, i);
    }
    stops.push(label);
    const bad = output(i + 1);
    if (bad) return fail(bad, i + 1);
  }

  const values = outs.map((o) => o.value);
  const evaluate =
    op === "step"
      ? (zoom: number) => {
          if (values.length === 1 || zoom <= stops[0]!) return values[0]!;
          if (zoom >= stops[stops.length - 1]!) return values[values.length - 1]!;
          return values[stopAtOrBelow(stops, zoom)]!;
        }
      : (zoom: number) => {
          if (values.length === 1 || zoom <= stops[0]!) return values[0]!;
          if (zoom >= stops[stops.length - 1]!) return values[values.length - 1]!;
          const k = stopAtOrBelow(stops, zoom);
          const t = factor(base, zoom, stops[k]!, stops[k + 1]!);
          return values[k]! + t * (values[k + 1]! - values[k]!);
        };
  return { value: { evaluate, outputs: outs } };
}

// --- params ------------------------------------------------------------------

type AnyZod = ZodType<unknown, ZodTypeDef, unknown>;
interface Def {
  typeName?: string;
  innerType?: AnyZod;
  schema?: AnyZod;
  shape?: () => Record<string, AnyZod>;
}
const def = (s: unknown): Def => ((s as { _def?: Def })?._def ?? {}) as Def;

/** The number schema under `.default()`, `.optional()`, `.nullable()` and refinements, or null. */
function numberSchema(schema: AnyZod | undefined): AnyZod | null {
  let s = schema;
  for (let n = 0; s && n < 8; n++) {
    const d = def(s);
    if (d.typeName === "ZodNumber") return s;
    if (d.typeName === "ZodDefault" || d.typeName === "ZodOptional" || d.typeName === "ZodNullable") s = d.innerType;
    else if (d.typeName === "ZodEffects") s = d.schema;
    else return null;
  }
  return null;
}

/** The object shape of a params schema (through refinements), or null. */
function shapeOf(schema: AnyZod): Record<string, AnyZod> | null {
  let s: AnyZod | undefined = schema;
  for (let n = 0; s && n < 8; n++) {
    const d = def(s);
    if (d.typeName === "ZodObject") return d.shape?.() ?? null;
    if (d.typeName === "ZodEffects") s = d.schema;
    else return null;
  }
  return null;
}

/**
 * A pass's params with their zoom expressions: {@link at} parses them at a
 * zoom (with the schema, so defaults and refinements apply as for numbers).
 *
 * @experimental
 */
export interface ZoomParams<P> {
  /** True when some param follows the zoom. */
  readonly dynamic: boolean;
  /** The params at `zoom` (cached for the last zoom asked). @throws as the schema's `parse` */
  at(zoom: number): P;
}

/**
 * Validate a pass's raw params, zoom expressions included. Issues carry the
 * param's path (`["size", 4]` points at an expression's output).
 *
 * @experimental
 */
export function checkZoomParams(schema: AnyZod, raw: Record<string, unknown>): ZoomIssue[] {
  const issues: ZoomIssue[] = [];
  const shape = shapeOf(schema);
  const substituted: Record<string, unknown> = { ...raw };
  for (const [key, value] of Object.entries(raw)) {
    if (!looksLikeExpression(value)) continue;
    const numeric = shape ? numberSchema(shape[key]) : null;
    if (!numeric) {
      if (shape && key in shape && (value[0] === "interpolate" || value[0] === "step")) {
        issues.push({ path: [key], message: `only number params can follow the zoom; "${key}" is not a number param.` });
        delete substituted[key];
      }
      continue; // the schema says what is wrong
    }
    const compiled = compileZoomNumber(value);
    if (compiled.issues) {
      for (const issue of compiled.issues) issues.push({ path: [key, ...issue.path], message: issue.message });
      delete substituted[key];
      continue;
    }
    let ok = true;
    for (const out of compiled.value.outputs) {
      const r = numeric.safeParse(out.value);
      if (r.success) continue;
      ok = false;
      for (const i of r.error.issues) issues.push({ path: [key, out.index, ...i.path], message: i.message });
    }
    if (ok) substituted[key] = compiled.value.outputs[0]!.value;
    else delete substituted[key];
  }
  // The rest of the params as the schema has them (an expression stands in as its first output).
  const result = schema.safeParse(substituted);
  if (!result.success) {
    for (const i of result.error.issues) {
      if (typeof i.path[0] === "string" && looksLikeExpression(raw[i.path[0]]) && !(i.path[0] in substituted)) continue;
      issues.push({ path: i.path, message: i.message });
    }
  }
  return issues;
}

/**
 * Prepare a pass's raw params for per-frame use. Call after
 * {@link checkZoomParams} found nothing.
 *
 * @throws as the schema's `parse` when the params are invalid
 * @experimental
 */
export function zoomParams<P>(schema: ZodType<P, ZodTypeDef, unknown>, raw: Record<string, unknown>): ZoomParams<P> {
  const shape = shapeOf(schema as AnyZod);
  const exprs: Array<[string, ZoomNumber]> = [];
  for (const [key, value] of Object.entries(raw)) {
    if (!looksLikeExpression(value) || !shape || !numberSchema(shape[key])) continue;
    const compiled = compileZoomNumber(value);
    if (compiled.issues) {
      const i = compiled.issues[0]!;
      throw new Error(`${[key, ...i.path].join(".")}: ${i.message}`);
    }
    exprs.push([key, compiled.value]);
  }
  if (!exprs.length) {
    const fixed = schema.parse(raw);
    return { dynamic: false, at: () => fixed };
  }
  let lastZoom = NaN;
  let last: P | undefined;
  const at = (zoom: number): P => {
    if (zoom === lastZoom && last !== undefined) return last;
    const values: Record<string, unknown> = { ...raw };
    for (const [key, expr] of exprs) values[key] = expr.evaluate(zoom);
    last = schema.parse(values);
    lastZoom = zoom;
    return last;
  };
  at(0); // throws now for params the schema refuses
  return { dynamic: true, at };
}
