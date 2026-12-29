/**
 * <ml-map google-maps-key> (ml-3mwb.7.17 U2): the page-level Google Maps
 * key for a `provider: google` 3D Tiles source, the Protomaps key's model.
 * It reaches the renderer as `googleMapsKey` (which the `3d-tiles` chunk
 * applies over the source's `key:`: tests/renderer/tiles-layers.test.ts),
 * changing it builds the map again, and the key never reaches the console.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

vi.mock("maplibre-gl", () => ({ default: {}, Map: vi.fn() }));

interface FakeRenderer {
  options: any;
  config: any;
}
const renderers: FakeRenderer[] = [];

vi.mock("../../src/renderer/map-renderer", () => ({
  MapRenderer: vi.fn().mockImplementation((_container, config, _layers, options) => {
    const fake: FakeRenderer & Record<string, unknown> = {
      options,
      config,
      getMap: vi.fn(() => ({ on: vi.fn(), off: vi.fn() })),
      destroy: vi.fn(),
      isMapLoaded: vi.fn(() => false),
      on: vi.fn(),
    };
    renderers.push(fake);
    return fake;
  }),
}));

import { MLMap } from "../../src/components/ml-map";
import { MLScrollytelling } from "../../src/components/ml-scrollytelling";

const PAGE_KEY = "AIza_page_fedcba9876543210";
const DOC_KEY = "AIza_doc_0123456789abcdef";

const BG = { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#000" } }] };

const doc = (key?: string) =>
  JSON.stringify({
    type: "map",
    id: "m",
    config: { center: [0, 0], zoom: 2, mapStyle: BG },
    sources: { photoreal: { type: "3d-tiles", provider: "google", ...(key ? { key } : {}) } },
    layers: [{ id: "photoreal", type: "3d-tiles", source: "photoreal" }],
  });

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));

async function mount(attrs: Record<string, string> = {}, key?: string): Promise<MLMap> {
  const el = document.createElement("ml-map") as MLMap;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.setAttribute("config", doc(key));
  document.body.appendChild(el);
  await tick();
  return el;
}

const latest = () => renderers[renderers.length - 1];

describe("<ml-map google-maps-key>", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  let error: ReturnType<typeof vi.spyOn>;
  let info: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    document.body.innerHTML = "";
    renderers.length = 0;
    if (!customElements.get("ml-map")) customElements.define("ml-map", MLMap);
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    error = vi.spyOn(console, "error").mockImplementation(() => {});
    info = vi.spyOn(console, "info").mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
    error.mockRestore();
    info.mockRestore();
  });

  const logged = () => [...warn.mock.calls, ...error.mock.calls, ...info.mock.calls].flat().map(String).join("\n");

  it("is an observed attribute, reflected by the googleMapsKey property", () => {
    expect(MLMap.observedAttributes).toContain("google-maps-key");
    expect(MLScrollytelling.observedAttributes).toContain("google-maps-key");
    const el = document.createElement("ml-map") as MLMap;
    expect(el.googleMapsKey).toBeNull();
    el.googleMapsKey = PAGE_KEY;
    expect(el.getAttribute("google-maps-key")).toBe(PAGE_KEY);
    el.googleMapsKey = null;
    expect(el.hasAttribute("google-maps-key")).toBe(false);
  });

  it("hands the page key to the renderer; neither key is logged", async () => {
    await mount({ "google-maps-key": PAGE_KEY }, DOC_KEY);
    expect(latest()?.options.googleMapsKey).toBe(PAGE_KEY);
    expect(logged()).not.toContain(PAGE_KEY);
    expect(logged()).not.toContain(DOC_KEY);
  });

  it("no attribute: no key handed over (the document's key: is the chunk's to read)", async () => {
    await mount({}, DOC_KEY);
    expect(latest()?.options.googleMapsKey).toBeUndefined();
  });

  it("a googleMapsKey set before the element is defined is not shadowed (upgrade)", async () => {
    const tag = "ml-map-google-maps-key-upgrade";
    const el = document.createElement(tag) as MLMap;
    (el as { googleMapsKey: string }).googleMapsKey = PAGE_KEY;
    el.setAttribute("config", doc());
    document.body.appendChild(el);
    customElements.define(tag, class extends MLMap {});
    await tick();
    expect(Object.prototype.hasOwnProperty.call(el, "googleMapsKey")).toBe(false);
    expect(latest()?.options.googleMapsKey).toBe(PAGE_KEY);
  });

  // Changing the attribute is a fallback rebuild: tests/components/ml-map-update.test.ts.
});
