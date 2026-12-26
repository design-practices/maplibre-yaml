/**
 * The tiler worker's work (ml-37r.18 U10): a FeatureCollection's bytes in;
 * its count and bounds, MVT tiles encoded as MapLibre's geojson worker
 * encodes the copy it queries, and its properties by column out.
 */
import { describe, it, expect } from "vitest";
import { GeoJSONVT } from "@maplibre/geojson-vt";
import { fromVectorTileJs, GeoJSONWrapper } from "@maplibre/vt-pbf";
import { TilerCore, EXTENT } from "../../src/formats/lib/geojson-tiler-core";

const enc = new TextEncoder();

const features = [
  { type: "Feature", id: 10, properties: { name: "a", nested: { k: [1, 2] } }, geometry: { type: "Point", coordinates: [-73.9, 40.7] } },
  { type: "Feature", id: "x7", properties: { name: "b", v: 2 }, geometry: { type: "Polygon", coordinates: [[[-74, 40.6], [-73.8, 40.6], [-73.8, 40.8], [-74, 40.6]]] } },
  { type: "Feature", properties: { name: "c", v: 3 }, geometry: { type: "GeometryCollection", geometries: [{ type: "Point", coordinates: [-73.7, 40.9, 12] }] } },
  { type: "Feature", properties: null, geometry: null },
];
const fc = { type: "FeatureCollection", features };

function read(options: ConstructorParameters<typeof TilerCore>[0]) {
  const core = new TilerCore(options);
  const bytes = enc.encode(JSON.stringify(fc));
  for (let at = 0; at < bytes.length; at += 37) core.push(bytes.slice(at, at + 37));
  return { core, facts: core.end() };
}

/** What MapLibre's own geojson worker encodes for the same tile (geojson_worker_source.ts, 6.x). */
function maplibre6(z: number, x: number, y: number, generateId = false): Uint8Array | null {
  const index = new GeoJSONVT(structuredClone(fc) as never, {
    buffer: 128 * 16,
    tolerance: 0.375 * 16,
    extent: EXTENT,
    maxZoom: 18,
    lineMetrics: false,
    generateId,
    updateable: true,
  } as never);
  const tile = index.getTile(z, x, y) as { features: unknown[] } | null;
  return tile ? fromVectorTileJs(new GeoJSONWrapper(tile.features as never, { version: 2, extent: EXTENT }) as never, "__$json__:") : null;
}

describe("TilerCore", () => {
  it("counts every feature and bounds every coordinate, as geojsonBounds does", () => {
    const { facts } = read({ jsonPrefix: "" });
    expect(facts.count).toBe(4);
    expect(facts.bbox).toEqual([-74, 40.6, -73.7, 40.9]);
  });

  it("encodes a tile byte for byte as maplibre-gl 6's geojson source does", () => {
    const { core } = read({ jsonPrefix: "__$json__:" });
    for (const [z, x, y] of [[0, 0, 0], [5, 9, 12], [10, 301, 385], [14, 4823, 6160]] as const) {
      expect(core.tile(z, x, y), `${z}/${x}/${y}`).toEqual(maplibre6(z, x, y));
    }
    const { core: ids } = read({ jsonPrefix: "__$json__:", generateId: true });
    expect(ids.tile(0, 0, 0)).toEqual(maplibre6(0, 0, 0, true));
  });

  it("writes nested values with the JSON prefix for maplibre-gl 6, bare before", () => {
    const text = (bytes: Uint8Array | null) => new TextDecoder().decode(bytes!);
    expect(text(read({ jsonPrefix: "__$json__:" }).core.tile(0, 0, 0))).toContain('__$json__:{"k":[1,2]}');
    const bare = text(read({ jsonPrefix: "" }).core.tile(0, 0, 0));
    expect(bare).toContain('{"k":[1,2]}');
    expect(bare).not.toContain("__$json__");
  });

  it("keeps an id maplibre-gl 4 would drop out of its tiles (legacyIds)", () => {
    const text = (bytes: Uint8Array | null) => Array.from(bytes!);
    // "x7" reads as no number: 4.x writes no id for it, 5.x+ writes parseInt's NaN (0).
    expect(text(read({ jsonPrefix: "", legacyIds: true }).core.tile(10, 301, 385))).not.toEqual(text(read({ jsonPrefix: "" }).core.tile(10, 301, 385)));
  });

  it("answers an empty tile with null, and the properties by column in file order", () => {
    const { core } = read({ jsonPrefix: "" });
    expect(core.tile(14, 0, 0)).toBeNull();
    expect(core.columns(["name", "v"])).toEqual({ name: ["a", "b", "c", undefined], v: [undefined, 2, 3, undefined] });
  });

  it("says which properties hold what a vector tile can't: nested values, nulls (ml-yor8)", () => {
    const core = new TilerCore({ jsonPrefix: "" });
    const rows = [{ a: { k: 1 }, b: null, c: "x" }, { a: 2, b: 3, d: [1] }, null];
    core.push(enc.encode(JSON.stringify({ type: "FeatureCollection", features: rows.map((properties) => ({ type: "Feature", properties, geometry: null })) })));
    core.end();
    expect(core.kinds(["a", "b", "c", "d", "missing"])).toEqual({
      a: { nested: true, nulls: false },
      b: { nested: false, nulls: true },
      c: { nested: false, nulls: false },
      d: { nested: true, nulls: false },
      missing: { nested: false, nulls: false },
    });
  });

  it("passes buffer, tolerance and maxzoom through MapLibre's scaling", () => {
    const coarse = read({ jsonPrefix: "", maxzoom: 4 }).core;
    // Past maxzoom geojson-vt cuts nothing deeper: MapLibre overzooms the z4 tile.
    expect(coarse.tile(4, 4, 6)).not.toBeNull();
    expect(coarse.tile(10, 301, 385)).toBeNull();
  });
});
