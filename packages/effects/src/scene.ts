/**
 * @file Scene-scoped effects: a document's `runtime.lighting` (ground shadows) and `runtime.screen` (full-frame passes) on a live map
 * @module @maplibre-yaml/effects
 *
 * @description
 * KTD15. A document's scene blocks are map-wide, not per-layer. Core's host
 * calls {@link validateScene} / {@link attachScene} through its optional
 * scene methods; a vanilla map over an exported style can call them by hand.
 * One scene per map: attaching again replaces the last.
 *
 * **`lighting`** (ml-3mwb U7, R9): `runtime.lighting.shadows` (v1 root
 * `lighting:`) turns on ground shadows from every `fill-extrusion` layer
 * with an extrusion effect plus each plain `fill-extrusion` layer
 * `shadows.layers` names (which casts only: its static layer stays as
 * drawn). Presence turns them on; an `opacity: 0` keeps the shadow layer
 * installed, drawing nothing visible. The shadow pass itself (its custom
 * layer and GLSL) is a lazy entry, imported only when the scene asks for
 * shadows: {@link SceneHandle.shadows} is null until it has loaded, and
 * {@link SceneHandle.ready} waits for it.
 *
 * **`screen`** (ml-3mwb U8, R13–R15): full-frame passes. Everything that
 * decides *whether* the screen backend runs is here, synchronous and in the
 * main bundle: the maplibre-gl 5 floor, WebGL2, each pass's type and params,
 * placement. Only a map that will draw passes fetches the GL code
 * (`backends/screen.js`). Where the backend can't run (maplibre-gl 4, a
 * WebGL1 context, a shader or framebuffer failure, globe, terrain) the map
 * draws without the passes and warns once: `[effects] screen pass not drawn
 * (<reason>)` (R15, AE4).
 *
 * @experimental
 */

import type { Map as MapLibreMap } from "maplibre-gl";
import { z } from "zod/v3";
import type { AttachOptions } from "./contract";
import { effectRegistry, type EffectRegistry } from "./registry";
import { parseHexColor } from "./glsl";
import { warnOnce } from "./log";
import { getAttachedEffects, type EffectIssue } from "./attach";
import { attachShadowCaster } from "./backends/extrusions/backend";
import { onCasters } from "./backends/extrusions/casters";
import {
  DEFAULT_SHADOW_COLOR,
  DEFAULT_SHADOW_OPACITY,
  type ShadowDebug,
  type ShadowStats,
  type ShadowStyle,
} from "./backends/extrusions/shadows";
import type { ShadowLayer } from "./backends/extrusions/shadow-layer";
import { loadScreenImpl } from "./backends/screen/index";
import { checkZoomParams } from "./zoom";
import type { ScreenAttachment } from "./backends/screen/impl";

/** One authored screen pass: `type`, flat params, optional `before`. @experimental */
export interface ScreenPassBlock {
  type: string;
  before?: string;
  [param: string]: unknown;
}

/** A document's scene-scoped effects (core's `EffectScene`). Each key is present only when the document has it. @experimental */
export interface EffectScene {
  /** `runtime.screen` (v1 root `screen:`): full-frame passes, in order. */
  screen?: ScreenPassBlock[];
  /** `runtime.lighting` (v1 root `lighting:`). */
  lighting?: {
    shadows?: { color?: string; opacity?: number; layers?: string[] };
  };
}

/** Options for {@link attachScene}. @experimental */
export interface SceneOptions {
  /** The registry screen passes resolve against (default: the shared one). */
  registry?: EffectRegistry;
  /** Passed to the shadow-only casters (`workerUrl`, …). */
  attach?: AttachOptions;
  /** Test diagnostics (not API). @internal */
  debug?: ShadowDebug;
}

/** The ground shadows of an attached scene. @experimental */
export interface ShadowsHandle {
  /** False when the shadows declared absence (one warning said why). */
  readonly active: boolean;
  readonly reason?: string;
  readonly stats: ShadowStats;
  /** Change colour or opacity live (a hex colour, 0–1). @internal diagnostics too */
  set(style: { color?: string; opacity?: number }, debug?: ShadowDebug): void;
}

/** One screen placement as attached: where it runs and its passes. @experimental */
export interface AttachedScreenLayer {
  /** The custom layer's id. */
  readonly id: string;
  /** The layer it runs below, when not the top of the stack. */
  readonly before?: string;
  /** Its passes' types, in order. */
  readonly types: string[];
  /** False when it declared absence (the map draws without it). */
  readonly active: boolean;
  readonly reason?: string;
  /** Counters for tests and the demo HUD. */
  readonly stats: Record<string, number>;
  /** Layers above `before` that the pass processes anyway (MapLibre's opaque pass). */
  readonly opaqueAbove: string[];
  /** Diagnostics for tests (shape may change freely). */
  readonly debug: {
    fence(on: boolean): void;
    checkErrors(on: boolean): void;
    errors(): string[];
    animation(): unknown;
  };
}

/** What {@link attachScene} attached to one map. @experimental */
export interface SceneHandle {
  /**
   * False when nothing the scene asks for can draw here (the map draws
   * without it); true while any part is drawing or still loading.
   */
  readonly active: boolean;
  /** Why not, when it isn't (the first part's reason that declared absence). */
  readonly reason?: string;
  /**
   * The ground shadows: null when the scene asks for none, and — the
   * shadow pass being a lazy chunk — until it has loaded ({@link ready}
   * waits for it).
   */
  readonly shadows: ShadowsHandle | null;
  /** The screen placements, once the backend has loaded (empty before, and when inactive). */
  readonly screen: AttachedScreenLayer[];
  /**
   * Resolves when the shadow pass has loaded and every shadow-only caster
   * has built its visible tiles, and the screen passes are installed (or
   * immediately for a part that is inactive).
   */
  ready(): Promise<void>;
  /** Remove the shadows (and the shadow-only casters) and every screen pass. Idempotent. */
  detach(): void;
}

/** One part of a scene (lighting or screen), as {@link attachScene} composes them. */
interface ScenePart {
  readonly active: boolean;
  readonly reason?: string;
  ready(): Promise<void>;
  detach(): void;
}

const scenes = new WeakMap<MapLibreMap, SceneHandle>();

// --- validation --------------------------------------------------------------

const Hex = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, "expected a hex colour, #rgb or #rrggbb");
const LightingSceneSchema = z
  .object({
    lighting: z
      .object({
        shadows: z
          .object({ color: Hex.optional(), opacity: z.number().min(0).max(1).optional(), layers: z.array(z.string()).optional() })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
  })
  .passthrough();

function validateLighting(scene: EffectScene): EffectIssue[] {
  const result = LightingSceneSchema.safeParse({ lighting: scene.lighting });
  return result.success ? [] : result.error.issues.map((i) => ({ path: i.path, message: i.message }));
}

function validateScreen(scene: EffectScene, registry: EffectRegistry): EffectIssue[] {
  const issues: EffectIssue[] = [];
  (scene.screen ?? []).forEach((pass, i) => {
    const type = pass?.type;
    if (typeof type !== "string") {
      issues.push({ path: ["screen", i, "type"], message: "a screen pass needs a `type`" });
      return;
    }
    const definition = registry.getScreen(type);
    if (!definition) {
      const known = registry.screenTypes();
      issues.push({
        path: ["screen", i, "type"],
        message: registry.get(type)
          ? `"${type}" is a layer effect: put it on a layer as \`effect: { type: ${type} }\`, not under screen.`
          : `Unknown screen effect "${type}". ` +
            (known.length ? `Registered screen effects: ${known.join(", ")}.` : "No screen effects are registered."),
      });
      return;
    }
    const { type: _type, before: _before, ...params } = pass;
    // A number param may be a zoom expression (ml-5ya9): its form and every output are checked.
    for (const issue of checkZoomParams(definition.params as never, params)) {
      issues.push({ path: ["screen", i, ...issue.path], message: `${type}: ${issue.message}` });
    }
  });
  return issues;
}

/**
 * Validate a document's scene blocks: `lighting`'s shape, and each screen
 * pass's type (a registered screen effect) and params. Paths are relative
 * to the scene (`["screen", 0, "threshold"]`, `["lighting", "shadows",
 * "opacity"]`). An empty array means valid.
 *
 * @experimental
 */
export function validateScene(scene: EffectScene, registry: EffectRegistry = effectRegistry): EffectIssue[] {
  return [...validateLighting(scene), ...validateScreen(scene, registry)];
}

// --- lighting (ground shadows, U7) --------------------------------------------

function style(s: { color?: string; opacity?: number }, base?: ShadowStyle): ShadowStyle {
  return {
    color: s.color !== undefined ? parseHexColor(s.color)! : base?.color ?? parseHexColor(DEFAULT_SHADOW_COLOR)!,
    opacity: s.opacity ?? base?.opacity ?? DEFAULT_SHADOW_OPACITY,
  };
}

/** The lighting part: null when the scene asks for no shadows (or its block is invalid, with one warning). */
function attachLighting(
  map: MapLibreMap,
  scene: EffectScene,
  options: SceneOptions
): (ScenePart & { readonly shadows: ShadowsHandle | null }) | null {
  const issues = scene.lighting !== undefined ? validateLighting(scene) : [];
  const shadows = scene.lighting?.shadows;
  if (issues.length || !shadows) {
    if (issues.length) {
      const why = issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
      warnOnce(`[effects] runtime.lighting is not drawn (${why}).`);
    }
    return null;
  }

  type Caster = ReturnType<typeof attachShadowCaster>;
  const casters = new Map<string, Caster>();
  let detached = false;
  const cast = (id: string) => {
    const type = (map.getLayer(id) as { type?: string } | undefined)?.type;
    if (type !== "fill-extrusion") {
      warnOnce(
        `[effects] shadows.layers: "${id}" ${type ? `is a ${type} layer, not a fill-extrusion` : "is not in the map"}; it casts no shadow.`
      );
      return;
    }
    casters.set(id, attachShadowCaster(map, id, options.attach));
  };
  const listed = [...new Set(shadows.layers ?? [])];
  // an effect that draws casts already; one that declared absence doesn't
  const effectOn = (id: string) => getAttachedEffects(map).find((e) => e.layerId === id);
  for (const id of listed) {
    const fx = effectOn(id);
    if (fx && (fx.active || fx.reason === undefined)) continue; // its effect casts (or is only suspended)
    cast(id);
  }
  // A listed layer's effect that declares absence later stops casting: its
  // shadow goes on from a shadow-only caster (after the render that
  // declared it — a caster never attaches inside MapLibre's frame).
  let fallbackQueued = false;
  const fallback = () => {
    fallbackQueued = false;
    if (detached) return;
    for (const id of listed) {
      if (casters.has(id)) continue;
      const fx = effectOn(id);
      if (fx && !fx.active && fx.reason !== undefined) cast(id);
    }
  };
  const offCasters = onCasters(map, () => {
    if (fallbackQueued || !listed.length) return;
    fallbackQueued = true;
    setTimeout(fallback);
  });

  let layer: ShadowLayer | null = null;
  let shadowsHandle: ShadowsHandle | null = null;
  let failure: string | undefined;
  const initial = style(shadows);
  const loaded = import("./backends/extrusions/shadow-layer")
    .then(({ ShadowLayer }) => {
      if (detached) return;
      const l = new ShadowLayer(map, initial);
      if (options.debug) l.debug = { ...options.debug };
      layer = l;
      shadowsHandle = {
        get active() {
          return l.status === "active" || l.status === "waiting";
        },
        get reason() {
          return l.reason;
        },
        stats: l.stats,
        set: (st, debug) => l.set(style(st, l.style), debug),
      };
      l.start();
    })
    .catch((err: unknown) => {
      failure = `the shadow pass could not load: ${err instanceof Error ? err.message : String(err)}`;
      warnOnce(`[effects] ground shadows are not drawn (${failure}).`);
    });

  return {
    get active() {
      if (failure || detached) return false;
      return shadowsHandle ? shadowsHandle.active : true; // still loading
    },
    get reason() {
      return failure ?? shadowsHandle?.reason;
    },
    get shadows() {
      return shadowsHandle;
    },
    ready: () => loaded.then(() => Promise.all([...casters.values()].map((c) => c.ready()))).then(() => undefined),
    detach() {
      if (detached) return;
      detached = true;
      offCasters();
      (layer as ShadowLayer | null)?.detach();
      for (const c of casters.values()) c.detach();
      casters.clear();
    },
  };
}

// --- screen passes (U8) -------------------------------------------------------

/** The floor every new backend shares (KTD16); 4.x can't run screen passes. */
const MAPLIBRE_FLOOR = 5;

/** maplibre-gl's version, when the map says (`map.version`). */
function mapVersion(map: MapLibreMap): { major: number; version: string } | null {
  const version = (map as unknown as { version?: unknown }).version;
  if (typeof version !== "string") return null;
  const major = Number(version.split(".")[0]);
  return Number.isFinite(major) ? { major, version } : null;
}

/** Why the screen backend can't run on this map, or undefined. */
export function screenUnsupported(map: MapLibreMap): string | undefined {
  const v = mapVersion(map);
  if (v && v.major < MAPLIBRE_FLOOR) return `maplibre-gl ${MAPLIBRE_FLOOR} or later is required (running ${v.version})`;
  const WebGL2 = (globalThis as { WebGL2RenderingContext?: new () => unknown }).WebGL2RenderingContext;
  if (!WebGL2 || !(map.getCanvas().getContext("webgl2") instanceof WebGL2)) return "the map is not rendering with WebGL2";
  return undefined;
}

/**
 * The most passes one scene runs (core's `screen:` schema says the same at
 * parse time). Each is a full-frame draw every frame.
 */
export const SCREEN_PASS_MAX = 8;

/**
 * The most distinct `before:` layers one scene places passes at (core's
 * schema agrees). Each placement copies the frame again; the targets are
 * shared.
 */
export const SCREEN_BEFORE_MAX = 3;

/** Keep the passes the caps allow, warning once for what they drop. */
function capPasses(
  valid: Array<{ block: ScreenPassBlock; index: number }>
): Array<{ block: ScreenPassBlock; index: number }> {
  const over = valid.slice(SCREEN_PASS_MAX);
  if (over.length > 0) {
    const first = over[0]!.index;
    const last = over[over.length - 1]!.index;
    warnOnce(
      `[effects] screen ${over.length === 1 ? `pass ${first} is` : `passes ${first}–${last} are`} not drawn: ` +
        `at most ${SCREEN_PASS_MAX} screen passes run over a frame.`
    );
  }
  const befores = new Set<string>();
  return valid.slice(0, SCREEN_PASS_MAX).filter(({ block, index }) => {
    const before = block.before;
    if (typeof before !== "string" || befores.has(before)) return true;
    if (befores.size < SCREEN_BEFORE_MAX) {
      befores.add(before);
      return true;
    }
    warnOnce(
      `[effects] screen pass ${index} ("${block.type}") is not drawn: at most ${SCREEN_BEFORE_MAX} distinct ` +
        `before: layers ("${before}" would be a fourth).`
    );
    return false;
  });
}

/** The one warning for a screen pass that is not drawn. */
function warnPassNotDrawn(block: ScreenPassBlock, index: number, issues: EffectIssue[]): void {
  const type = typeof block?.type === "string" ? block.type : "(untyped)";
  const reason = issues.map((x) => `${x.path.slice(2).join(".") || "type"}: ${x.message}`).join("; ");
  warnOnce(`[effects] screen pass ${index} ("${type}") is not drawn (${reason}).`);
}

/**
 * The screen part, for passes whose types the page may still be registering
 * (ml-wyxo): a look registered before the built-ins, or a map attached by the
 * first `registerEffect()`. A pass of an unregistered type waits; when one
 * registers, the passes are attached again with it. The "Unknown screen
 * effect" warning waits one task, so only a type nothing registered by then
 * is reported.
 */
function lateScreenPasses(
  map: MapLibreMap,
  passes: ScreenPassBlock[],
  registry: EffectRegistry
): ScenePart & { readonly screen: AttachedScreenLayer[] } {
  const waiting = new Set(
    passes.map((p) => p?.type).filter((t): t is string => typeof t === "string" && !registry.has(t))
  );
  let part = attachScreenPasses(map, passes, registry, waiting);
  if (waiting.size === 0) return part;
  let detached = false;
  const unsubscribe = registry.onRegistered((type) => {
    if (detached || !waiting.delete(type)) return;
    if (waiting.size === 0) unsubscribe();
    // Nothing to redraw where the backend can't run: the first part already said why.
    if (screenUnsupported(map)) return;
    part.detach();
    part = attachScreenPasses(map, passes, registry, waiting);
  });
  const grace = new Promise<void>((resolve) => setTimeout(resolve, 0)).then(() => {
    if (detached) return;
    passes.forEach((block, index) => {
      if (waiting.has(block.type)) warnPassNotDrawn(block, index, validateScreen({ screen: [block] }, registry));
    });
  });
  return {
    get active() {
      return part.active;
    },
    get reason() {
      return part.reason;
    },
    get screen() {
      return part.screen;
    },
    ready: () => grace.then(() => part.ready()),
    detach() {
      if (detached) return;
      detached = true;
      unsubscribe();
      part.detach();
    },
  };
}

/** The screen part: every authored pass that validates, on the lazy backend. */
function attachScreenPasses(
  map: MapLibreMap,
  passes: ScreenPassBlock[],
  registry: EffectRegistry,
  waiting: ReadonlySet<string> = new Set()
): ScenePart & { readonly screen: AttachedScreenLayer[] } {
  const checked: Array<{ block: ScreenPassBlock; index: number }> = [];
  passes.forEach((block, index) => {
    // a type the page has not registered yet: skipped quietly (lateScreenPasses warns after the task)
    if (waiting.has(block?.type)) return;
    const issues = validateScreen({ screen: [block] }, registry);
    if (issues.length === 0) return void checked.push({ block, index });
    warnPassNotDrawn(block, index, issues);
  });

  const valid = capPasses(checked);

  const notDrawn = (reason: string) =>
    warnOnce(
      `[effects] screen pass not drawn (${reason}); the map draws without ${valid.map((v) => v.block.type).join(", ")}.`
    );
  const unsupported = valid.length > 0 ? screenUnsupported(map) : undefined;

  if (valid.length === 0 || unsupported) {
    if (unsupported) notDrawn(unsupported);
    return {
      active: false,
      reason: unsupported ?? "no screen pass could be drawn",
      screen: [],
      ready: () => Promise.resolve(),
      detach() {},
    };
  }

  let inner: ScreenAttachment | null = null;
  let detached = false;
  let failure: string | undefined;
  // A layer whose effect draws it (pending or active: not absent) is out of
  // MapLibre's opaque pass, though the effect may not have hidden it yet.
  const drawnByEffect = (layerId: string) =>
    getAttachedEffects(map).some((e) => e.layerId === layerId && e.handle !== undefined && e.handle.reason === undefined);
  const loading = loadScreenImpl().then(
    ({ attachScreen }) => {
      if (!detached) inner = attachScreen(map, valid, registry, notDrawn, drawnByEffect);
    },
    (err: unknown) => {
      failure = `the screen backend failed to load: ${err instanceof Error ? err.message : String(err)}`;
      notDrawn(failure);
    }
  );
  const layers = () => inner?.layers ?? [];
  return {
    get active() {
      if (failure || detached) return false;
      if (!inner) return true; // still loading
      if (inner.passes === 0) return false; // every pass was dropped
      return layers().length === 0 || layers().some((l) => l.status === "active" || l.status === "pending");
    },
    get reason() {
      if (failure) return failure;
      if (inner && inner.passes === 0) return "no screen pass could be drawn";
      return layers().find((l) => l.reason)?.reason;
    },
    get screen() {
      return inner?.screen ?? [];
    },
    ready: () => loading.then(() => inner?.ready()),
    detach() {
      if (detached) return;
      detached = true;
      inner?.detach();
    },
  };
}

// --- the scene ----------------------------------------------------------------

/**
 * Attach a document's scene blocks — its ground shadows and its screen
 * passes — to a live map whose style holds its layers. One scene per map:
 * attaching again replaces the last.
 *
 * Never throws for an unsupported environment or a bad block: a part or
 * pass that can't run is skipped with one warning, and the map draws
 * without it.
 *
 * @experimental
 *
 * @example
 * ```ts
 * import "@maplibre-yaml/effects/register";
 * import { attachEffects, attachScene } from "@maplibre-yaml/effects";
 * attachEffects(map, [{ layerId: "buildings", effect: { type: "tonal-hatch" } }]);
 * const scene = attachScene(map, {
 *   lighting: { shadows: { opacity: 0.4 } },
 *   screen: [{ type: "bloom" }, { type: "grain", before: "labels" }],
 * });
 * await scene.ready();
 * scene.detach();
 * ```
 */
export function attachScene(map: MapLibreMap, scene: EffectScene, options: SceneOptions = {}): SceneHandle {
  scenes.get(map)?.detach();
  const lighting = attachLighting(map, scene, options);
  const screen = scene.screen !== undefined ? lateScreenPasses(map, scene.screen, options.registry ?? effectRegistry) : null;
  const parts: ScenePart[] = [lighting, screen].filter((p): p is NonNullable<typeof p> => p !== null);
  let detached = false;

  const handle: SceneHandle = {
    get active() {
      return !detached && parts.some((p) => p.active);
    },
    get reason() {
      if (parts.length === 0) return "the scene has nothing to draw";
      return parts.find((p) => !p.active && p.reason)?.reason;
    },
    get shadows() {
      return lighting?.shadows ?? null;
    },
    get screen() {
      return screen?.screen ?? [];
    },
    ready: () => Promise.all(parts.map((p) => p.ready())).then(() => undefined),
    detach() {
      if (detached) return;
      detached = true;
      for (const p of parts) p.detach();
      if (scenes.get(map) === handle) scenes.delete(map);
    },
  };
  scenes.set(map, handle);
  return handle;
}

/**
 * The scene attached to a map (by `<ml-map>` or by hand), for inspection
 * and tests.
 *
 * @experimental
 */
export function getAttachedScene(map: MapLibreMap): SceneHandle | undefined {
  return scenes.get(map);
}
