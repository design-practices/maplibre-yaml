/**
 * @file The field layer's lon/lat mesh (flow and field layers U3)
 *
 * @description
 * A `field` layer draws a mesh tessellated in longitude and latitude (KTD4):
 * rows evenly spaced in latitude, clipped to the field's bounds, positions
 * in Web Mercator 0..1 for MapLibre's custom-layer prelude. Where the field
 * reaches past Mercator's ±85.051129°, a pole row closes the cap: its
 * vertices carry MapLibre's pole convention (y = -32768 north, 32767
 * south), which the globe prelude moves to the pole and the Mercator
 * prelude drops. Each vertex also carries its lon/lat in the field's own
 * frame, which the fragment samples.
 */

import { describe, it, expect } from "vitest";
import {
  buildFieldMesh,
  MERCATOR_MAX_LATITUDE,
  MESH_MAX_VERTICES,
  NORTH_POLE_Y,
  SOUTH_POLE_Y,
  meshKey,
  type FieldMesh,
} from "../../src/formats/lib/flow/mesh";

const STRIDE = 4;

/** Each row's vertices: [x, y, lon, lat] tuples. */
function rowsOf(mesh: FieldMesh): number[][][] {
  const rows: number[][][] = [];
  for (let r = 0; r < mesh.rows; r++) {
    const row: number[][] = [];
    for (let c = 0; c < mesh.columns; c++) {
      const i = (r * mesh.columns + c) * STRIDE;
      row.push([...mesh.vertices.subarray(i, i + STRIDE)]);
    }
    rows.push(row);
  }
  return rows;
}

const mercY = (lat: number) => 0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI);

describe("buildFieldMesh", () => {
  it("a global grid gets a pole row at the top (north, y = -32768) and the bottom (south, y = 32767), exactly", () => {
    const mesh = buildFieldMesh({ bounds: [-180, -90, 180, 90], wraps: true });
    expect(mesh.northPole).toBe(true);
    expect(mesh.southPole).toBe(true);
    const rows = rowsOf(mesh);
    for (const v of rows[0]!) {
      expect(v[1]).toBe(NORTH_POLE_Y);
      expect(v[3]).toBe(90);
    }
    for (const v of rows[rows.length - 1]!) {
      expect(v[1]).toBe(SOUTH_POLE_Y);
      expect(v[3]).toBe(-90);
    }
    expect(NORTH_POLE_Y).toBe(-32768);
    expect(SOUTH_POLE_Y).toBe(32767);
    // No other vertex uses the pole convention.
    for (const row of rows.slice(1, -1)) for (const v of row) expect(v[1]).toBeGreaterThanOrEqual(0), expect(v[1]).toBeLessThanOrEqual(1);
  });

  it("a regional grid has no pole rows, and its rows span only its bounds", () => {
    const mesh = buildFieldMesh({ bounds: [-10, 30, 40, 60], wraps: false });
    expect(mesh.northPole).toBe(false);
    expect(mesh.southPole).toBe(false);
    const rows = rowsOf(mesh);
    expect(rows[0]![0]![3]).toBeCloseTo(60, 10);
    expect(rows[rows.length - 1]![0]![3]).toBeCloseTo(30, 10);
    expect(rows[0]![0]![2]).toBeCloseTo(-10, 10);
    expect(rows[0]![mesh.columns - 1]![2]).toBeCloseTo(40, 10);
    for (const row of rows) for (const v of row) expect(v[1]).toBeGreaterThan(0), expect(v[1]).toBeLessThan(1);
  });

  it("a pole row appears only on the side whose bound reaches past ±85.05°", () => {
    const north = buildFieldMesh({ bounds: [-180, 0, 180, 88], wraps: true });
    expect(north.northPole).toBe(true);
    expect(north.southPole).toBe(false);
    const south = buildFieldMesh({ bounds: [-180, -89, 180, 0], wraps: true });
    expect(south.northPole).toBe(false);
    expect(south.southPole).toBe(true);
    // At exactly the Mercator limit there is nothing beyond to close.
    const edge = buildFieldMesh({ bounds: [-180, -MERCATOR_MAX_LATITUDE, 180, MERCATOR_MAX_LATITUDE], wraps: true });
    expect(edge.northPole).toBe(false);
    expect(edge.southPole).toBe(false);
  });

  it("regular rows are evenly spaced in latitude, positioned at their Mercator y, clamped to ±85.051129°", () => {
    const mesh = buildFieldMesh({ bounds: [-180, -90, 180, 90], wraps: true });
    const rows = rowsOf(mesh).slice(1, -1);
    const lats = rows.map((r) => r[0]![3]!);
    expect(lats[0]).toBeCloseTo(MERCATOR_MAX_LATITUDE, 4);
    expect(lats[lats.length - 1]).toBeCloseTo(-MERCATOR_MAX_LATITUDE, 4);
    const gaps = lats.slice(1).map((lat, i) => lats[i]! - lat);
    for (const g of gaps) expect(g).toBeCloseTo(gaps[0]!, 4);
    expect(gaps[0]!).toBeLessThanOrEqual(2 + 1e-4);
    for (const row of rows) for (const v of row) expect(v[1]).toBeCloseTo(mercY(v[3]!), 5);
    // x is (lon + 180) / 360 on the regular rows and on the pole rows alike.
    for (const row of rowsOf(mesh)) for (const v of row) expect(v[0]).toBeCloseTo((v[2]! + 180) / 360, 6);
  });

  it("a bound that overshoots the pole (cell edges at ±90.5) clamps to ±90", () => {
    const mesh = buildFieldMesh({ bounds: [-180.125, -90.5, 179.875, 90.5], wraps: true });
    const rows = rowsOf(mesh);
    expect(rows[0]![0]![3]).toBe(90);
    expect(rows[rows.length - 1]![0]![3]).toBe(-90);
    expect(mesh.latitudes).toEqual([-90, 90]);
  });

  it("an antimeridian-wrapping global grid covers -180..180 (x 0..1), whatever its own longitude frame", () => {
    for (const bounds of [
      [-0.125, -90, 359.875, 90],
      [-180.125, -90, 179.875, 90],
    ] as const) {
      const mesh = buildFieldMesh({ bounds, wraps: true });
      const row = rowsOf(mesh)[1]!;
      expect(row[0]![0]).toBe(0);
      expect(row[mesh.columns - 1]![0]).toBe(1);
      expect(row[0]![2]).toBe(-180);
      expect(row[mesh.columns - 1]![2]).toBe(180);
    }
  });

  it("a regional grid in a 0..360 frame keeps its longitudes, drawn on the -180..180 world", () => {
    const mesh = buildFieldMesh({ bounds: [200, 10, 260, 50], wraps: false });
    const row = rowsOf(mesh)[0]!;
    expect(row[0]![2]).toBe(200);
    expect(row[mesh.columns - 1]![2]).toBe(260);
    expect(row[0]![0]).toBeCloseTo((200 - 360 + 180) / 360, 9);
  });

  it("indexes two triangles per cell, as Uint16, and stays under the index limit at the finest tessellation", () => {
    const mesh = buildFieldMesh({ bounds: [-180, -90, 180, 90], wraps: true });
    expect(mesh.indices).toBeInstanceOf(Uint16Array);
    expect(mesh.indices.length).toBe((mesh.columns - 1) * (mesh.rows - 1) * 6);
    expect(Math.max(...mesh.indices)).toBe(mesh.columns * mesh.rows - 1);
    for (const step of [2, 1, 0.5, 0.1]) {
      const fine = buildFieldMesh({ bounds: [-180, -90, 180, 90], wraps: true }, step);
      expect(fine.columns * fine.rows).toBeLessThan(MESH_MAX_VERTICES + 1);
      expect(MESH_MAX_VERTICES).toBeLessThanOrEqual(65536);
      expect(fine.vertices.length).toBe(fine.columns * fine.rows * STRIDE);
    }
  });

  it("meshKey changes with the bounds and the wrap, not with the values", () => {
    const a = meshKey({ bounds: [-180, -90, 180, 90], wraps: true });
    expect(meshKey({ bounds: [-180, -90, 180, 90], wraps: true })).toBe(a);
    expect(meshKey({ bounds: [-180, -90, 180, 80], wraps: true })).not.toBe(a);
    expect(meshKey({ bounds: [-180, -90, 180, 90], wraps: false })).not.toBe(a);
  });
});
