/**
 * @file The rendering backends effects can choose
 * @module @maplibre-yaml/effects
 *
 * @description
 * A document never names a backend (R17): it is a property of the
 * registered effect. `extrusions` draws on `fill-extrusion` layers;
 * `screen` (ml-3mwb U8) runs full-frame passes over the drawn map, its GL
 * code a lazy chunk (`backends/screen.js`); `fills` is a small synchronous
 * stub whose implementation is the lazy entry `backends/fills.js`, fetched
 * on the first fill effect's attach (KTD14).
 *
 * @experimental
 */

import { extrusions } from "./extrusions/backend";
import { screen } from "./screen/index";
import { fills } from "./fills";

/** @experimental */
export const backends = {
  /** Shader effects on `fill-extrusion` layers (MapLibre custom layer, mercator only). */
  extrusions,
  /** Full-frame passes over the drawn map (`runtime.screen`; mercator, maplibre-gl 5, WebGL2). */
  screen,
  /** Shader effects on `fill` layers: procedural textures inside polygons (lazy; mercator only). */
  fills,
} as const;

export { extrusions, screen, fills };
