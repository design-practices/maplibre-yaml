/**
 * @file The effects host — this package's side of core's hook
 * @module @maplibre-yaml/effects
 *
 * @description
 * `@maplibre-yaml/core` owns the `effect:` key but never imports this
 * package. Instead this package registers a *plugin* of kind `"effects"` in
 * core's plugin slot (`globalThis[Symbol.for("@maplibre-yaml/plugins")]`,
 * core's `plugins.ts`; protocol {@link EFFECTS_PLUGIN_PROTOCOL}), whose
 * `impl` is the host core reads: to validate params at parse time, to
 * auto-attach in `<ml-map>`, and to run each effect's `fallback()` on emit.
 * The slot's shape is mirrored here, not imported, so this package has no
 * runtime dependency on core (and works however many core bundles a page
 * loads); `tests/plugin-slot.test.ts` diffs the mirror against core's
 * declaration.
 *
 * For one minor the host is also written under the key core read before
 * the slot (`Symbol.for("@maplibre-yaml/effects-host")`, core 0.7 to 0.12),
 * so a page on an older core still attaches.
 *
 * @experimental
 */

import type { Map as MapLibreMap } from "maplibre-gl";
import type { ZodTypeAny } from "zod/v3";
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

/*
 * Core's plugin slot, mirrored (core's `plugins.ts`). The declarations
 * below are the contract this package writes; keep them identical to core's.
 */

/** The `"effects"` protocol this package speaks: core's `EFFECTS_PROTOCOL`. */
export const EFFECTS_PLUGIN_PROTOCOL = 1;

/** This package, as the slot names it in messages. */
const PLUGIN_NAME = "@maplibre-yaml/effects";
/** For messages only; the published version is package.json's. */
const PLUGIN_VERSION = "0.2.0";

/** Mirrors core's `PluginKind`. */
type PluginKind = "effects" | "tiles" | (string & {});

/** Mirrors core's `DocumentVersions`. */
interface DocumentVersions {
  min: number;
  max?: number;
}

/** Mirrors core's `Registered` (plugins.ts); tests/plugin-slot.test.ts diffs the two. @experimental */
export interface RegisteredV1<I = unknown> {
  kind: PluginKind;
  /** The kind's protocol this registration speaks (an integer). */
  protocol: number;
  /** The plugin's package name, for messages. */
  name: string;
  /** The plugin's package version, for messages. */
  version: string;
  documentVersions: DocumentVersions;
  impl: I;
  /** Param schemas by type name, for parse-time validation (optional, read by a later protocol). */
  paramSchemas?: Record<string, ZodTypeAny>;
  /** JSON Schema fragments by type name, for editors (optional, read by a later protocol). */
  jsonSchema?: Record<string, Record<string, unknown>>;
}

/** The slot object (core's `PluginSlot`, the fields this package touches). */
interface PluginSlotV1 {
  protocol: 1;
  kinds: Map<PluginKind, RegisteredV1[]>;
  listeners: Map<PluginKind, Set<(p: RegisteredV1) => void>>;
}

const PLUGINS = Symbol.for("@maplibre-yaml/plugins");
const LEGACY = Symbol.for("@maplibre-yaml/effects-host");

function pluginSlot(): PluginSlotV1 {
  const g = globalThis as unknown as Record<symbol, Partial<PluginSlotV1> | undefined>;
  let s = g[PLUGINS];
  if (!s) {
    s = { protocol: 1, kinds: new Map(), listeners: new Map() };
    g[PLUGINS] = s;
  }
  s.protocol ??= 1;
  s.kinds ??= new Map();
  s.listeners ??= new Map();
  return s as PluginSlotV1;
}

/** The pre-slot key's value (core 0.7 to 0.12). */
interface LegacySlot {
  host?: EffectsHostV1;
  listeners: Set<(host: EffectsHostV1) => void>;
}

/** Write the pre-slot key too, for a core that reads only it. */
function installLegacy(host: EffectsHostV1): void {
  const g = globalThis as unknown as Record<symbol, LegacySlot | undefined>;
  let slot = g[LEGACY];
  if (!slot) {
    slot = { listeners: new Set() };
    g[LEGACY] = slot;
  }
  if (slot.host) return; // an older copy of this package got there first
  slot.host = host;
  for (const listener of [...slot.listeners]) listener(host);
}

let installed: EffectsHostV1 | null = null;

/**
 * Register the default-registry host where core looks for it: an
 * `"effects"` plugin at protocol {@link EFFECTS_PLUGIN_PROTOCOL} in core's
 * plugin slot, and (for one minor) the pre-slot key. Idempotent; returns
 * the installed host. A *different* host already registered (a second copy
 * of this package) is left in place — two runtimes must not race for the
 * same layers — and reported once.
 *
 * @experimental
 */
export function installEffectsHost(): EffectsHostV1 {
  if (installed) return installed;
  const slot = pluginSlot();
  const list = slot.kinds.get("effects") ?? [];
  const first = list[0];
  if (first) {
    console.warn(
      "[effects] another copy of @maplibre-yaml/effects already registered with core; " +
        "this copy's registry is not used. Load the package once per page."
    );
    installed = first.impl as EffectsHostV1;
    return installed;
  }
  installed = createEffectsHost();
  const entry: RegisteredV1<EffectsHostV1> = {
    kind: "effects",
    protocol: EFFECTS_PLUGIN_PROTOCOL,
    name: PLUGIN_NAME,
    version: PLUGIN_VERSION,
    // v1 and v2 documents: `effect:` on a layer, `runtime.effect` in v2.
    documentVersions: { min: 1, max: 2 },
    impl: installed,
  };
  list.push(entry);
  slot.kinds.set("effects", list);
  for (const listener of [...(slot.listeners.get("effects") ?? [])]) listener(entry);
  installLegacy(installed);
  return installed;
}
