/**
 * @file YAML parser for MapLibre configuration files
 * @module @maplibre-yaml/core/parser
 *
 * @description
 * This module provides YAML parsing, schema validation, and reference resolution
 * for MapLibre YAML configuration files. It converts YAML strings into validated
 * TypeScript objects ready for rendering.
 *
 * ## Features
 *
 * - **YAML Parsing**: Converts YAML strings to JavaScript objects
 * - **Schema Validation**: Validates against Zod schemas with detailed error messages
 * - **Reference Resolution**: Resolves `$ref` pointers to global layers and sources
 * - **Error Formatting**: Transforms Zod errors into user-friendly messages with paths
 *
 * @example
 * Basic parsing
 * ```typescript
 * import { YAMLParser } from '@maplibre-yaml/core/parser';
 *
 * const yaml = `
 * type: map
 * id: main
 * config:
 *   center: [0, 0]
 *   zoom: 2
 *   mapStyle: "https://example.com/style.json"
 * `;
 *
 * const block = YAMLParser.parseMapBlock(yaml);
 * ```
 *
 * @example
 * Safe parsing with error handling
 * ```typescript
 * const result = YAMLParser.safeParseMapBlock(yaml);
 * if (result.success) {
 *   console.log('Valid block:', result.data);
 * } else {
 *   result.errors.forEach(err => {
 *     console.error(`${err.path}: ${err.message}`);
 *   });
 * }
 * ```
 *
 * @example
 * Reference resolution
 * ```typescript
 * const yaml = `
 * type: map
 * id: main
 * config: { center: [0, 0], zoom: 2, mapStyle: "https://example.com/style.json" }
 * sources:
 *   quakes: { type: geojson, url: "https://example.com/quakes.geojson" }
 * layers:
 *   - id: dots
 *     type: circle
 *     source: { $ref: "#/sources/quakes" }
 * `;
 *
 * const block = YAMLParser.parseMapBlock(yaml);
 * // The $ref is replaced by the named source
 * ```
 */

import { parseDocument, visit, isAlias, isCollection, isPair, isSeq, isScalar, Document, LineCounter, Scalar, type Node, type Pair } from "yaml";
import type { ScalarTag, ParseOptions, DocumentOptions, SchemaOptions } from "yaml";
import type { HtmlMarker } from "../utils/html.js";

/**
 * Parse options for every map-document parse in the library.
 *
 * @remarks
 * `merge: true` turns on YAML merge keys (`<<: *base`), which is how a document
 * reuses a layer or source block. Without it the `<<` key survives parsing as a
 * literal, so `<<: *base` produces `{"<<": {...}}` — the anchored content never
 * merges, and the stray key then trips unknown-key validation. That is a silent
 * wrong answer for standard YAML, not a missing feature.
 *
 * Merge resolves before validation, so inheritance costs no schema surface, no
 * JSON Schema representation, and no emitter awareness — the schemas never see
 * `<<`. Anchors and aliases (`&name` / `*name`) need no option; they already
 * work, and the library's alias-expansion limit rejects an anchor-expansion
 * attack rather than expanding it.
 *
 * **That limit does not cover merge keys**, which is why {@link rejectMergeFanOut}
 * exists. `merge.mergeValue()` resolves its alias through `Alias.resolve()` and
 * calls `toJSON()` directly, never entering the path where `maxAliasCount` is
 * counted — so a sequence-valued merge (`<<: [*a, *a, ...]`) expands uncounted
 * and uncached. Measured on yaml 2.8.2: a 338-byte nested fan-out document took
 * 13s and kept growing exponentially, while the same shape without merge keys
 * was rejected in 3ms.
 *
 * The Astro loader parses map documents too and carries its own copy of this
 * option; both must stay in step.
 */
/**
 * The `!html` custom tag.
 *
 * @remarks
 * Resolves `!html "<b>x</b>"` to the structural {@link HtmlMarker} `{ $html }`
 * rather than a bare string, so raw markup is a request the author made
 * explicitly, never a guess the parser made about content. Whether it renders
 * is decided at the sink by the capability policy — the tag grants nothing on
 * its own.
 *
 * A `Scalar` tag: it applies to a string value, and any non-string content is
 * left as-is (a malformed `!html` on a mapping is not something to coerce).
 */
/**
 * The `!html` scalar tag, exported as the canonical definition consumers reuse.
 *
 * @remarks
 * Public so a consumer that parses YAML itself parses `!html` the way the
 * library does, rather than re-declaring the tag (or omitting it, which drops
 * `!html` to a bare string). This is the tag half of {@link YAML_PARSE_OPTIONS}.
 */
export const htmlTag: ScalarTag = {
  tag: "!html",
  resolve(value: string): HtmlMarker {
    return { $html: value };
  },
};

/**
 * The library's canonical YAML parse options — `merge: true` and the `!html`
 * tag — exported as the single source of truth.
 *
 * @remarks
 * A consumer that parses a map document with the bare `yaml` API must use
 * *these* options, not a re-declared copy, or its parsing drifts from the
 * library's read path (a copy missing `customTags` silently drops `!html`; one
 * missing `merge` mishandles `<<:` merge keys). Import this rather than mirror
 * it.
 */
export const YAML_PARSE_OPTIONS: ParseOptions & DocumentOptions & SchemaOptions =
  Object.freeze({
    merge: true,
    // Frozen so it can't drift, but the tag array is frozen too: this object is
    // now public *and* the object core's own read path parses with, so a
    // consumer mutating `customTags` would poison the library's parsing.
    customTags: Object.freeze([htmlTag]) as unknown as ScalarTag[],
  });

/**
 * Reject fan-out merge keys before the document is materialized.
 *
 * @remarks
 * Merge expansion is not counted by the library's alias budget, so the guard
 * has to be here. The distinction that matters is **fan-out, not depth**:
 * measured on yaml 2.8.2, a single-alias merge chain 40 levels deep resolves in
 * 92ms, while pulling several aliases into one map compounds exponentially —
 * 338 bytes took 13 seconds and kept climbing.
 *
 * Fan-out has two spellings and both are refused:
 *
 * - a sequence value, `<<: [*a, *b]`
 * - the merge key repeated in one map, `{<<: *a, <<: *a}`
 *
 * An earlier version of this guard refused only the sequence and called it "the
 * entire attack surface". It was not: the repeated-key form reproduces the same
 * blow-up with no sequence anywhere, and the guard would have shipped green
 * against the vector it missed.
 *
 * What remains legal is exactly what `guides/reuse.mdx` documents — one
 * `<<: *base` per map, chained to any depth.
 *
 * Runs on the parsed AST, because materializing is the expensive step being
 * guarded.
 */
function isMergeKey(key: unknown): boolean {
  // With `merge: true` the library replaces the `<<` key with a Symbol whose
  // description is `<<`, so a string comparison silently never matches.
  if (!isScalar(key)) return false;
  const value: unknown = key.value;
  if (typeof value === "symbol") return value.description === "<<";
  return value === "<<";
}

function rejectMergeFanOut(doc: Document): string | null {
  let offending: string | null = null;

  visit(doc, {
    Map(_, node) {
      if (offending) return visit.BREAK;
      let mergeKeys = 0;
      for (const pair of node.items) {
        if (!isMergeKey(pair.key)) continue;
        mergeKeys += 1;
        if (isSeq(pair.value)) {
          offending =
            "a merge key with a sequence of aliases (`<<: [*a, *b]`)";
          return visit.BREAK;
        }
        if (mergeKeys > 1) {
          offending = "more than one merge key in a single mapping";
          return visit.BREAK;
        }
      }
      return undefined;
    },
  });

  return offending;
}

/**
 * What a document says when one of its aliases points back into the value
 * it is part of (ml-e4i): `*name`, as written.
 */
function recursiveAliasMessage(name: string): string {
  return (
    `\`*${name}\` points back into the value it's part of; YAML aliases can't repeat a value ` +
    "inside itself. Write the repeated part out, or anchor a smaller piece."
  );
}

/**
 * The first alias that points back into the value it is part of —
 * `style: &s { extra: *s }`, `layers: &l [*l]`, `<<: *b` inside `&b` — as
 * an error at the alias, or null (ml-e4i).
 *
 * @remarks
 * `yaml` materializes such an alias as a cyclic object, which it allows; the
 * library's walkers do not (one ran 13 s, then threw `RangeError`; one over a
 * list never ended), and nothing a map document describes is cyclic. Runs
 * on the parsed document, before it becomes a value.
 *
 * Anchors are kept as `Alias.resolve()` finds them — the last one of the
 * name before the alias, in document order — in one pass, rather than a pass
 * per alias. An anchor's node starts before any alias to it, so every cycle
 * has an alias inside its own anchor's node: checking each alias's ancestors
 * finds them all. An alias that is a key is left to {@link keysAsWritten},
 * which gives it its text (`*a`) rather than its value.
 */
function recursiveAlias(doc: Document, lineCounter?: LineCounter): ParseError | null {
  const anchors = new Map<string, unknown>();
  let found: ParseError | null = null;
  visit(doc, (key, node, ancestors) => {
    const anchor = (node as { anchor?: unknown } | null)?.anchor;
    if (typeof anchor === "string") anchors.set(anchor, node);
    if (!isAlias(node) || key === "key") return undefined;
    const target = anchors.get(node.source);
    if (target === undefined || !ancestors.includes(target as Node)) return undefined;
    const chain: unknown[] = [...ancestors, node];
    const path: string[] = [];
    for (let i = 1; i < chain.length; i++) {
      const parent = chain[i - 1];
      const child = chain[i];
      if (isPair(child)) {
        const k = (child as Pair).key;
        const v: unknown = isScalar(k) ? k.value : isAlias(k) ? `*${k.source}` : "?";
        path.push(typeof v === "symbol" ? (v.description ?? "") : String(v));
      } else if (isSeq(parent)) {
        path.push(String(parent.items.indexOf(child as never)));
      }
    }
    const offset = node.range?.[0];
    const at = lineCounter && offset !== undefined ? lineCounter.linePos(offset) : undefined;
    found = {
      path: path.join("."),
      code: "yaml-expansion",
      message: recursiveAliasMessage(node.source),
      ...(at ? { line: at.line, column: at.col } : {}),
    };
    return visit.BREAK;
  });
  return found;
}

/**
 * Give every key whose value is not a string or a number — a list or a
 * mapping (`[a, b]: x`, `? {a: 1}`), a `!html` key (`!html foo: x`, which
 * reads as `{ $html }`), or an alias of one — one line of text before the
 * document becomes a value.
 *
 * @remarks
 * A JavaScript object's keys are strings, so `yaml` turns such a key into
 * text as it materializes, with its YAML writer (and a console warning). The
 * CDN build leaves that writer out (ml-7qa.5 U5: `yamlStringifyStub` in
 * tsup.config.ts), so the key gets its text here instead, in every build:
 *
 * - a flow list or mapping, as written, on one line (`[a, b]`, where the
 *   writer printed `[ a, b ]`);
 * - an alias, as written (`*base`);
 * - a tagged scalar, its tag and its text (`!html foo`; the writer printed
 *   `[object Object]`);
 * - a block list or mapping, which spans lines, as JSON (`["a","b"]`), as
 *   is a key in a document built from a value (a `Map` with object keys),
 *   which has no text.
 *
 * Nested keys come first, so a key's JSON never meets a key of its own.
 */
function keysAsWritten(doc: Document, text?: string): void {
  const isObjectScalar = (node: unknown): node is Scalar =>
    isScalar(node) && node.value !== null && typeof node.value === "object";
  const fix = (node: unknown): void => {
    if (!isCollection(node)) return;
    for (const item of node.items as unknown[]) {
      if (!isPair(item)) {
        fix(item);
        continue;
      }
      fix(item.key);
      fix(item.value);
      const key = item.key as Node | null;
      if (!key) continue;
      const target = isAlias(key) ? key.resolve(doc) : key;
      if (!isCollection(target) && !isObjectScalar(target)) continue;
      const range = key.range;
      const source = text !== undefined && range ? text.slice(range[0], range[1]).trim() : undefined;
      let written: string;
      if (source !== undefined && isAlias(key)) written = source;
      else if (source !== undefined && isObjectScalar(key)) written = key.tag ? `${key.tag} ${source}` : source;
      else if (source !== undefined && isCollection(key) && key.flow) written = source.replace(/\s*[\r\n]\s*/g, " ");
      else written = JSON.stringify(key.toJS(doc));
      const scalar = new Scalar(written);
      if (range) scalar.range = range;
      item.key = scalar;
    }
  };
  fix(doc.contents);
}

/**
 * A YAML document of `value`, built as `yaml`'s `stringify` builds one, for
 * the value entry points to validate the way they validate text
 * (ml-7qa.5 U5).
 *
 * @remarks
 * Until 0.11 a value was written out as YAML and read back. Reading the
 * document built from it gives the same value without the writer (which
 * the CDN build leaves out), and this keeps what the round trip did to the
 * few values it changed: a `BigInt` reads as a number, and a symbol or a
 * function, which the writer refused, is refused in its words.
 */
function valueDocument(value: unknown, merge: boolean): Document {
  // An object the program shares (one paint for 150 layers) is written out
  // each time, not anchored once and aliased: as aliases it spent yaml's
  // alias budget, which guards text, and a config sharing one object ~100
  // times was refused as an attack (ml-poh). A value that contains itself
  // now overflows here, and the callers word it as its cycle (ml-e4i).
  const doc = new Document(value, { ...YAML_PARSE_OPTIONS, merge, aliasDuplicateObjects: false });
  visit(doc, {
    Scalar(_, node) {
      const v: unknown = node.value;
      if (typeof v === "bigint") node.value = Number(v);
      else if (typeof v === "symbol" || typeof v === "function") {
        const name = (v as { constructor?: { name?: string } }).constructor?.name ?? typeof v;
        throw new Error(`Tag not resolved for ${name} value`);
      }
    },
  });
  return doc;
}

/**
 * The most values a value entry point writes out for the objects a value
 * shares more than once ({@link sharedExpansionError}).
 *
 * @remarks
 * A document built from a value writes a shared object out at each place it
 * is used (ml-poh), so sharing costs what the copies cost. A million values
 * is far more copying than a real config does — 150 layers sharing one paint
 * is a few hundred — and is still built and read in a few seconds (2.6 s
 * measured on yaml 2.8.2); a 20-level diamond (`o = { a: o', b: o' }`, 2
 * million values) took 6 s, and a 22-level one ran out of memory. Values the
 * value holds once are not counted: a large dataset written inline costs
 * what it did.
 */
const MAX_SHARED_EXPANSION = 1_000_000;

/**
 * A value whose shared objects, written out at each use, come to more than
 * {@link MAX_SHARED_EXPANSION} values, as a `yaml-expansion` error; else
 * undefined. `what` names the value in the message ("Config").
 *
 * @remarks
 * The value entry points' counterpart of yaml's alias budget, which guards
 * text but not a value ({@link valueDocument}). It walks each object once,
 * sizing it from its children's sizes, so a 25-level diamond is 26 objects
 * to walk for 2^26 values to refuse. A value that contains itself counts
 * its inner reference as one value and is left to fail where it did, worded
 * as its cycle ({@link cyclicValueError}); one too deep to walk is left to
 * fail where it did too.
 */
function sharedExpansionError(value: unknown, what: string): ParseError | undefined {
  const sizes = new WeakMap<object, number>();
  const open = new WeakSet<object>();
  let distinct = 0;
  const size = (v: unknown): number => {
    if (v === null || typeof v !== "object") return 1;
    const known = sizes.get(v);
    if (known !== undefined) return known;
    distinct += 1;
    if (open.has(v)) return 1;
    if (typeof (v as { toJSON?: unknown }).toJSON === "function") {
      sizes.set(v, 1);
      return 1;
    }
    open.add(v);
    const children: unknown[] =
      v instanceof Map ? [...v].flat() : Symbol.iterator in v ? [...(v as Iterable<unknown>)] : Object.values(v);
    let total = 1;
    for (const child of children) {
      if (child === null || typeof child !== "object") distinct += 1;
      total += size(child);
    }
    open.delete(v);
    sizes.set(v, total);
    return total;
  };
  let expanded: number;
  try {
    expanded = size(value);
  } catch {
    return undefined;
  }
  if (expanded - distinct <= MAX_SHARED_EXPANSION) return undefined;
  return {
    path: "",
    code: "yaml-expansion",
    message:
      `${what} could not be expanded: the objects it shares more than once come to over 1,000,000 values ` +
      "written out in full, which indicates a resource exhaustion attack. Give it fewer shared objects inside shared objects.",
  };
}

/**
 * A value that contains itself — an object, list, `Map` or `Set` reached
 * again inside itself (`style.extra = style`) — as an error at the inner
 * reference, or undefined (ml-e4i). `what` names the value in the message
 * ("Config").
 *
 * @remarks
 * The value entry points' counterpart of {@link recursiveAlias}, run only
 * to word a failure that has already happened (a walk over a plain cycle
 * overflows; a `Map` or `Set` cycle becomes an alias the author never
 * wrote), so a valid value is never walked for it. An object with
 * `toJSON()` is a leaf: it is read as what that returns. The same object
 * reached twice without a cycle is fine, and is walked once.
 */
function cyclicValueError(value: unknown, what: string): ParseError | undefined {
  const open = new Map<object, string[]>();
  const done = new WeakSet<object>();
  const walk = (v: unknown, path: string[]): ParseError | undefined => {
    if (v === null || typeof v !== "object" || done.has(v)) return undefined;
    const target = open.get(v);
    if (target) {
      const name = target.length > 0 ? `\`${target.join(".")}\`` : "the whole value";
      return {
        path: path.join("."),
        message:
          `${what} could not be validated: this is ${name} again, a value it is inside, ` +
          "so it never ends. Give it a copy instead of the same object.",
      };
    }
    if (typeof (v as { toJSON?: unknown }).toJSON === "function") return undefined;
    open.set(v, path);
    const entries: Array<[string, unknown]> =
      v instanceof Map
        ? [...v].flatMap(([k, x]): Array<[string, unknown]> => {
            const name = k !== null && typeof k === "object" ? "?" : String(k);
            return [[name, k], [name, x]];
          })
        : Array.isArray(v) || v instanceof Set
          ? [...v].map((x, i): [string, unknown] => [String(i), x])
          : Object.entries(v);
    for (const [k, x] of entries) {
      const found = walk(x, [...path, k]);
      if (found) return found;
    }
    open.delete(v);
    done.add(v);
    return undefined;
  };
  try {
    return walk(value, []);
  } catch {
    // Too deep to walk here, or a getter threw: the error already found stands.
    return undefined;
  }
}

/**
 * A value entry point's failed `result`, with an expansion error (the alias
 * a `Map` or `Set` that holds itself became) worded as the value's cycle
 * when it is one.
 */
function withValueCycle<T>(value: unknown, what: string, result: ParseResult<T>): ParseResult<T> {
  if (result.success || !result.errors.some((e) => e.code === "yaml-expansion")) return result;
  const cycle = cyclicValueError(value, what);
  return cycle ? { success: false, errors: [cycle], warnings: [] } : result;
}

/**
 * What can't be expanded, found on the parsed document before it is: an
 * alias inside its own anchor ({@link recursiveAlias}), then a merge
 * fan-out ({@link rejectMergeFanOut}). Every path that materializes text
 * runs it, the throwing ones too.
 */
function unexpandable(doc: Document, lineCounter?: LineCounter): ParseError | null {
  const recursive = recursiveAlias(doc, lineCounter);
  if (recursive) return recursive;
  const fanOut = rejectMergeFanOut(doc);
  if (!fanOut) return null;
  return {
    path: "",
    code: "yaml-expansion",
    message: `Unsupported YAML: ${fanOut}. Merge one map at a time (\`<<: *base\`); chain merges to combine several.`,
  };
}

/**
 * A document nested a few thousand levels deep (`[[[…]]]`, or indentation
 * that keeps growing) overflows the stack — in `yaml`'s composer, or in a
 * walk after it. The safe entry points answer it with this error rather
 * than throwing; anything else is thrown on. Chrome and Safari say "call
 * stack", Firefox "too much recursion".
 */
function tooDeep(error: unknown): ParseError {
  if (!(error instanceof Error) || !/call stack|too much recursion/i.test(error.message)) throw error;
  return {
    path: "",
    code: "yaml-syntax",
    message:
      "The document nests lists or mappings too deeply to read. A map document needs only a few levels: " +
      "look for a [ or { that never closes, or indentation that keeps growing.",
    line: 1,
    column: 1,
  };
}

/**
 * `yaml`'s `parse` with the library's options, for the throwing entry
 * points: the first error throws and warnings are reported as `parse`
 * reports them, but keys are given their text by {@link keysAsWritten}.
 */
function parseYAML(text: string): unknown {
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, { ...YAML_PARSE_OPTIONS, lineCounter });
  const host = (globalThis as { process?: { emitWarning?: (warning: Error) => void } }).process;
  for (const warning of doc.warnings) {
    if (typeof host?.emitWarning === "function") host.emitWarning(warning);
    else console.warn(warning);
  }
  if (doc.errors.length > 0) throw doc.errors[0];
  const refused = unexpandable(doc, lineCounter);
  if (refused) {
    const at = refused.line !== undefined ? ` (line ${refused.line}, column ${refused.column})` : "";
    throw Object.assign(new Error(`${refused.message}${at}`), { code: refused.code });
  }
  keysAsWritten(doc, text);
  return doc.toJS();
}

/**
 * {@link parseYAML} for the throwing entry points: a syntax error reads
 * "YAML syntax error: …"; what reads but can't be expanded (an alias inside
 * its own anchor, a merge fan-out) is thrown in its own words.
 */
function parseYAMLOrThrow(text: string): unknown {
  try {
    return parseYAML(text);
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === "yaml-expansion") throw new Error((error as Error).message);
    throw new Error(`YAML syntax error: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Materialize a parsed document, converting expansion failures into errors.
 *
 * @remarks
 * `toJS()` is where aliases are expanded, so it is where an anchor-expansion
 * attack surfaces — and it *throws* rather than reporting. Every `safeParse*`
 * entry point documents that it returns errors instead of throwing, so the
 * conversion belongs here, once, rather than at each call site: an earlier
 * version guarded only `safeParseWithSchema` and left `safeParseAny` — the
 * entry point `mlym validate` and the preview server actually use — throwing an
 * uncaught error on the same input.
 *
 * Errors are classified rather than blanket-labelled. Enabling merge keys made
 * ordinary authoring mistakes (`<<: "not a map"`) reachable from `toJS()`, and
 * reporting a typo in the wording reserved for a resource-exhaustion attack
 * helps nobody reading logs or a caret-less CLI error.
 */
function toJSSafe(doc: Document, text?: string, lineCounter?: LineCounter): { value: unknown } | { error: ParseError } {
  const refused = unexpandable(doc, lineCounter);
  if (refused) return { error: refused };
  try {
    keysAsWritten(doc, text);
    return { value: doc.toJS() as unknown };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const isExpansionAttack = /alias count|resource exhaustion/i.test(message);
    // A merge key pointed at a non-map is an authoring typo, not an attack —
    // classify it apart so a consumer and a caret-seeking CLI can tell them
    // apart. Anything else from toJS() is a genuine expansion failure.
    const isMergeError = /merge sources must be maps/i.test(message);
    return {
      error: {
        path: "",
        code: isExpansionAttack ? "yaml-expansion" : isMergeError ? "yaml-merge" : "yaml-syntax",
        message: isExpansionAttack
          ? `YAML could not be expanded: ${message}`
          : isMergeError
            ? `Invalid merge key: ${message}`
            : `YAML error: ${message}`,
      },
    };
  }
}
import { ZodError, type ZodIssue } from "zod/v3";
import {
  expandSugarInMapBlock,
  expandSugarInScrollytellingBlock,
  type SugarRemap,
} from "./expand-sugar";
import { checkLayerSources, refNotFoundMessage } from "./source-refs";
import type { AuthoredOrder } from "../classify/category-order";
import { extensionSlot } from "../extension-slots";
import { requireExtensionsFor } from "./extension-needs";
import { MapBlockSchema } from "../schemas/map.schema";
import { MapBlockV2Schema, type MapBlockV2 } from "../schemas/map-v2.schema";
import { ScrollytellingBlockSchema } from "../schemas/scrollytelling.schema";
import type { z } from "zod/v3";
import {
  collectWarnings,
  findHashCommentValues,
  hashCommentMessage,
  hashSyntaxHint,
  positionForKey,
  positionForPath,
  registerPositions,
  suggest,
  unknownTypeMessage,
  typeKindForOptions,
  valueAtPath,
  LAYER_TYPES,
  SOURCE_TYPES,
  BLOCK_TYPES,
  MULTI_PAGE_MESSAGE,
  type HashCommentValue,
  type PositionIndex,
  type ValidationWarning,
} from "./validation-utils";
import { isLikelyMisspelling } from "../utils/suggest";
import { checkDocument, chapterLabel, checkLocaleKeys, mapOptionsWarnings, missingBasemapWarning, pmtilesBasemapNote, protomapsKeyWarning } from "./document-checks";
import { SOURCE_RUNTIME_KEYS } from "../model/normalize";
import { reservedPrefixWarnings } from "./reserved-prefix";
import { boundsProblem } from "../utils/bounds";
import { explainIndentationError, explainQuoteError } from "./yaml-errors";
import { normalizeDates, normalizeDocument, normalizeOrThrow, withNormalized, type Normalized } from "./normalize";

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Where a value came from, when it was read from text that is not YAML (a
 * TOML document, KTD5). Given to the value entry points, it makes them
 * report positions in that text: the YAML they synthesize answers its
 * positions from `positions`, and `categories` keep `authoredOrder` (R9).
 */
export interface ValueSource {
  positions: PositionIndex;
  authoredOrder?: AuthoredOrder;
}

/**
 * The source of the value being validated, while a value entry point runs with one.
 *
 * @remarks
 * Module state, and safe only because the whole validation chain under
 * {@link readingFrom} is synchronous: nothing awaits between setting it and
 * restoring it, so no other document's parse can observe it. A value entry
 * point that ever awaits inside `parse` must thread the source explicitly
 * instead.
 */
let reading: ValueSource | undefined;

/** Run `parse` with every Document it parses answering positions from `source`. */
function readingFrom<T>(source: ValueSource, parse: () => T): T {
  const outer = reading;
  reading = source;
  try {
    return parse();
  } finally {
    reading = outer;
  }
}

export type { ValidationWarning } from "./validation-utils";

/**
 * Type alias for a single map block
 *
 * @remarks
 * Inferred from the MapBlockSchema Zod schema
 */
export type MapBlock = z.infer<typeof MapBlockSchema>;

/**
 * Type alias for a scrollytelling block
 *
 * @remarks
 * Inferred from the ScrollytellingBlockSchema Zod schema
 */
export type ScrollytellingBlock = z.infer<typeof ScrollytellingBlockSchema>;

/**
 * Error information for a single validation or parsing error
 *
 * @property path - JSON path to the error location (e.g., "layers.0.source.url")
 * @property message - Human-readable error description
 * @property line - Optional line number in the YAML file where error occurred
 * @property column - Optional column number in the YAML file where error occurred
 * @property suggestion - Optional nearest valid alternative (did-you-mean)
 */
/**
 * A stable, machine-readable classification of a parse error.
 *
 * @remarks
 * The message is for humans and will be reworded; the code is the contract a
 * consumer keys on. `yaml-expansion` in particular lets a host treat an
 * anchor-expansion attack differently from an ordinary typo without matching
 * prose, which is the whole reason a hostile-input consumer parses at all.
 */
export type ParseErrorCode =
  /** Malformed YAML the library could not parse into a document. */
  | "yaml-syntax"
  /** An anchor/merge expansion the library refused as a resource-exhaustion risk. */
  | "yaml-expansion"
  /** A merge key pointed at something that is not a map. */
  | "yaml-merge"
  /** Malformed TOML (or TOML nested too deep to read). */
  | "toml-syntax"
  /** The document validated against no schema (unknown block type, wrong shape). */
  | "schema";

/**
 * The text format a document was read from. The `YAMLParser` methods read
 * YAML (and JSON, which is YAML 1.2) and leave it unset; `parseDocumentText`
 * sets it on every result and error it returns.
 */
export type DocumentFormat = "yaml" | "json" | "toml";

export interface ParseError {
  path: string;
  message: string;
  /** Machine-readable classification. Absent on legacy/schema-issue paths. */
  code?: ParseErrorCode;
  /** The format the document was read as. Set by `parseDocumentText`. */
  format?: DocumentFormat;
  line?: number;
  column?: number;
  suggestion?: string;
}

/**
 * Result object returned by safeParse operations
 *
 * @property success - Whether parsing and validation succeeded
 * @property data - Validated configuration object (only present if success is true)
 * @property errors - Array of errors (only present if success is false)
 * @property warnings - Non-fatal findings (unknown keys, deprecations, bounded
 *   expression checks). Present on both success and failure; always an array.
 */
export interface ParseResult<T = unknown> {
  success: boolean;
  data?: T;
  errors: ParseError[];
  warnings: ValidationWarning[];
  /** The format the document was read as. Set by `parseDocumentText`. */
  format?: DocumentFormat;
}

/**
 * What a `$ref` resolves against: a document's top-level `sources:` record
 * (and, for a `#/layers/name` pointer, a `layers:` record, which a map or
 * story document does not have — its `layers:` is a list).
 */
export interface RefScope {
  layers?: unknown;
  sources?: unknown;
}

// The one error a multi-page `pages:` document gets (removed in 0.11,
// ml-cxo), defined beside the unknown-key walker that also quotes it.
export { MULTI_PAGE_MESSAGE };

/**
 * Discriminated result returned by {@link YAMLParser.safeParseAny}
 *
 * @remarks
 * The `blockType` field identifies which schema the document was validated
 * against, and `result` carries the corresponding safeParse result:
 *
 * - `'map'` — document had `type: map`, validated with {@link YAMLParser.safeParseMapBlock}.
 *   The `result` may carry either a v1 {@link MapBlock} or a format-v2
 *   {@link MapBlockV2} block, since `safeParseMapBlock` dispatches on `version:`.
 * - `'scrollytelling'` — document had `type: scrollytelling`, validated with {@link YAMLParser.safeParseScrollytellingBlock}
 * - `'unknown'` — the document type could not be determined (unrecognized
 *   `type:` value, YAML syntax error, a multi-page `pages:` document, or a
 *   document that is neither block); `result` is always a failure with a
 *   descriptive error
 */
export type SafeParseAnyResult =
  | { blockType: "map"; result: ParseResult<MapBlock | MapBlockV2> }
  | { blockType: "scrollytelling"; result: ParseResult<ScrollytellingBlock> }
  | { blockType: "unknown"; result: ParseResult<never> };

/**
 * YAML parser with schema validation and reference resolution
 *
 * @remarks
 * This class provides static methods for parsing YAML configuration files,
 * validating them against schemas, and resolving references between configuration
 * sections. All methods are static as the parser maintains no internal state.
 *
 * @example
 * Parse and validate a map document (throws on error)
 * ```typescript
 * const block = YAMLParser.parseMapBlock(yamlString);
 * ```
 *
 * @example
 * Safe parse (returns result object)
 * ```typescript
 * const result = YAMLParser.safeParseMapBlock(yamlString);
 * if (!result.success) {
 *   console.error('Validation errors:', result.errors);
 * }
 * ```
 */
export class YAMLParser {
  /**
   * Parse a YAML document while preserving source positions.
   *
   * @internal
   * @remarks
   * Uses the `yaml` document API with a {@link LineCounter} so that YAML syntax
   * errors carry `{ line, column }` and Zod issue paths can be mapped back to
   * source positions via node ranges.
   *
   * Given a document built from a value ({@link valueDocument}), it has no
   * text and so no syntax errors, and no positions unless the value was read
   * from TOML.
   */
  private static parseToDocument(yaml: string | Document): {
    doc: Document;
    lineCounter: LineCounter;
    syntaxError?: ParseError;
  } {
    const lineCounter = new LineCounter();
    if (typeof yaml !== "string") {
      if (reading) registerPositions(yaml, reading.positions);
      return { doc: yaml, lineCounter };
    }
    // YAML text given with a `source` (TOML, read elsewhere) has no merge keys,
    // as a document built from that value has none (valueDocument): a key the
    // author named `<<` is a key there, as it is in JSON.
    const doc = parseDocument(yaml, { lineCounter, ...YAML_PARSE_OPTIONS, ...(reading ? { merge: false } : {}) });
    if (reading) registerPositions(doc, reading.positions);

    if (doc.errors.length > 0) {
      const err = doc.errors[0]!;
      const start = err.linePos?.[0];
      // An unquoted `#ef4444` inside a flow map is a syntax error whose text
      // says nothing about colours or comments (ml-okw).
      const hint = hashSyntaxHint(yaml, start?.line);
      // A quote inside a quoted value (ml-aot.62) and indentation slips
      // (ml-aot.52) in plain words, at the line to fix.
      const quoted = hint ? undefined : explainQuoteError(yaml, start?.line);
      const indentation = hint || quoted ? undefined : explainIndentationError(yaml, err.code, start?.line);
      const explained = quoted ?? indentation;
      if (explained) {
        return {
          doc,
          lineCounter,
          syntaxError: {
            path: "",
            code: "yaml-syntax",
            message: `${quoted ? "YAML quoting error" : "YAML indentation error"}: ${explained.message}`,
            line: explained.line,
            column: explained.column,
          },
        };
      }
      return {
        doc,
        lineCounter,
        syntaxError: {
          path: "",
          code: "yaml-syntax",
          message: `YAML syntax error: ${err.message}${hint ? `\n${hint}` : ""}`,
          ...(start ? { line: start.line, column: start.col } : {}),
        },
      };
    }

    return { doc, lineCounter };
  }

  /**
   * Parse YAML once and materialize it, converting failures into errors.
   *
   * @internal
   * @remarks
   * The two failure modes of the single-parse pipeline — a YAML syntax error
   * from {@link parseToDocument} and an expansion/merge failure from
   * {@link toJSSafe} (the merge-fan-out DoS guard) — both come back as
   * `{ error }`. On success the caller gets the materialized `value` plus the
   * `doc`/`lineCounter` needed to position schema issues, so a caller that must
   * inspect the value *before* choosing a schema (version detection) can do so
   * on this one materialization rather than parsing twice.
   *
   * The value is normalized here ({@link normalizeDocument}: root `$schema`,
   * nested `locale` tables), the earliest point every text and value entry
   * sees it; callers fold `normalized` into their result.
   */
  private static materialize(
    yaml: string | Document
  ):
    | { value: unknown; doc: Document; lineCounter: LineCounter; normalized: Normalized }
    | { error: ParseError } {
    const { doc, lineCounter, syntaxError } = this.parseToDocument(yaml);
    if (syntaxError) {
      return { error: syntaxError };
    }

    const materialized = toJSSafe(doc, typeof yaml === "string" ? yaml : undefined, lineCounter);
    if ("error" in materialized) {
      return { error: materialized.error };
    }

    const normalized = normalizeDocument(materialized.value, { doc, lineCounter });
    return { value: materialized.value, doc, lineCounter, normalized };
  }

  /**
   * Validate an already-materialized value against a schema.
   *
   * @internal
   * @remarks
   * The tail of the single-parse pipeline: collect warnings, run the Zod
   * schema, format any issues against the source positions, then resolve
   * references. Split out of {@link safeParseWithSchema} so version detection
   * can pick the schema after one {@link materialize}; the `doc`/`lineCounter`
   * are threaded through purely for position mapping.
   */
  private static validateAgainst<T>(
    value: unknown,
    doc: Document,
    lineCounter: LineCounter,
    schema: z.ZodType<T>,
    resolveRefs: boolean,
    remaps: SugarRemap[] = [],
    version: 1 | 2 = 1
  ): ParseResult<T> {
    // `classify:` and the source checks load on first use (ml-7qa.5 U2): a
    // document that needs one that isn't here yet throws ExtensionPending,
    // before anything else, and the async readers load it and read again.
    requireExtensionsFor(value, version);
    const classify = extensionSlot("classify");

    // Warnings are collected from the raw value regardless of validity so
    // typos and deprecations still surface when other hard errors are present.
    const warnings = collectWarnings(
      value,
      schema as unknown as z.ZodTypeAny,
      doc,
      lineCounter
    );
    // A style value starting with the reserved `=` (ml-3e9): every block
    // type and format version, valid document or not.
    warnings.push(...reservedPrefixWarnings(value, { doc, lineCounter }));

    // Values YAML emptied because an unquoted `#` started a comment
    // (`circle-color: #ef4444`). Their schema errors say nothing useful
    // ("Value does not match any of the expected formats"), so they are
    // replaced by one that says what happened and shows the quoted fix.
    const hashValues = findHashCommentValues(doc, lineCounter);

    // A layer `source:` naming no source (ml-aot.133): an error where the
    // layer can't be drawing from a basemap source, else a near-miss
    // warning. Run on failed documents too, like the classify checks.
    const sourceRefs = checkLayerSources(value, { doc, lineCounter });
    warnings.push(...sourceRefs.warnings);

    const result = schema.safeParse(value);
    if (!result.success) {
      const errors = this.formatZodErrors(result.error, {
        doc,
        lineCounter,
        value,
        remaps,
      });
      // The classify layer checks run on a failed document too (they read
      // the raw value defensively): a wrong source kind or a paint clash is
      // worth knowing alongside a typo in the block.
      // Not for a layer the schema already rejected outside its classify:
      // block (a mistyped `type:` would only echo as "no colour to classify").
      const classifyErrors = (classify?.checkClassify(value, { doc, lineCounter }) ?? []).filter((c) => {
        const layer = c.path.replace(/\.(classify|paint|filter)(\..*)?$/, "");
        return !errors.some(
          (e) =>
            e.path === c.path ||
            e.path === layer ||
            (e.path.startsWith(`${layer}.`) && !e.path.startsWith(`${layer}.classify`))
        );
      });
      // Not for a layer whose source the schema already rejected.
      const sourceRefErrors = sourceRefs.errors.filter((r) => {
        const layer = r.path.replace(/\.(source(\.\$ref)?|\$ref)$/, "");
        return !errors.some((e) => e.path === layer || e.path.startsWith(`${layer}.source`));
      });
      const finalErrors = replaceHashCommentErrors(
        [...errors, ...classifyErrors, ...sourceRefErrors],
        hashValues
      );
      // A typo reported as THE error (`config.centre: Unknown key "centre" —
      // did you mean "center"?`) need not be repeated as a warning.
      // Nor an unknown key an error already names with its own wording
      // (`flavour:` in a Protomaps basemap).
      const unknownKey = /^Unknown key "/;
      const repeated = (w: ValidationWarning) =>
        (w.suggestion !== undefined &&
          finalErrors.some((e) => e.path === w.path && e.suggestion === w.suggestion)) ||
        (unknownKey.test(w.message) && finalErrors.some((e) => e.path === w.path && unknownKey.test(e.message)));
      return {
        success: false,
        errors: finalErrors,
        warnings: warnings.filter((w) => !repeated(w)),
      };
    }

    // `classify:` checks that need the layer around the block (layer type,
    // the paint property it writes, the source kind for `method:`).
    const classifyErrors = classify?.checkClassify(value, { doc, lineCounter }) ?? [];
    if (classifyErrors.length > 0 || sourceRefs.errors.length > 0) {
      return { success: false, errors: [...sourceRefs.errors, ...classifyErrors], warnings };
    }

    // A `categories:` map with numeric keys keeps the order it was written
    // in (JavaScript would list the numbers first).
    classify?.restoreCategoryOrder(result.data, doc, reading?.authoredOrder);

    // Hand-written legend items beside a classified layer (ml-aot.94).
    warnings.push(...(classify?.checkClassifiedLegendItems(value, { doc, lineCounter }) ?? []));

    // A field that tolerates an empty value still lost what the author
    // wrote: say so, as a warning.
    for (const finding of hashValues) {
      warnings.push({
        path: finding.path.join("."),
        message: hashCommentMessage(finding),
        ...(finding.line !== undefined ? { line: finding.line, column: finding.column } : {}),
      });
    }

    if (resolveRefs) {
      try {
        const resolved = this.resolveReferences(result.data as RefScope);
        return {
          success: true,
          data: resolved as unknown as T,
          warnings,
          errors: [],
        };
      } catch (error) {
        return {
          success: false,
          errors: [
            {
              path: "",
              message: error instanceof Error ? error.message : String(error),
            },
          ],
          warnings,
        };
      }
    }

    return { success: true, data: result.data, warnings, errors: [] };
  }

  /**
   * Detect the declared format version off a materialized document.
   *
   * @internal
   * @remarks
   * Runs on the value from {@link materialize}, so the merge-fan-out DoS guard
   * (in {@link toJSSafe}) has already cleared it before any version tag is read.
   *
   * The version tag is a discriminator that routes a document to a whole
   * different parser front end, so it is validated strictly rather than
   * coerced — a coercing check (`Number("2")`, truthiness) could route a
   * hostile document to the wrong reader. An absent tag is v1 (the format
   * predates versioning); only the exact integers `1` and `2` are accepted, and
   * anything else — a non-integer, a string `"2"`, a version past the ceiling —
   * is a hard error.
   */
  private static detectMapVersion(
    value: unknown
  ): { version: 1 | 2 } | { error: ParseError } {
    // A non-object (or absent tag) is a v1 document by definition.
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return { version: 1 };
    }
    const raw = (value as Record<string, unknown>).version;
    if (raw === undefined || raw === null) {
      return { version: 1 };
    }

    if (typeof raw !== "number" || !Number.isInteger(raw)) {
      return {
        error: {
          path: "version",
          code: "schema",
          message: `\`version\` must be the integer 1 or 2, got ${JSON.stringify(
            raw
          )}.`,
        },
      };
    }

    if (raw === 1) return { version: 1 };
    if (raw === 2) return { version: 2 };

    return {
      error: {
        path: "version",
        code: "schema",
        message:
          `This document declares version ${raw}, but @maplibre-yaml/core ` +
          "supports up to version 2. Upgrade @maplibre-yaml/core to read it.",
      },
    };
  }

  /**
   * Parse YAML string for a single map block and validate against MapBlockSchema
   *
   * @param yaml - YAML string to parse (should be a map block, not a full document)
   * @returns Validated map block object
   * @throws {Error} If YAML syntax is invalid
   * @throws {ZodError} If validation fails
   *
   * @remarks
   * This method is specifically for parsing individual map blocks (e.g., in documentation
   * or component usage). It validates against MapBlockSchema (or MapBlockV2Schema for a
   * `version: 2` document): one map, the unit `<ml-map>` renders.
   *
   * @example
   * ```typescript
   * const yaml = `
   * type: map
   * id: example
   * config:
   *   center: [0, 0]
   *   zoom: 2
   *   mapStyle: "https://example.com/style.json"
   * layers:
   *   - id: points
   *     type: circle
   *     source:
   *       type: geojson
   *       data: { type: "FeatureCollection", features: [] }
   * `;
   *
   * const mapBlock = YAMLParser.parseMapBlock(yaml);
   * ```
   */
  static parseMapBlock(yaml: string): MapBlock {
    // Parse YAML string to JavaScript object
    const parsed = parseYAMLOrThrow(yaml);

    normalizeOrThrow(parsed);
    // Expand geo-sugar (v1 positions) before validation, mirroring the
    // safeParseMapBlock seam. A sugar error throws on this convenience path.
    const expansion = expandSugarInMapBlock(parsed, 1);
    if ("error" in expansion) {
      throw new Error(expansion.error.message);
    }

    // Validate against MapBlockSchema
    const block = MapBlockSchema.parse(parsed);
    throwOnClassifyErrors(parsed);
    return block;
  }

  /**
   * Parse YAML string for a single map block, returning a result object
   *
   * @param yaml - YAML string to parse (should be a map block, not a full document)
   * @returns Result object with success flag and either data or errors
   *
   * @remarks
   * This is the non-throwing version of {@link parseMapBlock}. Instead of throwing
   * errors, it returns a result object that indicates success or failure.
   * Use this when you want to handle errors gracefully without try/catch.
   *
   * @example
   * ```typescript
   * const result = YAMLParser.safeParseMapBlock(yamlString);
   * if (result.success) {
   *   console.log('Map config:', result.data);
   * } else {
   *   result.errors.forEach(err => {
   *     console.error(`Error at ${err.path}: ${err.message}`);
   *   });
   * }
   * ```
   */
  static safeParseMapBlock(
    yaml: string
  ): ParseResult<MapBlock | MapBlockV2> {
    return this.parseMapBlockText(yaml, true);
  }

  /**
   * {@link safeParseMapBlock}, with `positioned: false` for the value entry
   * point: its document was built from a value, not text the author wrote, so
   * whole-document messages count items instead of quoting line numbers.
   *
   * @internal
   */
  private static parseMapBlockText(
    yaml: string | Document,
    positioned: boolean
  ): ParseResult<MapBlock | MapBlockV2> {
    try {
      return this.readMapBlock(yaml, positioned);
    } catch (error) {
      return { success: false, errors: [tooDeep(error)], warnings: [] };
    }
  }

  /** {@link parseMapBlockText}, which answers a document too deep to read rather than throwing. */
  private static readMapBlock(
    yaml: string | Document,
    positioned: boolean
  ): ParseResult<MapBlock | MapBlockV2> {
    // One materialization feeds both version detection and validation, so the
    // fan-out DoS guard (in materialize → toJSSafe) runs before the version tag
    // is ever read — a hostile v2-tagged document is refused, not expanded.
    const m = this.materialize(yaml);
    if ("error" in m) {
      return { success: false, errors: [m.error], warnings: [] };
    }
    return withNormalized(this.validateMapBlock(m, positioned), m.normalized);
  }

  /** {@link parseMapBlockText} past materialization: version, sugar, validation. */
  private static validateMapBlock(
    m: { value: unknown; doc: Document; lineCounter: LineCounter },
    positioned: boolean
  ): ParseResult<MapBlock | MapBlockV2> {
    const detected = this.detectMapVersion(m.value);
    if ("error" in detected) {
      return { success: false, errors: [detected.error], warnings: [] };
    }

    // Pre-validation seam (KTD1): expand geo-sugar on the raw block now that the
    // version is known (it drives v1 `sources`/inline vs v2 `style.sources`/
    // inline positions) but before the schema runs — so `GeoJSONSchema` (v2) /
    // `z.any()` (v1) validate the expanded `data:`, and error positions can
    // re-anchor to the authored sugar key.
    const expansion = expandSugarInMapBlock(m.value, detected.version);
    if ("error" in expansion) {
      return { success: false, errors: [expansion.error], warnings: [] };
    }
    const remaps = expansion.remaps;

    // (A layer `source:` naming no source is checked in validateAgainst,
    // ml-aot.15 / ml-aot.133, for every block type.)
    const sourceRefWarnings: ValidationWarning[] = [];
    // No basemap: valid under the Astro builders, refused by <ml-map>.
    const noBasemap = missingBasemapWarning(
      m.value,
      detected.version === 2 ? 2 : 1,
      positioned ? { doc: m.doc, lineCounter: m.lineCounter } : undefined
    );
    if (noBasemap) sourceRefWarnings.push(noBasemap);
    const pmtilesNote = pmtilesBasemapNote(
      m.value,
      detected.version === 2 ? 2 : 1,
      positioned ? { doc: m.doc, lineCounter: m.lineCounter } : undefined
    );
    if (pmtilesNote) sourceRefWarnings.push(pmtilesNote);
    // A Protomaps basemap waiting for the page's key (ml-wvt).
    const keyless = protomapsKeyWarning(
      m.value,
      detected.version === 2 ? 2 : 1,
      positioned ? { doc: m.doc, lineCounter: m.lineCounter } : undefined
    );
    if (keyless) sourceRefWarnings.push(keyless);
    const withSourceRefWarnings = <T>(result: ParseResult<T>): ParseResult<T> =>
      sourceRefWarnings.length === 0
        ? result
        : { ...result, warnings: [...result.warnings, ...sourceRefWarnings] };

    if (detected.version === 2) {
      // v2 validates against MapBlockV2Schema (U2). `resolveRefs: false`: v2
      // reuses YAML-native anchors/merge, already resolved at parse via
      // toJSSafe — the v1 `{$ref}` JSON-pointer resolution is a v1 affordance.
      // Turning the validated block into a MapModel is U3's job (the `toModel`
      // v2 branch stays a stub).
      const v2 = withFormatChecks(
        withSourceRefWarnings(
          this.validateAgainst(
            m.value,
            m.doc,
            m.lineCounter,
            MapBlockV2Schema,
            false,
            remaps,
            2
          )
        ),
        m.value,
        2,
        positioned ? { doc: m.doc, lineCounter: m.lineCounter } : undefined
      );
      // A `maplibre-yaml.*` string key the library doesn't have (0.9).
      const runtimeMap = (m.value as { runtime?: { map?: { locale?: unknown } } } | null)?.runtime?.map;
      const localeWarnings = checkLocaleKeys(
        runtimeMap?.locale,
        ["runtime", "map", "locale"],
        positioned ? { doc: m.doc, lineCounter: m.lineCounter } : undefined
      );
      // `globalState` among the map options (`state:` is the place) and a
      // function-typed option written as a value (ml-vwz).
      localeWarnings.push(
        ...mapOptionsWarnings(runtimeMap, ["runtime", "map"], positioned ? { doc: m.doc, lineCounter: m.lineCounter } : undefined)
      );
      const withLocale = localeWarnings.length === 0 ? v2 : { ...v2, warnings: [...v2.warnings, ...localeWarnings] };
      return withRuntimeKeyHints(withLocale);
    }

    // Refs are resolved here too: a standalone block carries its own
    // `sources:` record, so `{$ref: "#/sources/x"}` is meaningful in the
    // flagship `<ml-map src>` path. Leaving it unresolved passed the raw
    // `{$ref}` object to the renderer, which saw no `type` and silently added
    // nothing — a config that validated and produced no layer.
    return withFormatChecks(
      withDocumentChecks(
        withSourceRefWarnings(
          this.validateAgainst(
            m.value,
            m.doc,
            m.lineCounter,
            MapBlockSchema,
            true,
            remaps
          )
        ),
        m.value,
        "map",
        positioned ? { doc: m.doc, lineCounter: m.lineCounter } : undefined
      ),
      m.value,
      1,
      positioned ? { doc: m.doc, lineCounter: m.lineCounter } : undefined
    );
  }

  /**
   * Validate an already-parsed map block — a JSON attribute, or a config object
   * set programmatically.
   *
   * @remarks
   * The YAML entry points validate; these did not, so a well-formed object that
   * failed the schema went straight to the renderer and produced a broken map
   * with no diagnostic. Reuses the YAML pipeline on a YAML document built
   * from the value ({@link valueDocument}), so errors, unknown-key
   * suggestions and deprecation warnings are identical across every entry
   * path.
   *
   * Positions are stripped: a document built from a value has none, and a
   * line number pointing at text the author never saw would be worse than
   * none. Given a `source` (the value was read from TOML text), positions
   * point into that text instead.
   */
  static safeParseMapBlockValue(
    value: unknown,
    source?: ValueSource
  ): ParseResult<MapBlock | MapBlockV2> {
    // Before anything walks it whole: the walk over dates is as long as the value written out.
    const expansion = sharedExpansionError(value, "Config");
    if (expansion) return { success: false, errors: [expansion], warnings: [] };
    let asDocument: Document;
    try {
      // A value read from TOML (`source`) holds no date objects: the reader keeps dates as their text.
      asDocument = valueDocument(source ? value : normalizeDates(value), !source);
    } catch (error) {
      // A value that contains itself overflows the walk over dates: say where (ml-e4i).
      const cycle = source ? undefined : cyclicValueError(value, "Config");
      return {
        success: false,
        errors: [
          cycle ?? {
            path: "",
            message: `Config could not be validated: ${
              error instanceof Error ? error.message : String(error)
            }`,
          },
        ],
        warnings: [],
      };
    }

    if (source) return readingFrom(source, () => this.parseMapBlockText(asDocument, true));
    const result = this.parseMapBlockText(asDocument, false);
    const stripPosition = <T extends { line?: number; column?: number }>(
      entry: T
    ): T => {
      const { line, column, ...rest } = entry;
      return rest as T;
    };

    return withValueCycle(value, "Config", {
      ...result,
      errors: result.errors.map(stripPosition),
      warnings: result.warnings.map(stripPosition),
    });
  }

  /**
   * Parse YAML string for a scrollytelling block and validate against ScrollytellingBlockSchema
   *
   * @param yaml - YAML string to parse (should be a scrollytelling block, not a full document)
   * @returns Validated scrollytelling block object
   * @throws {Error} If YAML syntax is invalid
   * @throws {ZodError} If validation fails
   *
   * @remarks
   * This method is specifically for parsing individual scrollytelling blocks (e.g., in documentation
   * or component usage). It validates against ScrollytellingBlockSchema: one story, the unit
   * `<ml-scrollytelling>` renders.
   *
   * @example
   * ```typescript
   * const yaml = `
   * type: scrollytelling
   * id: story
   * config:
   *   center: [0, 0]
   *   zoom: 2
   *   mapStyle: "https://example.com/style.json"
   * chapters:
   *   - id: intro
   *     title: "Introduction"
   *     center: [0, 0]
   *     zoom: 3
   *     description: "Welcome to our story."
   *   - id: chapter2
   *     title: "Chapter 2"
   *     center: [10, 10]
   *     zoom: 5
   *     description: "The story continues."
   * `;
   *
   * const scrollyBlock = YAMLParser.parseScrollytellingBlock(yaml);
   * ```
   */
  static parseScrollytellingBlock(yaml: string): ScrollytellingBlock {
    // Parse YAML string to JavaScript object
    const parsed = parseYAMLOrThrow(yaml);

    normalizeOrThrow(parsed);
    // Geo-sugar on the story's layer sources (ml-ddg), as parseMapBlock does.
    const expansion = expandSugarInScrollytellingBlock(parsed);
    if ("error" in expansion) {
      throw new Error(expansion.error.message);
    }

    // Validate against ScrollytellingBlockSchema
    return ScrollytellingBlockSchema.parse(parsed);
  }

  /**
   * Parse YAML string for a scrollytelling block, returning a result object
   *
   * @param yaml - YAML string to parse (should be a scrollytelling block, not a full document)
   * @returns Result object with success flag and either data or errors
   *
   * @remarks
   * This is the non-throwing version of {@link parseScrollytellingBlock}. Instead of throwing
   * errors, it returns a result object that indicates success or failure.
   * Use this when you want to handle errors gracefully without try/catch.
   *
   * @example
   * ```typescript
   * const result = YAMLParser.safeParseScrollytellingBlock(yamlString);
   * if (result.success) {
   *   console.log('Scrollytelling config:', result.data);
   * } else {
   *   result.errors.forEach(err => {
   *     console.error(`Error at ${err.path}: ${err.message}`);
   *   });
   * }
   * ```
   */
  static safeParseScrollytellingBlock(
    yaml: string
  ): ParseResult<ScrollytellingBlock> {
    return this.parseScrollytellingText(yaml, true);
  }

  /**
   * {@link safeParseScrollytellingBlock}; `positioned` as in
   * {@link parseMapBlockText}.
   *
   * @internal
   */
  private static parseScrollytellingText(
    yaml: string | Document,
    positioned: boolean
  ): ParseResult<ScrollytellingBlock> {
    try {
      return this.readScrollytelling(yaml, positioned);
    } catch (error) {
      return { success: false, errors: [tooDeep(error)], warnings: [] };
    }
  }

  /** {@link parseScrollytellingText}, which answers a document too deep to read rather than throwing. */
  private static readScrollytelling(
    yaml: string | Document,
    positioned: boolean
  ): ParseResult<ScrollytellingBlock> {
    const m = this.materialize(yaml);
    if ("error" in m) {
      return { success: false, errors: [m.error], warnings: [] };
    }
    // ml-ddg: `location:`/`region:`/`route:` sugar on a story's sources.
    const expansion = expandSugarInScrollytellingBlock(m.value);
    if ("error" in expansion) {
      return withNormalized({ success: false, errors: [expansion.error], warnings: [] }, m.normalized);
    }
    return withNormalized(withFormatChecks(
      withDocumentChecks(
        this.validateAgainst(
          m.value,
          m.doc,
          m.lineCounter,
          ScrollytellingBlockSchema,
          false,
          expansion.remaps
        ),
        m.value,
        "scrollytelling",
        positioned ? { doc: m.doc, lineCounter: m.lineCounter } : undefined
      ),
      m.value,
      1,
      positioned ? { doc: m.doc, lineCounter: m.lineCounter } : undefined
    ), m.normalized);
  }

  /**
   * Validate an already-parsed scrollytelling block — a JSON attribute, or a
   * story object set programmatically (`<ml-scrollytelling>.story = {...}`,
   * Astro's `<Scrollytelling config>`).
   *
   * @remarks
   * The scrollytelling twin of {@link safeParseMapBlockValue}: validates a
   * YAML document built from the value, so errors, unknown-key suggestions
   * and sugar expansion are identical to the YAML entry points. Positions are
   * stripped (the value has none) unless a `source` says what text the value
   * was read from.
   */
  static safeParseScrollytellingBlockValue(
    value: unknown,
    source?: ValueSource
  ): ParseResult<ScrollytellingBlock> {
    // Before anything walks it whole: the walk over dates is as long as the value written out.
    const expansion = sharedExpansionError(value, "Story");
    if (expansion) return { success: false, errors: [expansion], warnings: [] };
    let asDocument: Document;
    try {
      // A value read from TOML (`source`) holds no date objects: the reader keeps dates as their text.
      asDocument = valueDocument(source ? value : normalizeDates(value), !source);
    } catch (error) {
      // A value that contains itself overflows the walk over dates: say where (ml-e4i).
      const cycle = source ? undefined : cyclicValueError(value, "Story");
      return {
        success: false,
        errors: [
          cycle ?? {
            path: "",
            message: `Story could not be validated: ${
              error instanceof Error ? error.message : String(error)
            }`,
          },
        ],
        warnings: [],
      };
    }

    if (source) return readingFrom(source, () => this.parseScrollytellingText(asDocument, true));
    const result = this.parseScrollytellingText(asDocument, false);
    const stripPosition = <T extends { line?: number; column?: number }>(
      entry: T
    ): T => {
      const { line, column, ...rest } = entry;
      return rest as T;
    };

    return withValueCycle(value, "Story", {
      ...result,
      errors: result.errors.map(stripPosition),
      warnings: result.warnings.map(stripPosition),
    });
  }

  /**
   * Detect the document type of a YAML string and validate it against the
   * matching schema
   *
   * @param yaml - YAML string to parse (a map block or a scrollytelling block)
   * @returns Discriminated result with the detected block type and the corresponding safeParse result
   *
   * @remarks
   * Dispatches on the document's top-level `type:` field:
   *
   * - `type: map` → {@link safeParseMapBlock}
   * - `type: scrollytelling` → {@link safeParseScrollytellingBlock}
   *
   * Any other `type:` value produces a failure result listing the valid
   * values, as does a document without one. A multi-page `pages:` document
   * (removed in 0.11, ml-cxo) fails with one error saying to write one
   * document per page. This method never throws.
   *
   * A `source` says that `yaml` was synthesized from a value read from other
   * text (TOML): positions then point into that text.
   *
   * @example
   * ```typescript
   * const { blockType, result } = YAMLParser.safeParseAny(yamlString);
   * if (!result.success) {
   *   result.errors.forEach(err => console.error(`${err.path}: ${err.message}`));
   * } else if (blockType === 'map') {
   *   renderMap(result.data);
   * }
   * ```
   */
  static safeParseAny(yaml: string, source?: ValueSource): SafeParseAnyResult {
    return source ? readingFrom(source, () => this.parseAny(yaml)) : this.parseAny(yaml);
  }

  /**
   * {@link safeParseAny} for a value read from other text: the TOML reader's
   * value, with the reader's positions (`source`), validated as a YAML
   * document built from it ({@link valueDocument}), never written out as
   * YAML (ml-7qa.5 U5).
   *
   * @internal For `parseDocumentText` (parser/document-text.ts).
   */
  static safeParseAnyValue(value: unknown, source: ValueSource): SafeParseAnyResult {
    const expansion = sharedExpansionError(value, "Document");
    if (expansion) return { blockType: "unknown", result: { success: false, errors: [expansion], warnings: [] } };
    let asDocument: Document;
    try {
      asDocument = valueDocument(value, false);
    } catch (error) {
      const message = `Document could not be validated: ${error instanceof Error ? error.message : String(error)}`;
      return { blockType: "unknown", result: { success: false, errors: [{ path: "", message }], warnings: [] } };
    }
    return readingFrom(source, () => this.parseAny(asDocument));
  }

  /** {@link safeParseAny} on YAML text or a document built from a value. */
  private static parseAny(yaml: string | Document): SafeParseAnyResult {
    try {
      return this.readAny(yaml);
    } catch (error) {
      return { blockType: "unknown", result: { success: false, errors: [tooDeep(error)], warnings: [] } };
    }
  }

  /** {@link parseAny}, which answers a document too deep to read rather than throwing. */
  private static readAny(yaml: string | Document): SafeParseAnyResult {
    // Parse once (with a LineCounter) to inspect the top-level `type:`
    // discriminator and surface positioned syntax errors.
    const { doc: yamlDoc, lineCounter, syntaxError } = this.parseToDocument(yaml);
    if (syntaxError) {
      return {
        blockType: "unknown",
        result: { success: false, errors: [syntaxError], warnings: [] },
      };
    }

    // Same guarded materialization as every other entry point. This is the
    // dispatcher `mlym validate` and the preview server call, and its own
    // contract says it never throws — an earlier version left it bare.
    const materialized = toJSSafe(yamlDoc, typeof yaml === "string" ? yaml : undefined, lineCounter);
    if ("error" in materialized) {
      return {
        blockType: "unknown",
        result: { success: false, errors: [materialized.error], warnings: [] },
      };
    }
    const parsed = materialized.value;
    const doc =
      parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    const type = doc?.type;

    if (type === "map") {
      return {
        blockType: "map",
        result: typeof yaml === "string" ? this.safeParseMapBlock(yaml) : this.parseMapBlockText(yaml, true),
      };
    }

    if (type === "scrollytelling") {
      return {
        blockType: "scrollytelling",
        result:
          typeof yaml === "string" ? this.safeParseScrollytellingBlock(yaml) : this.parseScrollytellingText(yaml, true),
      };
    }

    // Treat a present-but-null `type:` (e.g. `type:` with no value) the same as
    // a missing one, so it falls through to the shape-based hints below rather
    // than being reported as `Unknown block type: null`.
    if (type != null) {
      const hint =
        typeof type === "string" ? suggest(type, BLOCK_TYPES) : undefined;
      return {
        blockType: "unknown",
        result: {
          success: false,
          errors: [
            {
              path: "type",
              message:
                `Unknown block type: ${JSON.stringify(type)}. ` +
                `Expected one of: ${BLOCK_TYPES.join(", ")}.` +
                (hint ? ` Did you mean "${hint}"?` : ""),
              ...(hint ? { suggestion: hint } : {}),
            },
          ],
          warnings: [],
        },
      };
    }

    // A multi-page `pages:` document (removed in 0.11, ml-cxo): one error,
    // at the key, saying what to write instead.
    if (doc !== null && "pages" in doc) {
      const pos = positionForKey(yamlDoc, lineCounter, [], "pages");
      return {
        blockType: "unknown",
        result: {
          success: false,
          errors: [
            {
              path: "pages",
              code: "schema",
              message: MULTI_PAGE_MESSAGE,
              ...(pos ? { line: pos.line, column: pos.column } : {}),
            },
          ],
          warnings: [],
        },
      };
    }

    // A block whose `type:` line was deleted (ml-aot.62): its shape says
    // which one it was, so say what to add -- the same words the block
    // parsers use, so `mlym validate` and the browser card agree.
    if (doc !== null && ("chapters" in doc || "config" in doc || "layers" in doc)) {
      return {
        blockType: "unknown",
        result: {
          success: false,
          errors: [
            {
              path: "type",
              message: missingTypeMessage("chapters" in doc ? "scrollytelling" : "map"),
            },
          ],
          warnings: [],
        },
      };
    }

    return {
      blockType: "unknown",
      result: {
        success: false,
        errors: [
          {
            path: "",
            message:
              'Unable to determine document type. Expected a block with "type: map" or "type: scrollytelling".',
          },
        ],
        warnings: [],
      },
    };
  }

  /**
   * Resolve $ref references to global layers and sources
   *
   * @param config - Configuration object with potential references
   * @returns Configuration with all references resolved
   * @throws {Error} If a reference cannot be resolved
   *
   * @remarks
   * References use JSON Pointer-like syntax: `#/layers/layerName` or `#/sources/sourceName`.
   * This method walks the configuration tree, finds all objects with a `$ref` property,
   * looks up the referenced item in `config.layers` or `config.sources`, and replaces
   * the reference object with the actual item.
   *
   * ## Reference Syntax
   *
   * - `#/sources/mySource` - Reference to a source in the document's top-level `sources:` record
   * - `#/layers/myLayer` - Reference to an entry of a top-level `layers:` record. A map or
   *   story document's `layers:` is a list, so this never resolves there; validation reports it.
   *
   * @example
   * ```typescript
   * const block = {
   *   type: 'map',
   *   sources: {
   *     quakes: { type: 'geojson', url: 'https://example.com/quakes.geojson' }
   *   },
   *   layers: [{ id: 'dots', type: 'circle', source: { $ref: '#/sources/quakes' } }]
   * };
   *
   * const resolved = YAMLParser.resolveReferences(block);
   * // resolved.layers[0].source now contains the full source object
   * ```
   */
  static resolveReferences<T extends RefScope>(config: T): T {
    /**
     * Recursively walk an object and resolve references
     */
    const resolveInObject = (obj: any): any => {
      // Handle null/undefined
      if (obj == null) return obj;

      // Handle arrays
      if (Array.isArray(obj)) {
        return obj.map((item) => resolveInObject(item));
      }

      // Handle objects
      if (typeof obj === "object") {
        // Check if this is a reference object
        if ("$ref" in obj && typeof obj.$ref === "string") {
          const ref = obj.$ref;

          // Parse reference: #/layers/layerName or #/sources/sourceName
          const match = ref.match(/^#\/(layers|sources)\/(.+)$/);
          if (!match) {
            throw new Error(
              `Invalid reference format: ${ref}. Expected #/layers/name or #/sources/name`
            );
          }

          const [, section, name] = match;

          // Look up the referenced item. A list (a map or story block's
          // `layers:`) is not a record: `#/layers/0` must not duplicate layer
          // 0, nor `#/layers/length` paste a number into the layers.
          const record = section === "layers" ? config.layers : config.sources;
          if (!record || typeof record !== "object" || Array.isArray(record) || !(name in record)) {
            throw new Error(refNotFoundMessage(ref, section as "layers" | "sources", record));
          }
          return (record as Record<string, unknown>)[name];
        }

        // Recursively process all properties
        const resolved: any = {};
        for (const [key, value] of Object.entries(obj)) {
          resolved[key] = resolveInObject(value);
        }
        return resolved;
      }

      // Primitives
      return obj;
    };

    return resolveInObject(config);
  }

  /**
   * Format Zod validation errors into user-friendly messages
   *
   * @param error - Zod validation error
   * @returns Array of formatted error objects
   *
   * @remarks
   * This method transforms Zod's internal error format into human-readable
   * messages with clear paths and descriptions. It handles various Zod error
   * types and provides appropriate messages for each.
   *
   * ## Error Type Handling
   *
   * - `invalid_type`: Type mismatch (e.g., expected number, got string)
   * - `invalid_union_discriminator`: Invalid discriminator for union types
   * - `invalid_union`: None of the union options matched
   * - `too_small`: Value below minimum (arrays, strings, numbers)
   * - `too_big`: Value above maximum
   * - `invalid_string`: String format validation failed
   * - `custom`: Custom validation refinement failed
   *
   * @example
   * ```typescript
   * try {
   *   MapBlockSchema.parse(invalidConfig);
   * } catch (error) {
   *   if (error instanceof ZodError) {
   *     const formatted = YAMLParser.formatZodErrors(error);
   *     formatted.forEach(err => {
   *       console.error(`${err.path}: ${err.message}`);
   *     });
   *   }
   * }
   * ```
   */
  private static formatZodErrors(
    error: ZodError,
    ctx?: {
      doc: Document;
      lineCounter: LineCounter;
      value: unknown;
      remaps?: SugarRemap[];
    }
  ): ParseError[] {
    // Several issues can explain one value the same way (two out-of-range
    // numbers in one `bounds:`, ml-aot.76): list each message once.
    const seen = new Set<string>();
    return error.errors.map((err) => {
      const formatted = this.formatIssue(err, ctx);
      // `chapters.3` is the fourth chapter: name it the way the author sees
      // it, counted from 1 and by id (ml-aot.52). The path stays as is.
      // A reader sees this message without the 0-based path in front of it
      // (`displayPath`), so the field is named in the message itself unless
      // the message already starts with it (`center needs square brackets…`).
      const chapter = /^chapters\.(\d+)(?:\.(.*))?$/.exec(formatted.path);
      if (chapter && ctx && !formatted.message.startsWith("Chapter ")) {
        const label = chapterLabel(valueAtPath(ctx.value, ["chapters"]), Number(chapter[1]));
        const rest = chapter[2];
        const field = rest?.split(".").pop();
        const named =
          !rest ||
          (field !== undefined &&
            (new RegExp(`^${escapeRegExp(field)}[: ]`).test(formatted.message) ||
              formatted.message.includes(`"${field}"`)));
        return {
          ...formatted,
          message: named ? `${label}: ${formatted.message}` : `${label}, ${rest}: ${formatted.message}`,
        };
      }
      // `config.theme: theme: "blue" is not one of …` -- the path already
      // names the field; don't say it twice.
      const last = formatted.path.split(".").pop();
      if (last && formatted.message.startsWith(`${last}: `)) {
        return { ...formatted, message: formatted.message.slice(last.length + 2) };
      }
      return formatted;
    }).filter((entry) => {
      const key = `${entry.path}\u0000${entry.message}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  /**
   * Format one Zod issue (see {@link formatZodErrors}).
   *
   * @internal
   */
  private static formatIssue(
    err: ZodIssue,
    ctx?: {
      doc: Document;
      lineCounter: LineCounter;
      value: unknown;
      remaps?: SugarRemap[];
    }
  ): ParseError {
    {
      // Re-anchor a schema error on a sugar-synthesized `data:` back to the
      // authored sugar key (KTD1a). The internal `err.path` is left untouched
      // for the value lookups below (they index the *mutated* value, which does
      // carry `data`); only the reported path and position use the sugar key's
      // real AST node. The deeper Feature sub-path is truncated — it has no node
      // in the source — so the caret lands on the sugar key.
      const anchoredPath = remapSugarPath(err.path, ctx?.remaps);
      const path = anchoredPath.join(".");

      let message: string;
      switch (err.code) {
        case "invalid_type": {
          // A required key is missing and a sibling is a likely misspelling
          // of it (`centre:` for `center:`): the typo is the error to report,
          // not the missing key (ml-okw).
          if (err.received === "undefined" && ctx) {
            const misspelled = misspelledKeyError(err.path, ctx);
            if (misspelled) return misspelled;
          }
          // A required key that is simply absent: say it is missing and show
          // the line to add, not "Expected array, got undefined" (ml-aot.52).
          message =
            err.received === "undefined"
              ? missingKeyMessage(err.path, String(err.expected), ctx?.value)
              : (bracketlessPairMessage(err, ctx?.value) ??
                `Expected ${err.expected}, got ${err.received}`);
          break;
        }

        case "invalid_enum_value": {
          // A message the schema wrote itself (`fetchStrategy: build` says
          // what to write instead) beats the generic one; zod's own default
          // starts "Invalid enum value." (ml-cxo).
          if (err.message && !err.message.startsWith("Invalid enum value")) {
            message = err.message;
            break;
          }
          // `alignment: middle`: name the field, list the values in plain
          // words and suggest the likely one (ml-aot.62).
          const key = String(err.path[err.path.length - 1] ?? "value");
          const options = err.options.map(String);
          const received = String(err.received);
          const hint = enumHint(received, options);
          // Named here; formatZodErrors drops the name again when the
          // reported path already ends with it (`config.theme: "blue" …`).
          message =
            `${key}: "${received}" is not one of ${options.join(", ")}.` +
            (hint ? ` Did you mean "${hint}"?` : "");
          break;
        }

        case "invalid_union_discriminator": {
          const received = ctx
            ? valueAtPath(ctx.value, err.path)
            : undefined;
          message = this.unknownTypeOrFallback(
            err.options as unknown[],
            received,
            `Invalid type. Expected one of: ${(err.options as unknown[]).join(
              ", "
            )}`
          );
          break;
        }

        case "invalid_union": {
          // Bounds in neither form (ml-aot.76): say which order, and give the
          // swapped value when latitude and longitude look swapped.
          const bounds = boundsIssue(err.path, ctx?.value);
          if (bounds) return withPosition(bounds, ctx);
          // A source of a known type with a key of the wrong type
          // (`load: { overviews: "no" }`): report it at that key.
          const key = sourceKeyTypeIssue(err, ctx?.value);
          if (key) return this.formatIssue(key, ctx);
          message = this.formatUnionError(err, ctx);
          if (message === UNION_FALLBACK) {
            // Report the failure inside the union instead of the union
            // itself: `layers.0.paint.circle-color: "bleu" is not a colour
            // name`, not `layers.0: Value does not match any of the
            // expected formats` (ml-okw).
            const deeper = mostSpecificUnionIssue(err);
            if (deeper) return this.formatIssue(deeper, ctx);
            message = sameSpotTypeMessage(err, ctx?.value) ?? message;
          }
          break;
        }

        case "too_small":
        case "too_big": {
          // A number out of range inside bounds (ml-aot.76): one message for
          // the whole value, naming the order, with the swapped did-you-mean.
          const bounds = boundsIssue(err.path, ctx?.value);
          if (bounds) return withPosition(bounds, ctx);
          if (err.code === "too_big") {
            message = tooBigMessage(err, ctx?.value);
            break;
          }
          if (err.type === "array") {
            message = `Array must have at least ${err.minimum} element(s)`;
          } else if (err.type === "string") {
            message = `String must have at least ${err.minimum} character(s)`;
          } else {
            // `.positive()` / `.gt()` are exclusive: 0 fails "> 0", it satisfies ">= 0".
            message = err.inclusive
              ? `Value must be >= ${err.minimum}`
              : `Value must be greater than ${err.minimum}`;
            const swap = lngLatSwapHint(err.path, ctx?.value);
            if (swap) message += `. ${swap}`;
          }
          break;
        }

        case "invalid_string":
          // A message the schema wrote itself (the source-URL and chapter-
          // media regexes say what to write instead) beats a generic one.
          // zod's own defaults are "Invalid" (regex) and "Invalid <check>";
          // anything else came from the schema (ml-zft, ml-aot.6).
          if (
            err.message &&
            err.message !== "Invalid" &&
            err.message !== `Invalid ${String(err.validation)}`
          ) {
            message = err.message;
          } else if (err.validation === "url") {
            message = "Invalid URL format";
          } else if (err.validation === "email") {
            message = "Invalid email format";
          } else {
            message = `Invalid string format: ${err.validation}`;
          }
          break;

        case "custom": {
          // A half-open `maxBounds` longitude (ml-vwz): the schema's refine
          // fires on the whole value, so zod reports it rather than the
          // union; the bounds helper says what to write.
          const bounds = boundsIssue(err.path, ctx?.value);
          if (bounds) return withPosition(bounds, ctx);
          message = err.message || "Validation failed";
          break;
        }

        case "not_finite": {
          // An infinite number inside `bounds:` (only `maxBounds` may leave
          // longitude open, ml-vwz): one message for the whole value.
          const bounds = boundsIssue(err.path, ctx?.value);
          if (bounds) return withPosition(bounds, ctx);
          message = "Number must be finite";
          break;
        }

        case "invalid_literal": {
          // `type: Map` — say what was expected AND that case matters.
          const expected = JSON.stringify(err.expected);
          const received = valueAtPath(ctx?.value, err.path);
          // The `type:` line was deleted: say that, the same way every entry
          // point does (see missingTypeMessage), with no line to point at.
          if (
            received === undefined &&
            err.path.length === 1 &&
            err.path[0] === "type" &&
            typeof err.expected === "string"
          ) {
            return { path: "type", message: missingTypeMessage(err.expected) };
          }
          message = `Expected ${expected}`;
          if (received !== undefined) message += `, got ${JSON.stringify(received)}`;
          if (
            typeof received === "string" &&
            typeof err.expected === "string" &&
            received.toLowerCase() === err.expected.toLowerCase()
          ) {
            message += ` (values are case-sensitive: write ${expected})`;
          }
          break;
        }

        default:
          message = err.message || "Validation error";
      }

      const pos = ctx
        ? positionForPath(ctx.doc, ctx.lineCounter, anchoredPath)
        : undefined;

      return {
        path,
        message,
        ...(pos ? { line: pos.line, column: pos.column } : {}),
      };
    }
  }

  /**
   * Build a friendly "unknown layer/source type" message when a discriminator
   * option list matches the layer or source vocabulary; otherwise return the
   * supplied fallback.
   *
   * @internal
   */
  private static unknownTypeOrFallback(
    options: unknown[],
    received: unknown,
    fallback: string
  ): string {
    const kind = typeKindForOptions(options);
    if (kind === "layer") {
      return unknownTypeMessage("layer", received, LAYER_TYPES);
    }
    if (kind === "source") {
      return unknownTypeMessage("source", received, SOURCE_TYPES);
    }
    return fallback;
  }

  /**
   * Format a Zod `invalid_union` issue, surfacing a nested discriminator failure
   * (e.g. a layer or source object with a bad `type`) as a friendly
   * unknown-type message with did-you-mean.
   *
   * @internal
   */
  private static formatUnionError(
    err: ZodIssue & { code: "invalid_union" },
    ctx?: { doc: Document; lineCounter: LineCounter; value: unknown }
  ): string {
    const fallback = UNION_FALLBACK;
    const value = ctx?.value;

    // 1) A discriminated union failing on its discriminator (a layer with an
    //    unknown `type`, wrapped in the layer-or-reference union). Nested Zod
    //    union issue paths are absolute, so use them as-is.
    const disc = findDiscriminatorIssue(err.unionErrors);
    if (disc) {
      const received = valueAtPath(value, disc.path);
      const message = this.unknownTypeOrFallback(
        disc.options as unknown[],
        received,
        fallback
      );
      if (message !== fallback) return message;
    }

    // 2) A source object with a bad `type`. The source union is a plain union,
    //    so its members fail with `invalid_literal` on `type` rather than a
    //    discriminator issue. This can surface at the source path directly
    //    (root/block `sources:`) or nested inside a layer error (inline
    //    `source:`) — search the whole union-error tree for it.
    const sourceTypePath =
      findSourceTypeIssuePath(err.unionErrors) ??
      // ...or the union node itself is the source (e.g. `sources: { s: {...} }`).
      (looksLikeSourcePath(err.path) &&
      isObjectWithType(valueAtPath(value, err.path))
        ? [...err.path, "type"]
        : undefined);

    if (sourceTypePath) {
      const received = valueAtPath(value, sourceTypePath);
      // Only a *genuinely unknown* type gets the "Unknown source type" message.
      // A source with a VALID type that fails for another reason (e.g. a
      // geojson source missing url/data, or an image source missing
      // coordinates) makes every *sibling* branch emit an `invalid_literal`
      // on `type` — mining those would wrongly report the valid type as
      // unknown AND hide the real failure. Surface the real error instead.
      if (
        typeof received !== "string" ||
        !(SOURCE_TYPES as readonly string[]).includes(received)
      ) {
        return unknownTypeMessage("source", received, SOURCE_TYPES);
      }
      const match = findMatchingSourceBranch(err.unionErrors);
      if (match) {
        // The message is reported at the union's path (the source), not the
        // field's, so keep the field's name in it (`encoding: "srtm" …`).
        const issue = match.errors[0];
        if (issue) return this.formatIssue(issue).message;
      }
    }

    return fallback;
  }
}

/** The generic message for a union no branch of which matched. */
/** What to write for the required keys students leave out most. */
const MISSING_KEY_EXAMPLES: Record<string, string> = {
  center: "center: [longitude, latitude]",
  zoom: "zoom: 12 (a number from 0 to 24)",
  id: "id: a-short-name",
  title: 'title: "…"',
  type: "type: …",
  config: "a config: block with center:, zoom: and mapStyle:",
  chapters: "a chapters: list",
  layers: "layers: [] (or a list of layers)",
  source: "source: (a source name or an inline source)",
  pmtiles: "pmtiles: data/basemap.pmtiles (the path or URL of a Protomaps basemap .pmtiles file)",
};

/**
 * `Chapter 3 ("bridge") is missing center: — add center: [longitude, latitude].`
 * The owner is named the way the author sees it: chapters counted from 1 and
 * by id, a layer by id, otherwise the parent key.
 */
function missingKeyMessage(
  path: (string | number)[],
  expected: string,
  value: unknown
): string {
  const key = String(path[path.length - 1]);
  const parent = path.slice(0, -1);
  let owner: string;
  const chapterAt = parent.length === 2 && parent[0] === "chapters" && typeof parent[1] === "number";
  const layerAt = parent.length >= 2 && parent[parent.length - 2] === "layers" && typeof parent[parent.length - 1] === "number";
  if (chapterAt) {
    owner = chapterLabel(valueAtPath(value, ["chapters"]), parent[1] as number);
  } else if (layerAt) {
    const layer = valueAtPath(value, parent) as Record<string, unknown> | undefined;
    const id = layer && typeof layer["id"] === "string" ? layer["id"] : undefined;
    owner = id ? `Layer "${id}"` : `Layer ${(parent[parent.length - 1] as number) + 1}`;
  } else if (parent.length === 0) {
    owner = "The document";
  } else {
    owner = String(parent[parent.length - 1]);
  }
  const example = MISSING_KEY_EXAMPLES[key];
  return example
    ? `${owner} is missing ${key}: — add ${example}.`
    : `${owner} is missing ${key}: (required; expected ${expected === "object" ? "a block of keys" : `a${/^[aeiou]/.test(expected) ? "n" : ""} ${expected}`}).`;
}

/**
 * Merge the whole-document checks ({@link checkDocument}) into a block's
 * result: their warnings join the schema's, and a duplicate id fails the
 * document (ml-aot.46/.48/.51).
 */
function withDocumentChecks<T>(
  result: ParseResult<T>,
  value: unknown,
  kind: "map" | "scrollytelling",
  positions: { doc: Document; lineCounter: LineCounter } | undefined
): ParseResult<T> {
  const checks = checkDocument(value, kind, positions, [...result.errors, ...result.warnings]);
  if (checks.errors.length === 0 && checks.warnings.length === 0) return result;
  const warnings = [...result.warnings, ...checks.warnings];
  if (checks.errors.length === 0) return { ...result, warnings };
  return { success: false, errors: [...result.errors, ...checks.errors], warnings };
}

/**
 * Merge the `light.sun` checks (ml-3mwb U3, the `sun` slot, loaded by
 * validateAgainst for a document with one): each replaces the schema's
 * error at its path (a `time: "3pm"` fails the pattern too), so a mistake
 * reads once, in the check's words.
 */
function withSunChecks<T>(
  result: ParseResult<T>,
  value: unknown,
  version: 1 | 2,
  positions: { doc: Document; lineCounter: LineCounter } | undefined
): ParseResult<T> {
  const errors = extensionSlot("sun")?.checkSun(value, version, positions);
  if (!errors?.length) return result;
  const paths = new Set(errors.map((e) => e.path));
  return { success: false, errors: [...result.errors.filter((e) => !paths.has(e.path)), ...errors], warnings: result.warnings } as ParseResult<T>;
}

/**
 * Merge the cloud-native source checks ({@link checkSourceFormats}, ml-cnv)
 * into a block's result: a format on a source type that can't draw it, or
 * live data on a FlatGeobuf or GeoParquet source, fails the document; the rest warn.
 */
function withFormatChecks<T>(
  result: ParseResult<T>,
  value: unknown,
  version: 1 | 2,
  positions: { doc: Document; lineCounter: LineCounter } | undefined
): ParseResult<T> {
  result = withSunChecks(result, value, version, positions);
  // The `source-checks` slot (ml-7qa.5 U2): validateAgainst loaded it for a
  // document whose sources need it; for any other they find nothing.
  const ext = extensionSlot("source-checks");
  if (!ext) return result;
  const checks = ext.checkSourceFormats(value, version, positions);
  // COG sources (ml-cnv.2): colorRamp/encoding checks, and tileSize 256
  // unless the author wrote one.
  const cog = ext.checkCogSources(value, version, positions);
  if (result.success) ext.applyCogDefaults(result.data, value, version);
  checks.errors.push(...cog.errors);
  // Grid sources (ml-nb1.2): geometry, range, nodata, bands, `format:`, and
  // a layer drawn over a grid.
  const grid = ext.checkGridSources(value, version, positions);
  checks.errors.push(...grid.errors);
  // STAC references (ml-37r.10): `stac:` on a source type that cannot use it.
  const stac = ext.checkStacSources(value, version, positions);
  checks.errors.push(...stac.errors);
  // Time parameters and `{key}` URL templates (ml-nb1.4 U6).
  const time = ext.checkTimeParameters(value, version, positions);
  checks.errors.push(...time.errors);
  checks.warnings.push(...time.warnings);
  // 3D Tiles sources and layers (ml-3mwb.7.17): url/provider, the Google basemap rule, fallbacks.
  const tiles = ext.checkTilesSources(value, version, positions);
  checks.errors.push(...tiles.errors);
  checks.warnings.push(...tiles.warnings);
  // A specific colorRamp warning, or a grid error (`format:` on a grid), or a
  // stac error, replaces the generic "Unknown key" one at the same key.
  const specific = new Set([...cog.warnings, ...grid.errors, ...stac.errors].map((w) => w.path));
  result = { ...result, warnings: result.warnings.filter((w) => !specific.has(w.path)) };
  checks.warnings.push(...cog.warnings);
  if (checks.errors.length === 0 && checks.warnings.length === 0) return result;
  const warnings = [...result.warnings, ...checks.warnings];
  if (checks.errors.length === 0) return { ...result, warnings };
  const seen = new Set(result.errors.map((e) => `${e.path}\u0000${e.message}`));
  const added = checks.errors.filter((e) => !seen.has(`${e.path}\u0000${e.message}`));
  return { success: false, errors: [...result.errors, ...added], warnings } as ParseResult<T>;
}

/**
 * A v2 source carrying one of maplibre-yaml's own source keys (`colorRamp:`,
 * `format:`, `load:`, `columns:`, `refresh:`, …) in its style body instead of
 * under `runtime:`: say where it goes, not just "Unknown key" — the key is a
 * real one, in the wrong place (ml-aot.123).
 */
function withRuntimeKeyHints<T>(result: ParseResult<T>): ParseResult<T> {
  const runtimeKeys: readonly string[] = SOURCE_RUNTIME_KEYS;
  let changed = false;
  const warnings = result.warnings.map((w) => {
    const m = /^style\.(?:sources\.[^.]+|layers\.\d+\.source)\.([^.]+)$/.exec(w.path);
    const key = m?.[1];
    if (!key || !runtimeKeys.includes(key) || w.message !== `Unknown key "${key}".`) return w;
    changed = true;
    return {
      ...w,
      message:
        `${key}: is a maplibre-yaml key, not a MapLibre style one: in a version 2 document it goes ` +
        `under the source's runtime: block (runtime: { ${key}: … }), next to the style keys.`,
    };
  });
  return changed ? { ...result, warnings } : result;
}

const UNION_FALLBACK = "Value does not match any of the expected formats";

/** Issue codes that only say "wrong type", as opposed to a refined check. */
const TYPE_ONLY_CODES = new Set<string>([
  "invalid_type",
  "invalid_literal",
  "invalid_union_discriminator",
  "unrecognized_keys",
]);

/**
 * The issue inside a failed union that best explains the failure, or
 * `undefined` when the union itself is the most specific place to report.
 *
 * @remarks
 * A layer is `LayerSchema | LayerReferenceSchema`: a bad paint value fails
 * the first branch deep inside (`paint.circle-color`) and the second at the
 * top (`$ref` missing). The deepest issue wins; at equal depth, a refinement
 * (`custom` — the value had the right type but failed a check, like an
 * unknown colour name) beats a plain type mismatch from a sibling branch.
 */
function mostSpecificUnionIssue(
  err: ZodIssue & { code: "invalid_union" }
): ZodIssue | undefined {
  let best: ZodIssue | undefined;
  let bestScore = -1;
  for (const branch of err.unionErrors) {
    for (const issue of branch.issues) {
      const specific = TYPE_ONLY_CODES.has(issue.code) ? 0 : 1;
      const score = issue.path.length * 2 + specific;
      if (score > bestScore) {
        bestScore = score;
        best = issue;
      }
    }
  }
  if (!best) return undefined;
  const deeper = best.path.length > err.path.length;
  const refined = best.path.length === err.path.length && !TYPE_ONLY_CODES.has(best.code);
  return deeper || refined ? best : undefined;
}

/**
 * When every branch of a union failed only on type, at the union's own
 * spot, list what was expected: `Expected number or array, got string`. A
 * quoted number or one with a unit (`"10px"`) gets the plain-number fix.
 */
function sameSpotTypeMessage(
  err: ZodIssue & { code: "invalid_union" },
  root: unknown
): string | undefined {
  const issues = err.unionErrors.flatMap((branch) => branch.issues);
  if (issues.length === 0) return undefined;
  const samePath = (issue: ZodIssue) =>
    issue.path.length === err.path.length &&
    issue.path.every((segment, i) => segment === err.path[i]);
  if (!issues.every((issue) => issue.code === "invalid_type" && samePath(issue))) {
    return undefined;
  }
  const typed = issues as Array<ZodIssue & { code: "invalid_type" }>;
  const expected = [...new Set(typed.map((issue) => String(issue.expected)))];
  const received = String(typed[0]!.received);
  let message = `Expected ${expected.join(" or ")}, got ${received}`;
  const value = valueAtPath(root, err.path);
  if (expected.includes("number") && typeof value === "string") {
    const numeric = value.match(/^\s*(-?\d+(?:\.\d+)?)\s*[a-z%]*\s*$/i);
    if (numeric) message += `. Write a plain number, without quotes or units: ${numeric[1]}`;
  }
  return message;
}

/**
 * A `[longitude, latitude]` pair whose latitude is out of range but which
 * reads correctly swapped (`[39, -98]`) gets the swapped suggestion.
 */
/**
 * `center: -73.982, 40.743` -- two numbers with no brackets, which YAML reads
 * as the string "-73.982, 40.743" (ml-aot.62): show the bracketed line.
 */
function bracketlessPairMessage(
  err: ZodIssue & { code: "invalid_type" },
  root: unknown
): string | undefined {
  if (err.expected !== "array" || err.received !== "string") return undefined;
  const raw = valueAtPath(root, err.path);
  if (typeof raw !== "string") return undefined;
  const numbers = raw.split(",").map((part) => part.trim());
  if (numbers.length < 2 || numbers.length > 4) return undefined;
  if (!numbers.every((n) => /^[-+]?\d+(\.\d+)?$/.test(n))) return undefined;
  const key = String(err.path[err.path.length - 1]);
  return `${key} needs square brackets: ${key}: [${numbers.join(", ")}]`;
}

/** Everyday words for an enum value an author is likely to type instead. */
const ENUM_SYNONYMS: Record<string, string> = {
  // `format:` (ml-cnv): the file extension or another name for the format.
  fgb: "flatgeobuf",
  parquet: "geoparquet",
  geotiff: "cog",
  tif: "cog",
  tiff: "cog",
  middle: "center",
  mid: "center",
  centre: "center",
  centred: "center",
  centered: "center",
  wide: "full",
  fullwidth: "full",
  "full-width": "full",
  "full width": "full",
};

/** A did-you-mean for an enum value: a synonym, a case slip, or a near spelling. */
function enumHint(received: string, options: string[]): string | undefined {
  const lower = received.trim().toLowerCase();
  const synonym = ENUM_SYNONYMS[lower];
  if (synonym && options.includes(synonym)) return synonym;
  const sameCase = options.find((o) => o.toLowerCase() === lower);
  if (sameCase) return sameCase;
  return suggest(received, options);
}

/**
 * Parse YAML (or JSON) text and materialize it with validation's guards —
 * the merge fan-out refusal and the alias budget ({@link toJSSafe}) — and
 * nothing else: no normalization, no validation. The syntax error is
 * {@link YAMLParser}'s own, with its line, column and explanations.
 *
 * @internal For `readDocumentValue` (parser/document-value.ts).
 */
export function materializeYamlValue(yaml: string): { value: unknown } | { error: ParseError } {
  try {
    // parseToDocument is private to the class's API, not to this module.
    const { doc, lineCounter, syntaxError } = YAMLParser["parseToDocument"](yaml);
    if (syntaxError) return { error: syntaxError };
    return toJSSafe(doc, yaml, lineCounter);
  } catch (error) {
    return { error: tooDeep(error) };
  }
}

/**
 * The document has no `type:` line (ml-aot.62). One wording for the browser
 * card and `mlym validate`, whichever entry point found it.
 */
export function missingTypeMessage(expected: string): string {
  const other = expected === "scrollytelling" ? "map" : "scrollytelling";
  return (
    `The document is missing type: at the top — add type: ${expected} as its first ` +
    `line (or type: ${other}, for a ${other === "map" ? "single map" : "story"}).`
  );
}

function tooBigMessage(err: ZodIssue & { code: "too_big" }, root: unknown): string {
  if (err.type === "array") return `Array must have at most ${err.maximum} element(s)`;
  if (err.type === "string") return `String must have at most ${err.maximum} character(s)`;
  let message = err.inclusive ? `Value must be <= ${err.maximum}` : `Value must be less than ${err.maximum}`;
  const swap = lngLatSwapHint(err.path, root);
  if (swap) message += `. ${swap}`;
  return message;
}

/**
 * For an issue at or inside a `bounds:`/`maxBounds:` value (the value
 * itself, or a number or corner within it), the whole value's problem in
 * words (ml-aot.76), reported at the bounds key.
 */
function boundsIssue(
  path: (string | number)[],
  root: unknown
): { path: (string | number)[]; message: string } | undefined {
  if (root === undefined) return undefined;
  for (let depth = 0; depth <= 2 && depth < path.length; depth++) {
    const at = path.length - 1 - depth;
    const key = path[at];
    if (key !== "bounds" && key !== "maxBounds") continue;
    if (!path.slice(at + 1).every((segment) => typeof segment === "number")) return undefined;
    const keyPath = path.slice(0, at + 1);
    const message = boundsProblem(valueAtPath(root, keyPath), key);
    return message ? { path: keyPath, message } : undefined;
  }
  return undefined;
}

/** `{ path, message }` with the source position of `path`, as formatIssue returns. */
function withPosition(
  found: { path: (string | number)[]; message: string },
  ctx: { doc: Document; lineCounter: LineCounter; remaps?: SugarRemap[] } | undefined
): ParseError {
  const anchored = remapSugarPath(found.path, ctx?.remaps);
  const pos = ctx ? positionForPath(ctx.doc, ctx.lineCounter, anchored) : undefined;
  return {
    path: anchored.join("."),
    message: found.message,
    ...(pos ? { line: pos.line, column: pos.column } : {}),
  };
}

function lngLatSwapHint(
  path: (string | number)[],
  root: unknown
): string | undefined {
  if (path[path.length - 1] !== 1) return undefined;
  const pair = valueAtPath(root, path.slice(0, -1));
  if (!Array.isArray(pair) || pair.length < 2 || pair.length > 3) return undefined;
  const [first, second] = pair;
  if (typeof first !== "number" || typeof second !== "number") return undefined;
  if (Math.abs(first) > 90 || Math.abs(second) <= 90 || Math.abs(second) > 180) {
    return undefined;
  }
  return (
    "Coordinates are [longitude, latitude] — longitude first. " +
    `Did you mean [${second}, ${first}]?`
  );
}

/**
 * For a missing required key, the error to report instead when a sibling key
 * is a likely misspelling of it (`centre` for `center`, `Zoom`, `zom`), or —
 * for `center` — when the position was given as separate lat/lng keys.
 */
function misspelledKeyError(
  path: (string | number)[],
  ctx: { doc: Document; lineCounter: LineCounter; value: unknown }
): ParseError | undefined {
  const missing = path[path.length - 1];
  if (typeof missing !== "string") return undefined;
  const parentPath = path.slice(0, -1);
  const parent = valueAtPath(ctx.value, parentPath);
  if (parent === null || typeof parent !== "object" || Array.isArray(parent)) {
    return undefined;
  }
  const siblings = Object.keys(parent);
  const at = (key: string) => {
    const pos = positionForKey(ctx.doc, ctx.lineCounter, parentPath, key);
    return {
      path: [...parentPath, key].join("."),
      ...(pos ? { line: pos.line, column: pos.column } : {}),
    };
  };

  if (missing === "center") {
    const split = siblings.find((key) =>
      /^(lat|latitude|lng|lon|long|longitude)$/i.test(key)
    );
    if (split) {
      return {
        ...at(split),
        message:
          "Set the position with center: [longitude, latitude] — longitude first, " +
          `for example center: [-74.0, 40.7] — not with a separate "${split}" key.`,
        suggestion: "center",
      };
    }
  }

  const typo = siblings.find((key) => isLikelyMisspelling(key, missing));
  if (!typo) return undefined;
  return {
    ...at(typo),
    message: `Unknown key "${typo}" — did you mean "${missing}"? ("${missing}" is required here.)`,
    suggestion: missing,
  };
}

/**
 * Replace the schema errors caused by values an unquoted `#` emptied with
 * one error per emptied value that says what happened (ml-okw). An error is
 * "caused by" a finding when its path is the finding's path or an ancestor
 * of it — the generic union error at `layers.0` included.
 */
function replaceHashCommentErrors(
  errors: ParseError[],
  findings: HashCommentValue[]
): ParseError[] {
  if (findings.length === 0) return errors;
  const findingPaths = findings.map((f) => f.path.map(String));
  const explained = (error: ParseError) => {
    const segments = error.path === "" ? [] : error.path.split(".");
    return findingPaths.some(
      (fp) =>
        segments.length <= fp.length && segments.every((s, i) => s === fp[i])
    );
  };
  const relevant = findings.filter((finding) => {
    const fp = finding.path.map(String);
    return errors.some((error) => {
      const segments = error.path === "" ? [] : error.path.split(".");
      return segments.length <= fp.length && segments.every((s, i) => s === fp[i]);
    });
  });
  if (relevant.length === 0) return errors;
  return [
    ...relevant.map((finding) => ({
      path: finding.path.join("."),
      message: hashCommentMessage(finding),
      ...(finding.line !== undefined ? { line: finding.line, column: finding.column } : {}),
    })),
    ...errors.filter((error) => !explained(error)),
  ];
}

/**
 * Re-anchor a schema-error path that falls under a sugar-synthesized `data:`
 * back to the authored sugar key (KTD1a).
 *
 * @remarks
 * A remap's `from` is `<sourcePath>.data`; a Zod error on the expanded Feature
 * carries `<sourcePath>.data.<deeper Feature path>`. When `path` begins with a
 * remap's `from`, the whole path collapses to the remap's `to`
 * (`<sourcePath>.<sugarKey>`) — the deeper Feature sub-path is dropped because
 * it has no node in the original YAML AST, so `positionForPath` resolves to the
 * sugar key rather than falling back caret-less. Non-sugar paths are returned
 * unchanged, so ordinary position mapping is untouched.
 */
function remapSugarPath(
  path: (string | number)[],
  remaps?: SugarRemap[]
): (string | number)[] {
  if (!remaps || remaps.length === 0) return path;
  for (const remap of remaps) {
    const { from, to } = remap;
    if (path.length < from.length) continue;
    let matches = true;
    for (let i = 0; i < from.length; i++) {
      if (path[i] !== from[i]) {
        matches = false;
        break;
      }
    }
    if (matches) return [...to];
  }
  return path;
}

/** Whether a JSON path anchors on a source (`.source` or a `sources` record). */
function looksLikeSourcePath(path: (string | number)[]): boolean {
  return path.includes("source") || path.includes("sources");
}

function isObjectWithType(value: unknown): boolean {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    "type" in (value as Record<string, unknown>)
  );
}

/**
 * Recursively search a set of Zod union member errors for the first
 * `invalid_union_discriminator` issue.
 *
 * @internal
 */
function findDiscriminatorIssue(
  unionErrors: ZodError[]
):
  | (ZodIssue & { code: "invalid_union_discriminator"; options: unknown[] })
  | undefined {
  for (const unionError of unionErrors) {
    for (const issue of unionError.issues) {
      if (issue.code === "invalid_union_discriminator") {
        return issue as ZodIssue & {
          code: "invalid_union_discriminator";
          options: unknown[];
        };
      }
      if (issue.code === "invalid_union") {
        const nested = findDiscriminatorIssue(issue.unionErrors);
        if (nested) return nested;
      }
    }
  }
  return undefined;
}

/**
 * Recursively search a union-error tree for an `invalid_literal` issue on a
 * `type` key that sits under a source path, returning the absolute path to that
 * `type` node. Used to surface inline layer `source:` type typos, whose error
 * bubbles up at the layer level rather than the source level.
 *
 * @internal
 */
function findSourceTypeIssuePath(
  unionErrors: ZodError[]
): (string | number)[] | undefined {
  for (const unionError of unionErrors) {
    for (const issue of unionError.issues) {
      if (isSourceTypeLiteralIssue(issue)) {
        return issue.path;
      }
      if (issue.code === "invalid_union") {
        const nested = findSourceTypeIssuePath(issue.unionErrors);
        if (nested) return nested;
      }
    }
  }
  return undefined;
}

/** Whether an issue is an `invalid_literal` on a source's `type` discriminator. */
function isSourceTypeLiteralIssue(issue: ZodIssue): boolean {
  return (
    issue.code === "invalid_literal" &&
    issue.path.length > 0 &&
    issue.path[issue.path.length - 1] === "type" &&
    looksLikeSourcePath(issue.path.slice(0, -1))
  );
}

/**
 * In the source union, the matching branch's first issue when it is a key of
 * the wrong type inside the source (`load.overviews: "no"`), or a required
 * key missing while a sibling is a likely misspelling of it (`encodng:` on a
 * grid), so it is reported at that key, not at the source; undefined
 * otherwise.
 */
function sourceKeyTypeIssue(err: ZodIssue & { code: "invalid_union" }, value: unknown): ZodIssue | undefined {
  const typePath = findSourceTypeIssuePath(err.unionErrors);
  if (!typePath || typePath.length !== err.path.length + 1) return undefined;
  if (!(SOURCE_TYPES as readonly string[]).includes(valueAtPath(value, typePath) as string)) return undefined;
  const issue = findMatchingSourceBranch(err.unionErrors)?.errors[0];
  if (!issue || issue.path.length <= err.path.length) return undefined;
  if (issue.code === "invalid_union") return issue;
  if (issue.code !== "invalid_type") return undefined;
  if (issue.received !== "undefined") return issue;
  // Missing: only when a sibling key is its misspelling (misspelledKeyError
  // then reports the typo); a plainly absent key stays reported at the source.
  const parent = valueAtPath(value, issue.path.slice(0, -1));
  const missing = String(issue.path[issue.path.length - 1]);
  return parent !== null && typeof parent === "object" && !Array.isArray(parent) &&
    Object.keys(parent).some((key) => isLikelyMisspelling(key, missing))
    ? issue
    : undefined;
}

/**
 * Locate the source-union member whose `type` discriminator matched — i.e. the
 * branch that failed for a *real* reason (missing url/data/coordinates, ...)
 * rather than a `type` mismatch — so its genuine error can be surfaced instead
 * of a self-contradictory "Unknown source type <valid type>". Recurses through
 * nested unions to find the source union first.
 *
 * @internal
 */
function findMatchingSourceBranch(
  unionErrors: ZodError[]
): ZodError | undefined {
  // If this union level is the source union, at least one branch fails on
  // `type`; the matching branch is the one that does not.
  if (unionErrors.some((ue) => ue.issues.some(isSourceTypeLiteralIssue))) {
    const match = unionErrors.find(
      (ue) =>
        ue.issues.length > 0 && !ue.issues.some(isSourceTypeLiteralIssue)
    );
    if (match) return match;
  }
  for (const unionError of unionErrors) {
    for (const issue of unionError.issues) {
      if (issue.code === "invalid_union") {
        const nested = findMatchingSourceBranch(issue.unionErrors);
        if (nested) return nested;
      }
    }
  }
  return undefined;
}

/**
/** The throwing entry points' half of the `classify:` layer checks. */
function throwOnClassifyErrors(value: unknown): void {
  // The document-level checks the throwing entry points share with
  // validateAgainst: classify, and layer sources that name nothing (ml-aot.133).
  const errors = [...checkLayerSources(value).errors, ...(extensionSlot("classify")?.checkClassify(value) ?? [])];
  if (errors.length > 0) {
    throw new Error(errors.map((e) => `${e.path}: ${e.message}`).join("\n"));
  }
}

/**
 * Convenience function to detect and validate any supported document type
 *
 * @param yaml - YAML string to parse (map block or scrollytelling block)
 * @returns Discriminated result with the detected block type and safeParse result
 *
 * @remarks
 * This is an alias for {@link YAMLParser.safeParseAny} for convenient imports.
 *
 * @example
 * ```typescript
 * import { safeParseAny } from '@maplibre-yaml/core/parser';
 * const { blockType, result } = safeParseAny(yamlString);
 * ```
 */
export const safeParseAny = YAMLParser.safeParseAny.bind(YAMLParser);
