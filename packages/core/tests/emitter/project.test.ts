/**
 * @file Tests for the style projection
 * @module @maplibre-yaml/core/tests/emitter
 *
 * @description
 * Every case ends at MapLibre's own validator where it can. Asserting on the
 * projected object proves what we think we built; asserting `validateStyleMin`
 * returns clean proves MapLibre agrees, and that is the claim the export
 * guarantee actually makes.
 */

import { describe, it, expect } from "vitest";
import { validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { projectStyle, EmitError } from "../../src/emitter";
import { normalizeMapBlock } from "../../src/model";
import type { V1MapInput } from "../../src/model";

const emit = (input: unknown, mode?: "strict" | "with-fallbacks") =>
  projectStyle(normalizeMapBlock(input as V1MapInput), mode);

const base = { id: "m", config: { center: [-73.98, 40.75], zoom: 12 } };
const emptyGeojson = { type: "geojson", data: { type: "FeatureCollection", features: [] } };

describe("projectStyle — the erasable half compiles", () => {
  it("emits a spec-valid style for a named source and layer", () => {
    const { style } = emit({
      ...base,
      sources: { s: emptyGeojson },
      layers: [{ id: "a", type: "circle", source: "s", paint: { "circle-color": "#111" } }],
    });
    expect(validateStyleMin(style as never)).toEqual([]);
    expect(style["version"]).toBe(8);
    expect(style["center"]).toEqual([-73.98, 40.75]);
  });

  it("hoists an inline source into a named one", () => {
    const { style } = emit({
      ...base,
      layers: [{ id: "parcels", type: "circle", source: emptyGeojson }],
    });
    expect(validateStyleMin(style as never)).toEqual([]);
    const layers = style["layers"] as Record<string, unknown>[];
    expect(layers[0]!["source"]).toBe("parcels-source");
    expect(style["sources"]).toHaveProperty("parcels-source");
  });

  it("compiles `state` through, since MapLibre carries it natively", () => {
    const { style } = emit({
      ...base,
      state: { scenario: { default: "built" } },
      sources: { s: emptyGeojson },
      layers: [{ id: "a", type: "circle", source: "s" }],
    });
    expect(validateStyleMin(style as never)).toEqual([]);
    expect(style["state"]).toEqual({ scenario: { default: "built" } });
  });

  it("turns `visible: false` into layout.visibility", () => {
    const { style } = emit({
      ...base,
      sources: { s: emptyGeojson },
      layers: [{ id: "a", type: "circle", source: "s", visible: false }],
    });
    const layers = style["layers"] as Record<string, unknown>[];
    expect(layers[0]!["layout"]).toEqual({ visibility: "none" });
    expect(layers[0]).not.toHaveProperty("visible");
    expect(validateStyleMin(style as never)).toEqual([]);
  });

  it("honors `before` as array ordering", () => {
    const { style } = emit({
      ...base,
      sources: { s: emptyGeojson },
      layers: [
        { id: "base", type: "circle", source: "s" },
        { id: "under", type: "circle", source: "s", before: "base" },
      ],
    });
    const ids = (style["layers"] as Record<string, unknown>[]).map((l) => l["id"]);
    expect(ids).toEqual(["under", "base"]);
    expect(validateStyleMin(style as never)).toEqual([]);
  });
});

describe("projectStyle — the runtime half degrades", () => {
  it("drops live-data configuration and says so", () => {
    const { style, warnings } = emit({
      ...base,
      sources: { s: { ...emptyGeojson, refresh: { refreshInterval: 5000 } } },
      layers: [{ id: "a", type: "circle", source: "s" }],
    });
    expect(validateStyleMin(style as never)).toEqual([]);
    const sources = style["sources"] as Record<string, Record<string, unknown>>;
    expect(sources["s"]).not.toHaveProperty("refresh");
    expect(warnings.map((w) => w.message).join(" ")).toMatch(/refresh/);
  });

  it("drops interactions and chrome and says so", () => {
    const { style, warnings } = emit({
      ...base,
      controls: { navigation: true },
      sources: { s: emptyGeojson },
      layers: [
        {
          id: "a",
          type: "circle",
          source: "s",
          interactive: { hover: { highlight: true, tolerance: 6 }, click: { tolerance: 6, popup: [{ p: [{ str: "x" }] }] } },
          legend: { color: "#111", label: "Points" },
        },
      ],
    });
    expect(validateStyleMin(style as never)).toEqual([]);
    const layers = style["layers"] as Record<string, unknown>[];
    expect(layers[0]).not.toHaveProperty("interactive");
    expect(layers[0]).not.toHaveProperty("legend");
    // Runtime-only: the pixel tolerance never reaches the style.
    expect(JSON.stringify(style)).not.toContain("tolerance");
    expect(warnings.map((w) => w.message).join(" ")).toMatch(/interactive/);
  });

  it("warns that constructor options have no style-spec equivalent", () => {
    const { warnings } = emit({
      ...base,
      config: { center: [0, 0], zoom: 5, minZoom: 3, scrollZoom: false },
    });
    expect(warnings.map((w) => w.message).join(" ")).toMatch(/minZoom|scrollZoom/);
  });

  it("accepts erasure under --strict, because that is the contract", () => {
    // A live source that HAS compile-time data degrades to a snapshot, which is
    // what emit means. Erroring here would reject essentially every document.
    const { warnings } = emit(
      {
        ...base,
        sources: { s: { ...emptyGeojson, refresh: { refreshInterval: 5000 } } },
        layers: [{ id: "a", type: "circle", source: "s" }],
      },
      "strict"
    );
    expect(warnings.every((w) => w.kind === "contract")).toBe(true);
  });

  it("errors under --strict when the loss changes what the map shows", () => {
    // No compile-time data to fall back on: the emitted source renders empty.
    expect(() =>
      emit(
        {
          ...base,
          sources: {
            s: { type: "geojson", stream: { type: "websocket", url: "wss://example.com/live" } },
          },
          layers: [{ id: "a", type: "circle", source: "s" }],
        },
        "strict"
      )
    ).toThrow(EmitError);
  });
});

describe("projectStyle — author data is not document structure", () => {
  it("preserves feature properties named like reserved keys", () => {
    const { style } = emit({
      ...base,
      sources: {
        s: {
          type: "geojson",
          data: {
            type: "FeatureCollection",
            features: [
              {
                type: "Feature",
                geometry: { type: "Point", coordinates: [0, 0] },
                properties: { runtime: "keep me", "x-notes": "keep me too" },
              },
            ],
          },
        },
      },
      layers: [{ id: "a", type: "circle", source: "s" }],
    });
    const sources = style["sources"] as Record<string, Record<string, unknown>>;
    const data = sources["s"]!["data"] as Record<string, unknown>;
    const props = (data["features"] as Record<string, unknown>[])[0]!["properties"];
    expect(props).toEqual({ runtime: "keep me", "x-notes": "keep me too" });
    expect(validateStyleMin(style as never)).toEqual([]);
  });

  it("keeps layer metadata, which the spec carries", () => {
    const { style } = emit({
      ...base,
      sources: { s: emptyGeojson },
      layers: [{ id: "a", type: "circle", source: "s", metadata: { owner: "planning" } }],
    });
    const layers = style["layers"] as Record<string, unknown>[];
    expect(layers[0]!["metadata"]).toEqual({ owner: "planning" });
    expect(validateStyleMin(style as never)).toEqual([]);
  });
});

describe("projectStyle — attribution is sanitized on emit (GHSA-jrc7-96c5-q579)", () => {
  it("strips non-link markup from named and inline source attribution, with contract warnings", () => {
    const { style, warnings } = emit({
      ...base,
      sources: { s: { ...emptyGeojson, attribution: '<b>S</b> <a href="https://ok.test/">ok</a>' } },
      layers: [
        { id: "a", type: "circle", source: "s" },
        { id: "b", type: "circle", source: { ...emptyGeojson, attribution: "<i>B</i>" } },
      ],
    });
    const sources = style["sources"] as Record<string, Record<string, unknown>>;
    expect(sources["s"]?.["attribution"]).toBe('&lt;b&gt;S&lt;/b&gt; <a href="https://ok.test/">ok</a>');
    expect(sources["b-source"]?.["attribution"]).toBe("&lt;i&gt;B&lt;/i&gt;");
    expect(validateStyleMin(style as never)).toEqual([]);
    const paths = warnings.filter((w) => w.kind === "contract").map((w) => w.path);
    expect(paths).toEqual(
      expect.arrayContaining(["sources.s.attribution", "sources.b-source.attribution"])
    );
  });

  it("is silent for ordinary attribution", () => {
    const attribution =
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
    const { style, warnings } = emit({
      ...base,
      sources: { s: { ...emptyGeojson, attribution } },
      layers: [{ id: "a", type: "circle", source: "s" }],
    });
    const sources = style["sources"] as Record<string, Record<string, unknown>>;
    expect(sources["s"]?.["attribution"]).toBe(attribution);
    expect(warnings.filter((w) => w.path.endsWith(".attribution"))).toEqual([]);
  });
});

describe("projectStyle — stac: sources (ml-37r.10, U1)", () => {
  const HREF = "https://data.example.org/stac/boundaries/collection.json";

  it("a resolved source (url present beside stac) emits with no warning about stac, and stac never reaches style.json", () => {
    const { style, warnings } = emit({
      ...base,
      sources: {
        roads: { type: "vector", url: "https://data.example.org/roads.pmtiles", stac: HREF },
        counties: { type: "geojson", url: "https://data.example.org/counties.geojson", stac: { href: HREF, asset: "data" } },
      },
      layers: [
        { id: "roads", type: "line", source: "roads", "source-layer": "roads" },
        { id: "counties", type: "fill", source: "counties" },
      ],
    });
    expect(JSON.stringify(style)).not.toContain("stac");
    expect(warnings.filter((w) => /stac/.test(w.path) || w.construct === "source.stac")).toEqual([]);
    const sources = style["sources"] as Record<string, Record<string, unknown>>;
    expect(sources["roads"]!["url"]).toBe("pmtiles://https://data.example.org/roads.pmtiles");
  });

  it("an unresolved source (stac without url) warns with the export class, lossy, and --strict refuses", () => {
    const input = {
      ...base,
      sources: { roads: { type: "vector", stac: HREF } },
      layers: [{ id: "roads", type: "line", source: "roads", "source-layer": "roads" }],
    };
    const { style, warnings } = emit(input);
    expect(JSON.stringify(style)).not.toContain("stac");
    const warning = warnings.find((w) => w.path === "sources.roads.stac");
    expect(warning, JSON.stringify(warnings)).toBeDefined();
    expect(warning).toMatchObject({ kind: "lossy", construct: "source.stac", exportClass: "exports" });
    expect(warning!.message).toMatch(/resolve/i);
    expect(() => emit(input, "strict")).toThrow(EmitError);
  });

  it("an inline layer source is treated the same", () => {
    const resolved = emit({
      ...base,
      layers: [
        {
          id: "imagery",
          type: "raster",
          source: { type: "raster", url: "https://data.example.org/scene.tif", stac: { href: HREF, item: "r1" } },
        },
      ],
    });
    expect(resolved.warnings.filter((w) => w.construct === "source.stac")).toEqual([]);
    expect(JSON.stringify(resolved.style)).not.toContain('"stac"');
    const unresolved = emit({
      ...base,
      layers: [{ id: "imagery", type: "raster", source: { type: "raster", stac: HREF } }],
    });
    expect(unresolved.warnings.find((w) => w.construct === "source.stac")).toMatchObject({
      path: "layers.imagery.source.stac",
      kind: "lossy",
    });
  });
});
