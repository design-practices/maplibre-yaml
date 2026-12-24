/**
 * @file The rendering backends effects can choose
 * @module @maplibre-yaml/effects
 *
 * @description
 * A document never names a backend (R17): it is a property of the
 * registered effect. `extrusions` draws on `fill-extrusion` layers;
 * `screen` (ml-3mwb U8) runs full-frame passes over the drawn map, its GL
 * code a lazy chunk (`backends/screen.js`).
 *
 * @experimental
 */

import { extrusions } from "./extrusions/backend";
import { screen } from "./screen/index";

/** @experimental */
export const backends = {
  /** Shader effects on `fill-extrusion` layers (MapLibre custom layer, mercator only). */
  extrusions,
  /** Full-frame passes over the drawn map (`runtime.screen`; mercator, maplibre-gl 5, WebGL2). */
  screen,
} as const;

export { extrusions, screen };
