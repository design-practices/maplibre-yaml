/*! @license Copyright 2025 Deltares. SPDX-License-Identifier: MIT. Adapted from @deltares/webgl-streamline-visualizer 5.2.0 (https://github.com/Deltares/webgl-streamline-visualizer). Full notice: THIRD_PARTY_NOTICES.md */
/**
 * @file The `flow` layer: particles with fading trails over a vector grid (flow and field layers U4)
 * @module @maplibre-yaml/core/formats/lib/flow/flow-layer
 *
 * @description
 * A `flow` layer animates particles over a vector `type: grid` source,
 * leaving null.earth-style trails (R4), on the globe, through the
 * transition and in Mercator. It forks Deltares' `GeographicStreamlineLayer`
 * and visualiser (5.2.0, MIT; KTD5) without WMS, geotiff or any
 * maplibre-gl import; the programs are particles.ts, the spawn table
 * spawn.ts, the frame-time policy step-policy.ts.
 *
 * **A frame.** `prerender` does the offscreen work (KTD7): it binds the
 * layer's framebuffer — one screen-sized `RGBA8` trail texture — fades the
 * trail in place, steps the particles by transform feedback (sub-steps
 * capped, KTD6) and draws them into the trail once, then puts the map's
 * framebuffer and viewport back. `render` composites the trail over the
 * field layer's mesh, once per world copy on screen (Mercator) or once
 * (globe), coloured by `flow-color` at the field's speed, premultiplied
 * (`ONE, ONE_MINUS_SRC_ALPHA`).
 *
 * **The trail** clears when the camera moves (the projection matrix or the
 * transition changed since the last frame) and when the canvas resizes;
 * the spawn table and the metres per pixel are rebuilt then too (the table
 * at most every other frame while the camera keeps moving, as the fork
 * does — never keeping one that accepts nowhere, and asking for a frame
 * while a skipped one is pending, so the last frame of a pan can't strand
 * a stale table).
 *
 * **The loop (R7).** `render` asks for the next frame only when the frame's
 * `prerender` animated. It doesn't while the field is off screen (the spawn
 * table accepts nowhere) or all calm (max speed 0), while the tab is hidden,
 * or under `prefers-reduced-motion: reduce` — there it draws one static frame
 * of particles, cleared and redrawn only after the camera moves, the field
 * changes or the paint does; a change to the preference takes effect on the
 * next frame. The propagate program and its frame-invariant uniforms are
 * set once a frame; each sub-step sets only its seed and `dt`. A layer MapLibre doesn't draw (`visibility: none`, outside its
 * zoom range) gets no `prerender`/`render` calls, so it schedules nothing.
 * The clock resets on add, on `visibilitychange`, and on the first frame
 * after the loop was idle.
 *
 * **A new field** (R11) swaps the velocity texture (GridGlLayer uploads it)
 * and marks the spawn table stale; the particles carry on where they are.
 * A `flow-count` change or a resize that changes the scaled count
 * re-seeds them (particles.ts: count rule).
 */

import { GridGlLayer } from "./base";
import { FIELD_VERTEX, visibleWorldCopies } from "./field-layer";
import type { FlowHost, FlowPaint, GridLayerSpec, RenderArgs } from "./host";
import { buildFieldMesh, meshKey, MESH_STRIDE, type FieldMesh } from "./mesh";
import { flowPrograms, particleCount, PIXELS_PER_SECOND } from "./particles";
import { setProjectionUniforms, type LinkedProgram } from "./programs";
import { buildSpawnTable, worldCopiesAt, SPAWN_TABLE_SIZE, type SpawnMap, type SpawnTable } from "./spawn";
import { FrameClock, planFrame, runFrame, trailFade, type TrailFade } from "./step-policy";
import type { PackedField } from "./textures";

/** A paint number, clamped, or its default. */
function paintNumber(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(Math.max(value, min), max) : fallback;
}

/** How fast a new particle grows to full size, 1/s (the fork's default). */
const GROWTH_RATE = 5;
/** The earth's mean radius, m (for the metres per pixel). */
const EARTH_RADIUS = 6371008.8;

/** The great-circle distance between two points, m. */
function distance(a: { lng: number; lat: number }, b: { lng: number; lat: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** A `flow` layer (see the module notes). */
export class FlowLayer extends GridGlLayer {
  // Particle state: ping-pong buffers, `vec4(lon, lat, velocity)` and `age`.
  private readonly particleData: (WebGLBuffer | null)[] = [null, null];
  private readonly particleAge: (WebGLBuffer | null)[] = [null, null];
  private current = 0;
  private count = 0;
  private feedback: WebGLTransformFeedback | null = null;
  private stepVao: WebGLVertexArrayObject | null = null;
  private drawVao: WebGLVertexArrayObject | null = null;
  private emptyVao: WebGLVertexArrayObject | null = null;

  // The trail.
  private trail: WebGLTexture | null = null;
  private trailFbo: WebGLFramebuffer | null = null;
  private trailWidth = 0;
  private trailHeight = 0;

  // The spawn table.
  private spawnTexture: WebGLTexture | null = null;
  private spawn: SpawnTable | null = null;
  private spawnStale = true;
  private spawnRebuilt = false;

  // The composite mesh (the field layer's).
  private meshVao: WebGLVertexArrayObject | null = null;
  private meshVertices: WebGLBuffer | null = null;
  private meshIndices: WebGLBuffer | null = null;
  private mesh: FieldMesh | null = null;
  private meshFor: string | null = null;

  // The camera, as of the last frame.
  private lastMatrix: Float64Array | null = null;
  private lastTransition = NaN;
  private lastVariant = "";
  private metresPerPixel = 1;
  private copies: number[] = [0];

  // The loop.
  private readonly clock = new FrameClock();
  /** The last rendered frame asked for another. */
  private looping = false;
  /** This frame's prerender animated: render asks for the next. */
  private animated = false;
  /** Under reduced motion, the static frame is in the trail. */
  private staticDrawn = false;
  private motion: MediaQueryList | null = null;

  constructor(host: FlowHost, spec: GridLayerSpec<FlowPaint>) {
    super(host, {
      id: spec.id,
      kind: "flow",
      needs: "vector",
      sources: flowPrograms(FIELD_VERTEX),
      rampKey: "flow-color",
      fallbackColor: "#ffffff",
      paint: spec.paint as Record<string, unknown> | undefined,
    });
  }

  // -------------------------------------------------------------- the contract

  override onAdd(map: unknown, gl: WebGLRenderingContext | WebGL2RenderingContext): void {
    super.onAdd(map, gl);
    if (this.status !== "active") return;
    this.clock.reset();
    this.looping = false;
    this.motion = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
    this.motion?.addEventListener?.("change", this.onMotion);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", this.onVisibility);
  }

  override onRemove(): void {
    this.motion?.removeEventListener?.("change", this.onMotion);
    this.motion = null;
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", this.onVisibility);
    super.onRemove();
  }

  /** The offscreen work: fade, step and draw the particles into the trail (see the module notes). */
  prerender(gl: WebGLRenderingContext | WebGL2RenderingContext, args: RenderArgs): void {
    this.animated = false;
    if (!this.ready(gl, args)) return;
    const map = this.host.map;
    if (!map.project || !map.unproject) {
      this.absent("its map can't project points");
      return;
    }
    const gl2 = gl as WebGL2RenderingContext;
    const viewport = gl2.getParameter(gl2.VIEWPORT) as Int32Array | null;
    const framebuffer = gl2.getParameter(gl2.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const width = gl2.drawingBufferWidth;
    const height = gl2.drawingBufferHeight;
    try {
      this.frame(gl2, args, width, height);
    } finally {
      gl2.bindVertexArray(null);
      gl2.blendEquation(gl2.FUNC_ADD);
      gl2.bindFramebuffer(gl2.FRAMEBUFFER, framebuffer);
      if (viewport) gl2.viewport(viewport[0]!, viewport[1]!, viewport[2]!, viewport[3]!);
      else gl2.viewport(0, 0, width, height);
    }
  }

  /** Composite the trail, and ask for the next frame when this one animated. */
  protected override draw(gl: WebGL2RenderingContext, args: RenderArgs): void {
    this.composite(gl, args);
    this.looping = this.animated;
    this.animated = false;
    if (this.looping) this.host.map.triggerRepaint();
  }

  // -------------------------------------------------------------- hooks

  /** The ramp spans `[0, max speed]`. */
  protected override domainOf(packed: PackedField): [number, number] {
    return [0, packed.range[1]];
  }

  protected override createResources(gl: WebGL2RenderingContext): void {
    this.feedback = gl.createTransformFeedback();
    this.stepVao = gl.createVertexArray();
    this.drawVao = gl.createVertexArray();
    this.emptyVao = gl.createVertexArray();
    this.trailFbo = gl.createFramebuffer();
    this.meshVao = gl.createVertexArray();
    this.meshVertices = gl.createBuffer();
    this.meshIndices = gl.createBuffer();
    this.resetState();
  }

  protected override disposeResources(gl: WebGL2RenderingContext | null): void {
    if (gl) {
      for (const buffer of [...this.particleData, ...this.particleAge, this.meshVertices, this.meshIndices]) if (buffer) gl.deleteBuffer(buffer);
      for (const vao of [this.stepVao, this.drawVao, this.emptyVao, this.meshVao]) if (vao) gl.deleteVertexArray(vao);
      for (const texture of [this.trail, this.spawnTexture]) if (texture) gl.deleteTexture(texture);
      if (this.trailFbo) gl.deleteFramebuffer(this.trailFbo);
      if (this.feedback) gl.deleteTransformFeedback(this.feedback);
    }
    this.particleData.fill(null);
    this.particleAge.fill(null);
    this.feedback = this.stepVao = this.drawVao = this.emptyVao = this.meshVao = null;
    this.meshVertices = this.meshIndices = this.trailFbo = this.trail = this.spawnTexture = null;
    this.resetState();
  }

  /** A new field: the spawn table is stale; the mesh is rebuilt only when the bounds or wrap differ; the particles stay (R11). */
  protected override fieldChanged(): void {
    this.spawnStale = true;
    this.staticDrawn = false;
    const gl = this.gl;
    const field = this.field;
    if (!gl || !field || !this.meshVao) return;
    const input = { bounds: field.bounds, wraps: field.wraps };
    const key = meshKey(input);
    if (key === this.meshFor && this.mesh) return;
    const mesh = buildFieldMesh(input);
    gl.bindVertexArray(this.meshVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.meshVertices);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
    const stride = MESH_STRIDE * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 8);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.meshIndices);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    this.mesh = mesh;
    this.meshFor = key;
  }

  protected override paintChanged(): void {
    this.staticDrawn = false;
  }

  // -------------------------------------------------------------- the frame

  private frame(gl: WebGL2RenderingContext, args: RenderArgs, width: number, height: number): void {
    const map = this.host.map;
    const canvas = map.getCanvas?.();
    const dpr = (typeof devicePixelRatio === "number" && devicePixelRatio > 0 ? devicePixelRatio : 1) || 1;
    const cssWidth = canvas && canvas.clientWidth > 0 ? canvas.clientWidth : width / dpr;
    const cssHeight = canvas && canvas.clientHeight > 0 ? canvas.clientHeight : height / dpr;
    const ratio = cssWidth > 0 ? width / cssWidth : dpr;

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.SCISSOR_TEST);
    gl.depthMask(false);
    gl.colorMask(true, true, true, true);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.trailFbo);
    gl.viewport(0, 0, width, height);

    const resized = this.ensureTrail(gl, width, height);
    this.ensureParticles(gl, particleCount(this.flowCount(), cssWidth, cssHeight));
    const moved = this.cameraMoved(args);
    if (moved || resized) {
      this.clearTrail(gl);
      this.staticDrawn = false;
    }
    if (moved || resized) {
      this.updateScale(cssWidth, cssHeight, args);
      this.spawnStale = true;
    }
    // While the camera keeps moving, rebuild the table at most every other frame (the fork's rule) —
    // but never keep one that accepts nowhere: this may be the camera's last frame, and an
    // off-screen layer asks for no other.
    if (this.spawnStale && (!this.spawn || this.spawn.accepting === 0 || !moved || !this.spawnRebuilt)) {
      this.rebuildSpawn(gl, cssWidth, cssHeight, args);
      this.spawnStale = false;
      this.spawnRebuilt = true;
    } else {
      this.spawnRebuilt = false;
    }

    if (!this.spawn || this.spawn.accepting === 0 || this.copies.length === 0 || !(this.packed!.range[1] > 0)) {
      // Off screen, or an all-calm field: nothing to animate; whatever was drawn goes.
      this.clearTrail(gl);
      this.clock.reset();
      // A table skipped while the camera moved is rebuilt on a frame that must come.
      if (this.spawnStale) this.host.map.triggerRepaint();
      return;
    }
    if (this.motion?.matches === true) {
      if (!this.staticDrawn) {
        // A redraw (camera, field, paint, count) replaces the still frame; MAX blending would keep the old one.
        this.clearTrail(gl);
        this.propagate(gl, this.preparePropagate(gl, args), 0);
        this.drawParticles(gl, args, width, height, ratio, true);
        this.staticDrawn = true;
      }
      if (this.spawnStale) {
        this.staticDrawn = false;
        this.host.map.triggerRepaint();
      }
      return;
    }
    if (typeof document !== "undefined" && document.hidden) {
      this.clock.reset();
      return;
    }
    if (!this.looping) this.clock.reset();
    const dt = this.clock.tick(performance.now());
    this.fade(gl, args, trailFade(this.trailFade(), dt));
    let propagate: LinkedProgram | null = null;
    runFrame(
      planFrame(dt, this.speed() * PIXELS_PER_SECOND),
      (step) => this.propagate(gl, (propagate ??= this.preparePropagate(gl, args)), step),
      () => this.drawParticles(gl, args, width, height, ratio, false)
    );
    this.animated = true;
  }

  /** Bind the propagate program, its textures and its frame-invariant uniforms, once a frame. */
  private preparePropagate(gl: WebGL2RenderingContext, args: RenderArgs): LinkedProgram {
    const program = this.program("propagate", args.shaderData)!;
    gl.useProgram(program.program);
    setProjectionUniforms(gl, program, args.defaultProjectionData);
    this.bindFieldTextures(gl, program);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.spawnTexture);
    const u = (name: string) => program.uniform(name);
    let loc = u("u_spawn_table");
    if (loc !== null) gl.uniform1i(loc, 2);
    loc = u("u_spawn_size");
    if (loc !== null) gl.uniform2i(loc, SPAWN_TABLE_SIZE, SPAWN_TABLE_SIZE);
    loc = u("u_speed_max");
    if (loc !== null) gl.uniform1f(loc, this.packed!.range[1]);
    loc = u("u_metres_per_second");
    if (loc !== null) gl.uniform1f(loc, this.speed() * PIXELS_PER_SECOND * this.metresPerPixel);
    loc = u("u_max_age");
    if (loc !== null) gl.uniform1f(loc, this.maxAge());
    loc = u("u_copy_min");
    if (loc !== null) gl.uniform1i(loc, Math.min(...this.copies));
    loc = u("u_copy_max");
    if (loc !== null) gl.uniform1i(loc, Math.max(...this.copies));
    return program;
  }

  /** Step every particle by `dt` seconds (transform feedback, into the other buffer), with {@link preparePropagate}'s program bound. */
  private propagate(gl: WebGL2RenderingContext, program: LinkedProgram, dt: number): void {
    const from = this.current;
    const to = 1 - from;
    let loc = program.uniform("u_seed");
    if (loc !== null) gl.uniform1ui(loc, Math.floor(Math.random() * 4294967296));
    loc = program.uniform("u_dt");
    if (loc !== null) gl.uniform1f(loc, dt);
    gl.bindVertexArray(this.stepVao);
    this.pointAt(gl, from, 0);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, this.feedback);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, this.particleData[to]!);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 1, this.particleAge[to]!);
    gl.enable(gl.RASTERIZER_DISCARD);
    gl.beginTransformFeedback(gl.POINTS);
    gl.drawArrays(gl.POINTS, 0, this.count);
    gl.endTransformFeedback();
    gl.disable(gl.RASTERIZER_DISCARD);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 1, null);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
    gl.bindVertexArray(null);
    this.current = to;
  }

  /** Draw the particles into the trail: an instanced quad each, once per world copy. */
  private drawParticles(gl: WebGL2RenderingContext, args: RenderArgs, width: number, height: number, ratio: number, still: boolean): void {
    const program = this.program("particles", args.shaderData)!;
    gl.useProgram(program.program);
    setProjectionUniforms(gl, program, args.defaultProjectionData);
    const u = (name: string) => program.uniform(name);
    let loc = u("u_viewport");
    if (loc !== null) gl.uniform2f(loc, width, height);
    loc = u("u_size");
    if (loc !== null) gl.uniform1f(loc, 0.5 * this.size() * ratio);
    loc = u("u_max_age");
    if (loc !== null) gl.uniform1f(loc, this.maxAge());
    // A still frame (u_growth 0) shows every particle at full size, however young or old.
    loc = u("u_growth");
    if (loc !== null) gl.uniform1f(loc, still ? 0 : GROWTH_RATE);
    gl.enable(gl.BLEND);
    gl.blendEquationSeparate(gl.FUNC_ADD, gl.MAX);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.bindVertexArray(this.drawVao);
    this.pointAt(gl, this.current, 1);
    const offset = u("u_world_offset");
    for (const k of this.copies) {
      if (offset !== null) gl.uniform1f(offset, k);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count);
    }
    gl.bindVertexArray(null);
    gl.blendEquation(gl.FUNC_ADD);
  }

  /** Point the bound vertex array's attributes 0 (data) and 1 (age) at buffer pair `index`. */
  private pointAt(gl: WebGL2RenderingContext, index: number, divisor: number): void {
    gl.bindBuffer(gl.ARRAY_BUFFER, this.particleData[index]!);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(0, divisor);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.particleAge[index]!);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(1, divisor);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  /**
   * The frame's fade pass: the trail's alpha becomes `alpha × keep − bias`
   * (reverse-subtract against the constant colour; colour channels
   * untouched). `keep` 1 skips the pass.
   */
  private fade(gl: WebGL2RenderingContext, args: RenderArgs, { keep, bias }: TrailFade): void {
    if (!(keep < 1)) return;
    const program = this.program("fade", args.shaderData)!;
    gl.useProgram(program.program);
    const loc = program.uniform("u_fade");
    if (loc !== null) gl.uniform1f(loc, bias);
    gl.enable(gl.BLEND);
    gl.blendColor(0, 0, 0, Math.max(keep, 0));
    gl.blendEquationSeparate(gl.FUNC_ADD, gl.FUNC_REVERSE_SUBTRACT);
    gl.blendFuncSeparate(gl.ZERO, gl.ONE, gl.ONE, gl.CONSTANT_ALPHA);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendColor(0, 0, 0, 0);
  }

  /** Composite the trail over the field's mesh (see the module notes). */
  private composite(gl: WebGL2RenderingContext, args: RenderArgs): void {
    const program = this.program("composite", args.shaderData);
    const mesh = this.mesh;
    if (!program || !mesh || !this.trail || !this.meshVao || !this.packed || mesh.indices.length === 0) return;
    const globe = args.shaderData.define.includes("GLOBE");
    let copies = globe ? [0] : visibleWorldCopies(args.defaultProjectionData.mainMatrix, mesh.extent);
    if (!globe && this.host.map.getRenderWorldCopies?.() === false) copies = copies.filter((k) => k === 0);
    if (copies.length === 0) return;

    gl.useProgram(program.program);
    setProjectionUniforms(gl, program, args.defaultProjectionData);
    this.bindFieldTextures(gl, program);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.trail);
    let loc = program.uniform("u_trail");
    if (loc !== null) gl.uniform1i(loc, 2);
    loc = program.uniform("u_opacity");
    if (loc !== null) gl.uniform1f(loc, this.opacity());

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const offset = program.uniform("u_world_offset");
    gl.bindVertexArray(this.meshVao);
    for (const k of copies) {
      if (offset !== null) gl.uniform1f(offset, k);
      gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_SHORT, 0);
    }
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0);
  }

  // -------------------------------------------------------------- resources

  /** Size the trail to the drawing buffer; answers whether it was (re)allocated. */
  private ensureTrail(gl: WebGL2RenderingContext, width: number, height: number): boolean {
    if (this.trail && width === this.trailWidth && height === this.trailHeight) return false;
    const created = !this.trail;
    if (!this.trail) this.trail = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.trail);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    if (created) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.trail, 0);
    this.trailWidth = width;
    this.trailHeight = height;
    return true;
  }

  private clearTrail(gl: WebGL2RenderingContext): void {
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  /** Allocate `n` particles (re-seeding them) when the count changed: unplaced, random ages. */
  private ensureParticles(gl: WebGL2RenderingContext, n: number): void {
    if (n === this.count && this.particleData[0]) return;
    const maxAge = this.maxAge();
    const ages = new Float32Array(n);
    for (let i = 0; i < n; i++) ages[i] = Math.random() * maxAge;
    for (let i = 0; i < 2; i++) {
      this.particleData[i] ??= gl.createBuffer();
      this.particleAge[i] ??= gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.particleData[i]!);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(4 * n), gl.DYNAMIC_COPY);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.particleAge[i]!);
      gl.bufferData(gl.ARRAY_BUFFER, ages, gl.DYNAMIC_COPY);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    this.count = n;
    this.current = 0;
    this.staticDrawn = false;
  }

  /** Whether the camera (matrix, transition or projection) changed since the last frame; remembers this one. */
  private cameraMoved(args: RenderArgs): boolean {
    const data = args.defaultProjectionData;
    const m = data.mainMatrix;
    const last = this.lastMatrix;
    let same = last !== null && last.length === m.length && data.projectionTransition === this.lastTransition && args.shaderData.variantName === this.lastVariant;
    for (let i = 0; same && i < m.length; i++) same = last![i] === m[i];
    if (same) return false;
    this.lastMatrix = Float64Array.from(m);
    this.lastTransition = data.projectionTransition;
    this.lastVariant = args.shaderData.variantName;
    return true;
  }

  /** The metres per CSS pixel at the screen's centre, and the world copies on screen. */
  private updateScale(cssWidth: number, cssHeight: number, args: RenderArgs): void {
    const map = this.host.map;
    const x = cssWidth / 2;
    const y = cssHeight / 2;
    const d = distance(map.unproject!([x - 0.5, y]), map.unproject!([x + 0.5, y]));
    if (d > 0 && Number.isFinite(d)) this.metresPerPixel = d;
    const globe = args.shaderData.define.includes("GLOBE");
    let copies = globe ? [0] : visibleWorldCopies(args.defaultProjectionData.mainMatrix, [0, 1]);
    if (!globe && map.getRenderWorldCopies?.() === false) copies = copies.filter((k) => k === 0);
    this.copies = copies;
  }

  /** Build and upload the spawn table for this view. */
  private rebuildSpawn(gl: WebGL2RenderingContext, cssWidth: number, cssHeight: number, args: RenderArgs): void {
    const field = this.field;
    if (!field) return;
    const globe = args.shaderData.define.includes("GLOBE");
    const matrix = args.defaultProjectionData.mainMatrix;
    const worlds = this.copies;
    const copies = globe ? undefined : (lng: number, lat: number) => worldCopiesAt(matrix, lng, lat, worlds);
    this.spawn = buildSpawnTable(this.host.map as SpawnMap, (lng, lat) => field.sample({ lng, lat }) !== null, cssWidth, cssHeight, SPAWN_TABLE_SIZE, copies);
    this.spawnTexture ??= gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.spawnTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, this.spawn.width, this.spawn.height, 0, gl.RGBA, gl.FLOAT, this.spawn.data);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  /** Forget the per-context state (a new or lost context). */
  private resetState(): void {
    this.count = 0;
    this.current = 0;
    this.trailWidth = this.trailHeight = 0;
    this.spawn = null;
    this.spawnStale = true;
    this.spawnRebuilt = false;
    this.mesh = null;
    this.meshFor = null;
    this.lastMatrix = null;
    this.staticDrawn = false;
    this.looping = false;
  }

  /** `prefers-reduced-motion` changed: draw the still frame, or resume the animation, from the next frame. */
  private readonly onMotion = (): void => {
    this.staticDrawn = false;
    this.looping = false;
    this.clock.reset();
    if (this.status === "active") this.host.map.triggerRepaint();
  };

  private readonly onVisibility = (): void => {
    this.clock.reset();
    if (this.status === "active" && !document.hidden) this.host.map.triggerRepaint();
  };

  // -------------------------------------------------------------- paint

  private flowCount(): number {
    return paintNumber(this.paint["flow-count"], 5000, 1, 1_000_000);
  }
  private speed(): number {
    return paintNumber(this.paint["flow-speed"], 1, 0, Number.MAX_VALUE);
  }
  private maxAge(): number {
    return paintNumber(this.paint["flow-max-age"], 3, 1e-3, Number.MAX_VALUE);
  }
  private trailFade(): number {
    return paintNumber(this.paint["flow-trail"], 0.9, 0, 1);
  }
  private size(): number {
    return paintNumber(this.paint["flow-size"], 1.5, 0, 64);
  }
  private opacity(): number {
    return paintNumber(this.paint["flow-opacity"], 1, 0, 1);
  }
}
