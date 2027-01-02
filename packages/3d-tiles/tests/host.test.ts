/**
 * The host (src/host.ts, src/slot.ts): what the package does with a layer
 * core hands it, with a fake map — the custom layer under the layer's id
 * before its anchor, the tileset's attribution in MapLibre's control (and
 * not Google's), absence below the floor, the slot core reads, and the
 * clean-up when core takes the layer off the map.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTilesHost, installTilesHost, meetsFloor, tilesetUrl, attributionId, GOOGLE_TILES_ROOT, TilesCustomLayer } from "../src/host";
import { PLUGIN_VERSION, registerHost, registeredHost } from "../src/slot";
import { readFileSync } from "node:fs";
import type { Registered, TilesLayerContext, TilesLayerSpec, TilesHost } from "@maplibre-yaml/core";

const SLOT = Symbol.for("@maplibre-yaml/3d-tiles-host");
const PLUGINS = Symbol.for("@maplibre-yaml/plugins");

function fakeMap(version = "6.12.0") {
  const layers = new Map<string, any>();
  const order: string[] = [];
  const sources = new Map<string, any>();
  const handlers = new Map<string, Set<(...a: unknown[]) => void>>();
  const layout = new Map<string, string>();
  const map = {
    version,
    layers,
    sources,
    order,
    handlers,
    addLayer: vi.fn((layer: any, before?: string) => {
      layers.set(layer.id, layer);
      const at = before ? order.indexOf(before) : -1;
      if (at >= 0) order.splice(at, 0, layer.id);
      else order.push(layer.id);
      layer.onAdd?.(map, {});
    }),
    removeLayer: vi.fn((id: string) => {
      const layer = layers.get(id);
      layers.delete(id);
      order.splice(order.indexOf(id), 1);
      layer?.onRemove?.(map, {});
    }),
    getLayer: (id: string) => {
      const l = layers.get(id);
      return l ? { id, type: l.type, implementation: l, minzoom: l.minzoom, maxzoom: l.maxzoom } : undefined;
    },
    getLayersOrder: () => [...order],
    getStyle: () => ({ layers: order.map((id) => ({ id })) }),
    addSource: vi.fn((id: string, spec: unknown) => sources.set(id, spec)),
    removeSource: vi.fn((id: string) => sources.delete(id)),
    getSource: (id: string) => sources.get(id),
    getLayoutProperty: (id: string, k: string) => (k === "visibility" ? layout.get(id) : undefined),
    setLayoutProperty: vi.fn((id: string, k: string, v: string) => k === "visibility" && layout.set(id, v)),
    setLayerZoomRange: vi.fn(),
    triggerRepaint: vi.fn(),
    on: (e: string, f: (...a: unknown[]) => void) => (handlers.get(e) ?? handlers.set(e, new Set()).get(e)!).add(f),
    once: (e: string, f: (...a: unknown[]) => void) => (handlers.get(e) ?? handlers.set(e, new Set()).get(e)!).add(f),
    off: (e: string, f: (...a: unknown[]) => void) => handlers.get(e)?.delete(f),
    fire: (e: string) => [...(handlers.get(e) ?? [])].forEach((f) => f()),
  };
  return map;
}

const context = (): TilesLayerContext & { warn: ReturnType<typeof vi.fn> } => ({
  warn: vi.fn(),
  credits: vi.fn(),
  refuseUrl: vi.fn(() => undefined),
});

const CITY: TilesLayerSpec = {
  id: "city",
  beforeId: "labels",
  source: { url: "https://example.com/city/tileset.json", attribution: "PLATEAU" },
  ground: "auto",
  paint: { "3d-tiles-opacity": 0.5 },
};

// The scene (three.js) never loads in these tests: onAdd's build waits on it, and a fake gl is no WebGL2.
beforeEach(() => {
  delete (globalThis as Record<symbol, unknown>)[SLOT];
  delete (globalThis as Record<symbol, unknown>)[PLUGINS];
});

describe("the floor and the tileset URL", () => {
  it("meets 5.24.0 and later", () => {
    expect(meetsFloor("5.24.0")).toBe(true);
    expect(meetsFloor("6.12.0")).toBe(true);
    expect(meetsFloor("5.23.9")).toBe(false);
    expect(meetsFloor("4.7.1")).toBe(false);
    expect(meetsFloor(undefined)).toBe(false);
  });

  it("is Google's root for the provider, else the url made absolute", () => {
    expect(tilesetUrl({ ...CITY, source: { provider: "google", key: "k" } }, "https://site.example/a/")).toBe(GOOGLE_TILES_ROOT);
    expect(tilesetUrl({ ...CITY, source: { url: "tiles/tileset.json" } }, "https://site.example/a/page.html")).toBe("https://site.example/a/tiles/tileset.json");
    expect(tilesetUrl({ ...CITY, source: {} }, undefined)).toBeUndefined();
  });
});

describe("addLayer", () => {
  it("puts a 3D custom layer under the layer's id before its anchor, and the tileset's credit in an empty source MapLibre's control reads", () => {
    const map = fakeMap();
    for (const id of ["water", "labels"]) map.addLayer({ id, type: "fill" });
    const ctx = context();
    createTilesHost().addLayer(map as never, CITY, ctx);
    expect(map.order).toEqual(["water", "city", attributionId("city"), "labels"]);
    const layer = map.layers.get("city") as TilesCustomLayer;
    expect(layer).toBeInstanceOf(TilesCustomLayer);
    expect(layer).toMatchObject({ id: "city", type: "custom", renderingMode: "3d" });
    expect(layer.currentPaint()).toEqual({ "3d-tiles-opacity": 0.5 });
    expect(map.sources.get(attributionId("city"))).toMatchObject({ type: "geojson", attribution: "PLATEAU" });
    expect(map.layers.get(attributionId("city"))).toMatchObject({ type: "fill", paint: { "fill-opacity": 0 } });
    expect(ctx.warn).not.toHaveBeenCalledWith(expect.stringMatching(/maplibre-gl 5\.24/));
  });

  it("the credit follows the layer's visibility (core's toggles)", () => {
    const map = fakeMap();
    createTilesHost().addLayer(map as never, { ...CITY, beforeId: undefined }, context());
    map.setLayoutProperty("city", "visibility", "none");
    map.fire("styledata");
    expect(map.getLayoutProperty(attributionId("city"), "visibility")).toBe("none");
  });

  it("Google's credits go to core's Google block, never MapLibre's control", () => {
    const map = fakeMap();
    createTilesHost().addLayer(map as never, { ...CITY, beforeId: undefined, source: { provider: "google", key: "AIza", attribution: "x" } }, context());
    expect(map.order).toEqual(["city"]);
    expect(map.sources.size).toBe(0);
  });

  it("below maplibre-gl 5.24 adds nothing and says why, once (core checks first; this is the host's own guard)", () => {
    const map = fakeMap("4.7.1");
    const ctx = context();
    const handle = createTilesHost().addLayer(map as never, CITY, ctx);
    expect(map.addLayer).not.toHaveBeenCalled();
    expect(ctx.warn).toHaveBeenCalledWith('The 3d-tiles layer "city" is not drawn: it needs maplibre-gl 5.24.0 or later (running 4.7.1).');
    expect(() => handle.remove()).not.toThrow();
  });

  it("without WebGL2 the layer says so and draws nothing", async () => {
    const map = fakeMap();
    const ctx = context();
    createTilesHost().addLayer(map as never, { ...CITY, beforeId: undefined }, ctx);
    await (map.layers.get("city") as TilesCustomLayer).ready;
    expect(ctx.warn).toHaveBeenCalledWith('The 3d-tiles layer "city" is not drawn: it needs WebGL2, which this browser didn\'t give the map.');
    expect((map.layers.get("city") as TilesCustomLayer).stats()).toBeNull();
  });

  it("core removing the layer takes its credit with it; the handle's remove does the same", async () => {
    const map = fakeMap();
    const host = createTilesHost();
    host.addLayer(map as never, { ...CITY, beforeId: undefined }, context());
    map.removeLayer("city");
    await Promise.resolve();
    expect(map.layers.has(attributionId("city"))).toBe(false);
    expect(map.sources.size).toBe(0);
    expect(map.handlers.get("webglcontextrestored")?.size ?? 0).toBe(0);

    const map2 = fakeMap();
    const handle = host.addLayer(map2 as never, { ...CITY, beforeId: undefined }, context());
    handle.remove();
    expect(map2.sources.size).toBe(0);
  });

  it("a live paint change reaches the layer", () => {
    const map = fakeMap();
    const handle = createTilesHost().addLayer(map as never, { ...CITY, beforeId: undefined }, context());
    handle.setPaint?.({ "3d-tiles-color": "#ff0000" });
    expect((map.layers.get("city") as TilesCustomLayer).currentPaint()).toEqual({ "3d-tiles-color": "#ff0000" });
  });
});

describe("core's slot", () => {
  it("installTilesHost registers once in the slot core reads, and wakes the maps waiting there; the pre-slot key is core's business, not written here", () => {
    const listener = vi.fn();
    const oldListener = vi.fn();
    (globalThis as Record<symbol, unknown>)[PLUGINS] = { protocol: 1, kinds: new Map(), listeners: new Map([["tiles", new Set([listener])]]) };
    (globalThis as Record<symbol, unknown>)[SLOT] = { listeners: new Set([oldListener]) };
    const host = installTilesHost();
    expect(registeredHost()).toBe(host);
    expect(((globalThis as Record<symbol, unknown>)[SLOT] as { host?: TilesHost }).host).toBeUndefined();
    expect(oldListener).not.toHaveBeenCalled();
    expect(host.apiVersion).toBe(1);
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ kind: "tiles", impl: host }));
    expect(installTilesHost()).toBe(host);
  });

  it("keeps the first of two different hosts and says so once (two renderers would race for the same layers)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const first = createTilesHost();
    registerHost(first);
    registerHost(first); // idempotent
    registerHost(createTilesHost());
    expect(registeredHost()).toBe(first);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/already registered/);
    warn.mockRestore();
  });

  it("registers in core's plugin slot (RFC 2026-12-28-003 §3): kind tiles, protocol 1, document versions 1 to 2, and wakes the kind's listeners", () => {
    const listener = vi.fn();
    (globalThis as Record<symbol, unknown>)[PLUGINS] = { protocol: 1, kinds: new Map(), listeners: new Map([["tiles", new Set([listener])]]) };
    const host = installTilesHost();
    const slot = (globalThis as Record<symbol, { kinds: Map<string, Registered[]> }>)[PLUGINS]!;
    const [entry, ...rest] = slot.kinds.get("tiles")!;
    expect(rest).toEqual([]);
    expect(entry).toMatchObject({ kind: "tiles", protocol: 1, name: "@maplibre-yaml/3d-tiles", documentVersions: { min: 1, max: 2 }, impl: host });
    expect(listener).toHaveBeenCalledWith(entry);
    expect(registeredHost()).toBe(host);
  });

  it("the registration carries package.json's version (the build's define, ml-0vdf.12)", () => {
    const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
    expect(PLUGIN_VERSION).toBe(version);
    const host = installTilesHost();
    const slot = (globalThis as Record<symbol, { kinds: Map<string, Registered[]> }>)[PLUGINS]!;
    expect(slot.kinds.get("tiles")!.find((r) => r.impl === host)?.version).toBe(version);
  });

  it("a slot object another bundle made first (without the fields this version knows) is joined, not replaced", () => {
    const made = { kinds: new Map(), listeners: new Map() };
    (globalThis as Record<symbol, unknown>)[PLUGINS] = made;
    const host = createTilesHost();
    registerHost(host);
    expect((globalThis as Record<symbol, unknown>)[PLUGINS]).toBe(made);
    expect(registeredHost()).toBe(host);
  });
});
