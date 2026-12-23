/**
 * @file The flow layer's spawn table and particle count (flow and field layers U4)
 *
 * @description
 * Particles respawn where the screen shows the field: a 32 × 32 table over
 * the canvas, built on the CPU with the map's own `unproject`/`project`
 * (no projection math of ours, KTD3). Each cell holds the unit vector of
 * its centre's lon/lat and an acceptance: zero for sky (a pixel that
 * doesn't round-trip), beyond Mercator's latitude, or where the field has
 * no data; 1/n where n world copies of the point are on screen, so a
 * point shown twice isn't spawned twice as often. The count scales with
 * the canvas area, within a hard cap.
 */

import { describe, it, expect } from "vitest";
import { SPAWN_TABLE_SIZE, buildSpawnTable, worldCopiesAt, type SpawnMap } from "../../src/formats/lib/flow/spawn";
import { PARTICLE_CAP, REFERENCE_AREA, particleCount } from "../../src/formats/lib/flow/particles";

const W = 640;
const H = 320;

/**
 * An equirectangular "map" over a W × H canvas. Rows above `skyRows` are
 * sky: unproject answers the horizon's latitude, which projects back to
 * another pixel (MapLibre's globe does the same).
 */
function fakeMap(skyRows = 0): SpawnMap {
  const sky = (skyRows / H) * 180;
  return {
    unproject([x, y]) {
      const lat = 90 - (Math.max(y, skyRows) / H) * 180;
      return { lng: (x / W) * 360 - 180, lat: Math.min(lat, 90 - sky) };
    },
    project(lngLat) {
      const { lng, lat } = Array.isArray(lngLat) ? { lng: lngLat[0], lat: lngLat[1] } : (lngLat as { lng: number; lat: number });
      return { x: ((lng + 180) / 360) * W, y: ((90 - lat) / 180) * H };
    },
  };
}

const cell = (data: Float32Array, col: number, row: number) => Array.from(data.subarray(4 * (row * SPAWN_TABLE_SIZE + col), 4 * (row * SPAWN_TABLE_SIZE + col) + 4));

describe("buildSpawnTable", () => {
  it("is 32 × 32 cells of four floats: a unit vector and an acceptance", () => {
    const table = buildSpawnTable(fakeMap(), () => true, W, H);
    expect(table.width).toBe(SPAWN_TABLE_SIZE);
    expect(table.height).toBe(SPAWN_TABLE_SIZE);
    expect(SPAWN_TABLE_SIZE).toBe(32);
    expect(table.data).toHaveLength(32 * 32 * 4);
    // The centre cell (col 16, row 16): lng ≈ 0, lat ≈ 0 → unit vector ≈ (1, 0, 0).
    const [x, y, z, a] = cell(table.data, 16, 16);
    expect(Math.hypot(x!, y!, z!)).toBeCloseTo(1);
    expect(x).toBeGreaterThan(0.99);
    expect(a).toBe(1);
  });

  it("a cell with no data gets zero acceptance", () => {
    // No data east of the prime meridian.
    const table = buildSpawnTable(fakeMap(), (lng) => lng < 0, W, H);
    expect(cell(table.data, 20, 16)[3]).toBe(0);
    expect(cell(table.data, 4, 16)[3]).toBe(1);
    expect(table.accepting).toBe(16 * 32 - 2 * 16); // the west half, less the rows beyond ±85.05°
  });

  it("a sky cell, which doesn't round-trip through project, gets zero acceptance", () => {
    const table = buildSpawnTable(fakeMap(H / 4), () => true, W, H);
    expect(cell(table.data, 10, 2)[3]).toBe(0);
    expect(cell(table.data, 10, 20)[3]).toBe(1);
  });

  it("cells beyond Mercator's latitude get zero acceptance (particles stop at ±85.05°)", () => {
    const table = buildSpawnTable(fakeMap(), () => true, W, H);
    expect(cell(table.data, 10, 0)[3]).toBe(0); // lat ≈ 87°
    expect(cell(table.data, 10, 31)[3]).toBe(0);
    expect(cell(table.data, 10, 1)[3]).toBe(1); // lat ≈ 81.6°
  });

  it("a point on n world copies is accepted 1/n of the time", () => {
    const table = buildSpawnTable(fakeMap(), () => true, W, H, SPAWN_TABLE_SIZE, () => 3);
    expect(cell(table.data, 16, 16)[3]).toBeCloseTo(1 / 3);
  });

  it("a canvas with no area accepts nowhere", () => {
    expect(buildSpawnTable(fakeMap(), () => true, 0, 0).accepting).toBe(0);
  });
});

describe("worldCopiesAt", () => {
  /** Clip x = (2/3)·x − 1/3, clip y = 1 − 2y: copies -1, 0 and 1 are on screen. */
  function threeWorlds(): Float64Array {
    const m = new Float64Array(16);
    m[0] = 2 / 3;
    m[5] = -2;
    m[10] = 1;
    m[12] = -1 / 3;
    m[13] = 1;
    m[15] = 1;
    return m;
  }

  it("counts the copies of a point the matrix puts on screen", () => {
    expect(worldCopiesAt(threeWorlds(), 0, 0, [-1, 0, 1])).toBe(3);
    // Copy 2 of the prime meridian lands at clip x ≈ 1.33: off screen.
    expect(worldCopiesAt(threeWorlds(), 0, 0, [-1, 0, 1, 2])).toBe(3);
    expect(worldCopiesAt(threeWorlds(), 0, 0, [0])).toBe(1);
    // Beyond Mercator's latitude a point is on no copy.
    expect(worldCopiesAt(threeWorlds(), 0, 89, [-1, 0, 1])).toBe(0);
  });
});

describe("particleCount", () => {
  it("is flow-count at the reference canvas, and scales with the canvas area", () => {
    expect(REFERENCE_AREA).toBe(1280 * 800);
    expect(particleCount(5000, 1280, 800)).toBe(5000);
    expect(particleCount(5000, 640, 400)).toBe(1250);
  });

  it("stays within the cap at a very large canvas", () => {
    expect(particleCount(1_000_000, 7680, 4320)).toBe(PARTICLE_CAP);
    expect(particleCount(5000, 1e6, 1e6)).toBe(PARTICLE_CAP);
  });

  it("is at least one, on a tiny or hidden canvas", () => {
    expect(particleCount(5000, 0, 0)).toBe(1);
    expect(particleCount(1, 10, 10)).toBe(1);
  });
});
