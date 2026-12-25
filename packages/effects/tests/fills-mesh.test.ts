/**
 * The fills backend's worker-side mesh builder (ml-3mwb U10, R17): the
 * static layer's own filter, polygons with holes, and exact clipping to the
 * tile square — so neighbouring tiles' pieces meet edge to edge and a
 * translucent fill never draws the tile buffer twice.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildFillMesh, FILL_VERTEX_BYTES, type FillMeshData } from "../src/backends/fills/mesh-build";
import { makeTile } from "./helpers";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(HERE, "../../../examples/verification/data/omt/14/4823/6159.pbf");

const square = (x0: number, y0: number, s: number): Array<[number, number]> => [
  [x0, y0], [x0 + s, y0], [x0 + s, y0 + s], [x0, y0 + s],
];
const rect = (x0: number, y0: number, w: number, h: number): Array<[number, number]> => [
  [x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h],
];

const base = { kind: "fill" as const, sourceLayer: "parks", z: 14, x: 4823, y: 6159, zoom: 14 };

/** Positions in tile units. */
function points(m: FillMeshData): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < m.vertices.length; i += 2) out.push([m.vertices[i]! / m.posScale, m.vertices[i + 1]! / m.posScale]);
  return out;
}

/** Total triangulated area, tile units². */
function area(m: FillMeshData): number {
  const p = points(m);
  let a = 0;
  for (let i = 0; i < m.indices.length; i += 3) {
    const [ax, ay] = p[m.indices[i]!]!, [bx, by] = p[m.indices[i + 1]!]!, [cx, cy] = p[m.indices[i + 2]!]!;
    a += Math.abs((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)) / 2;
  }
  return a;
}

describe("buildFillMesh", () => {
  it("triangulates a polygon to its own area, 4-byte vertices", () => {
    const raw = makeTile("parks", [{ rings: [square(100, 100, 1000)] }]);
    const m = buildFillMesh({ ...base, raw })!;
    expect(m.extent).toBe(4096);
    expect(m.polygons).toBe(1);
    expect(m.indices.length).toBe(6);
    expect(m.vertices.byteLength / (m.indices.length ? points(m).length : 1)).toBe(FILL_VERTEX_BYTES);
    expect(area(m)).toBeCloseTo(1000 * 1000, -1);
  });

  it("keeps holes open", () => {
    const raw = makeTile("parks", [{ rings: [square(100, 100, 1000), square(400, 400, 200).reverse()] }]);
    const m = buildFillMesh({ ...base, raw })!;
    expect(area(m)).toBeCloseTo(1000 * 1000 - 200 * 200, -1);
  });

  it("clips to the tile square exactly: the buffer is never drawn", () => {
    // reaches 600 units past the east edge and 300 past the north edge
    const raw = makeTile("parks", [{ rings: [rect(3496, -300, 1200, 1300)] }]);
    const m = buildFillMesh({ ...base, raw })!;
    for (const [x, y] of points(m)) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(4096);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(4096);
    }
    expect(area(m)).toBeCloseTo(600 * 1000, -1);
  });

  it("two neighbouring tiles cover a polygon across their seam once, edge to edge", () => {
    // one park, 1000 units wide, centred on the seam between tile x and x + 1:
    // each tile holds it (in its own coordinates) out into its buffer
    const west = buildFillMesh({ ...base, raw: makeTile("parks", [{ rings: [rect(3596, 1000, 1000, 800)] }]) })!;
    const east = buildFillMesh({ ...base, x: 4824, raw: makeTile("parks", [{ rings: [rect(-500, 1000, 1000, 800)] }]) })!;
    expect(area(west) + area(east)).toBeCloseTo(1000 * 800, -1);
    expect(Math.max(...points(west).map((p) => p[0]))).toBe(4096);
    expect(Math.min(...points(east).map((p) => p[0]))).toBe(0);
  });

  it("a hole crossing the seam stays open in both tiles: exact areas, edge to edge", () => {
    // a 1000 × 800 park centred on the seam between tile x and x + 1, with a
    // 200 × 400 pond centred on the seam too: each tile holds half of each
    const west = buildFillMesh({
      ...base,
      raw: makeTile("parks", [{ rings: [rect(3596, 1000, 1000, 800), rect(3996, 1200, 200, 400).reverse()] }]),
    })!;
    const east = buildFillMesh({
      ...base,
      x: 4824,
      raw: makeTile("parks", [{ rings: [rect(-500, 1000, 1000, 800), rect(-100, 1200, 200, 400).reverse()] }]),
    })!;
    expect(area(west)).toBe(500 * 800 - 100 * 400);
    expect(area(east)).toBe(500 * 800 - 100 * 400);
    expect(area(west) + area(east)).toBe(1000 * 800 - 200 * 400);
    expect(Math.max(...points(west).map((p) => p[0]))).toBe(4096);
    expect(Math.min(...points(east).map((p) => p[0]))).toBe(0);
  });

  it("applies the static layer's own filter and skips non-polygons", () => {
    const raw = makeTile("parks", [
      { properties: { class: "park" }, rings: [square(100, 100, 500)] },
      { properties: { class: "cemetery" }, rings: [square(1000, 1000, 500)] },
    ]);
    const m = buildFillMesh({ ...base, raw, filter: ["==", ["get", "class"], "park"] })!;
    expect(m.polygons).toBe(1);
    expect(area(m)).toBeCloseTo(500 * 500, -1);
    expect(buildFillMesh({ ...base, raw, filter: ["==", ["get", "class"], "lake"] })).toBeNull();
    expect(buildFillMesh({ ...base, raw, sourceLayer: "water" })).toBeNull();
  });

  it("throws the style-spec message for a bad filter (the backend then declares absence)", () => {
    const raw = makeTile("parks", [{ rings: [square(100, 100, 500)] }]);
    expect(() => buildFillMesh({ ...base, raw, rootKey: "layers.parks", filter: ["nope"] })).toThrow(/Unknown expression/);
  });

  it("builds the OpenMapTiles fixture's parks", () => {
    const raw = readFileSync(FIXTURE);
    const m = buildFillMesh({ ...base, sourceLayer: "park", raw: new Uint8Array(raw) });
    expect(m).not.toBeNull();
    expect(m!.polygons).toBeGreaterThan(0);
    for (const [x, y] of points(m!)) {
      expect(x >= 0 && x <= m!.extent && y >= 0 && y <= m!.extent).toBe(true);
    }
  });
});
