/**
 * Conformance: a `maxBounds` the renderer reshapes for an older runtime — an
 * open longitude (below 6.16), or a finite span of a multiple of 360° (below
 * 6.19) — is bounds the real MapLibre can construct a map with (ml-a91w).
 *
 * @remarks
 * map-options.test.ts and map-renderer-map-options.test.ts prove what value
 * reaches `new Map(...)` and `setMaxBounds`; with a mocked map they passed
 * while the real one threw. Below 6.16 the renderer closed an open longitude
 * at exactly ±180, and MapLibre before 6.19 wraps both longitude limits into
 * `[0, worldSize)`, so a 360° span is zero wide: its constrain zooms by
 * `width / 0`, and the constructor throws "Cannot read properties of null
 * (reading '0')" (5.x, 6.x: the infinite zoom makes the view matrix
 * singular) or lands at the maximum zoom (4.x) — maplibre/maplibre-gl-js#9018.
A document that writes `[-180, s, 180, n]` itself hit the same wall; 6.19
(#9022) reads such a span as no longitude limit, and below it the renderer
now closes it just inside ±180 too, silently.
 *
 * This file does NOT mock maplibre-gl: it builds the genuine `Map`, with its
 * genuine transform and constrain, on whatever maplibre-gl is installed (CI
 * runs the core suite on each supported major). Only the painter is stubbed —
 * it needs WebGL, which jsdom has no answer for — and nothing the constrain
 * reads comes from it. The browser proof is e2e/map-options-6x.spec.ts.
 */
import { describe, it, expect, vi, afterEach } from "vitest";

// Real maplibre-gl touches browser APIs jsdom does not implement. Hoisted so
// the polyfills exist before the module is imported and evaluated.
vi.hoisted(() => {
  const w = globalThis as any;
  w.URL.createObjectURL ??= () => "blob:conformance";
  w.URL.revokeObjectURL ??= () => {};
  w.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  w.Worker ??= class {
    postMessage() {}
    terminate() {}
    addEventListener() {}
  };
});

import * as maplibregl from "maplibre-gl";
import { maxBoundsForRuntime } from "../../src/renderer/map-options";
import { meetsVersion } from "../../src/capabilities";

const INSTALLED = maplibregl.getVersion();
/** The band map on examples/verification/map-options-6x.html. */
const OPEN = [-Infinity, -60, Infinity, 75];
const CAMERA = { center: [0, 30] as [number, number], zoom: 1 };

const maps: maplibregl.Map[] = [];
afterEach(() => {
  for (const map of maps.splice(0)) {
    try {
      map.remove();
    } catch {
      // the stub painter has nothing to release
    }
  }
  document.body.innerHTML = "";
});

/** A real `Map` (400x300: jsdom's container has no size), with only the WebGL painter stubbed. */
function realMap(options: Record<string, unknown>): maplibregl.Map {
  const proto = maplibregl.Map.prototype as unknown as { _setupPainter: () => void };
  const setupPainter = proto._setupPainter;
  proto._setupPainter = function (this: { painter: unknown }) {
    // What the constructor's resize reads (6.19+ also asks the context whether it was lost).
    this.painter = {
      resize() {},
      overLimit: () => false,
      markTerrainDepthDirty() {},
      destroy() {},
      context: { gl: { isContextLost: () => false } },
    };
  };
  try {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const map = new maplibregl.Map({
      container,
      attributionControl: false,
      maplibreLogo: false,
      interactive: false,
      ...options,
    } as unknown as maplibregl.MapOptions);
    maps.push(map);
    return map;
  } finally {
    proto._setupPainter = setupPainter;
  }
}

const bounds = (map: maplibregl.Map) => {
  const b = map.getMaxBounds();
  return b ? [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()] : null;
};

describe(`maxBounds MapLibre cannot take as written, on the real maplibre-gl ${INSTALLED}`, () => {
  it.runIf(!meetsVersion(INSTALLED, "6.19.0"))("MapLibre before 6.19 cannot take an exact 360° span (why the renderer closes just inside ±180)", () => {
    // maplibre/maplibre-gl-js#9018: 5.x and 6.x throw, 4.x lands at the maximum zoom.
    let map: maplibregl.Map | null = null;
    let error: unknown = null;
    try {
      map = realMap({ ...CAMERA, maxBounds: [-180, -60, 180, 75] });
    } catch (e) {
      error = e;
    }
    if (error) expect(String(error)).toMatch(/Cannot read properties of null \(reading '0'\)/);
    else expect(map!.getZoom()).not.toBeCloseTo(CAMERA.zoom, 3);
  });

  // Each shape the renderer passes MapLibre, for each runtime the repo supports below a floor and
  // the one installed: an open longitude (6.16) and a finite span of a multiple of 360° (6.19).
  const SHAPES = [
    { name: "an open longitude", value: OPEN, open: (v: string) => meetsVersion(v, "6.16.0") },
    { name: "a whole-world span", value: [-180, -60, 180, 75], open: () => false },
    { name: "a whole-world span (corners)", value: [[-180, -60], [180, 75]], open: () => false },
  ];
  for (const shape of SHAPES) {
    for (const version of new Set(["4.7.1", "5.24.0", "6.12.0", "6.18.0", INSTALLED])) {
      it(`${shape.name}, shaped for ${version}, constructs a map that keeps its camera and holds the latitude limits`, () => {
        const { value } = maxBoundsForRuntime(shape.value, version);
        const map = realMap({ ...CAMERA, maxBounds: value });
        expect(map.getZoom()).toBeCloseTo(CAMERA.zoom, 6);
        expect(map.getCenter().lng).toBeCloseTo(0, 6);
        expect(map.getCenter().lat).toBeCloseTo(30, 6);
        const [west, south, east, north] = bounds(map)!;
        expect([south, north]).toEqual([-60, 75]);
        if (shape.open(version)) {
          expect([west, east]).toEqual([-Infinity, Infinity]);
        } else {
          expect(west).toBeCloseTo(-180, 6);
          expect(east).toBeCloseTo(180, 6);
        }
        // the latitude limit holds
        map.jumpTo({ center: [10, 85], zoom: 3 });
        expect(map.getCenter().lat).toBeLessThan(75);
        expect(map.getZoom()).toBeCloseTo(3, 6);
      });

      it(`${shape.name}, shaped for ${version}, through setMaxBounds (a live update) keeps the camera`, () => {
        const map = realMap({ ...CAMERA });
        map.setMaxBounds(maxBoundsForRuntime(shape.value, version).value as maplibregl.LngLatBoundsLike);
        expect(map.getZoom()).toBeCloseTo(CAMERA.zoom, 6);
        expect(bounds(map)![1]).toBe(-60);
        expect(bounds(map)![3]).toBe(75);
      });
    }
  }
});
