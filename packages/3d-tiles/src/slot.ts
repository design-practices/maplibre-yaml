/**
 * @file Core's plugin slot, spoken without importing core at runtime
 * @module @maplibre-yaml/3d-tiles/slot
 *
 * @description
 * `@maplibre-yaml/core` reads its 3D Tiles host as the `impl` of a
 * `"tiles"` plugin in its plugin slot, one per realm:
 * `globalThis[Symbol.for("@maplibre-yaml/plugins")]` (core's `plugins.ts`,
 * protocol {@link TILES_PLUGIN_PROTOCOL}), and calls the listeners waiting
 * there for the kind when a plugin arrives. This module writes that slot
 * exactly as core's `registerPlugin` does, so the package needs no runtime
 * import of core (its imports from core are types only) and works with
 * whichever core bundle the page loaded (npm or CDN), in either order.
 *
 * Core 0.12 read another key (`Symbol.for("@maplibre-yaml/3d-tiles-host")`)
 * and does not see this registration: update core alongside this package.
 * Core 0.13 still reads that key for one minor, so a renderer from 0.12 on
 * a new core draws.
 */

import type { Registered, TilesHost } from "@maplibre-yaml/core";

/** The `"tiles"` protocol this package speaks: core's `TILES_PROTOCOL`. */
export const TILES_PLUGIN_PROTOCOL = 1;

/** For messages only: package.json's `version`, defined at build time (build-flags.d.ts). */
export const PLUGIN_VERSION: string = typeof __MAPLIBRE_YAML_3D_TILES_VERSION__ === "string" ? __MAPLIBRE_YAML_3D_TILES_VERSION__ : "unbuilt";

/** The slot object (core's `PluginSlot`, the fields this package touches). */
interface PluginSlot {
  protocol: 1;
  kinds: Map<string, Registered[]>;
  listeners: Map<string, Set<(p: Registered) => void>>;
}

const g = globalThis as unknown as Record<symbol, PluginSlot>;
const slot = (): PluginSlot => (g[Symbol.for("@maplibre-yaml/plugins")] ??= { protocol: 1, kinds: new Map(), listeners: new Map() });

/**
 * Register `host` as the page's `"tiles"` plugin and wake every map waiting
 * for one. Idempotent for the same host. A *different* host already
 * registered (two renderers on one page would race for the same layers) is
 * left in place and reported once, as core's `registerTilesHost` does.
 */
export function registerHost(host: TilesHost): void {
  const s = slot();
  const first = s.kinds.get("tiles")?.[0];
  if (first) {
    if (first.impl !== host) console.warn("[3d-tiles] a 3D Tiles host is already registered; this one is not used. Load the 3D Tiles renderer once per page.");
    return;
  }
  const entry: Registered<TilesHost> = {
    kind: "tiles",
    protocol: TILES_PLUGIN_PROTOCOL,
    name: "@maplibre-yaml/3d-tiles",
    version: PLUGIN_VERSION,
    documentVersions: { min: 1, max: 2 },
    impl: host,
  };
  s.kinds.set("tiles", [entry]);
  s.listeners.get("tiles")?.forEach((l) => l(entry));
}

/** The host in core's slot, if any. */
export function registeredHost(): TilesHost | undefined {
  return slot().kinds.get("tiles")?.[0]?.impl as TilesHost | undefined;
}
