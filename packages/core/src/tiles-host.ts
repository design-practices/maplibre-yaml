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
 * The slot mirrors the effects host's (`effects-host.ts`): one slot per
 * realm on `globalThis` under a `Symbol.for` key, so a host registered
 * through one core bundle is seen by an `<ml-map>` built from another.
 *
 * Without a host — or below maplibre-gl 5.24, or for a Google source with no
 * key — a `3d-tiles` layer renders its `fallback:` under its own id and the
 * map says why, once.
 */

import type { Map as MapLibreMap } from "maplibre-gl";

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

const SLOT = Symbol.for("@maplibre-yaml/3d-tiles-host");

interface Slot {
  host?: TilesHost;
  listeners: Set<(host: TilesHost) => void>;
}

function slot(): Slot {
  const g = globalThis as unknown as Record<symbol, Slot | undefined>;
  let s = g[SLOT];
  if (!s) {
    s = { listeners: new Set() };
    g[SLOT] = s;
  }
  return s;
}

/**
 * Register the 3D Tiles host. Called by the renderer package's `register`
 * entry; pages never need to call it themselves.
 *
 * @experimental
 * @throws when a different host is already registered: two 3D Tiles
 *   renderers on one page would race for the same layers.
 */
export function registerTilesHost(host: TilesHost): void {
  const s = slot();
  if (s.host && s.host !== host) {
    throw new Error(
      "[maplibre-yaml] a 3D Tiles host is already registered: load the 3D Tiles renderer once per page."
    );
  }
  if (s.host === host) return;
  s.host = host;
  for (const listener of [...s.listeners]) listener(host);
}

/** The registered 3D Tiles host, if any. @experimental */
export function getTilesHost(): TilesHost | undefined {
  return slot().host;
}

/**
 * Call `listener` once a host is registered (immediately when one already
 * is). Returns an unsubscribe function.
 *
 * @experimental
 */
export function onTilesHost(listener: (host: TilesHost) => void): () => void {
  const s = slot();
  if (s.host) {
    listener(s.host);
    return () => {};
  }
  s.listeners.add(listener);
  return () => s.listeners.delete(listener);
}

/** Test seam: forget the registered host and listeners. @internal */
export function resetTilesHostForTests(): void {
  const s = slot();
  s.host = undefined;
  s.listeners.clear();
}
