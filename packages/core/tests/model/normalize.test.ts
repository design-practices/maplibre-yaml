/**
 * @file Tests for v1 → v2 model normalization
 * @module @maplibre-yaml/core/tests/model
 *
 * @description
 * The model's contract is that it loses nothing and invents nothing. These
 * tests assert both directions: the split puts each key on the correct side,
 * and the round trip reconstructs the author's document exactly — including
 * which keys are *absent*, which is the property the renderer depends on.
 */

import { describe, it, expect } from "vitest";
import {
  normalizeMapBlock,
  normalizeLayer,
  normalizeSource,
  denormalizeConfig,
  denormalizeLayers,
  denormalizeSources,
  denormalizeOptions,
} from "../../src/model";
import type { V1MapInput } from "../../src/model";
import { YAMLParser } from "../../src/parser/yaml-parser";
import { toModel } from "../../src/model/to-model";

const minimalInput = (over: Partial<V1MapInput> = {}): V1MapInput =>
  ({
    id: "m",
    config: {
      center: [-74.006, 40.7128],
      zoom: 12,
      mapStyle: "https://demotiles.maplibre.org/style.json",
    },
    ...over,
  }) as V1MapInput;

describe("normalizeMapBlock — config: is cut, not moved", () => {
  it("routes camera keys to the style half", () => {
    const model = normalizeMapBlock(
      minimalInput({
        config: {
          center: [1, 2],
          zoom: 5,
          pitch: 45,
          bearing: 90,
          mapStyle: "https://x.test/s.json",
        },
      } as Partial<V1MapInput>)
    );
    expect(model.style.camera).toEqual({ center: [1, 2], zoom: 5, pitch: 45, bearing: 90 });
    expect(model.runtime.map).toEqual({});
  });

  it("routes constructor options to the runtime half", () => {
    const model = normalizeMapBlock(
      minimalInput({
        config: {
          center: [1, 2],
          zoom: 5,
          minZoom: 3,
          maxZoom: 18,
          scrollZoom: false,
          hash: true,
          renderWorldCopies: false,
        },
      } as Partial<V1MapInput>)
    );
    expect(model.runtime.map).toEqual({
      minZoom: 3,
      maxZoom: 18,
      scrollZoom: false,
      hash: true,
      renderWorldCopies: false,
    });
    expect(Object.keys(model.style.camera).sort()).toEqual(["center", "zoom"]);
  });

  it("renames mapStyle to basemap on the style side (R10)", () => {
    const model = normalizeMapBlock(minimalInput());
    expect(model.style.basemap).toBe("https://demotiles.maplibre.org/style.json");
    expect(model.runtime.map).not.toHaveProperty("mapStyle");
  });

  it("sends an unrecognized config key to the runtime half rather than dropping it", () => {
    const model = normalizeMapBlock(
      minimalInput({
        config: { center: [1, 2], zoom: 5, someFutureMapOption: true },
      } as Partial<V1MapInput>)
    );
    expect(model.runtime.map["someFutureMapOption"]).toBe(true);
  });
});

describe("normalizeMapBlock — key presence is preserved exactly", () => {
  /**
   * The licensing case. MapLibre merges constructor options over its defaults,
   * so `attributionControl: undefined` overwrites the default and the map ends
   * up with no attribution at all. A normalizer that enumerates known keys and
   * reassembles would reintroduce it; this asserts we partition the author's
   * own keys instead.
   */
  it("does not invent keys the author omitted", () => {
    const model = normalizeMapBlock(
      minimalInput({ config: { center: [1, 2], zoom: 5 } } as Partial<V1MapInput>)
    );
    const reassembled = denormalizeConfig(model) as unknown as Record<string, unknown>;

    expect(Object.keys(reassembled).sort()).toEqual(["center", "zoom"]);
    expect("attributionControl" in reassembled).toBe(false);
    expect("mapStyle" in reassembled).toBe(false);
    expect("pitch" in reassembled).toBe(false);
  });

  it("preserves an explicitly-false value rather than treating it as absent", () => {
    const model = normalizeMapBlock(
      minimalInput({
        config: { center: [1, 2], zoom: 5, attributionControl: false },
      } as Partial<V1MapInput>)
    );
    const reassembled = denormalizeConfig(model) as unknown as Record<string, unknown>;
    expect("attributionControl" in reassembled).toBe(true);
    expect(reassembled["attributionControl"]).toBe(false);
  });

  it("round-trips the author's config keys exactly", () => {
    const config = {
      center: [-74.006, 40.7128],
      zoom: 12,
      pitch: 45,
      mapStyle: "https://x.test/s.json",
      minZoom: 2,
      scrollZoom: false,
    };
    const model = normalizeMapBlock(minimalInput({ config } as Partial<V1MapInput>));
    const reassembled = denormalizeConfig(model) as unknown as Record<string, unknown>;
    expect(reassembled).toEqual(config);
    expect(Object.keys(reassembled).sort()).toEqual(Object.keys(config).sort());
  });
});

describe("normalizeSource — the 0.4.0 scrub list, declared", () => {
  it("splits live-data keys from spec keys", () => {
    const model = normalizeSource({
      type: "geojson",
      url: "/data/x.geojson",
      promoteId: "bbl",
      cluster: true,
      refresh: { refreshInterval: 5000 },
      cache: { enabled: true },
    } as never);

    expect(model.spec).toEqual({
      type: "geojson",
      url: "/data/x.geojson",
      promoteId: "bbl",
      cluster: true,
    });
    expect(model.runtime).toEqual({
      refresh: { refreshInterval: 5000 },
      cache: { enabled: true },
    });
  });

  it("treats the legacy top-level refresh fields as runtime", () => {
    const model = normalizeSource({
      type: "geojson",
      url: "/x.geojson",
      refreshInterval: 5000,
      updateStrategy: "merge",
      updateKey: "id",
    } as never);
    expect(Object.keys(model.spec).sort()).toEqual(["type", "url"]);
    expect(Object.keys(model.runtime).sort()).toEqual([
      "refreshInterval",
      "updateKey",
      "updateStrategy",
    ]);
  });

  it("keeps an unrecognized source key on the spec side", () => {
    const model = normalizeSource({ type: "geojson", url: "/x.geojson", buffer: 64 } as never);
    expect(model.spec["buffer"]).toBe(64);
    expect(model.runtime).toEqual({});
  });
});

describe("normalizeLayer — experience keys split from cartography", () => {
  it("splits interactions, legend, label and toggle from the spec", () => {
    const model = normalizeLayer({
      id: "pts",
      type: "circle",
      source: "s",
      paint: { "circle-color": "#111" },
      interactive: { hover: { highlight: true } },
      legend: { color: "#111", label: "Points" },
      label: "Points",
      toggleable: true,
    } as never);

    expect(Object.keys(model.spec).sort()).toEqual(["id", "paint", "source", "type"]);
    expect(Object.keys(model.runtime).sort()).toEqual([
      "interactive",
      "label",
      "legend",
      "toggleable",
    ]);
  });

  it("keeps `metadata` on the spec side so it reaches the emitted style", () => {
    // Deliberate: `metadata` is a legal style-spec layer property that MapLibre
    // carries through, and downstream tools read it. The trade is that it rides
    // into any redistributed artifact, so it is documented rather than dropped.
    const model = normalizeLayer({
      id: "pts",
      type: "circle",
      source: "s",
      metadata: { owner: "planning-dept" },
    } as never);
    expect(model.spec["metadata"]).toEqual({ owner: "planning-dept" });
    expect(model.runtime).not.toHaveProperty("metadata");
  });

  it("keeps `visible` on the spec side — it erases to layout.visibility", () => {
    const model = normalizeLayer({
      id: "pts",
      type: "circle",
      source: "s",
      visible: false,
    } as never);
    expect(model.spec["visible"]).toBe(false);
    expect(model.runtime).not.toHaveProperty("visible");
  });
});

describe("round trip — the fidelity proof", () => {
  it("reconstructs layers exactly", () => {
    const layers = [
      {
        id: "a",
        type: "circle",
        source: "s",
        paint: { "circle-color": "#111" },
        interactive: { hover: { highlight: true } },
      },
      { id: "b", type: "line", source: "s", visible: false },
    ];
    const model = normalizeMapBlock(minimalInput({ layers } as never));
    expect(denormalizeLayers(model)).toEqual(layers);
  });

  it("reconstructs named sources exactly", () => {
    const sources = {
      parcels: { type: "geojson", url: "/x.geojson", refresh: { refreshInterval: 5000 } },
    };
    const model = normalizeMapBlock(minimalInput({ sources } as never));
    expect(denormalizeSources(model)).toEqual(sources);
  });

  it("carries controls and legend through the runtime half", () => {
    const controls = { navigation: true } as never;
    const legend = { title: "Legend" } as never;
    const model = normalizeMapBlock(minimalInput({ controls, legend }));
    expect(model.runtime.controls).toEqual(controls);
    expect(denormalizeOptions(model)).toEqual({ controls, legend });
  });

  it("omits controls and legend from options when the author set neither", () => {
    const model = normalizeMapBlock(minimalInput());
    expect(denormalizeOptions(model)).toEqual({});
  });

  it("carries markers through the runtime half into renderer options (U5)", () => {
    const markers = [{ at: [1, 2], color: "#e63946" }];
    const model = normalizeMapBlock(minimalInput({ markers } as never));
    expect(model.runtime.markers).toEqual(markers);
    expect(denormalizeOptions(model).markers).toEqual(markers);
  });

  it("carries parameters through the runtime half into renderer options (U8)", () => {
    const parameters = { minPop: { label: "Min population", type: "range" } };
    const model = normalizeMapBlock(minimalInput({ parameters } as never));
    expect(model.runtime.parameters).toEqual(parameters);
    expect(denormalizeOptions(model).parameters).toEqual(parameters);
  });

  it("carries images through the style half into renderer options (U6)", () => {
    const images = { poi: "https://x.example/poi.png" };
    const model = normalizeMapBlock(minimalInput({ images } as never));
    expect(model.style.images).toEqual(images);
    expect(denormalizeOptions(model).images).toEqual(images);
  });

  it("carries terrain/sky/projection through the style half into renderer options (U15)", () => {
    const terrain = { source: "dem", exaggeration: 2 };
    const sky = { "sky-color": "#00f" };
    const projection = { type: "globe" as const };
    const model = normalizeMapBlock(minimalInput({ terrain, sky, projection } as never));
    expect(model.style.terrain).toEqual(terrain);
    expect(model.style.sky).toEqual(sky);
    expect(model.style.projection).toEqual(projection);
    // The live style never carries them — the renderer applies them imperatively.
    const options = denormalizeOptions(model);
    expect(options.terrain).toEqual(terrain);
    expect(options.sky).toEqual(sky);
    expect(options.projection).toEqual(projection);
    // ...and they must never leak into MapLibre's constructor options.
    const config = denormalizeConfig(model) as unknown as Record<string, unknown>;
    expect(config["terrain"]).toBeUndefined();
    expect(config["projection"]).toBeUndefined();
  });

  it("an empty images record normalizes away (U6)", () => {
    const model = normalizeMapBlock(minimalInput({ images: {} } as never));
    expect(model.style.images).toBeUndefined();
    expect(denormalizeOptions(model).images).toBeUndefined();
  });

  it("carries the state block into renderer options (global-state defaults, U1)", () => {
    const state = { minPop: { default: 5 } };
    const model = normalizeMapBlock(minimalInput({ state } as never));
    expect(model.style.state).toEqual(state);
    expect(denormalizeOptions(model)).toEqual({ state });
  });

  it("does not invent empty runtime containers", () => {
    const model = normalizeMapBlock(minimalInput());
    expect(model.runtime.container).toBeUndefined();
    expect(model.runtime.parameters).toBeUndefined();
    expect(model.style.state).toBeUndefined();
  });
});

describe("state: accepted early (R13, AE6)", () => {
  it("puts state on the style side and parameter metadata on the runtime side", () => {
    const model = normalizeMapBlock(
      minimalInput({
        state: { scenario: { default: "built" } },
        parameters: { scenario: { label: "Scenario", type: "enum" } },
      } as Partial<V1MapInput>)
    );
    expect(model.style.state).toEqual({ scenario: { default: "built" } });
    expect(model.runtime.parameters).toEqual({
      scenario: { label: "Scenario", type: "enum" },
    });
    expect(model.runtime.map).not.toHaveProperty("state");
  });

  it("does not leak state or parameters into MapLibre constructor options", () => {
    const model = normalizeMapBlock(
      minimalInput({
        state: { scenario: { default: "built" } },
        parameters: { scenario: { label: "Scenario" } },
      } as Partial<V1MapInput>)
    );
    const reassembled = denormalizeConfig(model) as unknown as Record<string, unknown>;
    expect("state" in reassembled).toBe(false);
    expect("parameters" in reassembled).toBe(false);
  });
});

/**
 * The authored `state:` shape is the style spec's own shape.
 *
 * @remarks
 * These pin the decision rather than restate it. An earlier draft accepted
 * `z.record(z.any())`, and the repo's own two suites then disagreed about
 * whether the authored form was flat or nested — with `validateStyleMin`
 * checking neither, so nothing caught it. A flat document would have validated
 * clean and then resolved to `undefined` through `global-state`.
 */
describe("state: is authored in the spec's shape", () => {
  it("accepts the nested form the spec defines", () => {
    const result = YAMLParser.safeParseMapBlock(`
type: map
id: s
config:
  center: [0, 0]
  zoom: 5
state:
  scenario:
    default: built
layers: []`);
    expect(result.success).toBe(true);
    expect((result.data as unknown as Record<string, unknown>)["state"]).toEqual({
      scenario: { default: "built" },
    });
  });

  it("rejects the flat form rather than accepting it as sugar", () => {
    const result = YAMLParser.safeParseMapBlock(`
type: map
id: s
config:
  center: [0, 0]
  zoom: 5
state:
  scenario: built
layers: []`);
    expect(result.success).toBe(false);
  });

  it("keeps the value in state: and presentation in parameters:", () => {
    const result = YAMLParser.safeParseMapBlock(`
type: map
id: s
config:
  center: [0, 0]
  zoom: 5
state:
  scenario:
    default: built
parameters:
  scenario:
    label: Massing scenario
    type: enum
    values: [built, potential]
layers: []`);
    expect(result.success).toBe(true);
    const block = result.data as unknown as Record<string, Record<string, unknown>>;
    // The default lives in one place only — `parameters` carries no `default`.
    expect(block["parameters"]!["scenario"]).not.toHaveProperty("default");
  });
});

describe("normalizeSource — stac: is a runtime key (ml-37r.10)", () => {
  it("partitions stac (string or object) to the runtime half, on every type", () => {
    for (const type of ["geojson", "vector", "raster", "raster-dem"]) {
      const model = normalizeSource({ type, stac: "https://x.org/collection.json", attribution: "x" } as never);
      expect(model.spec).toEqual({ type, attribution: "x" });
      expect(model.runtime).toEqual({ stac: "https://x.org/collection.json" });
    }
    const object = normalizeSource({
      type: "raster",
      stac: { href: "https://x.org/catalog.json", collection: "raster/scenes", item: "r1" },
    } as never);
    expect(object.spec).toEqual({ type: "raster" });
    expect(object.runtime).toEqual({
      stac: { href: "https://x.org/catalog.json", collection: "raster/scenes", item: "r1" },
    });
  });

  it("round-trips through denormalizeSources, and a v2 document reads it from runtime:", () => {
    const v1 = normalizeMapBlock(
      minimalInput({
        sources: { s: { type: "vector", stac: { href: "https://x.org/collection.json", version: "2026-08-26" } } },
      } as never)
    );
    expect(denormalizeSources(v1)).toEqual({
      s: { type: "vector", stac: { href: "https://x.org/collection.json", version: "2026-08-26" } },
    });
    const v2 = YAMLParser.safeParseMapBlock(`version: 2
type: map
id: m
style:
  basemap: https://demotiles.maplibre.org/style.json
  sources:
    s:
      type: geojson
      runtime:
        stac: https://x.org/collection.json
  layers: []
`);
    expect(v2.errors).toEqual([]);
    const model = toModel(v2.data as never);
    expect(model.style.sources["s"]!.spec).toEqual({ type: "geojson" });
    // The runtime half also carries the geojson schema's default fetchStrategy.
    expect(model.style.sources["s"]!.runtime["stac"]).toBe("https://x.org/collection.json");
  });
});
