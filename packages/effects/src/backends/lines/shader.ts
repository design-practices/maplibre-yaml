/**
 * @file The line backend's shader stages
 * @module @maplibre-yaml/effects/backends/lines
 *
 * @description
 * ml-3mwb U9 (R16). The vertex stage places one quad per segment instance
 * (corners from `gl_VertexID`, a 4-vertex triangle strip), outset by the
 * stroke's half-width at the map's zoom, and extended past each end by what
 * that end needs (nothing for a butt cap, the half-width for a round or
 * square end, the miter limit × the half-width for a miter joint).
 *
 * The fragment stage decides coverage the way MapLibre's line shader
 * shades it: `alpha = clamp((outset − dist) / blur2, 0, 1)` with
 * `outset = width / 2 + 0.5 / dpr` and `blur2 = (line-blur + 1 / dpr) · γ`,
 * γ the perspective correction (MapLibre's `v_gamma_scale`, here from the
 * screen-space derivative of the across distance). `dist` is the distance
 * to the segment's centre line inside its strip, and to the end point in a
 * round end. A joint's bisector splits the plane between its two segments
 * (each keeps its own side), and a fragment outside the tile's square is
 * dropped — MapLibre's stencil clip, so the tile buffer never draws twice.
 *
 * The effect's own `effect_color` runs first, unconditionally (its
 * derivatives stay defined); its premultiplied result is scaled by the
 * coverage and only then are the fragments outside the stroke discarded.
 * On the sphere, the globe chunk edits both stages (shared/globe.ts
 * `lineStages`, ml-chh.20 U4).
 */

import type { assembleFragment, FragmentKind, ResolvedUniform } from "../../glsl";
import type { AttributeLayout } from "../shared/feature-table";

/** The line vertex stage; `texels` per-feature vec4s per instance (≥ 1). */
export function lineVertexShader(texels: number): string {
  const ins = Array.from({ length: texels }, (_, k) => `layout(location = ${6 + k}) in vec4 a_t${k};`).join("\n");
  const outs = Array.from({ length: texels }, (_, k) => `flat out vec4 fx_v_t${k};`).join("\n");
  const copy = Array.from({ length: texels }, (_, k) => `  fx_v_t${k} = a_t${k};`).join("\n");
  return `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec4 a_seg;    // A.xy, B.xy: tile units
layout(location = 1) in vec4 a_join;   // bisector normals at A and B ((0, 0) at a cap)
layout(location = 2) in uvec2 a_kind;  // how A and B are drawn
layout(location = 3) in vec4 a_w;      // width at z, z + 1; blur at z, z + 1 (CSS px)
layout(location = 4) in float a_al;    // along at A, tile units from the piece's start
layout(location = 5) in float a_off;   // the piece's offset (the along stitch)
${ins}
uniform mat4 u_fx_matrix;   // tile units -> clip
uniform float u_fx_mpu;     // metres per tile unit
uniform vec2 u_fx_origin;   // tile's north-west corner, metres from the anchor (x east, y north)
uniform float u_fx_tpp;     // tile units per CSS px at the map's zoom
uniform float u_fx_dpr;     // device pixel ratio
uniform vec2 u_fx_zt;       // zoom interpolation factors: width, blur
uniform float u_fx_miter;   // the static layer's miter limit
out vec2 fx_v_pos;
out vec3 fx_v_world;
flat out vec4 fx_v_seg;
flat out vec4 fx_v_join;
flat out uvec2 fx_v_kind;
flat out vec4 fx_v_line;    // half width (tile units), outset (tile units), blur (px), along at A + offset (tile units)
${outs}
float fx_end_ext(uint k, float ext) {
  return k == 0u ? 0.0 : (k == 3u ? ext * max(u_fx_miter, 1.0) : ext);
}
#ifndef FX_PROJECT
#define FX_PROJECT(p, z) u_fx_matrix * vec4(p, z, 1.0)
#endif
void main() {
  vec2 A = a_seg.xy, B = a_seg.zw;
  vec2 d = B - A;
  float len = length(d);
  d = len > 0.0 ? d / len : vec2(1.0, 0.0);
  vec2 n = vec2(-d.y, d.x);
  float hw = 0.5 * max(mix(a_w.x, a_w.y, u_fx_zt.x), 0.0);
  float blur = max(mix(a_w.z, a_w.w, u_fx_zt.y), 0.0);
  float outset = hw > 0.0 ? hw + 0.5 / u_fx_dpr : 0.0;
  float ext = outset * u_fx_tpp;
  float side = (gl_VertexID & 1) == 0 ? -1.0 : 1.0;
  bool atB = gl_VertexID >= 2;
  vec2 pos = (atB ? B + d * fx_end_ext(a_kind.y, ext) : A - d * fx_end_ext(a_kind.x, ext)) + n * side * ext;
  fx_v_pos = pos;
  fx_v_world = vec3(u_fx_origin + vec2(pos.x, -pos.y) * u_fx_mpu, 0.0);
  fx_v_seg = a_seg;
  fx_v_join = a_join;
  fx_v_kind = a_kind;
  fx_v_line = vec4(hw * u_fx_tpp, ext, blur, a_al + a_off);
${copy}
  gl_Position = FX_PROJECT(pos, 0.0);
}`;
}

/**
 * The line kind's part of the shared fragment assembly (glsl.ts
 * `assembleFragment`, KTD2): it stays in this lazy chunk and is handed to
 * the assembler, so no line code reaches the main entries. The preamble
 * decides coverage; `i.uv` and `i.faceSize` are the stroke as a face
 * (along the segment, across the stroke) and `along`, `across` and `width`
 * the line's own inputs; every other input reads its line neutral value
 * (contract-inputs.ts: `normal` up, `diffuse` the fixed lights on an
 * upward face, `height` 0, `isRoof` true, `edge` 1024).
 */
export const LINE_FRAGMENT: FragmentKind = {
  kinds: ["line"],
  varyings: `in vec2 fx_v_pos;
in vec3 fx_v_world;
flat in vec4 fx_v_seg;
flat in vec4 fx_v_join;
flat in uvec2 fx_v_kind;
flat in vec4 fx_v_line;`,
  uniforms: `uniform float u_fx_mpu;
uniform float u_fx_tpp;
uniform float u_fx_dpr;
uniform float u_fx_extent;
uniform mat4 u_fx_matrix;
uniform vec2 u_fx_viewport;
`,
  preamble: `  vec2 Q = fx_v_pos;
  vec2 A = fx_v_seg.xy, B = fx_v_seg.zw;
  vec2 d = B - A;
  float len = length(d);
  d = len > 0.0 ? d / len : vec2(1.0, 0.0);
  vec2 n = vec2(-d.y, d.x);
  vec2 qa = Q - A, qb = Q - B;
  float t = dot(qa, d), s = dot(qa, n);
  // tile units per device pixel across the stroke: MapLibre's gamma scale
  float gs = length(vec2(dFdx(s), dFdy(s)));
  float hw = fx_v_line.x, outset = fx_v_line.y;
  uint kA = fx_v_kind.x, kB = fx_v_kind.y;
  // MapLibre's stencil clip: each tile draws only its own square
  bool keep = Q.x >= 0.0 && Q.y >= 0.0 && Q.x < u_fx_extent && Q.y < u_fx_extent;
  // A joint's bisector splits the plane between its two segments. Both
  // decide from the same position — the pixel's own, unprojected onto the
  // ground from gl_FragCoord (not the interpolated varying, which differs
  // in the last bits between the two quads) — so exactly one keeps it.
  vec2 ndc = gl_FragCoord.xy / u_fx_viewport * 2.0 - 1.0;
  mat4 M = u_fx_matrix;
  float a11 = M[0][0] - ndc.x * M[0][3], a12 = M[1][0] - ndc.x * M[1][3], b1 = M[3][0] - ndc.x * M[3][3];
  float a21 = M[0][1] - ndc.y * M[0][3], a22 = M[1][1] - ndc.y * M[1][3], b2 = M[3][1] - ndc.y * M[3][3];
  vec2 P = vec2(a12 * b2 - b1 * a22, a21 * b1 - a11 * b2) / (a11 * a22 - a12 * a21);
  if (kA >= 3u) keep = keep && dot(P - A, fx_v_join.xy) >= 0.0;
  if (kB >= 3u) keep = keep && dot(P - B, fx_v_join.zw) < 0.0;
  float dist = abs(s);
  if (t < 0.0) {
    if (kA == 0u) keep = false;
    else if (kA == 1u) keep = keep && t >= -outset;
    else if (kA == 2u || kA == 5u) dist = length(qa);
    else if (kA == 4u) keep = keep && abs(dot(qa, vec2(-fx_v_join.y, fx_v_join.x))) <= outset * dot(fx_v_join.xy, d);
  } else if (t > len) {
    float tb = t - len;
    if (kB == 0u) keep = false;
    else if (kB == 1u) keep = keep && tb <= outset;
    else if (kB == 2u || kB == 5u) dist = length(qb);
    else if (kB == 4u) keep = keep && abs(dot(qb, vec2(-fx_v_join.w, fx_v_join.z))) <= outset * dot(fx_v_join.zw, d);
  }
  float tpp = u_fx_tpp;
  float gamma = max(gs / tpp * u_fx_dpr, 1e-3);
  float blur2 = (fx_v_line.z + 1.0 / u_fx_dpr) * gamma;
  float alpha = clamp((outset - dist) / tpp / blur2, 0.0, 1.0);
  keep = keep && alpha > 0.0;

`,
  inputs: {
    uv: "vec2(len > 0.0 ? clamp(t / len, 0.0, 1.0) : 0.0, hw > 0.0 ? clamp(0.5 + 0.5 * s / hw, 0.0, 1.0) : 0.5)",
    faceSize: "vec2(len * u_fx_mpu, 2.0 * hw * u_fx_mpu)",
    world: "fx_v_world",
    lit: "max(u_fx_sun.z, 0.0)",
    along: "(fx_v_line.w + clamp(t, 0.0, len)) * u_fx_mpu",
    // tile y points south: the left of the direction of travel is -n in the world
    across: "hw > 0.0 ? clamp(-sign(s) * dist / hw, -1.0, 1.0) : 0.0",
    width: "2.0 * hw / tpp",
  },
  // the effect's premultiplied colour, scaled by the coverage; only then
  // are the fragments outside the stroke dropped (its derivatives stay defined)
  epilogue: `  fx_fragColor *= alpha;
  if (!keep) discard;
`,
};

/**
 * Assemble a line effect's fragment shader: the shared assembly
 * (`assembleFragment`, passed in so this lazy chunk adds no copy of it or
 * of the `EffectInput` prelude) over {@link LINE_FRAGMENT}.
 */
export function buildLineFragmentShader(
  fragment: string,
  uniforms: ResolvedUniform[],
  samplers: string[],
  layout: AttributeLayout | null,
  texels: number,
  assemble: typeof assembleFragment
): string {
  return assemble(LINE_FRAGMENT, fragment, uniforms, samplers, layout, texels);
}
