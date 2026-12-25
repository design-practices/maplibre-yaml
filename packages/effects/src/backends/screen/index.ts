/**
 * @file The screen backend's stub (ml-3mwb U8, KTD14)
 * @module @maplibre-yaml/effects/backends/screen
 *
 * @description
 * `backends.screen` is a small synchronous object, so `registerEffect()`
 * stays synchronous and a page that registers screen effects pays nothing
 * for their GL code. The implementation is the stable-named lazy entry
 * `backends/screen.js` (`impl.ts`), imported only when a map attaches
 * screen passes.
 */

import type { ScreenBackend } from "../../contract";

/**
 * The screen backend: full-frame passes over the map MapLibre has drawn.
 *
 * @experimental
 */
export const screen: ScreenBackend = { name: "screen", kind: "screen" };

/** The implementation chunk (`backends/screen.js`), loaded on first use. @internal */
export const loadScreenImpl = (): Promise<typeof import("./impl")> => import("./impl");
