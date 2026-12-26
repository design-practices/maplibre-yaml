/**
 * @file Map options with a runtime floor (ml-vwz, MapLibre 6.13–6.18 parity)
 * @module @maplibre-yaml/core/tests/renderer
 *
 * @description
 * Three `config:` map options gained a shape in maplibre-gl 6.x that the
 * library mirrors verbatim and degrades below the release that introduced
 * it, with one notice (the declared-absence posture):
 *
 * - `dragRotate: { around: 'pointer' }` / `{ around: 'center', movement }`
 *   (6.15): below the floor the map still rotates (`true`).
 * - `maxBounds` with an open longitude, `[-Infinity, south, Infinity, north]`
 *   (6.16, `setMaxBounds`): below the floor the longitude closes just inside
 *   ±180 so the latitude limit still holds (an infinite longitude breaks the
 *   constrain maths on older runtimes, and so does an exact 360° span before
 *   6.19 — max-bounds-conformance.test.ts runs it on the real map).
 * - `state:` defaults as the constructor's `globalState` (6.14), so the first
 *   frame already reads them; below the floor `setGlobalStateProperty`.
 */
import { describe, it, expect } from "vitest";
import {
  dragRotateForRuntime,
  maxBoundsForRuntime,
  globalStateForRuntime,
  ALMOST_180,
} from "../../src/renderer/map-options";
import {
  DRAG_ROTATE_OPTIONS_RUNTIME_FLOOR,
  MAX_BOUNDS_OPEN_LONGITUDE_RUNTIME_FLOOR,
  GLOBAL_STATE_OPTION_RUNTIME_FLOOR,
} from "../../src/capabilities";

describe("the floors", () => {
  it("name the releases that introduced each shape", () => {
    expect(DRAG_ROTATE_OPTIONS_RUNTIME_FLOOR).toBe("6.15.0");
    expect(MAX_BOUNDS_OPEN_LONGITUDE_RUNTIME_FLOOR).toBe("6.16.0");
    expect(GLOBAL_STATE_OPTION_RUNTIME_FLOOR).toBe("6.14.0");
  });
});

describe("dragRotate (6.15: DragRotateOptions)", () => {
  it("passes a boolean through on any runtime, without a notice", () => {
    for (const version of ["4.7.1", "6.12.0", "6.18.0", undefined]) {
      expect(dragRotateForRuntime(false, version)).toEqual({ value: false });
      expect(dragRotateForRuntime(true, version)).toEqual({ value: true });
    }
  });

  it("passes the options object through at and above the floor", () => {
    const pointer = { around: "pointer" as const };
    const linear = { around: "center" as const, movement: "linear" as const };
    expect(dragRotateForRuntime(pointer, "6.15.0")).toEqual({ value: pointer });
    expect(dragRotateForRuntime(linear, "6.18.0")).toEqual({ value: linear });
  });

  it("below the floor the map still rotates (true) and one notice names the floor", () => {
    const result = dragRotateForRuntime({ around: "pointer" }, "6.12.0");
    expect(result.value).toBe(true);
    expect(result.notice).toContain("dragRotate");
    expect(result.notice).toContain("6.15.0");
    expect(result.notice).toContain("6.12.0");
    // An unknown version is not a claim the floor is met.
    expect(dragRotateForRuntime({ around: "pointer" }, undefined).value).toBe(true);
  });

  it("undefined stays undefined (MapLibre's default)", () => {
    expect(dragRotateForRuntime(undefined, "6.18.0")).toEqual({ value: undefined });
  });
});

describe("maxBounds with an open longitude (6.16: setMaxBounds)", () => {
  it("recognises MapLibre's open shape only: west -Infinity and east Infinity together, in either form; anything else passes through below the floor", () => {
    const below = "6.12.0";
    expect(maxBoundsForRuntime([-Infinity, 40.5, Infinity, 40.9], below).notice).toBeDefined();
    expect(maxBoundsForRuntime([[-Infinity, 40.5], [Infinity, 40.9]], below).notice).toBeDefined();
    for (const value of [[-74.3, 40.5, -73.7, 40.9], [[-74.3, 40.5], [-73.7, 40.9]], [-Infinity, 40.5, 10, 40.9], [null, 40.5, null, 40.9], undefined, null, "x"]) {
      expect(maxBoundsForRuntime(value, below), JSON.stringify(value)).toEqual({ value });
    }
  });

  it("passes finite bounds through on any runtime, without a notice", () => {
    const flat = [-74.3, 40.5, -73.7, 40.9];
    expect(maxBoundsForRuntime(flat, "6.12.0")).toEqual({ value: flat });
    expect(maxBoundsForRuntime(flat, "6.18.0")).toEqual({ value: flat });
    expect(maxBoundsForRuntime(undefined, "6.12.0")).toEqual({ value: undefined });
    expect(maxBoundsForRuntime(null, "6.18.0")).toEqual({ value: null });
  });

  it("passes an open longitude through at and above the floor", () => {
    const open = [-Infinity, 40.5, Infinity, 40.9];
    expect(maxBoundsForRuntime(open, "6.16.0")).toEqual({ value: open });
    const corners = [[-Infinity, 40.5], [Infinity, 40.9]];
    expect(maxBoundsForRuntime(corners, "6.18.0")).toEqual({ value: corners });
  });

  it("below the floor the longitude closes just inside ±180 (the latitude limit holds) and one notice names the floor", () => {
    const flat = maxBoundsForRuntime([-Infinity, 40.5, Infinity, 40.9], "6.12.0");
    expect(flat.value).toEqual([-ALMOST_180, 40.5, ALMOST_180, 40.9]);
    expect(flat.notice).toContain("maxBounds");
    expect(flat.notice).toContain("6.16.0");
    expect(flat.notice).toContain("6.12.0");
    // The corner form closes to the same flat bounds (MapLibre takes either).
    const corners = maxBoundsForRuntime([[-Infinity, -60], [Infinity, 60]], "5.6.0");
    expect(corners.value).toEqual([-ALMOST_180, -60, ALMOST_180, 60]);
    expect(corners.notice).toBeDefined();
    expect(maxBoundsForRuntime([-Infinity, 40.5, Infinity, 40.9], undefined).value).toEqual([-ALMOST_180, 40.5, ALMOST_180, 40.9]);
  });
});

describe("maxBounds spanning a multiple of 360° (6.19: maplibre-gl-js #9022)", () => {
  it("below 6.19 closes just inside ±180, in either form, silently (the map is the whole world the author asked for)", () => {
    for (const version of ["4.7.1", "5.24.0", "6.12.0", "6.18.0", undefined]) {
      expect(maxBoundsForRuntime([-180, -60, 180, 75], version), String(version)).toEqual({ value: [-ALMOST_180, -60, ALMOST_180, 75] });
    }
    expect(maxBoundsForRuntime([[-180, -60], [180, 75]], "6.12.0")).toEqual({ value: [-ALMOST_180, -60, ALMOST_180, 75] });
    // any span MapLibre 6.19 reads as no longitude limit: (east - west) % 360 === 0
    expect(maxBoundsForRuntime([0, -60, 360, 75], "6.12.0")).toEqual({ value: [-ALMOST_180, -60, ALMOST_180, 75] });
    expect(maxBoundsForRuntime([-540, -60, 180, 75], "6.12.0")).toEqual({ value: [-ALMOST_180, -60, ALMOST_180, 75] });
  });

  it("passes through from 6.19, and any other finite span on any runtime", () => {
    expect(maxBoundsForRuntime([-180, -60, 180, 75], "6.19.0")).toEqual({ value: [-180, -60, 180, 75] });
    expect(maxBoundsForRuntime([[-180, -60], [180, 75]], "6.23.1")).toEqual({ value: [[-180, -60], [180, 75]] });
    for (const value of [[-179, -60, 180, 75], [100, -50, 290, 62], [-180, -60, 179.5, 75]]) {
      expect(maxBoundsForRuntime(value, "6.12.0"), JSON.stringify(value)).toEqual({ value });
    }
  });
});

describe("state: defaults at construction (6.14: MapOptions.globalState)", () => {
  const state = { year: { default: 2010 }, region: { default: "north" }, empty: {} };

  it("at and above the floor, the defaults become the constructor's globalState", () => {
    expect(globalStateForRuntime(state, "6.14.0")).toEqual({ year: 2010, region: "north" });
    expect(globalStateForRuntime(state, "6.18.0")).toEqual({ year: 2010, region: "north" });
  });

  it("below the floor, or on an unknown runtime, nothing (the setter path applies them on load)", () => {
    expect(globalStateForRuntime(state, "6.13.2")).toBeUndefined();
    expect(globalStateForRuntime(state, "5.6.0")).toBeUndefined();
    expect(globalStateForRuntime(state, undefined)).toBeUndefined();
  });

  it("no state, or no defaults, is nothing on any runtime", () => {
    expect(globalStateForRuntime(undefined, "6.18.0")).toBeUndefined();
    expect(globalStateForRuntime({}, "6.18.0")).toBeUndefined();
    expect(globalStateForRuntime({ empty: {} }, "6.18.0")).toBeUndefined();
  });
});
