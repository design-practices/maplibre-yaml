/**
 * @file Emit JSON Schema artifacts from the Zod source schemas.
 * @module @maplibre-yaml/core/scripts/emit-json-schema
 *
 * @description
 * Converts the canonical Zod schemas into per-block JSON Schema (draft-07)
 * documents and writes them to `packages/core/schemas/`. Run as part of the
 * core build (`postbuild`) so the emitted artifacts always track the Zod
 * source. These files are generate-on-build (git-ignored, published in the
 * npm package + docs site) — never hand-edit them.
 *
 * Emits:
 *  - `map.schema.json`             (MapBlockSchema — the `<ml-map>`/CLI unit)
 *  - `scrollytelling.schema.json`  (ScrollytellingBlockSchema)
 *  - `any.schema.json`             (oneOf over the two, matching the
 *                                   `safeParseAny` dispatcher)
 *
 * ## Strictness (Decision D8)
 * The emitted schemas describe the **strict** shape: enumerated object nodes
 * get `additionalProperties: false` plus a `patternProperties: {"^x-": {}}`
 * allowance for `x-*` extension keys, so editors flag typo'd block/layer
 * keys while `x-*` extensions stay legal.
 *
 * The Zod `.passthrough()` objects — `MapConfigSchema` (arbitrary MapLibre GL
 * options) and the data-source schemas — are deliberately kept permissive
 * (`additionalProperties: true`, which already subsumes `x-*`). Forcing those
 * strict would (a) flag legitimate MapLibre options as errors and (b) break
 * the round-trip converter-fidelity guard, since the Zod runtime accepts them.
 * When the validation-ergonomics plan flips `.passthrough()` to warn-on-unknown
 * these will tighten automatically on the next regenerate. Either way JSON
 * Schema is advisory authoring assistance; `mlym validate` (Zod) is the source
 * of truth. See the plan `feat-json-schema-and-agent-affordances.md`.
 *
 * Because `.refine()`/`.superRefine()` logic does not convert, the JSON
 * Schema is necessarily *looser* than Zod for cross-field rules (e.g. the
 * geojson url/data/prefetchedData guard).
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { z } from "zod/v3";
import { zodToJsonSchema } from "zod-to-json-schema";
import {
  DEPRECATED_ACTION_TRIGGERS,
  LEGACY_REFRESH_FIELDS,
} from "../src/parser/validation-utils";
// `classify:` is a slot (ml-7qa.5 U2): fill it before converting.
import "../src/extensions-eager";
import { MapBlockSchema } from "../src/schemas/map.schema";
import { MapBlockV2Schema } from "../src/schemas/map-v2.schema";
import { ScrollytellingBlockSchema } from "../src/schemas/scrollytelling.schema";

const __dirname = dirname(fileURLToPath(import.meta.url));
/** Output directory: packages/core/schemas */
const OUT_DIR = join(__dirname, "..", "schemas");

/** Canonical, stable base URL for hosted schemas (docs site). */
const SCHEMA_BASE_URL = "https://docs.maplibre-yaml.org/schema/latest";

type JsonSchema = Record<string, unknown>;

/**
 * Recursively enforce the strict object shape (D8):
 *  - enumerated object nodes get `additionalProperties: false`
 *  - plus `patternProperties: {"^x-": {}}` so `x-*` extension keys stay legal
 *
 * Skipped, to stay faithful to the Zod runtime and keep the round-trip guard
 * meaningful:
 *  - Records / catchall objects (`additionalProperties` is itself a schema,
 *    e.g. `z.record(...)`) — their value type is preserved.
 *  - `.passthrough()` objects (`additionalProperties === true`, e.g.
 *    `MapConfigSchema` and the source schemas) — kept permissive so real
 *    MapLibre options validate. `true` already permits `x-*` keys.
 */
export function enforceStrict(node: unknown): void {
  if (Array.isArray(node)) {
    for (const item of node) enforceStrict(item);
    return;
  }
  if (node === null || typeof node !== "object") return;

  const obj = node as JsonSchema;

  // Only tighten genuine JSON-Schema *object* nodes: `type: "object"` with a
  // `properties` map. Requiring `type: "object"` — rather than merely a truthy
  // `.properties` member — is what keeps a DATA field literally named
  // `properties`/`items`/`additionalProperties` from being mistaken for a
  // schema node and corrupted (every GeoJSON Feature carries a `properties`
  // object; Phase-5 GeoJSON schemas will exercise this). Records
  // (additionalProperties: <schema>) and passthrough objects
  // (additionalProperties: true) are left as the generator produced them.
  if (
    obj.type === "object" &&
    obj.properties &&
    typeof obj.properties === "object" &&
    obj.additionalProperties !== true &&
    typeof obj.additionalProperties !== "object"
  ) {
    obj.additionalProperties = false;
    const existingPattern =
      obj.patternProperties && typeof obj.patternProperties === "object"
        ? (obj.patternProperties as JsonSchema)
        : {};
    obj.patternProperties = { ...existingPattern, "^x-": {} };
  }

  // Recurse ONLY into genuine schema-holding positions — never into arbitrary
  // data (enum / const / default / examples / required / ...). This keeps the
  // walk faithful to JSON-Schema structure and prevents descending into user
  // data values that happen to resemble a schema.
  recurseSchemaChildren(obj);
}

/**
 * Recurse {@link enforceStrict} into every nested-schema position of a JSON
 * Schema node: the value of each `properties`/`patternProperties`/`$defs`
 * entry, `items` (schema or tuple array), `additionalProperties`/
 * `additionalItems`/`propertyNames` when they are schema objects, and each
 * member of `allOf`/`anyOf`/`oneOf`. Data-bearing keywords are skipped.
 */
function recurseSchemaChildren(obj: JsonSchema): void {
  // Maps of key -> schema.
  for (const key of ["properties", "patternProperties", "$defs", "definitions"]) {
    const map = obj[key];
    if (map && typeof map === "object" && !Array.isArray(map)) {
      for (const child of Object.values(map as JsonSchema)) enforceStrict(child);
    }
  }
  // Single nested schemas (skip boolean `additionalProperties`/`additionalItems`).
  for (const key of [
    "additionalProperties",
    "additionalItems",
    "propertyNames",
    "items",
  ]) {
    const child = obj[key];
    if (child && typeof child === "object") enforceStrict(child);
  }
  // Schema arrays.
  for (const key of ["allOf", "anyOf", "oneOf"]) {
    const arr = obj[key];
    if (Array.isArray(arr)) for (const child of arr) enforceStrict(child);
  }
}

/** Rewrite every `$ref` string prefixed with `from` to use `to` instead. */
function rewriteRefs(node: unknown, from: string, to: string): void {
  if (Array.isArray(node)) {
    for (const item of node) rewriteRefs(item, from, to);
    return;
  }
  if (node === null || typeof node !== "object") return;
  const obj = node as JsonSchema;
  if (typeof obj.$ref === "string" && obj.$ref.startsWith(from)) {
    obj.$ref = to + obj.$ref.slice(from.length);
  }
  for (const value of Object.values(obj)) rewriteRefs(value, from, to);
}


/**
 * Mark deprecated fields with JSON Schema's `deprecated` keyword.
 *
 * @remarks
 * Driven by the same constants the runtime validator uses, so the published
 * contract cannot claim a field is current after the parser starts warning
 * about it. Editors grey these out and agents generating configs can avoid
 * them — which is the point: the fields are accepted, so nothing else in the
 * schema signals that they do nothing.
 */
/**
 * How LayerReferenceSchema's description opens (src/schemas/layer.schema.ts).
 * A rewording there fails the deprecation tests in
 * tests/schemas/json-schema-snapshot.test.ts.
 */
const LAYER_REFERENCE_PREFIX = "Layer reference: never resolves.";

function annotateDeprecated(node: any, parentKey?: string): void {
  if (!node || typeof node !== "object") return;

  // `{ $ref: "#/layers/name" }` resolves nowhere since `pages:` documents went
  // (ml-3ik): mark the branch and its one key. A source `$ref` carries its
  // own description and stays current.
  if (
    typeof node.description === "string" &&
    node.description.startsWith(LAYER_REFERENCE_PREFIX) &&
    node.properties?.$ref
  ) {
    node.deprecated = true;
    node.properties.$ref.deprecated = true;
  }

  if (node.properties && typeof node.properties === "object") {
    const props = node.properties as Record<string, any>;
    const isGeoJSONSource = props.type?.const === "geojson";

    for (const [key, child] of Object.entries(props)) {
      const deprecatedAction =
        key === "action" &&
        (DEPRECATED_ACTION_TRIGGERS as readonly string[]).includes(
          parentKey ?? "",
        );
      const legacyRefresh =
        isGeoJSONSource &&
        (LEGACY_REFRESH_FIELDS as readonly string[]).includes(key);
      // `fetchStrategy: runtime` names what always happens (ml-cxo): on the
      // v1 geojson source and under a v2 source `runtime:` alike.
      const fetchStrategy = key === "fetchStrategy";

      if (child && typeof child === "object" && (deprecatedAction || legacyRefresh || fetchStrategy)) {
        child.deprecated = true;
      }
      annotateDeprecated(child, key);
    }
  }

  for (const branch of ["anyOf", "oneOf", "allOf"] as const) {
    const value = node[branch];
    if (Array.isArray(value)) value.forEach((c) => annotateDeprecated(c, parentKey));
  }
  for (const container of ["$defs", "definitions", "patternProperties"] as const) {
    const value = node[container];
    if (value && typeof value === "object") {
      for (const [key, child] of Object.entries<any>(value)) {
        annotateDeprecated(child, key);
      }
    }
  }
  for (const single of ["items", "additionalProperties"] as const) {
    const value = node[single];
    if (Array.isArray(value)) value.forEach((c) => annotateDeprecated(c, parentKey));
    else if (value && typeof value === "object") annotateDeprecated(value, parentKey);
  }
}

/** Convert a Zod schema to a strict JSON Schema document with metadata. */
function emit(
  schema: z.ZodTypeAny,
  name: string,
  meta: { title: string; description: string },
): JsonSchema {
  const json = zodToJsonSchema(schema, {
    name,
    $refStrategy: "root",
    definitionPath: "$defs",
    target: "jsonSchema7",
  }) as JsonSchema;

  enforceStrict(json);
  annotateDeprecated(json);

  // Prepend stable metadata. `$schema` (dialect) comes from the generator.
  const { $schema, ...rest } = json;
  return {
    $schema: $schema ?? "http://json-schema.org/draft-07/schema#",
    $id: `${SCHEMA_BASE_URL}/${name}.schema.json`,
    title: meta.title,
    description: meta.description,
    ...rest,
  };
}

/**
 * What every schema's root description says about the page's policy (ml-768):
 * an agent reading only the schema must learn that a document can't grant
 * itself `emit`, `!html` markup or unrestricted fetches. Mirrors
 * docs/src/content/docs/reference/elements.mdx#trust-and-allowed-origins.
 */
export const PAGE_POLICY_NOTE =
  " The embedding page, not the document, decides what a document may do: " +
  "`click.emit` and `hover.emit` are inert unless the page sets `trust` " +
  "(`<ml-map trust>`, Astro `trust`), and then arrive as `ml-map:emit` DOM " +
  "events; `!html` popup text is escaped unless the page sets `allow-html`; " +
  "and the page's `allowed-origins` limits where the document's URLs (sources, " +
  "basemap, images) may point.";

/** The block names emitted, in stable order. */
export const SCHEMA_NAMES = ["map", "scrollytelling", "any"] as const;
export type SchemaName = (typeof SCHEMA_NAMES)[number];

/**
 * Build all three JSON Schema documents in memory (no file I/O).
 * Shared by the file emitter and the test suite so both see identical output.
 */
export function buildSchemas(): Record<SchemaName, JsonSchema> {
  const map = emit(MapBlockSchema, "map", {
    title: "maplibre-yaml map block",
    description:
      "A single `type: map` block — the unit consumed by <ml-map src> and " +
      "by `mlym validate`." +
      PAGE_POLICY_NOTE,
  });

  const scrollytelling = emit(ScrollytellingBlockSchema, "scrollytelling", {
    title: "maplibre-yaml scrollytelling block",
    description:
      "A single `type: scrollytelling` block with chapters — the unit " +
      "consumed by <ml-scrollytelling src> and by `mlym validate`." +
      PAGE_POLICY_NOTE,
  });

  // `any` mirrors the safeParseAny dispatcher: map | scrollytelling,
  // discriminated on the top-level `type` field.
  const any = emit(
    z.union([MapBlockSchema, ScrollytellingBlockSchema]),
    "any",
    {
      title: "maplibre-yaml document (any block)",
      description:
        "Any maplibre-yaml document: a `type: map` block or a " +
        "`type: scrollytelling` block. Mirrors the `safeParseAny` dispatcher " +
        "used by <ml-map> and `mlym validate`." +
        PAGE_POLICY_NOTE,
    },
  );
  // zod unions convert to `anyOf`; rename to `oneOf` since exactly one of the
  // two block shapes matches a given document (they are mutually exclusive
  // once additionalProperties is strict + discriminated on `type`).
  const anyDef = (any.$defs as JsonSchema | undefined)?.any as
    | JsonSchema
    | undefined;
  if (anyDef && Array.isArray(anyDef.anyOf)) {
    anyDef.oneOf = anyDef.anyOf;
    delete anyDef.anyOf;
    // The `$refStrategy: "root"` generator emits path-based internal refs like
    // `#/$defs/any/anyOf/0/...`; renaming the container to `oneOf` above would
    // dangle them. Rewrite every such ref to point at `oneOf` instead.
    rewriteRefs(any, "#/$defs/any/anyOf/", "#/$defs/any/oneOf/");
  }

  for (const doc of [map, scrollytelling, any]) acceptNormalized(doc);
  return { map, scrollytelling, any };
}

/**
 * Accept what the parser normalizes before validation (KTD6,
 * `src/parser/normalize.ts`), so an editor does not flag it:
 *
 * - a root `$schema` string, declared on each document shape's `$defs` entry
 *   (each `oneOf` branch for `any`), because draft-07 ignores keys beside the
 *   top-level `$ref` (ml-ohh.15);
 * - nested string tables under a document's `locale:` (flattened to dotted
 *   keys), any depth.
 */
export function acceptNormalized(doc: JsonSchema): void {
  for (const def of Object.values<any>(doc.$defs ?? {})) {
    for (const shape of def.oneOf ?? [def]) {
      shape.properties = {
        $schema: { type: "string", description: "The JSON Schema this document follows, for editors. Ignored by maplibre-yaml." },
        ...shape.properties,
      };
    }
  }
  const walk = (node: unknown, pointer: string): void => {
    if (!node || typeof node !== "object") return;
    const locale = (node as any).properties?.locale;
    if (locale?.type === "object" && locale.additionalProperties?.type === "string") {
      locale.additionalProperties = { anyOf: [{ type: "string" }, { $ref: `${pointer}/properties/locale` }] };
    }
    for (const [key, child] of Object.entries(node)) {
      walk(child, `${pointer}/${key.replace(/~/g, "~0").replace(/\//g, "~1")}`);
    }
  };
  walk(doc, "#");
}

/**
 * Build one combined JSON Schema covering every document shape — v1 map,
 * scrollytelling, **and** the format-v2 map block — for the docs site's
 * generated YAML reference (docs/scripts/generate-yaml-reference).
 *
 * @remarks
 * Not written to disk and not published: format v2 has no hosted JSON Schema
 * yet, and this document exists only so the reference renders from the same
 * {@link emit} pipeline (strictness + `deprecated` annotations) as the
 * published artifacts. Emitting all three shapes in ONE document matters: the
 * `"root"` ref strategy turns every repeat of a shared Zod schema (layers,
 * sources, controls, ...) into a `$ref` to its first occurrence, which is what
 * lets the reference document a shared structure once and link to it.
 *
 * Branch order is the `$defs.reference.anyOf` index: 0 = v1 map, 1 = v2 map,
 * 2 = scrollytelling.
 */
export function buildReferenceSchema(): JsonSchema {
  return emit(
    z.union([
      MapBlockSchema,
      MapBlockV2Schema,
      ScrollytellingBlockSchema,
    ]),
    "reference",
    {
      title: "maplibre-yaml reference (all document shapes)",
      description:
        "Internal: every document shape in one schema, for the generated docs reference.",
    },
  );
}

/** Serialize a schema document deterministically (2-space, trailing newline). */
export function serializeSchema(doc: JsonSchema): string {
  return JSON.stringify(doc, null, 2) + "\n";
}

function main(): void {
  mkdirSync(OUT_DIR, { recursive: true });
  const schemas = buildSchemas();
  for (const name of SCHEMA_NAMES) {
    const doc = schemas[name];
    const file = join(OUT_DIR, `${name}.schema.json`);
    const serialized = serializeSchema(doc);
    writeFileSync(file, serialized, "utf-8");
    // eslint-disable-next-line no-console
    console.log(`  emitted schemas/${name}.schema.json (${serialized.length} bytes)`);
  }
}

// Only write files when executed directly (e.g. `tsx scripts/emit-json-schema.ts`),
// not when imported by tests.
const invokedPath = process.argv[1];
if (invokedPath && import.meta.url === pathToFileURL(invokedPath).href) {
  main();
}
