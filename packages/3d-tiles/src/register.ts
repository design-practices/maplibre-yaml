/**
 * @file `@maplibre-yaml/3d-tiles/register` — the host, installed
 * @module @maplibre-yaml/3d-tiles/register
 *
 * @description
 * **Experimental.** Import once per page, beside core:
 *
 * ```js
 * import "@maplibre-yaml/core/register";
 * import "@maplibre-yaml/3d-tiles/register";
 * ```
 *
 * Every `<ml-map>` then draws its `3d-tiles` layers instead of their
 * `fallback:`; a map that loaded first swaps its fallback for the mesh.
 * three.js and 3d-tiles-renderer load on the first tileset a map draws.
 */

import { installTilesHost } from "./host";

installTilesHost();

export * from "./index";
