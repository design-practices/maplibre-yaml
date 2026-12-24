/**
 * `i.sun` from the map's live light (ml-3mwb U4, R3): MapLibre's
 * `light.position` inverted by core's verified convention (KTD3a, S6), a
 * viewport light turned by the bearing, MapLibre's default light when none
 * is set, and a light the backend can't read leaving `i.sun` as it was.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { lightToSunVector, sunFromLight, SunTracker, DEFAULT_LIGHT_POSITION } from "../src/light";
import { resetWarnings } from "../src/log";
// Core's own convention (U3): the effects package mirrors it, never imports it at runtime.
import { lightToSunVector as coreLightToSunVector, sunToLightPosition } from "../../core/src/sun/light";

const close = (a: readonly number[], b: readonly number[], eps = 1e-9) => {
  expect(a).toHaveLength(b.length);
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, -Math.log10(eps)));
};

describe("lightToSunVector (core's convention, mirrored)", () => {
  it("agrees with core's lightToSunVector over the whole sphere", () => {
    for (let a = 0; a < 360; a += 15) {
      for (let p = 0; p <= 180; p += 15) {
        close(lightToSunVector([1.15, a, p]), coreLightToSunVector([1.15, a, p]));
      }
    }
  });

  it("points toward the compass bearing the light comes from (S6: A = 0 lights the north face)", () => {
    close(lightToSunVector([1.15, 0, 90]), [0, 1, 0]);
    close(lightToSunVector([1.15, 90, 90]), [1, 0, 0]);
    close(lightToSunVector([1.15, 180, 90]), [0, -1, 0]);
    close(lightToSunVector([1.15, 270, 90]), [-1, 0, 0]);
    close(lightToSunVector([1.15, 123, 0]), [0, 0, 1]);
  });

  it("inverts core's sunToLightPosition: the vector's altitude and azimuth are the sun's", () => {
    const [e, n, u] = lightToSunVector(sunToLightPosition(245.33, 59.17));
    expect((Math.asin(u) * 180) / Math.PI).toBeCloseTo(59.17, 9);
    expect((((Math.atan2(e, n) * 180) / Math.PI + 360) % 360)).toBeCloseTo(245.33, 9);
  });

  it("is a unit vector whatever the radial coordinate", () => {
    const v = lightToSunVector([7, 33, 41]);
    expect(Math.hypot(...v)).toBeCloseTo(1, 12);
  });
});

describe("sunFromLight", () => {
  it("anchor map: the bearing doesn't move the sun", () => {
    const light = { anchor: "map", position: [1.15, 90, 60] };
    close(sunFromLight(light, 0)!, sunFromLight(light, 137)!);
    close(sunFromLight(light, 0)!, lightToSunVector([1.15, 90, 60]));
  });

  it("anchor viewport (MapLibre's default anchor) turns the light with the bearing", () => {
    // A viewport light at azimuth A comes from screen-up + A: compass A + bearing.
    close(sunFromLight({ anchor: "viewport", position: [1.15, 0, 60] }, 90)!, lightToSunVector([1.15, 90, 60]));
    close(sunFromLight({ position: [1.15, 180, 60] }, 90)!, lightToSunVector([1.15, 270, 60]));
  });

  it("no light: MapLibre's default (anchor viewport, position [1.15, 210, 30])", () => {
    expect(DEFAULT_LIGHT_POSITION).toEqual([1.15, 210, 30]);
    close(sunFromLight(undefined, 0)!, lightToSunVector([1.15, 210, 30]));
    close(sunFromLight({}, 20)!, lightToSunVector([1.15, 230, 30]));
    // getLight() serializes only what was set: a colour-only light keeps the default position and anchor.
    close(sunFromLight({ color: "#fff", intensity: 0.4 }, 0)!, lightToSunVector([1.15, 210, 30]));
  });

  it("a position it can't read (an expression, a bad array) is null, not a guess", () => {
    expect(sunFromLight({ position: ["interpolate", ["linear"], ["zoom"], 0, ["literal", [1, 2, 3]]] }, 0)).toBeNull();
    expect(sunFromLight({ position: [1.15, "east", 30] }, 0)).toBeNull();
    expect(sunFromLight({ position: [1.15, 90] }, 0)).toBeNull();
    expect(sunFromLight({ position: [1.15, Number.NaN, 30] }, 0)).toBeNull();
  });
});

describe("SunTracker (what the backend uploads as u_fx_sun)", () => {
  beforeEach(() => resetWarnings());

  const mapWith = (light: unknown, bearing = 0) => {
    const state = { light, bearing, reads: 0 };
    return {
      state,
      map: {
        getLight: () => {
          state.reads++;
          return state.light;
        },
        getBearing: () => state.bearing,
      },
    };
  };

  it("follows the live light and caches it until the light (or, for viewport, the bearing) changes", () => {
    const { state, map } = mapWith({ anchor: "map", position: [1.15, 90, 60] });
    const t = new SunTracker();
    const first = t.read(map);
    close(first, lightToSunVector([1.15, 90, 60]));
    expect(t.read(map)).toBe(first); // same light: the same vector object, no recompute
    state.bearing = 45;
    expect(t.read(map)).toBe(first); // anchor map ignores the bearing
    state.light = { anchor: "map", position: [1.15, 270, 30] };
    close(t.read(map), lightToSunVector([1.15, 270, 30]));
    state.light = { anchor: "viewport", position: [1.15, 0, 30] };
    close(t.read(map), lightToSunVector([1.15, 45, 30]));
    state.bearing = 90;
    close(t.read(map), lightToSunVector([1.15, 90, 30]));
  });

  it("a light it can't read leaves i.sun at the previous value, with one warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { state, map } = mapWith({ anchor: "map", position: [1.15, 90, 60] });
    const t = new SunTracker();
    const before = t.read(map);
    state.light = { position: ["interpolate", ["linear"], ["zoom"], 0, ["literal", [1.15, 0, 30]], 20, ["literal", [1.15, 90, 30]]] };
    expect(t.read(map)).toEqual(before);
    expect(t.read(map)).toEqual(before);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/i\.sun/);
    warn.mockRestore();
  });

  it("a map without getLight gets MapLibre's default light", () => {
    const t = new SunTracker();
    close(t.read({ getBearing: () => 0 }), lightToSunVector([1.15, 210, 30]));
  });
});
