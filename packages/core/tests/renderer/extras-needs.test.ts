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

const decoder = vi.hoisted(() => ({ fail: new Set<string>(), asked: [] as string[] }));
vi.mock("../../src/formats/decoders", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/formats/decoders")>();
  const { FormatError } = await import("../../src/formats/errors");
  return {
    ...actual,
    getDecoder: (name: string) => {
      decoder.asked.push(name);
      return decoder.fail.has(name)
        ? Promise.reject(new FormatError({ code: "chunk", format: name as never, url: `chunks/${name}.js`, detail: "offline" }))
        : actual.getDecoder(name as never);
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
    constructor(options: { container: HTMLElement }) {
      this.container = options.container;
      // Anything not stubbed below: a no-op that returns nothing.
      return new Proxy(this, {
        get: (target, key, receiver) => (key in target ? Reflect.get(target, key, receiver) : () => undefined),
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
    remove() {}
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
    AttributionControl: Ctor,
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
import { extrasNeededBy, extrasNeeds } from "../../src/renderer/extras-needs";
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
    expect(extrasNeeds({ layers: [], options: { terrain: { source: "dem" }, sky: {}, projection: { type: "globe" } } })).toEqual([
      "terrain:",
      "sky:",
      "projection:",
    ]);
    // `light:` and `state:` alone are MapLibre setters the entry calls itself.
    expect(extrasNeeds({ layers: [], options: { light: { intensity: 0.5 }, state: { k: { default: 1 } } } })).toEqual([]);
    expect(extrasNeededBy({ layers: [], options: { legend: {}, markers: [{}], controls: { scale: true } } })).toBe(
      "legend:, controls: and markers:"
    );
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
  });

  it("no feature silently missing: what the renderer used, the rule named (a superset)", async () => {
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

  it("an update that brings markers waits for the chunk; one that can't download it is refused (kind chunk)", async () => {
    const { renderer, map } = build([circle("a")]);
    map.emit("load");
    await flush();
    expect(decoder.asked).toEqual([]);
    const doc = renderer.getDocument();
    decoder.fail.add("extras");
    const refused = await renderer.update({ ...doc, options: { ...doc.options, markers: [{ at: [0, 0] }] as never } });
    expect(refused.outcome).toBe("rejected");
    expect(refused.errors?.[0]?.kind).toBe("chunk");
    expect(refused.errors?.[0]?.message).toContain("This map has markers:");
    decoder.fail.clear();
    const applied = await renderer.update({ ...doc, options: { ...doc.options, markers: [{ at: [0, 0] }] as never } });
    expect(applied.outcome).toBe("applied");
    expect(extensionSlot("extras")).toBeDefined();
    renderer.destroy();
  });
});
