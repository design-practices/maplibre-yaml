/**
 * @file `@maplibre-yaml/3d-tiles` — OGC 3D Tiles for maplibre-yaml documents
 * @module @maplibre-yaml/3d-tiles
 *
 * @description
 * **Experimental** (0.12). Draws a document's `3d-tiles` layers — any OGC
 * 3D Tiles tileset by `url:`, or Google Photorealistic 3D Tiles by
 * `provider: google` — in a MapLibre custom layer that shares MapLibre's
 * WebGL context and depth buffer, with three.js and 3DTilesRendererJS (peer
 * dependencies), on Mercator and the globe. Import
 * `@maplibre-yaml/3d-tiles/register` once per page; this entry is for
 * pages that want the pieces (a host with their own budget, the math).
 */

export {
  createTilesHost,
  installTilesHost,
  meetsFloor,
  tilesetUrl,
  attributionId,
  TilesCustomLayer,
  TILES_RUNTIME_FLOOR,
  GOOGLE_TILES_ROOT,
} from "./host";
export type { TilesHostOptions } from "./host";
export { deviceClass, tilesBudget, browserHints, TILES_BUDGETS } from "./budget";
export type { DeviceClass, DeviceHints, TilesBudget } from "./budget";
export type { SceneStats } from "./scene";
export type { TilesEffect, TilesBlend, TilesUniform, TilesTextureSource } from "./effect";
export {
  ecefFromLngLat,
  lngLatFromEcef,
  ecefToEnu,
  enuToMercator,
  enuToGlobe,
  mercatorAt,
  sunFromLight,
} from "./geo";
