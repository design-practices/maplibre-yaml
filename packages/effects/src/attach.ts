/**
 * @file Attach effects to a live map, and validate effect blocks
 * @module @maplibre-yaml/effects
 *
 * @description
 * The programmatic entry point (`attachEffects`) and what the core host
 * hook delegates to. Works on any MapLibre map whose style already holds the
 * static layers — an `<ml-map>` (which calls this automatically once the
 * package is registered) or a vanilla map over an exported style.
 *
 * @experimental
 */

import type { Map as MapLibreMap } from "maplibre-gl";
import type { AttachOptions, BackendHandle, EffectDefinition } from "./contract";
import { effectRegistry, type EffectRegistry } from "./registry";
import { warnOnce } from "./log";
import { backendFor } from "./backends";
import { kindUnbuilt, notDrawnWarning } from "./backends/shared/guard";

/** An authored `effect:` block. @experimental */
export interface EffectBlock {
  type: string;
  [param: string]: unknown;
}

/** One problem with an effect block (path relative to the block). @experimental */
export interface EffectIssue {
  path: (string | number)[];
  message: string;
  /**
   * `"warning"`: the document is valid and still loads, but this effect is
   * not drawn on its layer (a deprecated `backend:` pin on a layer type its
   * backend does not draw). Absent: an error.
   */
  severity?: "warning";
}

/** A layer carrying an effect. @experimental */
export interface EffectLayerRef {
  layerId: string;
  effect: EffectBlock;
}

/** One attached (or declared-absent) effect. @experimental */
export interface AttachedEffect {
  layerId: string;
  type: string;
  /** The backend's handle; absent when the block itself was invalid, or no backend draws the layer. */
  handle?: BackendHandle;
  /** The name of the backend drawing it (`extrusions`, `fills`, `lines`), once one attached. */
  readonly backend?: string;
  /** Why the effect is not drawing, when it is not. */
  readonly reason?: string;
  readonly active: boolean;
  /** Remove this one effect (its static layer returns). Idempotent. */
  detach(): void;
}

/** Everything `attachEffects` attached to one map. @experimental */
export interface EffectsHandle {
  readonly effects: AttachedEffect[];
  /** Resolves when every active effect has built its visible tiles. */
  ready(): Promise<void>;
  /** Remove every effect and restore the static layers. Idempotent. */
  detach(): void;
}

const attached = new WeakMap<MapLibreMap, Set<AttachedEffect>>();

/** The largest attribute binding validateEffect accepts: JSON characters, and array nesting. */
const MAX_BINDING_BYTES = 16 * 1024;
const MAX_BINDING_DEPTH = 32;

/** Array/object nesting depth of a JSON value (stops counting past the limit). */
function nesting(value: unknown, depth = 0): number {
  if (depth > MAX_BINDING_DEPTH || value === null || typeof value !== "object") return depth;
  let deepest = depth + 1;
  for (const v of Object.values(value)) deepest = Math.max(deepest, nesting(v, depth + 1));
  return deepest;
}

/**
 * Validate an effect block against the registry: type known, params valid.
 *
 * With `layerType` (the type of the layer the block sits on), a definition
 * pinned to a backend (deprecated `backend:`) that does not draw that type
 * adds one issue of severity `"warning"`: the document still loads, and the
 * layer renders as its static fallback. An effect without `backend:` gets
 * no such issue on any type; on one no backend draws yet, it declares
 * absence at attach.
 *
 * @experimental
 */
export function validateEffect(
  effect: EffectBlock,
  registry: EffectRegistry = effectRegistry,
  layerType?: string
): EffectIssue[] {
  const definition = registry.get(effect.type);
  if (!definition && registry.getScreen(effect.type)) {
    return [
      {
        path: ["type"],
        message:
          `"${effect.type}" is a screen effect: it runs over the whole frame, not on a layer. ` +
          "List it under runtime.screen (v1: screen:)."
      },
    ];
  }
  if (!definition) {
    const known = registry.types();
    return [
      {
        path: ["type"],
        message:
          `Unknown effect "${effect.type}". ` +
          (known.length ? `Registered effects: ${known.join(", ")}.` : "No effects are registered."),
      },
    ];
  }
  const { params, bindings } = splitEffectBlock(effect, definition);
  const issues: EffectIssue[] = [];
  for (const [name, binding] of Object.entries(bindings)) {
    // Shape only: the expression compiles in the mesh worker (with MapLibre's
    // evaluator, which the main bundle doesn't carry); a binding that doesn't
    // compile warns once there and reads as absent (R5).
    const literal = typeof binding === "string" || typeof binding === "number" || typeof binding === "boolean";
    const expression = Array.isArray(binding) && typeof binding[0] === "string";
    if (!literal && !expression) {
      issues.push({
        path: [name],
        message:
          `${effect.type}: attribute "${name}" binds to a style-spec expression, e.g. ` +
          `["get", "${name}"] (or a literal value), not ${JSON.stringify(binding)}`,
      });
      continue;
    }
    // Every tile's worker compiles and evaluates the binding per feature:
    // bound its size before it gets there.
    if (nesting(binding) > MAX_BINDING_DEPTH) {
      issues.push({
        path: [name],
        message: `${effect.type}: attribute "${name}"'s binding nests deeper than ${MAX_BINDING_DEPTH} levels; simplify the expression`,
      });
      continue;
    }
    const bytes = JSON.stringify(binding).length;
    if (bytes > MAX_BINDING_BYTES) {
      issues.push({
        path: [name],
        message:
          `${effect.type}: attribute "${name}"'s binding is larger than 16 KB ` +
          `(${Math.ceil(bytes / 1024)} KB as JSON); simplify the expression or precompute the value in the data`,
      });
    }
  }
  const result = definition.params.safeParse(params);
  if (!result.success) {
    for (const issue of result.error.issues) {
      issues.push({ path: issue.path, message: `${effect.type}: ${issue.message}` });
    }
  }
  const pinned = definition.backend;
  if (layerType !== undefined && pinned && !pinned.layerTypes.includes(layerType)) {
    issues.push({
      path: ["type"],
      severity: "warning",
      message:
        `Effect "${effect.type}" draws only on ${pinned.layerTypes.join(", ")} layers ` +
        `(its registration names backend: ${pinned.name}), so on this ${layerType} layer it is not drawn ` +
        "and the layer renders as its static fallback.",
    });
  }
  return issues;
}

/**
 * Split an effect block into its params and its attribute bindings: a key
 * the definition declares under `attributes` is a binding (R5), every other
 * key but `type` a param.
 *
 * @experimental
 */
export function splitEffectBlock(
  effect: EffectBlock,
  definition: EffectDefinition<unknown>
): { params: Record<string, unknown>; bindings: Record<string, unknown> } {
  const { type: _type, ...rest } = effect;
  const declared = definition.attributes ?? {};
  const params: Record<string, unknown> = {};
  const bindings: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rest)) {
    if (Object.prototype.hasOwnProperty.call(declared, key)) bindings[key] = value;
    else params[key] = value;
  }
  return { params, bindings };
}

/** One problem list as the reason string an entry reports. */
const describe = (issues: EffectIssue[]): string =>
  issues.map((i) => `${i.path.join(".") || "effect"}: ${i.message}`).join("; ");

/** The one warning for an effect that is not drawn. */
const notDrawn = (layerId: string, reason: string): void =>
  warnOnce(`[effects] effect on "${layerId}" is not drawn (${reason}); the static layer renders instead.`);

/** A macrotask: what a page registering a look's effects one by one gets to finish first. */
const nextTask = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * One layer's effect. A type the registry does not know YET waits for it
 * (ml-wyxo): the first `registerEffect()` installs the host, and a map that
 * has already loaded attaches right then — before the page's later
 * registrations. Until the type registers the entry is inactive with the
 * worded "Unknown effect" reason; the warning waits one task, so only a type
 * nothing registered by then is reported. When the type registers, the
 * entry validates and attaches in place.
 */
function attachOne(
  map: MapLibreMap,
  { layerId, effect }: EffectLayerRef,
  options: AttachOptions,
  registry: EffectRegistry,
  live: Set<AttachedEffect>
): AttachedEffect & { ready(): Promise<void> } {
  let handle: BackendHandle | undefined;
  let drawnBy: string | undefined;
  let failure: string | undefined;
  let detached = false;
  let unsubscribe: (() => void) | undefined;
  let grace: Promise<void> | undefined;
  const known = () => registry.get(effect.type) !== undefined || registry.getScreen(effect.type) !== undefined;

  const resolve = (): void => {
    const definition = registry.get(effect.type);
    const issues = validateEffect(effect, registry);
    if (!definition || issues.length) {
      failure = describe(issues);
      notDrawn(layerId, failure);
      return;
    }
    // The backend: the definition's own when it names one (deprecated:
    // pinned, and its probe reports a layer it does not draw, as before),
    // else the one that draws this layer's type (write once, KTD4).
    // A custom layer that names its document type (a 3D Tiles mesh: "3d-tiles") is drawn as that type.
    let backend = definition.backend;
    if (!backend) {
      const layer = (map.getLayer?.(layerId) ?? undefined) as { type?: string; implementation?: { layerType?: string } } | undefined;
      const type = layer?.implementation?.layerType ?? layer?.type;
      backend = backendFor(type);
      if (!backend) {
        failure = layer ? kindUnbuilt(String(type)) : `layer "${layerId}" is not in the map`;
        warnOnce(notDrawnWarning(effect.type, layerId, failure));
        return;
      }
    }
    const { params: raw, bindings } = splitEffectBlock(effect, definition);
    const params = definition.params.parse(raw);
    drawnBy = backend.name;
    handle = backend.attach({ map, layerId, definition, params, options, bindings });
  };

  if (known()) resolve();
  else {
    unsubscribe = registry.onRegistered((type) => {
      if (type !== effect.type || detached) return;
      unsubscribe?.();
      unsubscribe = undefined;
      resolve();
    });
    grace = nextTask().then(() => {
      if (!detached && !known()) notDrawn(layerId, describe(validateEffect(effect, registry)));
    });
  }

  const entry = {
    layerId,
    type: effect.type,
    get handle() {
      return handle;
    },
    get backend() {
      return drawnBy;
    },
    get reason() {
      if (handle) return handle.reason;
      // still waiting: the worded error, naming what is registered now
      return failure ?? describe(validateEffect(effect, registry));
    },
    get active() {
      return handle?.active ?? false;
    },
    // Only a drawn effect has a handle to wait on; one waiting for its type gets the task first.
    ready: () => (grace ?? Promise.resolve()).then(() => handle?.ready()),
    detach() {
      detached = true;
      unsubscribe?.();
      unsubscribe = undefined;
      handle?.detach();
      live.delete(entry);
    },
  };
  return entry;
}

/**
 * Attach effects to layers already in the map's style.
 *
 * Never throws for an unsupported environment or a bad block: each effect
 * that cannot draw declares absence (one console warning) and its static
 * layer stays visible. An effect whose type is not registered yet attaches
 * when it registers; the "Unknown effect" warning waits one task for it.
 *
 * @experimental
 *
 * @example
 * ```ts
 * import "@maplibre-yaml/effects/register";
 * import { attachEffects } from "@maplibre-yaml/effects";
 * const fx = attachEffects(map, [{ layerId: "buildings", effect: { type: "tonal-hatch" } }]);
 * await fx.ready();
 * // later
 * fx.detach();
 * ```
 */
export function attachEffects(
  map: MapLibreMap,
  layers: EffectLayerRef[],
  options: AttachOptions = {},
  registry: EffectRegistry = effectRegistry
): EffectsHandle {
  let set = attached.get(map);
  if (!set) {
    set = new Set();
    attached.set(map, set);
  }
  const live = set;
  const entries = layers.map((ref) => {
    const entry = attachOne(map, ref, options, registry, live);
    live.add(entry);
    return entry;
  });
  const effects: AttachedEffect[] = entries;

  return {
    effects,
    ready: () => Promise.all(entries.map((e) => e.ready())).then(() => undefined),
    detach() {
      for (const e of effects) e.detach();
    },
  };
}

/**
 * The effects currently attached to a map (by `<ml-map>` or by hand), for
 * inspection and tests.
 *
 * @experimental
 */
export function getAttachedEffects(map: MapLibreMap): AttachedEffect[] {
  return [...(attached.get(map) ?? [])];
}
