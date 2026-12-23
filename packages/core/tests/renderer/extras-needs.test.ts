/**
 * The map's extras on first use (ml-7qa.5 U3): the legend, the params
 * panel, `images:`, `markers:`, the 3D setters and the controls are the
 * `extras` chunk, which the renderer loads when the document uses one
 * (renderer/extras-needs.ts) and waits for at `load`.
 *
 * - **The rules never miss a feature.** Every map document in the
 *   repository's corpora is rendered with the `extras` slot behind a proxy
 *   that records what the renderer takes from it: a document the renderer
 *   took anything for is one `extrasNeededBy` names (the rules may be wider,
 *   never narrower — a narrower rule is a feature silently missing on the
 *   CDN build).
 * - **The renderer on the lazy path**: a plain map loads in the same turn
 *   and asks for nothing; a map with a legend asks for the chunk when it is
 *   built and draws the legend once it is here; a chunk that doesn't
 *   download is one notice naming what needed it, and the rest of the map
 *   loads; an update that brings markers waits for the chunk, and is refused
 *   (kind `chunk`) when it can't be downloaded.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const decoder = vi.hoisted(() => ({ fail: new Set<string>(), asked: [] as string[], hold: new Map<string, Promise<void>>() }));
/** What the stand-in map was asked to do (method and arguments), and the attribution controls built. */
const record = vi.hoisted(() => ({ calls: [] as Array<[string, unknown[]]>, attributions: [] as unknown[] }));
vi.mock("../../src/formats/decoders", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/formats/decoders")>();
  const { FormatError } = await import("../../src/formats/errors");
  return {
    ...actual,
    getDecoder: async (name: string) => {
      decoder.asked.push(name);
      await decoder.hold.get(name);
      if (decoder.fail.has(name)) throw new FormatError({ code: "chunk", format: name as never, url: `chunks/${name}.js`, detail: "offline" });
      return actual.getDecoder(name as never);
    },
  };
});

/** A call-anything stand-in (a control, a marker, a popup): every method returns it again. */
function chain(): any {
  const target = function () {} as any;
  const proxy: any = new Proxy(target, {
    get: (_t, key) => (key === "then" ? undefined : key === Symbol.toPrimitive ? () => "" : () => proxy),
  });
  return proxy;
}

vi.mock("maplibre-gl", () => {
  class MockMap {
    events = new Map<string, Set<(e?: unknown) => void>>();
    container: HTMLElement;
    canvas = document.createElement("canvas");
    /** `remove()` was called: what a destroyed renderer still asks of this map is not recorded. */
    removed = false;
    constructor(options: { container: HTMLElement }) {
      this.container = options.container;
      // Anything not stubbed below: a no-op that returns nothing. A removed
      // map records nothing, as a removed MapLibre map draws nothing: work a
      // destroyed renderer still had in flight (a layer waiting for its data)
      // must not land in a later test's record.
      return new Proxy(this, {
        get: (target, key, receiver) =>
          key in target
            ? Reflect.get(target, key, receiver)
            : (...args: unknown[]) => {
                if (!target.removed) record.calls.push([String(key), args]);
                return undefined;
              },
      });
    }
    on(event: string, a: unknown, b?: unknown) {
      const cb = (typeof b === "function" ? b : a) as (e?: unknown) => void;
      if (!this.events.has(event)) this.events.set(event, new Set());
      this.events.get(event)!.add(cb);
    }
    off() {}
    emit(event: string, data?: unknown) {
      for (const cb of this.events.get(event) ?? []) cb(data);
    }
    getContainer() {
      return this.container;
    }
    getCanvas() {
      return this.canvas;
    }
    getCanvasContainer() {
      return this.container;
    }
    getStyle() {
      return { layers: [], sources: {} };
    }
    getCenter() {
      return { lng: 0, lat: 0 };
    }
    getZoom() {
      return 2;
    }
    hasImage() {
      return false;
    }
    isStyleLoaded() {
      return true;
    }
    remove() {
      this.removed = true;
    }
  }
  const Ctor = function () {
    return chain();
  } as any;
  const api = {
    Map: MockMap,
    Popup: Ctor,
    Marker: Ctor,
    NavigationControl: Ctor,
    GeolocateControl: Ctor,
    ScaleControl: Ctor,
    FullscreenControl: Ctor,
    AttributionControl: function (options: unknown) {
      record.attributions.push(options);
      return chain();
    } as any,
    GlobeControl: Ctor,
    TerrainControl: Ctor,
    LngLatBounds: Ctor,
    getVersion: () => "6.12.0",
    addProtocol: () => undefined,
    removeProtocol: () => undefined,
  };
  return { ...api, default: api };
});

import { MapRenderer } from "../../src/renderer/map-renderer";
import { extrasNeededBy, extrasNeeds, parameterSeed } from "../../src/renderer/extras-needs";
import { isExtensionPending } from "../../src/extension-slots";
import { emptyExtensionSlotsForTests, extensionSlot, registerExtension } from "../../src/extension-slots";
import * as extrasModule from "../../src/renderer/extras";
import * as classifyModule from "../../src/classify/extension";
import * as sourceChecksModule from "../../src/parser/source-checks";
import { parseDocumentText } from "../../src/parser/document-text";
import { toModel, denormalizeConfig, denormalizeLayers, denormalizeOptions, denormalizeSources } from "../../src/model";
import { PARITY_DOCUMENTS } from "../fixtures/parity";

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = join(HERE, "../..");
const REPO = join(PKG_ROOT, "../..");

const flush = async (turns = 5) => {
  for (let i = 0; i < turns; i++) await new Promise((r) => setTimeout(r, 0));
};

const POINTS = { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [0, 0] } }] };
const CONFIG = { center: [0, 0] as [number, number], zoom: 2, mapStyle: "https://example.com/style.json" };
const circle = (id: string, extra: Record<string, unknown> = {}) =>
  ({ id, type: "circle", source: { type: "geojson", data: POINTS }, ...extra }) as any;

function build(layers: any[], options: Record<string, unknown> = {}, onError = vi.fn()) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const renderer = new MapRenderer(container, CONFIG as never, layers, { ...options, onError } as never);
  return { renderer, map: renderer.getMap() as any, container, onError };
}

describe("extrasNeeds: what in a document uses the extras", () => {
  it("names each feature, and nothing for a plain map", () => {
    expect(extrasNeeds({ layers: [circle("a")], options: {} })).toEqual([]);
    expect(extrasNeeds({ layers: [circle("a")], options: { legend: { position: "top-left" } } })).toEqual(["legend:"]);
    expect(extrasNeeds({ layers: [circle("a", { legend: { label: "A", color: "red" } })], options: {} })).toEqual(["a legend"]);
    expect(extrasNeeds({ layers: [circle("a", { legend: { label: "A", color: "red" } })], options: { legend: false } })).toEqual([]);
    expect(extrasNeeds({ layers: [circle("a", { label: "A" })], options: {} })).toEqual(["a layer with label:"]);
    expect(extrasNeeds({ layers: [circle("a", { label: "A", toggleable: false })], options: {} })).toEqual([]);
    expect(extrasNeeds({ layers: [], options: { parameters: { k: { label: "K" } } } })).toEqual(["parameters:"]);
    expect(extrasNeeds({ layers: [], options: { controls: { navigation: true } } })).toEqual(["controls:"]);
    expect(extrasNeeds({ layers: [], options: { controls: { navigation: false } } })).toEqual([]);
    expect(extrasNeeds({ layers: [], options: { markers: [{ at: [0, 0] }] } })).toEqual(["markers:"]);
    expect(extrasNeeds({ layers: [], options: { markers: [] } })).toEqual([]);
    expect(extrasNeeds({ layers: [], options: { images: { pin: { url: "pin.png" } } } })).toEqual(["images:"]);
    // `light:` and `state:` alone are MapLibre setters the entry calls itself.
    expect(extrasNeeds({ layers: [], options: { light: { intensity: 0.5 }, state: { k: { default: 1 } } } })).toEqual([]);
    // A legend the host slots in (`legendElement`) is the host's: no builder needed (review P3.1).
    expect(extrasNeeds({ layers: [circle("a", { legend: { label: "A", color: "red" } })], options: { legend: {} } }, { legendSlot: true })).toEqual([]);
    // The attribution control is the entry's (review P1): `controls.attribution` alone needs nothing.
    expect(extrasNeeds({ layers: [], options: { controls: { attribution: { compact: true } } } })).toEqual([]);
    // `controls.parameters` places the params panel: it needs the extras only when the panel has content.
    expect(extrasNeeds({ layers: [], options: { controls: { parameters: { position: "bottom-right" } } } })).toEqual([]);
    expect(extrasNeeds({ layers: [], options: { controls: { parameters: { position: "bottom-right" } }, parameters: { k: { label: "K" } } } })).toEqual(["parameters:"]);
    // Hidden (`false`), the panel needs nothing.
    expect(extrasNeeds({ layers: [circle("a", { label: "A" })], options: { controls: { parameters: false }, parameters: { k: { label: "K" } } } })).toEqual([]);
    // 3D is the entry's (review P2-a): projection, sky and terrain apply at style load.
    expect(extrasNeeds({ layers: [], options: { terrain: { source: "dem" }, sky: {}, projection: { type: "globe" } } })).toEqual([]);
    expect(extrasNeededBy({ layers: [], options: { legend: {}, markers: [{}], controls: { scale: true } } })).toBe(
      "legend:, controls: and markers:"
    );
  });

  it("a parameter's seed is the value its control would write first: a range's midpoint on its steps, a toggle's false (review P3.2)", () => {
    expect(parameterSeed({ type: "range", min: 0, max: 10 })).toBe(5);
    expect(parameterSeed({ type: "range", min: 0, max: 10, step: 3 })).toBe(6);
    expect(parameterSeed({ type: "range", min: 0, max: 1, step: 0.1 })).toBe(0.5);
    expect(parameterSeed({ type: "range", min: 1, max: 4 })).toBe(3);
    expect(parameterSeed({ type: "range", min: 5, max: 1 })).toBe(5);
    expect(parameterSeed({ type: "range", min: 0 })).toBeUndefined();
    expect(parameterSeed({ type: "toggle" })).toBe(false);
    expect(parameterSeed({ type: "enum", values: [1, 2] })).toBeUndefined();
    expect(parameterSeed({ values: [1, 2] })).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// The corpus: the renderer never takes from the slot for a document the rules don't name.
// ---------------------------------------------------------------------------

/** Document files under `dir`, as tests/parser/extension-parity.test.ts collects them. */
function documentFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      if (name === "node_modules" || name === "dist" || name.startsWith(".")) continue;
      const path = join(d, name);
      if (statSync(path).isDirectory()) walk(path);
      else if ([".yaml", ".yml", ".toml"].includes(extname(name)) || (extname(name) === ".json" && /formats|configs/.test(d) && !/\.geo\.json$|geojson/i.test(name))) out.push(path);
    }
  };
  walk(dir);
  return out.sort();
}

const CORPUS = [
  ...PARITY_DOCUMENTS.map((d) => ({ id: d.id, text: d.text, fileName: undefined as string | undefined })),
  ...[
    join(REPO, "docs/public/configs"),
    join(REPO, "examples"),
    join(REPO, "packages/cli/test/fixtures"),
    join(REPO, "packages/astro/tests/fixtures/documents"),
    join(PKG_ROOT, "tests/fixtures"),
  ].flatMap((root) => documentFiles(root).map((file) => ({ id: relative(REPO, file), text: readFileSync(file, "utf8"), fileName: file as string | undefined }))),
];

/** The extras module behind a proxy that records what the renderer takes from it. */
function recordingExtras(taken: Set<string>): typeof extrasModule {
  return new Proxy(extrasModule, {
    get(target, key, receiver) {
      if (typeof key === "string") taken.add(key);
      return Reflect.get(target, key, receiver);
    },
  });
}

describe("every map document in the corpora: the renderer takes from the extras only when extrasNeededBy names the document", () => {
  afterEach(() => {
    registerExtension("extras", extrasModule);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("no feature silently missing: what the renderer used, the rule named (a superset)", async () => {
    // Offline: a corpus document's data `url:` (a live USGS feed…) is never
    // downloaded. Such a download used to land seconds later, in a later test.
    // And refused at once: a 404, which the data fetcher does not retry. A
    // network error it retries with backoff (1 s, 2 s, 4 s), so a destroyed
    // renderer's failed read ended ~7 s later, when its refreshing source
    // went on to ask for the `live` chunk, inside a later test's
    // `decoder.asked` once load slowed that test down (ml-9me7).
    vi.stubGlobal("fetch", () => Promise.resolve(new Response("offline in this test", { status: 404, statusText: "Not Found" })));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    let rendered = 0;
    let used = 0;
    let named = 0;
    const missed: string[] = [];
    for (const doc of CORPUS) {
      let block: unknown;
      try {
        const read = await parseDocumentText(doc.text, { kind: "any", ...(doc.fileName ? { signals: { fileName: doc.fileName } } : {}) });
        if (read.blockType !== "map" || !read.result.success) continue;
        block = read.result.data;
      } catch {
        continue;
      }
      let model;
      try {
        model = toModel(block as never);
      } catch {
        continue;
      }
      const layers = denormalizeLayers(model);
      const options = denormalizeOptions(model);
      const taken = new Set<string>();
      registerExtension("extras", recordingExtras(taken));
      const container = document.createElement("div");
      document.body.appendChild(container);
      let renderer: MapRenderer;
      try {
        renderer = new MapRenderer(container, denormalizeConfig(model), layers, { ...options, onError: () => undefined } as never, denormalizeSources(model));
      } catch {
        container.remove();
        continue;
      }
      rendered++;
      (renderer.getMap() as any).emit("load");
      await flush(3);
      const needed = extrasNeededBy({ layers, options: options as Record<string, unknown> });
      if (taken.size > 0) used++;
      if (needed) named++;
      if (taken.size > 0 && !needed) missed.push(`${doc.id}: took ${[...taken].join(", ")}`);
      renderer.destroy();
      container.remove();
    }
    // What the last documents' destroyed renderers still had in flight (a
    // refused read, then the `live` chunk asked for) settles here, not in
    // the next test.
    await flush(10);
    expect(missed).toEqual([]);
    // Not vacuous: many documents render, many use the extras, and the rule is not "every map".
    expect(rendered).toBeGreaterThan(150);
    expect(used).toBeGreaterThan(30);
    expect(named).toBeLessThan(rendered);
  }, 120_000);
});

// ---------------------------------------------------------------------------
// The renderer on the lazy path (the CDN entry: the slot empty at start).
// ---------------------------------------------------------------------------

describe("the renderer with the extras slot empty", () => {
  let slots: { restore(): void };
  beforeEach(() => {
    slots = emptyExtensionSlotsForTests();
    // classify and the source checks registered; only the extras lazy.
    registerExtension("classify", classifyModule);
    registerExtension("source-checks", sourceChecksModule);
    decoder.asked.length = 0;
    decoder.fail.clear();
    decoder.hold.clear();
    record.calls.length = 0;
    record.attributions.length = 0;
  });
  afterEach(() => {
    slots.restore();
    vi.restoreAllMocks();
  });

  it("a plain map asks for nothing and loads in the same turn as MapLibre's load", () => {
    const { renderer, map } = build([circle("a")]);
    const loaded = vi.fn();
    renderer.on("load", loaded);
    expect(decoder.asked).toEqual([]);
    map.emit("load");
    // Layers are added asynchronously, but the style-load step ran now (isMapLoaded).
    expect(renderer.isMapLoaded()).toBe(true);
    expect(decoder.asked).toEqual([]);
    renderer.destroy();
  });

  it("a map with a legend asks for the chunk when it is built, and draws the legend once it is here", async () => {
    const { renderer, map, container } = build([circle("a", { legend: { label: "Alpha", color: "#f00" } })], {
      legend: { position: "top-left", title: "Key" },
    });
    expect(decoder.asked).toEqual(["extras"]);
    map.emit("load");
    await flush();
    expect(extensionSlot("extras")).toBeDefined();
    expect(container.querySelector(".ml-map-legend")?.textContent).toContain("Alpha");
    renderer.destroy();
  });

  it("chunks/extras.js blocked: one notice naming what needed it and the file; the layers still load", async () => {
    decoder.fail.add("extras");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { renderer, map, container, onError } = build([circle("a")], {
      legend: { position: "top-left" },
      markers: [{ at: [0, 0] }],
    });
    const loaded = new Promise<void>((resolve) => renderer.on("load", () => resolve()));
    map.emit("load");
    await loaded;
    const notices = onError.mock.calls.filter((c) => c[2]?.kind === "extras");
    expect(notices).toHaveLength(1);
    expect(notices[0][1]).toBe(false);
    expect(notices[0][0].message).toContain("This map has legend: and markers:, and maplibre-yaml's code for that (chunks/extras.js) couldn't be downloaded");
    expect(notices[0][0].message).toContain("copy the whole dist/ folder");
    expect(container.querySelector(".ml-map-legend")).toBeNull();
    renderer.destroy();
  });

  it("an update that brings markers waits for the chunk; one that can't download it still applies, with the notice (review P2-b)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { renderer, map, onError } = build([circle("a")]);
    map.emit("load");
    await flush();
    expect(decoder.asked).toEqual([]);
    const doc = renderer.getDocument();
    decoder.fail.add("extras");
    const blocked = await renderer.update({ ...doc, options: { ...doc.options, markers: [{ at: [0, 0] }] as never }, layers: [...doc.layers, circle("b")] });
    expect(blocked.outcome).toBe("applied");
    expect(renderer.getDocument().layers.map((l) => l.id)).toEqual(["a", "b"]);
    const notices = onError.mock.calls.filter((c) => c[2]?.kind === "extras");
    expect(notices).toHaveLength(1);
    expect(notices[0][0].message).toContain("This map has markers:");
    // The map is not stuck: a later update applies, and once the file downloads its markers come.
    decoder.fail.clear();
    const next = renderer.getDocument();
    const applied = await renderer.update({ ...next, options: { ...next.options, markers: [{ at: [1, 1] }] as never } });
    expect(applied.outcome).toBe("applied");
    expect(extensionSlot("extras")).toBeDefined();
    renderer.destroy();
  });

  it("an update made while the chunk is still downloading waits for it, then applies (review P3.4)", async () => {
    let release!: () => void;
    decoder.hold.set("extras", new Promise<void>((resolve) => (release = resolve)));
    const { renderer, map, container } = build([circle("a")], { legend: { position: "top-left", items: [{ label: "Alpha", color: "#f00" }] } });
    const loaded = new Promise<void>((resolve) => renderer.on("load", () => resolve()));
    map.emit("load");
    await loaded;
    const doc = renderer.getDocument();
    let settled = false;
    const pending = renderer
      .update({ ...doc, options: { ...doc.options, markers: [{ at: [0, 0] }] as never } })
      .then((r) => ((settled = true), r));
    await flush();
    expect(settled).toBe(false);
    release();
    expect((await pending).outcome).toBe("applied");
    await flush();
    expect(container.querySelector(".ml-map-legend")?.textContent).toContain("Alpha");
    renderer.destroy();
  });

  it("controls.attribution never waits for the extras: added at style load, also when the chunk is blocked (review P1)", async () => {
    decoder.fail.add("extras");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { renderer, map } = build([circle("a")], { controls: { attribution: { compact: true, customAttribution: "Ours" }, navigation: true } });
    map.emit("load");
    // In the style-load step itself, before the chunk has settled.
    expect(record.attributions).toEqual([{ compact: true, customAttribution: "Ours" }]);
    await flush();
    expect(record.attributions).toHaveLength(1);
    renderer.destroy();
    // `controls.attribution` alone asks for no chunk at all.
    decoder.asked.length = 0;
    record.attributions.length = 0;
    const alone = build([circle("a")], { controls: { attribution: true } });
    alone.map.emit("load");
    expect(record.attributions).toHaveLength(1);
    expect(decoder.asked).toEqual([]);
    alone.renderer.destroy();
  });

  it("a legend map: the layers, isMapLoaded() and the load event don't wait for the chunk; the legend comes when it does (review P2-a)", async () => {
    let release!: () => void;
    decoder.hold.set("extras", new Promise<void>((resolve) => (release = resolve)));
    const { renderer, map, container } = build([circle("a")], { legend: { position: "top-left", items: [{ label: "Alpha", color: "#f00" }] } });
    const loaded = new Promise<void>((resolve) => renderer.on("load", () => resolve()));
    map.emit("load");
    expect(renderer.isMapLoaded()).toBe(true);
    await loaded;
    expect(record.calls.some(([m]) => m === "addLayer")).toBe(true);
    expect(container.querySelector(".ml-map-legend")).toBeNull();
    release();
    await flush();
    expect(container.querySelector(".ml-map-legend")?.textContent).toContain("Alpha");
    renderer.destroy();
  });

  it("projection: globe is applied at style load without the chunk; an images: map holds its layers until the chunk and its images (review P2-a)", async () => {
    let release!: () => void;
    decoder.hold.set("extras", new Promise<void>((resolve) => (release = resolve)));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const globe = build([circle("a")], { projection: { type: "globe" } });
    globe.map.emit("load");
    expect(record.calls.some(([m, args]) => m === "setProjection" && (args[0] as { type?: string })?.type === "globe")).toBe(true);
    expect(decoder.asked).toEqual([]);
    globe.renderer.destroy();
    record.calls.length = 0;
    // An image the loader refuses at once (unsafe scheme), so no network.
    const images = build([circle("a")], { images: { pin: "javascript:alert(1)" } });
    images.map.emit("load");
    await flush();
    expect(record.calls.some(([m]) => m === "addLayer")).toBe(false);
    release();
    await flush();
    expect(record.calls.some(([m]) => m === "addLayer")).toBe(true);
    images.renderer.destroy();
  });

  it("chromeReady(): at style load for a plain map; for a controls map once the chunk is in and the controls are added; also when the chunk is blocked or the map destroyed", async () => {
    const settledFlag = (p: Promise<void>) => {
      const s = { done: false };
      void p.then(() => (s.done = true));
      return s;
    };
    // A plain map: settled by the style-load step, no chunk asked for.
    const plain = build([circle("a")]);
    const plainReady = settledFlag(plain.renderer.chromeReady());
    await flush(1);
    expect(plainReady.done).toBe(false);
    plain.map.emit("load");
    await flush(1);
    expect(plainReady.done).toBe(true);
    expect(decoder.asked).toEqual([]);
    plain.renderer.destroy();

    // A navigation control: not until the chunk is in, and then it is on the map.
    let release!: () => void;
    decoder.hold.set("extras", new Promise<void>((resolve) => (release = resolve)));
    const nav = build([circle("a")], { controls: { navigation: true } });
    const navReady = settledFlag(nav.renderer.chromeReady());
    nav.map.emit("load");
    await flush();
    expect(navReady.done).toBe(false);
    // The credit is added at style load; the navigation control is not here yet.
    const controlsAtLoad = record.calls.filter(([m]) => m === "addControl").length;
    release();
    await nav.renderer.chromeReady();
    expect(record.calls.filter(([m]) => m === "addControl").length).toBeGreaterThan(controlsAtLoad);
    nav.renderer.destroy();

    // Blocked: resolves (never rejects), without the controls.
    emptyExtensionSlotsForTests();
    registerExtension("classify", classifyModule);
    registerExtension("source-checks", sourceChecksModule);
    decoder.hold.clear();
    decoder.fail.add("extras");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const blocked = build([circle("a")], { legend: { position: "top-left", items: [{ label: "A", color: "#f00" }] } });
    blocked.map.emit("load");
    await expect(blocked.renderer.chromeReady()).resolves.toBeUndefined();
    expect(blocked.container.querySelector(".ml-map-legend")).toBeNull();
    blocked.renderer.destroy();

    // Destroyed before the map loaded: settles rather than hanging.
    const gone = build([circle("a")], { controls: { navigation: true } });
    gone.renderer.destroy();
    await expect(gone.renderer.chromeReady()).resolves.toBeUndefined();
  });

  it("getLegendBuilder() on a map that loaded no extras starts the download and says how to wait; extrasReady() resolves once it is in (review P2-c)", async () => {
    const { renderer, map } = build([circle("a")]);
    map.emit("load");
    let thrown: unknown;
    try {
      renderer.getLegendBuilder();
    } catch (error) {
      thrown = error;
    }
    expect(isExtensionPending(thrown)).toBe(true);
    expect((thrown as Error).message).toContain("extrasReady()");
    expect(decoder.asked).toEqual(["extras"]);
    await renderer.extrasReady();
    expect(typeof renderer.getLegendBuilder().build).toBe("function");
    renderer.destroy();
  });

  it("a host-slotted legend (legendElement) asks for no chunk (review P3.1)", () => {
    const legendElement = document.createElement("div");
    const { renderer } = build([circle("a", { legend: { label: "A", color: "red" } })], { legend: { position: "top-left" }, legendElement });
    expect(decoder.asked).toEqual([]);
    renderer.destroy();
  });

  it("chunk blocked: parameters still get their seeds (filters never read null), and a declared image is not blamed on the document (review P3.2)", async () => {
    decoder.fail.add("extras");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { renderer, map } = build([circle("a")], {
      state: { k: {}, on: {} },
      parameters: { k: { type: "range", min: 0, max: 10 }, on: { type: "toggle" } },
      images: { pin: "https://example.com/pin.png" },
    });
    map.emit("load");
    const writes = record.calls.filter(([m]) => m === "setGlobalStateProperty").map(([, args]) => args);
    expect(writes).toContainEqual(["k", 5]);
    expect(writes).toContainEqual(["on", false]);
    expect(renderer.getState()).toMatchObject({ k: 5, on: false });
    await flush();
    map.emit("styleimagemissing", { id: "pin" });
    await flush();
    expect(warn.mock.calls.some((c) => String(c[0]).includes('"pin" but no images: entry'))).toBe(false);
    renderer.destroy();
  });
});
