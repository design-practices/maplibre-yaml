/**
 * @file `runtime.lighting` (v1 root `lighting:`) — ground shadows (ml-3mwb U7, R9)
 *
 * Schema (closed: no shader keys), model parity (v1 root and v2 runtime land
 * in the same `runtime.lighting`), and emit: shadows are runtime drawing
 * with no style.json form, so the block is dropped with one lossy warning
 * and `--strict` refuses (the effect precedent).
 */
import { describe, it, expect } from "vitest";
import { YAMLParser } from "../../src/parser/yaml-parser";
import { toModel } from "../../src/model/to-model";
import { denormalizeOptions } from "../../src/model";
import { projectStyle, EmitError } from "../../src/emitter";
import { LightingSchema } from "../../src/schemas/map.schema";
import { exportClasses } from "../../src/export";

function parse(yaml: string) {
  const result = YAMLParser.safeParseMapBlock(yaml);
  if (!result.success) {
    throw new Error(result.errors.map((e) => `${e.path}: ${e.message}`).join("\n"));
  }
  return toModel(result.data as never);
}

const V1 = `
type: map
id: shade
config:
  center: [-74.01, 40.71]
  zoom: 15
  mapStyle: https://demotiles.maplibre.org/style.json
lighting:
  shadows:
    color: "#1a2033"
    opacity: 0.4
    layers: [buildings]
`;

const V2 = `
version: 2
type: map
id: shade
style:
  basemap: https://demotiles.maplibre.org/style.json
  center: [-74.01, 40.71]
  zoom: 15
runtime:
  lighting:
    shadows:
      color: "#1a2033"
      opacity: 0.4
      layers: [buildings]
`;

describe("LightingSchema", () => {
  it("accepts shadows with color, opacity and layers, each optional", () => {
    expect(LightingSchema.safeParse({ shadows: {} }).success).toBe(true);
    expect(LightingSchema.safeParse({ shadows: { color: "#000", opacity: 0, layers: [] } }).success).toBe(true);
    expect(LightingSchema.safeParse({}).success).toBe(true);
  });

  it("refuses an opacity outside 0–1 and a colour that isn't hex", () => {
    expect(LightingSchema.safeParse({ shadows: { opacity: 1.5 } }).success).toBe(false);
    expect(LightingSchema.safeParse({ shadows: { opacity: -0.1 } }).success).toBe(false);
    expect(LightingSchema.safeParse({ shadows: { color: "rgba(0,0,0,0.5)" } }).success).toBe(false);
  });

  it("is closed: no key can carry shader code (R20)", () => {
    expect(LightingSchema.safeParse({ shadows: { fragment: "void main() {}" } }).success).toBe(false);
    expect(LightingSchema.safeParse({ shader: "x" }).success).toBe(false);
  });

  it("a bad opacity is a positioned parse error", () => {
    const result = YAMLParser.safeParseMapBlock(V1.replace("opacity: 0.4", "opacity: 4"));
    expect(result.success).toBe(false);
    const error = result.errors!.find((e) => e.path.includes("opacity"));
    expect(error?.path).toBe("lighting.shadows.opacity");
    expect(error?.line).toBe(11);
  });
});

describe("runtime.lighting in the model", () => {
  it("v1 root lighting: and v2 runtime.lighting land in the same place", () => {
    const v1 = parse(V1);
    const v2 = parse(V2);
    const expected = { shadows: { color: "#1a2033", opacity: 0.4, layers: ["buildings"] } };
    expect(v1.runtime.lighting).toEqual(expected);
    expect(v2.runtime.lighting).toEqual(expected);
  });

  it("reaches the renderer options (the live update's effects re-attach input)", () => {
    expect(denormalizeOptions(parse(V1)).lighting).toEqual(parse(V1).runtime.lighting);
  });

  it("a document without it has none", () => {
    expect(parse(V1.replace(/lighting:[\s\S]*$/, "")).runtime.lighting).toBeUndefined();
  });
});

describe("runtime.lighting on emit", () => {
  it("is dropped with one lossy warning naming shadows", () => {
    const { style, warnings } = projectStyle(parse(V1));
    expect(JSON.stringify(style)).not.toMatch(/shadow|lighting/);
    const lighting = warnings.filter((w) => w.path === "lighting");
    expect(lighting).toHaveLength(1);
    expect(lighting[0]).toMatchObject({ kind: "lossy", construct: "lighting", exportClass: "no-export" });
    expect(lighting[0]!.message).toMatch(/ground shadows/i);
  });

  it("--strict refuses it", () => {
    expect(() => projectStyle(parse(V2), "strict")).toThrow(EmitError);
  });

  it("is registered no-export", () => {
    expect(exportClasses.get("lighting")?.class).toBe("no-export");
  });
});
