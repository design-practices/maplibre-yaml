/**
 * @file The sun as MapLibre's light: `sunToLightPosition`, its inverse, `resolveLight` (ml-3mwb U3, KTD3a, S6)
 *
 * S6 (e2e/light-sun.spec.ts, on maplibre-gl 4.7.1, 5.24.1, 6.12.0 and
 * 6.23.1): `light: { anchor: map, position: [1.15, A, 60] }` lights the
 * face whose outward normal points to compass A — A = 0 the north face,
 * 90 the east, 180 the south, 270 the west. MapLibre's azimuth is the
 * compass direction the light comes from, as the style spec says, so the
 * sun's azimuth maps to it unchanged.
 */
import { describe, it, expect } from "vitest";
import { lightToSunVector, resolveLight, sunToLightPosition } from "../../src/sun/light";

const close = (actual: number[], wanted: number[], digits = 9) => actual.forEach((v, i) => expect(v).toBeCloseTo(wanted[i]!, digits));

describe("sunToLightPosition (the S6 convention)", () => {
  it("azimuth through unchanged (S6), polar = 90 − altitude, MapLibre's default radial", () => {
    expect(sunToLightPosition(225, 30)).toEqual([1.15, 225, 60]);
    expect(sunToLightPosition(0, 45)).toEqual([1.15, 0, 45]);
    expect(sunToLightPosition(90, 10)).toEqual([1.15, 90, 80]);
  });

  it("azimuths wrap into [0, 360)", () => {
    expect(sunToLightPosition(-90, 30)[1]).toBe(270);
    expect(sunToLightPosition(360, 30)[1]).toBe(0);
    expect(sunToLightPosition(725, 30)[1]).toBe(5);
  });

  it("the polar angle spans the spec's 0–180: overhead 0, below the horizon over 90 (D3), the nadir 180", () => {
    expect(sunToLightPosition(10, 90)[2]).toBe(0);
    expect(sunToLightPosition(10, 0)[2]).toBe(90);
    expect(sunToLightPosition(10, -12)[2]).toBe(102);
    expect(sunToLightPosition(10, -90)[2]).toBe(180);
  });
});

describe("lightToSunVector (east, north, up toward the light)", () => {
  it("names the compass direction of the azimuth (S6)", () => {
    close(lightToSunVector([1.15, 0, 90]), [0, 1, 0]);
    close(lightToSunVector([1.15, 90, 90]), [1, 0, 0]);
    close(lightToSunVector([1.15, 180, 90]), [0, -1, 0]);
    close(lightToSunVector([1.15, 270, 90]), [-1, 0, 0]);
    close(lightToSunVector([1.15, 123, 0]), [0, 0, 1]);
  });

  it("is the inverse of sunToLightPosition: a unit vector at the sun's azimuth and altitude", () => {
    for (const [az, alt] of [[245.33, 59.17], [10, -20], [180, 1], [300, 89]] as const) {
      const r = Math.PI / 180;
      close(lightToSunVector(sunToLightPosition(az, alt)), [Math.cos(alt * r) * Math.sin(az * r), Math.cos(alt * r) * Math.cos(az * r), Math.sin(alt * r)]);
    }
  });

  it("MapLibre's default light ([1.15, 210, 30]) is south-south-west, 60° up", () => {
    const [e, n, u] = lightToSunVector([1.15, 210, 30]);
    expect(e).toBeLessThan(0);
    expect(n).toBeLessThan(0);
    expect(u).toBeCloseTo(Math.cos(Math.PI / 6), 9);
  });
});

describe("resolveLight", () => {
  const center: [number, number] = [-74.011, 40.7069];

  it("a light without sun is returned as it is", () => {
    const light = { anchor: "viewport" as const, intensity: 0.3 };
    expect(resolveLight(light, center)).toBe(light);
  });

  it("the direct form: azimuth and altitude, color and intensity kept, anchor map", () => {
    expect(resolveLight({ sun: { azimuth: 225, altitude: 30 }, color: "#fff6e0", intensity: 0.4 }, center)).toEqual({
      anchor: "map",
      position: [1.15, 225, 60],
      color: "#fff6e0",
      intensity: 0.4,
    });
  });

  it("from date, time and zone at the map's centre (AE1)", () => {
    const light = resolveLight({ sun: { date: "2026-06-21", time: "15:00", timezone: "America/New_York" } }, center);
    expect(Object.keys(light).sort()).toEqual(["anchor", "position"]);
    const [r, a, p] = light.position as [number, number, number];
    expect(r).toBe(1.15);
    expect(Math.abs(a - 245.33)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(90 - p - 59.17)).toBeLessThanOrEqual(0.5);
  });

  it("`at` wins over the centre: the same instant from Sydney is another sun", () => {
    const sun = { date: "2026-06-21", time: "15:00", timezone: "America/New_York" };
    const here = resolveLight({ sun }, center).position as number[];
    const there = resolveLight({ sun: { ...sun, at: [151.2093, -33.8688] as [number, number] } }, center).position as number[];
    // 05:00 the next morning in Sydney, before sunrise in winter: below the horizon.
    expect(there[2]).toBeGreaterThan(90);
    expect(here[2]).toBeLessThan(90);
  });

  it("an anchor: map written beside sun is kept (it is what sun means)", () => {
    expect(resolveLight({ anchor: "map", sun: { azimuth: 0, altitude: 90 } }, center)).toEqual({ anchor: "map", position: [1.15, 0, 0] });
  });

  it("throws, worded, on a sun the parser would refuse (a document that bypassed it)", () => {
    expect(() => resolveLight({ sun: { time: "3pm", timezone: "UTC", date: "2026-01-01" } }, center)).toThrow(/light\.sun\.time/);
    expect(() => resolveLight({ sun: { azimuth: 10, altitude: 10 } }, undefined)).not.toThrow();
    expect(() => resolveLight({ sun: { date: "2026-01-01", time: "12:00", timezone: "UTC" } }, undefined)).toThrow(/at:/);
  });
});
