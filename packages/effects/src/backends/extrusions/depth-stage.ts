/**
 * @file The depth prepass's shader stages
 * @module @maplibre-yaml/effects/backends/extrusions
 *
 * @description
 * Only the extrusions backend draws a depth prepass, so its stages live in
 * that lazy chunk (moved from glsl.ts for ml-chh.20: glsl.ts is in the
 * screen backend's closure too, which has no room for them).
 */

/**
 * The depth prepass's vertex stage: one 8-byte attribute. Its
 * `gl_Position` is computed by exactly the same expressions as the shared
 * vertex stage's (glsl.ts `buildVertexShader`) — the same `FX_PROJECT`
 * macro, which a globe variant defines the same way for both — and both
 * are `invariant`, so the colour pass's depth test (LEQUAL) passes only the
 * front-most fragment.
 */
export const DEPTH_VERTEX_SHADER = `#version 300 es
precision highp float;
layout(location = 0) in vec4 a_posz;
uniform mat4 u_fx_matrix;
uniform float u_fx_unit;
uniform float u_fx_zt;
uniform float u_fx_zex;
invariant gl_Position;
#ifndef FX_PROJECT
#define FX_PROJECT(p, z) u_fx_matrix * vec4(p, z, 1.0)
#endif
void main() {
  vec2 pos = a_posz.xy * u_fx_unit;
  float z = mix(a_posz.z, a_posz.w, u_fx_zt) * (0.0625 * u_fx_zex);
  gl_Position = FX_PROJECT(pos, z);
}`;

/** Depth-only fragment stage for the prepass. */
export const DEPTH_FRAGMENT_SHADER = `#version 300 es
precision highp float;
out vec4 fx_fragColor;
void main() { fx_fragColor = vec4(0.0); }`;
