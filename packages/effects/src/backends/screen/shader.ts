/**
 * @file Shader assembly for the screen backend (ml-3mwb U8, KTD6)
 * @module @maplibre-yaml/effects/backends/screen
 *
 * @description
 * A screen effect supplies only `vec4 screen_color(ScreenInput s)`. This
 * module wraps it: a full-screen-triangle vertex stage with no attributes
 * (`gl_VertexID`), the `ScreenInput` struct, the `fx_*` helpers, the
 * uniform declarations inferred from `uniforms()`, and `main()`. The
 * effect's source goes last under `#line 1`, so a compile error's line
 * number points into the author's string. The glow pipeline's own two
 * programs (bright pass, separable blur) live here too.
 *
 * Pure strings: unit-tested without a GL context, shipped in the lazy
 * `backends/screen.js` chunk.
 */

import { uniformDeclaration, type ResolvedUniform } from "../../glsl";

/** One triangle covering the viewport; `fx_v_uv` 0..1, y up. */
export const SCREEN_VERTEX_SHADER = `#version 300 es
out vec2 fx_v_uv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  fx_v_uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

/**
 * The `ScreenInput` struct and the screen `fx_*` helpers.
 *
 * @experimental
 */
export const SCREEN_PRELUDE = `struct ScreenInput {
  vec4 color;
  vec2 uv;
  vec2 pixel;
  vec2 texel;
  vec2 size;
  float time;
};

vec4 fx_frame(vec2 uv) { return texture(u_fx_frame, uv); }

float fx_hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

float fx_luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

// Ordered-dither threshold in [0, 1) from an n x n Bayer matrix (n = 2, 4
// or 8) at pixel p: the bit-interleave construction, row y, column x.
float fx_bayer(vec2 p, int n) {
  int bits = n >= 8 ? 3 : (n >= 4 ? 2 : 1);
  int size = 1 << bits;
  ivec2 q = ivec2(floor(p)) & ivec2(size - 1);
  int v = 0;
  for (int k = 0; k < 3; k++) {
    if (k >= bits) break;
    int s = 2 * (bits - 1 - k);
    v |= ((q.y >> k) & 1) << s;
    v |= (((q.x ^ q.y) >> k) & 1) << (s + 1);
  }
  return float(v) / float(size * size);
}
`;

/**
 * JS twin of `fx_bayer` (same construction), so a unit test pins the GLSL
 * against the textbook matrices.
 */
export function bayer(x: number, y: number, n: 2 | 4 | 8): number {
  const bits = n >= 8 ? 3 : n >= 4 ? 2 : 1;
  const size = 1 << bits;
  const qx = Math.floor(x) & (size - 1);
  const qy = Math.floor(y) & (size - 1);
  let v = 0;
  for (let k = 0; k < bits; k++) {
    const s = 2 * (bits - 1 - k);
    v |= ((qy >> k) & 1) << s;
    v |= (((qx ^ qy) >> k) & 1) << (s + 1);
  }
  return v / (size * size);
}

/**
 * Assemble one screen effect's fragment shader. `s.size` is the frame's
 * size and `s.pixel` a position on its grid: past DPR 2 the frame runs at
 * an internal size smaller than the drawing buffer (layer.ts), and the last
 * pass, drawing the full-size frame, maps `gl_FragCoord` onto that grid
 * with `u_fx_pixel_scale` (1 everywhere else).
 *
 * On a block grid (`u_fx_block` > 1: this pass, or one before it in the
 * placement, declared `block` — ml-5ya9) the pass runs once per block:
 * `s.color` is the frame pixel at the block's centre, fetched exactly,
 * `s.uv` that pixel's uv, and `s.pixel`, `s.size` and `s.texel` count
 * blocks, so a dither or a grain written per pixel follows the blocks.
 */
export function buildScreenShader(fragment: string, uniforms: ResolvedUniform[], glow: boolean): string {
  return `#version 300 es
precision highp float;
precision highp int;
in vec2 fx_v_uv;
uniform sampler2D u_fx_frame;
${glow ? "uniform sampler2D u_fx_glow;\n" : ""}uniform vec2 u_fx_size;
uniform vec2 u_fx_pixel_scale;
uniform float u_fx_time;
uniform float u_fx_block;
${uniforms.map(uniformDeclaration).join("\n")}
${SCREEN_PRELUDE}
${glow ? "vec3 fx_glow(vec2 uv) { return texture(u_fx_glow, uv).rgb; }\n" : ""}out vec4 fx_fragColor;
vec4 screen_color(ScreenInput s);
void main() {
  ScreenInput s;
  vec2 fx_p = gl_FragCoord.xy * u_fx_pixel_scale;
  if (u_fx_block > 1.0) {
    // On a block grid: the frame pixel at the block's centre (floor(block / 2)
    // pixels into it), fetched exactly, and its uv.
    vec2 fx_at = min(floor(floor(fx_p) / u_fx_block) * u_fx_block + floor(u_fx_block * 0.5), u_fx_size - 1.0);
    s.uv = (fx_at + 0.5) / u_fx_size;
    s.color = texelFetch(u_fx_frame, ivec2(fx_at), 0);
  } else {
    s.uv = fx_v_uv;
    s.color = texture(u_fx_frame, fx_v_uv);
  }
  s.pixel = fx_p / max(u_fx_block, 1.0);
  s.size = u_fx_size / max(u_fx_block, 1.0);
  s.texel = 1.0 / s.size;
  s.time = u_fx_time;
  fx_fragColor = screen_color(s);
}
#line 1
${fragment}
`;
}

/**
 * Glow, step 1: the bright parts of the frame, box-filtered down to the
 * quarter-resolution target (4 bilinear taps cover the 4x4 source block).
 */
export const GLOW_BRIGHT_SHADER = `#version 300 es
precision highp float;
in vec2 fx_v_uv;
uniform sampler2D u_fx_frame;
uniform vec2 u_fx_texel;
uniform float u_fx_threshold;
out vec4 fx_fragColor;
void main() {
  vec3 c = vec3(0.0);
  c += texture(u_fx_frame, fx_v_uv + u_fx_texel * vec2(-1.0, -1.0)).rgb;
  c += texture(u_fx_frame, fx_v_uv + u_fx_texel * vec2( 1.0, -1.0)).rgb;
  c += texture(u_fx_frame, fx_v_uv + u_fx_texel * vec2(-1.0,  1.0)).rgb;
  c += texture(u_fx_frame, fx_v_uv + u_fx_texel * vec2( 1.0,  1.0)).rgb;
  c *= 0.25;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  fx_fragColor = vec4(c * smoothstep(u_fx_threshold, 1.0, l), 1.0);
}`;

/** Glow, steps 2 and 3: a 9-tap Gaussian along `u_fx_dir` (texels). */
export const GLOW_BLUR_SHADER = `#version 300 es
precision highp float;
in vec2 fx_v_uv;
uniform sampler2D u_fx_frame;
uniform vec2 u_fx_texel;
uniform vec2 u_fx_dir;
out vec4 fx_fragColor;
void main() {
  vec2 d = u_fx_dir * u_fx_texel;
  vec3 c = texture(u_fx_frame, fx_v_uv).rgb * 0.227027;
  c += (texture(u_fx_frame, fx_v_uv + d).rgb + texture(u_fx_frame, fx_v_uv - d).rgb) * 0.1945946;
  c += (texture(u_fx_frame, fx_v_uv + 2.0 * d).rgb + texture(u_fx_frame, fx_v_uv - 2.0 * d).rgb) * 0.1216216;
  c += (texture(u_fx_frame, fx_v_uv + 3.0 * d).rgb + texture(u_fx_frame, fx_v_uv - 3.0 * d).rgb) * 0.054054;
  c += (texture(u_fx_frame, fx_v_uv + 4.0 * d).rgb + texture(u_fx_frame, fx_v_uv - 4.0 * d).rgb) * 0.016216;
  fx_fragColor = vec4(c, 1.0);
}`;
