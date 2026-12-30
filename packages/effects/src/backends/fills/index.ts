/**
 * @file `backends.fills` — the synchronous stub of the fills backend
 * @module @maplibre-yaml/effects/backends/fills
 *
 * @description
 * ml-3mwb U10 (KTD14). `registerEffect()` stays synchronous, so the backend
 * an effect names is this small object (shared/lazy.ts); its `attach` loads
 * the implementation from the stable-named lazy entry `backends/fills.js`
 * on first use and hands back a handle at once. Until the chunk arrives the
 * handle is pending (`active` true, `ready()` waiting); if the chunk can't
 * load, the effect declares absence — one warning, static layer visible.
 * The implementation reads the shared modules it draws with from deps.ts
 * itself: since the extrusions backend went lazy too (KTD14), the main
 * bundle no longer carries that pipeline, so the stub hands nothing over.
 */

import type { Backend } from "../../contract";
import { lazyBackend } from "../shared/lazy";

/**
 * The fills backend: shader effects on `fill` layers (procedural textures
 * inside polygons; MapLibre custom layer, mercator only, maplibre-gl 5+).
 *
 * @experimental
 */
export const fills: Backend = lazyBackend(
  "fills",
  ["fill"],
  "the fills backend",
  () => import("./impl").then((m) => m.attachFill),
  [["drawnTiles", []], ["sun", null], ["camera", null], ["features", []], ["animation", null]]
);
