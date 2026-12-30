/**
 * The tile-cache budget and level of detail per device class (DECISION 6,
 * src/budget.ts): a phone or tablet gets a smaller cache and a coarser
 * errorTarget, a desktop 3DTilesRendererJS's defaults.
 */
import { describe, it, expect } from "vitest";
import { deviceClass, tilesBudget, TILES_BUDGETS } from "../src/budget";

describe("device class", () => {
  it("is mobile for a touch-first screen under 1024 px on its shorter side", () => {
    expect(deviceClass({ coarsePointer: true, shortSide: 390 })).toBe("mobile");
    expect(deviceClass({ coarsePointer: true, shortSide: 820 })).toBe("mobile");
    expect(deviceClass({ coarsePointer: true, shortSide: 1080 })).toBe("desktop");
  });

  it("is mobile with 4 GB of memory or less, whatever the pointer", () => {
    expect(deviceClass({ coarsePointer: false, shortSide: 1080, deviceMemory: 4 })).toBe("mobile");
    expect(deviceClass({ deviceMemory: 8 })).toBe("desktop");
  });

  it("is desktop with no hints (outside a browser)", () => {
    expect(deviceClass({})).toBe("desktop");
  });
});

describe("budgets", () => {
  it("desktop keeps 3DTilesRendererJS's cache and errorTarget", () => {
    expect(tilesBudget("desktop")).toMatchObject({ errorTarget: 16, minBytes: 300 * 2 ** 20, maxBytes: 400 * 2 ** 20 });
  });

  it("mobile is coarser and holds well under half the memory, above one textured city tile", () => {
    const m = tilesBudget("mobile");
    const d = tilesBudget("desktop");
    expect(m.errorTarget).toBeGreaterThan(d.errorTarget);
    expect(m.maxBytes).toBeLessThanOrEqual(0.5 * d.maxBytes);
    // The spike's 128 MB cap starved textured PLATEAU to its root tile.
    expect(m.maxBytes).toBeGreaterThan(128 * 2 ** 20);
    expect(m.minBytes).toBeLessThan(m.maxBytes);
    expect(m.maxTiles).toBeLessThan(d.maxTiles);
  });

  it("hands out copies (a page's override never changes the table)", () => {
    const b = tilesBudget("mobile");
    b.errorTarget = 99;
    expect(TILES_BUDGETS.mobile.errorTarget).toBe(24);
  });
});
