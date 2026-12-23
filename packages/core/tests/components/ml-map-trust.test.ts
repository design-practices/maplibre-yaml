/**
 * @file `<ml-map trust>` and `<ml-map allowed-origins>` (ml-1lz, ml-wzd): the
 * embedder's capability policy.
 *
 * @description
 * The page that embeds a map decides how far it trusts the document, never
 * the document itself. `trust` builds the renderer with
 * `capabilities: { trust: "trusted" }` and a host-handler bridge that turns
 * every `click.emit` / `hover.emit` into one `ml-map:emit` DOM event;
 * `allowed-origins` feeds only `capabilities.allowedOrigins`, the rest of the
 * policy staying untrusted. Changing either rebuilds the map with the new
 * policy (the two-map rebuild of live documents, KTD8). The renderer is a
 * double, as in ml-map-update.test.ts: what it is constructed with is the
 * contract under test.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

vi.mock("maplibre-gl", () => {
  const Map = vi.fn(() => ({ on: vi.fn(), off: vi.fn(), remove: vi.fn() }));
  return { default: { Map }, Map };
});


interface FakeMap {
  camera: { center: [number, number]; zoom: number; bearing: number; pitch: number };
  getCenter(): { lng: number; lat: number };
  getZoom(): number;
  getBearing(): number;
  getPitch(): number;
  jumpTo: ReturnType<typeof vi.fn>;
  resize: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  off: ReturnType<typeof vi.fn>;
  once: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
}

interface FakeRenderer {
  container: HTMLElement;
  config: any;
  layers: any[];
  options: any;
  sources: any;
  map: FakeMap;
  destroyed: boolean;
  handlers: Map<string, Array<(payload?: any) => void>>;
  update: ReturnType<typeof vi.fn>;
  destroy: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  resume: ReturnType<typeof vi.fn>;
  setCameraOwner: ReturnType<typeof vi.fn>;
  setState: ReturnType<typeof vi.fn>;
  getState: ReturnType<typeof vi.fn>;
  rebuildSeed: ReturnType<typeof vi.fn>;
  mountHostChrome: ReturnType<typeof vi.fn>;
  failedSources: ReturnType<typeof vi.fn>;
  getDocument(): any;
  getMap(): FakeMap;
  on(name: string, fn: (payload?: any) => void): void;
  emit(name: string, payload?: any): void;
  load(): void;
}

const renderers: FakeRenderer[] = [];

const emptySummary = () => ({
  added: [] as string[],
  removed: [] as string[],
  moved: [] as string[],
  replaced: [] as string[],
  propertiesSet: [] as { layerId: string; property: string }[],
  sourcesReplaced: [] as string[],
  cameraMoved: false,
  rebuild: false,
  failures: [] as { op: string; message: string }[],
});

vi.mock("../../src/renderer/map-renderer", () => ({
  MapRenderer: vi.fn().mockImplementation((container, config, layers, options, sources) => {
    const handlers = new Map<string, Array<(payload?: any) => void>>();
    const map: FakeMap = {
      camera: { center: [...(config.center as [number, number])] as [number, number], zoom: config.zoom, bearing: 0, pitch: 0 },
      getCenter() {
        return { lng: this.camera.center[0], lat: this.camera.center[1] };
      },
      getZoom() {
        return this.camera.zoom;
      },
      getBearing() {
        return this.camera.bearing;
      },
      getPitch() {
        return this.camera.pitch;
      },
      jumpTo: vi.fn(),
      resize: vi.fn(),
      on: vi.fn(),
      off: vi.fn(),
      once: vi.fn(),
      remove: vi.fn(),
    };
    let loaded = false;
    const r: FakeRenderer = {
      container,
      config,
      layers,
      options,
      sources,
      map,
      destroyed: false,
      handlers,
      // As the renderer: `update:applied` fires only when the document changed.
      update: vi.fn(async (next: any, hints?: { reload?: boolean }) => {
        const changed =
          JSON.stringify([next.config, next.layers, next.sources]) !== JSON.stringify([r.config, r.layers, r.sources ?? {}]);
        r.config = next.config;
        r.layers = next.layers;
        r.sources = next.sources;
        const summary = emptySummary();
        // ... or on a reload, which answers even when nothing changed (KTD11).
        if (changed || hints?.reload) r.emit("update:applied", { summary });
        return { outcome: "applied", summary };
      }),
      destroy: vi.fn(() => {
        r.destroyed = true;
      }),
      pause: vi.fn(),
      resume: vi.fn(),
      setCameraOwner: vi.fn(),
      setState: vi.fn(),
      getState: vi.fn(() => ({ year: 2020 })),
      rebuildSeed: vi.fn(() => ({ initialState: { year: 2020 }, initialVisibility: { pts: false } })),
      mountHostChrome: vi.fn(),
      failedSources: vi.fn(() => new Set<string>()),
      getDocument: () => ({ config: r.config, layers: r.layers, sources: r.sources ?? {}, options: r.options }),
      getMap: () => map,
      on(name, fn) {
        handlers.set(name, [...(handlers.get(name) ?? []), fn]);
      },
      emit(name, payload) {
        for (const fn of handlers.get(name) ?? []) fn(payload);
      },
      load() {
        loaded = true;
        r.emit("load");
      },
    };
    (r as any).isMapLoaded = () => loaded;
    renderers.push(r);
    return r;
  }),
}));

import { MLMap } from "../../src/components/ml-map";
import { MapRenderer } from "../../src/renderer/map-renderer";
import { allowsHostHook, allowsHtml, originRefusal } from "../../src/capabilities";
import { registerExtension } from "../../src/extension-slots";
import * as sourceChecks from "../../src/parser/source-checks";

const settle = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const first = () => renderers[0]!;
const latest = () => renderers[renderers.length - 1]!;

const block = (over: Record<string, unknown> = {}, config: Record<string, unknown> = {}) => ({
  type: "map" as const,
  id: "m",
  config: { mapStyle: "https://example.com/a.json", center: [-74.5, 40] as [number, number], zoom: 9, ...config },
  sources: { pts: { type: "geojson", url: "/data/pts.geojson" } },
  layers: [
    {
      id: "pts",
      type: "circle" as const,
      source: "pts",
      interactive: { click: { emit: { event: "select-site", payload: { name: { property: "name" } } } } },
    },
  ],
  ...over,
});

/** An element with a loaded map over `doc`. */
async function mounted(doc: unknown = block(), attrs: Record<string, string> = {}): Promise<MLMap> {
  const el = document.createElement("ml-map") as MLMap;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.config = doc as any;
  document.body.appendChild(el);
  await settle();
  expect(renderers).toHaveLength(1);
  first().load();
  return el;
}

/** What a trusted renderer's emit does: resolve the event closed-world, as `dispatchEmit` does, and call it. */
function emitThrough(options: any, event: string, payload: Record<string, unknown>): boolean {
  const handlers = options.hostHandlers;
  if (!handlers || !Object.prototype.hasOwnProperty.call(handlers, event)) return false;
  const handler = handlers[event];
  if (typeof handler !== "function") return false;
  handler(payload);
  return true;
}

let errorSpy: ReturnType<typeof vi.spyOn>;
let warnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  document.body.innerHTML = "";
  renderers.length = 0;
  vi.mocked(MapRenderer).mockClear();
  if (!customElements.get("ml-map")) customElements.define("ml-map", MLMap);
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  errorSpy.mockRestore();
  warnSpy.mockRestore();
});

describe("<ml-map trust> (ml-1lz)", () => {
  it("SECURITY (fail-closed default): without trust, the renderer is untrusted and gets no host handlers", async () => {
    await mounted();
    const { options } = first();
    expect(options.capabilities?.trust ?? "untrusted").toBe("untrusted");
    expect(options.hostHandlers).toBeUndefined();
  });

  it("with trust, the renderer is built trusted, with a host-handler bridge", async () => {
    await mounted(block(), { trust: "" });
    const { options } = first();
    expect(options.capabilities).toEqual({ trust: "trusted", allowHtml: false });
    expect(options.hostHandlers).toBeDefined();
  });

  it("an emitted event becomes ONE bubbling ml-map:emit with detail { event, payload }", async () => {
    const el = await mounted(block(), { trust: "" });
    const seen: CustomEvent[] = [];
    const listen = (e: Event) => seen.push(e as CustomEvent);
    document.addEventListener("ml-map:emit", listen);
    try {
      expect(emitThrough(first().options, "select-site", { name: "Mill Creek" })).toBe(true);
      // Any event name the document uses: the embedder filters on detail.event.
      expect(emitThrough(first().options, "other-event", { n: 1 })).toBe(true);
    } finally {
      document.removeEventListener("ml-map:emit", listen);
    }
    expect(seen).toHaveLength(2);
    expect(seen[0]!.target).toBe(el);
    expect(seen[0]!.bubbles).toBe(true);
    expect(seen[0]!.detail).toEqual({ event: "select-site", payload: { name: "Mill Creek" } });
    expect(seen[1]!.detail).toEqual({ event: "other-event", payload: { n: 1 } });
  });

  it("SECURITY: a document cannot grant itself trust", async () => {
    // Every spelling a document might try: none reaches the policy.
    const doc = block(
      { trust: "trusted", capabilities: { trust: "trusted" }, hostHandlers: { "select-site": "x" } },
      { trust: "trusted", capabilities: { trust: "trusted" } }
    );
    const el = document.createElement("ml-map") as MLMap;
    el.config = doc as any;
    document.body.appendChild(el);
    await settle();
    for (const r of renderers) {
      expect(r.options.capabilities?.trust ?? "untrusted").toBe("untrusted");
      expect(r.options.hostHandlers).toBeUndefined();
    }
    expect(el.trust).toBe(false);
  });

  it("the trust property reflects the boolean attribute", () => {
    const el = document.createElement("ml-map") as MLMap;
    expect(el.trust).toBe(false);
    el.trust = true;
    expect(el.hasAttribute("trust")).toBe(true);
    el.trust = false;
    expect(el.hasAttribute("trust")).toBe(false);
    el.setAttribute("trust", "");
    expect(el.trust).toBe(true);
  });

  it("setting trust on a running map rebuilds it trusted; removing it rebuilds it untrusted", async () => {
    const el = await mounted();
    el.trust = true;
    await settle();
    expect(renderers).toHaveLength(2);
    expect(latest().options.capabilities).toEqual({ trust: "trusted", allowHtml: false });
    expect(latest().options.hostHandlers).toBeDefined();
    latest().load();
    await settle();
    expect(first().destroy).toHaveBeenCalled();

    el.trust = false;
    await settle();
    expect(renderers).toHaveLength(3);
    expect(latest().options.capabilities?.trust ?? "untrusted").toBe("untrusted");
    expect(latest().options.hostHandlers).toBeUndefined();
  });

  it("a map rebuilt without trust: the old map's bridge dispatches nothing", async () => {
    const el = await mounted(block(), { trust: "" });
    const trustedOptions = first().options;
    el.removeAttribute("trust");
    await settle();
    latest().load();
    await settle();
    const seen: Event[] = [];
    el.addEventListener("ml-map:emit", (e) => seen.push(e));
    emitThrough(trustedOptions, "select-site", { name: "x" });
    expect(seen).toEqual([]);
  });

  it("setting trust and allowed-origins in one turn rebuilds once", async () => {
    const el = await mounted();
    el.trust = true;
    el.setAttribute("allowed-origins", "https://tiles.example.com");
    await settle();
    expect(renderers).toHaveLength(2);
    expect(latest().options.capabilities).toEqual({ trust: "trusted", allowHtml: false, allowedOrigins: ["https://tiles.example.com"] });
  });

  it("an unchanged policy (an equivalent attribute value) rebuilds nothing", async () => {
    const el = await mounted(block(), { "allowed-origins": "https://a.org" });
    el.setAttribute("allowed-origins", "https://a.org/");
    await settle();
    expect(renderers).toHaveLength(1);
  });
});

describe("<ml-map allowed-origins> (ml-wzd)", () => {
  it("feeds only allowedOrigins, normalised to origins; the rest stays untrusted", async () => {
    await mounted(block(), { "allowed-origins": "  https://a.org   https://b.org:8443/tiles/  " });
    expect(first().options.capabilities).toEqual({ trust: "untrusted", allowHtml: false, allowedOrigins: ["https://a.org", "https://b.org:8443"] });
    expect(first().options.hostHandlers).toBeUndefined();
  });

  it("trust + allowed-origins: trusted, but origin-limited", async () => {
    await mounted(block(), { trust: "", "allowed-origins": "https://a.org" });
    expect(first().options.capabilities).toEqual({ trust: "trusted", allowHtml: false, allowedOrigins: ["https://a.org"] });
    expect(first().options.hostHandlers).toBeDefined();
  });

  it("an entry without a scheme reaches the renderer as written, which ignores it with one worded warning", async () => {
    // The renderer's own rule (MapRenderer, ml-k8l): `allowed-origins.test.ts`
    // pins its warning. The element neither drops nor re-words it, so a page
    // and a direct embedder see the same message.
    const el = await mounted(block(), { "allowed-origins": "tiles.example.com https://ok.org/x //cdn.example.com" });
    expect(first().options.capabilities.allowedOrigins).toEqual(["tiles.example.com", "https://ok.org", "//cdn.example.com"]);
    expect(el.allowedOrigins).toEqual(["tiles.example.com", "https://ok.org", "//cdn.example.com"]);
  });

  it("an empty list limits the map to the page's own origin", async () => {
    await mounted(block(), { "allowed-origins": "" });
    expect(first().options.capabilities).toEqual({ trust: "untrusted", allowHtml: false, allowedOrigins: [] });
  });

  it("the allowedOrigins property reflects the attribute", () => {
    const el = document.createElement("ml-map") as MLMap;
    expect(el.allowedOrigins).toBeNull();
    el.allowedOrigins = ["https://a.org", "https://b.org/x"];
    expect(el.getAttribute("allowed-origins")).toBe("https://a.org https://b.org/x");
    expect(el.allowedOrigins).toEqual(["https://a.org", "https://b.org"]);
    el.allowedOrigins = null;
    expect(el.hasAttribute("allowed-origins")).toBe(false);
  });

  it("changing allowed-origins on a running map rebuilds it with the new list", async () => {
    const el = await mounted(block(), { "allowed-origins": "https://a.org" });
    el.allowedOrigins = ["https://b.org"];
    await settle();
    expect(renderers).toHaveLength(2);
    expect(latest().options.capabilities).toEqual({ trust: "untrusted", allowHtml: false, allowedOrigins: ["https://b.org"] });
  });

  it("the fitTo prefetch never requests a URL the list refuses (the renderer refuses and reports it)", async () => {
    const realFetch = globalThis.fetch;
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    try {
      const el = document.createElement("ml-map") as MLMap;
      el.setAttribute("allowed-origins", "https://a.org");
      el.config = block({ sources: { pts: { type: "geojson", url: "https://refused.example/pts.geojson" } } }, { fitTo: { source: "pts" } }) as any;
      document.body.appendChild(el);
      await settle(50);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(renderers).toHaveLength(1);
      expect(first().options.sourceData).toBeUndefined();
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe("<ml-map allow-html> (review: trust split from raw HTML)", () => {
  it("SECURITY: trust alone does not render !html — the policy says allowHtml: false", async () => {
    await mounted(block(), { trust: "" });
    expect(allowsHostHook(first().options.capabilities)).toBe(true);
    expect(allowsHtml(first().options.capabilities)).toBe(false);
  });

  it("allow-html renders !html without trusting the document (no emit bridge)", async () => {
    await mounted(block(), { "allow-html": "" });
    expect(allowsHtml(first().options.capabilities)).toBe(true);
    expect(allowsHostHook(first().options.capabilities)).toBe(false);
    expect(first().options.hostHandlers).toBeUndefined();
  });

  it("the allowHtml property reflects the boolean attribute, and changing it rebuilds the map", async () => {
    const el = await mounted();
    expect(el.allowHtml).toBe(false);
    el.allowHtml = true;
    expect(el.hasAttribute("allow-html")).toBe(true);
    await settle();
    expect(renderers).toHaveLength(2);
    expect(allowsHtml(latest().options.capabilities)).toBe(true);
  });
});

describe("revocation (review P1): a narrowed policy holds at once, on every map the element has", () => {
  it("config then revoke in one turn: the new document is never applied trusted", async () => {
    const el = await mounted(block(), { trust: "", "allow-html": "" });
    const seen: Event[] = [];
    el.addEventListener("ml-map:emit", (e) => seen.push(e));
    el.config = block({}, { zoom: 4 }) as any;
    el.trust = false;
    el.allowHtml = false;
    // The running map (which the update reached) reads the policy now.
    expect(allowsHostHook(first().options.capabilities)).toBe(false);
    expect(allowsHtml(first().options.capabilities)).toBe(false);
    expect(emitThrough(first().options, "select-site", { name: "x" })).toBe(true);
    await settle();
    expect(allowsHostHook(first().options.capabilities)).toBe(false);
    expect(emitThrough(first().options, "select-site", { name: "x" })).toBe(true);
    for (const r of renderers.slice(1)) {
      expect(allowsHostHook(r.options.capabilities)).toBe(false);
      expect(allowsHtml(r.options.capabilities)).toBe(false);
    }
    expect(seen).toEqual([]);
  });

  it("revoke while running: no emit and no !html at once, before the rebuilt map loads", async () => {
    const el = await mounted(block(), { trust: "", "allow-html": "" });
    const seen: Event[] = [];
    el.addEventListener("ml-map:emit", (e) => seen.push(e));
    el.removeAttribute("trust");
    el.removeAttribute("allow-html");
    emitThrough(first().options, "select-site", { name: "x" });
    expect(allowsHtml(first().options.capabilities)).toBe(false);
    await settle();
    emitThrough(first().options, "select-site", { name: "x" });
    expect(seen).toEqual([]);
  });

  it("re-granting does not widen a map built narrower", async () => {
    const el = await mounted();
    el.trust = true;
    el.allowHtml = true;
    expect(allowsHostHook(first().options.capabilities)).toBe(false);
    expect(allowsHtml(first().options.capabilities)).toBe(false);
  });

  it("narrowing allowed-origins mid-run: the running map refuses a now-unlisted origin at once", async () => {
    const el = await mounted(block(), { "allowed-origins": "https://a.org https://b.org" });
    const caps = first().options.capabilities;
    expect(originRefusal(caps, ["https://a.org/x.geojson"])).toBeUndefined();
    el.allowedOrigins = ["https://b.org"];
    expect(originRefusal(caps, ["https://a.org/x.geojson"])).toBeDefined();
    expect(originRefusal(caps, ["https://b.org/x.geojson"])).toBeUndefined();
    // Widening the attribute again never reaches past what the map was built with.
    el.allowedOrigins = ["https://b.org", "https://c.org"];
    expect(originRefusal(caps, ["https://c.org/x.geojson"])).toBeDefined();
    el.removeAttribute("allowed-origins");
    expect(originRefusal(caps, ["https://c.org/x.geojson"])).toBeDefined();
    expect(originRefusal(caps, ["https://a.org/x.geojson"])).toBeUndefined();
  });

  it("revoke, then the rebuilt map's style fails: fail closed — the old trusted map is torn down, the card shows", async () => {
    const el = await mounted(block(), { trust: "", "allow-html": "" });
    const seen: Event[] = [];
    el.addEventListener("ml-map:emit", (e) => seen.push(e));
    el.trust = false;
    await settle();
    expect(renderers).toHaveLength(2);
    latest().options.onError(new Error("Failed to fetch b.json: 404"), true, { kind: "style", url: "https://example.com/a.json" });
    await settle();
    expect(first().resume).not.toHaveBeenCalled();
    expect(first().destroy).toHaveBeenCalled();
    expect(el.querySelector(".ml-map-error")).not.toBeNull();
    emitThrough(first().options, "select-site", { name: "x" });
    expect(seen).toEqual([]);
  });

  it("a widening rebuild that fails keeps the old (narrower) map, as a basemap change does", async () => {
    const el = await mounted();
    el.trust = true;
    await settle();
    latest().options.onError(new Error("Failed to fetch b.json: 404"), true, { kind: "style", url: "https://example.com/a.json" });
    await settle();
    expect(first().resume).toHaveBeenCalled();
    expect(first().destroy).not.toHaveBeenCalled();
    expect(el.querySelector(".ml-map-error")).toBeNull();
  });
});

describe("properties set before the element upgrades (review P2)", () => {
  it("trust, allowHtml and allowedOrigins assigned before define reach the policy; a later revoke rebuilds", async () => {
    const tag = `ml-map-early-${Math.random().toString(36).slice(2)}`;
    const el = document.createElement(tag) as any;
    el.trust = true;
    el.allowHtml = true;
    el.allowedOrigins = ["https://a.org"];
    el.config = block();
    customElements.define(tag, class extends MLMap {});
    customElements.upgrade(el);
    document.body.appendChild(el);
    await settle();
    expect(renderers).toHaveLength(1);
    expect(el.hasAttribute("trust")).toBe(true);
    expect(first().options.capabilities).toEqual({ trust: "trusted", allowHtml: true, allowedOrigins: ["https://a.org"] });
    first().load();
    el.trust = false;
    expect(allowsHostHook(first().options.capabilities)).toBe(false);
    await settle();
    expect(renderers).toHaveLength(2);
    expect(latest().options.capabilities.trust).toBe("untrusted");
  });
});

describe("allowedOrigins property input (review P3)", () => {
  it("a string is split on whitespace, not into characters; an array entry with spaces splits too", () => {
    const el = document.createElement("ml-map") as MLMap;
    (el as any).allowedOrigins = "https://a.org  https://b.org";
    expect(el.allowedOrigins).toEqual(["https://a.org", "https://b.org"]);
    el.allowedOrigins = ["https://a.org https://c.org"];
    expect(el.allowedOrigins).toEqual(["https://a.org", "https://c.org"]);
  });
});

describe("a policy change while an update awaits STAC (review P2)", () => {
  it("one rebuild, with the updated document, no leaked map, and every update() settles", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    registerExtension("source-checks", {
      ...sourceChecks,
      resolveStacSources: (async (doc: any) => {
        await gate;
        return { document: doc, resolved: [], failures: [], extents: {} };
      }) as any,
    });
    try {
      const el = await mounted(block(), { trust: "" });
      const stacDoc = block({ sources: { pts: { type: "geojson", stac: "https://example.com/c.json" } } });
      const updated = el.update(stacDoc as any);
      await settle();
      el.trust = false;
      await settle();
      release();
      await settle();
      const live = renderers.filter((r) => !r.destroyed);
      // The first map until the swap commits, and exactly one next map.
      expect(live).toHaveLength(2);
      latest().load();
      await settle();
      expect(renderers.filter((r) => !r.destroyed)).toHaveLength(1);
      expect(latest().options.capabilities.trust).toBe("untrusted");
      expect(latest().sources.pts).toMatchObject({ stac: "https://example.com/c.json" });
      const outcome = await Promise.race([updated, settle(200).then(() => "hung")]);
      expect(outcome).not.toBe("hung");
    } finally {
      registerExtension("source-checks", sourceChecks);
    }
  });
});
