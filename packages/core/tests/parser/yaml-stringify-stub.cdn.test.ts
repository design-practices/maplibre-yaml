/**
 * @file Reading without yaml's writer (ml-7qa.5 U5), in the cdn-yaml project only
 *
 * @description
 * Runs under vitest.config.cdn-yaml.ts: `yaml` is its browser build with the
 * writer stubbed, as the CDN build ships it. The parity and error corpora
 * run in the same project (format-parity, error-corpus, extension-parity);
 * this file proves the stubs are in place, and reads what the corpora don't
 * hold: values only a program builds, through the value entry points, and
 * keys that are lists or mappings, which `yaml` writes out as it reads them.
 */

import { describe, it, expect } from "vitest";
import { Document, stringify } from "yaml";
import { YAMLParser, materializeYamlValue } from "../../src/parser/yaml-parser";
import { parseDocumentText } from "../../src/parser/document-text";
import { YAML_STRINGIFY_STUB_ERROR } from "../../scripts/yaml-stringify-stub";
import { PARITY_DOCUMENTS } from "../fixtures/parity";
import { describeOddKeys } from "../helpers/odd-keys";

describe("the cdn-yaml project", () => {
  it("has yaml's writer stubbed: writing throws the stub's plain error", () => {
    expect(() => stringify({ a: 1 })).toThrow(YAML_STRINGIFY_STUB_ERROR);
    expect(() => new Document({ a: 1 }).toString()).toThrow(/yaml's stringifyDocument was called/);
  });
});

describe("the value entry points never write YAML", () => {
  it.each(PARITY_DOCUMENTS.map((d) => [d.id, d.text] as const))("%s", (_id, text) => {
    const read = materializeYamlValue(text);
    if ("error" in read) return;
    for (const result of [YAMLParser.safeParseMapBlockValue(read.value), YAMLParser.safeParseScrollytellingBlockValue(read.value)]) {
      expect(JSON.stringify(result)).not.toContain(YAML_STRINGIFY_STUB_ERROR);
    }
  });

  it("nor for values only a program builds", () => {
    const shared = { "circle-radius": 4 };
    const value = {
      type: "map",
      id: "m",
      title: 3n,
      config: { center: [NaN, -0], zoom: Infinity, mapStyle: new URL("https://example.com/style.json"), when: new Date(0) },
      sources: new Map<unknown, unknown>([[{ a: 1 }, { type: "geojson" }]]),
      layers: [
        { id: "a", type: "circle", source: "a", paint: shared },
        { id: "b", type: "circle", source: "a", paint: shared, metadata: { s: new Set([1]), u: [undefined] } },
      ],
    };
    const result = YAMLParser.safeParseMapBlockValue(value);
    expect(result.success).toBe(false);
    expect(JSON.stringify(result)).not.toContain(YAML_STRINGIFY_STUB_ERROR);
    expect(YAMLParser.safeParseMapBlockValue({ type: "map", f: () => 1 }).errors[0]!.message).toBe(
      "Config could not be validated: Tag not resolved for Function value"
    );
  });
});

describe("a key that is a list or a mapping reads without yaml's writer", () => {
  const doc = `type: map
id: m
config:
  center: [0, 0]
  zoom: 2
  mapStyle: https://example.com/style.json
  ? [zoom, center]
  : 3
layers: []
`;

  it("through the YAML entry points, the throwing ones and the document reader", async () => {
    expect(YAMLParser.safeParseMapBlock(doc).warnings).toContainEqual(
      expect.objectContaining({ path: "config.[zoom, center]", line: 7, column: 5 })
    );
    expect(Object.keys(YAMLParser.parseMapBlock(doc).config)).toContain("[zoom, center]");
    expect(YAMLParser.safeParseAny(doc).result.success).toBe(true);
    const read = await parseDocumentText(doc, { kind: "map" });
    expect(read.success).toBe(true);
    expect(JSON.stringify(read)).not.toContain(YAML_STRINGIFY_STUB_ERROR);
  });

  it("a !html key: the document still reads (the writer would have thrown here)", async () => {
    const html = "type: map\nid: m\nconfig:\n  center: [0, 0]\n  zoom: 2\n  mapStyle: https://example.com/style.json\n  !html foo: 1\nlayers: []\n";
    const read = await parseDocumentText(html, { kind: "map" });
    expect(read.success, JSON.stringify(read)).toBe(true);
    expect(JSON.stringify(read)).not.toContain(YAML_STRINGIFY_STUB_ERROR);
  });
});

// The same checks, with the same expectations, run on the npm build's yaml (value-documents.test.ts).
describeOddKeys();
