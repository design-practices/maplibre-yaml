/**
 * @file What the line implementation draws with
 * @module @maplibre-yaml/effects/backends/lines
 *
 * @description
 * Every runtime module the lazy `backends/lines.js` shares with the other
 * backends, as one object `attachLine(ctx, deps = lineDeps)` reads — so a
 * test can hand the implementation its own (fills/deps.ts is the model).
 */
import { assembleFragment, resolveUniform, checkUniformName } from "../../glsl";
import { warnOnce } from "../../log";
import { SunTracker } from "../../light";
import { AnimationGate } from "../../animation";
import { probeTiles, probeMainMatrix } from "../shared/adapter";
import { effectsUnsupported, runtimeFloor, notDrawnWarning } from "../shared/guard";
import { StaticLayer } from "../shared/static-layer";
import { VariantGate } from "../shared/projection";
import { acquirePool, releasePool, WorkerUnavailableError } from "../shared/workers";
import { selectTiles } from "../shared/tile-select";
import { link, resolveTexture } from "../shared/gl";
import { uploadTexture, setUniforms, worldAnchor, cameraMetres, viewHeight, placeTile, drawFallback } from "../shared/pipeline";
import { attributeLayout } from "../shared/feature-table";
import { zoomFactor } from "../extrusions/interp";
import { sceneBlock } from "../shared/block";
import { meshEvictions, cachedBytes } from "../shared/mesh-cache";

/** A plain object, not a module namespace (see fills/deps.ts). */
export const lineDeps = {
  assembleFragment,
  resolveUniform,
  checkUniformName,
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
  attributeLayout,
  zoomFactor,
  sceneBlock,
  meshEvictions,
  cachedBytes,
};

export type LineDeps = typeof lineDeps;
