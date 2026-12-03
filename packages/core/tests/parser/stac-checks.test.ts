/**
 * Offline checks for `stac:` sources (ml-37r.10, U1): the key applies to
 * geojson, vector, raster and raster-dem sources only; a document that uses
 * it on those parses with no warnings in v1, v2 and stories. Exclusivity
 * with url:/tiles:/data: is the schema's (tests/schemas/source.schema.test.ts).
 */
import { describe, it, expect } from "vitest";
import { YAMLParser } from "../../src/parser";

const HREF = "https://data.example.org/stac/boundaries/collection.json";

const v1 = (sources: string, layers = "layers: []") => `type: map
id: m
config:
  center: [0, 0]
  zoom: 2
  mapStyle: https://example.com/style.json
sources:
${sources}
${layers}
`;

const v2 = (sources: string, layers = "  layers: []") => `version: 2
type: map
id: m
style:
  basemap: https://example.com/style.json
  center: [0, 0]
  zoom: 2
  sources:
${sources}
${layers}
`;

const story = (sources: string) => `type: scrollytelling
id: s
config:
  center: [0, 0]
  zoom: 2
  mapStyle: https://example.com/style.json
sources:
${sources}
chapters:
  - id: one
    title: One
    center: [0, 0]
    zoom: 3
`;

describe("stac: on a source type that cannot use it", () => {
  const MESSAGE = "stac: applies to geojson, vector, raster and raster-dem sources";

  it("image and video, v1: an error at the key, no duplicate unknown-key warning", () => {
    const r = YAMLParser.safeParseMapBlock(
      v1(`  overlay:
    type: image
    url: data/overlay.png
    coordinates: [[0, 1], [1, 1], [1, 0], [0, 0]]
    stac: ${HREF}
  clip:
    type: video
    urls: [data/clip.mp4]
    coordinates: [[0, 1], [1, 1], [1, 0], [0, 0]]
    stac: { href: ${HREF} }
`)
    );
    expect(r.success).toBe(false);
    expect(r.errors.map((e) => `${e.path}: ${e.message}`)).toEqual([
      `sources.overlay.stac: ${MESSAGE}; an image source names its file with url:. Remove stac:.`,
      `sources.clip.stac: ${MESSAGE}; a video source names its files with urls:. Remove stac:.`,
    ]);
    expect(r.errors[0]!.line).toBe(12);
    expect(r.warnings.filter((w) => /stac/.test(w.path))).toEqual([]);
  });

  it("grid, v1: the error replaces the generic unknown-key warning", () => {
    const r = YAMLParser.safeParseMapBlock(
      v1(`  wind:
    type: grid
    url: data/wind.png
    encoding: rg-uv
    bounds: [-180, -90, 180, 90]
    range: [-20, 20]
    stac: ${HREF}
`)
    );
    expect(r.success).toBe(false);
    expect(r.errors.map((e) => `${e.path}: ${e.message}`)).toEqual([
      `sources.wind.stac: ${MESSAGE}; a grid source names its file with url:. Remove stac:.`,
    ]);
    expect(r.warnings.filter((w) => w.path === "sources.wind.stac")).toEqual([]);
  });

  it("v2: under runtime: on an image source", () => {
    const r = YAMLParser.safeParseMapBlock(
      v2(`    overlay:
      type: image
      url: data/overlay.png
      coordinates: [[0, 1], [1, 1], [1, 0], [0, 0]]
      runtime:
        stac: ${HREF}
`)
    );
    expect(r.success).toBe(false);
    expect(r.errors.map((e) => e.path)).toEqual(["style.sources.overlay.runtime.stac"]);
    expect(r.errors[0]!.message).toContain(MESSAGE);
  });

  it("an inline layer source too", () => {
    const r = YAMLParser.safeParseMapBlock(
      v1(
        "  {}",
        `layers:
  - id: overlay
    type: raster
    source:
      type: image
      url: data/overlay.png
      coordinates: [[0, 1], [1, 1], [1, 0], [0, 0]]
      stac: ${HREF}
`
      )
    );
    expect(r.success).toBe(false);
    expect(r.errors.map((e) => e.path)).toEqual(["layers.0.source.stac"]);
  });
});

describe("a document with stac: parses clean", () => {
  const SOURCES_V1 = `  counties:
    type: geojson
    stac: ${HREF}
  roads:
    type: vector
    stac: { href: ${HREF}, asset: visual }
  imagery:
    type: raster
    stac: { href: https://data.example.org/stac/catalog.json, collection: raster/scenes, item: r1c1 }
  terrain:
    type: raster-dem
    stac: { href: ${HREF}, version: 2026-08-26 }
`;

  it("v1, with layers over every source", () => {
    const r = YAMLParser.safeParseMapBlock(
      v1(
        SOURCES_V1,
        `layers:
  - { id: counties, type: fill, source: counties }
  - { id: roads, type: line, source: roads, source-layer: roads }
  - { id: imagery, type: raster, source: imagery }
  - { id: hills, type: hillshade, source: terrain }
`
      )
    );
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.success).toBe(true);
  });

  it("v2", () => {
    const r = YAMLParser.safeParseMapBlock(
      v2(`    counties:
      type: geojson
      runtime:
        stac: ${HREF}
    roads:
      type: vector
      runtime:
        stac: { href: ${HREF}, asset: visual }
    imagery:
      type: raster
      runtime:
        stac: { href: https://data.example.org/stac/catalog.json, collection: raster/scenes, item: r1c1 }
    terrain:
      type: raster-dem
      runtime:
        stac: { href: ${HREF}, version: 2026-08-26 }
`)
    );
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it("a story", () => {
    const r = YAMLParser.safeParseScrollytellingBlock(story(SOURCES_V1));
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it("format: beside stac: is allowed (it wins over the asset's media type), as are load:, columns: and colorRamp:", () => {
    const r = YAMLParser.safeParseMapBlock(
      v1(`  counties:
    type: geojson
    stac: ${HREF}
    format: geoparquet
    load: viewport
    columns: [name]
  ndvi:
    type: raster
    stac: ${HREF}
    colorRamp: { palette: YlGn, min: 0, max: 1 }
`)
    );
    expect(r.errors).toEqual([]);
    // The format is only known once the catalog is read: no "does nothing here" guesses.
    expect(r.warnings).toEqual([]);
  });
});
