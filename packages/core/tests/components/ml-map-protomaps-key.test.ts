/**
 * <ml-map protomaps-key> (ml-wvt.2): the page-level Protomaps key. It
 * reaches the renderer as `protomapsKey` (which wins over the document's
 * `key:`), and lets a document write `mapStyle: { flavor: dark }` with
 * neither key: nor pmtiles: (the renderer checks the rule with the key
 * applied: tests/renderer/protomaps-key.test.ts). The key never reaches the
 * console.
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

const PAGE_KEY = "pk_page_fedcba9876543210";
const DOC_KEY = "pk_doc_0123456789abcdef";

const doc = (mapStyle: unknown) =>
  JSON.stringify({ type: "map", id: "m", config: { center: [0, 0], zoom: 2, mapStyle }, layers: [] });

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));

async function mount(mapStyle: unknown, attrs: Record<string, string> = {}): Promise<MLMap> {
  const el = document.createElement("ml-map") as MLMap;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.setAttribute("config", doc(mapStyle));
  document.body.appendChild(el);
  await tick();
  return el;
}

const latest = () => renderers[renderers.length - 1];
const cardText = (el: MLMap) => el.querySelector(".ml-map-error")?.textContent?.replace(/\s+/g, " ").trim();

describe("<ml-map protomaps-key>", () => {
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

  it("is an observed attribute, reflected by the protomapsKey property", () => {
    expect(MLMap.observedAttributes).toContain("protomaps-key");
    const el = document.createElement("ml-map") as MLMap;
    expect(el.protomapsKey).toBeNull();
    el.protomapsKey = PAGE_KEY;
    expect(el.getAttribute("protomaps-key")).toBe(PAGE_KEY);
    el.protomapsKey = null;
    expect(el.hasAttribute("protomaps-key")).toBe(false);
  });

  it("hands the page key to the renderer, which applies it over the document's key:", async () => {
    await mount({ key: DOC_KEY, flavor: "dark" }, { "protomaps-key": PAGE_KEY });
    expect(latest()?.options.protomapsKey).toBe(PAGE_KEY);
    expect(logged()).not.toContain(PAGE_KEY);
    expect(logged()).not.toContain(DOC_KEY);
  });

  it("a document with neither key: nor pmtiles: renders with the page key, and the validation warning is not logged", async () => {
    const el = await mount({ flavor: "dark" }, { "protomaps-key": PAGE_KEY });
    expect(cardText(el)).toBeUndefined();
    expect(latest()?.options.protomapsKey).toBe(PAGE_KEY);
    expect(logged()).not.toMatch(/neither key: nor pmtiles:/);
  });

  it("the same document on a page with no key is the renderer's to refuse (no key handed over, no card)", async () => {
    const el = await mount({ flavor: "dark" });
    expect(cardText(el)).toBeUndefined();
    expect(latest()?.options.protomapsKey).toBeUndefined();
    expect(logged()).not.toMatch(/neither key: nor pmtiles:/);
  });

  it("an ancestor's protomaps-key applies (a story's, or one set once for the page); the element's own wins", async () => {
    const page = document.createElement("div");
    page.setAttribute("protomaps-key", PAGE_KEY);
    document.body.appendChild(page);
    const el = document.createElement("ml-map") as MLMap;
    el.setAttribute("config", doc({ flavor: "dark" }));
    page.appendChild(el);
    await tick();
    expect(latest()?.options.protomapsKey).toBe(PAGE_KEY);
    const own = document.createElement("ml-map") as MLMap;
    own.setAttribute("protomaps-key", "pk_own_2222");
    own.setAttribute("config", doc({ flavor: "dark" }));
    page.appendChild(own);
    await tick();
    expect(latest()?.options.protomapsKey).toBe("pk_own_2222");
  });

  it("changing the attribute builds the map again with the new key", async () => {
    const el = await mount({ key: DOC_KEY }, { "protomaps-key": PAGE_KEY });
    const before = renderers.length;
    el.setAttribute("protomaps-key", "pk_other_1111");
    await tick(30);
    expect(renderers.length).toBeGreaterThan(before);
    expect(latest()?.options.protomapsKey).toBe("pk_other_1111");
  });
});
