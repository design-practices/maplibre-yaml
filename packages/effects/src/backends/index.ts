/**
 * @file The rendering backends effects can choose
 * @module @maplibre-yaml/effects
 *
 * @description
 * A document never names a backend (R17): it is a property of the
 * registered effect. `extrusions` draws on `fill-extrusion` layers;
 * `screen` (ml-3mwb U8) runs full-frame passes over the drawn map, its GL
 * code a lazy chunk (`backends/screen.js`); `fills` and `lines` are small
 * synchronous stubs whose implementations are the lazy entries
 * `backends/fills.js` and `backends/lines.js`, fetched on the first fill
 * or line effect's attach (KTD14).
 *
 * @experimental
 */

import { extrusions } from "./extrusions/backend";
import { screen } from "./screen/index";
import { fills } from "./fills";
import { lines } from "./lines";

/** @experimental */
export const backends = {
  /** Shader effects on `fill-extrusion` layers (MapLibre custom layer, mercator only). */
  extrusions,
  /** Full-frame passes over the drawn map (`runtime.screen`; mercator, maplibre-gl 5, WebGL2). */
  screen,
  /** Shader effects on `fill` layers: procedural textures inside polygons (lazy; mercator only). */
  fills,
  /** Shader effects on `line` layers: `i.along`, `i.across`, `i.width` (lazy; mercator only). */
  lines,
} as const;

export { extrusions, screen, fills, lines };
