/**
 * `{key}` URL templates on emit (ml-nb1.4, U6, KTD12): a style.json has no
 * time parameter, so a source whose `url` or `tiles` names one exports with
 * its default frame filled in — the `state:` default, else the first value
 * — and one warning per source saying the export holds that one frame.
 * MapLibre's tile tokens and words that are not time keys stay as written.
 */
import { describe, it, expect } from "vitest";
import { validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { projectStyle, GRID_SOURCES_METADATA_KEY } from "../../src/emitter";
import { normalizeMapBlock } from "../../src/model";
import { YAMLParser } from "../../src/parser";

const YAML = (state = `  time: { default: "2024-01-02" }\n`) => `type: map
id: m
config:
  center: [0, 20]
  zoom: 2
  mapStyle: https://x.org/style.json
state:
${state}parameters:
  time:
    type: time
    values: ["2024-01-01", "2024-01-02"]
sources:
  wind:
    type: grid
    url: data/wind-{time}.png
    encoding: rg-uv
    bounds: [-180, -90, 180, 90]
    range: [-30, 30]
  sat:
    type: raster
    tiles: ["https://tiles.test/{time}/{z}/{x}/{y}.png"]
    tileSize: 256
layers:
  - id: sat-layer
    type: raster
    source: sat
  - id: inline
    type: raster
    source:
      type: raster
      url: https://tiles.test/{time}.json
`;

function model(text = YAML()) {
  const parsed = YAMLParser.safeParseMapBlock(text);
  expect(parsed.errors).toEqual([]);
  return normalizeMapBlock(parsed.data as never);
}

describe("templated source URLs on emit", () => {
  it("fills the state default into url and tiles, keeping {z}/{x}/{y}; the style validates", () => {
    const { style } = projectStyle(model());
    const sources = style["sources"] as Record<string, Record<string, unknown>>;
    expect(sources["sat"]!["tiles"]).toEqual(["https://tiles.test/2024-01-02/{z}/{x}/{y}.png"]);
    const layers = style["layers"] as Array<Record<string, unknown>>;
    const inlineSource = layers.find((l) => l["id"] === "inline")!["source"];
    const inline = typeof inlineSource === "string" ? sources[inlineSource]! : (inlineSource as Record<string, unknown>);
    expect(inline["url"]).toBe("https://tiles.test/2024-01-02.json");
    const grids = (style["metadata"] as Record<string, Record<string, Record<string, unknown>>>)[GRID_SOURCES_METADATA_KEY]!;
    expect(grids["wind"]!["url"]).toBe("data/wind-2024-01-02.png");
    expect(validateStyleMin(style as never)).toEqual([]);
  });

  it("a GeoJSON url: exports its default frame too, with the one-frame warning (ml-tfyn)", () => {
    const text = YAML().replace(
      "layers:\n",
      "  quakes:\n    type: geojson\n    url: https://data.test/quakes-{time}.geojson\nlayers:\n  - id: q\n    type: circle\n    source: quakes\n"
    );
    const { style, warnings } = projectStyle(model(text));
    const quakes = (style["sources"] as Record<string, Record<string, unknown>>)["quakes"]!;
    expect(JSON.stringify(quakes)).toContain("https://data.test/quakes-2024-01-02.geojson");
    expect(JSON.stringify(quakes)).not.toContain("{time}");
    expect(warnings.some((w) => w.path === "sources.quakes" && /one frame/.test(w.message))).toBe(true);
    expect(validateStyleMin(style as never)).toEqual([]);
  });

  it("without a state default, the first value is the frame", () => {
    const { style } = projectStyle(model(YAML(`  time: {}\n`)));
    const sources = style["sources"] as Record<string, Record<string, unknown>>;
    expect(sources["sat"]!["tiles"]).toEqual(["https://tiles.test/2024-01-01/{z}/{x}/{y}.png"]);
  });

  it("warns once per templated source that the export holds one frame — contract, so --strict still emits", () => {
    const { warnings } = projectStyle(model());
    const frames = warnings.filter((w) => /one frame/.test(w.message));
    expect(frames.map((w) => w.path).sort()).toEqual(["layers.inline.source", "sources.sat", "sources.wind"]);
    expect(frames[0]!.message).toMatch(/time.*"2024-01-02"/);
    expect(frames.every((w) => w.kind === "contract")).toBe(true);
  });

  it("a document without time parameters emits its {words} as written, with no frame warning", () => {
    const text = `type: map
id: m
config:
  center: [0, 20]
  zoom: 2
  mapStyle: https://x.org/style.json
sources:
  sat:
    type: raster
    tiles: ["https://tiles.test/{foo}/{z}/{x}/{y}.png"]
layers: []
`;
    const parsed = YAMLParser.safeParseMapBlock(text);
    const { style, warnings } = projectStyle(normalizeMapBlock(parsed.data as never));
    expect((style["sources"] as Record<string, Record<string, unknown>>)["sat"]!["tiles"]).toEqual(["https://tiles.test/{foo}/{z}/{x}/{y}.png"]);
    expect(warnings.filter((w) => /one frame/.test(w.message))).toEqual([]);
  });
});
