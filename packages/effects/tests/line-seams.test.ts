/**
 * The along stitch (ml-3mwb U9, AE11): pieces of one line in neighbouring
 * tiles are matched where they cross the shared tile edge, and offset so
 * `along` runs on unbroken across the seam — and fall back to their local
 * along when the neighbour goes away.
 */
import { describe, it, expect } from "vitest";
import { LineSeams } from "../src/backends/lines/seams";
import { buildLineMesh, type LineMeshData } from "../src/backends/lines/mesh-build";
import { makeLineTile } from "./helpers";

const E = 4096;
const level = "14/14";

function mesh(x: number, parts: Array<Array<[number, number]>>, props: Record<string, string> = {}): LineMeshData {
  return buildLineMesh({
    kind: "line",
    raw: makeLineTile("roads", [{ properties: props, parts }]),
    sourceLayer: "roads",
    z: 14,
    x,
    y: 6159,
    zoom: 14,
  })!;
}

function registry() {
  const patches: Array<[string, number, number]> = [];
  const seams = new LineSeams((k, p, off) => patches.push([k, p, off]));
  const add = (key: string, x: number, m: LineMeshData, tol?: number) =>
    seams.add(key, { z: 14, x, y: 6159, level }, m.extent, m.pieces.length / 2, m.crossings, new Float32Array(m.pieces.length / 2), tol);
  return { seams, patches, add };
}

/** The global along (tile units) of a point at global x on a horizontal line, from the given piece. */
const alongAt = (m: LineMeshData, tileX: number, gx: number, offset: number) => {
  const dv = new DataView(m.instances);
  const ax = dv.getFloat32(0, true); // first vertex x (tile units)
  return offset + (gx - (tileX * E + ax));
};

describe("LineSeams", () => {
  it("offsets the piece across a seam so along is continuous there", () => {
    // one avenue at y = 2000 from x = 1000 in tile 100 to x = 3000 in tile 101,
    // cut by the generator 64 units into each neighbour's buffer
    const a = mesh(100, [[[1000, 2000], [E + 64, 2000]]]);
    const b = mesh(101, [[[-64, 2000], [3000, 2000]]]);
    const { seams, patches, add } = registry();
    add("14/14/100/6159", 100, a);
    add("14/14/101/6159", 101, b);
    seams.stitch();
    expect(seams.matched).toBe(1);
    expect(patches).toEqual([["14/14/101/6159", 0, E - 1000 - 64]]);
    // at the seam (global x = 101 · E) both pieces give the same along
    expect(alongAt(a, 100, 101 * E, 0)).toBe(alongAt(b, 101, 101 * E, E - 1064));
    // nothing changed: no second pass
    seams.stitch();
    expect(seams.stitchRuns).toBe(1);
  });

  it("chains through several tiles, and a piece reverts to its local along when its link is evicted", () => {
    const a = mesh(100, [[[1000, 2000], [E + 64, 2000]]]);
    const b = mesh(101, [[[-64, 2000], [E + 64, 2000]]]);
    const c = mesh(102, [[[-64, 2000], [500, 2000]]]);
    const { seams, patches, add } = registry();
    add("14/14/102/6159", 102, c);
    add("14/14/100/6159", 100, a);
    add("14/14/101/6159", 101, b);
    seams.stitch();
    expect(seams.matched).toBe(2);
    const off = Object.fromEntries(patches.map(([k, , o]) => [k, o]));
    expect(off["14/14/101/6159"]).toBe(E - 1064);
    // c's along at its seam continues b's
    expect(off["14/14/102/6159"]).toBe(E - 1064 + (E + 64) - 64);
    patches.length = 0;
    seams.remove("14/14/101/6159");
    seams.stitch();
    expect(patches).toEqual([["14/14/102/6159", 0, 0]]);
  });

  it("does not join lines that cross the edge apart, in other directions, or across zoom levels", () => {
    const a = mesh(100, [[[1000, 2000], [E + 64, 2000]]]);
    const far = mesh(101, [[[-64, 2030], [3000, 2030]]]);
    const reversed = mesh(101, [[[3000, 2000], [-64, 2000]]]);
    for (const other of [far, reversed]) {
      const { seams, add } = registry();
      add("14/14/100/6159", 100, a);
      add("14/14/101/6159", 101, other);
      seams.stitch();
      expect(seams.matched).toBe(0);
    }
    const { seams, add } = registry();
    add("14/14/100/6159", 100, a);
    const b = mesh(101, [[[-64, 2000], [3000, 2000]]]);
    seams.add("15/14/101/6159", { z: 14, x: 101, y: 6159, level: "15/14" }, E, 1, b.crossings, [0]);
    seams.stitch();
    expect(seams.matched).toBe(0);
  });

  it("tolerates the generator's rounding of its clip points (a slightly different direction and position)", () => {
    const a = mesh(100, [[[1000, 2000], [E + 64, 2001]]]);
    const b = mesh(101, [[[-64, 2000], [3000, 2003]]]);
    const { seams, add } = registry();
    add("14/14/100/6159", 100, a);
    add("14/14/101/6159", 101, b);
    seams.stitch();
    expect(seams.matched).toBe(1);
  });
});
