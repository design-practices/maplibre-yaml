/**
 * @file The screen layer (ml-3mwb U8, KTD6): full-frame passes over the drawn map
 * @module @maplibre-yaml/effects/backends/screen
 *
 * @description
 * In the lazy `backends/screen.js` chunk. One `renderingMode: "2d"` custom
 * layer per placement (the top of the stack, or directly below a pass's
 * `before:` layer). In `render` it:
 *
 * 1. copies the frame MapLibre has drawn so far into a texture with
 *    `copyTexSubImage2D` from the bound default framebuffer. That is legal
 *    from a multisampled drawing buffer in WebGL2 and needs no resolve
 *    (spike S2: exact on maplibre-gl 5.24, 6.12 and 6.23 with `antialias`
 *    on and off, no GL error);
 * 2. runs each pass's fragment on one full-screen triangle, depth, stencil
 *    and blend off, ping-ponging between two textures. The last pass
 *    writes back to the framebuffer it found;
 * 3. a pass that asked for `glow` first gets a quarter-resolution bright
 *    pass and a separable blur of its input (bloom, halation).
 *
 * It never asks MapLibre for depth: `edges` works on color differences.
 *
 * **What `before:` protects** (S2): layers from `before:` upward that
 * MapLibre draws in its translucent pass (symbols, lines, circles,
 * extrusions, translucent fills) are drawn after the pass and stay crisp.
 * Opaque fills and backgrounds *below the first 3D layer* are drawn in
 * MapLibre's opaque pass, before every translucent-pass layer whatever
 * their order, so the pass processes them too. The layer warns once when
 * such a layer sits between `before:` and the first 3D layer.
 *
 * Animated passes (grain) follow the animation policy every animated
 * backend shares (`AnimationGate`, R19). Globe and terrain suspend the
 * layer; a lost WebGL context re-adds it on restore.
 */

import type { CustomLayerInterface, Map as MapLibreMap } from "maplibre-gl";
import type { ResolvedUniform } from "../../glsl";
import { AnimationGate } from "../../animation";
import { warnOnce } from "../../log";
import { hasTerrain, isMercator, layerOrder } from "../extrusions/adapter";
import {
  SCREEN_VERTEX_SHADER,
  GLOW_BLUR_SHADER,
  GLOW_BRIGHT_SHADER,
  buildScreenShader,
} from "./shader";

/** One pass, resolved by the scene module (params parsed, uniforms inferred). */
export interface ScreenPassSpec {
  type: string;
  fragment: string;
  uniforms: ResolvedUniform[];
  glow: { threshold: number; radius: number } | null;
  animated: boolean;
}

/** One placement: the passes that run at the same point of the layer stack, in document order. */
export interface ScreenLayerSpec {
  /** The custom layer's id. */
  id: string;
  /** Run below this layer; undefined: the top of the stack. */
  before?: string;
  passes: ScreenPassSpec[];
}

/** The id prefix every screen layer carries (placement upkeep leaves its peers alone). */
export const SCREEN_LAYER_PREFIX = "::fx-screen";

type Status = "pending" | "active" | "suspended" | "absent" | "detached";

interface Target {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
  w: number;
  h: number;
}

interface Program {
  program: WebGLProgram;
  loc: Map<string, WebGLUniformLocation | null>;
}

function compile(gl: WebGL2RenderingContext, type: number, src: string, label: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error(`${label}: could not create a shader`);
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`${label} failed to compile: ${log}`);
  }
  return shader;
}

function link(gl: WebGL2RenderingContext, fs: string, label: string): Program {
  const vs = compile(gl, gl.VERTEX_SHADER, SCREEN_VERTEX_SHADER, label);
  const frag = compile(gl, gl.FRAGMENT_SHADER, fs, label);
  const program = gl.createProgram();
  if (!program) throw new Error(`${label}: could not create a program`);
  gl.attachShader(program, vs);
  gl.attachShader(program, frag);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(frag);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(`${label} failed to link: ${gl.getProgramInfoLog(program)}`);
  }
  return { program, loc: new Map() };
}

function uniform(gl: WebGL2RenderingContext, p: Program, name: string): WebGLUniformLocation | null {
  if (!p.loc.has(name)) p.loc.set(name, gl.getUniformLocation(p.program, name));
  return p.loc.get(name)!;
}

/** A paint property that is a plain constant (not an expression), or undefined. */
function constant(value: unknown): unknown {
  return Array.isArray(value) || (value !== null && typeof value === "object") ? Symbol.for("expr") : value;
}

/** Whether a color string is certainly opaque (rgba/hsla with alpha < 1 and `transparent` are not). */
function opaqueColor(value: unknown): boolean {
  if (value === undefined) return true;
  if (typeof value !== "string") return false;
  const v = value.trim().toLowerCase();
  if (v === "transparent") return false;
  const m = /^(?:rgba|hsla)\((.*)\)$/.exec(v);
  if (m) {
    const parts = m[1]!.split(/[\s,/]+/).filter(Boolean);
    const a = parseFloat(parts[3] ?? "1");
    return !(a < 1);
  }
  return true;
}

/**
 * The layers above `screenId` that MapLibre draws in its opaque pass, so
 * the pass processes them although they sit above it (S2): visible fill and
 * background layers with a constant opaque color, opacity 1 and no pattern,
 * below the first 3D layer. Empty when the screen layer is above that
 * layer (nothing above it is in the opaque pass) or at the top.
 */
export function opaqueLayersAbove(map: MapLibreMap, screenId: string): string[] {
  const order = layerOrder(map);
  const at = order.indexOf(screenId);
  if (at < 0) return [];
  const is3D = (id: string): boolean => {
    const layer = map.getLayer(id) as unknown as { type?: string; is3D?: () => boolean } | undefined;
    if (!layer) return false;
    if (typeof layer.is3D === "function") return layer.is3D();
    return layer.type === "fill-extrusion";
  };
  let cutoff = order.findIndex(is3D);
  if (cutoff < 0) cutoff = order.length;
  if (at >= cutoff) return [];
  const out: string[] = [];
  for (const id of order.slice(at + 1, cutoff)) {
    const layer = map.getLayer(id) as unknown as { type?: string } | undefined;
    const type = layer?.type;
    if (type !== "fill" && type !== "background") continue;
    if (map.getLayoutProperty(id, "visibility") === "none") continue;
    const opacity = constant(map.getPaintProperty(id, `${type}-opacity`));
    const pattern = map.getPaintProperty(id, `${type}-pattern`);
    const color = constant(map.getPaintProperty(id, `${type}-color`));
    if (pattern !== undefined && pattern !== null) continue;
    if (opacity !== undefined && opacity !== 1) continue;
    if (!opaqueColor(color)) continue;
    out.push(id);
  }
  return out;
}

/** One screen custom layer: a placement and its passes. */
export class ScreenLayer {
  status: Status = "pending";
  reason?: string;
  readonly id: string;
  readonly before: string | undefined;
  readonly stats = {
    /** Frames the layer processed. */
    frames: 0,
    /** Full-screen draws (passes, glow steps). */
    draws: 0,
    /** Frame copies (one per processed frame). */
    copies: 0,
    /** Wall time of the last processed frame's GL calls, ms (meaningful with `fence`). */
    lastPassMs: 0,
    /** Frames timed between 1-px readPixels fences. */
    fencedFrames: 0,
    /** Sum of the fenced frames' times, ms. */
    fencedMs: 0,
    width: 0,
    height: 0,
    /** 1 when the layer sits where it was placed (directly below `before`, or on top). */
    placementOk: 0,
  };
  /** Time each frame between 1-px readPixels fences (perf harness; `gl.finish()` does not wait in Chromium). */
  fence = false;
  /** Sweep `gl.getError()` after each step (debug). */
  checkErrors = false;
  readonly errors: string[] = [];
  /** The opaque-pass layers above `before:` found at install (they are processed too). */
  opaqueAbove: string[] = [];

  private readonly map: MapLibreMap;
  private readonly passes: ScreenPassSpec[];
  private readonly custom: CustomLayerInterface;
  private readonly onAbsent: (reason: string) => void;
  private gl: WebGL2RenderingContext | null = null;
  private programs: Program[] = [];
  private bright: Program | null = null;
  private blur: Program | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private full: Target[] = [];
  private quarter: Target[] = [];
  private gate: AnimationGate | null = null;
  private readonly listeners: Array<[string, (...args: unknown[]) => void]> = [];

  constructor(map: MapLibreMap, spec: ScreenLayerSpec, onAbsent: (reason: string) => void) {
    this.map = map;
    this.id = spec.id;
    this.before = spec.before;
    this.passes = spec.passes;
    this.onAbsent = onAbsent;
    this.custom = {
      id: this.id,
      type: "custom",
      renderingMode: "2d",
      onAdd: (_map, gl) => {
        this.gl = gl as WebGL2RenderingContext;
      },
      render: (gl, args) => this.render(gl as WebGL2RenderingContext, args),
      onRemove: () => this.freeGl(),
    };
  }

  /** Check the environment, then install once the style has loaded. */
  start(): void {
    if (!isMercator(this.map)) return this.absent("the map uses the globe projection; screen passes are mercator-only");
    if (hasTerrain(this.map)) return this.absent("3D terrain is enabled; screen passes do not run over terrain");
    const go = () => {
      if (this.status !== "pending") return;
      if (this.passes.some((p) => p.animated)) {
        this.gate = new AnimationGate(this.map.getContainer(), () => {
          if (this.status === "active") this.map.triggerRepaint();
        });
      }
      this.on("styledata", () => this.keepPlaced());
      this.on("webglcontextlost", () => this.onContextLost());
      this.on("webglcontextrestored", () => this.onContextRestored());
      this.on("projectiontransition", () => this.onEnvironmentChange());
      this.on("terrain", () => this.onEnvironmentChange());
      this.status = "active";
      this.install();
      this.opaqueAbove = this.before ? opaqueLayersAbove(this.map, this.id) : [];
      if (this.opaqueAbove.length > 0) {
        const n = this.opaqueAbove.length;
        warnOnce(
          `[effects] screen pass before "${this.before}": ${this.opaqueAbove.map((l) => `"${l}"`).join(", ")} ` +
            `${n === 1 ? "is an opaque fill or background" : "are opaque fills or backgrounds"} below the first 3D layer, ` +
            "which MapLibre draws before the pass whatever their order, so the pass processes " +
            `${n === 1 ? "it" : "them"} too. Name a layer below ${n === 1 ? "it" : "them"} as before:, ` +
            "or keep only translucent layers (symbols, lines, circles) above it."
        );
      }
    };
    if (this.map.isStyleLoaded()) go();
    else {
      const check = () => {
        if (!this.map.isStyleLoaded()) return;
        this.map.off("idle", check);
        go();
      };
      this.map.on("idle", check);
      this.map.triggerRepaint();
    }
  }

  private on(event: string, fn: (...args: unknown[]) => void): void {
    this.map.on(event as never, fn as never);
    this.listeners.push([event, fn]);
  }

  private install(): void {
    const map = this.map;
    if (!map.getLayer(this.id)) {
      map.addLayer(this.custom, this.before && map.getLayer(this.before) ? this.before : undefined);
    }
    this.keepPlaced();
  }

  /**
   * Keep the placement as layers come and go: on top (an extrusion effect's
   * layer added later lands above everything), or directly below `before`.
   * Other screen layers above a top one are left alone, so two never trade
   * places.
   */
  private keepPlaced(): void {
    if (this.status !== "active") return;
    const map = this.map;
    if (!map.getLayer(this.id)) return;
    const order = layerOrder(map);
    const at = order.indexOf(this.id);
    if (this.before && map.getLayer(this.before)) {
      if (order[at + 1] !== this.before) map.moveLayer(this.id, this.before);
    } else if (!order.slice(at + 1).every((id) => id.startsWith(SCREEN_LAYER_PREFIX))) {
      map.moveLayer(this.id);
    }
    const after = layerOrder(map);
    const i = after.indexOf(this.id);
    this.stats.placementOk =
      i >= 0 && (this.before && map.getLayer(this.before) ? after[i + 1] === this.before : true) ? 1 : 0;
  }

  private uninstall(): void {
    try {
      if (this.map.getLayer(this.id)) this.map.removeLayer(this.id);
    } catch {
      /* the map may already be removed */
    }
  }

  /** Declare absence: warn once, remove the layer; the map draws without the passes. */
  absent(reason: string): void {
    if (this.status === "absent" || this.status === "detached") return;
    this.reason = reason;
    this.status = "absent";
    this.teardown();
    this.onAbsent(reason);
  }

  private onEnvironmentChange(): void {
    const unsupported = !isMercator(this.map) || hasTerrain(this.map);
    if (unsupported && this.status === "active") {
      this.status = "suspended";
      this.uninstall();
    } else if (!unsupported && this.status === "suspended") {
      this.status = "active";
      this.install();
    }
  }

  private onContextLost(): void {
    // Every GL handle died with the context.
    this.programs = [];
    this.bright = null;
    this.blur = null;
    this.vao = null;
    this.full = [];
    this.quarter = [];
  }

  private onContextRestored(): void {
    // MapLibre restores its own style but drops custom layers.
    const again = () => {
      if (this.status !== "active" || this.map.getLayer(this.id)) return;
      if (!this.map.isStyleLoaded()) {
        this.map.once("idle", again);
        this.map.triggerRepaint();
        return;
      }
      this.install();
    };
    again();
  }

  // ------------------------------------------------------------------ GL

  private initGl(gl: WebGL2RenderingContext): void {
    this.programs = this.passes.map((p) =>
      link(gl, buildScreenShader(p.fragment, p.uniforms, p.glow !== null), `screen effect "${p.type}"`)
    );
    if (this.passes.some((p) => p.glow)) {
      this.bright = link(gl, GLOW_BRIGHT_SHADER, "screen glow (bright pass)");
      this.blur = link(gl, GLOW_BLUR_SHADER, "screen glow (blur)");
    }
    this.vao = gl.createVertexArray();
  }

  private target(gl: WebGL2RenderingContext, list: Target[], i: number, w: number, h: number): Target {
    const have = list[i];
    if (have && have.w === w && have.h === h) return have;
    if (have) {
      gl.deleteTexture(have.tex);
      gl.deleteFramebuffer(have.fbo);
    }
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost()) {
      throw new Error(`the screen pass's framebuffer is incomplete (0x${status.toString(16)})`);
    }
    const t = { tex, fbo, w, h };
    list[i] = t;
    return t;
  }

  private draw(gl: WebGL2RenderingContext, out: WebGLFramebuffer | null, w: number, h: number): void {
    gl.bindFramebuffer(gl.FRAMEBUFFER, out);
    gl.viewport(0, 0, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.stats.draws++;
  }

  private sweep(gl: WebGL2RenderingContext, step: string): void {
    if (!this.checkErrors) return;
    for (let e = gl.getError(), n = 0; e !== gl.NO_ERROR && n < 8; e = gl.getError(), n++) {
      this.errors.push(`${step}: 0x${e.toString(16)}`);
    }
  }

  private setUniforms(gl: WebGL2RenderingContext, p: Program, uniforms: ResolvedUniform[]): void {
    for (const u of uniforms) {
      const l = uniform(gl, p, u.name);
      if (!l) continue;
      if (u.type === "float") gl.uniform1f(l, u.value[0]!);
      else if (u.type === "bool") gl.uniform1i(l, u.value[0]!);
      else if (u.type === "vec2") gl.uniform2fv(l, u.value);
      else if (u.type === "vec3") gl.uniform3fv(l, u.value);
      else gl.uniform4fv(l, u.value);
    }
  }

  /** Bright pass and blur of `src` into `this.quarter[0]`, for a pass with `glow`. */
  private glow(gl: WebGL2RenderingContext, src: Target, glow: { threshold: number; radius: number }): Target {
    const qw = Math.max(1, Math.ceil(src.w / 4));
    const qh = Math.max(1, Math.ceil(src.h / 4));
    const q0 = this.target(gl, this.quarter, 0, qw, qh);
    const q1 = this.target(gl, this.quarter, 1, qw, qh);
    const bright = this.bright!;
    gl.useProgram(bright.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, src.tex);
    gl.uniform1i(uniform(gl, bright, "u_fx_frame"), 0);
    gl.uniform2f(uniform(gl, bright, "u_fx_texel"), 1 / src.w, 1 / src.h);
    gl.uniform1f(uniform(gl, bright, "u_fx_threshold"), glow.threshold);
    this.draw(gl, q0.fbo, qw, qh);
    const blur = this.blur!;
    gl.useProgram(blur.program);
    gl.uniform1i(uniform(gl, blur, "u_fx_frame"), 0);
    gl.uniform2f(uniform(gl, blur, "u_fx_texel"), 1 / qw, 1 / qh);
    gl.bindTexture(gl.TEXTURE_2D, q0.tex);
    gl.uniform2f(uniform(gl, blur, "u_fx_dir"), glow.radius, 0);
    this.draw(gl, q1.fbo, qw, qh);
    gl.bindTexture(gl.TEXTURE_2D, q1.tex);
    gl.uniform2f(uniform(gl, blur, "u_fx_dir"), 0, glow.radius);
    this.draw(gl, q0.fbo, qw, qh);
    return q0;
  }

  private render(gl: WebGL2RenderingContext, args: unknown): void {
    if (this.status !== "active") return;
    // maplibre-gl 4 passes the bare matrix: the scene module already
    // declared absence there, so this only guards a direct caller.
    if (Array.isArray(args) || ArrayBuffer.isView(args)) {
      setTimeout(() => this.absent("maplibre-gl 5 or later is required"));
      return;
    }
    this.gl = gl;
    if (this.programs.length === 0) {
      try {
        this.initGl(gl);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setTimeout(() => this.absent(message));
        return;
      }
    }
    const fencePx = this.fence ? new Uint8Array(4) : null;
    if (fencePx) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, fencePx);
    const t0 = performance.now();
    this.sweep(gl, "entry (MapLibre's own)");

    const outFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const viewport = gl.getParameter(gl.VIEWPORT) as Int32Array;
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    this.stats.width = w;
    this.stats.height = h;

    let a: Target;
    let b: Target | null;
    try {
      a = this.target(gl, this.full, 0, w, h);
      b = this.passes.length > 1 ? this.target(gl, this.full, 1, w, h) : null;
    } catch (err) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, outFbo);
      const message = err instanceof Error ? err.message : String(err);
      setTimeout(() => this.absent(message));
      return;
    }

    // 1. The frame so far, from the framebuffer MapLibre bound (the default one).
    gl.bindFramebuffer(gl.FRAMEBUFFER, outFbo);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, a.tex);
    gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, w, h);
    this.stats.copies++;
    this.sweep(gl, "copy");

    // 2. The passes, on one full-screen triangle each.
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.SCISSOR_TEST);
    gl.colorMask(true, true, true, true);
    gl.bindVertexArray(this.vao);

    const time = this.gate ? this.gate.time() : 0;
    let src = a;
    this.passes.forEach((pass, i) => {
      const last = i === this.passes.length - 1;
      const dst = last ? null : src === a ? b! : a;
      const glowTarget = pass.glow ? this.glow(gl, src, pass.glow) : null;
      const program = this.programs[i]!;
      gl.useProgram(program.program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, src.tex);
      gl.uniform1i(uniform(gl, program, "u_fx_frame"), 0);
      if (glowTarget) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, glowTarget.tex);
        gl.uniform1i(uniform(gl, program, "u_fx_glow"), 1);
        gl.activeTexture(gl.TEXTURE0);
      }
      gl.uniform2f(uniform(gl, program, "u_fx_size"), w, h);
      gl.uniform1f(uniform(gl, program, "u_fx_time"), time);
      this.setUniforms(gl, program, pass.uniforms);
      this.draw(gl, last ? outFbo : dst!.fbo, w, h);
      this.sweep(gl, `pass ${pass.type}`);
      if (dst) src = dst;
    });

    // 3. Hand MapLibre back the framebuffer and viewport it had.
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, outFbo);
    gl.viewport(viewport[0]!, viewport[1]!, viewport[2]!, viewport[3]!);
    this.stats.frames++;
    if (fencePx) {
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, fencePx);
      this.stats.fencedFrames++;
    }
    this.stats.lastPassMs = performance.now() - t0;
    if (fencePx) this.stats.fencedMs += this.stats.lastPassMs;
    this.sweep(gl, "exit");
    if (this.gate?.running) this.map.triggerRepaint();
  }

  private freeGl(): void {
    const gl = this.gl;
    if (gl && !gl.isContextLost()) {
      for (const t of [...this.full, ...this.quarter]) {
        gl.deleteTexture(t.tex);
        gl.deleteFramebuffer(t.fbo);
      }
      for (const p of [...this.programs, this.bright, this.blur]) if (p) gl.deleteProgram(p.program);
      if (this.vao) gl.deleteVertexArray(this.vao);
    }
    this.onContextLost();
  }

  /** Its passes' types, in order. */
  get types(): string[] {
    return this.passes.map((p) => p.type);
  }

  /** The animation gate's state (null when no pass is animated). */
  animation() {
    return this.gate?.snapshot() ?? null;
  }

  private teardown(): void {
    this.gate?.dispose();
    this.gate = null;
    for (const [event, fn] of this.listeners) this.map.off(event as never, fn as never);
    this.listeners.length = 0;
    this.uninstall();
  }

  detach(): void {
    if (this.status === "detached") return;
    const wasAbsent = this.status === "absent";
    this.status = "detached";
    if (!wasAbsent) this.teardown();
  }
}

/** Create and start one screen layer. @internal (the scene module's entry into the lazy chunk) */
export function createScreenLayer(
  map: MapLibreMap,
  spec: ScreenLayerSpec,
  onAbsent: (reason: string) => void
): ScreenLayer {
  const layer = new ScreenLayer(map, spec, onAbsent);
  layer.start();
  return layer;
}
