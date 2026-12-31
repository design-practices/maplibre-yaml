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
 * For one minor the same host is also put under the key core 0.12 read
 * (`Symbol.for("@maplibre-yaml/3d-tiles-host")`), so a page on that core
 * still draws.
 */

import type { Registered, TilesHost } from "@maplibre-yaml/core";

/** The `"tiles"` protocol this package speaks: core's `TILES_PROTOCOL`. */
export const TILES_PLUGIN_PROTOCOL = 1;

/** The slot object (core's `PluginSlot`, the fields this package touches). */
interface PluginSlot {
  protocol: 1;
  kinds: Map<string, Registered[]>;
  listeners: Map<string, Set<(p: Registered) => void>>;
}

/** The pre-slot key's value (core 0.12). */
interface LegacySlot {
  host?: TilesHost;
  listeners: Set<(host: TilesHost) => void>;
}

const g = globalThis as unknown as Record<symbol, PluginSlot & LegacySlot>;
const slot = (): PluginSlot => (g[Symbol.for("@maplibre-yaml/plugins")] ??= { protocol: 1, kinds: new Map(), listeners: new Map() } as never);
const old = (): LegacySlot => (g[Symbol.for("@maplibre-yaml/3d-tiles-host")] ??= { listeners: new Set() } as never);

/**
 * Register `host` as the page's `"tiles"` plugin and wake every map waiting
 * for one; also put it under the pre-slot key for a core 0.12. Idempotent
 * for the same host. A *different* host already registered (two renderers
 * on one page would race for the same layers) is left in place and
 * reported once, as core's `registerTilesHost` does.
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
    version: "0.1.0",
    documentVersions: { min: 1, max: 2 },
    impl: host,
  };
  s.kinds.set("tiles", [entry]);
  s.listeners.get("tiles")?.forEach((l) => l(entry));
  const o = old();
  if (!o.host) {
    o.host = host;
    o.listeners.forEach((l) => l(host));
  }
}

/** The host in core's slot (or, from an older renderer, the pre-slot key), if any. */
export function registeredHost(): TilesHost | undefined {
  return (slot().kinds.get("tiles")?.[0]?.impl as TilesHost | undefined) ?? old().host;
}
