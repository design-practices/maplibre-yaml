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
 * For one minor the host is also written under the key core 0.12 read
 * (`Symbol.for("@maplibre-yaml/3d-tiles-host")`), so a page on that core
 * still draws.
 */

import type { Registered, TilesHost } from "@maplibre-yaml/core";

/** The `"tiles"` protocol this package speaks: core's `TILES_PROTOCOL`. */
export const TILES_PLUGIN_PROTOCOL = 1;

/** This package, as the slot names it in messages. */
const PLUGIN_NAME = "@maplibre-yaml/3d-tiles";
/** For messages only; the published version is package.json's. */
const PLUGIN_VERSION = "0.1.0";

const PLUGINS = Symbol.for("@maplibre-yaml/plugins");
const LEGACY = Symbol.for("@maplibre-yaml/3d-tiles-host");

/** The slot object (core's `PluginSlot`, the fields this package touches). */
interface PluginSlot {
  protocol: 1;
  kinds: Map<string, Registered[]>;
  listeners: Map<string, Set<(p: Registered) => void>>;
}

function pluginSlot(): PluginSlot {
  const g = globalThis as unknown as Record<symbol, Partial<PluginSlot> | undefined>;
  let s = g[PLUGINS];
  if (!s) {
    s = { protocol: 1, kinds: new Map(), listeners: new Map() };
    g[PLUGINS] = s;
  }
  s.protocol ??= 1;
  s.kinds ??= new Map();
  s.listeners ??= new Map();
  return s as PluginSlot;
}

/** The pre-slot key's value (core 0.12). */
interface LegacySlot {
  host?: TilesHost;
  listeners: Set<(host: TilesHost) => void>;
}

function legacySlot(): LegacySlot {
  const g = globalThis as unknown as Record<symbol, LegacySlot | undefined>;
  let s = g[LEGACY];
  if (!s) {
    s = { listeners: new Set() };
    g[LEGACY] = s;
  }
  return s;
}

/**
 * Register `host` as the page's `"tiles"` plugin and wake every map waiting
 * for one; also write the pre-slot key for a core 0.12. Idempotent for the
 * same host. A *different* host already registered (two renderers on one
 * page would race for the same layers) is left in place and reported once,
 * as core's `registerTilesHost` does.
 */
export function registerHost(host: TilesHost): void {
  const slot = pluginSlot();
  const list = slot.kinds.get("tiles") ?? [];
  if (list.some((r) => r.impl === host)) return;
  if (list.length > 0) {
    console.warn("[3d-tiles] a 3D Tiles host is already registered; this one is not used. Load the 3D Tiles renderer once per page.");
    return;
  }
  const entry: Registered<TilesHost> = {
    kind: "tiles",
    protocol: TILES_PLUGIN_PROTOCOL,
    name: PLUGIN_NAME,
    version: PLUGIN_VERSION,
    // v1 and v2 documents: a `3d-tiles` layer in either.
    documentVersions: { min: 1, max: 2 },
    impl: host,
  };
  list.push(entry);
  slot.kinds.set("tiles", list);
  for (const listener of [...(slot.listeners.get("tiles") ?? [])]) listener(entry);
  const legacy = legacySlot();
  if (!legacy.host) {
    legacy.host = host;
    for (const listener of [...legacy.listeners]) listener(host);
  }
}

/** The host in core's slot (or, from an older renderer, the pre-slot key), if any. */
export function registeredHost(): TilesHost | undefined {
  return (pluginSlot().kinds.get("tiles")?.[0]?.impl as TilesHost | undefined) ?? legacySlot().host;
}
