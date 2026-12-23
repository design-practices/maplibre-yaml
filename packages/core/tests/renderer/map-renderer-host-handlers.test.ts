/**
 * @file The direct-embedder path for `emit` (ml-1lz): a host that builds a
 * `MapRenderer` itself, with a trusted policy and `hostHandlers`, gets its
 * handlers called by `click.emit` and `hover.emit` — the renderer threads
 * both through to its `EventHandler`. Without `hostHandlers`, or with an
 * untrusted policy, emit stays inert (the fail-closed default).
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { MapRenderer } from "../../src/renderer/map-renderer";

vi.mock("maplibre-gl", () => {
  class MockMap {
    private events: Map<string, Set<Function>> = new Map();
    public addLayer = vi.fn();
    public addSource = vi.fn();
    public removeLayer = vi.fn();
    public removeSource = vi.fn();
    public getLayer = vi.fn();
    public getSource = vi.fn();
    public setLayoutProperty = vi.fn();
    public addControl = vi.fn();
    public removeControl = vi.fn();
    public setFeatureState = vi.fn();
    public removeFeatureState = vi.fn();
    /** Every `map.on` call, layer-scoped ones included: `[type, layerId, listener]`. */
    public onCalls: unknown[][] = [];
    getCanvas() {
      return { style: { cursor: "" } };
    }
    on(...args: unknown[]) {
      this.onCalls.push(args);
      const [event, callback] = args as [string, Function];
      if (typeof callback !== "function") return;
      if (!this.events.has(event)) this.events.set(event, new Set());
      this.events.get(event)!.add(callback);
    }
    off() {}
    once() {}
    emit(event: string, data?: unknown) {
      this.events.get(event)?.forEach((cb) => cb(data));
    }
    remove() {}
  }
  const Popup = vi.fn(() => ({
    setLngLat: vi.fn().mockReturnThis(),
    setHTML: vi.fn().mockReturnThis(),
    setDOMContent: vi.fn().mockReturnThis(),
    on: vi.fn(),
    addTo: vi.fn().mockReturnThis(),
    remove: vi.fn(),
  }));
  const AttributionControl = vi.fn(() => ({ type: "attribution" }));
  return { default: { Map: MockMap, Popup, AttributionControl }, Map: MockMap, Popup, AttributionControl };
});

const config = { center: [0, 0] as [number, number], zoom: 2, mapStyle: "https://example.com/style.json" };
const EMPTY = { type: "FeatureCollection", features: [] } as const;

const emitLayer = (trigger: "click" | "hover") =>
  ({
    id: "pts",
    type: "circle",
    source: { type: "geojson", data: EMPTY },
    interactive: { [trigger]: { emit: { event: "select-site", payload: { name: { property: "name" } } } } },
  }) as any;

/** The listener the renderer bound for `type` on layer `pts`. */
function listener(renderer: MapRenderer, type: string): (event: unknown) => void {
  const call = (renderer.getMap() as any).onCalls.find((c: unknown[]) => c[0] === type && c[1] === "pts");
  expect(call, `no ${type} listener on layer pts`).toBeDefined();
  return call[2];
}

const feature = { id: 7, properties: { name: "Mill Creek" } };

describe("MapRenderer hostHandlers (the direct-embedder path, ml-1lz)", () => {
  let renderer: MapRenderer | undefined;
  afterEach(() => {
    renderer?.destroy();
    renderer = undefined;
  });

  it("trusted + hostHandlers: click.emit calls the host's handler with the projected payload", async () => {
    const onSelect = vi.fn();
    renderer = new MapRenderer(document.createElement("div"), config, [], {
      capabilities: { trust: "trusted" },
      hostHandlers: { "select-site": onSelect },
    });
    await renderer.addLayer(emitLayer("click"));
    listener(renderer, "click")({ features: [feature], lngLat: { lng: 0, lat: 0 } });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith({ name: "Mill Creek" });
  });

  it("trusted + hostHandlers: hover.emit calls the host's handler once per feature entered", async () => {
    const onSelect = vi.fn();
    renderer = new MapRenderer(document.createElement("div"), config, [], {
      capabilities: { trust: "trusted" },
      hostHandlers: { "select-site": onSelect },
    });
    await renderer.addLayer(emitLayer("hover"));
    const move = listener(renderer, "mousemove");
    move({ features: [feature], lngLat: { lng: 0, lat: 0 } });
    move({ features: [feature], lngLat: { lng: 0, lat: 0 } });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith({ name: "Mill Creek" });
  });

  it("untrusted + hostHandlers: emit is inert — the policy, not the handler map, opens the seam", async () => {
    const onSelect = vi.fn();
    renderer = new MapRenderer(document.createElement("div"), config, [], {
      capabilities: { trust: "untrusted" },
      hostHandlers: { "select-site": onSelect },
    });
    await renderer.addLayer(emitLayer("click"));
    listener(renderer, "click")({ features: [feature], lngLat: { lng: 0, lat: 0 } });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("no capabilities (the default) + hostHandlers: emit is inert", async () => {
    const onSelect = vi.fn();
    renderer = new MapRenderer(document.createElement("div"), config, [], { hostHandlers: { "select-site": onSelect } });
    await renderer.addLayer(emitLayer("click"));
    listener(renderer, "click")({ features: [feature], lngLat: { lng: 0, lat: 0 } });
    expect(onSelect).not.toHaveBeenCalled();
  });
});
