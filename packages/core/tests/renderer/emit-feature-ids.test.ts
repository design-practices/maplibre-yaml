/**
 * @file `hover.emit` joins the `hover.highlight` feature-id rule (ml-o30)
 *
 * @description
 * `hover.emit` dedupes by feature id — it fires once per feature entered —
 * and skips, with a warning, a feature that has none. A GeoJSON source a
 * `hover.highlight` layer draws from gets `generateId: true` unless the author
 * chose an id strategy (ml-aot.142); a source a `hover.emit` layer draws from
 * now gets the same, on every path: a named source, an inline one, a live
 * update that adds the emit, and the style.json emitter (`projectStyle`), so a
 * compiled style's `attachInteractions` finds ids too.
 */
import { describe, it, expect } from "vitest";
import { validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { namedSourcesNeedingIds, needsFeatureIds } from "../../src/renderer/highlight-paint";
import { diff } from "../../src/renderer/update/diff";
import type { AppliedDocument } from "../../src/renderer/update/types";
import { NO_HINTS } from "../../src/renderer/update/rebuild";
import { projectStyle } from "../../src/emitter";
import { normalizeMapBlock, type V1MapInput } from "../../src/model";

const hoverEmit = { hover: { emit: { event: "hovered", payload: { name: { property: "name" } } } } };
const clickEmit = { click: { emit: { event: "picked" } } };

describe("the runtime rule", () => {
  it("a layer with hover.emit needs feature ids; click.emit (no dedupe) does not", () => {
    expect(needsFeatureIds({ interactive: hoverEmit })).toBe(true);
    expect(needsFeatureIds({ interactive: { hover: { highlight: true } } })).toBe(true);
    expect(needsFeatureIds({ interactive: clickEmit })).toBe(false);
    expect(needsFeatureIds({ interactive: { hover: { popup: "x" } } })).toBe(false);
    expect(needsFeatureIds({})).toBe(false);
  });

  it("a named source a hover.emit layer draws from gets ids", () => {
    const ids = namedSourcesNeedingIds([
      { id: "a", source: "sites", interactive: hoverEmit },
      { id: "b", source: "plain", interactive: clickEmit },
    ]);
    expect([...ids]).toEqual(["sites"]);
  });

  it("adding hover.emit to a layer on an id-less inline source rebuilds the source with ids, as hover.highlight does", () => {
    const layer = (interactive?: unknown) =>
      ({
        id: "lots",
        type: "fill",
        source: { type: "geojson", url: "/data/lots.geojson" },
        ...(interactive ? { interactive } : {}),
      }) as never;
    const doc = (layers: never[]): AppliedDocument =>
      ({ config: { center: [0, 0], zoom: 1, mapStyle: "https://example.com/s.json" }, layers, sources: {}, options: {} }) as never;
    const result = diff(doc([layer()]), doc([layer(hoverEmit)]), NO_HINTS);
    expect(result.ops).toContainEqual(expect.objectContaining({ op: "sourceReplace", sourceId: "lots-source", reason: "generateId" }));
  });
});

describe("the style.json emitter lowers the same rule", () => {
  const emit = (input: unknown) => projectStyle(normalizeMapBlock(input as V1MapInput));
  const base = { id: "m", config: { center: [0, 0], zoom: 2 } };
  const geojsonUrl = { type: "geojson", url: "https://example.com/sites.geojson" };

  it("hover.highlight and hover.emit over id-less GeoJSON: generateId: true on the emitted source", () => {
    const { style } = emit({
      ...base,
      sources: { lit: geojsonUrl, emitted: geojsonUrl, plain: geojsonUrl },
      layers: [
        { id: "a", type: "circle", source: "lit", interactive: { hover: { highlight: true } } },
        { id: "b", type: "circle", source: "emitted", interactive: hoverEmit },
        { id: "c", type: "circle", source: "plain", interactive: clickEmit },
        { id: "d", type: "circle", source: geojsonUrl, interactive: hoverEmit },
      ],
    });
    expect(validateStyleMin(style as never)).toEqual([]);
    const sources = style["sources"] as Record<string, Record<string, unknown>>;
    expect(sources["lit"]).toMatchObject({ generateId: true });
    expect(sources["emitted"]).toMatchObject({ generateId: true });
    expect(sources["d-source"]).toMatchObject({ generateId: true });
    // Only where a layer needs ids: other sources keep the ids their data has.
    expect(sources["plain"]!["generateId"]).toBeUndefined();
  });

  it("the author's generateId or promoteId wins, generateId: false included", () => {
    const { style } = emit({
      ...base,
      sources: {
        off: { ...geojsonUrl, generateId: false },
        promoted: { ...geojsonUrl, promoteId: "code" },
      },
      layers: [
        { id: "a", type: "circle", source: "off", interactive: { hover: { highlight: true } } },
        { id: "b", type: "circle", source: "promoted", interactive: hoverEmit },
      ],
    });
    const sources = style["sources"] as Record<string, Record<string, unknown>>;
    expect(sources["off"]!["generateId"]).toBe(false);
    expect(sources["promoted"]).toMatchObject({ promoteId: "code" });
    expect(sources["promoted"]!["generateId"]).toBeUndefined();
  });

  it("a vector source is left alone (generateId is GeoJSON-only)", () => {
    const { style } = emit({
      ...base,
      sources: { tiles: { type: "vector", url: "https://example.com/tiles.json" } },
      layers: [{ id: "a", type: "circle", source: "tiles", "source-layer": "pts", interactive: { hover: { highlight: true } } }],
    });
    const sources = style["sources"] as Record<string, Record<string, unknown>>;
    expect(sources["tiles"]!["generateId"]).toBeUndefined();
  });
});
