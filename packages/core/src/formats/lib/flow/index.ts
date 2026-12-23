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

import type { FieldPaint, FlowHost, FlowPaint, GridGlCustomLayer, GridLayerSpec, RenderArgs } from "./host";
import { GridGlLayer } from "./base";
import { FieldLayer } from "./field-layer";
import { GLSL_FIELD_SAMPLER, type PackedField } from "./textures";

export type { FieldPaint, FlowHost, FlowPaint, GridGlCustomLayer, GridLayerSpec, ProjectionData, RenderArgs, ShaderData } from "./host";
export { GridGlLayer, isWebGL2, type GridGlLayerOptions } from "./base";
export { FieldLayer, visibleWorldCopies } from "./field-layer";
export { buildFieldMesh, meshKey, type FieldMesh } from "./mesh";
export { LinkedProgram, ProgramCache, fragmentSource, setProjectionUniforms, vertexSource, type ProgramSource } from "./programs";
export { evaluateRamp, parseColor, rampTexels, RAMP_SIZE, type Rgba } from "./ramp";
export { GLSL_FIELD_SAMPLER, MISSING_SENTINEL, packField, uploadField, uploadRamp, type PackedField } from "./textures";

// ---------------------------------------------------------------------------
// The two layers. The field layer is field-layer.ts (U3). The flow layer's
// drawing is U4's; here it links one program over the shared sampler, so the
// pipeline — variants, uploads, absence — runs end to end.
// ---------------------------------------------------------------------------

const PASS_VERTEX = "in vec2 a_pos;\nvoid main() { gl_Position = projectTile(a_pos); }";
const PASS_FRAGMENT =
  GLSL_FIELD_SAMPLER +
  "uniform vec2 u_ramp_domain;\nout vec4 fragColor;\nvoid main() {\n  vec2 v;\n  fragColor = flow_field_sample(vec2(0.0), v) ? flow_ramp(length(v), u_ramp_domain) : vec4(0.0);\n}";

/** A `flow` layer: particles over a vector grid, `flow-color` over `["flow-speed"]`. */
class FlowLayer extends GridGlLayer {
  constructor(host: FlowHost, spec: GridLayerSpec<FlowPaint>) {
    super(host, {
      id: spec.id,
      kind: "flow",
      needs: "vector",
      sources: { draw: { vertex: PASS_VERTEX, fragment: PASS_FRAGMENT } },
      rampKey: "flow-color",
      fallbackColor: "#ffffff",
      paint: spec.paint,
    });
  }

  /** The ramp spans `[0, max speed]`. */
  protected override domainOf(packed: PackedField): [number, number] {
    return [0, packed.range[1]];
  }

  /** The particle step and the trail texture (KTD7) run offscreen, before the frame. */
  prerender(gl: WebGLRenderingContext | WebGL2RenderingContext, args: RenderArgs): void {
    if (!this.ready(gl, args)) return;
    // The transform-feedback step and the trail fade are U4's.
  }

  protected override draw(): void {
    // Compositing the trails is U4's.
  }
}

/** A `field` layer for the renderer to `addLayer` (its id is the document layer's). */
export function createFieldLayer(host: FlowHost, spec: GridLayerSpec<FieldPaint>): GridGlCustomLayer<FieldPaint> {
  return new FieldLayer(host, spec) as GridGlCustomLayer<FieldPaint>;
}

/** A `flow` layer for the renderer to `addLayer` (its id is the document layer's). */
export function createFlowLayer(host: FlowHost, spec: GridLayerSpec<FlowPaint>): GridGlCustomLayer<FlowPaint> {
  return new FlowLayer(host, spec) as GridGlCustomLayer<FlowPaint>;
}
