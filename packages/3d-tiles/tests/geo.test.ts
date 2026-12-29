/**
 * The frame math (src/geo.ts): WGS84 and east/north/up, and the two maps
 * into MapLibre's worlds — Mercator, checked against maplibre-gl's own
 * `MercatorCoordinate`, and the unit sphere, against MapLibre's convention.
 */
import { describe, it, expect } from "vitest";
import { MercatorCoordinate } from "maplibre-gl";
import {
  distanceMetres,
  ecefFromLngLat,
  ecefToEnu,
  enuToGlobe,
  enuToMercator,
  lngLatFromEcef,
  mercatorAt,
  sunFromLight,
  MAPLIBRE_EARTH_RADIUS,
} from "../src/geo";

/** A column-major 4x4 times a point. */
function apply(m: ArrayLike<number>, [x, y, z]: number[]): number[] {
  const out = [0, 1, 2].map((r) => m[r]! * x! + m[4 + r]! * y! + m[8 + r]! * z! + m[12 + r]!);
  const w = m[3]! * x! + m[7]! * y! + m[11]! * z! + m[15]!;
  return out.map((v) => v / w);
}

describe("WGS84 and east/north/up", () => {
  it("lng/lat/height round-trips through ECEF", () => {
    for (const [lng, lat, h] of [[139.6917, 35.6895, 40], [-75.596, 40.0384, 120], [0, 0, 0], [170, -60, 3000]] as const) {
      const p = lngLatFromEcef(ecefFromLngLat(lng, lat, h));
      expect(p.lng).toBeCloseTo(lng, 9);
      expect(p.lat).toBeCloseTo(lat, 9);
      expect(p.h).toBeCloseTo(h, 3);
    }
  });

  it("the anchor frame puts the anchor at the origin, 100 m up at z = 100, and east along x", () => {
    const m = ecefToEnu(139.6917, 35.6895, 40);
    const at = apply(m, ecefFromLngLat(139.6917, 35.6895, 40));
    at.forEach((v) => expect(v).toBeCloseTo(0, 4));
    expect(apply(m, ecefFromLngLat(139.6917, 35.6895, 140))[2]).toBeCloseTo(100, 4);
    const east = apply(m, ecefFromLngLat(139.6927, 35.6895, 40));
    expect(east[0]).toBeGreaterThan(90);
    expect(Math.abs(east[1]!)).toBeLessThan(0.1);
  });
});

describe("MapLibre's Mercator world", () => {
  it("matches maplibre-gl's MercatorCoordinate and its metre scale", () => {
    for (const [lng, lat] of [[139.6917, 35.6895], [-75.596, 40.0384], [12.5, -41.9]] as const) {
      const ours = mercatorAt(lng, lat);
      const theirs = MercatorCoordinate.fromLngLat([lng, lat], 0);
      expect(ours.x).toBeCloseTo(theirs.x, 12);
      expect(ours.y).toBeCloseTo(theirs.y, 12);
      expect(ours.scale / theirs.meterInMercatorCoordinateUnits()).toBeCloseTo(1, 9);
    }
  });

  it("maps the anchor frame's metres to Mercator units, north to -y", () => {
    const m = enuToMercator(139.6917, 35.6895);
    const { x, y, scale } = mercatorAt(139.6917, 35.6895);
    const p = apply(m, [100, 200, 50]);
    expect(p[0]).toBeCloseTo(x + 100 * scale, 12);
    expect(p[1]).toBeCloseTo(y - 200 * scale, 12);
    expect(p[2]).toBeCloseTo(50 * scale, 12);
  });
});

describe("MapLibre's unit-sphere globe", () => {
  it("puts the anchor on the unit sphere where MapLibre does (x = sin lng cos lat, y = sin lat, z = cos lng cos lat)", () => {
    const lng = 139.6917, lat = 35.6895;
    const p = apply(enuToGlobe(lng, lat), [0, 0, 0]);
    const l = (lng * Math.PI) / 180, f = (lat * Math.PI) / 180;
    expect(p[0]).toBeCloseTo(Math.sin(l) * Math.cos(f), 12);
    expect(p[1]).toBeCloseTo(Math.sin(f), 12);
    expect(p[2]).toBeCloseTo(Math.cos(l) * Math.cos(f), 12);
  });

  it("a metre up is 1 / MapLibre's earth radius outward; east and north stay tangent", () => {
    const m = enuToGlobe(10, 20);
    const o = apply(m, [0, 0, 0]);
    const up = apply(m, [0, 0, 1000]);
    expect(Math.hypot(...up) - Math.hypot(...o)).toBeCloseTo(1000 / MAPLIBRE_EARTH_RADIUS, 12);
    const east = apply(m, [1000, 0, 0]).map((v, i) => v - o[i]!);
    const north = apply(m, [0, 1000, 0]).map((v, i) => v - o[i]!);
    expect(east.reduce((s, v, i) => s + v * o[i]!, 0)).toBeCloseTo(0, 12);
    expect(north.reduce((s, v, i) => s + v * o[i]!, 0)).toBeCloseTo(0, 12);
    expect(north[1]).toBeGreaterThan(0); // north goes up the y (polar) axis
  });
});

describe("the sun and distances", () => {
  it("reads a MapLibre light as the effects package does (viewport lights turn with the bearing)", () => {
    const overhead = sunFromLight({ position: [1.15, 0, 0] }, 0);
    expect(overhead[2]).toBeCloseTo(1, 12);
    const fromEast = sunFromLight({ anchor: "map", position: [1.15, 90, 90] }, 45);
    expect(fromEast[0]).toBeCloseTo(1, 12);
    const turned = sunFromLight({ anchor: "viewport", position: [1.15, 90, 90] }, 90);
    expect(turned[1]).toBeCloseTo(-1, 12);
    expect(sunFromLight({ position: "nope" }, 0)).toEqual([0, 0, 1]);
  });

  it("measures great-circle metres", () => {
    expect(distanceMetres({ lng: 0, lat: 0 }, { lng: 0, lat: 1 })).toBeCloseTo((Math.PI / 180) * MAPLIBRE_EARTH_RADIUS, 3);
  });
});
