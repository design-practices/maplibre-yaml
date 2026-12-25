/**
 * Memory budgets (ml-06fe): the full-frame offscreen scale on high-DPR
 * screens, and the tile-mesh cache's eviction by count and by bytes. The
 * layers' use of them is pinned in screen.test.ts and shadows.test.ts; the
 * browser leg is e2e/effects-gallery-mobile.spec.ts.
 */
import { describe, expect, it } from "vitest";
import { offscreenScale, scaledSize } from "../src/backends/shared/budget";
import {
  meshEvictions,
  MESH_CACHE_BYTES,
  MESH_CACHE_MAX,
  MESH_STALE_FRAMES,
  type CachedMesh,
} from "../src/backends/shared/mesh-cache";

const mapAt = (ratio?: number) => (ratio === undefined ? {} : { getPixelRatio: () => ratio }) as never;

describe("offscreenScale: full-frame targets at most at DPR 2", () => {
  it("is 1 up to DPR 2 (and for a map without getPixelRatio), 2 / ratio above it", () => {
    expect(offscreenScale(mapAt())).toBe(1);
    expect(offscreenScale(mapAt(0.5))).toBe(1);
    expect(offscreenScale(mapAt(1))).toBe(1);
    expect(offscreenScale(mapAt(2))).toBe(1);
    expect(offscreenScale(mapAt(3))).toBeCloseTo(2 / 3, 10);
    expect(offscreenScale(mapAt(4))).toBe(0.5);
  });

  it("scaledSize rounds to whole pixels and never reaches 0", () => {
    expect(scaledSize(1170, 2532, 2 / 3)).toEqual([780, 1688]);
    expect(scaledSize(100, 80, 1)).toEqual([100, 80]);
    expect(scaledSize(1, 1, 0.1)).toEqual([1, 1]);
  });

  it("a 390×844 phone at DPR 3: one RGBA8 frame target drops from 11.3 MB to 5 MB", () => {
    const [w, h] = scaledSize(390 * 3, 844 * 3, offscreenScale(mapAt(3)));
    expect((390 * 3 * 844 * 3 * 4) / 2 ** 20).toBeCloseTo(11.3, 1);
    expect((w * h * 4) / 2 ** 20).toBeLessThan(5.1);
  });
});

describe("meshEvictions: the tile-mesh cache by count and by bytes", () => {
  const MB = 1024 * 1024;

  it("evicts nothing within both limits, however old", () => {
    const c = new Map<string, CachedMesh | null>([["a", { lastUsed: 0, bytes: MB }], ["b", null]]);
    expect(meshEvictions(c, 10_000)).toEqual([]);
  });

  it("over the count limit: the stale meshes and the empty entries go, recent ones stay (the old rule)", () => {
    const c = new Map<string, CachedMesh | null>();
    for (let i = 0; i <= MESH_CACHE_MAX; i++) c.set(`t${i}`, { lastUsed: i < 10 ? 0 : 2000, bytes: 1000 });
    c.set("empty", null);
    const out = meshEvictions(c, 2000);
    expect(out.sort()).toEqual(["empty", ...Array.from({ length: 10 }, (_, i) => `t${i}`)].sort());
  });

  it("over the byte budget: least recently used first, until under it — never a mesh drawn this frame", () => {
    const frame = 100;
    const quarter = MESH_CACHE_BYTES / 4;
    const c = new Map<string, CachedMesh | null>([
      ["old", { lastUsed: 10, bytes: quarter }],
      ["older", { lastUsed: 5, bytes: quarter }],
      ["recent", { lastUsed: 90, bytes: quarter }],
      ["now1", { lastUsed: frame, bytes: quarter }],
      ["now2", { lastUsed: frame, bytes: quarter }],
    ]);
    // 5 quarters is over by one: the least recently used goes
    expect(meshEvictions(c, frame)).toEqual(["older"]);
    const heavy = new Map<string, CachedMesh | null>([
      ["a", { lastUsed: 1, bytes: MESH_CACHE_BYTES }],
      ["b", { lastUsed: 2, bytes: MESH_CACHE_BYTES }],
      ["in-view", { lastUsed: frame, bytes: 3 * MESH_CACHE_BYTES }],
    ]);
    // even with everything else gone the view is over budget: it stays
    expect(meshEvictions(heavy, frame)).toEqual(["a", "b"]);
  });

  it("stale is unused for more than MESH_STALE_FRAMES frames", () => {
    const c = new Map<string, CachedMesh | null>();
    for (let i = 0; i <= MESH_CACHE_MAX; i++) c.set(`t${i}`, { lastUsed: 1000, bytes: 1 });
    expect(meshEvictions(c, 1000 + MESH_STALE_FRAMES)).toEqual([]);
    expect(meshEvictions(c, 1001 + MESH_STALE_FRAMES)).toHaveLength(MESH_CACHE_MAX + 1);
  });
});
