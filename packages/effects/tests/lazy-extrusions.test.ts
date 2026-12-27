/**
 * `backends.extrusions` is a synchronous stub over the lazy entry
 * `backends/extrusions.js` (ml-3mwb KTD14): attach hands back a pending
 * handle at once, whose debug hooks answer before the chunk arrives, and
 * which becomes the real effect once it has; a detach before then attaches
 * nothing. The size budget (tests/size-budgets.test.ts) keeps the
 * implementation out of the main entries.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { extrusions, attachShadowCaster } from "../src/backends/extrusions/backend";
import type { EffectDefinition } from "../src/contract";
import { fakeMap, stubBrowser } from "./fake-map";

const def = {
  type: "flat",
  backend: extrusions,
  params: z.object({}),
  fragment: "vec4 effect_color(EffectInput i) { return vec4(1.0); }",
  fallback: (_p: unknown, layer: unknown) => layer,
} as unknown as EffectDefinition<unknown>;

const settle = () => new Promise((r) => setTimeout(r, 0));

describe("the backends.extrusions stub", () => {
  beforeEach(() => stubBrowser());
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("is the backend a fill-extrusion layer picks (the built-ins name none), and synchronous to attach", async () => {
    const { tonalHatch, blueprint } = await import("../src/builtins");
    const { backendFor } = await import("../src/backends");
    // write once (ml-3mwb.7 U5): the built-ins are unpinned; the layer type picks this stub
    expect(tonalHatch.backend).toBeUndefined();
    expect(blueprint.backend).toBeUndefined();
    expect(backendFor("fill-extrusion")).toBe(extrusions);
    expect(extrusions.name).toBe("extrusions");
    expect(extrusions.layerTypes).toEqual(["fill-extrusion"]);
  });

  it("hands back a pending handle whose hooks answer before the chunk arrives, then the real effect", async () => {
    const map = fakeMap("buildings");
    const handle = extrusions.attach({ map: map as never, layerId: "buildings", definition: def, params: {}, options: {} });
    // before the chunk: pending, nothing drawn, hooks tolerate it
    expect(handle.active).toBe(true);
    expect(handle.reason).toBeUndefined();
    expect(handle.stats).toBeUndefined();
    expect(handle.customLayerId).toBeUndefined();
    expect(handle.debug!["drawnTiles"]!()).toEqual([]);
    expect(handle.debug!["features"]!()).toEqual([]);
    expect(handle.debug!["seams"]!()).toBeNull();
    expect(handle.debug!["sun"]!()).toBeNull();
    expect(handle.debug!["camera"]!()).toBeNull();
    expect(handle.debug!["animation"]!()).toBeNull();

    await vi.waitFor(() => expect(handle.customLayerId).toBe("buildings::fx-flat"));
    await settle();
    expect(handle.active).toBe(true);
    expect(handle.stats).toMatchObject({ placementOk: 1 });
    expect(map.getLayersOrder()).toEqual(["buildings", "buildings::fx-flat", "labels"]);
    expect(Array.isArray(handle.debug!["drawnTiles"]!())).toBe(true);
    handle.detach();
    expect(map.getLayersOrder()).toEqual(["buildings", "labels"]);
  });

  it("a detach before the chunk arrives attaches nothing", async () => {
    const map = fakeMap("buildings");
    const handle = extrusions.attach({ map: map as never, layerId: "buildings", definition: def, params: {}, options: {} });
    handle.detach();
    expect(handle.active).toBe(false);
    await handle.ready();
    await settle();
    expect(map.getLayersOrder()).toEqual(["buildings", "labels"]);
    expect(handle.customLayerId).toBeUndefined();
  });

  it("a chunk that can't load: the effect declares absence with one warning, the static layer untouched", async () => {
    vi.resetModules();
    vi.doMock("../src/backends/extrusions/impl", () => {
      throw new Error("offline");
    });
    try {
      const stub = await import("../src/backends/extrusions/backend");
      const map = fakeMap("buildings");
      const handle = stub.extrusions.attach({ map: map as never, layerId: "buildings", definition: def, params: {}, options: {} });
      await handle.ready();
      expect(handle.active).toBe(false);
      expect(handle.reason).toMatch(/^the extrusions backend could not load \(/);
      expect(map.getLayersOrder()).toEqual(["buildings", "labels"]);
      const warn = console.warn as unknown as { mock: { calls: unknown[][] } };
      expect(warn.mock.calls.filter((c) => String(c[0]).includes("flat on \"buildings\" is not drawn"))).toHaveLength(1);
    } finally {
      vi.doUnmock("../src/backends/extrusions/impl");
      vi.resetModules();
    }
  });

  it("a shadow-only caster loads through the same chunk and leaves its layer as drawn", async () => {
    const map = fakeMap("plain");
    map.setPaintProperty("plain", "fill-extrusion-opacity", 0.8);
    const caster = attachShadowCaster(map as never, "plain");
    expect(caster.active).toBe(true);
    expect(caster.stats).toBeUndefined();
    await vi.waitFor(() => expect(caster.stats).toBeDefined());
    await settle();
    expect(caster.active).toBe(true);
    expect(map.getLayersOrder()).toEqual(["plain", "labels"]);
    expect(map.getPaintProperty("plain", "fill-extrusion-opacity")).toBe(0.8);
    caster.detach();
  });
});
