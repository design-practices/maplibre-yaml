/**
 * @file What the fills implementation draws with, handed over by the stub
 * @module @maplibre-yaml/effects/backends/fills
 *
 * @description
 * Every runtime module the lazy `backends/fills.js` needs that the main
 * bundle already carries (the extrusions backend draws with the same
 * pipeline). The stub (index.ts) passes `fillDeps` to `attachFill(ctx, deps)`, so the lazy chunk imports none of these modules
 * itself: the bundler then keeps them in the main chunk instead of
 * splitting them into a third file both would import.
 */
import { buildFragmentShader, resolveUniform, checkUniformName } from "../../glsl";
import { warnOnce } from "../../log";
import { SunTracker } from "../../light";
import { AnimationGate } from "../../animation";
import { probeTiles, probeMainMatrix, isMercator, hasTerrain } from "../shared/adapter";
import { StaticLayer } from "../shared/static-layer";
import { acquirePool, releasePool, WorkerUnavailableError } from "../shared/workers";
import { selectTiles } from "../shared/tile-select";
import { link, resolveTexture } from "../shared/gl";
import { uploadTexture, setUniforms, worldAnchor, placeTile, drawFallback } from "../shared/pipeline";

/** A plain object, not a module namespace: a namespace would pull the bundler's `__export` helper into a chunk of its own. */
export const fillDeps = {
  buildFragmentShader,
  resolveUniform,
  checkUniformName,
  warnOnce,
  SunTracker,
  AnimationGate,
  probeTiles,
  probeMainMatrix,
  isMercator,
  hasTerrain,
  StaticLayer,
  acquirePool,
  releasePool,
  WorkerUnavailableError,
  selectTiles,
  link,
  resolveTexture,
  uploadTexture,
  setUniforms,
  worldAnchor,
  placeTile,
  drawFallback,
};

export type FillDeps = typeof fillDeps;
