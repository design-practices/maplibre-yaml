/**
 * @file A grid field and a ramp as textures, and the GLSL that samples the field (flow and field layers U2)
 * @module @maplibre-yaml/core/formats/lib/flow/textures
 *
 * @description
 * A field becomes one float texture: `R32F` for a scalar field, `RG32F`
 * (u, v) for a vector one, one texel per node, row-major from the north-west
 * node — texel (col, row) is node (col, row), row 0 the northern row, as
 * `GridField.values()` lays them out (renderer/grid-host.ts). A missing node,
 * and any non-finite value, carries {@link MISSING_SENTINEL} in every
 * component: the missing mask travels in the data, so one fetch answers
 * both. The sentinel is a large negative number, not NaN, which a driver may
 * flush.
 *
 * Float textures are never linearly filtered (WebGL2 core can't, and no
 * extension is asked for, KTD7): {@link GLSL_FIELD_SAMPLER} fetches the four
 * surrounding texels with `texelFetch` and blends them itself, wrapping
 * columns across the date line when the grid spans the globe and answering
 * "missing" when a contributing node is — the same rule as
 * `GridField.sample`.
 *
 * {@link packField} is pure so the packing is testable without a GL
 * context; the upload functions are thin wrappers.
 */

import type { GridField } from "./host";
import { RAMP_SIZE } from "./ramp";

/** What a missing node carries, in every component. Shaders test `< MISSING_BELOW`. */
export const MISSING_SENTINEL = -3e38;

/** A packed field, ready to upload. */
export interface PackedField {
  /** Columns (`nx`) and rows (`ny`). */
  width: number;
  height: number;
  format: "R32F" | "RG32F";
  components: 1 | 2;
  /** `width * height * components` floats, row 0 the northern row. */
  data: Float32Array;
  /**
   * `[min, max]` over the present nodes: the value (scalar) or the speed,
   * `hypot(u, v)` (vector). `[0, 0]` when every node is missing.
   */
  range: [number, number];
  /** Every node is missing. */
  empty: boolean;
  /**
   * The columns the grid repeats after when it spans the globe — `nx`, or
   * `nx - 1` with a duplicated last column — and 0 when it doesn't wrap.
   */
  wrap: number;
  /** `[lo1, la1, dx, dy]`: node (0, 0)'s centre and the spacing (dx east, dy south, both positive). */
  geo: [number, number, number, number];
}

/** The wrap period (as the grid chunk's `wrapPeriod`, formats/lib/grid.ts). */
function wrapPeriod(nx: number, dx: number): number {
  const half = dx / 2;
  if (Math.abs(nx * dx - 360) <= half) return nx;
  if (nx > 1 && Math.abs((nx - 1) * dx - 360) <= half) return nx - 1;
  return 0;
}

/** Pack a field's nodes into a float texture's data (see the module notes). */
export function packField(field: GridField): PackedField {
  const { nx, ny, lo1, la1, dx, dy } = field.grid;
  const n = nx * ny;
  let min = Infinity;
  let max = -Infinity;
  let data: Float32Array;
  let components: 1 | 2;
  if (field.kind === "scalar") {
    const { value, missing } = field.values();
    components = 1;
    data = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const v = value[i]!;
      if (missing[i] || !Number.isFinite(v)) {
        data[i] = MISSING_SENTINEL;
        continue;
      }
      data[i] = v;
      if (v < min) min = v;
      if (v > max) max = v;
    }
  } else {
    const { u, v, missing } = field.values();
    components = 2;
    data = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const a = u[i]!;
      const b = v[i]!;
      if (missing[i] || !Number.isFinite(a) || !Number.isFinite(b)) {
        data[i * 2] = MISSING_SENTINEL;
        data[i * 2 + 1] = MISSING_SENTINEL;
        continue;
      }
      data[i * 2] = a;
      data[i * 2 + 1] = b;
      const speed = Math.hypot(a, b);
      if (speed < min) min = speed;
      if (speed > max) max = speed;
    }
  }
  const empty = min > max;
  return {
    width: nx,
    height: ny,
    format: components === 1 ? "R32F" : "RG32F",
    components,
    data,
    range: empty ? [0, 0] : [min, max],
    empty,
    wrap: wrapPeriod(nx, dx),
    geo: [lo1, la1, dx, dy],
  };
}

/** Set a 2D texture's filtering and edge rule. */
function parameters(gl: WebGL2RenderingContext, filter: number): void {
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}

/**
 * Upload a packed field to `texture` (a new one when absent): `R32F`/`RG32F`,
 * `NEAREST` (it is read with `texelFetch` only). Returns the texture.
 */
export function uploadField(gl: WebGL2RenderingContext, packed: PackedField, texture?: WebGLTexture | null): WebGLTexture {
  const tex = texture ?? gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  parameters(gl, gl.NEAREST);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  const scalar = packed.components === 1;
  gl.texImage2D(gl.TEXTURE_2D, 0, scalar ? gl.R32F : gl.RG32F, packed.width, packed.height, 0, scalar ? gl.RED : gl.RG, gl.FLOAT, packed.data);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return tex;
}

/** Upload ramp texels ({@link RAMP_SIZE} × 1, RGBA8, `LINEAR`) to `texture` (a new one when absent). */
export function uploadRamp(gl: WebGL2RenderingContext, texels: Uint8Array, texture?: WebGLTexture | null): WebGLTexture {
  const tex = texture ?? gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  parameters(gl, gl.LINEAR);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, RAMP_SIZE, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, texels);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return tex;
}

/**
 * The field sampler both layers' shaders include (vertex or fragment):
 * uniforms for the packed field and `flow_field_sample(lnglat, out value)`,
 * which answers false outside a non-wrapping grid or beside a missing node,
 * and otherwise the bilinear blend of the four surrounding nodes (latitude
 * clamps to the first and last row, as `GridField.sample` does). A scalar
 * field's value is `.x`; a vector's is `.xy` = (u, v).
 *
 * The ramp lookup is `flow_ramp(value, domain)`, texel centres at the ends
 * of the domain, so the first and last texels are exactly the colours at
 * `min` and `max`.
 */
export const GLSL_FIELD_SAMPLER = `
uniform highp sampler2D u_field;
uniform vec2 u_field_size;
uniform float u_field_wrap;
uniform vec4 u_field_geo;
uniform sampler2D u_ramp;
const float MISSING_BELOW = -1e38;
vec2 flow_field_fetch(int col, int row) {
  return texelFetch(u_field, ivec2(col, row), 0).xy;
}
bool flow_field_sample(vec2 lnglat, out vec2 value) {
  value = vec2(0.0);
  float fx = (lnglat.x - u_field_geo.x) / u_field_geo.z;
  float fy = clamp((u_field_geo.y - lnglat.y) / u_field_geo.w, 0.0, u_field_size.y - 1.0);
  if (u_field_wrap > 0.0) {
    fx = mod(fx, u_field_wrap);
  } else if (fx < 0.0 || fx > u_field_size.x - 1.0) {
    return false;
  }
  float cx = floor(fx);
  float cy = floor(fy);
  vec2 t = vec2(fx - cx, fy - cy);
  int c0 = int(cx);
  int r0 = int(cy);
  int c1 = c0 + 1;
  if (u_field_wrap > 0.0 && float(c1) >= u_field_wrap) c1 -= int(u_field_wrap);
  c1 = min(c1, int(u_field_size.x) - 1);
  int r1 = min(r0 + 1, int(u_field_size.y) - 1);
  vec2 v00 = flow_field_fetch(c0, r0);
  vec2 v10 = flow_field_fetch(c1, r0);
  vec2 v01 = flow_field_fetch(c0, r1);
  vec2 v11 = flow_field_fetch(c1, r1);
  if (v00.x < MISSING_BELOW
      || (t.x > 0.0 && v10.x < MISSING_BELOW)
      || (t.y > 0.0 && v01.x < MISSING_BELOW)
      || (t.x > 0.0 && t.y > 0.0 && v11.x < MISSING_BELOW)) return false;
  vec2 a = t.x > 0.0 ? mix(v00, v10, t.x) : v00;
  vec2 b = t.x > 0.0 ? mix(v01, v11, t.x) : v01;
  value = t.y > 0.0 ? mix(a, b, t.y) : a;
  return true;
}
vec4 flow_ramp(float value, vec2 domain) {
  float span = domain.y - domain.x;
  float t = span > 0.0 ? clamp((value - domain.x) / span, 0.0, 1.0) : 0.0;
  return texture(u_ramp, vec2((0.5 + t * ${RAMP_SIZE - 1}.0) / ${RAMP_SIZE}.0, 0.5));
}
`;
