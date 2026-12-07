/**
 * YAML keys whose value is not a string: a list or a mapping (flow or block,
 * or an alias of one) and a `!html` key, which reads as `{ $html }`. A
 * JavaScript object's keys are strings, so `yaml` writes such a key out as
 * text as it materializes, with the writer the CDN build leaves out
 * (ml-7qa.5 U5). Core gives each the text below instead, in every build:
 * `tests/parser/value-documents.test.ts` (the npm build's yaml) and
 * `tests/parser/yaml-stringify-stub.cdn.test.ts` (the CDN build's, writer
 * stubbed) assert the same expectations, so the two builds agree.
 */

/** A map document with odd keys under `config:`, each an unknown key. */
export const ODD_KEYS_MAP = `type: map
id: m
config:
  center: [0, 0]
  zoom: 2
  mapStyle: https://example.com/style.json
  ? [zoom,
     center]
  : 3
  !html pitchy: 1
  ? - a
    - b
  : 2
layers: []
`;

/** The unknown-key warnings ODD_KEYS_MAP gets: one line each, at the key. */
export const ODD_KEYS_MAP_WARNINGS = [
  { path: "config.[zoom, center]", line: 7, column: 5 },
  { path: "config.!html pitchy", line: 10, column: 9 },
  { path: 'config.["a","b"]', line: 11, column: 5 },
] as const;

/** Odd keys, plainly materialized, and the value each reads as. */
export const ODD_KEYS_VALUES: readonly { name: string; text: string; value: unknown }[] = [
  { name: "a flow list", text: "[a, b]: x\n", value: { "[a, b]": "x" } },
  { name: "a flow list over two lines", text: "? [a,\n   b]\n: x\n", value: { "[a, b]": "x" } },
  { name: "a flow mapping", text: "? { a: 1 }\n: x\n", value: { "{ a: 1 }": "x" } },
  { name: "a block list", text: "? - a\n  - b\n: x\n", value: { '["a","b"]': "x" } },
  { name: "a block mapping", text: "? a: 1\n  b: [2]\n: x\n", value: { '{"a":1,"b":[2]}': "x" } },
  { name: "an alias of a mapping", text: "base: &b { a: 1 }\n? *b\n: x\n", value: { base: { a: 1 }, "*b": "x" } },
  { name: "a !html key", text: "!html foo: bar\n", value: { "!html foo": "bar" } },
  { name: "an explicit !html key, quoted", text: '? !html "q r"\n: z\n', value: { '!html "q r"': "z" } },
  { name: "an alias of a !html scalar", text: "h: &h !html foo\n? *h\n: y\n", value: { h: { $html: "foo" }, "*h": "y" } },
  { name: "a list holding a !html scalar", text: "? [!html a, b]\n: x\n", value: { "[!html a, b]": "x" } },
];
