/**
 * @file The shared GL core of the `field` and `flow` custom layers (flow and field layers U2)
 * @module @maplibre-yaml/core/formats/lib/flow/base
 *
 * @description
 * {@link GridGlLayer}: the lifecycle, the WebGL2 check, the program cache per
 * projection variant, the field and ramp textures, field swaps in place
 * (R11) and context-loss recovery — see the chunk's notes (index.ts). Its
 * own module so each layer's file can extend it without an import cycle
 * through the chunk entry.
 */

import type { FlowHost, GridField, GridGlCustomLayer, RenderArgs, ShaderData } from "./host";
import { ProgramCache, type LinkedProgram, type ProgramSource } from "./programs";
import { rampTexels } from "./ramp";
import { packField, uploadField, uploadRamp, type PackedField } from "./textures";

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
  /**
   * The kind of field the layer draws. The parser refuses a mismatch only
   * when the source's encoding says its kind; otherwise (`nullschool-json`,
   * a geotiff without `bands:`) it is checked here, once decoded.
   */
  needs: "scalar" | "vector";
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
  private readonly needs: "scalar" | "vector";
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
    this.needs = options.needs;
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

  /**
   * Bind the field (unit 0) and ramp (unit 1) textures and set the shared
   * sampler's uniforms (`u_field*`, `u_ramp`, `u_ramp_domain`) on the bound
   * program, each only when it has it.
   */
  protected bindFieldTextures(gl: WebGL2RenderingContext, program: LinkedProgram): void {
    const packed = this.packed!;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.fieldTexture);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.rampTexture);
    const at = (name: string) => program.uniform(name);
    let loc = at("u_field");
    if (loc !== null) gl.uniform1i(loc, 0);
    loc = at("u_ramp");
    if (loc !== null) gl.uniform1i(loc, 1);
    loc = at("u_field_size");
    if (loc !== null) gl.uniform2f(loc, packed.width, packed.height);
    loc = at("u_field_wrap");
    if (loc !== null) gl.uniform1f(loc, packed.wrap);
    loc = at("u_field_geo");
    if (loc !== null) gl.uniform4f(loc, packed.geo[0], packed.geo[1], packed.geo[2], packed.geo[3]);
    loc = at("u_ramp_domain");
    if (loc !== null) gl.uniform2f(loc, this.rampDomain[0], this.rampDomain[1]);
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
    const field = this.field;
    if (field && field.kind !== this.needs) {
      const other = this.kind === "field" ? "a flow layer to animate it" : "a field layer to colour it";
      this.absent(`it draws a ${this.needs} grid, and its source holds a ${field.kind} one: use ${other}`);
      return;
    }
    this.packed = field ? packField(field) : null;
    if (!this.packed || this.packed.empty) return;
    // texImage2D fails without a word past the device's limit, leaving the texture reading 0 everywhere.
    const max = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    if (this.packed.width > max || this.packed.height > max) {
      const { width, height } = this.packed;
      this.absent(`its grid is ${width} × ${height} nodes, larger than this device's largest texture (${max} × ${max})`);
      return;
    }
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
    // maplibre-gl 6's worker restart fires the event on a live context: its
    // objects are still there, and only deleting them frees them.
    this.release(this.gl?.isContextLost?.() !== false);
  };

  private readonly onContextRestored = (): void => {
    this.lost = false;
    if (this.status === "active") this.host.map.triggerRepaint();
  };
}
