/**
 * @file The one check that decides whether an effect can run on this map and kind (ml-3mwb.7 U6, KTD7)
 * @module @maplibre-yaml/effects/backends/shared
 *
 * @description
 * Every backend asks here, before its first frame, and again on a live
 * projection or terrain change (where a "no" suspends the effect instead
 * of declaring absence). The answer comes from the contract matrix's
 * runtime part (contract-matrix-runtime.ts): a cell's status and its
 * maplibre-gl floor, never its bead.
 *
 * The reasons, one wording for every kind:
 *
 * - below the floor every cell shares (maplibre-gl 5), or a context that
 *   is not WebGL2: the same reason whatever the kind;
 * - a projection or terrain cell whose floor this maplibre-gl is below:
 *   `terrain needs maplibre-gl 6.23 or later (running 6.12.0)`;
 * - a cell that is not built yet: `terrain is not available for fills
 *   yet` (or `effects on fills are not available on globe yet`, the
 *   wording a pending globe cell would have; every backend's globe cells
 *   are built, ml-chh.20, and each backend picks its program per frame by
 *   the projection variant MapLibre draws: shared/projection.ts);
 * - a layer type the contract covers but no backend draws yet: `effects on
 *   circle layers are not available yet`; one outside the contract
 *   (`background`, MapLibre `custom`): `effects do not apply to custom
 *   layers`;
 * - a 3D Tiles mesh (a `3d-tiles` layer, ml-3mwb.7.17) whose renderer
 *   cannot take an effect: see below. Where the mesh is not
 *   drawn at all — below maplibre-gl 5.24, or without
 *   @maplibre-yaml/3d-tiles on the page — core draws the layer's
 *   `fallback:` under its id, and the effect shades the fallback through
 *   the backend of the fallback's own type (write once). A mesh whose
 *   renderer cannot take an effect has its own wording, in the tiles
 *   backend (backends/tiles/impl.ts `tilesUnshadeable`), so the main
 *   entries carry none of it.
 *
 * @internal
 */

import type { Map as MapLibreMap } from "maplibre-gl";
import { CONTRACT_MATRIX_RUNTIME as MATRIX } from "../../contract-matrix-runtime";

/** True unless the map renders a non-mercator projection (globe). */
export function isMercator(map: MapLibreMap): boolean {
  const getProjection = (map as unknown as { getProjection?: () => { type?: unknown } | undefined }).getProjection;
  if (typeof getProjection !== "function") return true;
  const type = getProjection.call(map)?.type;
  return type === undefined || type === "mercator";
}

/** True when 3D terrain is on. */
export function hasTerrain(map: MapLibreMap): boolean {
  const getTerrain = (map as unknown as { getTerrain?: () => unknown }).getTerrain;
  return typeof getTerrain === "function" && !!getTerrain.call(map);
}

/** The backends the guard answers for. @internal */
export type GuardKind = "extrusion" | "fill" | "line" | "frame" | "tiles";

type Cell = { readonly status: string; readonly floor: string };
type Projection = "mercator" | "globe" | "terrain";

/** How a reason names each backend, then its matrix kinds (an extrusion draws walls and roofs). */
const KINDS: Record<GuardKind, readonly [string, ...Array<keyof typeof MATRIX>]> = {
  extrusion: ["extrusions", "wall", "roof"],
  fill: ["fills", "fill"],
  line: ["lines", "line"],
  frame: ["the whole frame", "frame"],
  tiles: ["3D Tiles meshes", "tiles"],
};

/** True when version `a` is older than `b` ("6.12.0" < "6.23.0"; a pre-release counts as its release). */
function older(a: string, b: string): boolean {
  const x = a.split("."), y = b.split(".");
  for (let i = 0; i < 3; i++) {
    const d = (parseInt(x[i]!, 10) || 0) - (parseInt(y[i]!, 10) || 0);
    if (d) return d < 0;
  }
  return false;
}

/** "6.23.0" → "6.23", "5.0.0" → "5". */
const short = (floor: string) => floor.replace(/(\.0)+$/, "");

/** The floor every cell shares: the lowest any cell names (maplibre-gl 5). */
const RUNTIME_FLOOR = Object.values(MATRIX)
  .flatMap((kind) => Object.values(kind) as Cell[])
  .reduce((lo, c) => (older(c.floor, lo) ? c.floor : lo), "99");

/** maplibre-gl's version, when the map says (`map.version`, starting with a number). */
function mapVersion(map: MapLibreMap): string | undefined {
  const version = (map as unknown as { version?: unknown }).version;
  return typeof version === "string" && /^\d/.test(version) ? version : undefined;
}

/**
 * The reason below the shared floor (`running` when the map says its
 * version). Also what a backend declares when the render arguments turn
 * out to be maplibre-gl 4's, on a map that did not say.
 * @internal
 */
export function runtimeFloor(running?: string): string {
  return `maplibre-gl ${short(RUNTIME_FLOOR)} or later is required${running ? ` (running ${running})` : ""}`;
}

/**
 * The MapLibre layer types the contract covers but no backend draws yet:
 * its pending kinds' layer types (contract-inputs-doc.ts CONTRACT_KINDS,
 * which `tests/write-once.test.ts` keeps this equal to; that module stays
 * out of the bundles).
 * @internal
 */
export const PENDING_LAYER_TYPES: readonly string[] = ["circle", "symbol", "heatmap", "raster", "hillshade"];

/**
 * Why an effect on a layer type no backend draws is not drawn. A type the
 * contract covers (circle, symbol, heatmap, raster, hillshade: pending
 * cells of the matrix) is not available yet; any other (`background`,
 * `custom`, core's `flow` and `field` among them) is outside the contract,
 * which no cell will build. Names the type, as every reason here does,
 * never a bead.
 * @internal
 */
export function kindUnbuilt(layerType: string): string {
  return PENDING_LAYER_TYPES.includes(layerType)
    ? `effects on ${layerType} layers are not available yet`
    : `effects do not apply to ${layerType} layers`;
}

/**
 * The one warning a layer effect gives when it is not drawn: the wording
 * of every backend's absence. @internal
 */
export function notDrawnWarning(type: string, layerId: string, reason: string): string {
  return `[effects] ${type} on "${layerId}" is not drawn (${reason}); the static layer renders instead — its declared fallback.`;
}

/**
 * Why effects of this kind can't run on this map now, or undefined when
 * they can.
 * @internal
 */
export function effectsUnsupported(map: MapLibreMap, kind: GuardKind): string | undefined {
  const version = mapVersion(map);
  if (version && older(version, RUNTIME_FLOOR)) return runtimeFloor(version);
  const WebGL2 = (globalThis as { WebGL2RenderingContext?: new () => unknown }).WebGL2RenderingContext;
  if (!WebGL2 || !(map.getCanvas().getContext("webgl2") instanceof WebGL2)) return "the map is not rendering with WebGL2";
  const [label, ...cells] = KINDS[kind];
  const where: Projection[] = [isMercator(map) ? "mercator" : "globe"];
  if (hasTerrain(map)) where.push("terrain");
  for (const p of where) {
    for (const k of cells) {
      const cell: Cell = MATRIX[k][p];
      if (version && older(version, cell.floor)) return `${p} needs maplibre-gl ${short(cell.floor)} or later (running ${version})`;
      if (cell.status !== "built") {
        return p === "terrain" ? `terrain is not available for ${label} yet` : `effects on ${label} are not available on ${p} yet`;
      }
    }
  }
  return undefined;
}
