/**
 * @file What the fills implementation draws with
 * @module @maplibre-yaml/effects/backends/fills
 *
 * @description
 * Every runtime module the lazy `backends/fills.js` shares with the other
 * backends (the extrusions backend draws with the same pipeline), as one
 * object `attachFill(ctx, deps = fillDeps)` reads — so a test can hand the
 * implementation its own. U10 had the stub pass it from the main bundle;
 * with the extrusions backend lazy too (KTD14) the pipeline left the main
 * bundle, and the lazy chunks share it from a chunk of their own.
 *
 * `loadGlobe` imports the lazy globe chunk (backends/globe.js, ml-chh.20)
 * on the first globe-variant frame; `link` is what it compiles with
 * (shared/globe.ts `GlobeOps`). No comments inside the
 * object: the npm build keeps them, and they count against the budget.
 */
import { buildFragmentShader, resolveUniform, checkUniformName, tableTexels, tableFetch } from "../../glsl";
import { warnOnce } from "../../log";
import { SunTracker } from "../../light";
import { AnimationGate } from "../../animation";
import { probeTiles, probeMainMatrix } from "../shared/adapter";
import { effectsUnsupported, runtimeFloor, notDrawnWarning } from "../shared/guard";
import { StaticLayer } from "../shared/static-layer";
import { VariantGate, isMercatorVariant } from "../shared/projection";
import { acquirePool, releasePool, WorkerUnavailableError } from "../shared/workers";
import { selectTiles } from "../shared/tile-select";
import { link, resolveTexture } from "../shared/gl";
import {
  uploadTexture,
  setUniforms,
  worldAnchor,
  cameraMetres,
  viewHeight,
  placeTile,
  drawFallback,
} from "../shared/pipeline";
import { sceneBlock } from "../shared/block";
import { meshEvictions, cachedBytes } from "../shared/mesh-cache";
import { FeatureTable, attributeLayout } from "../shared/feature-table";

/** A plain object, not a module namespace: a namespace would pull the bundler's `__export` helper into a chunk of its own. */
export const fillDeps = {
  buildFragmentShader,
  resolveUniform,
  checkUniformName,
  tableTexels,
  tableFetch,
  warnOnce,
  SunTracker,
  AnimationGate,
  probeTiles,
  probeMainMatrix,
  effectsUnsupported,
  runtimeFloor,
  notDrawnWarning,
  StaticLayer,
  VariantGate,
  isMercatorVariant,
  loadGlobe: () => import("../shared/globe"),
  acquirePool,
  releasePool,
  WorkerUnavailableError,
  selectTiles,
  link,
  resolveTexture,
  uploadTexture,
  setUniforms,
  worldAnchor,
  cameraMetres,
  viewHeight,
  placeTile,
  drawFallback,
  sceneBlock,
  meshEvictions,
  cachedBytes,
  FeatureTable,
  attributeLayout,
};

export type FillDeps = typeof fillDeps;
