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

  it("only the element's own key applies: one on <body> or another ancestor does not (a page sets it per map or per story)", async () => {
    document.body.setAttribute("protomaps-key", PAGE_KEY);
    try {
      const page = document.createElement("div");
      page.setAttribute("protomaps-key", PAGE_KEY);
      document.body.appendChild(page);
      const el = document.createElement("ml-map") as MLMap;
      el.setAttribute("config", doc({ flavor: "dark" }));
      page.appendChild(el);
      await tick();
      expect(latest()?.options.protomapsKey).toBeUndefined();
      const own = document.createElement("ml-map") as MLMap;
      own.setAttribute("protomaps-key", "pk_own_2222");
      own.setAttribute("config", doc({ flavor: "dark" }));
      page.appendChild(own);
      await tick();
      expect(latest()?.options.protomapsKey).toBe("pk_own_2222");
    } finally {
      document.body.removeAttribute("protomaps-key");
    }
  });

  it("a protomapsKey set before the element is defined is not shadowed (upgrade)", async () => {
    const tag = "ml-map-protomaps-key-upgrade";
    const el = document.createElement(tag) as MLMap;
    // The tag is not defined yet: this lands as a plain own property.
    (el as { protomapsKey: string }).protomapsKey = PAGE_KEY;
    el.setAttribute("config", doc({ flavor: "dark" }));
    document.body.appendChild(el);
    customElements.define(tag, class extends MLMap {});
    await tick();
    expect(Object.prototype.hasOwnProperty.call(el, "protomapsKey")).toBe(false);
    expect(el.getAttribute("protomaps-key")).toBe(PAGE_KEY);
    expect(latest()?.options.protomapsKey).toBe(PAGE_KEY);
  });

  // Changing the attribute is a fallback rebuild: tests/components/ml-map-update.test.ts.
});
