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

/** An authored `effect:` block. @experimental */
export interface EffectBlock {
  type: string;
  [param: string]: unknown;
}

/** One problem with an effect block (path relative to the block). @experimental */
export interface EffectIssue {
  path: (string | number)[];
  message: string;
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
  /** The backend's handle; absent when the block itself was invalid. */
  handle?: BackendHandle;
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
 * @experimental
 */
export function validateEffect(effect: EffectBlock, registry: EffectRegistry = effectRegistry): EffectIssue[] {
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

/**
 * Attach effects to layers already in the map's style.
 *
 * Never throws for an unsupported environment or a bad block: each effect
 * that cannot draw declares absence (one console warning) and its static
 * layer stays visible.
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
  const effects: AttachedEffect[] = layers.map(({ layerId, effect }) => {
    const definition = registry.get(effect.type);
    const issues = validateEffect(effect, registry);
    let entry: AttachedEffect;
    if (!definition || issues.length) {
      const reason = issues.map((i) => `${i.path.join(".") || "effect"}: ${i.message}`).join("; ");
      warnOnce(`[effects] effect on "${layerId}" is not drawn (${reason}); the static layer renders instead.`);
      entry = { layerId, type: effect.type, reason, active: false, detach: () => void live.delete(entry) };
    } else {
      const { params: raw, bindings } = splitEffectBlock(effect, definition);
      const params = definition.params.parse(raw);
      const handle = definition.backend.attach({ map, layerId, definition, params, options, bindings });
      entry = {
        layerId,
        type: effect.type,
        handle,
        get reason() {
          return handle.reason;
        },
        get active() {
          return handle.active;
        },
        detach() {
          handle.detach();
          live.delete(entry);
        },
      };
    }
    live.add(entry);
    return entry;
  });

  return {
    effects,
    // Only drawn effects have a handle to wait on; one not drawn is ready at once.
    ready: () => Promise.all(effects.flatMap((e) => (e.handle ? [e.handle.ready()] : []))).then(() => undefined),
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
