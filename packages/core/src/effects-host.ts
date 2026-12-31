/**
 * @file The effects-host hook — how `@maplibre-yaml/effects` plugs into core
 * @module @maplibre-yaml/core
 *
 * @description
 * **Experimental** (0.7). Core owns the `effect:` layer key — its schema, its
 * export class, its emit lowering, and `<ml-map>`'s auto-attach — but it never
 * imports the effects package. The effects package registers a *host* here
 * instead, so a document without effects pays zero bytes and core keeps no
 * WebGL code.
 *
 * Since 0.13 the host is the `impl` of an `"effects"` plugin in core's
 * plugin slot (`plugins.ts`: one realm-global registry for every kind of
 * plugin, protocol-checked). The functions here are that slot's
 * effects-shaped face, kept for the call sites and the public API. The key
 * the host had before the slot, `Symbol.for("@maplibre-yaml/effects-host")`,
 * is read as a fallback for one minor: an effects package from 0.12 or
 * earlier still attaches.
 *
 * Without a host, an `effect:` block validates as an open object, the layer
 * renders as its own static self (the effect's fallback, by construction),
 * and validation reports one `unimplemented` warning saying so.
 */

import type { Map as MapLibreMap } from "maplibre-gl";
import {
  bridgeLegacySlot,
  onPlugin,
  plugin,
  pluginForDocument,
  registerPlugin,
  resetLegacySlotForTests,
  resetPluginsForTests,
} from "./plugins";

/** An authored `effect:` block: `type` plus flat params (KTD6). */
export interface EffectBlock {
  type: string;
  [param: string]: unknown;
}

/** One problem with an effect block, path relative to the block. */
export interface EffectIssue {
  path: (string | number)[];
  message: string;
  /**
   * `"warning"`: the document is valid and loads, but the effect is not
   * drawn on this layer (an effect pinned to a backend that does not draw
   * the layer's type). Reported as a parse warning, never an error. Absent:
   * an error. Optional, so apiVersion 1 holds: an older host never sets it.
   */
  severity?: "warning";
}

/** A layer carrying an effect, as handed to {@link EffectsHost.attach}. */
export interface EffectLayerRef {
  /** The id of the (static) layer the effect enhances. */
  layerId: string;
  effect: EffectBlock;
}

/**
 * One authored full-frame pass: `runtime.screen` (v2) / root `screen:` (v1)
 * items, `type` plus flat params and an optional `before: <layer-id>`.
 */
export interface ScreenPassBlock {
  type: string;
  before?: string;
  [param: string]: unknown;
}

/**
 * The document's scene-scoped effects (KTD15): what is not on any one layer.
 * Each key is present only when the document has it.
 */
export interface EffectScene {
  /** `runtime.screen` (v1 root `screen:`): full-frame passes, in order. */
  screen?: ScreenPassBlock[];
  /** `runtime.lighting` (v1 root `lighting:`): ground shadows. */
  lighting?: { shadows?: { color?: string; opacity?: number; layers?: string[] } };
}

/** What {@link EffectsHost.attach} returns. */
export interface EffectsAttachment {
  /** Remove every effect this attachment added and restore the static layers. */
  detach(): void;
}

/**
 * What a host may pass to {@link EffectsHost.attach}. Optional, so the
 * protocol stays at apiVersion 1: an effects host that predates it ignores
 * the argument.
 *
 * @experimental
 */
export interface EffectsAttachOptions {
  /**
   * Asked before the effects runtime requests a URL the document named (an
   * effect's texture URL). An Error refuses — the URL is never requested,
   * the effect declares absence with the error's message and the static
   * layer renders — and `undefined` allows. `<ml-map>` passes its
   * renderer's `allowedOrigins` check (`MapRenderer#refuseUrl`); a host
   * attaching effects itself passes `(url) => renderer.refuseUrl(url)` or
   * `(url) => originRefusal(policy, [url])`.
   */
  refuseUrl?: (url: string) => Error | undefined;
}

/**
 * The contract between core and an effects implementation.
 *
 * @experimental The effects API may change in minor releases (D-A3).
 */
export interface EffectsHost {
  /** Protocol version; bumped on a breaking change to this interface. */
  readonly apiVersion: 1;
  /** Registered effect types, for messages. */
  types(): string[];
  /**
   * Validate a block's type and params. An empty array means valid; issues
   * of severity `"warning"` leave it valid.
   *
   * `layerType` is the type of the layer the block sits on. Core validates
   * the block without it (the `effect:` schema's refine, which reports the
   * errors) and again with it from the parse-warning walker, which reports
   * only the `"warning"` issues. Additive and optional, so apiVersion 1
   * holds: an older host ignores it.
   */
  validate(effect: EffectBlock, layerType?: string): EffectIssue[];
  /**
   * Attach effects to a live map whose style already contains the static
   * layers. Must never throw for an unsupported environment: it declares
   * absence (warns once, leaves the static layer visible) instead.
   */
  attach(map: MapLibreMap, layers: EffectLayerRef[], options?: EffectsAttachOptions): EffectsAttachment;
  /**
   * The export lowering for one effect: the layer spec the emitted style
   * should carry, or `null` when the layer doesn't export (it is
   * dropped). `undefined` means "unknown type — ship the layer as authored".
   */
  lower(
    effect: EffectBlock,
    layer: Record<string, unknown>
  ): Record<string, unknown> | null | undefined;
  /**
   * Validate the scene blocks (KTD15, optional: an older host has none).
   * Issue paths are relative to the scene, e.g. `["screen", 0, "type"]`.
   */
  validateScene?(scene: EffectScene): EffectIssue[];
  /**
   * Attach the document's scene blocks — `runtime.lighting` (ground
   * shadows, ml-3mwb U7) and `runtime.screen` (full-frame passes, U8) — to
   * a live map, after {@link attach} (KTD15, optional: apiVersion 1,
   * additive; a host without it predates scenes, and `<ml-map>` says so
   * once). Like {@link attach}, it never throws for an unsupported
   * environment: each part that cannot run declares absence with one
   * warning and the map draws without it.
   */
  attachScene?(map: MapLibreMap, scene: EffectScene): EffectsAttachment;
}

/** The key this kind used before the plugin slot (0.7 to 0.12); read as a fallback for one minor. */
const LEGACY_KEY = "@maplibre-yaml/effects-host";
const KIND = "effects";
const NAME = "@maplibre-yaml/effects";

/**
 * Register the effects host: a `registerPlugin` of kind `"effects"` at the
 * host's `apiVersion`. Called by `@maplibre-yaml/effects/register`
 * (which writes the slot directly, in the same shape); hosts never need to
 * call it themselves. Idempotent for the same host; a second, different
 * host is kept in the slot's list and reported once, and the first stays in
 * use.
 *
 * @experimental
 */
export function registerEffectsHost(host: EffectsHost): void {
  bridgeLegacySlot<EffectsHost>(KIND, LEGACY_KEY, NAME);
  registerPlugin({ kind: KIND, protocol: host.apiVersion, name: NAME, version: "unknown", documentVersions: { min: 1 }, impl: host });
}

/**
 * The registered effects host, if any. With `documentVersion` (the
 * document's `version:`, 1 when it states none), a host whose plugin does
 * not understand that version is absent, said once.
 *
 * @experimental
 */
export function getEffectsHost(documentVersion?: number): EffectsHost | undefined {
  bridgeLegacySlot<EffectsHost>(KIND, LEGACY_KEY, NAME);
  const p = documentVersion === undefined ? plugin<EffectsHost>(KIND) : pluginForDocument<EffectsHost>(KIND, documentVersion);
  return p?.impl;
}

/**
 * Call `listener` once a host is registered (immediately when one already
 * is). Returns an unsubscribe function.
 *
 * @experimental
 */
export function onEffectsHost(listener: (host: EffectsHost) => void): () => void {
  bridgeLegacySlot<EffectsHost>(KIND, LEGACY_KEY, NAME);
  return onPlugin<EffectsHost>(KIND, (p) => listener(p.impl));
}

/** Test seam: forget every registered plugin and listener, and the pre-slot key. @internal */
export function resetEffectsHostForTests(): void {
  resetLegacySlotForTests(LEGACY_KEY);
  resetPluginsForTests();
}
