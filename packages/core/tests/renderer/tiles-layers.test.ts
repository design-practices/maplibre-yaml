/**
 * The `3d-tiles` chunk (renderer/tiles-layers.ts, ml-3mwb.7.17 U3): what
 * core does with a `3d-tiles` layer. A registered host draws it (the page's
 * Google key winning over the source's, zoom range and visibility applied
 * with MapLibre's setters, Google's attribution block mounted at the
 * bottom-left corner's edge); without one, below maplibre-gl 5.24, or for a
 * Google source with no key, the `fallback:` renders under the layer's id
 * with one notice; a host registered later takes the fallback's place.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { addTilesLayer, fallbackLayer, tilesSourceSpec, GOOGLE_BLOCK_RANK, GOOGLE_TILES_ROOT, TILES_PACKAGE, type TilesManagerSide } from "../../src/renderer/tiles-layers";
import { registerTilesHost, resetTilesHostForTests, type TilesHost, type TilesLayerContext } from "../../src/tiles-host";

type Obj = Record<string, unknown>;

function fakeSide(opts: { version?: string; googleMapsKey?: string; policy?: Obj; sources?: Obj; order?: string[] } = {}) {
  const onMap = new Set<string>(opts.order ?? []);
  const order = [...(opts.order ?? [])];
  const map = {
    version: opts.version ?? "6.12.0",
    getLayer: vi.fn((id: string) => (onMap.has(id) ? { id } : undefined)),
    removeLayer: vi.fn((id: string) => {
      onMap.delete(id);
      order.splice(order.indexOf(id), 1);
    }),
    setLayerZoomRange: vi.fn(),
    setLayoutProperty: vi.fn(),
  };
  const chrome = { mount: vi.fn(), collapseCompactAttribution: vi.fn() };
  const added: Obj[] = [];
  const side = {
    map: map as never,
    destroyed: false,
    claimedLayerIds: new Set<string>(),
    namedSources: new Map(Object.entries(opts.sources ?? {})) as Map<string, Obj>,
    policy: opts.policy as never,
    tilesPage: { googleMapsKey: opts.googleMapsKey, chrome: () => chrome as never },
    callbacks: { onLayerWarning: vi.fn(), onSourceError: vi.fn() },
    refused: vi.fn(() => false),
    addClaimedLayer: vi.fn(async (layer: Obj, beforeId: string | undefined) => {
      added.push({ ...layer, beforeId });
      onMap.add(layer["id"] as string);
      const at = beforeId ? order.indexOf(beforeId) : -1;
      if (at >= 0) order.splice(at, 0, layer["id"] as string);
      else order.push(layer["id"] as string);
    }),
    layerOrder: () => [...order],
    resolveBefore: (_layer: unknown, beforeId: string | undefined) => beforeId,
  } satisfies TilesManagerSide;
  /** Put a host layer on the fake map, as a host's addLayer would. */
  const place = (id: string, beforeId?: string) => {
    onMap.add(id);
    const at = beforeId ? order.indexOf(beforeId) : -1;
    if (at >= 0) order.splice(at, 0, id);
    else order.push(id);
  };
  return { side, map, chrome, added, place };
}

function fakeHost(place: (id: string, beforeId?: string) => void) {
  const calls: Array<{ spec: Obj; context: TilesLayerContext }> = [];
  const host: TilesHost = {
    apiVersion: 1,
    addLayer: vi.fn((_map, spec, context) => {
      calls.push({ spec: spec as unknown as Obj, context });
      place(spec.id, spec.beforeId);
      return { remove: vi.fn() };
    }),
  };
  return { host, calls };
}

const CITY = { type: "3d-tiles", url: "https://example.com/city/tileset.json", attribution: "PLATEAU" };
const GOOGLE = { type: "3d-tiles", provider: "google", key: "AIza_doc" };
const FALLBACK = { type: "fill-extrusion", source: "footprints", paint: { "fill-extrusion-height": 20 } };

const layer = (over: Obj = {}) => ({ id: "city", type: "3d-tiles", source: "city", fallback: FALLBACK, visible: true, ...over }) as never;

beforeEach(() => resetTilesHostForTests());
afterEach(() => resetTilesHostForTests());

describe("no host registered", () => {
  it("renders the fallback under the layer's id, before the same anchor, with one notice naming the package", async () => {
    const { side, added } = fakeSide({ sources: { city: CITY } });
    await addTilesLayer(side, layer({ minzoom: 12 }), "labels", true);
    expect(added).toEqual([{ ...FALLBACK, id: "city", minzoom: 12, beforeId: "labels" }]);
    expect(side.callbacks.onLayerWarning).toHaveBeenCalledTimes(1);
    const [id, message] = side.callbacks.onLayerWarning.mock.calls[0]!;
    expect(id).toBe("city");
    expect(message).toContain(TILES_PACKAGE);
    expect(message).toBe(
      "Layer `city` isn't drawn: load `@maplibre-yaml/3d-tiles` on the page to draw it. Its `fallback:` layer is shown instead."
    );
    // A second add of the same layer (a live update) says nothing new.
    await addTilesLayer(side, layer(), undefined, true);
    expect(side.callbacks.onLayerWarning).toHaveBeenCalledTimes(1);
  });

  it("without a fallback nothing is added, and the notice says so", async () => {
    const { side, added } = fakeSide({ sources: { city: CITY } });
    await addTilesLayer(side, layer({ fallback: undefined }), undefined, true);
    expect(added).toEqual([]);
    expect(side.callbacks.onLayerWarning.mock.calls[0]![1]).toMatch(/Nothing is drawn in its place/);
  });

  it("a hidden layer's fallback is hidden", () => {
    expect(fallbackLayer(layer({ visible: false }))).toMatchObject({ id: "city", visible: false });
  });

  it("a host registered later takes the fallback's place, in the same slot", async () => {
    const { side, map, added, place } = fakeSide({ sources: { city: CITY }, order: ["water", "labels"] });
    side.claimedLayerIds.add("city");
    await addTilesLayer(side, layer(), "labels", true);
    expect(added).toHaveLength(1);
    const { host, calls } = fakeHost(place);
    registerTilesHost(host);
    expect(map.removeLayer).toHaveBeenCalledWith("city");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.spec).toMatchObject({ id: "city", beforeId: "labels" });
    expect(side.layerOrder()).toEqual(["water", "city", "labels"]);
  });

  it("a host registered later takes the no-host line off the element's notice, and the host may warn again", async () => {
    const { side, map, place } = fakeSide({ sources: { city: CITY }, order: ["labels"] });
    const withdrawNotices = vi.fn();
    const el = { withdrawNotices };
    (map as Obj)["getContainer"] = () => ({ closest: (sel: string) => (sel === "ml-map" ? el : null) });
    side.claimedLayerIds.add("city");
    await addTilesLayer(side, layer(), "labels", true);
    expect(side.callbacks.onLayerWarning).toHaveBeenCalledTimes(1);
    const { host, calls } = fakeHost(place);
    registerTilesHost(host);
    expect(withdrawNotices).toHaveBeenCalledWith("layer:city");
    // The host's own word about the layer (a tileset that didn't load) shows.
    calls[0]!.context.warn("The 3d-tiles layer \"city\" could not load its tileset.");
    expect(side.callbacks.onLayerWarning).toHaveBeenCalledTimes(2);
  });

  it("a host registered later re-attaches the element's effects when the layer has an effect: it moves from the fallback to the mesh (ml-3mwb.7.17 U6)", async () => {
    for (const [effect, times] of [[{ type: "contract-shade" }, 1], [undefined, 0]] as const) {
      const { side, map, place } = fakeSide({ sources: { city: CITY } });
      const reattachEffects = vi.fn();
      const el = { withdrawNotices: vi.fn(), reattachEffects };
      (map as Obj)["getContainer"] = () => ({ closest: (sel: string) => (sel === "ml-map" ? el : null) });
      side.claimedLayerIds.add("city");
      await addTilesLayer(side, layer(effect ? { effect } : {}), undefined, true);
      expect(reattachEffects).not.toHaveBeenCalled();
      const { host } = fakeHost(place);
      registerTilesHost(host);
      expect(reattachEffects, effect ? "with an effect" : "without one").toHaveBeenCalledTimes(times);
      resetTilesHostForTests();
    }
  });

  it("the element's reattachEffects is the one the chunk calls (ml-map keeps the method)", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const source = readFileSync(join(__dirname, "../../src/components/ml-map.ts"), "utf8");
    expect(source).toMatch(/private reattachEffects\(\): void \{/);
  });

  it("the element's withdrawNotices is the one the chunk calls (ml-map keeps the method)", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const source = readFileSync(join(__dirname, "../../src/components/ml-map.ts"), "utf8");
    expect(source).toMatch(/private withdrawNotices\(\.\.\.about: string\[\]\): void/);
    expect(source).toContain("const about = `layer:${context.layerId}`;");
  });

  it("a layer removed before the host registers is not added by it", async () => {
    const { side, place } = fakeSide({ sources: { city: CITY } });
    await addTilesLayer(side, layer(), undefined, true);
    const { host, calls } = fakeHost(place);
    registerTilesHost(host);
    expect(calls).toEqual([]);
  });
});

describe("a registered host draws the layer", () => {
  it("hands it the id, anchor, source, ground and paint; core applies the zoom range and visibility", async () => {
    const { side, map, added, place } = fakeSide({ sources: { city: CITY } });
    const { host, calls } = fakeHost(place);
    registerTilesHost(host);
    await addTilesLayer(side, layer({ minzoom: 12, visible: false, paint: { "3d-tiles-opacity": 0.5 } }), "labels", true);
    expect(added).toEqual([]);
    expect(calls[0]!.spec).toEqual({
      id: "city",
      beforeId: "labels",
      source: { url: CITY.url, attribution: "PLATEAU" },
      ground: "auto",
      paint: { "3d-tiles-opacity": 0.5 },
    });
    expect(map.setLayerZoomRange).toHaveBeenCalledWith("city", 12, 24);
    expect(map.setLayoutProperty).toHaveBeenCalledWith("city", "visibility", "none");
    expect(side.callbacks.onLayerWarning).not.toHaveBeenCalled();
  });

  it("ground: a number reaches the host as written", async () => {
    const { side, place } = fakeSide({ sources: { city: CITY } });
    const { host, calls } = fakeHost(place);
    registerTilesHost(host);
    await addTilesLayer(side, layer({ ground: 53 }), undefined, true);
    expect(calls[0]!.spec["ground"]).toBe(53);
  });

  it("an inline source works as a named one", async () => {
    const { side, place } = fakeSide();
    const { host, calls } = fakeHost(place);
    registerTilesHost(host);
    await addTilesLayer(side, layer({ source: CITY }), undefined, true);
    expect((calls[0]!.spec["source"] as Obj)["url"]).toBe(CITY.url);
  });

  it("the host's warn is the layer's notice, once", async () => {
    const { side, place } = fakeSide({ sources: { city: CITY } });
    const { host, calls } = fakeHost(place);
    registerTilesHost(host);
    await addTilesLayer(side, layer(), undefined, true);
    calls[0]!.context.warn("no WebGL2");
    calls[0]!.context.warn("no WebGL2");
    expect(side.callbacks.onLayerWarning).toHaveBeenCalledTimes(1);
  });

  it("refuseUrl is the page's allowedOrigins", async () => {
    const { side, place } = fakeSide({ sources: { city: CITY }, policy: { trust: "untrusted", allowedOrigins: ["https://example.com"] } });
    const { host, calls } = fakeHost(place);
    registerTilesHost(host);
    await addTilesLayer(side, layer(), undefined, true);
    expect(calls[0]!.context.refuseUrl("https://example.com/x.b3dm")).toBeUndefined();
    expect(calls[0]!.context.refuseUrl("https://elsewhere.org/x.b3dm")?.name).toBe("OriginRefused");
  });
});

describe("absence before the host is asked", () => {
  it("maplibre-gl below 5.24: the fallback and the floor notice, even with a host", async () => {
    const { side, added, place } = fakeSide({ version: "4.7.1", sources: { city: CITY } });
    const { host, calls } = fakeHost(place);
    registerTilesHost(host);
    await addTilesLayer(side, layer(), undefined, true);
    expect(calls).toEqual([]);
    expect(added).toHaveLength(1);
    expect(side.callbacks.onLayerWarning.mock.calls[0]![1]).toBe(
      "Layer `city` isn't drawn: 3d-tiles layers need maplibre-gl 5.24 or later (this page runs 4.7.1). Its `fallback:` layer is shown instead."
    );
  });

  it("a refused tileset URL: the fallback, no notice of its own (the refusal was the source's)", async () => {
    const { side, added } = fakeSide({ sources: { city: CITY } });
    side.refused.mockReturnValue(true);
    await addTilesLayer(side, layer(), undefined, true);
    expect(side.refused).toHaveBeenCalledWith("city", CITY, true);
    expect(added).toHaveLength(1);
    expect(side.callbacks.onLayerWarning).not.toHaveBeenCalled();
  });
});

describe("Google (R10, R11)", () => {
  const google = () => layer({ id: "photoreal", source: "photoreal", fallback: undefined });

  it("the page's key wins over the source's; the source's is used without one", () => {
    expect(tilesSourceSpec(GOOGLE, "AIza_page")).toEqual({ provider: "google", key: "AIza_page" });
    expect(tilesSourceSpec(GOOGLE, undefined)).toEqual({ provider: "google", key: "AIza_doc" });
    expect(tilesSourceSpec({ type: "3d-tiles", provider: "google" }, "")).toEqual({ provider: "google" });
    // A url: tileset never takes the page's Google key.
    expect(tilesSourceSpec(CITY, "AIza_page")).toEqual({ url: CITY.url, attribution: "PLATEAU" });
  });

  it("with a host: the key reaches it, and the Google block mounts at the bottom-left edge; credits fill it", async () => {
    const { side, chrome, place } = fakeSide({ googleMapsKey: "AIza_page", sources: { photoreal: GOOGLE } });
    const { host, calls } = fakeHost(place);
    registerTilesHost(host);
    await addTilesLayer(side, google(), undefined, true);
    expect((calls[0]!.spec["source"] as Obj)["key"]).toBe("AIza_page");
    expect(chrome.mount).toHaveBeenCalledTimes(1);
    const [corner, el, rank] = chrome.mount.mock.calls[0]! as [string, HTMLElement, number];
    expect(corner).toBe("bottom-left");
    expect(rank).toBe(GOOGLE_BLOCK_RANK);
    expect(rank).toBeLessThan(0);
    expect(el.getAttribute("aria-label")).toBe("Google Maps");
    expect(el.textContent).toBe("Google Maps");
    expect(chrome.collapseCompactAttribution).toHaveBeenCalled();
    calls[0]!.context.credits(["Google", "Airbus", "Landsat"]);
    expect(el.textContent).toBe("Google MapsGoogle; Airbus; Landsat");
  });

  it("no key on the page or in the document: the fallback (none here) and the keyless notice; the host is not asked", async () => {
    const { side, chrome, place } = fakeSide({ sources: { photoreal: { type: "3d-tiles", provider: "google" } } });
    const { host, calls } = fakeHost(place);
    registerTilesHost(host);
    await addTilesLayer(side, google(), undefined, true);
    expect(calls).toEqual([]);
    expect(chrome.mount).not.toHaveBeenCalled();
    expect(side.callbacks.onLayerWarning.mock.calls[0]![1]).toBe(
      "Layer `photoreal` isn't drawn: its `provider: google` source has no key, and the page supplies none (`google-maps-key` on <ml-map>, `googleMapsKey` on the Astro components). Nothing is drawn in its place (it has no `fallback:`)."
    );
  });

  it("allowedOrigins without Google's origin: refused as the source's error, never asked for", async () => {
    const { side, place } = fakeSide({ googleMapsKey: "AIza_page", sources: { photoreal: GOOGLE }, policy: { trust: "untrusted", allowedOrigins: ["https://example.com"] } });
    const { host, calls } = fakeHost(place);
    registerTilesHost(host);
    await addTilesLayer(side, google(), undefined, true);
    expect(calls).toEqual([]);
    const [sourceId, error] = side.callbacks.onSourceError.mock.calls[0]! as [string, Error & { url: string }];
    expect(sourceId).toBe("photoreal");
    expect(error.url).toBe(GOOGLE_TILES_ROOT);
    expect(side.callbacks.onLayerWarning).not.toHaveBeenCalled();
  });
});
