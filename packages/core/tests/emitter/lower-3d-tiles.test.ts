/**
 * `3d-tiles` sources and layers on emit (ml-3mwb.7.17 U2, KTD9, R20): the
 * layer exports its `fallback:` under its own id (or is dropped), lossy
 * either way so `--strict` refuses; the source rides root metadata with a
 * Google key replaced by YOUR_GOOGLE_MAPS_KEY unless asked to include it;
 * a Google source carries the terms a page showing it must keep.
 */
import { describe, it, expect } from "vitest";
import { YAMLParser } from "../../src/parser";
import { toModel } from "../../src/model";
import { projectStyle } from "../../src/emitter/project";
import { TILES_SOURCES_METADATA_KEY, GOOGLE_MAPS_KEY_PLACEHOLDER } from "../../src/tiles-words";
import { exportClasses } from "../../src/export";

const BG = "{ version: 8, sources: {}, layers: [{ id: bg, type: background, paint: { background-color: '#000' } }] }";

const parse = (yaml: string) => {
  const r = YAMLParser.safeParseMapBlock(yaml);
  if (!r.success) throw new Error(JSON.stringify(r.errors));
  return r.data;
};

const CITY_DOC = `type: map
id: m
config:
  center: [139.7, 35.69]
  zoom: 15
  mapStyle: ${BG}
sources:
  city:
    type: 3d-tiles
    url: https://example.com/city/tileset.json
    attribution: PLATEAU
  footprints:
    type: geojson
    data: { type: FeatureCollection, features: [] }
layers:
  - id: label-under
    type: circle
    source: footprints
  - id: city
    type: 3d-tiles
    source: city
    minzoom: 12
    paint:
      3d-tiles-opacity: 0.5
    fallback:
      type: fill-extrusion
      source: footprints
      paint:
        fill-extrusion-color: "#bbb"
        fill-extrusion-height: 20
`;

const GOOGLE_DOC = (key: string) => `type: map
id: g
config:
  center: [0, 0]
  zoom: 2
  mapStyle: ${BG}
sources:
  photoreal:
    type: 3d-tiles
    provider: google
${key}layers:
  - id: photoreal
    type: 3d-tiles
    source: photoreal
`;

const emit = (yaml: string, mode: "strict" | "with-fallbacks" = "with-fallbacks", options = {}) =>
  projectStyle(toModel(parse(yaml)), mode, options);

const layersOf = (style: Record<string, unknown>) => style["layers"] as Array<Record<string, unknown>>;

describe("emit: a 3d-tiles layer exports its fallback", () => {
  it("the fallback under the layer's id, zoom range kept; no 3d-tiles source in sources", () => {
    const { style, warnings } = emit(CITY_DOC);
    const city = layersOf(style).find((l) => l["id"] === "city");
    expect(city).toMatchObject({ id: "city", type: "fill-extrusion", source: "footprints", minzoom: 12 });
    expect(city?.["paint"]).toEqual({ "fill-extrusion-color": "#bbb", "fill-extrusion-height": 20 });
    expect(city).not.toHaveProperty("fallback");
    expect(city).not.toHaveProperty("ground");
    expect(Object.keys(style["sources"] as object)).toEqual(["footprints"]);
    const lossy = warnings.filter((w) => w.kind === "lossy");
    expect(lossy).toHaveLength(1);
    expect(lossy[0]).toMatchObject({ path: "layers.city", construct: "layer.3d-tiles", exportClass: "exports-with-fallback" });
    expect(lossy[0]!.message).toMatch(/carries its fallback \(a fill-extrusion layer\) under id `city`/);
  });

  it("the declaration rides root metadata, attribution kept", () => {
    const { style, warnings } = emit(CITY_DOC);
    const stash = (style["metadata"] as Record<string, Record<string, unknown>>)[TILES_SOURCES_METADATA_KEY];
    expect(stash).toEqual({ city: { type: "3d-tiles", url: "https://example.com/city/tileset.json", attribution: "PLATEAU" } });
    expect(warnings.find((w) => w.construct === "source.3d-tiles")).toMatchObject({ path: "sources.city", kind: "contract" });
  });

  it("--strict refuses (lossy)", () => {
    expect(() => emit(CITY_DOC, "strict")).toThrow();
  });

  it("without a fallback the layer is dropped, lossy", () => {
    const doc = CITY_DOC.split("    fallback:")[0]!;
    const { style, warnings } = emit(doc);
    expect(layersOf(style).some((l) => l["id"] === "label-under")).toBe(true);
    expect(layersOf(style).some((l) => l["id"] === "city")).toBe(false);
    expect(warnings.find((w) => w.construct === "layer.3d-tiles")?.message).toMatch(/no fallback: to export/);
  });

  it("a hidden 3d-tiles layer exports a hidden fallback", () => {
    const doc = CITY_DOC.replace("    minzoom: 12\n", "    minzoom: 12\n    visible: false\n");
    const city = layersOf(emit(doc).style).find((l) => l["id"] === "city");
    expect(city?.["layout"]).toEqual({ visibility: "none" });
  });

  it("an inline 3d-tiles source is stashed under the layer's source id", () => {
    const doc = CITY_DOC.replace("    source: city\n    minzoom", "    source: { type: 3d-tiles, url: https://example.com/t/tileset.json }\n    minzoom");
    const stash = (emit(doc).style["metadata"] as Record<string, Record<string, unknown>>)[TILES_SOURCES_METADATA_KEY];
    expect(stash?.["city-source"]).toEqual({ type: "3d-tiles", url: "https://example.com/t/tileset.json" });
  });

  it("the export-class registry's hook gives the projection's answer", () => {
    const lowered = exportClasses.get("layer.3d-tiles")!.export!({
      value: { id: "x", type: "3d-tiles", source: "s", fallback: { type: "fill", source: "f" } },
      path: "layers.x",
    });
    expect(lowered.layers).toEqual([{ type: "fill", source: "f", id: "x" }]);
  });
});

describe("emit: a Google source's key (R10, R11)", () => {
  it("a written key: becomes the placeholder; the warning says so and names the terms", () => {
    const { style, warnings } = emit(GOOGLE_DOC("    key: AIza_secret_123\n"));
    const stash = (style["metadata"] as Record<string, Record<string, unknown>>)[TILES_SOURCES_METADATA_KEY];
    expect(stash?.["photoreal"]).toEqual({ type: "3d-tiles", provider: "google", key: GOOGLE_MAPS_KEY_PLACEHOLDER });
    expect(JSON.stringify(style)).not.toContain("AIza_secret_123");
    const terms = warnings.find((w) => w.path === "sources.photoreal.key");
    expect(terms?.message).toMatch(/YOUR_GOOGLE_MAPS_KEY/);
    expect(terms?.message).toMatch(/non-Google map/);
    expect(JSON.stringify(warnings)).not.toContain("AIza_secret_123");
  });

  it("includeGoogleMapsKey writes it, and says anyone can read it", () => {
    const { style, warnings } = emit(GOOGLE_DOC("    key: AIza_secret_123\n"), "with-fallbacks", { includeGoogleMapsKey: true });
    const stash = (style["metadata"] as Record<string, Record<string, unknown>>)[TILES_SOURCES_METADATA_KEY];
    expect(stash?.["photoreal"]?.["key"]).toBe("AIza_secret_123");
    expect(warnings.find((w) => w.path === "sources.photoreal.key")?.message).toMatch(/--include-key/);
  });

  it("no key: in the document: no key in the declaration; the page supplies it", () => {
    const { style, warnings } = emit(GOOGLE_DOC(""));
    const stash = (style["metadata"] as Record<string, Record<string, unknown>>)[TILES_SOURCES_METADATA_KEY];
    expect(stash?.["photoreal"]).toEqual({ type: "3d-tiles", provider: "google" });
    expect(warnings.find((w) => w.path === "sources.photoreal.key")?.message).toMatch(/the page supplies it/);
  });
});
