/**
 * @file The flow chunk's field packing (flow and field layers U2)
 *
 * @description
 * A grid field becomes a float texture: `R32F` for a scalar field, `RG32F`
 * (u, v interleaved) for a vector one, one texel per node, row-major from the
 * north-west node — texel (col, row) is node (col, row), row 0 the northern
 * row. Missing nodes (and non-finite values) carry {@link MISSING_SENTINEL}:
 * NaN may be flushed by a driver, and float textures are never linearly
 * filtered (WebGL2 core lacks it), so the shaders read them with `texelFetch`
 * and test for the sentinel themselves.
 */

import { describe, it, expect } from "vitest";
import { MISSING_SENTINEL, packField } from "../../src/formats/lib/flow/textures";
import type { GridField, GridGeometry } from "../../src/renderer/grid-host";

/** The sentinel as a float32 holds it. */
const S = Math.fround(MISSING_SENTINEL);

function geometry(nx: number, ny: number, dx = 1, dy = 1, lo1 = 0, la1 = 0): GridGeometry {
  return { nx, ny, lo1, la1, dx, dy };
}

function scalar(grid: GridGeometry, value: number[], missing: number[]): GridField {
  return {
    kind: "scalar",
    grid,
    nx: grid.nx,
    ny: grid.ny,
    values: () => ({ value: Float32Array.from(value), missing: Uint8Array.from(missing) }),
  } as unknown as GridField;
}

function vector(grid: GridGeometry, u: number[], v: number[], missing: number[]): GridField {
  return {
    kind: "vector",
    grid,
    nx: grid.nx,
    ny: grid.ny,
    values: () => ({ u: Float32Array.from(u), v: Float32Array.from(v), missing: Uint8Array.from(missing) }),
  } as unknown as GridField;
}

describe("packField", () => {
  it("packs a scalar field into R32F, row-major from the north-west node", () => {
    const packed = packField(scalar(geometry(3, 2), [1, 2, 3, 4, 5, 6], [0, 0, 0, 0, 0, 0]));
    expect(packed.format).toBe("R32F");
    expect(packed.components).toBe(1);
    expect([packed.width, packed.height]).toEqual([3, 2]);
    expect(packed.data).toBeInstanceOf(Float32Array);
    expect([...packed.data]).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("carries the sentinel for missing and non-finite nodes, and the range of the rest", () => {
    const packed = packField(scalar(geometry(2, 2), [10, NaN, -4, 7], [0, 0, 0, 1]));
    expect([...packed.data]).toEqual([10, S, -4, S]);
    expect(packed.range).toEqual([-4, 10]);
    expect(MISSING_SENTINEL).toBe(-3e38);
  });

  it("packs a vector field into RG32F with u and v interleaved per texel, missing nodes as the sentinel pair", () => {
    const packed = packField(vector(geometry(2, 2), [1, 2, 3, 4], [-1, -2, -3, -4], [0, 1, 0, 0]));
    expect(packed.format).toBe("RG32F");
    expect(packed.components).toBe(2);
    expect([packed.width, packed.height]).toEqual([2, 2]);
    expect([...packed.data]).toEqual([1, -1, S, S, 3, -3, 4, -4]);
    // A vector field's range is its speed: [min, max] of hypot(u, v) over the present nodes.
    expect(packed.range[0]).toBeCloseTo(Math.hypot(1, 1));
    expect(packed.range[1]).toBeCloseTo(Math.hypot(4, 4));
  });

  it("an all-missing field is all sentinel, with no range", () => {
    const packed = packField(scalar(geometry(2, 1), [1, 2], [1, 1]));
    expect([...packed.data]).toEqual([S, S]);
    expect(packed.range).toEqual([0, 0]);
    expect(packed.empty).toBe(true);
  });

  it("packs a 1×1 grid", () => {
    const packed = packField(scalar(geometry(1, 1), [42], [0]));
    expect([packed.width, packed.height]).toEqual([1, 1]);
    expect([...packed.data]).toEqual([42]);
    expect(packed.range).toEqual([42, 42]);
    expect(packed.empty).toBe(false);
  });

  it("states the wrap period the samplers repeat after: nx when the columns span the globe, nx - 1 with a duplicated column, 0 otherwise", () => {
    const n = (nx: number, dx: number) => packField(scalar(geometry(nx, 1, dx, 1, -180, 0), new Array(nx).fill(0), new Array(nx).fill(0))).wrap;
    expect(n(360, 1)).toBe(360);
    expect(n(361, 1)).toBe(360);
    expect(n(10, 1)).toBe(0);
  });

  it("hands the geometry the samplers need: lo1, la1, dx, dy", () => {
    const packed = packField(scalar(geometry(2, 2, 0.5, 0.25, -10, 60), [0, 0, 0, 0], [0, 0, 0, 0]));
    expect(packed.geo).toEqual([-10, 60, 0.5, 0.25]);
  });
});
