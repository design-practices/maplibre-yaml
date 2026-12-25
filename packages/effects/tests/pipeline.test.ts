/**
 * The shared tile pipeline's pure pieces (ml-3mwb U10, KTD14): the
 * draw-while-building fallback and the per-tile `i.world` frame, which must
 * agree across a tile seam for a world-anchored texture to be continuous.
 */
import { describe, it, expect } from "vitest";
import { drawFallback, placeTile, worldAnchor, EARTH_CIRCUMFERENCE } from "../src/backends/shared/pipeline";

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

describe("drawFallback", () => {
  const collect = (have: string[], z: number, x: number, y: number) => {
    const got: string[] = [];
    const ok = drawFallback((k) => (have.includes(k) ? k : undefined), z, x, y, (m) => got.push(m));
    return { ok, got };
  };

  it("prefers the same tile, then the nearest ancestor, then the children", () => {
    expect(collect(["15/10/20", "14/5/10"], 15, 10, 20)).toEqual({ ok: true, got: ["15/10/20"] });
    expect(collect(["13/2/5", "14/5/10"], 15, 10, 20)).toEqual({ ok: true, got: ["14/5/10"] });
    expect(collect(["16/20/40", "16/21/41"], 15, 10, 20)).toEqual({ ok: true, got: ["16/20/40", "16/21/41"] });
    expect(collect([], 15, 10, 20)).toEqual({ ok: false, got: [] });
  });

  it("looks at most 4 levels up", () => {
    expect(collect(["10/0/0"], 15, 10, 20).ok).toBe(false);
    expect(collect(["11/0/1"], 15, 10, 20).ok).toBe(true);
  });
});

describe("placeTile", () => {
  const map = { getCenter: () => ({ lng: -74.0, lat: 40.7 }) } as never;
  const anchor = worldAnchor(map);
  const T = new Float64Array(16), M = new Float64Array(16);

  it("snaps the anchor to a 1 km grid", () => {
    const mx = anchor.merc[0] * anchor.metresPerMerc;
    expect(Math.abs(mx / 1000 - Math.round(mx / 1000))).toBeLessThan(1e-6);
    expect(anchor.metresPerMerc).toBeCloseTo(EARTH_CIRCUMFERENCE * Math.cos((40.7 * Math.PI) / 180), 3);
  });

  it("gives neighbouring tiles one world frame: the east edge of one is the west edge of the next", () => {
    const E = 4096;
    const west = placeTile(IDENTITY, { z: 15, x: 9648, y: 12320, wrap: 0 }, E, 1, anchor, T, M);
    const east = placeTile(IDENTITY, { z: 15, x: 9649, y: 12320, wrap: 0 }, E, 1, anchor, T, M);
    const south = placeTile(IDENTITY, { z: 15, x: 9648, y: 12321, wrap: 0 }, E, 1, anchor, T, M);
    expect(west.mpu).toBeCloseTo(east.mpu, 12);
    // i.world = origin + (x, -y) · mpu
    expect(west.origin[0] + E * west.mpu).toBeCloseTo(east.origin[0], 6);
    expect(west.origin[1] - E * west.mpu).toBeCloseTo(south.origin[1], 6);
    // and the matrix maps tile units to mercator
    expect(west.matrix[0]).toBeCloseTo(1 / (2 ** 15 * E), 15);
    expect(west.matrix[12]).toBeCloseTo(9648 / 2 ** 15, 7);
  });

  it("offsets a world copy by one world", () => {
    const a = placeTile(IDENTITY, { z: 2, x: 1, y: 1, wrap: 0 }, 4096, 1, anchor, T, M);
    const b = placeTile(IDENTITY, { z: 2, x: 1, y: 1, wrap: 1 }, 4096, 1, anchor, T, M);
    expect(b.origin[0] - a.origin[0]).toBeCloseTo(anchor.metresPerMerc, 3);
  });
});
