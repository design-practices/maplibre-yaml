/**
 * @file The 3D Tiles host hook: how a 3D Tiles renderer plugs into core (ml-3mwb.7.17)
 * @module @maplibre-yaml/core
 *
 * @description
 * **Experimental** (0.12). Core owns the `3d-tiles` source and layer — their
 * schema, validation, key resolution, fallback, notice, Google attribution
 * block and emit report — but it never imports a 3D Tiles renderer (three.js,
 * 3d-tiles-renderer). The renderer package (`@maplibre-yaml/3d-tiles`,
 * name provisional) registers a *host* here instead, so a document without
 * 3D Tiles pays nothing and core keeps no three.js code.
 *
 * Since 0.13 the host is the `impl` of a `"tiles"` plugin in core's plugin
 * slot (`plugins.ts`: one realm-global registry for every kind of plugin,
 * protocol-checked), as the effects host is. The functions here are that
 * slot's tiles-shaped face. The key the host had in 0.12,
 * `Symbol.for("@maplibre-yaml/3d-tiles-host")`, is read as a fallback for
 * one minor: a renderer package from 0.12 still attaches.
 *
 * Without a host — or below maplibre-gl 5.24, or for a Google source with no
 * key — a `3d-tiles` layer renders its `fallback:` under its own id and the
 * map says why, once.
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

/** A `3d-tiles` source as core hands it to the host: the page's key already applied. */
export interface TilesSourceSpec {
  /** The tileset.json URL (absent for a provider). */
  url?: string;
  /** A provider shorthand: `google` (Photorealistic 3D Tiles). */
  provider?: "google";
  /** The provider's key: the page's (`google-maps-key`) when it has one, else the document's. */
  key?: string;
  /** The source's `attribution:` (a non-Google tileset's credit). */
  attribution?: string;
}

/** A `3d-tiles` layer as core hands it to {@link TilesHost.addLayer}. */
export interface TilesLayerSpec {
  /** The document layer's id: the custom layer goes on the map under it. */
  id: string;
  /** The layer to insert before (resolved: on the map, or undefined for the top). */
  beforeId?: string;
  source: TilesSourceSpec;
  /** `ground:`: `auto` or the ellipsoidal height in metres that sits at MapLibre's 0. */
  ground: "auto" | number;
  /** `3d-tiles-opacity`, `3d-tiles-color`. */
  paint: Record<string, unknown>;
}

/** What core gives the host for one layer. */
export interface TilesLayerContext {
  /** The layer's notice (console and the map's notice), never fatal. */
  warn(message: string): void;
  /**
   * The Google data attribution, live: the tiles' `asset.copyright` strings,
   * split on `;`, sorted by occurrence, most first. Core shows them in the
   * Google attribution block, beside "Google Maps". An empty list leaves
   * the block with "Google Maps" only. Only a `provider: google` layer has
   * the block; for any other this does nothing.
   */
  credits(lines: string[]): void;
  /**
   * Asked before the host requests a URL: an Error refuses (never request
   * it), `undefined` allows. The page's `allowedOrigins`.
   */
  refuseUrl(url: string): Error | undefined;
}

/** What {@link TilesHost.addLayer} returns. */
export interface TilesLayerHandle {
  /** Release the layer's resources. Core removes the custom layer from the map itself. */
  remove(): void;
  /** A live paint change (`3d-tiles-opacity`, `3d-tiles-color`): the whole paint object. */
  setPaint?(paint: Record<string, unknown>): void;
}

/**
 * The contract between core and a 3D Tiles renderer.
 *
 * @experimental May change in minor releases.
 */
export interface TilesHost {
  /** Protocol version; bumped on a breaking change to this interface. */
  readonly apiVersion: 1;
  /**
   * Put the layer on `map` as a custom layer under `layer.id`, before
   * `layer.beforeId`. Core then applies the layer's zoom range and
   * visibility with MapLibre's own setters. Must not throw for an
   * environment it can't draw in: it calls `context.warn` instead.
   */
  addLayer(map: MapLibreMap, layer: TilesLayerSpec, context: TilesLayerContext): TilesLayerHandle;
}

/** The key this kind used before the plugin slot (0.12); read as a fallback for one minor. */
const LEGACY_KEY = "@maplibre-yaml/3d-tiles-host";
const KIND = "tiles";
const NAME = "@maplibre-yaml/3d-tiles";

/**
 * Register the 3D Tiles host: a `registerPlugin` of kind `"tiles"` at the
 * host's `apiVersion`. Called by the renderer package's `register` entry
 * (which writes the slot directly, in the same shape); pages never need to
 * call it themselves. Idempotent for the same host; a second, different
 * host is kept in the slot's list and reported once, and the first stays in
 * use.
 *
 * @experimental
 */
export function registerTilesHost(host: TilesHost): void {
  bridgeLegacySlot<TilesHost>(KIND, LEGACY_KEY, NAME);
  registerPlugin({ kind: KIND, protocol: host.apiVersion, name: NAME, version: "unknown", documentVersions: { min: 1 }, impl: host });
}

/**
 * The registered 3D Tiles host, if any. With `documentVersion` (the
 * document's `version:`, 1 when it states none), a host whose plugin does
 * not understand that version is absent, said once.
 *
 * @experimental
 */
export function getTilesHost(documentVersion?: number): TilesHost | undefined {
  bridgeLegacySlot<TilesHost>(KIND, LEGACY_KEY, NAME);
  const p = documentVersion === undefined ? plugin<TilesHost>(KIND) : pluginForDocument<TilesHost>(KIND, documentVersion);
  return p?.impl;
}

/**
 * Call `listener` once a host is registered (immediately when one already
 * is). Returns an unsubscribe function.
 *
 * @experimental
 */
export function onTilesHost(listener: (host: TilesHost) => void): () => void {
  bridgeLegacySlot<TilesHost>(KIND, LEGACY_KEY, NAME);
  return onPlugin<TilesHost>(KIND, (p) => listener(p.impl));
}

/** Test seam: forget every registered plugin and listener, and the pre-slot key. @internal */
export function resetTilesHostForTests(): void {
  resetLegacySlotForTests(LEGACY_KEY);
  resetPluginsForTests();
}
