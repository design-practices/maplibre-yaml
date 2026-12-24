/**
 * @file `light:` — the style-spec root light, end to end (U10′)
 *
 * Schema (v1 root + v2 style half, closed object), model parity (AE2),
 * emit (compiles through verbatim, spec-valid, no warning), basemap merge
 * (the document's light wins over an inherited one), and the export-class
 * registration (`exports`).
 */
import { describe, it, expect } from "vitest";
import { validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { YAMLParser } from "../../src/parser/yaml-parser";
import { toModel } from "../../src/model/to-model";
import { denormalizeOptions } from "../../src/model";
import { projectStyle, mergeBasemap } from "../../src/emitter";
import { LightSchema } from "../../src/schemas/map.schema";
import { exportClasses } from "../../src/export";

const BASEMAP = "https://demotiles.maplibre.org/style.json";

function parse(yaml: string) {
  const result = YAMLParser.safeParseMapBlock(yaml);
  if (!result.success) {
    throw new Error(result.errors.map((e) => `${e.path}: ${e.message}`).join("\n"));
  }
  return toModel(result.data as never);
}

const V1 = `
type: map
id: lit
config:
  center: [-74.01, 40.71]
  zoom: 15
  mapStyle: ${BASEMAP}
light:
  anchor: map
  position: [1.5, 210, 30]
  color: "#fff6e0"
  intensity: 0.6
`;

const V2 = `
version: 2
type: map
id: lit
style:
  basemap: ${BASEMAP}
  center: [-74.01, 40.71]
  zoom: 15
  light:
    anchor: map
    position: [1.5, 210, 30]
    color: "#fff6e0"
    intensity: 0.6
`;

describe("LightSchema", () => {
  it("accepts every spec property, literal or zoom expression", () => {
    expect(LightSchema.safeParse({}).success).toBe(true);
    expect(
      LightSchema.safeParse({
        anchor: "viewport",
        position: [1.15, 210, 30],
        color: "white",
        intensity: 0.5,
      }).success
    ).toBe(true);
    expect(
      LightSchema.safeParse({
        intensity: ["interpolate", ["linear"], ["zoom"], 13, 0.3, 18, 0.6],
        position: ["literal", [1.15, 210, 30]],
      }).success
    ).toBe(true);
  });

  it("rejects out-of-range values, wrong shapes, and unknown keys", () => {
    expect(LightSchema.safeParse({ anchor: "sky" }).success).toBe(false);
    expect(LightSchema.safeParse({ position: [1, 2] }).success).toBe(false);
    expect(LightSchema.safeParse({ intensity: 2 }).success).toBe(false);
    // A typo is loud, never a silently ignored setting.
    expect(LightSchema.safeParse({ intensty: 0.5 }).success).toBe(false);
  });
});

describe("light: model", () => {
  it("v1 root light and v2 style.light normalize deep-equal (AE2)", () => {
    const v1 = parse(V1);
    expect(v1.style.light).toEqual({
      anchor: "map",
      position: [1.5, 210, 30],
      color: "#fff6e0",
      intensity: 0.6,
    });
    expect(parse(V2)).toEqual(v1);
  });

  it("reaches the renderer options (applied live with map.setLight)", () => {
    expect(denormalizeOptions(parse(V1)).light).toEqual(parse(V1).style.light);
  });

  it("is absent from the model when the document declares none", () => {
    const m = parse(`
type: map
id: dark
config: { center: [0, 0], zoom: 2, mapStyle: ${BASEMAP} }
`);
    expect(m.style.light).toBeUndefined();
    expect(denormalizeOptions(m).light).toBeUndefined();
  });
});

describe("light: emit", () => {
  it("compiles through verbatim to a spec-valid style root, with no warning", () => {
    const { style, warnings } = projectStyle(parse(V1), "strict");
    expect(style["light"]).toEqual({
      anchor: "map",
      position: [1.5, 210, 30],
      color: "#fff6e0",
      intensity: 0.6,
    });
    expect(warnings).toEqual([]);
    expect(validateStyleMin(style as never)).toEqual([]);
  });

  it("the document's light replaces a basemap light on merge", () => {
    const base = {
      version: 8,
      light: { intensity: 0.1 },
      sources: {},
      layers: [],
    };
    const { style } = mergeBasemap(base, projectStyle(parse(V1)));
    expect((style["light"] as { intensity: number }).intensity).toBe(0.6);
  });

  it("a document without light inherits the basemap's", () => {
    const base = { version: 8, light: { intensity: 0.1 }, sources: {}, layers: [] };
    const doc = parse(`
type: map
id: dark
config: { center: [0, 0], zoom: 2, mapStyle: ${BASEMAP} }
`);
    const { style } = mergeBasemap(base, projectStyle(doc));
    expect(style["light"]).toEqual({ intensity: 0.1 });
  });

  it("is registered as class `exports`", () => {
    expect(exportClasses.require("light").class).toBe("exports");
  });
});

describe("light.sun: emit erases it to light.position (ml-3mwb U3, R2)", () => {
  const SUN_DOC = (sun: string, extra = "") => `
type: map
id: sun
config:
  center: [-74.011, 40.7069]
  zoom: 15
  mapStyle: ${BASEMAP}
light:
  sun: ${sun}
${extra}`;

  it("AE1: NOAA's sun for 21 June 2026, 15:00 New York, Lower Manhattan: within 0.5°, anchor map, spec-valid, no warning", () => {
    const { style, warnings } = projectStyle(
      parse(SUN_DOC('{ date: 2026-06-21, time: "15:00", timezone: America/New_York }')),
      "strict"
    );
    const light = style["light"] as { anchor: string; position: [number, number, number] };
    expect(light.anchor).toBe("map");
    const [r, azimuth, polar] = light.position;
    expect(r).toBe(1.15);
    // NOAA (tests/fixtures/sun/noaa-reference.json, ae1): azimuth 245.33°, altitude 59.17°.
    expect(Math.abs(azimuth - 245.33)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(90 - polar - 59.17)).toBeLessThanOrEqual(0.5);
    expect(light).not.toHaveProperty("sun");
    expect(warnings).toEqual([]);
    expect(validateStyleMin(style as never)).toEqual([]);
  });

  it("the direct form erases to the convention-mapped position, keeping color and intensity", () => {
    const { style } = projectStyle(parse(SUN_DOC("{ azimuth: 225, altitude: 30 }", '  color: "#fff6e0"\n  intensity: 0.4\n')), "strict");
    expect(style["light"]).toEqual({ anchor: "map", position: [1.15, 225, 60], color: "#fff6e0", intensity: 0.4 });
    expect(validateStyleMin(style as never)).toEqual([]);
  });

  it("below the horizon (D3): the true polar angle, spec-valid", () => {
    const { style } = projectStyle(parse(SUN_DOC('{ date: 2026-12-21, time: "23:00", timezone: America/New_York }')), "strict");
    const [, , polar] = (style["light"] as { position: number[] }).position;
    expect(polar).toBeGreaterThan(90);
    expect(polar).toBeLessThanOrEqual(180);
    expect(validateStyleMin(style as never)).toEqual([]);
  });

  it("overhead and the nadir: polar exactly 0 and 180", () => {
    const up = projectStyle(parse(SUN_DOC("{ azimuth: 0, altitude: 90 }")), "strict").style;
    const down = projectStyle(parse(SUN_DOC("{ azimuth: 0, altitude: -90 }")), "strict").style;
    expect((up["light"] as { position: number[] }).position).toEqual([1.15, 0, 0]);
    expect((down["light"] as { position: number[] }).position).toEqual([1.15, 0, 180]);
    expect(validateStyleMin(up as never)).toEqual([]);
    expect(validateStyleMin(down as never)).toEqual([]);
  });

  it("`at` far from the centre: the sun is the one over `at`", () => {
    const here = projectStyle(parse(SUN_DOC('{ date: 2026-06-21, time: "12:00", timezone: UTC }')), "strict").style;
    const there = projectStyle(parse(SUN_DOC('{ date: 2026-06-21, time: "12:00", timezone: UTC, at: [0, 51.5] }')), "strict").style;
    const az = (s: Record<string, unknown>) => (s["light"] as { position: number[] }).position[1]!;
    // Noon UTC is morning in New York (sun in the east) and about solar noon at Greenwich (sun in the south).
    expect(az(here)).toBeLessThan(120);
    expect(Math.abs(az(there) - 180)).toBeLessThan(10);
  });

  it("v2's style.light.sun erases the same way, at style.center", () => {
    const v2 = parse(`
version: 2
type: map
id: sun
style:
  basemap: ${BASEMAP}
  center: [-74.011, 40.7069]
  zoom: 15
  light:
    sun: { date: 2026-06-21, time: "15:00", timezone: America/New_York }
`);
    const v1 = parse(SUN_DOC('{ date: 2026-06-21, time: "15:00", timezone: America/New_York }'));
    expect(projectStyle(v2, "strict").style["light"]).toEqual(projectStyle(v1, "strict").style["light"]);
  });

  it("a sun filled from a time parameter exports at the state default (else the first value), with one contract warning (ml-3mwb U6)", () => {
    const params = (state: string) => `state:
${state}parameters:
  hour:
    type: time
    values: ["06:00", "15:00", "18:00"]
`;
    const templated = SUN_DOC('{ date: 2026-06-21, time: "{hour}", timezone: America/New_York }', params('  hour: { default: "15:00" }\n'));
    const fixed = projectStyle(parse(SUN_DOC('{ date: 2026-06-21, time: "15:00", timezone: America/New_York }')), "strict").style["light"];
    const { style, warnings } = projectStyle(parse(templated), "strict");
    expect(style["light"]).toEqual(fixed);
    expect(validateStyleMin(style as never)).toEqual([]);
    // One about the sun (beside emit's usual note that `parameters` is UI surface).
    expect(warnings.filter((w) => w.path.startsWith("light")), JSON.stringify(warnings)).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ kind: "contract", path: "light.sun" });
    expect(warnings[0]!.message).toContain('`hour` (exported at "15:00")');
    // No default: the first value.
    const first = projectStyle(parse(SUN_DOC('{ date: 2026-06-21, time: "{hour}", timezone: America/New_York }', params("  hour: {}\n"))), "strict");
    const six = projectStyle(parse(SUN_DOC('{ date: 2026-06-21, time: "06:00", timezone: America/New_York }')), "strict").style["light"];
    expect(first.style["light"]).toEqual(six);
  });
});
