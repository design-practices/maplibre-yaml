/**
 * @file The `flow` and `field` custom layers, as the `flow` on-demand chunk (flow and field layers U2)
 * @module @maplibre-yaml/core/formats/lib/flow
 *
 * @description
 * A `flow` layer animates particles over a vector `type: grid` source; a
 * `field` layer colours a scalar one. Both are MapLibre custom layers whose
 * id is the document layer's (KTD2), built here, in `chunks/flow.js`, which
 * imports core as types only and never imports maplibre-gl (KTD1): the
 * renderer loads it through the seam (formats/decoders.ts) and calls
 * {@link createFieldLayer} / {@link createFlowLayer} with a
 * {@link FlowHost} — the source's field, a way to warn, the map.
 *
 * {@link GridGlLayer} is what both share: the lifecycle, the WebGL2 check,
 * the program cache per projection variant (programs.ts), the field and
 * ramp textures (textures.ts, ramp.ts), field swaps in place (R11) and
 * context-loss recovery. A layer that can't draw — no WebGL2, a maplibre-gl
 * whose render arguments carry no projection (below 5), a shader the device
 * won't link — says so once through the host and draws nothing, and the rest
 * of the map renders (R9). A document never carries shader code (R10): the
 * shaders are this chunk's, every knob a value.
 *
 * MapLibre doesn't call `onAdd` again after a lost context, and its handles
 * die with it: the layer listens for `webglcontextlost` /
 * `webglcontextrestored` itself, drops its handles on loss and rebuilds them
 * on the next frame after restore. (maplibre-gl 6 instead removes custom
 * layers on loss — `onRemove` — and the renderer re-adds them: `onAdd` after
 * `onRemove` starts afresh.)
 */

import type { FieldPaint, FlowHost, FlowPaint, GridGlCustomLayer, GridLayerSpec } from "./host";
import { FieldLayer } from "./field-layer";
import { FlowLayer } from "./flow-layer";

export type { FieldPaint, FlowHost, FlowPaint, GridGlCustomLayer, GridLayerSpec, ProjectionData, RenderArgs, ShaderData } from "./host";
export { GridGlLayer, isWebGL2, type GridGlLayerOptions } from "./base";
export { FieldLayer, visibleWorldCopies } from "./field-layer";
export { buildFieldMesh, meshKey, type FieldMesh } from "./mesh";
export { LinkedProgram, ProgramCache, fragmentSource, setProjectionUniforms, vertexSource, type ProgramSource } from "./programs";
export { evaluateRamp, parseColor, rampTexels, RAMP_SIZE, type Rgba } from "./ramp";
export { GLSL_FIELD_SAMPLER, MISSING_SENTINEL, packField, uploadField, uploadRamp, type PackedField } from "./textures";
export { FlowLayer } from "./flow-layer";
export { flowPrograms, particleCount, PARTICLE_CAP, PIXELS_PER_SECOND, REFERENCE_AREA } from "./particles";
export { buildSpawnTable, worldCopiesAt, SPAWN_TABLE_SIZE, type SpawnMap, type SpawnTable } from "./spawn";
export {
  FADE_BIAS,
  FADE_BIAS_CHANCE,
  FrameClock,
  MIN_FADE_LOSS,
  planFrame,
  runFrame,
  trailFade,
  type FramePlan,
  type TrailFade,
} from "./step-policy";

// The two layers: the field layer is field-layer.ts (U3), the flow layer flow-layer.ts (U4).

/** A `field` layer for the renderer to `addLayer` (its id is the document layer's). */
export function createFieldLayer(host: FlowHost, spec: GridLayerSpec<FieldPaint>): GridGlCustomLayer<FieldPaint> {
  return new FieldLayer(host, spec) as GridGlCustomLayer<FieldPaint>;
}

/** A `flow` layer for the renderer to `addLayer` (its id is the document layer's). */
export function createFlowLayer(host: FlowHost, spec: GridLayerSpec<FlowPaint>): GridGlCustomLayer<FlowPaint> {
  return new FlowLayer(host, spec) as GridGlCustomLayer<FlowPaint>;
}
