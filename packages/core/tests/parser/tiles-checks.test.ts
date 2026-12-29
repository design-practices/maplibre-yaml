/**
 * The `3d-tiles` source and layer at validation time (ml-3mwb.7.17 U1): the
 * schema shapes in v1, v2 and story documents, and the cross-field rules in
 * parser/tiles-checks.ts — url or provider, `key:` only with
 * `provider: google`, Google's basemap rule (ToS 3.2.3(e)), the terrain
 * warning, the layer/source pairing and the `fallback:` layer.
 */
import { describe, it, expect } from "vitest";
import { YAMLParser } from "../../src/parser";
import { LayerSchema, TilesLayerSchema, TilesSourceSchema, isTilesSource } from "../../src/schemas";
import { LAYER_TYPES, SOURCE_TYPES } from "../../src/parser/validation-utils";
import { TILES_RUNTIME_FLOOR } from "../../src/index";
import { basemapDrawsMap } from "../../src/parser/tiles-checks";
import { GOOGLE_BASEMAP_MESSAGE, TILES_TERRAIN_MESSAGE } from "../../src/tiles-words";

const BG = "{ version: 8, sources: {}, layers: [{ id: bg, type: background, paint: { background-color: '#000' } }] }";

const v1 = (sources: string, layers: string, opts: { basemap?: string; extra?: string } = {}) => `type: map
id: m
config:
  center: [139.7, 35.69]
  zoom: 15
  mapStyle: ${opts.basemap ?? "https://example.com/style.json"}
sources:
${sources}
layers:
${layers}
${opts.extra ?? ""}`;

const indent = (text: string, by: string) =>
  text
    .split("\n")
    .map((l) => (l ? by + l : l))
    .join("\n");

const v2 = (sources: string, layers: string, opts: { basemap?: string; extra?: string } = {}) => `version: 2
type: map
id: m
style:
  basemap: ${opts.basemap ?? "https://example.com/style.json"}
  center: [139.7, 35.69]
  zoom: 15
  sources:
${indent(sources, "  ")}
  layers:
${indent(layers, "  ")}
${opts.extra ? indent(opts.extra, "  ") : ""}`;

const CITY = `  city:
    type: 3d-tiles
    url: https://example.com/city/tileset.json
    attribution: "PLATEAU"
  buildings:
    type: geojson
    data: { type: FeatureCollection, features: [] }`;

const GOOGLE = `  photoreal:
    type: 3d-tiles
    provider: google`;

const TILES_LAYER = `  - id: mesh
    type: 3d-tiles
    source: city
    ground: auto
    paint:
      3d-tiles-opacity: 0.8
      3d-tiles-color: "#ffeecc"
    fallback:
      type: fill-extrusion
      source: buildings
      paint:
        fill-extrusion-color: "#bbb"
        fill-extrusion-height: 20`;

const parse = (doc: string) => YAMLParser.safeParseMapBlock(doc);
const errorAt = (doc: string, path: string) => parse(doc).errors.find((e) => e.path === path);

describe("the 3d-tiles source and layer schemas", () => {
  it("a v1 document with a url: source, a 3d-tiles layer and a fallback validates", () => {
    const r = parse(v1(CITY, TILES_LAYER));
    expect(r.errors).toEqual([]);
    expect(r.success).toBe(true);
    expect(r.warnings.filter((w) => /mesh|city/.test(w.path))).toEqual([]);
  });

  it("a v2 document validates the same, with the effect under runtime:", () => {
    const layer = `${TILES_LAYER}
    runtime:
      effect: { type: blueprint }`;
    const r = parse(v2(CITY, layer));
    expect(r.errors).toEqual([]);
    expect(r.success).toBe(true);
  });

  it("v2 runtime.legend / runtime.interactive on a 3d-tiles layer warn (a mesh has no features)", () => {
    const layer = `${TILES_LAYER}
    runtime:
      legend: false`;
    const r = parse(v2(CITY, layer));
    expect(r.success).toBe(true);
    expect(r.warnings.find((w) => w.path === "style.layers.0.runtime.legend")?.message).toMatch(/no features to list/);
  });

  it("v1: legend: on a 3d-tiles layer is an unknown key", () => {
    const r = parse(v1(CITY, `${TILES_LAYER}\n    legend: false`));
    expect(r.warnings.some((w) => w.path === "layers.0.legend")).toBe(true);
  });

  it("a story's layers take it too", () => {
    const story = `type: scrollytelling
id: s
config:
  center: [139.7, 35.69]
  zoom: 15
  mapStyle: https://example.com/style.json
sources:
${CITY}
layers:
${TILES_LAYER}
chapters:
  - id: one
    title: One
    center: [139.7, 35.69]
    zoom: 15
`;
    const r = YAMLParser.safeParseScrollytellingBlock(story);
    expect(r.errors).toEqual([]);
    expect(r.success).toBe(true);
  });

  it("joins the layer and source type vocabularies, with its floor", () => {
    expect(LAYER_TYPES).toContain("3d-tiles");
    expect(SOURCE_TYPES).toContain("3d-tiles");
    expect(TILES_RUNTIME_FLOOR).toBe("5.24.0");
    expect(isTilesSource({ type: "3d-tiles", url: "x" })).toBe(true);
    expect(isTilesSource({ type: "grid" })).toBe(false);
  });

  it("the paint object is closed: a MapLibre paint key warns", () => {
    const layer = TILES_LAYER.replace("3d-tiles-opacity: 0.8", "fill-extrusion-opacity: 0.8");
    const r = parse(v1(CITY, layer));
    expect(r.warnings.some((w) => w.path === "layers.0.paint.fill-extrusion-opacity")).toBe(true);
  });

  it("3d-tiles-opacity is 0 to 1; ground is auto or a number", () => {
    expect(TilesLayerSchema.safeParse({ id: "a", type: "3d-tiles", source: "s", paint: { "3d-tiles-opacity": 2 } }).success).toBe(false);
    expect(TilesLayerSchema.safeParse({ id: "a", type: "3d-tiles", source: "s", ground: 53 }).success).toBe(true);
    expect(TilesLayerSchema.safeParse({ id: "a", type: "3d-tiles", source: "s", ground: "terrain" }).success).toBe(false);
    expect(LayerSchema.safeParse({ id: "a", type: "3d-tiles", source: "s" }).success).toBe(true);
  });

  it("the source is closed: a misspelt key warns with a did-you-mean", () => {
    const r = parse(v1(CITY.replace("    url:", "    ulr: x\n    url:"), TILES_LAYER));
    expect(r.warnings.some((w) => w.path === "sources.city.ulr")).toBe(true);
    expect(TilesSourceSchema.safeParse({ type: "3d-tiles", provider: "cesium" }).success).toBe(false);
  });

  it("a feature key (filter, interactive) is not a 3d-tiles layer's: it warns", () => {
    const r = parse(v1(CITY, `${TILES_LAYER}\n    filter: ["==", 1, 1]`));
    expect(r.warnings.some((w) => w.path === "layers.0.filter")).toBe(true);
  });
});

describe("url: or provider:, and key: with provider: google", () => {
  it("both is an error at provider:", () => {
    const doc = v1(`${CITY.split("\n  buildings")[0]}\n    provider: google\n  buildings:\n    type: geojson\n    data: { type: FeatureCollection, features: [] }`, TILES_LAYER, { basemap: BG });
    expect(errorAt(doc, "sources.city.provider")?.message).toMatch(/url: or provider:, not both/);
  });

  it("neither is an error at the source", () => {
    const doc = v1(CITY.replace("    url: https://example.com/city/tileset.json\n", ""), TILES_LAYER);
    expect(errorAt(doc, "sources.city")?.message).toMatch(/needs url: \(a tileset\.json\) or provider: google/);
  });

  it("key: without provider: google is an error at key:", () => {
    const doc = v1(CITY.replace("    attribution:", "    key: abc\n    attribution:"), TILES_LAYER);
    expect(errorAt(doc, "sources.city.key")?.message).toMatch(/key: goes with provider: google/);
  });

  it("provider: google with key: validates (the page's key would win)", () => {
    const r = parse(v1(`${GOOGLE}\n    key: abc`, "  - id: g\n    type: 3d-tiles\n    source: photoreal", { basemap: BG }));
    expect(r.errors).toEqual([]);
  });
});

describe("Google is the basemap (ToS 3.2.3(e))", () => {
  const layer = "  - id: g\n    type: 3d-tiles\n    source: photoreal";

  it("a style URL basemap is an error at config.mapStyle, with line and column", () => {
    const e = errorAt(v1(GOOGLE, layer), "config.mapStyle");
    expect(e?.message).toBe(GOOGLE_BASEMAP_MESSAGE);
    expect(e?.line).toBe(6);
  });

  it("v2: at style.basemap", () => {
    expect(errorAt(v2(GOOGLE, layer), "style.basemap")?.message).toBe(GOOGLE_BASEMAP_MESSAGE);
  });

  it("a Protomaps basemap is an error too", () => {
    expect(errorAt(v1(GOOGLE, layer, { basemap: "{ pmtiles: data/x.pmtiles }" }), "config.mapStyle")).toBeDefined();
  });

  it("an inline style with no sources (a background colour) validates", () => {
    const r = parse(v1(GOOGLE, layer, { basemap: BG }));
    expect(r.errors).toEqual([]);
    expect(r.success).toBe(true);
  });

  it("an inline style with a source is an error", () => {
    const basemap = "{ version: 8, sources: { osm: { type: raster, tiles: ['https://t/{z}/{x}/{y}.png'] } }, layers: [] }";
    expect(errorAt(v1(GOOGLE, layer, { basemap }), "config.mapStyle")).toBeDefined();
  });

  it("an inline google source on the layer counts", () => {
    const inline = "  - id: g\n    type: 3d-tiles\n    source: { type: 3d-tiles, provider: google }";
    expect(errorAt(v1("  {}: {}".replace("  {}: {}", "  x: { type: geojson, data: { type: FeatureCollection, features: [] } }"), inline), "config.mapStyle")).toBeDefined();
  });

  it("basemapDrawsMap reads each form", () => {
    expect(basemapDrawsMap(undefined)).toBe(false);
    expect(basemapDrawsMap("https://x/style.json")).toBe(true);
    expect(basemapDrawsMap({ pmtiles: "x.pmtiles" })).toBe(true);
    expect(basemapDrawsMap({ version: 8, sources: {}, layers: [] })).toBe(false);
    expect(basemapDrawsMap({ version: 8, layers: [] })).toBe(false);
    expect(basemapDrawsMap({ version: 8, sources: { a: {} }, layers: [] })).toBe(true);
  });

  it("a url: tileset beside any basemap validates", () => {
    expect(parse(v1(CITY, TILES_LAYER)).success).toBe(true);
  });
});

describe("terrain under a 3d-tiles layer warns (pending in 0.12)", () => {
  it("v1 root terrain:", () => {
    const r = parse(v1(`${CITY}\n  dem:\n    type: raster-dem\n    url: https://example.com/dem.json`, TILES_LAYER, { extra: "terrain:\n  source: dem\n" }));
    expect(r.success).toBe(true);
    expect(r.warnings.find((w) => w.path === "terrain")?.message).toBe(TILES_TERRAIN_MESSAGE);
  });

  it("no 3d-tiles layer: no warning", () => {
    const r = parse(v1(`${CITY}\n  dem:\n    type: raster-dem\n    url: https://example.com/dem.json`, "  - id: b\n    type: fill\n    source: buildings", { extra: "terrain:\n  source: dem\n" }));
    expect(r.warnings.find((w) => w.message === TILES_TERRAIN_MESSAGE)).toBeUndefined();
  });
});

describe("the layer and its source pair up", () => {
  it("a 3d-tiles layer over a geojson source is an error at its source:", () => {
    const doc = v1(CITY, TILES_LAYER.replace("source: city", "source: buildings"));
    expect(errorAt(doc, "layers.0.source")?.message).toMatch(/A 3d-tiles layer draws a 3d-tiles source; "buildings" is type: geojson/);
  });

  it("a fill layer over a 3d-tiles source is an error at its source:", () => {
    const doc = v1(CITY, "  - id: f\n    type: fill\n    source: city");
    expect(errorAt(doc, "layers.0.source")?.message).toMatch(/Only a 3d-tiles layer draws a 3d-tiles source \("city"\)/);
  });

  it("a $ref to a 3d-tiles source resolves for the check", () => {
    const doc = v1(CITY, TILES_LAYER.replace("source: city", 'source: { $ref: "#/sources/city" }'));
    expect(parse(doc).errors).toEqual([]);
  });

  it("an inline 3d-tiles source validates", () => {
    const doc = v1(CITY, TILES_LAYER.replace("source: city", "source: { type: 3d-tiles, url: https://example.com/t/tileset.json }"));
    expect(parse(doc).errors).toEqual([]);
  });
});

describe("fallback:", () => {
  it("with an id: is an error", () => {
    const doc = v1(CITY, TILES_LAYER.replace("      type: fill-extrusion", "      id: other\n      type: fill-extrusion"));
    expect(errorAt(doc, "layers.0.fallback.id")?.message).toMatch(/takes its 3d-tiles layer's id/);
  });

  it("of type 3d-tiles / flow is an error", () => {
    const doc = v1(CITY, TILES_LAYER.replace("      type: fill-extrusion", "      type: 3d-tiles"));
    expect(errorAt(doc, "layers.0.fallback.type")?.message).toMatch(/a layer MapLibre draws itself/);
  });

  it("an invalid layer body is an error under fallback", () => {
    const doc = v1(CITY, TILES_LAYER.replace("fill-extrusion-height: 20", "fill-extrusion-height: 20\n      minzoom: 99"));
    expect(parse(doc).errors.some((e) => e.path.startsWith("layers.0.fallback"))).toBe(true);
  });

  it("an unknown fallback type is an error under fallback", () => {
    const doc = v1(CITY, TILES_LAYER.replace("      type: fill-extrusion", "      type: extrusion"));
    expect(parse(doc).errors.some((e) => e.path.startsWith("layers.0.fallback"))).toBe(true);
  });

  it("no fallback validates (nothing drawn in its place)", () => {
    const layer = TILES_LAYER.split("\n    fallback:")[0]!;
    expect(parse(v1(CITY, layer)).success).toBe(true);
  });
});
