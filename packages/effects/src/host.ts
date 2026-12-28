/**
 * @file The effects host — this package's side of core's hook
 * @module @maplibre-yaml/effects
 *
 * @description
 * `@maplibre-yaml/core` owns the `effect:` key but never imports this
 * package. Instead this package installs a *host* into a realm-wide slot
 * (`globalThis[Symbol.for("@maplibre-yaml/effects-host")]`) that core reads:
 * to validate params at parse time, to auto-attach in `<ml-map>`, and to run
 * each effect's `fallback()` on emit. The slot protocol is mirrored here, not
 * imported, so this package has no runtime dependency on core (and works
 * however many core bundles a page loads).
 *
 * @experimental
 */

import type { Map as MapLibreMap } from "maplibre-gl";
import { effectRegistry, type EffectRegistry } from "./registry";
import { attachEffects, splitEffectBlock, validateEffect, type EffectBlock, type EffectIssue, type EffectLayerRef } from "./attach";
import { attachScene, validateScene, type EffectScene } from "./scene";

/**
 * What core may pass to {@link EffectsHostV1.attach} — mirrors core's
 * `EffectsAttachOptions`. Optional, so apiVersion 1 holds: a core that
 * passes nothing gets the old behaviour.
 *
 * @experimental
 */
export interface EffectsHostAttachOptions {
  /** The host's URL check — see `AttachOptions.refuseUrl`. */
  refuseUrl?: (url: string) => Error | undefined;
}

/** Structurally identical to core's `EffectsHost` (apiVersion 1). @experimental */
export interface EffectsHostV1 {
  readonly apiVersion: 1;
  types(): string[];
  /**
   * `layerType`: the type of the layer the block sits on (ml-3mwb.7 U5).
   * Optional, so apiVersion 1 holds: an older core passes none. With it, a
   * deprecated `backend:` pin that does not draw that type is one issue of
   * severity `"warning"`.
   */
  validate(effect: EffectBlock, layerType?: string): EffectIssue[];
  attach(map: MapLibreMap, layers: EffectLayerRef[], options?: EffectsHostAttachOptions): { detach(): void };
  lower(effect: EffectBlock, layer: Record<string, unknown>): Record<string, unknown> | null | undefined;
  /**
   * The document's scene blocks — `runtime.lighting` (ground shadows, U7) and
   * `runtime.screen` (full-frame passes, U8). KTD15: optional in the
   * protocol, additive to apiVersion 1; this package has them from 0.2.
   */
  validateScene(scene: EffectScene): EffectIssue[];
  attachScene(map: MapLibreMap, scene: EffectScene): { detach(): void };
}

/** Build a host over a registry. @experimental */
export function createEffectsHost(registry: EffectRegistry = effectRegistry): EffectsHostV1 {
  return {
    apiVersion: 1,
    types: () => registry.types(),
    validate: (effect, layerType) => validateEffect(effect, registry, layerType),
    attach: (map, layers, options) =>
      attachEffects(map, layers, options?.refuseUrl ? { refuseUrl: options.refuseUrl } : {}, registry),
    lower(effect, layer) {
      const definition = registry.get(effect.type);
      if (!definition) return undefined;
      // attribute bindings are runtime data: the fallback sees the params only
      const parsed = definition.params.safeParse(splitEffectBlock(effect, definition).params);
      if (!parsed.success) return undefined;
      return definition.fallback(parsed.data, layer);
    },
    validateScene: (scene) => validateScene(scene, registry),
    attachScene: (map, scene) => attachScene(map, scene, { registry }),
  };
}

const SLOT = Symbol.for("@maplibre-yaml/effects-host");

interface Slot {
  host?: EffectsHostV1;
  listeners: Set<(host: EffectsHostV1) => void>;
}

let installed: EffectsHostV1 | null = null;

/**
 * Install the default-registry host where core looks for it. Idempotent;
 * returns the installed host. A *different* host already in the slot (a
 * second copy of this package) is left in place — two runtimes must not
 * race for the same layers — and reported once.
 *
 * @experimental
 */
export function installEffectsHost(): EffectsHostV1 {
  if (installed) return installed;
  const g = globalThis as unknown as Record<symbol, Slot | undefined>;
  let slot = g[SLOT];
  if (!slot) {
    slot = { listeners: new Set() };
    g[SLOT] = slot;
  }
  if (slot.host) {
    console.warn(
      "[effects] another copy of @maplibre-yaml/effects already registered with core; " +
        "this copy's registry is not used. Load the package once per page."
    );
    installed = slot.host;
    return installed;
  }
  installed = createEffectsHost();
  slot.host = installed;
  for (const listener of [...slot.listeners]) listener(installed);
  return installed;
}
