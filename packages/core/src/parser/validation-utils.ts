/**
 * @file Validation ergonomics utilities for the YAML parser
 * @module @maplibre-yaml/core/parser/validation-utils
 *
 * @description
 * Shared helpers that make validation errors and warnings actionable:
 *
 * - **Line/column mapping**: turn a Zod issue `path` (or an unknown key) into a
 *   source `{ line, column }` using the `yaml` document node ranges + a
 *   `LineCounter`.
 * - **Did-you-mean suggestions**: a small hand-rolled Levenshtein (no new
 *   dependency) powers nearest-match hints for unknown layer/source types,
 *   typo'd object keys, and unknown expression operators.
 * - **Warn-first strict checking**: {@link collectWarnings} walks a parsed value
 *   in parallel with its Zod schema and emits {@link ValidationWarning}s for
 *   unknown keys (with `x-*` always exempt), deprecated legacy refresh fields,
 *   and bounded expression-operator mistakes — without turning any of them into
 *   hard validation errors.
 */

import { z } from "zod/v3";
import type { Document, LineCounter } from "yaml";
import { isMap } from "yaml";
import { ExpressionSchema } from "../schemas/base.schema";
import { GeoJSONSchema } from "../schemas/geojson.schema";
import { SPEC_PAINT_KEYS, SPEC_LAYOUT_KEYS, SPEC_EXPRESSION_OPERATORS, SPEC_ZERO_ARG_OPERATORS } from "./spec-keys.generated";
import { getEffectsHost, type EffectBlock } from "../effects-host";
import { suggest, spellingVariantOf } from "../utils/suggest";
import { formatTypeMessage } from "./format-messages";

/**
 * A non-fatal validation finding surfaced alongside errors.
 *
 * @property path - Dotted JSON path to the offending value (e.g. `layers.0.paint.circle-radis`)
 * @property message - Human-readable description
 * @property line - 1-based source line, when it can be resolved
 * @property column - 1-based source column, when it can be resolved
 * @property suggestion - Nearest valid alternative, when one is close enough
 */
export interface ValidationWarning {
  path: string;
  message: string;
  line?: number;
  column?: number;
  suggestion?: string;
  /**
   * Marks a warning about a field that is accepted today but scheduled for
   * removal.
   *
   * @remarks
   * A distinct class because it is exempt from strict promotion: `mlym
   * validate` turns warnings into errors under CI, and without this exemption
   * a newly-deprecated field would hard-fail every existing user's build the
   * moment they upgrade. `--strict-deprecations` opts back in. Absent on
   * unknown-key and expression warnings, which promote as before.
   *
   * `note`: not a problem at all — how a valid value is read (a basemap
   * string naming a `.pmtiles` file is the Protomaps shorthand). Never
   * promoted.
   */
  kind?: "deprecation" | "unimplemented" | "note";
  /**
   * Also shown on the page, in the map's "part of this map didn't load"
   * notice, not only the console: the document is valid but part of it
   * silently does nothing (a root key nested under `config:`, a chapter
   * naming a layer the document doesn't have). ml-aot.48 / ml-aot.51.
   */
  onPage?: boolean;
}

/**
 * The path to show a reader in front of a message, or `""` for none.
 *
 * @remarks
 * Chapter problems are worded from the author's side: `Chapter 4
 * ("brooklyn-bridge") is missing center: …`, counted from 1. Their `path`
 * stays the 0-based `chapters.3.center` for tools (JSON/SARIF output, editor
 * integrations), but printing it in front of the message read as two
 * different chapters (ml-aot.62). Show the path for everything else.
 */
export function displayPath(problem: { path?: string; message: string }): string {
  if (!problem.path) return "";
  const chapter = /^chapters\.(\d+)(?:\.|$)/.exec(problem.path);
  if (chapter && problem.message.startsWith(`Chapter ${Number(chapter[1]) + 1}`)) return "";
  return problem.path;
}

/** Valid MapLibre layer `type` values, in the order surfaced to users. */
export const LAYER_TYPES = [
  "circle",
  "line",
  "fill",
  "symbol",
  "raster",
  "fill-extrusion",
  "heatmap",
  "hillshade",
  "color-relief",
  "background",
  "flow",
  "field",
] as const;

/** Valid source `type` values, in the order surfaced to users. */
export const SOURCE_TYPES = [
  "geojson",
  "vector",
  "raster",
  "raster-dem",
  "image",
  "video",
  "grid",
] as const;

/** Valid top-level block `type` values for the block dispatcher. */
export const BLOCK_TYPES = ["map", "scrollytelling"] as const;

/**
 * The one error a multi-page `pages:` document gets (removed in 0.11, ml-cxo):
 * what to write instead, and who composes pages now. Also appended to the
 * unknown-key warning for a stray `pages:` on a map or story block.
 */
export const MULTI_PAGE_MESSAGE =
  "Multi-page documents (pages:) are not supported: write one document per page " +
  "(type: map or type: scrollytelling); Astro and the web component compose pages.";

/**
 * Known MapLibre expression operators.
 *
 * @remarks
 * Bounded on purpose — full expression type-checking is MapLibre's job. This
 * list only powers first-element (operator) validation with did-you-mean.
 * Generated from the style spec's expression registry
 * (spec-keys.generated.ts): a hand-written list lagged MapLibre, and
 * operators it gained (`split`, `join`, `elevation`, `semiliteral`) warned as
 * unknown — which `mlym validate` promotes to errors under CI. Plus the
 * legacy filter operators, which MapLibre still accepts in `filter` but which
 * the expression registry doesn't list.
 * @see {@link https://maplibre.org/maplibre-style-spec/expressions/}
 */
export const EXPRESSION_OPERATORS: ReadonlySet<string> = new Set<string>([
  ...SPEC_EXPRESSION_OPERATORS,
  "!in", "!has", "none",
]);

/**
 * Operators that are legitimately used with zero operands.
 *
 * @remarks
 * Any other *known* operator invoked as a one-element array (just the operator,
 * no operands) is flagged as a probable arity-zero mistake.
 */
export const ZERO_ARG_OPERATORS: ReadonlySet<string> = new Set<string>([
  // From the spec (operators with a zero-argument overload, e.g. "elevation")
  ...SPEC_ZERO_ARG_OPERATORS,
  // Kept from the earlier hand list so nothing newly warns.
  "resolved-locale",
]);

// The did-you-mean primitives live in utils/suggest so the schemas can use
// them without importing this module (which imports the schemas).
export { levenshtein, suggest } from "../utils/suggest";

/**
 * Build the canonical "unknown type" message for a layer or source.
 *
 * @remarks
 * These strings are product surface and are snapshot-tested; keep changes
 * intentional.
 */
export function unknownTypeMessage(
  kind: "layer" | "source",
  received: unknown,
  validTypes: readonly string[]
): string {
  // `type: pmtiles` (and fgb, parquet, cog, mbtiles …): a file format, not a
  // source type — give the fix instead of a did-you-mean (ml-cnv).
  if (kind === "source") {
    const formatFix = formatTypeMessage(received);
    if (formatFix) return formatFix;
  }
  const value =
    typeof received === "string" ? received : JSON.stringify(received);
  const hint =
    typeof received === "string"
      ? suggest(received, validTypes as string[])
      : undefined;
  return (
    `Unknown ${kind} type "${value}". ` +
    `Valid types: ${validTypes.join(", ")}.` +
    (hint ? ` Did you mean "${hint}"?` : "")
  );
}

/**
 * Read the value at a JSON path from an already-parsed value (tolerant of
 * missing intermediate nodes).
 */
export function valueAtPath(
  root: unknown,
  path: (string | number)[]
): unknown {
  let current: any = root;
  for (const segment of path) {
    if (current == null || typeof current !== "object") return undefined;
    current = current[segment];
  }
  return current;
}

/**
 * Classify a discriminated-union option list as the layer or source vocabulary.
 */
export function typeKindForOptions(
  options: unknown[]
): "layer" | "source" | "other" {
  const set = new Set(options.map((o) => String(o)));
  if (
    set.size === LAYER_TYPES.length &&
    LAYER_TYPES.every((t) => set.has(t))
  ) {
    return "layer";
  }
  if (
    set.size === SOURCE_TYPES.length &&
    SOURCE_TYPES.every((t) => set.has(t))
  ) {
    return "source";
  }
  return "other";
}

// ---------------------------------------------------------------------------
// Position mapping
// ---------------------------------------------------------------------------

/** A resolved 1-based source position. */
export interface SourcePosition {
  line: number;
  column: number;
}

/**
 * Positions from the text a value was read from, when that text was not
 * YAML (a TOML document, KTD5). The value is validated as a YAML document
 * built from it; this answers for the text the author wrote instead.
 */
export interface PositionIndex {
  /** Where the value at `path` starts, else its nearest ancestor that was written. */
  valueAt(path: readonly (string | number)[]): SourcePosition | undefined;
  /** Where the key at the end of `path` is written, if it is. */
  keyAt(path: readonly (string | number)[]): SourcePosition | undefined;
}

/** Synthetic YAML documents → the index of the text their value came from. */
const indexed = new WeakMap<Document, PositionIndex>();

/**
 * Answer positions in `doc` from `index`: every position helper below, and
 * so every check, reports the original text's lines and columns.
 *
 * @internal
 */
export function registerPositions(doc: Document, index: PositionIndex): void {
  indexed.set(doc, index);
}

/**
 * Resolve the source position of the value at `path`.
 *
 * @remarks
 * Falls back to progressively shorter parent paths when the exact node is
 * missing (e.g. Zod errors that report a *missing* key point at a node that
 * does not exist — we then anchor on the containing node).
 */
export function positionForPath(
  doc: Document,
  lineCounter: LineCounter,
  path: (string | number)[]
): SourcePosition | undefined {
  const index = indexed.get(doc);
  if (index) return index.valueAt(path);
  let current = [...path];
  while (current.length > 0) {
    const node: any = doc.getIn(current, true);
    if (node && Array.isArray(node.range)) {
      const { line, col } = lineCounter.linePos(node.range[0]);
      return { line, column: col };
    }
    current = current.slice(0, -1);
  }
  // Fall back to the document root (e.g. a missing top-level key).
  const root: any = doc.contents;
  if (root && Array.isArray(root.range)) {
    const { line, col } = lineCounter.linePos(root.range[0]);
    return { line, column: col };
  }
  return undefined;
}

/**
 * Resolve the source position of the *key* `key` inside the object at
 * `objectPath` (points at the key token itself, not its value).
 */
export function positionForKey(
  doc: Document,
  lineCounter: LineCounter,
  objectPath: (string | number)[],
  key: string
): SourcePosition | undefined {
  const index = indexed.get(doc);
  if (index) return index.keyAt([...objectPath, key]) ?? index.valueAt([...objectPath, key]);
  const parent: any =
    objectPath.length === 0 ? doc.contents : doc.getIn(objectPath, true);
  if (isMap(parent)) {
    const pair = parent.items.find((p: any) => {
      const k = p.key;
      const kv = k && typeof k === "object" && "value" in k ? k.value : k;
      return kv === key;
    });
    if (pair && (pair as any).key && Array.isArray((pair as any).key.range)) {
      const { line, col } = lineCounter.linePos((pair as any).key.range[0]);
      return { line, column: col };
    }
  }
  return positionForPath(doc, lineCounter, [...objectPath, key]);
}

// ---------------------------------------------------------------------------
// Schema-aware warning collection
// ---------------------------------------------------------------------------

interface WalkContext {
  doc: Document;
  lineCounter: LineCounter;
  warnings: ValidationWarning[];
  /** The whole document being walked, for rules that depend on its kind. */
  root: unknown;
}

/**
 * Schemas whose unknown keys are intentional (open MapLibre passthrough) and
 * therefore must not produce unknown-key warnings.
 *
 * @remarks
 * The map `config` block passes arbitrary MapLibre `MapOptions` through by
 * design, so flagging unlisted-but-valid options there would be noise. Authored
 * styling objects (layers, paint, layout, sources, ...) are *not* in this set —
 * that is exactly where typo protection is wanted.
 */
const OPEN_SCHEMAS = new WeakSet<object>();

/**
 * Register a schema as an intentional open-passthrough object.
 *
 * @remarks
 * Records the *fully-unwrapped* underlying `ZodObject` — the exact instance the
 * warning walker reaches after peeling Effects/Optional/Lazy wrappers — so the
 * WeakSet identity match succeeds even when the schema is wrapped in
 * `.superRefine()`/`.refine()` (a `ZodEffects`), as the source schemas are.
 */
export function markOpenSchema(schema: z.ZodTypeAny): void {
  OPEN_SCHEMAS.add(fullyUnwrap(schema) as unknown as object);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    value !== null && typeof value === "object" && !Array.isArray(value)
  );
}

/** Peel Optional/Nullable/Default wrappers (but not Effects — see below). */
function peelOptional(schema: z.ZodTypeAny): z.ZodTypeAny {
  let s: any = schema;
  while (s && s._def) {
    const t = s._def.typeName;
    if (
      t === "ZodOptional" ||
      t === "ZodNullable" ||
      t === "ZodDefault"
    ) {
      s = s._def.innerType;
      continue;
    }
    break;
  }
  return s;
}

/** Peel every transparent wrapper, including Effects and Lazy. */
function fullyUnwrap(schema: z.ZodTypeAny): z.ZodTypeAny {
  let s: any = peelOptional(schema);
  while (s && s._def) {
    const t = s._def.typeName;
    if (t === "ZodEffects") {
      s = s._def.schema;
      s = peelOptional(s);
      continue;
    }
    if (t === "ZodLazy") {
      s = peelOptional(s._def.getter());
      continue;
    }
    break;
  }
  return s;
}

/**
 * The keys an object schema (or each member of a union of them) lists.
 *
 * @internal
 */
export function schemaKeys(schema: z.ZodTypeAny): string[] {
  const s: any = fullyUnwrap(schema);
  const options: z.ZodTypeAny[] | undefined = s?._def?.options;
  if (options) return [...new Set(options.flatMap(schemaKeys))];
  return s?._def?.typeName === "ZodObject" ? Object.keys(s._def.shape()) : [];
}

/** Whether a field schema (after peeling wrappers) is the shared expression schema. */
function isExpressionSchema(schema: z.ZodTypeAny): boolean {
  return peelOptional(schema) === (ExpressionSchema as unknown as z.ZodTypeAny);
}

/**
 * Walk a parsed value in parallel with its schema, collecting warnings.
 *
 * @param value - The parsed JS value (may be partially invalid; the walk is
 *   tolerant and simply stops descending where types disagree).
 * @param schema - The schema `value` was validated against.
 * @param doc - The parsed `yaml` document (for position mapping).
 * @param lineCounter - Line counter paired with `doc`.
 */
export function collectWarnings(
  value: unknown,
  schema: z.ZodTypeAny,
  doc: Document,
  lineCounter: LineCounter
): ValidationWarning[] {
  const ctx: WalkContext = { doc, lineCounter, warnings: [], root: value };
  walk(value, schema, [], ctx);
  return ctx.warnings;
}

/**
 * Warn on malformed inline GeoJSON `data` on a geojson source, under format v1
 * only (ml-ldv). v1 keeps `source.data` as `z.any()` for byte-for-byte compat
 * (R2/R10) — MapLibre tolerates loosely-conformant geometry — so a malformed
 * inline Feature is not a hard error there. But silent acceptance of genuinely
 * broken GeoJSON is a poor authoring experience, so this surfaces a *warning*
 * (the document still parses).
 *
 * It is self-gating on the schema: v2 composes the strict {@link GeoJSONSchema}
 * onto `data` and hard-errors, so the field schema there is not `ZodAny`. Only
 * the permissive v1 shape (`data: z.any()`) reaches the check, which means the
 * v2 hard error is never duplicated as a warning — no version flag needed.
 */
function checkGeoJSONData(
  value: Record<string, unknown>,
  shape: Record<string, z.ZodTypeAny>,
  path: (string | number)[],
  ctx: WalkContext
): void {
  if (value["type"] !== "geojson") return;
  const dataSchema = shape["data"];
  // Only the v1-permissive `z.any()` shape; v2's strict schema hard-errors.
  if (!dataSchema || fullyUnwrap(dataSchema)?._def?.typeName !== "ZodAny") return;
  const data = value["data"];
  // A string `data` is a path mistake the source schema's own refine catches;
  // a missing `data` is the url/stream case. Only inspect an inline object.
  if (data == null || typeof data !== "object") return;

  const result = GeoJSONSchema.safeParse(data);
  if (result.success) return;

  const detail = result.error.issues[0]?.message ?? "malformed geometry";
  const pos = positionForKey(ctx.doc, ctx.lineCounter, path, "data");
  ctx.warnings.push({
    path: [...path, "data"].join("."),
    message:
      `Inline "data" is not valid RFC 7946 GeoJSON (${detail}). MapLibre may ` +
      `still render it, so this is a warning under format v1 — but the same ` +
      `data is a hard error under format v2.`,
    ...(pos ? { line: pos.line, column: pos.column } : {}),
  });
}

function walk(
  value: unknown,
  schema: z.ZodTypeAny,
  path: (string | number)[],
  ctx: WalkContext
): void {
  if (value == null || schema == null) return;

  // Expression operator checks live before unwrapping (identity match).
  if (isExpressionSchema(schema)) {
    if (Array.isArray(value)) checkExpression(value, path, ctx);
    return;
  }

  const s: any = fullyUnwrap(schema);
  if (!s || !s._def) return;
  const typeName: string = s._def.typeName;

  switch (typeName) {
    case "ZodObject": {
      if (!isPlainObject(value)) return;
      const shape = s._def.shape() as Record<string, z.ZodTypeAny>;
      const knownKeys = Object.keys(shape);
      const open = OPEN_SCHEMAS.has(s);

      // Deprecated fields — each rule decides whether it applies here.
      checkDeprecations(value, path, ctx);

      // Schema-accepted fields the engine does not implement yet.
      checkUnimplemented(value, path, ctx);

      // An effect pinned to a backend that does not draw this layer's type.
      checkEffectLayerType(value, path, ctx);

      // v1-lenient GeoJSON check (ml-ldv): warn on malformed inline data.
      checkGeoJSONData(value, shape, path, ctx);

      // Inside a paint:/layout: object, the curated zod shape is a typed
      // subset of the style spec, not its boundary. A key the CURRENT spec
      // defines rides .passthrough() to MapLibre and must not read as
      // "unknown" — strict validation promoted that warning to an error, so
      // correct documents using newer spec keys failed CI (ml-chh.11). The
      // generated sets are the spec's actual key inventory; typos still
      // warn, now hinting against the full spec pool.
      // A closed paint object (`flow`, `field`: drawn by maplibre-yaml, never
      // by MapLibre) is the boundary itself, so spec keys warn there too.
      const parentKey = path[path.length - 1];
      const specKeys =
        s._def.unknownKeys !== "passthrough"
          ? null
          : parentKey === "paint"
          ? SPEC_PAINT_KEYS
          : parentKey === "layout"
            ? SPEC_LAYOUT_KEYS
            : null;

      for (const key of Object.keys(value)) {
        if (key.startsWith("x-")) continue; // x-* extension keys are always allowed
        // Own keys only: `shape[key]` finds Object.prototype's `constructor`
        // and `__proto__`, which made both keys read as known (ml-xjk).
        const fieldSchema = Object.hasOwn(shape, key) ? shape[key] : undefined;
        if (fieldSchema) {
          walk(value[key], fieldSchema, [...path, key], ctx);
        } else if (!open) {
          if (specKeys?.has(key)) continue; // real spec key on passthrough
          const pos = positionForKey(ctx.doc, ctx.lineCounter, path, key);
          if (key === "pages" && path.length === 0) {
            // A stray `pages:` on a map or story block (ml-cxo): say what
            // multi-page documents became, not `Did you mean "images"?`.
            ctx.warnings.push({
              path: key,
              message: `Unknown key "${key}". ${MULTI_PAGE_MESSAGE}`,
              ...(pos ? { line: pos.line, column: pos.column } : {}),
            });
            continue;
          }
          const hint = suggest(
            key,
            specKeys ? [...knownKeys, ...specKeys] : knownKeys
          );
          ctx.warnings.push({
            path: [...path, key].join("."),
            message:
              `Unknown key "${key}".` +
              (hint ? ` Did you mean "${hint}"?` : ""),
            ...(pos ? { line: pos.line, column: pos.column } : {}),
            ...(hint ? { suggestion: hint } : {}),
          });
        } else {
          // An open passthrough object (the map `config`, sources) forwards
          // keys it does not list to MapLibre, so an unknown key there is
          // usually legitimate — but `centre`/`mapstyle` is a typo for a key
          // it DOES list, and passing it through silently drops the value
          // (ml-okw). Only unambiguous variants (letter case, British
          // spelling) warn; edit distance alone would flag real options.
          const variant = spellingVariantOf(key, knownKeys);
          if (variant && !(variant in value)) {
            const pos = positionForKey(ctx.doc, ctx.lineCounter, path, key);
            ctx.warnings.push({
              path: [...path, key].join("."),
              message: `Unknown key "${key}". Did you mean "${variant}"?`,
              ...(pos ? { line: pos.line, column: pos.column } : {}),
              suggestion: variant,
            });
          }
        }
      }
      return;
    }

    case "ZodArray": {
      if (!Array.isArray(value)) return;
      const el = s._def.type as z.ZodTypeAny;
      value.forEach((v, i) => walk(v, el, [...path, i], ctx));
      return;
    }

    case "ZodTuple": {
      if (!Array.isArray(value)) return;
      const items = s._def.items as z.ZodTypeAny[];
      value.forEach((v, i) => {
        const itemSchema = items[i];
        if (itemSchema) walk(v, itemSchema, [...path, i], ctx);
      });
      return;
    }

    case "ZodRecord": {
      if (!isPlainObject(value)) return;
      const vt = s._def.valueType as z.ZodTypeAny;
      // Record keys are user-chosen names; only descend into the values.
      for (const key of Object.keys(value)) {
        walk(value[key], vt, [...path, key], ctx);
      }
      return;
    }

    case "ZodDiscriminatedUnion": {
      if (!isPlainObject(value)) return;
      const discriminator: string = s._def.discriminator;
      const optionsMap: Map<unknown, z.ZodTypeAny> | undefined =
        s._def.optionsMap;
      const option = optionsMap?.get(value[discriminator]);
      if (option) walk(value, option, path, ctx);
      return;
    }

    case "ZodUnion": {
      const options = s._def.options as z.ZodTypeAny[];
      for (const option of options) {
        if (option.safeParse(value).success) {
          walk(value, option, path, ctx);
          return;
        }
      }
      return;
    }

    default:
      // Leaf (string/number/boolean/enum/literal/any/unknown) — nothing to do.
      return;
  }
}

export const LEGACY_REFRESH_FIELDS = [
  "refreshInterval",
  "updateStrategy",
  "updateKey",
] as const;

/** Triggers whose `action` field is accepted by the schema but never dispatched. */
export const DEPRECATED_ACTION_TRIGGERS = [
  "click",
  "mouseenter",
  "mouseleave",
] as const;

/**
 * One deprecated field: where it lives, and what to say about it.
 */
interface DeprecationRule {
  /** The deprecated key on the matched object. */
  field: string;
  /**
   * Whether this rule applies to the object currently being walked. `root`
   * is the whole document, for a rule that only holds in one kind of
   * document (a root document's `config:` is not a map block's).
   */
  applies: (
    value: Record<string, unknown>,
    path: (string | number)[],
    root: unknown
  ) => boolean;
  /** Static text, or computed from the matched object. */
  message: string | ((value: Record<string, unknown>) => string);
  suggestion?: string;
}

/**
 * The deprecation registry.
 *
 * @remarks
 * A table rather than a chain of special-case checks, so deprecating a field
 * is a data change. Every entry produces a `kind: "deprecation"` warning,
 * which is exempt from CI strict promotion for one minor — see
 * {@link ValidationWarning.kind}.
 */
const DEPRECATIONS: DeprecationRule[] = [
  ...LEGACY_REFRESH_FIELDS.map((field) => ({
    field,
    applies: (value: Record<string, unknown>) => value.type === "geojson",
    message:
      `The top-level "${field}" field on a GeoJSON source is deprecated. ` +
      `Move it into a "refresh:" block (refresh.${field}).`,
    suggestion: "refresh",
  })),
  {
    // A source's `loading:` block (ml-aot.132) was accepted from the start
    // and never drawn: the overlay it configures was never wired up. 0.9's
    // map-level "Loading map…" indicator and the on-map data notices cover
    // what it promised, so it is deprecated rather than built. v1: on the
    // GeoJSON source itself; v2: under the source's `runtime:` (one in a v2
    // source body already warns that it belongs there).
    field: "loading",
    applies: (value: Record<string, unknown>, path: (string | number)[]) =>
      (value.type === "geojson" && path[0] !== "style") || path[path.length - 1] === "runtime",
    message:
      '"loading:" has no effect: maplibre-yaml draws no loading overlay for a source. ' +
      'The map already shows "Loading map…" while it starts, and a data file that fails ' +
      "to load is reported on the map. Remove loading:.",
  },
  {
    // `fetchStrategy: runtime` (ml-cxo): the one value the schema still takes,
    // for one more release. It names what always happens, so it is noise;
    // build and hybrid are schema errors now, worded by FetchStrategySchema.
    // v1: on the GeoJSON source itself; v2: under the source's `runtime:`.
    field: "fetchStrategy",
    applies: (value: Record<string, unknown>, path: (string | number)[]) =>
      value.fetchStrategy === "runtime" &&
      ((value.type === "geojson" && path[0] !== "style") || path[path.length - 1] === "runtime"),
    message:
      '"fetchStrategy: runtime" is deprecated and has no effect: it names what always happens ' +
      "(a source's data is fetched in the browser when the map loads). Remove fetchStrategy:.",
  },
  ...DEPRECATED_ACTION_TRIGGERS.map((trigger) => ({
    field: "action",
    applies: (_value: Record<string, unknown>, path: (string | number)[]) =>
      path[path.length - 1] === trigger &&
      path[path.length - 2] === "interactive",
    message:
      `"${trigger}.action" is deprecated: it is accepted by the schema but ` +
      `never dispatched at runtime. Listen for the "ml-map:layer-${
        trigger === "click" ? "click" : "hover"
      }" event instead. It will be removed in v2.`,
  })),
];

/**
 * Record a deprecation warning for every rule matching the walked object.
 */
function checkDeprecations(
  value: Record<string, unknown>,
  path: (string | number)[],
  ctx: WalkContext
): void {
  for (const rule of DEPRECATIONS) {
    if (value[rule.field] === undefined) continue;
    if (!rule.applies(value, path, ctx.root)) continue;

    const pos = positionForKey(ctx.doc, ctx.lineCounter, path, rule.field);
    ctx.warnings.push({
      path: [...path, rule.field].join("."),
      message: typeof rule.message === "function" ? rule.message(value) : rule.message,
      ...(pos ? { line: pos.line, column: pos.column } : {}),
      ...(rule.suggestion ? { suggestion: rule.suggestion } : {}),
      kind: "deprecation",
    });
  }
}

/**
 * Schema-accepted fields the engine does not implement (yet).
 *
 * @remarks
 * Part of the renderer/schema contract audit (ml-tfd.8): a field the schema
 * advertises but nothing consumes must at least say so, instead of silently
 * doing nothing. These produce `kind: "unimplemented"` warnings, which are
 * NEVER promoted to errors — the document is not wrong, the engine is
 * behind, and the author cannot "fix" anything except by removing a field
 * the schema told them exists. Delete the entry when the feature lands.
 */
const UNIMPLEMENTED: DeprecationRule[] = [
  {
    // `effect:` (0.7, experimental) is validated and rendered by the
    // optional @maplibre-yaml/effects package. Without it the document is
    // not wrong — the layer renders as its own static fallback — so this is
    // an unimplemented-class note, never promoted to an error.
    field: "effect",
    applies: (value: Record<string, unknown>, path: (string | number)[]) =>
      getEffectsHost() === undefined &&
      typeof value.effect === "object" &&
      value.effect !== null &&
      // a v1 layer (…layers[i]) or a v2 layer's nested `runtime:` block
      (path[path.length - 2] === "layers" || path[path.length - 1] === "runtime"),
    message: (value: Record<string, unknown>) => {
      const type = (value.effect as { type?: unknown }).type;
      return (
        `Effect ${typeof type === "string" ? `"${type}" ` : ""}is not loaded: ` +
        "the layer renders as its static self (the effect's fallback). Import " +
        '"@maplibre-yaml/effects/register" to enable effects and validate ' +
        "their params."
      );
    },
  },
  {
    // `screen:` (ml-3mwb U8, experimental): full-frame passes drawn by the
    // effects package. Without it the map draws unprocessed — not wrong,
    // just not drawn. (A host too old for screen passes says so when
    // `<ml-map>` attaches.) Only where the key is read: the root of a v1
    // map or story, or a v2 map's `runtime:` block. A `screen:` anywhere
    // else is an unknown key, and "not loaded" would be the wrong hint.
    field: "screen",
    applies: (value: Record<string, unknown>, path: (string | number)[], root: unknown) => {
      if (getEffectsHost() !== undefined || !Array.isArray(value.screen) || value.screen.length === 0) return false;
      const doc = (root !== null && typeof root === "object" ? root : {}) as Record<string, unknown>;
      const v2 = doc.version === 2;
      if (path.length === 0) return !v2 && (doc.type === "map" || doc.type === "scrollytelling");
      return v2 && doc.type === "map" && path.length === 1 && path[0] === "runtime";
    },
    message: 'Screen passes are not loaded: the map draws without them. Import "@maplibre-yaml/effects/register".',
  },
];

/**
 * Record an unimplemented-field warning for every rule matching the walked
 * object. Same table shape as deprecations; different kind, never promoted.
 */
function checkUnimplemented(
  value: Record<string, unknown>,
  path: (string | number)[],
  ctx: WalkContext
): void {
  for (const rule of UNIMPLEMENTED) {
    if (value[rule.field] === undefined) continue;
    if (!rule.applies(value, path, ctx.root)) continue;

    const pos = positionForKey(ctx.doc, ctx.lineCounter, path, rule.field);
    ctx.warnings.push({
      path: [...path, rule.field].join("."),
      message: typeof rule.message === "function" ? rule.message(value) : rule.message,
      ...(pos ? { line: pos.line, column: pos.column } : {}),
      kind: "unimplemented",
    });
  }
}

/**
 * The effects host's warnings for a layer's `effect:` block, which need the
 * layer's type (ml-3mwb.7 U5): today one, an effect registered with a
 * `backend:` (deprecated) that does not draw this layer type. The document
 * loads as before and the layer renders as its static fallback, so this is
 * a `deprecation`-class warning (exempt from strict promotion), reported
 * once per layer at the block's position: `effect` in v1, `runtime.effect`
 * in v2. The block's errors come from the `layers` arrays' own check
 * (`checkLayersEffects`).
 */
function checkEffectLayerType(
  value: Record<string, unknown>,
  path: (string | number)[],
  ctx: WalkContext
): void {
  if (path[path.length - 2] !== "layers" || typeof value.type !== "string") return;
  const host = getEffectsHost();
  if (!host) return;
  const v2 = (ctx.root as { version?: unknown } | null)?.version === 2;
  const at = v2 ? ["runtime", "effect"] : ["effect"];
  const effect = v2 ? (value.runtime as { effect?: unknown } | undefined)?.effect : value.effect;
  if (effect === null || typeof effect !== "object" || typeof (effect as { type?: unknown }).type !== "string") return;
  for (const issue of host.validate(effect as EffectBlock, value.type)) {
    if (issue.severity !== "warning") continue;
    const where = [...path, ...at, ...issue.path];
    const pos = positionForPath(ctx.doc, ctx.lineCounter, where);
    ctx.warnings.push({
      path: where.join("."),
      message: issue.message,
      ...(pos ? { line: pos.line, column: pos.column } : {}),
      kind: "deprecation",
    });
  }
}

function checkExpression(
  value: unknown[],
  path: (string | number)[],
  ctx: WalkContext
): void {
  if (value.length === 0) return; // empty arrays are already a hard error
  const operator = value[0];
  if (typeof operator !== "string") return;

  const pos = positionForPath(ctx.doc, ctx.lineCounter, path);

  if (!EXPRESSION_OPERATORS.has(operator)) {
    const hint = suggest(operator, EXPRESSION_OPERATORS);
    ctx.warnings.push({
      path: path.join("."),
      message:
        `Unknown expression operator "${operator}".` +
        (hint ? ` Did you mean "${hint}"?` : ""),
      ...(pos ? { line: pos.line, column: pos.column } : {}),
      ...(hint ? { suggestion: hint } : {}),
    });
    return;
  }

  if (value.length === 1 && !ZERO_ARG_OPERATORS.has(operator)) {
    ctx.warnings.push({
      path: path.join("."),
      message: `Expression operator "${operator}" expects at least one argument.`,
      ...(pos ? { line: pos.line, column: pos.column } : {}),
    });
  }
}

// ---------------------------------------------------------------------------
// Student-mistake detectors (ml-okw, ml-aot.15)
// ---------------------------------------------------------------------------

/**
 * A key whose value YAML read as empty because an unquoted `#` started a
 * comment: `circle-color: #ef4444` is `circle-color: null`.
 */
export interface HashCommentValue {
  /** JSON path of the emptied value. */
  path: (string | number)[];
  /** The key as written. */
  key: string;
  /** What the author meant to write, `#` included (`#ef4444`). */
  intended: string;
  line?: number;
  column?: number;
}

/**
 * Find every value that is empty only because an unquoted `#` turned it into
 * a comment — the single most common YAML mistake in a styling document
 * (`circle-color: #ef4444`).
 *
 * @remarks
 * Read from the AST: the `yaml` library keeps the swallowed text as the null
 * scalar's `comment`. A comment counts as a lost value only when it sits on
 * the key's own line and starts right after the `#` — `key: # a note` (with a
 * space) is an ordinary comment on an intentionally empty key.
 */
export function findHashCommentValues(
  doc: Document,
  lineCounter: LineCounter
): HashCommentValue[] {
  const found: HashCommentValue[] = [];
  const visitNode = (node: any, path: (string | number)[]): void => {
    if (!node || typeof node !== "object" || !Array.isArray(node.items)) return;
    node.items.forEach((item: any, index: number) => {
      const isPair = item && typeof item === "object" && "key" in item && "value" in item;
      if (!isPair) {
        visitNode(item, [...path, index]);
        return;
      }
      const key = item.key && typeof item.key === "object" ? item.key.value : item.key;
      if (typeof key !== "string" && typeof key !== "number") return;
      const childPath = [...path, key];
      const value = item.value;
      const comment: unknown = value?.comment;
      if (
        value &&
        value.value === null &&
        typeof comment === "string" &&
        comment.length > 0 &&
        !/^\s/.test(comment) &&
        Array.isArray(item.key?.range) &&
        Array.isArray(value.range)
      ) {
        // The empty value sits on the key's own line (its range end can run
        // into trailing whitespace on the next one, so compare the start).
        const keyPos = lineCounter.linePos(item.key.range[0]);
        const valuePos = lineCounter.linePos(value.range[0]);
        if (keyPos.line === valuePos.line) {
          found.push({
            path: childPath,
            key: String(key),
            intended: `#${comment.trim()}`,
            line: keyPos.line,
            column: keyPos.col,
          });
          return;
        }
      }
      visitNode(value, childPath);
    });
  };
  visitNode(doc.contents, []);
  return found;
}

/**
 * The message for a {@link HashCommentValue}: say that YAML ate the value
 * and show the quoted fix.
 */
export function hashCommentMessage(finding: HashCommentValue): string {
  const looksLikeColour = /^#[0-9a-fA-F]{3,8}$/.test(finding.intended);
  const fix = `${finding.key}: "${finding.intended}"`;
  return looksLikeColour
    ? `Colours starting with # must be quoted: ${fix}. Without quotes, YAML reads # as the start of a comment, so this value is empty.`
    : `This value is empty because YAML reads an unquoted # as the start of a comment. Put it in quotes: ${fix}`;
}

/** The warning for an integer written as `digits` that reads as `value` (ml-4cn.12). */
export function bigIntegerMessage(digits: string, value: number): string {
  return (
    `${digits} is beyond the integers a number keeps exactly (2^53), so it reads as ${value}. ` +
    `Write it as a string ("${digits}") if it's an id.`
  );
}

/**
 * A YAML syntax error near an unquoted `#hex` (typically inside a flow map,
 * `paint: { "circle-color": #ef4444 }`) gets a hint about quoting it.
 *
 * @param yaml - the document source
 * @param line - the 1-based line the syntax error was reported at
 */
export function hashSyntaxHint(yaml: string, line: number | undefined): string | undefined {
  if (line === undefined) return undefined;
  const lines = yaml.split(/\r?\n/);
  // The parser often reports the line AFTER the offending flow collection.
  for (const candidate of [line - 1, line - 2, line]) {
    const text = lines[candidate];
    if (text && /[:,[{]\s*#[0-9a-fA-F]{3,8}\b/.test(text)) {
      return (
        'Hint: colours starting with # must be quoted, e.g. "#ef4444" — ' +
        "YAML reads an unquoted # as the start of a comment."
      );
    }
  }
  return undefined;
}
