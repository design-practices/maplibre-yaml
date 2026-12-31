/**
 * Effects registered after a map attached (ml-wyxo).
 *
 * The first `registerEffect()` installs the effects host, and core's
 * `<ml-map>` attaches a map that has already loaded right then — before a
 * look's other `registerEffect()` calls run. An effect whose type is not
 * registered yet waits for it: it attaches when the type registers, and only
 * a type still unknown after the task gets the worded "Unknown effect"
 * warning. The same holds for screen passes (a look registered before the
 * built-ins).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { z } from "zod/v3";
import type { Map as MapLibreMap } from "maplibre-gl";
import { registerEffect, attachEffects, getAttachedEffects, EffectRegistry, attachScene } from "../src/index";
import type { Backend, BackendHandle, EffectDefinition } from "../src/contract";
import { resetWarnings } from "../src/log";

/** Core's plugin slot (core's plugins.ts): where an <ml-map> waits for an effects plugin. */
const SLOT = Symbol.for("@maplibre-yaml/plugins");

/** A backend that attaches anything, and records what it attached. */
function fakeBackend() {
  const attached: string[] = [];
  const backend: Backend = {
    name: "fake",
    layerTypes: ["fill-extrusion", "line"],
    attach(ctx): BackendHandle {
      attached.push(`${ctx.layerId}:${ctx.definition.type}`);
      return { active: true, ready: () => Promise.resolve(), detach: vi.fn() };
    },
  };
  return { backend, attached };
}

function effect(type: string, backend: Backend, params = z.object({ gain: z.number().default(1) }).strict()): EffectDefinition<unknown> {
  return {
    type,
    backend,
    params,
    fragment: "vec4 effect_color(EffectInput i) { return vec4(1.0); }",
    fallback: (_p, layer) => layer,
  } as EffectDefinition<unknown>;
}

const task = () => new Promise((r) => setTimeout(r, 0));

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  resetWarnings();
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => warn.mockRestore());

describe("an effect registered after its map attached (ml-wyxo)", () => {
  it("a map already showing when the first registerEffect() installs the host attaches every effect the page registers", async () => {
    // core's side of the slot: an <ml-map> that has loaded and waits for a host
    const map = {} as MapLibreMap;
    const g = globalThis as unknown as Record<symbol, unknown>;
    let handle: ReturnType<typeof attachEffects> | undefined;
    type Entry = { impl: { attach: (m: MapLibreMap, l: unknown[]) => ReturnType<typeof attachEffects> } };
    g[SLOT] = {
      protocol: 1,
      kinds: new Map(),
      listeners: new Map([
        [
          "effects",
          new Set([
            (p: Entry) => {
              handle = p.impl.attach(map, [
                { layerId: "roads-glow", effect: { type: "wyxo-stream" } },
                { layerId: "buildings", effect: { type: "wyxo-look", gain: 2 } },
              ]);
            },
          ]),
        ],
      ]),
    };
    const { backend, attached } = fakeBackend();
    // a look registering its two effects, one after the other
    registerEffect(effect("wyxo-look", backend));
    registerEffect(effect("wyxo-stream", backend));

    expect(handle).toBeDefined();
    const now = getAttachedEffects(map).map((e) => ({ layerId: e.layerId, type: e.type, active: e.active, reason: e.reason }));
    expect(now).toEqual([
      { layerId: "roads-glow", type: "wyxo-stream", active: true, reason: undefined },
      { layerId: "buildings", type: "wyxo-look", active: true, reason: undefined },
    ]);
    expect(attached.sort()).toEqual(["buildings:wyxo-look", "roads-glow:wyxo-stream"]);
    await handle!.ready();
    await task();
    expect(warn).not.toHaveBeenCalled();
    delete g[SLOT];
  });

  it("an effect waiting for its type: inactive with the worded reason, then attached in place when the type registers", async () => {
    const registry = new EffectRegistry();
    const { backend, attached } = fakeBackend();
    registry.register(effect("known", backend));
    const map = {} as MapLibreMap;
    const fx = attachEffects(map, [{ layerId: "a", effect: { type: "later" } }], {}, registry);
    const [entry] = fx.effects;
    expect(entry!.active).toBe(false);
    expect(entry!.handle).toBeUndefined();
    expect(entry!.reason).toMatch(/Unknown effect "later"\. Registered effects: known\./);

    registry.register(effect("later", backend));
    expect(entry!.active).toBe(true);
    expect(entry!.handle).toBeDefined();
    expect(entry!.reason).toBeUndefined();
    expect(attached).toEqual(["a:later"]);
    expect(getAttachedEffects(map)).toEqual([entry]);
    await fx.ready();
    expect(warn).not.toHaveBeenCalled();
  });

  it("a type nothing registers within the task keeps the worded error, warned once; a later registration still attaches", async () => {
    const registry = new EffectRegistry();
    const { backend, attached } = fakeBackend();
    const map = {} as MapLibreMap;
    const fx = attachEffects(map, [{ layerId: "a", effect: { type: "crosshach" } }], {}, registry);
    expect(warn).not.toHaveBeenCalled(); // not yet: the page may register it in this task
    await fx.ready();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/effect on "a" is not drawn \(type: Unknown effect "crosshach"\. No effects are registered\.\)/);
    expect(fx.effects[0]!.active).toBe(false);

    registry.register(effect("crosshach", backend));
    expect(fx.effects[0]!.active).toBe(true);
    expect(attached).toEqual(["a:crosshach"]);
  });

  it("detached before its type registers: nothing attaches later", async () => {
    const registry = new EffectRegistry();
    const { backend, attached } = fakeBackend();
    const map = {} as MapLibreMap;
    const fx = attachEffects(map, [{ layerId: "a", effect: { type: "later" } }], {}, registry);
    fx.detach();
    registry.register(effect("later", backend));
    expect(attached).toEqual([]);
    expect(getAttachedEffects(map)).toEqual([]);
    await task();
    expect(warn).not.toHaveBeenCalled();
  });

  it("a type that registers with params the block does not satisfy: not drawn, with the params' error", () => {
    const registry = new EffectRegistry();
    const { backend, attached } = fakeBackend();
    const map = {} as MapLibreMap;
    const fx = attachEffects(map, [{ layerId: "a", effect: { type: "later", gain: "loud" } }], {}, registry);
    registry.register(effect("later", backend));
    expect(attached).toEqual([]);
    expect(fx.effects[0]!.active).toBe(false);
    expect(fx.effects[0]!.reason).toMatch(/later: Expected number/);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("a known type with invalid params still fails at once (no waiting)", () => {
    const registry = new EffectRegistry();
    const { backend } = fakeBackend();
    registry.register(effect("known", backend));
    const fx = attachEffects({} as MapLibreMap, [{ layerId: "a", effect: { type: "known", gain: "loud" } }], {}, registry);
    expect(fx.effects[0]!.reason).toMatch(/known: Expected number/);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("a screen pass registered after its scene attached (ml-wyxo)", () => {
  /** A map the screen backend reports as unsupported is enough to see which passes resolve. */
  const screenDef = (type: string) => ({
    type,
    backend: { kind: "screen" } as never,
    params: z.object({}).strict(),
    fragment: "vec4 effect_color(EffectInput i) { return i.color; }",
  });

  it("waits for the task, then warns once for a still-unknown pass; a pass that registers is no longer reported unknown", async () => {
    const registry = new EffectRegistry();
    const map = { getLayer: () => undefined, isStyleLoaded: () => true, on() {}, off() {}, once() {}, triggerRepaint() {} } as unknown as MapLibreMap;
    const scene = attachScene(map, { screen: [{ type: "late-bloom" }, { type: "never-pass" }] }, { registry });
    expect(warn).not.toHaveBeenCalled();
    registry.register(screenDef("late-bloom") as never);
    await scene.ready();
    await task();
    const unknown = warn.mock.calls.map((c) => String(c[0])).filter((m) => /Unknown screen effect/.test(m));
    expect(unknown).toHaveLength(1);
    expect(unknown[0]).toMatch(/"never-pass"/);
    scene.detach();
  });
});
