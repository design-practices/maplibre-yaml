/**
 * @file The tile-cache budget and level of detail per device class (DECISION 6)
 * @module @maplibre-yaml/3d-tiles/budget
 *
 * @description
 * Textured city tilesets exceed a phone's memory with 3DTilesRendererJS's
 * defaults: the spike measured PLATEAU's textured LOD2 at 157 MB moved and a
 * 469 MB tile cache, where iOS kills a tab at a shared JS + GPU budget of a
 * few hundred MB. So a phone or tablet gets a smaller cache and a coarser
 * `errorTarget` (fewer, larger tiles), and a desktop keeps the renderer's
 * defaults. A cache cap below one tile's textures starves the view to the
 * root tile (the spike's 128 MB run), so the phone cap stays above that.
 */

/** Which budget a page gets. */
export type DeviceClass = "desktop" | "mobile";

/** What one 3D Tiles layer may hold and how fine it refines. */
export interface TilesBudget {
  /**
   * 3DTilesRendererJS's `errorTarget`: the screen-space error (px) a tile
   * may show before its children load. Higher is coarser and lighter.
   * Google's recommended settings raise it to 20 for Google's tiles; the
   * larger of the two applies.
   */
  errorTarget: number;
  /** The tile cache's soft cap (`lruCache.minBytesSize`): unused tiles are released above it. */
  minBytes: number;
  /** The tile cache's hard cap (`lruCache.maxBytesSize`): no new tile loads above it. */
  maxBytes: number;
  /** The most tiles the cache holds (`lruCache.maxSize`). */
  maxTiles: number;
}

const MB = 2 ** 20;

/** The budgets, by device class. */
export const TILES_BUDGETS: Readonly<Record<DeviceClass, Readonly<TilesBudget>>> = {
  // 3DTilesRendererJS's own defaults (0.3 / 0.4 GiB, errorTarget 16), and
  // fewer tiles than its 8,000.
  desktop: { errorTarget: 16, minBytes: 300 * MB, maxBytes: 400 * MB, maxTiles: 2000 },
  // Coarser and about 40 % of the memory: one textured PLATEAU tile fits,
  // and a no-texture city stays well under a phone tab's budget.
  mobile: { errorTarget: 24, minBytes: 96 * MB, maxBytes: 160 * MB, maxTiles: 600 },
};

/** What {@link deviceClass} reads (the browser's, by default). */
export interface DeviceHints {
  /** `matchMedia("(pointer: coarse)").matches`: a touch screen is the main pointer. */
  coarsePointer?: boolean;
  /** The screen's shorter side, CSS px. */
  shortSide?: number;
  /** `navigator.deviceMemory` (GB; Chromium only). */
  deviceMemory?: number;
}

/** The hints the browser gives; empty outside one. */
export function browserHints(): DeviceHints {
  const hints: DeviceHints = {};
  try {
    if (typeof matchMedia === "function") hints.coarsePointer = matchMedia("(pointer: coarse)").matches;
    if (typeof screen !== "undefined") hints.shortSide = Math.min(screen.width, screen.height);
    const memory = (globalThis.navigator as { deviceMemory?: unknown } | undefined)?.deviceMemory;
    if (typeof memory === "number") hints.deviceMemory = memory;
  } catch {
    // No hints: the desktop budget.
  }
  return hints;
}

/**
 * The device class: `mobile` for a touch-first screen under 1,024 px on its
 * shorter side (phones, most tablets), or 4 GB of memory or less where the
 * browser says; else `desktop`.
 */
export function deviceClass(hints: DeviceHints = browserHints()): DeviceClass {
  if (hints.deviceMemory !== undefined && hints.deviceMemory <= 4) return "mobile";
  if (hints.coarsePointer && (hints.shortSide ?? Infinity) < 1024) return "mobile";
  return "desktop";
}

/** The budget for a device class. */
export function tilesBudget(cls: DeviceClass = deviceClass()): TilesBudget {
  return { ...TILES_BUDGETS[cls] };
}
