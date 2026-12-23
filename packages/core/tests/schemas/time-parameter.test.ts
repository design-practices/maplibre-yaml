/**
 * The `type: time` parameter and `{key}` URL templates at parse (ml-nb1.4,
 * U6): a time parameter declares an ordered list of string values (and
 * optional labels) for a `state:` key, and a source's `url` or `tiles`
 * names it as `{key}`. What the parser says, and where: the parameter's own
 * mistakes are errors at their line; a `{word}` that is not a time key nor
 * one of MapLibre's tile tokens stays literal and warns once, at the url.
 *
 * The renderer side is tests/renderer/time-sources.test.ts; emit is
 * tests/emitter/time-templates.test.ts.
 */
import { describe, it, expect } from "vitest";
import { YAMLParser } from "../../src/parser";
import { extensionsNeededBy, extensionsNamedIn } from "../../src/parser/extension-needs";
import { parse as parseYAML } from "yaml";

const head = `type: map
id: m
config:
  center: [0, 0]
  zoom: 2
  mapStyle: https://example.com/style.json
`;

/** A v1 document: `state:` and `parameters:` bodies, then one templated grid source. */
const doc = ({
  state = `  time:\n    default: "2024-01-01"\n`,
  parameters = `  time:\n    type: time\n    values: ["2024-01-01", "2024-01-02"]\n`,
  url = "data/wind-{time}.json",
}: { state?: string; parameters?: string; url?: string } = {}) =>
  `${head}state:
${state}parameters:
${parameters}sources:
  wind:
    type: grid
    url: ${url}
    encoding: nullschool-json
layers:
  - id: particles
    type: flow
    source: wind
`;

const parse = (text: string) => YAMLParser.safeParseMapBlock(text);
const lineOf = (text: string, needle: string) => text.split("\n").findIndex((l) => l.includes(needle)) + 1;

describe("a time parameter", () => {
  it("a well-formed one with a default among its values parses without errors or warnings", () => {
    const result = parse(doc());
    expect(result.errors).toEqual([]);
    expect(result.warnings.filter((w) => /time|\{/.test(w.message))).toEqual([]);
  });

  it("labels the same length as values parse", () => {
    const result = parse(
      doc({ parameters: `  time:\n    type: time\n    values: ["2024-01-01", "2024-01-02"]\n    labels: ["1 Jan", "2 Jan"]\n` })
    );
    expect(result.errors).toEqual([]);
  });

  it("without values is an error at the parameter", () => {
    const text = doc({ parameters: `  time:\n    type: time\n` });
    const error = parse(text).errors.find((e) => e.path === "parameters.time");
    expect(error?.message).toMatch(/type: time.*values:/);
    expect(error?.line).toBe(lineOf(text, "parameters:") + 1);
  });

  it("with an empty values list is an error at values", () => {
    const error = parse(doc({ parameters: `  time:\n    type: time\n    values: []\n` })).errors.find((e) => e.path === "parameters.time.values");
    expect(error?.message).toMatch(/at least one/);
  });

  it("a value that is not a string is an error at that value, worded", () => {
    const text = doc({ parameters: `  time:\n    type: time\n    values: ["2024-01-01", 20240102]\n` });
    const error = parse(text).errors.find((e) => e.path === "parameters.time.values.1");
    expect(error?.message).toMatch(/strings.*"20240102"/);
    expect(error?.line).toBe(lineOf(text, "20240102"));
  });

  it("labels of another length are an error at labels, naming both counts", () => {
    const text = doc({ parameters: `  time:\n    type: time\n    values: ["a", "b"]\n    labels: ["A"]\n`, state: `  time:\n    default: a\n` });
    const error = parse(text).errors.find((e) => e.path === "parameters.time.labels");
    expect(error?.message).toMatch(/1 label.*2 values/);
    expect(error?.line).toBe(lineOf(text, "labels:"));
  });

  it("a state default that is not among the values is an error at the default", () => {
    const text = doc({ state: `  time:\n    default: "2023-12-31"\n` });
    const error = parse(text).errors.find((e) => e.path === "state.time.default");
    expect(error?.message).toMatch(/"2023-12-31".*not one of.*values/);
    expect(error?.line).toBe(lineOf(text, "2023-12-31"));
  });

  it("a key the state: block does not declare is an error at the parameter, saying what to add", () => {
    const text = doc({ state: `  other:\n    default: 1\n` });
    const error = parse(text).errors.find((e) => e.path === "parameters.time");
    expect(error?.message).toMatch(/state:.*time: \{ default: "2024-01-01" \}/);
  });

  it("a key named z (a MapLibre tile token) errors at its line", () => {
    const text = doc({
      state: `  z:\n    default: a\n`,
      parameters: `  z:\n    type: time\n    values: [a, b]\n`,
      url: "data/{z}.json",
    });
    const result = parse(text);
    const error = result.errors.find((e) => e.path === "parameters.z");
    expect(error?.message).toMatch(/\{z\}.*MapLibre/);
    expect(error?.line).toBe(lineOf(text, "parameters:") + 1);
  });

  it("is checked in a version 2 document too (state under style:, parameters under runtime:)", () => {
    const text = `version: 2
type: map
id: m
style:
  basemap: https://example.com/style.json
  center: [0, 0]
  zoom: 2
  state:
    time: { default: nope }
  sources:
    wind:
      type: grid
      url: data/wind-{time}.json
      encoding: nullschool-json
  layers: []
runtime:
  parameters:
    time: { type: time, values: [a, b] }
`;
    const error = parse(text).errors.find((e) => e.path === "style.state.time.default");
    expect(error?.message).toMatch(/not one of/);
  });
});

describe("{key} templates", () => {
  it("an undeclared {foo} stays literal and warns once, at the url's line", () => {
    const text = doc({ url: "data/{foo}/wind-{time}-{foo}.json" });
    const result = parse(text);
    expect(result.errors).toEqual([]);
    const warnings = result.warnings.filter((w) => w.message.includes("{foo}"));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.path).toBe("sources.wind.url");
    expect(warnings[0]!.line).toBe(lineOf(text, "url: data/{foo}"));
    expect(warnings[0]!.message).toMatch(/type: time/);
  });

  it("MapLibre's tile tokens never warn", () => {
    const text = `${head}state:
  time: { default: t0 }
parameters:
  time: { type: time, values: [t0, t1] }
sources:
  r:
    type: raster
    tiles: ["https://t.example/{z}/{x}/{y}{ratio}.png?b={bbox-epsg-3857}&q={quadkey}&p={prefix}"]
layers: []
`;
    const result = parse(text);
    expect(result.errors).toEqual([]);
    expect(result.warnings.filter((w) => /\{/.test(w.message))).toEqual([]);
  });

  it("a tiles entry naming a time key alongside {z}/{x}/{y} parses clean", () => {
    const text = `${head}state:
  time: { default: t0 }
parameters:
  time: { type: time, values: [t0, t1] }
sources:
  r:
    type: raster
    tiles: ["https://t.example/{time}/{z}/{x}/{y}.png"]
layers: []
`;
    const result = parse(text);
    expect(result.errors).toEqual([]);
    expect(result.warnings.filter((w) => /\{/.test(w.message))).toEqual([]);
  });

  it("a state key that is not a time parameter's warns that only time parameters fill templates", () => {
    const text = `${head}state:
  year: { default: 2020 }
  time: { default: t0 }
parameters:
  time: { type: time, values: [t0, t1] }
sources:
  r:
    type: raster
    tiles: ["https://t.example/{year}/{z}/{x}/{y}.png"]
layers: []
`;
    const warnings = parse(text).warnings.filter((w) => w.message.includes("{year}"));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.path).toBe("sources.r.tiles.0");
    expect(warnings[0]!.message).toMatch(/not a type: time parameter/);
  });

  it("a document without a time parameter reads its {words} as it always did: no warning", () => {
    const text = `${head}sources:
  r:
    type: raster
    tiles: ["https://{s}.t.example/{z}/{x}/{y}.png"]
layers: []
`;
    const result = parse(text);
    expect(result.errors).toEqual([]);
    expect(result.warnings.filter((w) => /\{s\}/.test(w.message))).toEqual([]);
  });
});

describe("which documents load the checks", () => {
  it("a time parameter needs the source checks, in v1 and in v2 (under runtime:)", () => {
    const timed = `${head}state:\n  t: { default: a }\nparameters:\n  t: { type: time, values: [a] }\nsources:\n  r:\n    type: raster\n    tiles: ["https://x/{t}/{z}/{x}/{y}.png"]\nlayers: []\n`;
    expect(extensionsNeededBy(parseYAML(timed), 1)).toContain("source-checks");
    const v2 = { version: 2, type: "map", style: { layers: [] }, runtime: { parameters: { t: { type: "time", values: ["a"] } } } };
    expect(extensionsNeededBy(v2, 2)).toContain("source-checks");
  });

  it("a {word} in a URL without a time parameter does not", () => {
    const raster = parseYAML(`${head}sources:\n  r:\n    type: raster\n    tiles: ["https://x/{foo}/{z}/{x}/{y}.png"]\nlayers: []\n`);
    expect(extensionsNeededBy(raster, 1)).not.toContain("source-checks");
  });

  it("the text scan prefetches them for a type: time parameter", () => {
    expect(extensionsNamedIn("parameters:\n  t:\n    type: time\n")).toContain("source-checks");
  });
});

describe("controls.playback (ml-nb1.4 U8)", () => {
  /** The time document with a `controls:` block, and a `mode` select parameter beside the time one. */
  const withControls = (playback: string) =>
    doc({
      state: `  time:\n    default: "2024-01-01"\n  mode:\n    default: a\n`,
      parameters: `  time:\n    type: time\n    values: ["2024-01-01", "2024-01-02"]\n  mode:\n    type: select\n    values: [a, b]\n`,
    }) + `controls:\n  playback:\n${playback}`;

  it("naming a time parameter, with every option, parses clean", () => {
    const result = parse(
      withControls(`    parameter: time\n    position: bottom-left\n    interval: 500\n    speeds: [1, 2]\n    loop: true\n    autoplay: true\n`)
    );
    expect(result.errors).toEqual([]);
    expect(result.warnings.filter((w) => /playback/.test(w.path ?? ""))).toEqual([]);
  });

  it("naming a parameter that is not a time parameter is an error at parameter:", () => {
    const text = withControls(`    parameter: mode\n`);
    const error = parse(text).errors.find((e) => e.path === "controls.playback.parameter");
    expect(error?.message).toMatch(/"mode".*type: time/);
    expect(error?.line).toBe(lineOf(text, "parameter: mode"));
  });

  it("naming no declared parameter is an error at parameter:, naming the time parameters", () => {
    const text = withControls(`    parameter: tim\n`);
    const error = parse(text).errors.find((e) => e.path === "controls.playback.parameter");
    expect(error?.message).toMatch(/"tim".*"time"/);
    expect(error?.line).toBe(lineOf(text, "parameter: tim"));
  });

  it("without parameter: is a schema error", () => {
    const result = parse(withControls(`    loop: true\n`));
    expect(result.errors.some((e) => /playback/.test(e.path))).toBe(true);
  });

  it("an unknown key warns", () => {
    const result = parse(withControls(`    parameter: time\n    speed: 2\n`));
    expect(result.errors).toEqual([]);
    expect(result.warnings.some((w) => /speed/.test(w.message))).toBe(true);
  });

  it("a document with controls.playback and no time parameter loads the checks, which refuse it", () => {
    const text = `${head}state:\n  mode: { default: a }\nparameters:\n  mode: { type: select, values: [a, b] }\nlayers: []\ncontrols:\n  playback:\n    parameter: mode\n`;
    expect(extensionsNeededBy(parseYAML(text), 1)).toContain("source-checks");
    const v2 = { version: 2, type: "map", style: { layers: [] }, runtime: { controls: { playback: { parameter: "x" } } } };
    expect(extensionsNeededBy(v2, 2)).toContain("source-checks");
  });

  it("is checked in a version 2 document (runtime.controls.playback)", () => {
    const text = `version: 2
type: map
id: m
style:
  basemap: https://example.com/style.json
  center: [0, 0]
  zoom: 2
  state:
    mode: { default: a }
  layers: []
runtime:
  parameters:
    mode: { type: select, values: [a, b] }
  controls:
    playback:
      parameter: mode
`;
    const error = parse(text).errors.find((e) => e.path === "runtime.controls.playback.parameter");
    expect(error?.message).toMatch(/"mode"/);
  });
});
