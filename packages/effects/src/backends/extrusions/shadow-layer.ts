/**
 * @file Ground shadows — the shadow pass: one offscreen max-blend mask and one composite
 * @module @maplibre-yaml/effects/backends/extrusions
 *
 * @description
 * ml-3mwb U7 (R9–R12, KTD4; spike S1). One `renderingMode: "2d"` custom
 * layer per map, directly below the lowest casting layer (an effect's
 * `::fx-` layer, or a plain extrusion `shadows.layers` names): above the
 * ground, roads and fills beneath the buildings, below the buildings. It is
 * installed whenever the scene asks for shadows — at opacity 0 too, so the
 * map's layer count (which moves MapLibre's 3D depth range) never depends
 * on the opacity.
 *
 * - **`prerender`** (MapLibre's offscreen pass, bottom-to-top, before the
 *   main framebuffer is bound): asks every caster for this frame's tiles
 *   (`prepareFrame`, idempotent per frame, so shadows and buildings share
 *   one tile set), binds an R8 mask at drawing-buffer size (at most at
 *   DPR 2, ml-06fe — the composite samples it up), clears it,
 *   and with `blendEquation(MAX)` and depth, stencil, cull and scissor off
 *   draws every caster tile from its OWN extrusion VBO through
 *   {@link SHADOW_VERTEX_SHADER}: no second mesh, no worker work. Each draw
 *   writes the frame's coverage, the low-sun fade included. Max-blending
 *   darkens exactly once wherever shadows overlap — two buildings, the
 *   prism's own walls over its roof cap, pieces of one building in two
 *   tiles (R11). It then restores the framebuffer and viewport it found.
 * - **`render`**: one full-screen triangle sampling the mask,
 *   premultiplied `(color·opacity·m, opacity·m)` with
 *   `ONE, ONE_MINUS_SRC_ALPHA`. MapLibre's 2D depth mode stays, so
 *   opaque-pass layers above still occlude.
 *
 * The sun is the map's live light (light.ts), so a `setLight` — a
 * `light.sun` time step — moves every shadow with one uniform and no
 * remeshing (R10). At or below the horizon nothing is drawn (R12). Only the
 * ground receives shadows: building-on-building shading needs a shadow map
 * (deferred).
 *
 * The lazy half of the shadows (KTD14-style stable-named entry,
 * `dist/backends/extrusions-shadows.js` / `.browser.js`): `attachScene`
 * imports it only when a document has `lighting.shadows`.
 */

import type { Map as MapLibreMap, CustomLayerInterface } from "maplibre-gl";
import { SunTracker } from "../../light";
import { warnOnce } from "../../log";
import { castersOf, casterAbsence, onCasters, type PreparedFrame } from "./casters";
import { layerOrder } from "./adapter";
import { zoomFactor } from "./interp";
import { link } from "../shared/gl";
import { isMercatorVariant } from "../shared/projection";
import { offscreenScale, scaledSize } from "../shared/budget";
import { shadowVector, SHADOW_LAYER_ID, type ShadowDebug, type ShadowStats, type ShadowStyle } from "./shadows";

/**
 * The ground-shadow mask's vertex stage (ml-3mwb U7, KTD4), over a caster's
 * own extrusion VBO: each vertex moves along the shadow vector by its
 * height and drops to the ground, `ground + h·k` at z = 0, with `u_fx_k` =
 * −sun.xy / sun.z in east-north metres per metre (tile y points south). The
 * projected walls and roof cap together cover exactly the shadow polygon.
 */
export const SHADOW_VERTEX_SHADER = `#version 300 es
precision highp float;
layout(location = 0) in vec4 a_posz;
uniform mat4 u_fx_matrix;
uniform float u_fx_unit;
uniform float u_fx_zt;
uniform float u_fx_zex;
uniform float u_fx_mpu; // metres per tile unit at the map centre (FrameDraw.groundMpu)
uniform vec2 u_fx_k;
void main() {
  float h = mix(a_posz.z, a_posz.w, u_fx_zt) * (0.0625 * u_fx_zex);
  vec2 pos = a_posz.xy * u_fx_unit + h * vec2(u_fx_k.x, -u_fx_k.y) / u_fx_mpu;
  gl_Position = u_fx_matrix * vec4(pos, 0.0, 1.0);
}`;

/** The mask's fragment stage: the frame's coverage, max-blended (darken once). */
export const SHADOW_FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform float u_fx_cover;
out vec4 fx_fragColor;
void main() { fx_fragColor = vec4(u_fx_cover); }`;

/** One full-screen triangle, no attributes. */
export const FULLSCREEN_VERTEX_SHADER = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

/**
 * The shadow composite: the mask as premultiplied colour·opacity (ONE,
 * ONE_MINUS_SRC_ALPHA). The mask is sampled by this fragment's fraction of
 * the frame (`u_fx_size`, the drawing buffer), so a mask smaller than the
 * frame (past DPR 2) is sampled up, linearly; at the frame's size each
 * fragment reads its own texel's centre, exactly.
 */
export const SHADOW_COMPOSITE_SHADER = `#version 300 es
precision highp float;
uniform sampler2D u_fx_mask;
uniform vec2 u_fx_size;
uniform vec3 u_fx_color;
uniform float u_fx_opacity;
out vec4 fx_fragColor;
void main() {
  float a = u_fx_opacity * texture(u_fx_mask, gl_FragCoord.xy / u_fx_size).r;
  fx_fragColor = vec4(u_fx_color * a, a);
}`;

const GL_MAX = 0x8008;

/** The map's ground-shadow layer. @internal */
export class ShadowLayer {
  status: "waiting" | "active" | "absent" | "detached" = "waiting";
  reason?: string;
  readonly stats: ShadowStats = {
    frames: 0, maskDraws: 0, lastMaskDraws: 0, composites: 0, maskW: 0, maskH: 0,
    k: [0, 0], coverage: 0, fencedMs: 0, fencedFrames: 0,
  };
  debug: ShadowDebug = {};

  private gl: WebGL2RenderingContext | null = null;
  private maskProgram: WebGLProgram | null = null;
  private compositeProgram: WebGLProgram | null = null;
  private mLoc: Record<string, WebGLUniformLocation | null> = {};
  private cLoc: Record<string, WebGLUniformLocation | null> = {};
  private tex: WebGLTexture | null = null;
  private fbo: WebGLFramebuffer | null = null;
  /** An empty VAO of our own for the attribute-less composite triangle. */
  private vao: WebGLVertexArrayObject | null = null;
  private placeQueued = false;
  private drawn = false;
  private fenced = 0;
  private readonly sun = new SunTracker();
  private readonly custom: CustomLayerInterface;
  private readonly off: Array<() => void> = [];

  constructor(private readonly map: MapLibreMap, public style: ShadowStyle) {
    this.custom = {
      id: SHADOW_LAYER_ID,
      type: "custom",
      renderingMode: "2d",
      onAdd: (_m, gl) => void (this.gl = gl as WebGL2RenderingContext),
      prerender: (gl, args) => this.prerender(gl as WebGL2RenderingContext, args),
      render: (gl) => this.render(gl as WebGL2RenderingContext),
      onRemove: () => this.freeGl(),
    };
  }

  start(): void {
    const map = this.map;
    this.off.push(onCasters(map, () => this.place()));
    // MapLibre drops custom layers on a lost context; the casters re-register
    // on restore, which places this layer again (place()).
    const lost = () => this.onLost();
    map.on("webglcontextlost", lost);
    this.off.push(() => map.off("webglcontextlost", lost));
    // A host's own moveLayer (or a slot change) moves a caster without
    // telling the registry: every style change re-checks the place, once,
    // after MapLibre's style update (never mid-render).
    const styled = () => {
      if (this.placeQueued) return;
      this.placeQueued = true;
      queueMicrotask(() => {
        this.placeQueued = false;
        this.place();
      });
    };
    map.on("styledata", styled);
    this.off.push(() => map.off("styledata", styled));
    this.place();
  }

  /** Directly below the lowest caster in the map; removed while nothing casts. */
  place(): void {
    if (this.status === "absent" || this.status === "detached") return;
    const map = this.map;
    const order = layerOrder(map);
    const slots = new Set(castersOf(map).map((c) => c.slotId));
    const slot = order.find((id) => slots.has(id));
    if (!slot) {
      this.remove();
      this.status = "waiting";
      const absence = casterAbsence(map);
      if (absence) warnOnce(`[effects] ground shadows are not drawn (no layer can cast them: ${absence}).`);
      return;
    }
    const at = order.indexOf(SHADOW_LAYER_ID);
    let changed = this.status !== "active";
    if (at < 0) {
      map.addLayer(this.custom, slot);
      changed = true;
    } else if (order[at + 1] !== slot) {
      map.moveLayer(SHADOW_LAYER_ID, slot);
      changed = true;
    }
    this.status = "active";
    if (changed) map.triggerRepaint();
  }

  set(style: Partial<ShadowStyle>, debug?: ShadowDebug): void {
    this.style = { ...this.style, ...style };
    if (debug) this.debug = { ...this.debug, ...debug };
    this.map.triggerRepaint();
  }

  private remove(): void {
    try {
      if (this.map.getLayer(SHADOW_LAYER_ID)) this.map.removeLayer(SHADOW_LAYER_ID);
    } catch {
      /* the map may already be removed */
    }
  }

  /** Declare absence: one warning, no shadows; the effects still draw. */
  private fail(reason: string): void {
    if (this.status === "absent" || this.status === "detached") return;
    this.status = "absent";
    this.reason = reason;
    warnOnce(`[effects] ground shadows are not drawn (${reason}); the map draws without them.`);
    // never remove a layer inside MapLibre's render
    setTimeout(() => this.remove());
  }

  private onLost(): void {
    this.maskProgram = this.compositeProgram = null;
    this.tex = this.fbo = null;
    this.vao = null;
    this.stats.maskW = this.stats.maskH = 0;
  }

  private freeGl(): void {
    const gl = this.gl;
    if (gl) {
      if (this.tex) gl.deleteTexture(this.tex);
      if (this.fbo) gl.deleteFramebuffer(this.fbo);
      if (this.maskProgram) gl.deleteProgram(this.maskProgram);
      if (this.compositeProgram) gl.deleteProgram(this.compositeProgram);
      if (this.vao) gl.deleteVertexArray(this.vao);
    }
    this.onLost();
  }

  /** Programs and the mask at drawing-buffer size (a resize reallocates); false on failure. */
  private ensureGl(gl: WebGL2RenderingContext): boolean {
    try {
      if (!this.maskProgram) {
        this.maskProgram = link(gl, SHADOW_VERTEX_SHADER, SHADOW_FRAGMENT_SHADER, "shadow mask");
        this.compositeProgram = link(gl, FULLSCREEN_VERTEX_SHADER, SHADOW_COMPOSITE_SHADER, "shadow composite");
        for (const n of ["u_fx_matrix", "u_fx_unit", "u_fx_zt", "u_fx_zex", "u_fx_mpu", "u_fx_k", "u_fx_cover"]) {
          this.mLoc[n] = gl.getUniformLocation(this.maskProgram, n);
        }
        for (const n of ["u_fx_mask", "u_fx_size", "u_fx_color", "u_fx_opacity"]) this.cLoc[n] = gl.getUniformLocation(this.compositeProgram, n);
        this.vao = gl.createVertexArray();
      }
    } catch (err) {
      this.fail(err instanceof Error ? err.message : String(err));
      return false;
    }
    // The drawing buffer's size, at most at DPR 2 (ml-06fe: a phone at DPR 3
    // draws the mask at 4/9 of the pixels; the composite samples it up).
    const [w, h] = scaledSize(gl.drawingBufferWidth, gl.drawingBufferHeight, offscreenScale(this.map));
    if (this.tex && this.stats.maskW === w && this.stats.maskH === h) return true;
    if (this.tex) gl.deleteTexture(this.tex);
    if (this.fbo) gl.deleteFramebuffer(this.fbo);
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    this.fbo = gl.createFramebuffer();
    const prev = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.debug.failFramebuffer ? null : this.tex, 0);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, prev);
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      this.fail(`the shadow mask framebuffer is incomplete (0x${Number(status).toString(16)})`);
      return false;
    }
    this.stats.maskW = w;
    this.stats.maskH = h;
    return true;
  }

  private prerender(gl: WebGL2RenderingContext, args: unknown): void {
    this.drawn = false;
    this.stats.lastMaskDraws = 0;
    // On the sphere and through the transition: no ground shadow, silently
    // (D3, ml-chh.20.1) — they draw whenever MapLibre draws the mercator
    // variant, a globe map from about z12 up included.
    if (this.status !== "active" || !isMercatorVariant(args)) return;
    // Every caster prepares this frame, sun up or down: buildings and their
    // shadows share one tile set, and a shadow-only caster keeps meshing.
    const frames: PreparedFrame[] = [];
    for (const c of castersOf(this.map)) {
      if (!c.visible()) continue; // a hidden layer casts nothing (and meshes nothing for it)
      const f = c.prepareFrame(gl, args);
      if (f?.draws.length) frames.push(f);
    }
    const sv = shadowVector(this.sun.read(this.map));
    if (!sv) return; // at or below the horizon: no shadow (R12)
    this.stats.k = sv.k;
    this.stats.coverage = sv.coverage;
    if (!this.ensureGl(gl) || !frames.length) return;
    const px = new Uint8Array(4);
    if (this.debug.fence) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const t0 = performance.now();

    const prevFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const vp = gl.getParameter(gl.VIEWPORT) as Int32Array;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, this.stats.maskW, this.stats.maskH);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.SCISSOR_TEST);
    gl.colorMask(true, true, true, true);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    const add = this.debug.blend === "add";
    gl.blendEquation(add ? gl.FUNC_ADD : GL_MAX);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(this.maskProgram);
    const m = this.mLoc;
    // the add control writes a fifth, so double coverage stays visible below saturation
    gl.uniform1f(m["u_fx_cover"]!, add ? 0.2 * sv.coverage : sv.coverage);
    gl.uniform2f(m["u_fx_k"]!, sv.k[0], sv.k[1]);
    for (const f of frames) {
      for (const d of f.draws) {
        // × a globe mesh's stored height scale (one drawn while crossing z12)
        gl.uniform1f(m["u_fx_zex"]!, f.zex * d.mesh.zs);
        gl.uniformMatrix4fv(m["u_fx_matrix"]!, false, d.matrix);
        gl.uniform1f(m["u_fx_unit"]!, d.mesh.unit);
        gl.uniform1f(m["u_fx_mpu"]!, d.groundMpu);
        const { height, base } = d.mesh.interp;
        gl.uniform1f(m["u_fx_zt"]!, zoomFactor(height.zoomDependent ? height : base, f.zoom, d.mesh.zoom));
        gl.bindVertexArray(d.mesh.vao);
        gl.drawElements(gl.TRIANGLES, d.mesh.count, gl.UNSIGNED_INT, 0);
        this.stats.lastMaskDraws++;
      }
    }
    gl.bindVertexArray(null);
    gl.blendEquation(gl.FUNC_ADD);
    if (this.debug.fence) {
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); // waits for the mask draws
      this.fenced = performance.now() - t0;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, prevFbo);
    gl.viewport(vp[0]!, vp[1]!, vp[2]!, vp[3]!);
    this.stats.maskDraws += this.stats.lastMaskDraws;
    this.drawn = true;
  }

  private render(gl: WebGL2RenderingContext): void {
    this.stats.frames++;
    if (!this.drawn || this.status !== "active") return;
    const px = new Uint8Array(4);
    if (this.debug.fence) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const t0 = performance.now();
    gl.useProgram(this.compositeProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.uniform1i(this.cLoc["u_fx_mask"]!, 0);
    gl.uniform2f(this.cLoc["u_fx_size"]!, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.uniform3fv(this.cLoc["u_fx_color"]!, this.style.color);
    gl.uniform1f(this.cLoc["u_fx_opacity"]!, this.style.opacity);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    // our own empty VAO: no attribute state of MapLibre's (or another
    // layer's) is read or left bound
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    this.stats.composites++;
    if (this.debug.fence) {
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      this.stats.fencedMs += this.fenced + (performance.now() - t0);
      this.stats.fencedFrames++;
    }
  }

  detach(): void {
    if (this.status === "detached") return;
    this.status = "detached";
    for (const off of this.off) off();
    this.off.length = 0;
    this.remove();
  }
}
