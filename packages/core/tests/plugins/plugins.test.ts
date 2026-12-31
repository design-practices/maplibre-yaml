/**
 * @file The plugin slot (RFC 2026-12-28-003 §3, §8; ml-0vdf.6)
 *
 * @description
 * One realm-global registry under `Symbol.for("@maplibre-yaml/plugins")`,
 * a list per kind, an integer protocol per kind that core checks, a
 * document-version range per registration, and the pre-slot keys read as a
 * fallback for one minor. The effects and tiles hooks are its kind-shaped
 * faces; the tests here drive both the slot and the faces. The slot's
 * words live in the `messages` chunk (plugin-messages.ts), so a message
 * lands a task after its condition: the tests wait one tick before reading
 * the console.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { registerPlugin, plugin, onPlugin, resetPluginsForTests, EFFECTS_PROTOCOL, TILES_PROTOCOL, PLUGINS_KEY, type Registered } from "../../src/plugins";
import { registerEffectsHost, getEffectsHost, onEffectsHost, resetEffectsHostForTests, type EffectsHost } from "../../src/effects-host";
import { getTilesHost, onTilesHost, registerTilesHost, type TilesHost } from "../../src/tiles-host";
import { YAMLParser } from "../../src/parser";

const SLOT = Symbol.for(PLUGINS_KEY);
const LEGACY_EFFECTS = Symbol.for("@maplibre-yaml/effects-host");
const LEGACY_TILES = Symbol.for("@maplibre-yaml/3d-tiles-host");

/** The slot object as another bundle (or a plugin that imports nothing from core) sees it. */
type RawSlot = {
  protocol: 1;
  kinds: Map<string, Registered[]>;
  listeners: Map<string, Set<(p: Registered) => void>>;
};
const raw = () => (globalThis as unknown as Record<symbol, RawSlot>)[SLOT]!;
const list = (kind: string) => raw().kinds.get(kind) ?? [];

/** The slot's wording arrives with the messages chunk, a task later. */
const tick = () => new Promise((r) => setTimeout(r, 0));

function fakeEffectsHost(types: string[] = ["tonal-hatch"]): EffectsHost {
  return {
    apiVersion: 1,
    types: () => types,
    validate: (effect) => (types.includes(effect.type) ? [] : [{ path: ["type"], message: `Unknown effect "${effect.type}"` }]),
    attach: () => ({ detach() {} }),
    lower: (_e, layer) => layer,
  };
}

const fakeTilesHost = (): TilesHost => ({ apiVersion: 1, addLayer: () => ({ remove() {} }) });

const entry = (over: Partial<Registered<EffectsHost>> = {}): Registered<EffectsHost> => ({
  kind: "effects",
  protocol: EFFECTS_PROTOCOL,
  name: "@maplibre-yaml/effects",
  version: "0.2.0",
  documentVersions: { min: 1, max: 2 },
  impl: fakeEffectsHost(),
  ...over,
});

const V1 = (effect = true) => `type: map
id: fx
config:
  center: [0, 0]
  zoom: 15
  mapStyle: "https://example.com/style.json"
sources:
  omt:
    type: vector
    tiles: ["https://example.com/{z}/{x}/{y}.pbf"]
layers:
  - id: buildings
    type: fill-extrusion
    source: omt
    source-layer: building
${effect ? "    effect:\n      type: tonal-hatch\n" : ""}`;

let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  resetPluginsForTests();
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  error = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  warn.mockRestore();
  error.mockRestore();
  resetPluginsForTests();
});

describe("the slot", () => {
  it("lives on globalThis with protocol 1, a list per kind and listeners per kind", () => {
    const e = entry();
    expect(registerPlugin(e)).toBe(true);
    const s = raw();
    expect(s.protocol).toBe(1);
    expect(s.kinds.get("effects")).toEqual([e]);
    expect(s.listeners).toBeInstanceOf(Map);
    expect(plugin("effects")).toBe(e);
    expect(plugin("tiles")).toBeUndefined();
  });

  it("two bundles on one page share it: a registration written through globalThis is read here, and a listener set there is called from here", () => {
    // Bundle B waits for effects by writing the slot's shape directly (as a
    // second copy of core, or a plugin that imports nothing from core, does).
    const seen: Registered[] = [];
    onPlugin("effects", (p) => seen.push(p)); // creates the object
    const s = raw();
    const fromB = vi.fn();
    s.listeners.get("effects")!.add(fromB);
    // Bundle B also registers through the raw object.
    const e = entry({ name: "bundle-b" });
    s.kinds.set("effects", [...(s.kinds.get("effects") ?? []), e]);
    for (const l of [...s.listeners.get("effects")!]) l(e);
    expect(plugin("effects")).toBe(e);
    expect(getEffectsHost()).toBe(e.impl);
    expect(seen).toEqual([e]);
    expect(fromB).toHaveBeenCalledWith(e);
    // And a registration from this bundle wakes B's listener for another kind.
    const fromB2 = vi.fn();
    s.listeners.set("tiles", new Set([fromB2]));
    const t: Registered<TilesHost> = { kind: "tiles", protocol: TILES_PROTOCOL, name: "t", version: "1", documentVersions: { min: 1 }, impl: fakeTilesHost() };
    registerPlugin(t);
    expect(fromB2).toHaveBeenCalledWith(t);
  });

  it("a slot object another bundle made first is joined, not replaced", () => {
    const g = globalThis as unknown as Record<symbol, unknown>;
    const made = { protocol: 1, kinds: new Map(), listeners: new Map() };
    g[SLOT] = made;
    registerPlugin(entry());
    expect(g[SLOT]).toBe(made);
    expect(plugin("effects")).toBeDefined();
  });

  it("onPlugin: immediate when registered, later when not, and the unsubscribe holds", () => {
    const late: Registered[] = [];
    const stop = onPlugin("effects", (p) => late.push(p));
    expect(late).toEqual([]);
    const stopped = vi.fn();
    onPlugin("effects", stopped)();
    const e = entry();
    registerPlugin(e);
    expect(late).toEqual([e]);
    expect(stopped).not.toHaveBeenCalled();
    stop();
    const now: Registered[] = [];
    onPlugin("effects", (p) => now.push(p));
    expect(now).toEqual([e]);
  });

  it("a listener that unsubscribes itself while being called (tiles-layers' late host) does not disturb the others", () => {
    const calls: string[] = [];
    const stopA = onPlugin("effects", () => {
      calls.push("a");
      stopA();
    });
    onPlugin("effects", () => calls.push("b"));
    registerPlugin(entry());
    expect(calls).toEqual(["a", "b"]);
    expect(raw().listeners.get("effects")!.size).toBe(1);
  });

  it("the same impl registered again refreshes its entry; a second, different plugin of a kind is kept, reported once, and the first stays in use", async () => {
    const host = fakeEffectsHost();
    const listener = vi.fn();
    onPlugin("effects", listener);
    registerPlugin(entry({ impl: host, version: "0.2.0" }));
    registerPlugin(entry({ impl: host, version: "0.2.1" }));
    expect(list("effects")).toHaveLength(1);
    expect(plugin("effects")!.version).toBe("0.2.1");
    expect(listener).toHaveBeenCalledTimes(1);
    const second = entry({ name: "other-effects" });
    expect(registerPlugin(second)).toBe(true);
    expect(list("effects")).toHaveLength(2);
    expect(plugin("effects")!.impl).toBe(host);
    expect(listener).toHaveBeenCalledTimes(1); // the plugin in use did not change
    registerPlugin(entry({ name: "third" }));
    await tick();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/a second effects plugin \(other-effects@0\.2\.0\) is not used: @maplibre-yaml\/effects@0\.2\.1 registered first/);
  });

  it("resetPluginsForTests forgets registrations, listeners and the once-messages", async () => {
    registerPlugin(entry());
    registerPlugin(entry({ name: "b" }));
    await tick();
    expect(warn).toHaveBeenCalledTimes(1);
    resetPluginsForTests();
    expect(plugin("effects")).toBeUndefined();
    registerPlugin(entry());
    registerPlugin(entry({ name: "b" }));
    await tick();
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

describe("protocol (RFC §3b)", () => {
  it("core declares protocol 1 for effects and tiles", () => {
    expect(EFFECTS_PROTOCOL).toBe(1);
    expect(TILES_PROTOCOL).toBe(1);
  });

  it("a protocol outside the accepted range is refused with one error naming both packages and both numbers, and validation proceeds as without a plugin", async () => {
    expect(registerPlugin(entry({ protocol: 2, version: "9.0.0" }))).toBe(false);
    expect(plugin("effects")).toBeUndefined();
    await tick();
    expect(error).toHaveBeenCalledTimes(1);
    const said = String(error.mock.calls[0]![0]);
    expect(said).toMatch(/@maplibre-yaml\/effects@9\.0\.0 speaks effects protocol 2/);
    expect(said).toMatch(/@maplibre-yaml\/core accepts 1 to 1/);
    expect(said).toMatch(/update @maplibre-yaml\/core/);
    // Said once, however often the plugin retries.
    registerPlugin(entry({ protocol: 2, version: "9.0.0" }));
    await tick();
    expect(error).toHaveBeenCalledTimes(1);
    // Today's fallback: the effect block is an open object and the document
    // carries the one "not loaded" warning.
    const result = YAMLParser.safeParseMapBlock(V1());
    expect(result.success, JSON.stringify(result.errors)).toBe(true);
    expect(result.warnings.filter((w) => /not loaded/.test(w.message))).toHaveLength(1);
    // An older plugin (below the range) names the plugin as the one to update.
    registerPlugin(entry({ protocol: 0, name: "old-effects", version: "0.0.1" }));
    await tick();
    expect(String(error.mock.calls[1]![0])).toMatch(/update old-effects/);
    expect(registerPlugin(entry({ protocol: 1.5 }))).toBe(false);
  });

  it("a kind core has no contract for is stored at any protocol", async () => {
    const e: Registered = { kind: "models", protocol: 7, name: "m", version: "1", documentVersions: { min: 1 }, impl: {} };
    expect(registerPlugin(e)).toBe(true);
    expect(plugin("models")).toBe(e);
    await tick();
    expect(error).not.toHaveBeenCalled();
  });
});

describe("document versions (RFC §8.3)", () => {
  it("a document outside the plugin's range sees no plugin, said once per version", async () => {
    const e = entry({ documentVersions: { min: 2 } });
    registerPlugin(e);
    expect(plugin("effects", 2)).toBe(e);
    expect(plugin("effects", 1)).toBeUndefined();
    expect(plugin("effects", 1)).toBeUndefined();
    await tick();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/@maplibre-yaml\/effects@0\.2\.0 understands document version 2 and later; this document is version 1: effects plugin not used/);
    expect(getEffectsHost(1)).toBeUndefined();
    expect(getEffectsHost(2)).toBe(e.impl);
    expect(getEffectsHost()).toBe(e.impl);
  });

  it("max bounds it too, and the range reads as one number when min equals max", async () => {
    registerPlugin(entry({ documentVersions: { min: 1, max: 1 } }));
    expect(plugin("effects", 2)).toBeUndefined();
    await tick();
    expect(String(warn.mock.calls[0]![0])).toMatch(/understands document version 1;/);
    expect(plugin("effects", 1)).toBeDefined();
    resetPluginsForTests();
    registerPlugin(entry({ documentVersions: { min: 1, max: 2 } }));
    expect(plugin("effects", 3)).toBeUndefined();
    await tick();
    expect(String(warn.mock.calls[1]![0])).toMatch(/understands document version 1 to 2;/);
  });

  it("the parser's effect checks read the host for the document's version: a plugin for v2 only does not check a v1 layer's effect", async () => {
    const validate = vi.fn(() => [{ path: ["type"], message: "pinned backend does not draw fill-extrusion", severity: "warning" as const }]);
    registerPlugin(entry({ documentVersions: { min: 2 }, impl: { ...fakeEffectsHost(), validate } }));
    const result = YAMLParser.safeParseMapBlock(V1());
    expect(result.success, JSON.stringify(result.errors)).toBe(true);
    // The warning walker found no host for version 1; the schema refine (which has no version) still ran.
    expect(result.warnings.some((w) => /pinned backend/.test(w.message))).toBe(false);
    await tick();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/document version 2 and later/);
  });
});

describe("the effects and tiles faces", () => {
  it("registerEffectsHost / getEffectsHost / onEffectsHost are the slot's effects kind", () => {
    const seen: EffectsHost[] = [];
    onEffectsHost((h) => seen.push(h));
    const host = fakeEffectsHost();
    registerEffectsHost(host);
    expect(getEffectsHost()).toBe(host);
    expect(seen).toEqual([host]);
    const p = plugin<EffectsHost>("effects")!;
    expect(p.kind).toBe("effects");
    expect(p.protocol).toBe(1);
    expect(p.impl).toBe(host);
    expect(p.name).toBe("@maplibre-yaml/effects");
  });

  it("registerTilesHost / getTilesHost / onTilesHost are the slot's tiles kind, apart from effects", async () => {
    const seen: TilesHost[] = [];
    onTilesHost((h) => seen.push(h));
    const host = fakeTilesHost();
    registerTilesHost(host);
    expect(getTilesHost()).toBe(host);
    expect(seen).toEqual([host]);
    expect(plugin("tiles")!.impl).toBe(host);
    expect(getEffectsHost()).toBeUndefined();
    const second = fakeTilesHost();
    registerTilesHost(second);
    expect(getTilesHost()).toBe(host);
    await tick();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/second tiles plugin/);
  });
});

describe("the pre-slot keys (one-minor fallback)", () => {
  type Legacy<H> = { host?: H; listeners: Set<(h: H) => void> };
  const legacy = <H>(key: symbol) => (globalThis as unknown as Record<symbol, Legacy<H> | undefined>)[key];

  /** What an effects package from 0.12 does on install. */
  function oldEffectsInstall(host: EffectsHost) {
    const g = globalThis as unknown as Record<symbol, Legacy<EffectsHost> | undefined>;
    let slot = g[LEGACY_EFFECTS];
    if (!slot) {
      slot = { listeners: new Set() };
      g[LEGACY_EFFECTS] = slot;
    }
    slot.host = host;
    for (const l of [...slot.listeners]) l(host);
  }

  it("a host already under the old effects key is adopted when nothing is in the slot", () => {
    const host = fakeEffectsHost();
    oldEffectsInstall(host);
    expect(getEffectsHost()).toBe(host);
    const p = plugin<EffectsHost>("effects")!;
    expect(p.protocol).toBe(1);
    expect(p.name).toBe("@maplibre-yaml/effects");
    expect(p.version).toBe("pre-0.13");
    expect(p.documentVersions).toEqual({ min: 1 });
    // Validation runs through the adopted host.
    const result = YAMLParser.safeParseMapBlock(V1());
    expect(result.success).toBe(true);
    expect(result.warnings.filter((w) => /not loaded/.test(w.message))).toHaveLength(0);
  });

  it("a host that arrives under the old key after a subscriber waited is adopted and the subscriber called", () => {
    const seen: EffectsHost[] = [];
    onEffectsHost((h) => seen.push(h));
    expect(getEffectsHost()).toBeUndefined();
    const host = fakeEffectsHost();
    oldEffectsInstall(host);
    expect(seen).toEqual([host]);
    expect(getEffectsHost()).toBe(host);
  });

  it("the slot wins over the old key, and the same host under both keys is one registration", async () => {
    const inSlot = fakeEffectsHost();
    registerEffectsHost(inSlot);
    oldEffectsInstall(fakeEffectsHost());
    expect(getEffectsHost()).toBe(inSlot);
    expect(list("effects")).toHaveLength(1);
    await tick();
    expect(warn).not.toHaveBeenCalled();
    oldEffectsInstall(inSlot);
    expect(list("effects")).toHaveLength(1);
  });

  it("the old tiles key is adopted the same way, now or later", () => {
    const g = globalThis as unknown as Record<symbol, Legacy<TilesHost> | undefined>;
    const seen: TilesHost[] = [];
    onTilesHost((h) => seen.push(h));
    const host = fakeTilesHost();
    // As examples/verification/3d-tiles/core.html registers its stub host.
    const s = (g[LEGACY_TILES] ??= { listeners: new Set() });
    s.host = host;
    for (const l of [...s.listeners]) l(host);
    expect(seen).toEqual([host]);
    expect(getTilesHost()).toBe(host);
    expect(plugin("tiles")!.name).toBe("@maplibre-yaml/3d-tiles");
  });

  it("the reset seams empty the old keys too", () => {
    oldEffectsInstall(fakeEffectsHost());
    resetEffectsHostForTests();
    expect(legacy<EffectsHost>(LEGACY_EFFECTS)!.host).toBeUndefined();
    expect(getEffectsHost()).toBeUndefined();
  });
});
