/**
 * @file The lon/lat rule (formats/crs): which declared CRSs MapLibre draws as-is
 */

import { describe, it, expect } from "vitest";
import { isGeographicCode, isLonLatCrs } from "../../src/formats/crs";

describe("isLonLatCrs", () => {
  it("WGS 84, NAD83, ETRS89 and CRS84 are longitude/latitude", () => {
    for (const code of [4326, 4269, 4258, 4283, 7844]) expect(isLonLatCrs({ code }), String(code)).toBe(true);
    expect(isLonLatCrs({ org: "OGC", code: "CRS84" })).toBe(true);
  });

  it("geographic CRSs on another prime meridian (Paris, Ferro, Bern, Rome…) are not: their longitudes are shifted", () => {
    for (const code of [4801, 4807, 4813, 4818, 4820, 4821, 4901, 4904]) {
      expect(isGeographicCode(code), String(code)).toBe(false);
      expect(isLonLatCrs({ code }), String(code)).toBe(false);
      // Even with an extent inside ±180/±90 (which any of them has).
      expect(isLonLatCrs({ code, envelope: [10, 45, 12, 47] }), String(code)).toBe(false);
    }
  });

  it("projected codes, and an extent past ±180/±90, are not", () => {
    expect(isLonLatCrs({ code: 3857 })).toBe(false);
    expect(isLonLatCrs({ code: 4326, envelope: [-2e6, 0, 2e6, 1e6] })).toBe(false);
  });
});
