/**
 * @file `backends.tiles` — the synchronous stub of the 3D Tiles backend
 * @module @maplibre-yaml/effects/backends/tiles
 *
 * @description
 * ml-3mwb.7.17 (the 3D Tiles plan's U6): effects on a document's
 * `3d-tiles` layers, the stub of the stable-named lazy entry
 * `backends/tiles.js` (shared/lazy.ts). The layer type it lists is the
 * document's: @maplibre-yaml/3d-tiles draws the mesh in a MapLibre custom
 * layer that names it (`implementation.layerType`), which attach reads in
 * place of MapLibre's "custom". Where the mesh is not drawn, core draws the
 * layer's `fallback:` under the same id, and the effect attaches through
 * the fallback type's backend instead (write once).
 *
 * three.js never reaches this package: the implementation assembles the
 * effect's GLSL against the contract's `i.*` and hands it to the mesh's
 * renderer, which applies it to its own three.js materials
 * (`onBeforeCompile`).
 */

import type { Backend } from "../../contract";
import { lazyBackend } from "../shared/lazy";

/**
 * The 3D Tiles backend: shader effects on `3d-tiles` layers, the mesh
 * @maplibre-yaml/3d-tiles draws (maplibre-gl 5.24+, Mercator and the
 * globe, lazy).
 *
 * @experimental
 */
export const tiles: Backend = lazyBackend(
  "tiles",
  ["3d-tiles"],
  "the 3D Tiles backend",
  () => import("./impl").then((m) => m.attachTiles),
  [["program", null]]
);
