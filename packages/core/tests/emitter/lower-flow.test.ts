/**
 * `flow` and `field` layers on emit (flow and field layers U5, KTD12): drawn
 * by maplibre-yaml itself as custom WebGL layers, they have no style.json
 * form. Like an effect whose fallback is absent, each is dropped from the
 * emitted style with one `lossy` warning, so `--strict` refuses; the grid
 * source it draws stays under `metadata`, and the rest of the style emits
 * and validates — whatever runtime `--target` names.
 */
import { describe, it, expect } from "vitest";
import { validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { projectStyle, applyRuntimeGate, EmitError } from "../../src/emitter";
import { FLOW_FIELD_ON_EMIT, GRID_ON_EMIT, GRID_SOURCES_METADATA_KEY } from "../../src/emitter/lower-grid";
import { normalizeMapBlock } from "../../src/model";
import { exportClasses } from "../../src/export/registrations";
import { YAMLParser } from "../../src/parser";

const YAML = `type: map
id: m
config:
  center: [0, 20]
  zoom: 2
  mapStyle: https://x.org/style.json
sources:
  wind:
    type: grid
    url: data/wind.png
    encoding: rg-uv
    bounds: [-180, -90, 180, 90]
    range: [-30, 30]
  pts:
    type: geojson
    data: { type: FeatureCollection, features: [] }
layers:
  - id: dots
    type: circle
    source: pts
  - id: particles
    type: flow
    source: wind
    paint:
      flow-count: 2000
  - id: temperature
    type: field
    source:
      type: grid
      url: data/temperature.png
      encoding: scalar-r
      bounds: [-180, -90, 180, 90]
      range: [193, 328]
    paint:
      field-opacity: 0.8
`;

function model() {
  const parsed = YAMLParser.safeParseMapBlock(YAML);
  expect(parsed.errors).toEqual([]);
  return normalizeMapBlock(parsed.data as never);
}

describe("flow and field layers on emit", () => {
  it("drops both with one lossy warning each; the grid stays under metadata; the style validates", () => {
    const { style, warnings } = projectStyle(model());
    expect((style["layers"] as { id: string }[]).map((l) => l.id)).toEqual(["dots"]);
    expect(Object.keys(style["sources"] as object)).toEqual(["pts"]);
    const stash = (style["metadata"] as Record<string, Record<string, unknown>>)[GRID_SOURCES_METADATA_KEY];
    expect(Object.keys(stash!)).toEqual(["wind"]);
    const lossy = warnings.filter((w) => w.kind === "lossy");
    expect(lossy).toEqual([
      expect.objectContaining({ path: "layers.particles", construct: "layer.flow", exportClass: "no-export" }),
      expect.objectContaining({ path: "layers.temperature", construct: "layer.field", exportClass: "no-export" }),
    ]);
    expect(lossy[0]!.message).toMatch(/flow layer `particles`.*grid source `wind`.*absent from the emitted style/);
    expect(lossy[1]!.message).toMatch(/field layer `temperature`.*an inline grid source/);
    // Not the old "no layer type draws a grid" wording.
    for (const w of warnings) expect(w.message).not.toMatch(/no layer type draws a grid/i);
    expect(validateStyleMin(style as never)).toEqual([]);
  });

  it("--strict refuses", () => {
    expect(() => projectStyle(model(), "strict")).toThrow(EmitError);
  });

  it("a --target below the flow floor still reports them lossy (and nothing more for them)", () => {
    const gated = applyRuntimeGate(projectStyle(model()), { trust: "untrusted", target: "4.7.1" });
    const lossy = gated.warnings.filter((w) => w.kind === "lossy");
    expect(lossy.map((w) => w.construct)).toEqual(["layer.flow", "layer.field"]);
  });
});

describe("registration", () => {
  it("declares layer.flow and layer.field as no-export, with the shared sentence", () => {
    for (const construct of ["layer.flow", "layer.field"]) {
      const definition = exportClasses.require(construct);
      expect(definition.class).toBe("no-export");
      expect(definition.onEmit).toBe(FLOW_FIELD_ON_EMIT);
    }
  });

  it("the grid source's sentence names the layers that draw one", () => {
    expect(GRID_ON_EMIT).not.toMatch(/No layer type draws a grid/);
    expect(GRID_ON_EMIT).toMatch(/flow and field layers/);
  });
});
