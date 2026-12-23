/**
 * Whether a document needs the `flow` chunk (flow and field layers U5): the
 * renderer starts its download at source registration, beside the grid
 * chunk, when a layer is a `flow` or `field` one — and never for a document
 * without one.
 */
import { describe, it, expect } from "vitest";
import { flowNeededBy, isFlowLayerType } from "../../src/renderer/flow-needs";

describe("flowNeededBy", () => {
  it("is true for a flow or a field layer", () => {
    expect(flowNeededBy([{ type: "circle" }, { type: "flow" }])).toBe(true);
    expect(flowNeededBy([{ type: "field" }])).toBe(true);
  });

  it("is false for a document without one (a grid source alone needs only the grid chunk)", () => {
    expect(flowNeededBy([])).toBe(false);
    expect(flowNeededBy([{ type: "raster" }, { type: "color-relief" }])).toBe(false);
  });
});

describe("isFlowLayerType", () => {
  it("names exactly the two layer types the flow chunk draws", () => {
    expect(isFlowLayerType("flow")).toBe(true);
    expect(isFlowLayerType("field")).toBe(true);
    expect(isFlowLayerType("custom")).toBe(false);
    expect(isFlowLayerType(undefined)).toBe(false);
  });
});
