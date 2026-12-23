/**
 * A `.positive()` field (an exclusive minimum) refuses 0 with "greater than
 * 0", not "must be >= 0", which 0 satisfies. Inclusive minimums keep
 * their ">=" wording.
 */
import { describe, it, expect } from "vitest";
import { YAMLParser } from "../../src/parser";

const doc = (layer: string, extra = "") => `type: map
id: m
config:
  center: [0, 0]
  zoom: 2
  mapStyle: https://example.com/style.json
${extra}sources:
  wind:
    type: grid
    url: data/w.png
    encoding: rg-uv
    bounds: [-180, -90, 180, 90]
    range: [-30, 30]
layers:
${layer}
`;

const flow = (paint: string) => `  - id: w
    type: flow
    source: wind
    paint: { ${paint} }`;

const messageAt = (yaml: string, path: string) =>
  YAMLParser.safeParseMapBlock(yaml).errors.find((e) => e.path === path)?.message;

describe("an exclusive minimum says greater than", () => {
  it.each([
    ["flow-max-age: 0", "layers.0.paint.flow-max-age"],
    ["flow-max-age: -1", "layers.0.paint.flow-max-age"],
    ["flow-size: 0", "layers.0.paint.flow-size"],
  ])("%s", (paint, path) => {
    expect(messageAt(doc(flow(paint)), path)).toBe("Value must be greater than 0");
  });

  it("a marker's size: 0", () => {
    const yaml = doc(flow("flow-size: 1"), "markers:\n  - at: [0, 0]\n    size: 0\n");
    const errors = YAMLParser.safeParseMapBlock(yaml).errors;
    expect(errors.find((e) => e.path.endsWith("size"))?.message).toBe("Value must be greater than 0");
  });

  it("an inclusive minimum keeps >=", () => {
    expect(messageAt(doc(flow("flow-speed: -1")), "layers.0.paint.flow-speed")).toBe("Value must be >= 0");
  });
});
