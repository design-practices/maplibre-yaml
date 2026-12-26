/**
 * @file `config.verticalFieldOfView` — the camera's vertical field of view (ml-7w4k)
 * @module @maplibre-yaml/core/tests/schemas
 *
 * @description
 * Named after MapLibre's `setVerticalFieldOfView` / `getVerticalFieldOfView`
 * (MapLibre has no field-of-view `MapOptions` key and no style-spec root
 * property), in degrees, in the range MapLibre clamps to (0.1–150):
 *
 * - v1 `config.verticalFieldOfView` and v2 `runtime.map.verticalFieldOfView`
 *   validate it — a number in range parses, out of range or not a number is
 *   an error at the key's line, and it is a known key (no unknown-key
 *   warning);
 * - the published JSON Schema carries it with MapLibre's range;
 * - a story sets it for its whole map in `config:`;
 * - `mlym emit` reports it with the other map options (`runtime.map`, a host
 *   decision a style.json can't carry) and the emitted style has no such key.
 *
 * The renderer's side (the setter, live updates, maplibre-gl 4) is in
 * tests/renderer/map-renderer-map-options.test.ts.
 */
import { describe, it, expect } from "vitest";
import { YAMLParser } from "../../src/parser/yaml-parser";
import { MapConfigSchema } from "../../src/schemas/map.schema";
import { buildSchemas } from "../../scripts/emit-json-schema";
import { projectStyle } from "../../src/emitter/project";
import { toModel } from "../../src/model/to-model";
import { storyMapDocument } from "../../src/scrollytelling/engine";

const v1 = (value: string) =>
  YAMLParser.safeParseMapBlock(
    [
      "type: map",
      "id: lens",
      "config:",
      "  center: [-74.0128, 40.7046]",
      "  zoom: 16",
      "  pitch: 60",
      '  mapStyle: "https://example.com/style.json"',
      `  verticalFieldOfView: ${value}`,
      "layers: []",
      "",
    ].join("\n")
  );

const v2 = (value: string) =>
  YAMLParser.safeParseMapBlock(
    [
      "version: 2",
      "type: map",
      "id: lens",
      "style:",
      '  basemap: "https://example.com/style.json"',
      "  center: [-74.0128, 40.7046]",
      "  zoom: 16",
      "  layers: []",
      "runtime:",
      "  map:",
      `    verticalFieldOfView: ${value}`,
      "",
    ].join("\n")
  );

const BASE = { center: [0, 0], zoom: 2, mapStyle: "https://example.com/style.json" };

describe("the schema", () => {
  it("accepts MapLibre's range, ends included, and has no default (MapLibre's own stands)", () => {
    for (const value of [0.1, 10, 36.87, 150]) {
      expect(MapConfigSchema.parse({ ...BASE, verticalFieldOfView: value }).verticalFieldOfView).toBe(value);
    }
    expect("verticalFieldOfView" in MapConfigSchema.parse(BASE)).toBe(false);
  });

  it("refuses a value outside 0.1–150, and a value that is not a number", () => {
    for (const value of [0, 0.05, -10, 150.5, 180, "10", "wide", null, [10]]) {
      expect(MapConfigSchema.safeParse({ ...BASE, verticalFieldOfView: value }).success, String(value)).toBe(false);
    }
  });
});

describe("the parser (v1 config:, v2 runtime.map)", () => {
  it("a v1 document's value parses, with no warning", () => {
    const r = v1("10");
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect(r.data.config.verticalFieldOfView).toBe(10);
    expect(r.warnings.filter((w) => w.path.includes("verticalFieldOfView"))).toEqual([]);
  });

  it("out of range and wrong type are errors at the key's line", () => {
    for (const [value, message] of [
      ["200", "Value must be <= 150"],
      ["0", "Value must be >= 0.1"],
      ['"wide"', "Expected number, got string"],
    ] as const) {
      const r = v1(value);
      expect(r.success, value).toBe(false);
      if (r.success) continue;
      expect(r.errors, value).toEqual([
        expect.objectContaining({ path: "config.verticalFieldOfView", message, line: 8 }),
      ]);
    }
  });

  it("a v2 document carries it under runtime.map, checked the same way", () => {
    const ok = v2("10");
    expect(ok.success).toBe(true);
    if (ok.success) expect((ok.data as any).runtime.map.verticalFieldOfView).toBe(10);
    const bad = v2("300");
    expect(bad.success).toBe(false);
    if (!bad.success) {
      expect(bad.errors).toEqual([
        expect.objectContaining({ path: "runtime.map.verticalFieldOfView", message: "Value must be <= 150", line: 11 }),
      ]);
    }
  });
});

describe("a story", () => {
  it("sets the field of view for its whole map in config: (chapters carry MapLibre's camera options only)", () => {
    const r = YAMLParser.safeParseScrollytellingBlock(
      [
        "type: scrollytelling",
        "id: tour",
        "config:",
        "  center: [0, 0]",
        "  zoom: 2",
        '  mapStyle: "https://example.com/style.json"',
        "  verticalFieldOfView: 20",
        "chapters:",
        "  - id: one",
        "    title: One",
        "    center: [0, 0]",
        "    zoom: 3",
        "",
      ].join("\n")
    );
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect((storyMapDocument(r.data).config as Record<string, unknown>).verticalFieldOfView).toBe(20);
  });
});

describe("the JSON Schema", () => {
  it("publishes the key with MapLibre's range under config", () => {
    const text = JSON.stringify(buildSchemas().map);
    const found: unknown[] = [];
    JSON.parse(text, (key, value) => {
      if (key === "verticalFieldOfView") found.push(value);
      return value;
    });
    expect(found.length).toBeGreaterThan(0);
    for (const node of found) {
      expect(node).toMatchObject({ type: "number", minimum: 0.1, maximum: 150 });
      expect((node as { description: string }).description).toMatch(/setVerticalFieldOfView/);
    }
  });
});

describe("mlym emit", () => {
  it("reports it as a map option (runtime.map) and writes no such key to the style", () => {
    for (const r of [v1("10"), v2("10")]) {
      expect(r.success).toBe(true);
      if (!r.success) continue;
      const { style, warnings } = projectStyle(toModel(r.data as never));
      const options = warnings.find((w) => w.path === "runtime.map");
      expect(options?.message).toMatch(/^Map options \([^)]*verticalFieldOfView/);
      expect(options).toMatchObject({ construct: "map.options", exportClass: "no-export" });
      expect(JSON.stringify(style)).not.toContain("verticalFieldOfView");
      expect(JSON.stringify(style)).not.toContain('"fov"');
    }
  });
});
