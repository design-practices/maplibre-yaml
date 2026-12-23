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

import type { FieldPaint, FlowHost, FlowPaint, GridField, GridGlCustomLayer, GridLayerSpec, RenderArgs, ShaderData } from "./host";
import { ProgramCache, type LinkedProgram, type ProgramSource } from "./programs";
import { rampTexels } from "./ramp";
import { GLSL_FIELD_SAMPLER, packField, uploadField, uploadRamp, type PackedField } from "./textures";

export type { FieldPaint, FlowHost, FlowPaint, GridGlCustomLayer, GridLayerSpec, ProjectionData, RenderArgs, ShaderData } from "./host";
export { LinkedProgram, ProgramCache, fragmentSource, setProjectionUniforms, vertexSource, type ProgramSource } from "./programs";
export { evaluateRamp, parseColor, rampTexels, RAMP_SIZE, type Rgba } from "./ramp";
export { GLSL_FIELD_SAMPLER, MISSING_SENTINEL, packField, uploadField, uploadRamp, type PackedField } from "./textures";

/** Whether `gl` is a WebGL2 context — by class, or by shape when it comes from another realm (an iframe). */
export function isWebGL2(gl: unknown): gl is WebGL2RenderingContext {
  if (typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext) return true;
  const g = gl as { texStorage2D?: unknown; createTransformFeedback?: unknown } | null;
  return !!g && typeof g.texStorage2D === "function" && typeof g.createTransformFeedback === "function";
}

/** Whether a custom layer's second render argument is maplibre-gl 5+'s, not 4.x's matrix. */
function isRenderArgs(args: unknown): args is RenderArgs {
  const a = args as Partial<RenderArgs> | null;
  return !!a && typeof a === "object" && !!a.shaderData && typeof a.shaderData.variantName === "string" && !!a.defaultProjectionData;
}

/** What a {@link GridGlLayer} is built with. */
export interface GridGlLayerOptions {
  id: string;
  /** The document layer type, for wording. */
  kind: "field" | "flow";
  /** The layer's programs (programs.ts). */
  sources: Readonly<Record<string, ProgramSource>>;
  /** The paint key holding the ramp (`field-color`, `flow-color`). */
  rampKey: string;
  /** The colour the ramp falls back to when it can't be drawn. */
  fallbackColor: string;
  paint?: Record<string, unknown> | undefined;
}

type Status = "idle" | "active" | "absent";

/**
 * The shared GL core of the `field` and `flow` layers (see the module
 * notes). Subclasses supply their programs and override {@link draw} (and,
 * for offscreen work, define `prerender` calling {@link ready}); they hold
 * further GL resources through {@link createResources} /
 * {@link disposeResources}.
 */
export abstract class GridGlLayer implements GridGlCustomLayer<Record<string, unknown>> {
  readonly id: string;
  readonly type = "custom" as const;
  readonly renderingMode = "2d" as const;

  protected readonly host: FlowHost;
  protected readonly kind: "field" | "flow";
  protected paint: Record<string, unknown>;
  protected status: Status = "idle";
  protected gl: WebGL2RenderingContext | null = null;
  protected programs: ProgramCache | null = null;
  /** The field being drawn, its packing and texture. */
  protected field: GridField | undefined;
  protected packed: PackedField | null = null;
  protected fieldTexture: WebGLTexture | null = null;
  /** The ramp texture, and the domain it spans. */
  protected rampTexture: WebGLTexture | null = null;
  protected rampDomain: [number, number] = [0, 0];

  private readonly sources: Readonly<Record<string, ProgramSource>>;
  private readonly rampKey: string;
  private readonly fallbackColor: string;
  private fieldGiven = false;
  private fieldDirty = true;
  private rampDirty = true;
  private lost = false;
  private readonly said = new Set<string>();

  constructor(host: FlowHost, options: GridGlLayerOptions) {
    this.host = host;
    this.id = options.id;
    this.kind = options.kind;
    this.sources = options.sources;
    this.rampKey = options.rampKey;
    this.fallbackColor = options.fallbackColor;
    this.paint = { ...(options.paint ?? {}) };
  }

  // -------------------------------------------------------------- the contract

  onAdd(_map: unknown, gl: WebGLRenderingContext | WebGL2RenderingContext): void {
    if (this.status !== "idle") return;
    if (!isWebGL2(gl)) {
      this.absent("the map isn't drawing with WebGL2, which this layer needs");
      return;
    }
    if (!this.fieldGiven) this.field = this.host.getField();
    this.gl = gl;
    this.fieldDirty = this.rampDirty = true;
    this.host.map.on("webglcontextlost", this.onContextLost);
    this.host.map.on("webglcontextrestored", this.onContextRestored);
    this.status = "active";
    this.host.map.triggerRepaint();
  }

  render(gl: WebGLRenderingContext | WebGL2RenderingContext, args: RenderArgs): void {
    if (this.ready(gl, args)) this.draw(gl as WebGL2RenderingContext, args);
  }

  onRemove(): void {
    this.host.map.off("webglcontextlost", this.onContextLost);
    this.host.map.off("webglcontextrestored", this.onContextRestored);
    this.release();
    if (this.status === "active") this.status = "idle";
  }

  setField(field: GridField | undefined): void {
    this.fieldGiven = true;
    if (field === this.field) return;
    this.field = field;
    this.fieldDirty = this.rampDirty = true;
    if (this.status === "active") this.host.map.triggerRepaint();
  }

  setPaint(paint: Record<string, unknown> | undefined): void {
    this.paint = { ...(paint ?? {}) };
    this.rampDirty = true;
    this.paintChanged();
    if (this.status === "active") this.host.map.triggerRepaint();
  }

  // -------------------------------------------------------------- for subclasses

  /**
   * Whether this frame can draw: the layer is active on a live context, the
   * render arguments are maplibre-gl 5+'s, the field and ramp are uploaded
   * and every program is linked for this variant. While a program links it
   * answers false and asks for another frame.
   */
  protected ready(gl: WebGLRenderingContext | WebGL2RenderingContext, args: RenderArgs): boolean {
    if (this.status !== "active" || this.lost) return false;
    if (!isRenderArgs(args)) {
      this.absent("it needs maplibre-gl 5 or later, which hands custom layers the map's projection");
      return false;
    }
    const gl2 = gl as WebGL2RenderingContext;
    if (!this.programs || this.gl !== gl2) this.build(gl2);
    if (this.fieldDirty) this.uploadField(gl2);
    if (!this.packed || this.packed.empty) return false;
    if (this.rampDirty) this.uploadRamp(gl2);
    let pending = false;
    for (const name of this.programs!.names) {
      if (!this.programs!.get(name, args.shaderData)) pending = true;
      if (this.status !== "active") return false; // a link failed: absent
    }
    if (pending) {
      this.host.map.triggerRepaint();
      return false;
    }
    return true;
  }

  /** A linked program for this frame's variant (after {@link ready} answered true, never null). */
  protected program(name: string, shaderData: ShaderData): LinkedProgram | null {
    return this.programs?.get(name, shaderData) ?? null;
  }

  /** Draw the frame (`render`, after {@link ready}). */
  protected abstract draw(gl: WebGL2RenderingContext, args: RenderArgs): void;

  /** Make the layer's own GL resources (buffers, framebuffers) on a new or restored context. */
  protected createResources(_gl: WebGL2RenderingContext): void {}

  /** Delete them (`onRemove`); on a lost context, only drop them. */
  protected disposeResources(_gl: WebGL2RenderingContext | null, _lost: boolean): void {}

  /** The field changed (after its texture is uploaded). */
  protected fieldChanged(): void {}

  /** The paint changed. */
  protected paintChanged(): void {}

  /** The domain the ramp spans for a packed field. */
  protected domainOf(packed: PackedField): [number, number] {
    return packed.range;
  }

  /** The ramp when the document gives none. */
  protected defaultRamp(_domain: [number, number]): unknown {
    return this.fallbackColor;
  }

  /** Say `message` once (the host's notice). */
  protected say(message: string): void {
    if (this.said.has(message)) return;
    this.said.add(message);
    this.host.warn(message);
  }

  /** Stop drawing for good and say why, once. */
  protected absent(reason: string): void {
    if (this.status === "absent") return;
    this.say(`The ${this.kind} layer "${this.id}" is not drawn (${reason}); the rest of the map renders.`);
    this.release();
    this.status = "absent";
  }

  // -------------------------------------------------------------- internals

  private build(gl: WebGL2RenderingContext): void {
    this.release();
    this.gl = gl;
    this.programs = new ProgramCache(gl, this.sources, (message) => this.absent(message));
    this.fieldDirty = this.rampDirty = true;
    this.createResources(gl);
  }

  private uploadField(gl: WebGL2RenderingContext): void {
    this.fieldDirty = false;
    this.packed = this.field ? packField(this.field) : null;
    if (!this.packed || this.packed.empty) return;
    this.fieldTexture = uploadField(gl, this.packed, this.fieldTexture);
    this.rampDirty = true;
    this.fieldChanged();
  }

  private uploadRamp(gl: WebGL2RenderingContext): void {
    this.rampDirty = false;
    const domain = this.domainOf(this.packed!);
    this.rampDomain = domain;
    const given = this.paint[this.rampKey];
    const { data, problem } = rampTexels(given === undefined ? this.defaultRamp(domain) : given, domain, this.fallbackColor);
    if (problem) this.say(`The ${this.kind} layer "${this.id}": ${this.rampKey}: ${problem}; it draws in ${this.fallbackColor} instead.`);
    this.rampTexture = uploadRamp(gl, data, this.rampTexture);
  }

  /** Delete (or, on a lost context, drop) every GL handle. */
  private release(lost = false): void {
    const gl = this.gl;
    if (!lost && gl) {
      this.programs?.dispose();
      if (this.fieldTexture) gl.deleteTexture(this.fieldTexture);
      if (this.rampTexture) gl.deleteTexture(this.rampTexture);
    }
    if (this.programs || this.fieldTexture || this.rampTexture) this.disposeResources(lost ? null : gl, lost);
    this.programs = null;
    this.fieldTexture = null;
    this.rampTexture = null;
    this.packed = null;
    this.fieldDirty = this.rampDirty = true;
  }

  private readonly onContextLost = (): void => {
    this.lost = true;
    this.release(true);
  };

  private readonly onContextRestored = (): void => {
    this.lost = false;
    if (this.status === "active") this.host.map.triggerRepaint();
  };
}

// ---------------------------------------------------------------------------
// The two layers. Their drawing is the field layer's (U3) and the flow
// layer's (U4); here each links one program over the shared sampler, so the
// pipeline — variants, uploads, absence — runs end to end.
// ---------------------------------------------------------------------------

const PASS_VERTEX = "in vec2 a_pos;\nvoid main() { gl_Position = projectTile(a_pos); }";
const PASS_FRAGMENT =
  GLSL_FIELD_SAMPLER +
  "uniform vec2 u_ramp_domain;\nout vec4 fragColor;\nvoid main() {\n  vec2 v;\n  fragColor = flow_field_sample(vec2(0.0), v) ? flow_ramp(length(v), u_ramp_domain) : vec4(0.0);\n}";

/** A `field` layer: colours a scalar grid with `field-color` over `["field-value"]`. */
class FieldLayer extends GridGlLayer {
  constructor(host: FlowHost, spec: GridLayerSpec<FieldPaint>) {
    super(host, {
      id: spec.id,
      kind: "field",
      sources: { draw: { vertex: PASS_VERTEX, fragment: PASS_FRAGMENT } },
      rampKey: "field-color",
      fallbackColor: "#808080",
      paint: spec.paint,
    });
  }

  /** Grey across the values: black at the least, white at the most. */
  protected override defaultRamp(domain: [number, number]): unknown {
    return ["interpolate", ["linear"], ["field-value"], domain[0], "#000000", domain[1], "#ffffff"];
  }

  protected override draw(): void {
    // The tessellated lon/lat mesh is U3's.
  }
}

/** A `flow` layer: particles over a vector grid, `flow-color` over `["flow-speed"]`. */
class FlowLayer extends GridGlLayer {
  constructor(host: FlowHost, spec: GridLayerSpec<FlowPaint>) {
    super(host, {
      id: spec.id,
      kind: "flow",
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
