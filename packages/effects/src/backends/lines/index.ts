/**
 * @file `backends.lines` — the synchronous stub of the line backend
 * @module @maplibre-yaml/effects/backends/lines
 *
 * @description
 * ml-3mwb U9 (KTD14), the fills stub's pattern (shared/lazy.ts):
 * `registerEffect()` stays synchronous, so the backend an effect names is
 * this small object; its `attach` loads the implementation from the
 * stable-named lazy entry `backends/lines.js` on first use and hands back a
 * pending handle at once. If the chunk can't load, the effect declares
 * absence — one warning, static line visible.
 */

import type { Backend } from "../../contract";
import { lazyBackend } from "../shared/lazy";

/**
 * The line backend: shader effects on `line` layers — `i.along`, `i.across`
 * and `i.width` for datastreams and streaks (MapLibre custom layer,
 * mercator only, maplibre-gl 5+, lazy).
 *
 * @experimental
 */
export const lines: Backend = lazyBackend(
  "lines",
  ["line"],
  "the line backend",
  () => import("./impl").then((m) => m.attachLine),
  [["drawnTiles", []], ["sun", null], ["camera", null], ["animation", null], ["seams", null]]
);
