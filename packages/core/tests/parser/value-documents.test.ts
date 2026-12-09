/**
 * @file The value entry points validate a document built from the value, as they validated the value written out as YAML (ml-7qa.5 U5)
 *
 * @description
 * Until 0.11, `safeParseMapBlockValue`, `safeParseScrollytellingBlockValue`
 * and the TOML path wrote the value out with `yaml`'s `stringify` and read
 * that text back. They now build a YAML document from the value
 * (`valueDocument`), so the CDN build can leave `yaml`'s writer out. This
 * holds the new path to the old one, which the test rebuilds from the same
 * private pieces with the real `stringify`:
 *
 * - every document of the parity and error corpora, as a value, through the
 *   map and the story entry points (positions stripped, as before);
 * - every one of them converted to TOML and read with the TOML reader,
 *   through the dispatcher with the reader's positions;
 * - values only a program builds: NaN and the infinities, `BigInt`, -0,
 *   `undefined`, shared objects, a `Map`, a `Set`, dates, a `URL`, boxed
 *   primitives, a `<<` or `__proto__` key, strings YAML would misread
 *   unquoted, a symbol and a function. A circular object is the one
 *   departure: refused at the inner reference (ml-e4i), where writing it
 *   out overflowed the stack.
 *
 * The corpora also run under the CDN build's stubs (vitest.config.cdn-yaml.ts).
 */

import { describe, it, expect, vi } from "vitest";

vi.hoisted(() => {
  const w = globalThis as any;
  w.URL.createObjectURL ??= () => "blob:value-documents";
  w.URL.revokeObjectURL ??= () => {};
});

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stringify } from "yaml";
import { convertDocument } from "../../src";
import { YAMLParser, materializeYamlValue, type ValueSource } from "../../src/parser/yaml-parser";
import { normalizeDates } from "../../src/parser/normalize";
import { readToml } from "../../src/parser/toml/index";
import { PARITY_DOCUMENTS } from "../fixtures/parity";
import { describeOddKeys } from "../helpers/odd-keys";

const ERROR_CORPUS = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/error-corpus");

const CORPUS = [
  ...PARITY_DOCUMENTS.map((d) => ({ id: d.id, text: d.text })),
  ...readdirSync(ERROR_CORPUS)
    .filter((file) => file.endsWith(".yaml"))
    .sort()
    .map((file) => ({ id: `error-corpus/${file}`, text: readFileSync(join(ERROR_CORPUS, file), "utf8") })),
];

type Result = { success: boolean; errors: object[]; warnings: object[] };
const parser = YAMLParser as unknown as {
  parseMapBlockText(yaml: string, positioned: boolean): Result;
  parseScrollytellingText(yaml: string, positioned: boolean): Result;
};

const strip = (r: Result): Result => {
  const drop = <T extends object>(e: T): T => {
    const { line, column, ...rest } = e as T & { line?: number; column?: number };
    return rest as T;
  };
  return { ...r, errors: r.errors.map(drop), warnings: r.warnings.map(drop) };
};

/** The value entry points as they were: the value written out with `stringify`, read back. */
function before(kind: "map" | "story", value: unknown): Result {
  let yaml: string;
  try {
    yaml = stringify(normalizeDates(value));
  } catch (error) {
    const what = kind === "map" ? "Config" : "Story";
    return { success: false, errors: [{ path: "", message: `${what} could not be validated: ${(error as Error).message}` }], warnings: [] };
  }
  return strip(kind === "map" ? parser.parseMapBlockText(yaml, false) : parser.parseScrollytellingText(yaml, false));
}

const now = (kind: "map" | "story", value: unknown): Result =>
  kind === "map" ? YAMLParser.safeParseMapBlockValue(value) : YAMLParser.safeParseScrollytellingBlockValue(value);

describe("a value validates as it did written out as YAML", () => {
  it.each(CORPUS.map((d) => [d.id, d.text] as const))("%s", (_id, text) => {
    const read = materializeYamlValue(text);
    if ("error" in read) return;
    for (const kind of ["map", "story"] as const) {
      expect(now(kind, read.value), kind).toEqual(before(kind, read.value));
    }
  });
});

describe("a TOML document validates as it did written out as YAML", () => {
  it.each(CORPUS.map((d) => [d.id, d.text] as const))("%s", async (_id, text) => {
    const converted = await convertDocument(text, { from: "yaml", to: "toml" });
    if (!converted.success) return;
    const read = readToml(converted.text);
    if (!read.ok) return;
    const source: ValueSource = { positions: read.positions, authoredOrder: read.authoredOrder };
    expect(YAMLParser.safeParseAnyValue(read.value, source)).toEqual(YAMLParser.safeParseAny(stringify(read.value), source));
    const type = (read.value as { type?: unknown }).type;
    if (type === "map") {
      expect(YAMLParser.safeParseMapBlockValue(read.value, source)).toEqual(YAMLParser.safeParseAny(stringify(read.value), source).result);
    }
  });
});

describe("values only a program builds validate as they did written out as YAML", () => {
  const base = () => ({
    type: "map",
    id: "m",
    config: { center: [10, 20] as unknown[], zoom: 3 as unknown, mapStyle: "https://example.com/style.json" as unknown },
    layers: [] as unknown[],
  });
  const shared = { "circle-radius": 4 };
  const circular: Record<string, unknown> = { type: "geojson", data: { type: "FeatureCollection", features: [] } };
  circular.self = circular;
  const cases: Record<string, unknown> = {
    "NaN and the infinities": { ...base(), config: { ...base().config, center: [NaN, Infinity], zoom: -Infinity } },
    "a BigInt": { ...base(), config: { ...base().config, zoom: 12n } },
    "a huge BigInt": { ...base(), config: { ...base().config, zoom: 12345678901234567890n } },
    "-0": { ...base(), config: { ...base().config, center: [-0, 0], zoom: -0 } },
    "undefined in a list and a map": { ...base(), title: undefined, config: { ...base().config, center: [1, undefined] } },
    "a shared object": {
      ...base(),
      sources: { a: { type: "geojson", data: { type: "FeatureCollection", features: [] } } },
      layers: [
        { id: "a", type: "circle", source: "a", paint: shared },
        { id: "b", type: "circle", source: "a", paint: shared },
      ],
    },
    "a Map": { ...base(), config: new Map<unknown, unknown>([["center", [1, 2]], ["zoom", 3], ["mapStyle", "https://x.org/s.json"]]) },
    "a Set": { ...base(), config: { ...base().config, center: new Set([1, 2]) } },
    "a Date": { ...base(), title: new Date(0), config: { ...base().config, zoom: new Date(0) } },
    "a URL": { ...base(), config: { ...base().config, mapStyle: new URL("https://example.com/style.json") } },
    "boxed primitives": { ...base(), title: new String("t"), config: { ...base().config, zoom: new Number(4) } },
    "a << key": { ...base(), config: { "<<": { center: [1, 2], zoom: 3 }, mapStyle: "https://x.org/s.json" } },
    "a __proto__ key": JSON.parse('{"type":"map","id":"m","__proto__":{"x":1},"config":{"center":[1,2],"zoom":3,"mapStyle":"https://x.org/s.json"},"layers":[]}'),
    "strings YAML would misread": {
      ...base(),
      title: "true",
      description: "null",
      config: { ...base().config, mapStyle: "*alias", zoom: "1e3" },
      layers: [{ id: "~", type: "background", paint: { "background-color": "#fff" }, metadata: { a: ".inf", b: "0x10", c: "a: b", d: " lead", e: "line\nbreak", f: "\t", g: "\u0000 \u0085", h: "", i: "'q'", j: '"q"', k: "!html x" } }],
    },
    "a long key": { ...base(), metadata: { ["k".repeat(1100)]: 1 } },
    "a symbol": { ...base(), title: Symbol("t") },
    "a function": { ...base(), config: { ...base().config, transformRequest: () => ({}) } },
    "a top-level function": () => 1,
    "a string": "type: map",
    "null": null,
    "a list": [base()],
  };
  it.each(Object.entries(cases))("%s", (_name, value) => {
    for (const kind of ["map", "story"] as const) {
      expect(now(kind, value), kind).toEqual(before(kind, value));
    }
  });

  it("a circular object is refused at the inner reference (ml-e4i; written out, it overflowed the stack)", () => {
    const value = { ...base(), sources: { a: circular } };
    expect(before("map", value).errors).toEqual([
      { path: "", message: "Config could not be validated: Maximum call stack size exceeded" },
    ]);
    for (const [kind, what] of [["map", "Config"], ["story", "Story"]] as const) {
      expect(now(kind, value)).toEqual({
        success: false,
        errors: [
          {
            path: "sources.a.self",
            message:
              `${what} could not be validated: this is \`sources.a\` again, a value it is inside, so it never ends. ` +
              "Give it a copy instead of the same object.",
          },
        ],
        warnings: [],
      });
    }
  });

  it("undefined is a value that is not a block (before, it threw from inside the parser)", () => {
    expect(() => stringify(undefined) as string | undefined).not.toThrow();
    expect(stringify(undefined)).toBeUndefined();
    const result = YAMLParser.safeParseMapBlockValue(undefined);
    expect(result).toEqual(YAMLParser.safeParseMapBlockValue(null));
    const story = YAMLParser.safeParseScrollytellingBlockValue(undefined);
    expect(story).toEqual(YAMLParser.safeParseScrollytellingBlockValue(null));
    expect(story.success).toBe(false);
    expect(result.success).toBe(false);
  });

  it("a Map with an object key names it as JSON, as its written-out block key now reads", () => {
    const value = { ...base(), sources: new Map<unknown, unknown>([[{ a: 1 }, { type: "geojson" }]]) };
    expect(now("map", value).errors).toMatchObject([{ path: 'sources.{"a":1}' }]);
    expect(now("map", value)).toEqual(before("map", value));
  });
});

describe("a key that is a list or a mapping", () => {
  const doc = `type: map
id: m
config:
  center: [0, 0]
  zoom: 2
  mapStyle: https://example.com/style.json
  ? [zoom, center]
  : 3
sources:
  a:
    type: geojson
    data:
      type: Feature
      geometry: { type: Point, coordinates: [0, 0] }
      properties:
        ? { a: 1 }
        : collection key
layers: []
`;

  it("reads as written, without yaml's writer: an unknown key names it as the author wrote it", () => {
    const result = YAMLParser.safeParseMapBlock(doc);
    // yaml's writer spelled it `[ zoom, center ]`; it is at the key it names.
    expect(result.warnings).toContainEqual(
      expect.objectContaining({ path: "config.[zoom, center]", line: 7, column: 5 })
    );
    const value = materializeYamlValue(doc);
    expect("value" in value && (value.value as any).sources.a.data.properties).toEqual({ "{ a: 1 }": "collection key" });
  });
});

// The same checks run under the CDN build's yaml (yaml-stringify-stub.cdn.test.ts).
describeOddKeys();
