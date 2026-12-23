/**
 * The `flow` and `field` layer types (ml-nb1.3, U1): their schema shapes in
 * v1 and v2 documents, the keys they take and refuse, their paint knobs and
 * ranges, the layer-type vocabulary they join, and the runtime floor.
 *
 * The cross-field rules (the source must be a grid of the right kind, the
 * ramps read `["field-value"]` / `["flow-speed"]`) are in
 * tests/parser/grid-checks.test.ts.
 */
import { describe, it, expect } from "vitest";
import { YAMLParser } from "../../src/parser";
import { LayerSchema, FlowLayerSchema, FieldLayerSchema } from "../../src/schemas";
import { LAYER_TYPES } from "../../src/parser/validation-utils";
import { FLOW_RUNTIME_FLOOR } from "../../src/index";
import { buildSchemas, serializeSchema } from "../../scripts/emit-json-schema";

const SOURCES = `sources:
  wind:
    type: grid
    url: data/wind.png
    encoding: rg-uv
    bounds: [-180, -90, 180, 90]
    range: [-40, 40]
  temperature:
    type: grid
    url: data/t.png
    encoding: scalar-r
    bounds: [-180, -90, 180, 90]
    range: [193, 328]
`;

const v1 = (layers: string) => `type: map
id: m
config:
  center: [0, 0]
  zoom: 2
  mapStyle: https://example.com/style.json
${SOURCES}layers:
${layers}
`;

const indent = (text: string, by: string) =>
  text
    .split("\n")
    .map((l) => (l ? by + l : l))
    .join("\n");

const v2 = (layers: string) => `version: 2
type: map
id: m
style:
  basemap: https://example.com/style.json
  center: [0, 0]
  zoom: 2
${indent(SOURCES, "  ")}  layers:
${indent(layers, "  ")}
`;

const FIELD = `  - id: temps
    type: field
    source: temperature
    paint:
      field-color:
        - interpolate
        - ["linear"]
        - ["field-value"]
        - 193
        - "#313695"
        - 328
        - "#a50026"
      field-opacity: 0.8`;

const FLOW = `  - id: winds
    type: flow
    source: wind
    paint:
      flow-count: 5000
      flow-speed: 1
      flow-max-age: 3
      flow-trail: 0.9
      flow-color:
        - interpolate
        - ["exponential", 1.5]
        - ["flow-speed"]
        - 0
        - "#ffffff"
        - 30
        - "#ff0000"
      flow-size: 1.5
      flow-opacity: 0.9`;

const parse = (doc: string) => YAMLParser.safeParseMapBlock(doc);

describe("a field layer over a scalar grid and a flow layer over a vector grid", () => {
  it("v1: parse with no errors or warnings", () => {
    const result = parse(v1(`${FIELD}\n${FLOW}`));
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.success).toBe(true);
    const layers = (result.data as { layers: { type: string; visible?: boolean }[] }).layers;
    expect(layers.map((l) => l.type)).toEqual(["field", "flow"]);
    expect(layers[0]!.visible).toBe(true);
  });

  it("v2 (layerV2Extension, runtime: label and toggleable): parse with no errors or warnings", () => {
    const result = parse(
      v2(`${FIELD}
    runtime:
      label: Temperature
      toggleable: false
${FLOW}`)
    );
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.success).toBe(true);
  });

  it("a flat colour stands in for a ramp", () => {
    const result = parse(
      v1(`  - id: winds
    type: flow
    source: wind
    paint:
      flow-color: "#ffffff"`)
    );
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it("ordering and visibility keys are the shared ones (R8)", () => {
    const result = parse(
      v1(`  - id: winds
    type: flow
    source: wind
    label: Wind
    minzoom: 0
    maxzoom: 8
    visible: false
    toggleable: true
    before: temps
    metadata: { note: kept }
${FIELD}`)
    );
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    const flow = (result.data as { layers: Record<string, unknown>[] }).layers[0]!;
    expect(flow).toMatchObject({ minzoom: 0, maxzoom: 8, visible: false, before: "temps", label: "Wind" });
  });

  it("the layer schemas take no paint at all (the renderer's defaults apply)", () => {
    expect(FlowLayerSchema.safeParse({ id: "w", type: "flow", source: "wind" }).success).toBe(true);
    expect(FieldLayerSchema.safeParse({ id: "t", type: "field", source: "temperature" }).success).toBe(true);
    expect(LayerSchema.safeParse({ id: "w", type: "flow", source: "wind" }).success).toBe(true);
  });
});

describe("keys that do not apply to a flow or field layer warn as unknown", () => {
  for (const [key, value] of [
    ["filter", '["==", ["get", "a"], 1]'],
    ["source-layer", "roads"],
    ["interactive", "{ hover: { cursor: pointer } }"],
    ["legend", "{ label: Temperature }"],
    ["effect", "{ type: pulse }"],
    ["layout", "{ visibility: visible }"],
  ] as const) {
    it(`${key}: on a field layer`, () => {
      const result = parse(
        v1(`  - id: temps
    type: field
    source: temperature
    ${key}: ${value}`)
      );
      expect(result.errors).toEqual([]);
      // (effect: also gets the effects host's own "not loaded" notice.)
      const warning = result.warnings.find(
        (w) => w.path === `layers.0.${key}` && w.message.startsWith(`Unknown key "${key}"`)
      );
      expect(warning).toBeDefined();
      expect(warning?.line).toBe(24);
    });
  }

  it("classify: on a flow layer", () => {
    const result = parse(
      v1(`  - id: winds
    type: flow
    source: wind
    classify: { property: speed, method: quantile, classes: 5, palette: viridis }`)
    );
    expect(result.warnings.map((w) => w.path)).toContain("layers.0.classify");
  });

  it("v2: runtime.interactive and runtime.legend on a flow layer", () => {
    const result = parse(
      v2(`  - id: winds
    type: flow
    source: wind
    runtime:
      interactive: { hover: { cursor: pointer } }
      legend: { label: Wind }`)
    );
    const paths = result.warnings.map((w) => w.path);
    expect(paths).toContain("style.layers.0.runtime.interactive");
    expect(paths).toContain("style.layers.0.runtime.legend");
  });
});

describe("paint keys", () => {
  it("a misspelt paint key warns with a did-you-mean", () => {
    const result = parse(
      v1(`  - id: winds
    type: flow
    source: wind
    paint:
      flow-colr: "#fff"`)
    );
    const warning = result.warnings.find((w) => w.path === "layers.0.paint.flow-colr");
    expect(warning?.message).toBe('Unknown key "flow-colr". Did you mean "flow-color"?');
    expect(warning?.suggestion).toBe("flow-color");
  });

  it("a MapLibre paint key warns on a field layer: MapLibre never reads this paint", () => {
    const result = parse(
      v1(`  - id: temps
    type: field
    source: temperature
    paint:
      raster-opacity: 0.5`)
    );
    const warning = result.warnings.find((w) => w.path === "layers.0.paint.raster-opacity");
    expect(warning?.message).toMatch(/^Unknown key "raster-opacity"/);
  });

  it("a misspelt key on a field layer is hinted from the layer's own paint keys, never MapLibre's", () => {
    const result = parse(
      v1(`  - id: temps
    type: field
    source: temperature
    paint:
      fill-colr: "#fff"
      fill-color: "#fff"`)
    );
    const typo = result.warnings.find((w) => w.path === "layers.0.paint.fill-colr");
    expect(typo?.message).toMatch(/^Unknown key "fill-colr"\./);
    expect(typo?.suggestion).not.toBe("fill-color");
    const spec = result.warnings.find((w) => w.path === "layers.0.paint.fill-color");
    expect(spec?.message).toMatch(/^Unknown key "fill-color"\./);
    expect(spec?.suggestion ?? "").not.toMatch(/^(fill|line|circle|raster|fill-extrusion|heatmap|hillshade|symbol|icon|text|background|sky)-/);
  });

  it("MapLibre paint keys still ride through on a MapLibre layer", () => {
    const result = parse(
      v1(`  - id: r
    type: raster
    source: { type: raster, tiles: ["https://example.com/{z}/{x}/{y}.png"] }
    paint:
      circle-blur: 0.5`)
    );
    expect(result.warnings).toEqual([]);
  });

  const paintOf = (type: "flow" | "field", paint: Record<string, unknown>) =>
    LayerSchema.safeParse({ id: "l", type, source: type === "flow" ? "wind" : "temperature", paint });

  it.each([
    ["flow", { "flow-count": 0 }],
    ["flow", { "flow-count": 2.5 }],
    ["flow", { "flow-count": 2_000_000 }],
    ["flow", { "flow-speed": -1 }],
    ["flow", { "flow-max-age": 0 }],
    ["flow", { "flow-trail": 1.5 }],
    ["flow", { "flow-trail": -0.1 }],
    ["flow", { "flow-size": 0 }],
    ["flow", { "flow-opacity": 1.2 }],
    ["field", { "field-opacity": -0.5 }],
    ["flow", { "flow-opacity": ["interpolate", ["linear"], ["zoom"], 0, 0, 5, 1] }],
  ] as const)("%s paint %j is out of range or not a value", (type, paint) => {
    expect(paintOf(type, paint).success).toBe(false);
  });

  it.each([
    ["flow", { "flow-count": 1, "flow-speed": 0, "flow-trail": 0, "flow-opacity": 0 }],
    ["flow", { "flow-count": 1_000_000, "flow-trail": 1, "flow-opacity": 1, "flow-size": 64 }],
    ["field", { "field-opacity": 0, "field-color": "#000" }],
  ] as const)("%s paint %j at the edges of its ranges is accepted", (type, paint) => {
    expect(paintOf(type, paint).success).toBe(true);
  });

  it("a paint knob given a string is a schema error at its path", () => {
    const result = parse(
      v1(`  - id: winds
    type: flow
    source: wind
    paint:
      flow-opacity: "high"`)
    );
    expect(result.success).toBe(false);
    expect(result.errors.map((e) => e.path)).toContain("layers.0.paint.flow-opacity");
  });
});

describe("the layer-type vocabulary", () => {
  it("LAYER_TYPES equals the layer union's discriminator values", () => {
    const options = [...(LayerSchema as unknown as { optionsMap: Map<string, unknown> }).optionsMap.keys()];
    expect(new Set(options)).toEqual(new Set(LAYER_TYPES));
    expect(LAYER_TYPES).toContain("flow");
    expect(LAYER_TYPES).toContain("field");
  });

  it("a misspelt flow type gets a did-you-mean naming flow", () => {
    const result = parse(
      v1(`  - id: winds
    type: flwo
    source: wind`)
    );
    expect(result.success).toBe(false);
    const error = result.errors.find((e) => e.path === "layers.0");
    expect(error?.message).toContain('Unknown layer type "flwo".');
    expect(error?.message).toContain('Did you mean "flow"?');
  });

  it("the emitted JSON schemas carry both types", () => {
    const schemas = buildSchemas();
    for (const [name, schema] of Object.entries(schemas)) {
      const text = serializeSchema(schema);
      expect(text, name).toContain('"const": "flow"');
      expect(text, name).toContain('"const": "field"');
      expect(text, name).toContain('"flow-trail"');
      expect(text, name).toContain('"field-color"');
    }
  });
});

describe("the runtime floor", () => {
  it("FLOW_RUNTIME_FLOOR is maplibre-gl 5.0.0, exported from the package", () => {
    expect(FLOW_RUNTIME_FLOOR).toBe("5.0.0");
  });
});
