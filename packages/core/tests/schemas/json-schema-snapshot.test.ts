/**
 * @file Snapshot tests for the emitted JSON Schema artifacts.
 *
 * These lock the generated JSON Schema contract so accidental changes to the
 * Zod source (or the emitter) surface as an explicit snapshot diff in review.
 *
 * The schemas are generate-on-build; this test builds them in memory via
 * `buildSchemas()` (no dependency on `pnpm build` having run). When an
 * intentional schema change lands, regenerate the snapshots with:
 *
 *     pnpm --filter @maplibre-yaml/core test -- -u
 */

import { describe, it, expect } from "vitest";
import Ajv from "ajv";
import addFormats from "ajv-formats";
import {
  buildSchemas,
  serializeSchema,
  enforceStrict,
  SCHEMA_NAMES,
} from "../../scripts/emit-json-schema";

describe("enforceStrict — schema-node detection (no data-field corruption)", () => {
  it("does not inject strict keywords into a DATA field named `properties`", () => {
    // A JSON Schema for an object that has a data field literally named
    // `properties` (as every GeoJSON Feature does). The outer object is a real
    // schema node and is tightened, but its `properties` *map* is a container
    // of field schemas — it must NOT be mistaken for a schema node and have
    // `additionalProperties`/`patternProperties` injected into it.
    const node: Record<string, any> = {
      type: "object",
      properties: {
        type: { type: "string", const: "Feature" },
        properties: {
          type: "object",
          properties: { name: { type: "string" } },
        },
      },
      required: ["type", "properties"],
    };

    enforceStrict(node);

    const propsMap = node.properties as Record<string, unknown>;
    // The container map still holds exactly the declared data fields...
    expect(Object.keys(propsMap).sort()).toEqual(["properties", "type"]);
    // ...and was NOT corrupted with schema keywords.
    expect(propsMap).not.toHaveProperty("additionalProperties");
    expect(propsMap).not.toHaveProperty("patternProperties");
    // The outer object IS tightened (it is a genuine schema node).
    expect(node.additionalProperties).toBe(false);
    // The real inner object schema (the `properties` field's own shape) IS
    // tightened too.
    const inner = propsMap.properties as Record<string, unknown>;
    expect(inner.additionalProperties).toBe(false);
  });

  it("does not treat a bare property-name map (no `type`) as a schema", () => {
    // A node with a truthy `.properties` member but no `type: "object"` is not
    // a schema object and must be left untouched.
    const node: Record<string, any> = {
      properties: { foo: { type: "string" } },
    };
    enforceStrict(node);
    expect(node).not.toHaveProperty("additionalProperties");
    expect(node).not.toHaveProperty("patternProperties");
  });
});

describe("emitted JSON Schema artifacts", () => {
  const schemas = buildSchemas();

  it.each(SCHEMA_NAMES)("%s.schema.json matches snapshot", (name) => {
    expect(serializeSchema(schemas[name])).toMatchSnapshot();
  });

  it("carries stable metadata on every document", () => {
    for (const name of SCHEMA_NAMES) {
      const doc = schemas[name] as Record<string, unknown>;
      expect(doc.$schema).toBe("http://json-schema.org/draft-07/schema#");
      expect(doc.$id).toBe(
        `https://docs.maplibre-yaml.org/schema/latest/${name}.schema.json`,
      );
      expect(typeof doc.title).toBe("string");
      expect(typeof doc.description).toBe("string");
    }
  });

  it("keeps x-* extension keys legal on strict block objects", () => {
    // The map block object itself is strict (additionalProperties: false) with
    // an x-* patternProperties allowance (D8).
    const mapDef = (schemas.map.$defs as Record<string, any>).map;
    expect(mapDef.additionalProperties).toBe(false);
    expect(mapDef.patternProperties).toHaveProperty("^x-");
  });

  it("keeps passthrough objects (config) permissive to match Zod", () => {
    // MapConfigSchema is `.passthrough()` — arbitrary MapLibre options stay
    // legal so the JSON Schema does not reject what Zod accepts.
    const mapDef = (schemas.map.$defs as Record<string, any>).map;
    expect(mapDef.properties.config.additionalProperties).toBe(true);
  });

  it("emits `any` as a oneOf over the two document shapes", () => {
    const anyDef = (schemas.any.$defs as Record<string, any>).any;
    expect(Array.isArray(anyDef.oneOf)).toBe(true);
    expect(anyDef.oneOf).toHaveLength(2);
    expect(anyDef.anyOf).toBeUndefined();
  });
});

describe("the published schemas accept what the parser normalizes (KTD6)", () => {
  const schemas = buildSchemas();
  const ajv = new Ajv({ allErrors: true, strict: false });
  addFormats(ajv);
  const config = {
    center: [0, 0],
    zoom: 2,
    mapStyle: "https://example.com/style.json",
    locale: { "Map.Title": "Carte", Popup: { Close: "Fermer", Nav: { "Zoom.In": "Plus" } } },
  };
  const map = { $schema: "./map.schema.json", type: "map", id: "m", config, layers: [] };
  const story = {
    $schema: "./scrollytelling.schema.json",
    type: "scrollytelling",
    id: "s",
    config,
    chapters: [{ id: "a", title: "A", center: [0, 0], zoom: 1 }],
  };

  it.each([
    ["map", map],
    ["scrollytelling", story],
    ["any", map],
    ["any", story],
  ] as const)("%s accepts a root $schema and nested locale tables", (name, doc) => {
    const validate = ajv.compile(schemas[name]);
    expect(validate(doc), JSON.stringify(validate.errors)).toBe(true);
  });

  it("declares $schema on each root $defs entry, beside no top-level $ref key", () => {
    for (const name of SCHEMA_NAMES) {
      const def = (schemas[name].$defs as Record<string, any>)[name];
      for (const shape of def.oneOf ?? [def]) {
        expect(shape.properties.$schema).toMatchObject({ type: "string" });
      }
      expect(schemas[name]).not.toHaveProperty("properties");
    }
  });

  it("still rejects a non-string locale leaf and a nested $schema", () => {
    const validate = ajv.compile(schemas.map);
    expect(validate({ ...map, config: { ...config, locale: { Popup: { Close: 5 } } } })).toBe(false);
    expect(validate({ ...map, legend: { $schema: "x" } })).toBe(false);
    expect(validate.errors).toContainEqual(
      expect.objectContaining({ instancePath: "/legend", params: { additionalProperty: "$schema" } })
    );
  });
});

describe("deprecated fields are annotated in the published contract", () => {
  /** Every property path carrying `deprecated: true`. */
  const deprecatedPaths = (node: unknown, path: string[] = []): string[] => {
    if (Array.isArray(node)) return node.flatMap((n) => deprecatedPaths(n, path));
    if (!node || typeof node !== "object") return [];

    const out: string[] = [];
    const record = node as Record<string, any>;

    if (record.properties && typeof record.properties === "object") {
      for (const [key, child] of Object.entries<any>(record.properties)) {
        if (child?.deprecated === true) out.push([...path, key].join("."));
        out.push(...deprecatedPaths(child, [...path, key]));
      }
    }
    for (const [key, value] of Object.entries(record)) {
      if (key === "properties") continue;
      out.push(...deprecatedPaths(value, path));
    }
    return out;
  };

  it("marks the interaction actions, legacy refresh fields, fetchStrategy and the layer $ref", () => {
    const schemas = buildSchemas();
    const found = [...new Set(deprecatedPaths(schemas.map))].sort();

    // Editors grey these out and generating agents avoid them. Without the
    // annotation nothing in the published contract distinguishes a field that
    // works from one that is accepted and does nothing.
    expect(found).toEqual([
      "layers.$ref",
      "layers.interactive.click.action",
      "layers.interactive.mouseenter.action",
      "layers.interactive.mouseleave.action",
      "sources.fetchStrategy",
      "sources.refreshInterval",
      "sources.updateKey",
      "sources.updateStrategy",
    ]);
  });

  it("marks a story chapter's layer $ref too (ml-3ik)", () => {
    // `{ $ref: "#/layers/name" }` resolves nowhere since `pages:` documents
    // went (ml-cxo): a map or story `layers:` is a list.
    const found = new Set(deprecatedPaths(buildSchemas().scrollytelling));
    expect([...found].some((path) => path.endsWith("layers.$ref"))).toBe(true);
  });

  it("describes the layer $ref as never resolving", () => {
    const text = JSON.stringify(buildSchemas().map);
    expect(text).not.toContain("Reference to global layer");
    expect(text).toContain("never resolves");
  });

  it("does not mark fields that still work", () => {
    const schemas = buildSchemas();
    const found = new Set(deprecatedPaths(schemas.map));

    for (const live of [
      // A source `$ref` still resolves against the document's own `sources:`.
      "layers.source.$ref",
      "layers.interactive.click.popup",
      "layers.interactive.click.flyTo",
      "layers.interactive.hover.highlight",
    ]) {
      expect(found.has(live)).toBe(false);
    }
  });
});
