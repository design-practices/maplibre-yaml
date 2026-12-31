/**
 * @file `<ml-map>` auto-attaches registered effects (U13′, experimental)
 *
 * @description
 * Core never imports @maplibre-yaml/effects; the element reads the effects
 * host hook. These pin the lifecycle: attach after the document loads,
 * re-attach from the next document when an update touches an effect layer
 * (live documents, KTD6b), detach and attach to the new map across a basemap
 * rebuild (KTD8), detach on the error card and on removal, late host
 * registration still attaches, and a document without `effect:` never
 * touches the hook.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

vi.mock("maplibre-gl", () => ({ default: {}, Map: vi.fn(), Popup: vi.fn() }));

/** Renderers the mock created, with their captured `on()` handlers. */
const renderers: Array<{
  handlers: Record<string, Array<() => void>>;
  map: object;
  destroyed: boolean;
  options: any;
  update: ReturnType<typeof vi.fn>;
}> = [];

const SUMMARY = { added: [], removed: [], moved: [], replaced: [], propertiesSet: [], sourcesReplaced: [], cameraMoved: false, rebuild: false, failures: [] };

vi.mock("../../src/renderer/map-renderer", () => ({
  MapRenderer: vi.fn().mockImplementation((_container, config, layers, options, sources) => {
    const r = {
      handlers: {} as Record<string, Array<() => void>>,
      map: {
        id: renderers.length,
        getCenter: () => ({ lng: 0, lat: 0 }),
        getZoom: () => 15,
        getBearing: () => 0,
        getPitch: () => 0,
        jumpTo: vi.fn(),
        resize: vi.fn(),
      },
      destroyed: false,
      config,
      layers,
      options,
      getMap() {
        return r.destroyed ? null : r.map;
      },
      on(event: string, cb: () => void) {
        (r.handlers[event] ??= []).push(cb);
      },
      destroy() {
        r.destroyed = true;
      },
      isMapLoaded: () => true,
      getDocument: () => ({ config: r.config, layers: r.layers, sources: sources ?? {}, options: r.options }),
      // An update that changed an effect block asks the host to re-attach (KTD6b), as the engine does.
      update: vi.fn(async (next: any) => {
        r.config = next.config;
        r.layers = next.layers;
        options.onReattachEffects?.();
        return { outcome: "applied", summary: SUMMARY };
      }),
      pause: vi.fn(),
      rebuildSeed: () => ({ initialState: {}, initialVisibility: {} }),
      mountHostChrome: vi.fn(),
      failedSources: () => new Set<string>(),
      // The real method, over the options this renderer was built with (ml-vhbt).
      refuseUrl(url: string) {
        return realRefuseUrl!.call(r, url);
      },
    };
    renderers.push(r);
    return r;
  }),
}));

let realRefuseUrl: ((url: string) => Error | undefined) | undefined;

import { MLMap } from "../../src/components/ml-map";
import {
  registerEffectsHost,
  resetEffectsHostForTests,
  type EffectsHost,
} from "../../src/effects-host";
import { registerPlugin } from "../../src/plugins";

const DOC = (effect: boolean) =>
  JSON.stringify({
    type: "map",
    id: "fx",
    config: { mapStyle: "https://example.com/style.json", center: [0, 0], zoom: 15 },
    sources: { omt: { type: "vector", tiles: ["https://example.com/{z}/{x}/{y}.pbf"] } },
    layers: [
      {
        id: "buildings",
        type: "fill-extrusion",
        source: "omt",
        "source-layer": "building",
        paint: { "fill-extrusion-height": 10 },
        ...(effect ? { effect: { type: "tonal-hatch", gain: 0.5 } } : {}),
      },
    ],
  });

function spyHost() {
  const calls = { attach: [] as unknown[][], detach: 0 };
  const host: EffectsHost = {
    apiVersion: 1,
    types: () => ["tonal-hatch"],
    validate: () => [],
    attach(map, layers, options) {
      calls.attach.push([map, layers, options]);
      return { detach: () => void calls.detach++ };
    },
    lower: (_e, l) => l,
  };
  return { host, calls };
}

const fireLoad = (i: number) => renderers[i]!.handlers["load"]?.forEach((cb) => cb());

async function mount(effect: boolean): Promise<MLMap> {
  const el = document.createElement("ml-map") as MLMap;
  el.setAttribute("config", DOC(effect));
  document.body.appendChild(el);
  await new Promise((r) => setTimeout(r, 0));
  return el;
}

describe("<ml-map> effects auto-attach", () => {
  beforeEach(async () => {
    const actual = await vi.importActual<typeof import("../../src/renderer/map-renderer")>("../../src/renderer/map-renderer");
    realRefuseUrl = actual.MapRenderer.prototype.refuseUrl;
    document.body.innerHTML = "";
    renderers.length = 0;
    if (!customElements.get("ml-map")) customElements.define("ml-map", MLMap);
  });
  afterEach(() => {
    resetEffectsHostForTests();
  });

  it("attaches after the document loads, with the effect layers, and detaches on removal", async () => {
    const { host, calls } = spyHost();
    registerEffectsHost(host);
    const el = await mount(true);
    expect(calls.attach).toHaveLength(0); // not before load
    fireLoad(0);
    expect(calls.attach).toHaveLength(1);
    expect(calls.attach[0]![0]).toBe(renderers[0]!.map);
    expect(calls.attach[0]![1]).toEqual([
      { layerId: "buildings", effect: { type: "tonal-hatch", gain: 0.5 } },
    ]);
    el.remove();
    expect(calls.detach).toBe(1);
  });

  it("passes the renderer's allowedOrigins check to the host, read per URL (ml-vhbt)", async () => {
    const { host, calls } = spyHost();
    registerEffectsHost(host);
    await mount(true);
    fireLoad(0);
    const { refuseUrl } = calls.attach[0]![2] as { refuseUrl: (url: string) => Error | undefined };
    const texture = "https://refused.example/atlas.png";
    // No allowedOrigins: every URL is allowed (behaviour unchanged).
    expect(refuseUrl(texture)).toBeUndefined();
    // The renderer's policy, read when a URL is asked about, not when the
    // effects attached: a live policy (<ml-map allowed-origins>) applies.
    renderers[0]!.options.capabilities = { trust: "untrusted", allowedOrigins: ["https://tiles.example.com"] };
    expect(refuseUrl(texture)?.message).toBe(
      "`https://refused.example/atlas.png` wasn't requested: its origin, https://refused.example, isn't in the page's allowed origins (`allowed-origins` on <ml-map>, `allowedOrigins` on the Astro components)."
    );
    expect(refuseUrl("https://tiles.example.com/atlas.png")).toBeUndefined();
  });

  it("an update that changes an effect block re-attaches on the same map, from the next document (KTD6b)", async () => {
    const { host, calls } = spyHost();
    registerEffectsHost(host);
    const el = await mount(true);
    fireLoad(0);
    el.setAttribute("config", DOC(true).replace('"gain":0.5', '"gain":0.6'));
    await new Promise((r) => setTimeout(r, 10));
    expect(renderers).toHaveLength(1);
    expect(renderers[0]!.update).toHaveBeenCalledTimes(1);
    expect(calls.detach).toBe(1);
    expect(calls.attach).toHaveLength(2);
    expect(calls.attach[1]![0]).toBe(renderers[0]!.map);
    // The re-attach reads the NEXT document's effect refs, not the first one's.
    expect(calls.attach[1]![1]).toEqual([{ layerId: "buildings", effect: { type: "tonal-hatch", gain: 0.6 } }]);
  });

  it("a basemap change rebuilds: detaches from the old map once it is replaced, then attaches to the new one (KTD8)", async () => {
    const { host, calls } = spyHost();
    registerEffectsHost(host);
    const el = await mount(true);
    fireLoad(0);
    el.setAttribute("config", DOC(true).replace("style.json", "other.json"));
    expect(renderers).toHaveLength(2);
    // The old map still shows (and keeps its effects) until the new one loads.
    expect(calls.detach).toBe(0);
    fireLoad(1);
    expect(calls.detach).toBe(1);
    expect(renderers[0]!.destroyed).toBe(true);
    expect(calls.attach).toHaveLength(2);
    expect(calls.attach[1]![0]).toBe(renderers[1]!.map);
  });

  it("an invalid document keeps the map and its effects (live documents, R2)", async () => {
    const { host, calls } = spyHost();
    registerEffectsHost(host);
    const el = await mount(true);
    fireLoad(0);
    expect(calls.attach).toHaveLength(1);
    (el as unknown as { applyValidatedConfig(c: unknown): void }).applyValidatedConfig({ type: "map" });
    expect(el.querySelector(".ml-map-error")).toBeNull();
    expect(calls.detach).toBe(0);
    expect(renderers[0]!.destroyed).toBe(false);
  });

  it("an error card detaches effects too (every teardown path goes through teardownRenderer)", async () => {
    const { host, calls } = spyHost();
    registerEffectsHost(host);
    const el = await mount(true);
    fireLoad(0);
    expect(calls.attach).toHaveLength(1);
    // A map whose worker cannot start is replaced by the error card (ml-aot.2).
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    renderers[0]!.options.onError(new Error("Worker failed to load maplibre-gl 6"), false);
    await new Promise((r) => setTimeout(r, 10));
    err.mockRestore();
    expect(el.querySelector(".ml-map-error")).not.toBeNull();
    expect(calls.detach).toBe(1);
    expect(renderers[0]!.destroyed).toBe(true);
  });

  it("a host registered after load still attaches; without one the layers stay static and it says so once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const el = await mount(true);
    fireLoad(0);
    expect(warn.mock.calls.some((c) => /@maplibre-yaml\/effects is not loaded/.test(String(c[0])))).toBe(true);
    const { host, calls } = spyHost();
    registerEffectsHost(host);
    expect(calls.attach).toHaveLength(1);
    el.remove();
    expect(calls.detach).toBe(1);
    warn.mockRestore();
  });

  it("a host registered through the plugin slot by another bundle after load still attaches (RFC 2026-12-28-003 §3)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const el = await mount(true);
    fireLoad(0);
    const { host, calls } = spyHost();
    // The effects package writes the slot's shape directly; it imports nothing from core.
    type RawSlot = { kinds: Map<string, unknown[]>; listeners: Map<string, Set<(p: unknown) => void>> };
    const slot = (globalThis as unknown as Record<symbol, RawSlot>)[Symbol.for("@maplibre-yaml/plugins")]!;
    const entry = { kind: "effects", protocol: 1, name: "@maplibre-yaml/effects", version: "0.3.0", documentVersions: { min: 1, max: 2 }, impl: host };
    slot.kinds.set("effects", [entry]);
    for (const l of [...(slot.listeners.get("effects") ?? [])]) l(entry);
    expect(calls.attach).toHaveLength(1);
    el.remove();
    expect(calls.detach).toBe(1);
    warn.mockRestore();
  });

  it("a host registered under the pre-slot key (an effects package from 0.12) after load still attaches, for one minor", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const el = await mount(true);
    fireLoad(0);
    const { host, calls } = spyHost();
    type Legacy = { host?: unknown; listeners: Set<(h: unknown) => void> };
    const g = globalThis as unknown as Record<symbol, Legacy | undefined>;
    const legacy = (g[Symbol.for("@maplibre-yaml/effects-host")] ??= { listeners: new Set() });
    legacy.host = host;
    for (const l of [...legacy.listeners]) l(host);
    expect(calls.attach).toHaveLength(1);
    el.remove();
    expect(calls.detach).toBe(1);
    warn.mockRestore();
  });

  it("a plugin that does not understand the document's version is absent for it: nothing attaches, the slot says why once, and the 'not loaded' hint is not given", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { host, calls } = spyHost();
    registerPlugin({ kind: "effects", protocol: 1, name: "@maplibre-yaml/effects", version: "9.0.0", documentVersions: { min: 2 }, impl: host });
    const el = await mount(true); // a v1 document
    fireLoad(0);
    expect(calls.attach).toHaveLength(0);
    await new Promise((r) => setTimeout(r, 0)); // the slot's words come with the messages chunk
    const said = warn.mock.calls.map((c) => String(c[0]));
    expect(said.filter((m) => /understands document version 2 and later/.test(m))).toHaveLength(1);
    expect(said.some((m) => /@maplibre-yaml\/effects is not loaded/.test(m))).toBe(false);
    el.remove();
    expect(calls.detach).toBe(0);
    warn.mockRestore();
  });

  describe("runtime.lighting (ml-3mwb U7)", () => {
    const LIT = (effect: boolean) => {
      const doc = JSON.parse(DOC(effect));
      doc.lighting = { shadows: { opacity: 0.4 } };
      return JSON.stringify(doc);
    };
    async function mountLit(effect: boolean): Promise<MLMap> {
      const el = document.createElement("ml-map") as MLMap;
      el.setAttribute("config", LIT(effect));
      document.body.appendChild(el);
      await new Promise((r) => setTimeout(r, 0));
      return el;
    }
    function sceneHost() {
      const spy = spyHost();
      const scenes: unknown[][] = [];
      let sceneDetach = 0;
      const host: EffectsHost = {
        ...spy.host,
        attachScene(map, scene) {
          scenes.push([map, scene]);
          return { detach: () => void sceneDetach++ };
        },
      };
      return { host, calls: spy.calls, scenes, sceneDetaches: () => sceneDetach };
    }

    it("attaches the scene after the effects, with the lighting block, and detaches both on removal", async () => {
      const { host, calls, scenes, sceneDetaches } = sceneHost();
      registerEffectsHost(host);
      const el = await mountLit(true);
      fireLoad(0);
      expect(calls.attach).toHaveLength(1);
      expect(scenes).toEqual([[renderers[0]!.map, { lighting: { shadows: { opacity: 0.4 } } }]]);
      el.remove();
      expect(calls.detach).toBe(1);
      expect(sceneDetaches()).toBe(1);
    });

    it("a document with lighting and no effect: layers still reaches the host (shadow-only casters)", async () => {
      const { host, calls, scenes } = sceneHost();
      registerEffectsHost(host);
      await mountLit(false);
      fireLoad(0);
      expect(calls.attach).toHaveLength(0);
      expect(scenes).toHaveLength(1);
    });

    it("lighting and screen together reach the host as one scene (U7 + U8)", async () => {
      const { host, scenes, sceneDetaches } = sceneHost();
      registerEffectsHost(host);
      const el = document.createElement("ml-map") as MLMap;
      el.setAttribute("config", JSON.stringify({ ...JSON.parse(LIT(true)), screen: [{ type: "bloom" }] }));
      document.body.appendChild(el);
      await new Promise((r) => setTimeout(r, 0));
      fireLoad(0);
      expect(scenes).toEqual([
        [renderers[0]!.map, { lighting: { shadows: { opacity: 0.4 } }, screen: [{ type: "bloom" }] }],
      ]);
      el.remove();
      expect(sceneDetaches()).toBe(1);
    });

    it("an older host without attachScene: effects attach and one warning names the version", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const { host, calls } = spyHost();
      registerEffectsHost(host);
      await mountLit(true);
      fireLoad(0);
      expect(calls.attach).toHaveLength(1);
      const lines = warn.mock.calls.map((c) => String(c[0])).filter((l) => /runtime\.lighting/.test(l));
      expect(lines).toEqual([
        "[maplibre-yaml] runtime.lighting needs @maplibre-yaml/effects ≥ 0.2",
      ]);
      warn.mockRestore();
    });
  });

  it("a document without effect: never reaches the hook", async () => {
    const { host, calls } = spyHost();
    registerEffectsHost(host);
    await mount(false);
    fireLoad(0);
    expect(calls.attach).toHaveLength(0);
    expect(renderers[0]!.handlers["load"]?.length ?? 0).toBeLessThanOrEqual(1);
  });

  describe("screen passes (ml-3mwb U8, KTD15)", () => {
    const SCREEN_DOC = (screen: unknown[]) => JSON.stringify({ ...JSON.parse(DOC(false)), screen });

    function sceneHost(withScene = true) {
      const { host, calls } = spyHost();
      const scene = { attach: [] as unknown[][], detach: 0 };
      if (withScene) {
        host.attachScene = (map, s) => {
          scene.attach.push([map, s]);
          return { detach: () => void scene.detach++ };
        };
        host.validateScene = () => [];
      }
      return { host, calls, scene };
    }

    async function mountScreen(screen: unknown[]): Promise<MLMap> {
      const el = document.createElement("ml-map") as MLMap;
      el.setAttribute("config", SCREEN_DOC(screen));
      document.body.appendChild(el);
      await new Promise((r) => setTimeout(r, 0));
      return el;
    }

    it("a document with only screen: attaches the scene after load (no layer attach), detaches on removal", async () => {
      const { host, calls, scene } = sceneHost();
      registerEffectsHost(host);
      const el = await mountScreen([{ type: "bloom" }, { type: "grain", before: "buildings" }]);
      expect(scene.attach).toHaveLength(0);
      fireLoad(0);
      expect(calls.attach).toHaveLength(0);
      expect(scene.attach).toHaveLength(1);
      expect(scene.attach[0]![0]).toBe(renderers[0]!.map);
      expect(scene.attach[0]![1]).toEqual({ screen: [{ type: "bloom" }, { type: "grain", before: "buildings" }] });
      el.remove();
      expect(scene.detach).toBe(1);
    });

    it("an update that changes only the screen passes re-attaches from the next document", async () => {
      const { host, scene } = sceneHost();
      registerEffectsHost(host);
      const el = await mountScreen([{ type: "bloom" }]);
      fireLoad(0);
      // the mock renderer re-attaches on every update, as the engine does when "screen" changed
      el.setAttribute("config", SCREEN_DOC([{ type: "bloom", intensity: 2 }]));
      await new Promise((r) => setTimeout(r, 10));
      expect(scene.detach).toBe(1);
      expect(scene.attach).toHaveLength(2);
      expect(scene.attach[1]![1]).toEqual({ screen: [{ type: "bloom", intensity: 2 }] });
    });

    it("a host without attachScene (older effects) warns once and draws the map", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const { host } = sceneHost(false);
      registerEffectsHost(host);
      await mountScreen([{ type: "bloom" }]);
      fireLoad(0);
      expect(warn.mock.calls.filter((c) => /screen passes need @maplibre-yaml\/effects 0\.2\+/.test(String(c[0])))).toHaveLength(1);
      warn.mockRestore();
    });

    it("without a host the note names only what the document has (layer effects, screen passes, or both)", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const note = () => {
        const lines = warn.mock.calls.map((c) => String(c[0])).filter((l) => /@maplibre-yaml\/effects is not loaded/.test(l));
        warn.mockClear();
        expect(lines).toHaveLength(1);
        return lines[0]!;
      };
      // layer effects only
      let el = document.createElement("ml-map") as MLMap;
      el.setAttribute("config", DOC(true));
      document.body.appendChild(el);
      await new Promise((r) => setTimeout(r, 0));
      fireLoad(renderers.length - 1);
      const layersOnly = note();
      expect(layersOnly).toMatch(/1 layer effect \(tonal-hatch\) renders as its static fallback/);
      expect(layersOnly).not.toMatch(/screen/);
      el.remove();
      // screen passes only
      el = await mountScreen([{ type: "vignette" }, { type: "grain" }]);
      fireLoad(renderers.length - 1);
      const screenOnly = note();
      expect(screenOnly).toMatch(/: the screen passes \(vignette, grain\) are not drawn\. /);
      expect(screenOnly).not.toMatch(/layer effect|static fallback/);
      el.remove();
      // both
      el = document.createElement("ml-map") as MLMap;
      el.setAttribute("config", JSON.stringify({ ...JSON.parse(DOC(true)), screen: [{ type: "bloom" }] }));
      document.body.appendChild(el);
      await new Promise((r) => setTimeout(r, 0));
      fireLoad(renderers.length - 1);
      const both = note();
      expect(both).toMatch(/1 layer effect \(tonal-hatch\) renders as its static fallback and the screen pass \(bloom\) is not drawn/);
      el.remove();
      warn.mockRestore();
    });

    it("without a host it says the passes are not drawn, and attaches once one registers", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      await mountScreen([{ type: "vignette" }]);
      fireLoad(0);
      expect(warn.mock.calls.some((c) => /declares effects \(vignette\) but @maplibre-yaml\/effects is not loaded/.test(String(c[0])))).toBe(true);
      const { host, scene } = sceneHost();
      registerEffectsHost(host);
      expect(scene.attach).toHaveLength(1);
      warn.mockRestore();
    });
  });
});
