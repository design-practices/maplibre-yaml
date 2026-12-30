/**
 * @file The rendering backends that draw effects
 * @module @maplibre-yaml/effects
 *
 * @description
 * A document never names a backend (R17), and since ml-3mwb.7 U5 an effect
 * need not either: the layer's type picks it ({@link backendFor}). A
 * definition that names one (deprecated) is pinned to it. `extrusions`
 * draws on `fill-extrusion` layers;
 * `screen` (ml-3mwb U8) runs full-frame passes over the drawn map, its GL
 * code a lazy chunk (`backends/screen.js`); `fills` and `lines` are small
 * synchronous stubs whose implementations are the lazy entries
 * `backends/fills.js` and `backends/lines.js`, fetched on the first fill
 * or line effect's attach (KTD14). `tiles` (ml-3mwb.7.17) shades a
 * document's `3d-tiles` layers, the mesh @maplibre-yaml/3d-tiles draws;
 * its implementation is the lazy entry `backends/tiles.js`.
 *
 * @experimental
 */

import type { Backend } from "../contract";
import { extrusions } from "./extrusions/backend";
import { screen } from "./screen/index";
import { fills } from "./fills";
import { lines } from "./lines";
import { tiles } from "./tiles";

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
  tiles,
} as const;

export { extrusions, screen, fills, lines, tiles };

/**
 * The layer backends, which an effect without `backend:` attaches through:
 * at attach, the one whose `layerTypes` include the layer's type (ml-3mwb.7
 * U5, KTD4). A layer type none of them lists (circle, symbol, heatmap,
 * raster, hillshade) has no backend yet, and one outside the contract
 * (background, custom) none at all: either way its effect shows the static
 * layer (the reason says which, shared/guard.ts `kindUnbuilt`).
 * @internal
 */
export const LAYER_BACKENDS: readonly Backend[] = [extrusions, fills, lines, tiles];

/** The layer backend that draws `layerType`, if one does. @internal */
export function backendFor(layerType: string | undefined): Backend | undefined {
  return layerType === undefined ? undefined : LAYER_BACKENDS.find((b) => b.layerTypes.includes(layerType));
}
