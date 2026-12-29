/**
 * Write-once registration (ml-3mwb.7 U5, R1, KTD4).
 *
 * A definition without `backend:` applies to every layer type a backend
 * draws: at attach, the layer's type picks the backend (`Backend.layerTypes`).
 * A definition with `backend:` (deprecated) is pinned to that backend, as
 * before. An effect on a layer type no backend draws yet shows its static
 * layer with one warning naming the kind, and one on a type outside the
 * contract (background, MapLibre custom layers) says effects do not apply
 * there. With the layer's type, parse-time validation reports a pinned
 * effect on a type its backend does not draw as one warning, never an
 * error.
 *
 * The browser half (one definition drawn by all three backends on one page,
 * the built-ins and one effect per look applied unpinned) is
 * e2e/effects-contract.spec.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod/v3";
import type { Map as MapLibreMap } from "maplibre-gl";
import {
  EffectRegistry,
  attachEffects,
  backends,
  blueprint,
  createEffectsHost,
  tonalHatch,
  validateEffect,
} from "../src/index";
import { backendFor, LAYER_BACKENDS } from "../src/backends";
import { PENDING_LAYER_TYPES } from "../src/backends/shared/guard";
import { CONTRACT_KINDS } from "../src/contract-inputs-doc";
import type { Backend, BackendHandle, EffectDefinition } from "../src/contract";
import { resetWarnings } from "../src/log";

const FRAGMENT = "vec4 effect_color(EffectInput i) { return vec4(i.uv, 0.0, 1.0); }";

/** A definition with no backend: the write-once shape. */
const unpinned = (type: string, over: Partial<EffectDefinition<unknown>> = {}): EffectDefinition<unknown> =>
  ({
    type,
    params: z.object({ gain: z.number().default(1) }).strict(),
    fragment: FRAGMENT,
    fallback: (_p: unknown, layer: unknown) => layer,
    ...over,
  }) as EffectDefinition<unknown>;

/**
 * A map holding one layer of each type named, id `<type>-layer`. A
 * `3d-tiles` layer is what @maplibre-yaml/3d-tiles puts on the map: a
 * MapLibre custom layer whose implementation names the document's type.
 */
function mapOf(...types: string[]): MapLibreMap {
  const layers = new Map(
    types.map((type) => [
      `${type}-layer`,
      type === "3d-tiles" ? { id: `${type}-layer`, type: "custom", implementation: { layerType: "3d-tiles" } } : { id: `${type}-layer`, type },
    ])
  );
  return { getLayer: (id: string) => layers.get(id) } as unknown as MapLibreMap;
}

const handle = (): BackendHandle => ({ active: true, ready: () => Promise.resolve(), detach: vi.fn() });

/** Stand in for each built backend's attach (no GL here): record which backend drew which layer. */
function spyBackends() {
  const drawn: string[] = [];
  for (const backend of LAYER_BACKENDS) {
    vi.spyOn(backend, "attach").mockImplementation((ctx) => {
      drawn.push(`${backend.name}:${ctx.layerId}`);
      return handle();
    });
  }
  return drawn;
}

const UNBUILT = ["circle", "symbol", "heatmap", "raster", "hillshade"];

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  resetWarnings();
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const warnings = () => warn.mock.calls.map((c) => String(c[0]));

describe("registration without backend:", () => {
  it("registers, and the definition carries no backend", () => {
    const r = new EffectRegistry();
    r.register(unpinned("wo-plain"));
    expect(r.get("wo-plain")?.backend).toBeUndefined();
    expect(r.types()).toEqual(["wo-plain"]);
  });

  it("registering the same type twice still throws, pinned or not", () => {
    const r = new EffectRegistry();
    r.register(unpinned("wo-twice"));
    expect(() => r.register(unpinned("wo-twice"))).toThrow(/already registered/);
    expect(() => r.register(unpinned("wo-twice", { backend: backends.fills }))).toThrow(/already registered/);
  });

  it("the built-ins tonal-hatch and blueprint name no backend", () => {
    expect(tonalHatch.backend).toBeUndefined();
    expect(blueprint.backend).toBeUndefined();
  });
});

describe("the layer's type picks the backend", () => {
  it("backendFor: each built backend for the types it lists, none for the rest", () => {
    expect(backendFor("fill-extrusion")).toBe(backends.extrusions);
    expect(backendFor("fill")).toBe(backends.fills);
    expect(backendFor("line")).toBe(backends.lines);
    expect(backendFor("3d-tiles")).toBe(backends.tiles);
    for (const type of [...UNBUILT, "background", "custom", undefined]) expect(backendFor(type)).toBeUndefined();
    // the screen backend draws the whole frame, never a layer
    expect(LAYER_BACKENDS).not.toContain(backends.screen as unknown as Backend);
  });

  it("one definition on a fill-extrusion, a fill, a line and a 3D Tiles layer attaches through four backends", () => {
    const drawn = spyBackends();
    const r = new EffectRegistry();
    r.register(unpinned("wo-everywhere"));
    const fx = attachEffects(
      mapOf("fill-extrusion", "fill", "line", "3d-tiles"),
      ["fill-extrusion-layer", "fill-layer", "line-layer", "3d-tiles-layer"].map((layerId) => ({ layerId, effect: { type: "wo-everywhere" } })),
      {},
      r
    );
    expect(drawn).toEqual(["extrusions:fill-extrusion-layer", "fills:fill-layer", "lines:line-layer", "tiles:3d-tiles-layer"]);
    expect(fx.effects.map((e) => e.active)).toEqual([true, true, true, true]);
    expect(fx.effects.map((e) => e.backend)).toEqual(["extrusions", "fills", "lines", "tiles"]);
    // the same definition and params reached each backend
    for (const backend of LAYER_BACKENDS) {
      const ctx = vi.mocked(backend.attach).mock.calls[0]![0];
      expect(ctx.definition).toBe(r.get("wo-everywhere"));
      expect(ctx.params).toEqual({ gain: 1 });
    }
    expect(warnings()).toEqual([]);
  });

  it("a pinned definition (deprecated) attaches only through its own backend, whatever the layer", () => {
    const drawn = spyBackends();
    const r = new EffectRegistry();
    r.register(unpinned("wo-pinned", { backend: backends.extrusions }));
    attachEffects(
      mapOf("fill-extrusion", "fill"),
      [
        { layerId: "fill-extrusion-layer", effect: { type: "wo-pinned" } },
        // the extrusions backend's own probe declares this one absent, as before U5
        { layerId: "fill-layer", effect: { type: "wo-pinned" } },
      ],
      {},
      r
    );
    expect(drawn).toEqual(["extrusions:fill-extrusion-layer", "extrusions:fill-layer"]);
  });
});

describe("a layer type no backend draws yet", () => {
  for (const kind of UNBUILT) {
    it(`${kind}: the static layer, and one warning naming the kind (no bead id)`, () => {
      const drawn = spyBackends();
      const r = new EffectRegistry();
      r.register(unpinned("wo-pending"));
      const map = mapOf(kind);
      const fx = attachEffects(map, [{ layerId: `${kind}-layer`, effect: { type: "wo-pending" } }], {}, r);
      // the same effect attached again warns no more
      attachEffects(map, [{ layerId: `${kind}-layer`, effect: { type: "wo-pending" } }], {}, r);
      expect(drawn).toEqual([]);
      const [entry] = fx.effects;
      expect(entry!.active).toBe(false);
      expect(entry!.handle).toBeUndefined();
      expect(entry!.backend).toBeUndefined();
      expect(entry!.reason).toBe(`effects on ${kind} layers are not available yet`);
      expect(warnings()).toEqual([
        `[effects] wo-pending on "${kind}-layer" is not drawn (effects on ${kind} layers are not available yet); ` +
          "the static layer renders instead — its declared fallback.",
      ]);
      expect(warnings().join("\n")).not.toMatch(/\bml-[a-z0-9]/);
    });
  }

  it("the guard's pending layer types are the contract's pending kinds' layer types", () => {
    const pending = CONTRACT_KINDS.filter((k) => k.status === "pending" && k.layerType).map((k) => k.layerType);
    expect([...PENDING_LAYER_TYPES].sort()).toEqual([...new Set(pending)].sort());
    expect([...PENDING_LAYER_TYPES].sort()).toEqual([...UNBUILT].sort());
  });

  it("a layer that is not in the map: the static fallback with that reason", () => {
    const r = new EffectRegistry();
    r.register(unpinned("wo-missing"));
    const fx = attachEffects(mapOf(), [{ layerId: "nowhere", effect: { type: "wo-missing" } }], {}, r);
    expect(fx.effects[0]!.active).toBe(false);
    expect(fx.effects[0]!.reason).toBe('layer "nowhere" is not in the map');
    expect(warnings()).toHaveLength(1);
  });
});

describe("a layer type outside the contract", () => {
  // background, and MapLibre custom layers (core's flow and field layers
  // among them): no matrix cell covers them, so no "not available yet"
  for (const kind of ["custom", "background"]) {
    it(`${kind}: the static layer, and one warning that effects do not apply there`, () => {
      const drawn = spyBackends();
      const r = new EffectRegistry();
      r.register(unpinned("wo-outside"));
      const map = mapOf(kind);
      const fx = attachEffects(map, [{ layerId: `${kind}-layer`, effect: { type: "wo-outside" } }], {}, r);
      attachEffects(map, [{ layerId: `${kind}-layer`, effect: { type: "wo-outside" } }], {}, r);
      expect(drawn).toEqual([]);
      const [entry] = fx.effects;
      expect(entry!.active).toBe(false);
      expect(entry!.handle).toBeUndefined();
      expect(entry!.backend).toBeUndefined();
      expect(entry!.reason).toBe(`effects do not apply to ${kind} layers`);
      expect(warnings()).toEqual([
        `[effects] wo-outside on "${kind}-layer" is not drawn (effects do not apply to ${kind} layers); ` +
          "the static layer renders instead — its declared fallback.",
      ]);
      expect(warnings().join("\n")).not.toMatch(/not available|\bml-[a-z0-9]/);
    });
  }
});

describe("parse-time validation sees the layer's type", () => {
  const registry = () => {
    const r = new EffectRegistry();
    r.register(unpinned("wo-free"));
    r.register(unpinned("wo-lines", { backend: backends.lines }));
    return r;
  };

  it("a pinned effect on a type its backend does not draw: one issue of severity warning", () => {
    const issues = validateEffect({ type: "wo-lines" }, registry(), "fill");
    expect(issues).toEqual([
      {
        path: ["type"],
        severity: "warning",
        message:
          'Effect "wo-lines" draws only on line layers (its registration names backend: lines), ' +
          "so on this fill layer it is not drawn and the layer renders as its static fallback.",
      },
    ]);
  });

  it("no warning on the pinned backend's own type, for an unpinned effect on any type, or without a type", () => {
    const r = registry();
    expect(validateEffect({ type: "wo-lines" }, r, "line")).toEqual([]);
    expect(validateEffect({ type: "wo-lines" }, r)).toEqual([]); // an older core passes no type
    for (const type of ["fill-extrusion", "fill", "line", ...UNBUILT]) expect(validateEffect({ type: "wo-free" }, r, type)).toEqual([]);
  });

  it("errors are unchanged by the type, and come before the warning", () => {
    const issues = validateEffect({ type: "wo-lines", gain: "loud" }, registry(), "fill");
    expect(issues.map((i) => i.severity)).toEqual([undefined, "warning"]);
    expect(issues[0]!.path).toEqual(["gain"]);
  });

  it("the host passes the type core gives it", () => {
    const host = createEffectsHost(registry());
    expect(host.validate({ type: "wo-lines" }, "fill")).toHaveLength(1);
    expect(host.validate({ type: "wo-lines" })).toEqual([]);
  });
});
