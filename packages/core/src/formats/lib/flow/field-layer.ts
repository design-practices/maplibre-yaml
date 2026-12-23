/**
 * @file The `field` layer: a scalar grid coloured to the poles, on the globe and in Mercator (flow and field layers U3)
 * @module @maplibre-yaml/core/formats/lib/flow/field-layer
 *
 * @description
 * A `field` layer colours a scalar `type: grid` source with `field-color`
 * — a ramp over `["field-value"]` evaluated to a lookup texture (KTD13) —
 * at `field-opacity` (R1). It draws the lon/lat mesh of mesh.ts (KTD4) and
 * samples the field texture per fragment at the interpolated lon/lat, so
 * the colour is the grid's own bilinear value wherever the pixel lands, on
 * any projection:
 *
 * - The vertex shader calls the two-argument `projectTile(pos, rawPos)`
 *   with the untranslated mesh position as `rawPos`: pole-row vertices
 *   (y = ±32768) go to the poles on the globe and drop out in Mercator,
 *   and MapLibre's own cap hiding runs through the transition (R2).
 * - The fragment shader discards a missing value, and anything outside the
 *   field (a regional grid's columns, its latitude edges); a grid spanning
 *   the globe wraps across the date line in the sampler (R3).
 * - Colour is the ramp texel (straight alpha) times the opacity, output
 *   premultiplied, blended `ONE, ONE_MINUS_SRC_ALPHA` like MapLibre's own
 *   layers; no depth test (a `2d` layer).
 *
 * **World copies.** The `mercator` variant draws the mesh once per world
 * copy on screen, offsetting x by whole worlds (`u_world_offset`). Which
 * copies are on screen is read from the projection matrix itself: each
 * candidate copy's mesh rectangle is projected and kept when it overlaps
 * the clip square (or when a corner is behind the camera, conservatively).
 * The custom-layer contract hands over no world-copy list, and this keeps
 * the chunk free of MapLibre's transform. The globe variant draws once —
 * there is one globe, and MapLibre's transition draws only world 0 flat.
 * A map with `renderWorldCopies: false` (asked through the host's map)
 * draws world 0 alone.
 *
 * A new field for the source (R11) swaps the texture (GridGlLayer does the
 * upload); the mesh is rebuilt only when the bounds or the wrap change.
 */

import { GridGlLayer } from "./base";
import type { FieldPaint, FlowHost, GridLayerSpec, RenderArgs } from "./host";
import { buildFieldMesh, meshKey, MESH_STRIDE, type FieldMesh } from "./mesh";
import { setProjectionUniforms, type LinkedProgram } from "./programs";
import { GLSL_FIELD_SAMPLER } from "./textures";

const FIELD_VERTEX = `layout(location = 0) in vec2 a_pos;
layout(location = 1) in vec2 a_lnglat;
uniform float u_world_offset;
out vec2 v_lnglat;
void main() {
  v_lnglat = a_lnglat;
  gl_Position = projectTile(a_pos + vec2(u_world_offset, 0.0), a_pos);
}`;

const FIELD_FRAGMENT = `${GLSL_FIELD_SAMPLER}
uniform vec2 u_ramp_domain;
uniform float u_opacity;
uniform vec2 u_lat_bounds;
in vec2 v_lnglat;
out vec4 fragColor;
void main() {
  if (v_lnglat.y < u_lat_bounds.x || v_lnglat.y > u_lat_bounds.y) discard;
  vec2 value;
  if (!flow_field_sample(v_lnglat, value)) discard;
  vec4 color = flow_ramp(value.x, u_ramp_domain);
  float alpha = color.a * u_opacity;
  fragColor = vec4(color.rgb * alpha, alpha);
}`;

/** World copies tried each side of world 0 (a 4K screen at zoom 0 shows about ±4). */
const WORLD_COPIES_MAX = 8;
/** Clip-space slack, so a copy that only touches the screen's edge isn't drawn. */
const EDGE = 1e-9;

/**
 * The world copies (integer x offsets) whose mesh rectangle — Mercator x
 * `extent`, y 0..1 — the matrix puts on screen. A copy with a corner behind
 * the camera counts as on screen.
 */
export function visibleWorldCopies(matrix: ArrayLike<number>, extent: readonly [number, number]): number[] {
  const m = matrix;
  const out: number[] = [];
  for (let k = -WORLD_COPIES_MAX; k <= WORLD_COPIES_MAX; k++) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let behind = false;
    for (const x of [extent[0] + k, extent[1] + k]) {
      for (const y of [0, 1]) {
        const w = m[3]! * x + m[7]! * y + m[15]!;
        if (!(w > 0)) {
          behind = true;
          continue;
        }
        const cx = (m[0]! * x + m[4]! * y + m[12]!) / w;
        const cy = (m[1]! * x + m[5]! * y + m[13]!) / w;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
      }
    }
    if (behind || (minX < 1 - EDGE && maxX > -1 + EDGE && minY < 1 - EDGE && maxY > -1 + EDGE)) out.push(k);
  }
  return out;
}

/** A `field` layer: colours a scalar grid with `field-color` over `["field-value"]` (see the module notes). */
export class FieldLayer extends GridGlLayer {
  private vao: WebGLVertexArrayObject | null = null;
  private vertexBuffer: WebGLBuffer | null = null;
  private indexBuffer: WebGLBuffer | null = null;
  private mesh: FieldMesh | null = null;
  private meshFor: string | null = null;

  constructor(host: FlowHost, spec: GridLayerSpec<FieldPaint>) {
    super(host, {
      id: spec.id,
      kind: "field",
      needs: "scalar",
      sources: { draw: { vertex: FIELD_VERTEX, fragment: FIELD_FRAGMENT } },
      rampKey: "field-color",
      fallbackColor: "#808080",
      paint: spec.paint,
    });
  }

  /** Grey across the values: black at the least, white at the most. */
  protected override defaultRamp(domain: [number, number]): unknown {
    return ["interpolate", ["linear"], ["field-value"], domain[0], "#000000", domain[1], "#ffffff"];
  }

  protected override createResources(gl: WebGL2RenderingContext): void {
    this.vao = gl.createVertexArray();
    this.vertexBuffer = gl.createBuffer();
    this.indexBuffer = gl.createBuffer();
    this.mesh = null;
    this.meshFor = null;
  }

  protected override disposeResources(gl: WebGL2RenderingContext | null): void {
    if (gl) {
      if (this.vertexBuffer) gl.deleteBuffer(this.vertexBuffer);
      if (this.indexBuffer) gl.deleteBuffer(this.indexBuffer);
      if (this.vao) gl.deleteVertexArray(this.vao);
    }
    this.vao = this.vertexBuffer = this.indexBuffer = null;
    this.mesh = null;
    this.meshFor = null;
  }

  /** A new field: rebuild the mesh only when its bounds or wrap differ (R11). */
  protected override fieldChanged(): void {
    const gl = this.gl;
    const field = this.field;
    if (!gl || !field || !this.vao) return;
    const input = { bounds: field.bounds, wraps: field.wraps };
    const key = meshKey(input);
    if (key === this.meshFor && this.mesh) return;
    const mesh = buildFieldMesh(input);
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
    const stride = MESH_STRIDE * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 8);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    this.mesh = mesh;
    this.meshFor = key;
  }

  protected override draw(gl: WebGL2RenderingContext, args: RenderArgs): void {
    const program = this.program("draw", args.shaderData);
    const mesh = this.mesh;
    const packed = this.packed;
    if (!program || !mesh || !packed || !this.vao || mesh.indices.length === 0) return;
    const globe = args.shaderData.define.includes("GLOBE");
    // The map's renderWorldCopies: false draws world 0 alone, when it is on screen.
    let copies = globe ? [0] : visibleWorldCopies(args.defaultProjectionData.mainMatrix, mesh.extent);
    if (!globe && this.host.map.getRenderWorldCopies?.() === false) copies = copies.filter((k) => k === 0);
    if (copies.length === 0) return;

    gl.useProgram(program.program);
    setProjectionUniforms(gl, program, args.defaultProjectionData);
    this.bindField(gl, program);

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    const offset = program.uniform("u_world_offset");
    gl.bindVertexArray(this.vao);
    for (const k of copies) {
      if (offset !== null) gl.uniform1f(offset, k);
      gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_SHORT, 0);
    }
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0);
  }

  /** Bind the field (unit 0) and ramp (unit 1) textures, and set the sampling uniforms. */
  private bindField(gl: WebGL2RenderingContext, program: LinkedProgram): void {
    const packed = this.packed!;
    const mesh = this.mesh!;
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
    loc = at("u_opacity");
    if (loc !== null) gl.uniform1f(loc, this.opacity());
    loc = at("u_lat_bounds");
    if (loc !== null) gl.uniform2f(loc, mesh.latitudes[0], mesh.latitudes[1]);
  }

  /** `field-opacity`, 0..1, default 1. */
  private opacity(): number {
    const v = this.paint["field-opacity"];
    return typeof v === "number" && Number.isFinite(v) ? Math.min(Math.max(v, 0), 1) : 1;
  }
}
