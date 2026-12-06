/**
 * The render side of the extension slots (ml-7qa.5 U2, review P2/P3): what
 * draws a layer the parser never saw (`addLayer`, a programmatic update)
 * loads the `classify` slot itself, and the legend never drops classified
 * lines quietly when the slot is empty.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

vi.mock("maplibre-gl", () => ({ default: {}, Map: vi.fn() }));

import { LayerManager } from "../../src/renderer/layer-manager";
import { LegendBuilder } from "../../src/renderer/legend-builder";
import { emptyExtensionSlotsForTests, ExtensionPending, extensionSlot } from "../../src/extension-slots";

let slots: { restore(): void };
beforeEach(() => {
  slots = emptyExtensionSlotsForTests();
});
afterEach(() => slots.restore());

describe("a layer added without a parse (addLayer)", () => {
  it("a COG source with a colorRamp: loads classify's palettes, then adds the source with its ramp", async () => {
    const added: Record<string, any> = {};
    const map: any = {
      addSource: vi.fn((id: string, spec: any) => (added[id] = spec)),
      addLayer: vi.fn(),
      getSource: vi.fn(() => undefined),
      getLayer: vi.fn(() => undefined),
      removeLayer: vi.fn(),
      removeSource: vi.fn(),
      setLayoutProperty: vi.fn(),
    };
    const manager = new LayerManager(map);
    await manager.addLayer({
      id: "dem",
      type: "raster",
      visible: true,
      toggleable: false,
      source: { type: "raster", url: "https://example.com/dem.tif", colorRamp: { palette: "viridis", min: 0, max: 100 } },
    } as any);
    expect(extensionSlot("classify")).toBeDefined();
    expect(added["dem-source"].url).toMatch(/^cog:\/\/https:\/\/example\.com\/dem\.tif#color:\["#440154"/);
  });
});

describe("the legend with the classify slot empty", () => {
  it("a raw classify: block (a story's own layers) says the slot is missing instead of dropping its classes", () => {
    const builder = new LegendBuilder();
    expect(() =>
      builder.entries([{ id: "pts", type: "circle", source: "s", classify: { field: "pop", breaks: [10] } } as any])
    ).toThrow(ExtensionPending);
  });
});
