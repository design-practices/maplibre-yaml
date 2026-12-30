/**
 * @file Core's 3D Tiles host slot, spoken without importing core
 * @module @maplibre-yaml/3d-tiles/slot
 *
 * @description
 * `@maplibre-yaml/core` reads its 3D Tiles host from one slot per realm,
 * `globalThis[Symbol.for("@maplibre-yaml/3d-tiles-host")]` (core's
 * `tiles-host.ts`), and calls the listeners waiting there when a host
 * arrives. This module writes that slot exactly as core's
 * `registerTilesHost` does, so the package needs no runtime import of core
 * and works with whichever core bundle the page loaded (npm or CDN), in
 * either order.
 */

import type { TilesHost } from "@maplibre-yaml/core";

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
 * Put `host` in core's slot and wake every map waiting for one.
 *
 * @throws when a different host is already registered (two renderers on one
 *   page would race for the same layers), as core's `registerTilesHost` does.
 */
export function registerHost(host: TilesHost): void {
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

/** The host in core's slot, if any. */
export function registeredHost(): TilesHost | undefined {
  return slot().host;
}
