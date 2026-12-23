/**
 * @file Shader programs per projection variant, and the projection uniforms (flow and field layers U2)
 * @module @maplibre-yaml/core/formats/lib/flow/programs
 *
 * @description
 * Projection comes only from MapLibre's custom-layer prelude (KTD3): a
 * projected vertex shader is `#version 300 es`, `shaderData.vertexShaderPrelude`,
 * `shaderData.define`, then a body that calls `projectTile()`. The contract
 * hands over only the current projection's prelude, so a program is
 * compiled the first time its `shaderData.variantName` is seen and cached by
 * it — a globe map meets both `globe` and `mercator`, since it flips to
 * Mercator at the end of the transition. Programs that don't project (a
 * transform-feedback step, a screen-space pass) are compiled once.
 *
 * With `KHR_parallel_shader_compile` the link runs off the main thread: the
 * cache answers null (the layer skips drawing and keeps repainting) until
 * `COMPLETION_STATUS_KHR` says it is done, and never asks for a compile or
 * link status before then (that would block). Without the extension the
 * link is checked at once.
 *
 * Never redeclare what the prelude declares (`u_projection_matrix`, and on
 * 6.x's globe `out highp float v_projection_tile_x`). Uniform locations are
 * looked up null-safely: the Mercator prelude declares only
 * `u_projection_matrix`, and a driver drops uniforms a program doesn't use.
 */

import type { ProjectionData, ShaderData } from "./host";

/** One program's source. */
export interface ProgramSource {
  /** The vertex body (after the prelude, when projected). */
  vertex: string;
  /** The fragment body (after `#version 300 es` and `precision highp float;`). */
  fragment: string;
  /** Whether the vertex body calls `projectTile()` (default true): compiled per variant. */
  projected?: boolean;
  /** Transform-feedback outputs, set before linking. */
  feedback?: { varyings: string[]; mode: "separate" | "interleaved" };
}

/** A projected vertex shader's source for a variant. */
export function vertexSource(shaderData: ShaderData, body: string): string {
  return `#version 300 es\n${shaderData.vertexShaderPrelude}\n${shaderData.define}\n${body}`;
}

/** A fragment shader's (or an unprojected vertex shader's) source. */
export function fragmentSource(body: string): string {
  return `#version 300 es\nprecision highp float;\n${body}`;
}

/** A linked program, with its uniform and attribute locations looked up once each. */
export class LinkedProgram {
  private readonly uniforms = new Map<string, WebGLUniformLocation | null>();
  private readonly attributes = new Map<string, number>();

  constructor(
    private readonly gl: WebGL2RenderingContext,
    readonly program: WebGLProgram
  ) {}

  /** The uniform's location, or null when the program has no such (active) uniform. */
  uniform(name: string): WebGLUniformLocation | null {
    let loc = this.uniforms.get(name);
    if (loc === undefined) {
      loc = this.gl.getUniformLocation(this.program, name);
      this.uniforms.set(name, loc);
    }
    return loc;
  }

  /** The attribute's location, or -1. */
  attribute(name: string): number {
    let loc = this.attributes.get(name);
    if (loc === undefined) {
      loc = this.gl.getAttribLocation(this.program, name);
      this.attributes.set(name, loc);
    }
    return loc;
  }
}

/** A program on its way: compiling and linking, linked, or failed. */
interface Entry {
  state: "pending" | "ready" | "failed";
  program: WebGLProgram | null;
  shaders: WebGLShader[];
  linked?: LinkedProgram;
}

/** The parallel-compile extension's completion query, when the context has it. */
interface ParallelCompile {
  COMPLETION_STATUS_KHR: number;
}

/**
 * The programs of one layer on one context, compiled per variant on first
 * sight (see the module notes). `onError` hears each failed link once, with
 * the driver's log.
 */
export class ProgramCache {
  private readonly entries = new Map<string, Entry>();
  private readonly parallel: ParallelCompile | null;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly sources: Readonly<Record<string, ProgramSource>>,
    private readonly onError: (message: string) => void
  ) {
    this.parallel = (gl.getExtension("KHR_parallel_shader_compile") as ParallelCompile | null) ?? null;
  }

  /** The program's names. */
  get names(): string[] {
    return Object.keys(this.sources);
  }

  /**
   * Program `name` for this variant: linked, or null while it compiles (or
   * after it failed). The first call for a variant starts the compile.
   */
  get(name: string, shaderData: ShaderData): LinkedProgram | null {
    const source = this.sources[name];
    if (!source) return null;
    const projected = source.projected !== false;
    const key = projected ? `${name}\u0000${shaderData.variantName}` : name;
    let entry = this.entries.get(key);
    if (!entry) {
      entry = this.start(source, projected ? shaderData : undefined);
      this.entries.set(key, entry);
    }
    if (entry.state === "pending") this.poll(entry, name, projected ? shaderData.variantName : undefined);
    return entry.state === "ready" ? entry.linked! : null;
  }

  /** Delete every program and shader made (a lost context's handles are already dead: harmless). */
  dispose(): void {
    const gl = this.gl;
    for (const entry of this.entries.values()) {
      for (const shader of entry.shaders) gl.deleteShader(shader);
      if (entry.program) gl.deleteProgram(entry.program);
    }
    this.entries.clear();
  }

  private start(source: ProgramSource, shaderData: ShaderData | undefined): Entry {
    const gl = this.gl;
    const vs = gl.createShader(gl.VERTEX_SHADER)!;
    const fs = gl.createShader(gl.FRAGMENT_SHADER)!;
    gl.shaderSource(vs, shaderData ? vertexSource(shaderData, source.vertex) : fragmentSource(source.vertex));
    gl.shaderSource(fs, fragmentSource(source.fragment));
    gl.compileShader(vs);
    gl.compileShader(fs);
    const program = gl.createProgram()!;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    if (source.feedback) {
      gl.transformFeedbackVaryings(
        program,
        source.feedback.varyings,
        source.feedback.mode === "separate" ? gl.SEPARATE_ATTRIBS : gl.INTERLEAVED_ATTRIBS
      );
    }
    gl.linkProgram(program);
    return { state: "pending", program, shaders: [vs, fs] };
  }

  private poll(entry: Entry, name: string, variant: string | undefined): void {
    const gl = this.gl;
    const program = entry.program!;
    if (this.parallel && !gl.getProgramParameter(program, this.parallel.COMPLETION_STATUS_KHR)) return;
    // Done: the shaders can go (the program keeps what it linked).
    const [vs, fs] = entry.shaders as [WebGLShader, WebGLShader];
    if (gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      entry.shaders = [];
      entry.state = "ready";
      entry.linked = new LinkedProgram(gl, program);
      return;
    }
    const log = [gl.getProgramInfoLog(program), gl.getShaderInfoLog(vs), gl.getShaderInfoLog(fs)]
      .filter((s) => s && s.trim())
      .join(" ");
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    gl.deleteProgram(program);
    entry.shaders = [];
    entry.program = null;
    entry.state = "failed";
    this.onError(`its ${name} shader${variant ? ` (${variant})` : ""} didn't compile on this device: ${log || "no log"}`);
  }
}

/** `values` as float32, for `uniform*fv` (6.x hands over float64 matrices). */
function f32(values: ArrayLike<number>): Float32Array {
  return values instanceof Float32Array ? values : Float32Array.from(values);
}

/**
 * Set MapLibre's projection uniforms from `args.defaultProjectionData` on the
 * bound program — each only when the program has it (see the module notes).
 * Call after `gl.useProgram(program.program)`.
 */
export function setProjectionUniforms(gl: WebGL2RenderingContext, program: LinkedProgram, data: ProjectionData): void {
  const matrix = (name: string, value: ArrayLike<number>) => {
    const loc = program.uniform(name);
    if (loc !== null) gl.uniformMatrix4fv(loc, false, f32(value));
  };
  const vec4 = (name: string, value: ArrayLike<number>) => {
    const loc = program.uniform(name);
    if (loc !== null) gl.uniform4fv(loc, f32(value));
  };
  matrix("u_projection_matrix", data.mainMatrix);
  matrix("u_projection_fallback_matrix", data.fallbackMatrix);
  vec4("u_projection_tile_mercator_coords", data.tileMercatorCoords);
  vec4("u_projection_clipping_plane", data.clippingPlane);
  const transition = program.uniform("u_projection_transition");
  if (transition !== null) gl.uniform1f(transition, data.projectionTransition);
}
