/**
 * @file Shader assembly for the screen backend (ml-3mwb U8, KTD6)
 * @module @maplibre-yaml/effects/backends/screen
 *
 * @description
 * A screen effect supplies only `vec4 effect_color(EffectInput i)`, the
 * contract's struct. This module wraps it: a full-screen-triangle vertex
 * stage with no attributes (`gl_VertexID`), and the whole frame's
 * descriptor for the shared fragment assembly (glsl.ts), which declares the
 * struct, the `fx_*` helpers, the uniforms inferred from `uniforms()` and
 * `main()`, with the effect's source last under `#line 1`. The glow
 * pipeline's own two programs (bright pass, separable blur) live here too.
 *
 * Pure strings: unit-tested without a GL context, shipped in the lazy
 * `backends/screen.js` chunk.
 */

import { assembleFragment, type FragmentKind, type ResolvedUniform } from "../../glsl";
import { neutralFor } from "../../contract-inputs";

/** One triangle covering the viewport; `fx_v_uv` 0..1, y up. */
export const SCREEN_VERTEX_SHADER = `#version 300 es
out vec2 fx_v_uv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  fx_v_uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

/**
 * The whole frame's own `fx_*` helpers, after the contract's: the frame at
 * any uv, luminance and ordered dither.
 *
 * @experimental
 */
export const SCREEN_PRELUDE = `vec4 fx_frame(vec2 uv) { return texture(u_fx_frame, uv); }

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
 * The whole frame as a kind of the shared assembly (glsl.ts
 * `assembleFragment`, KTD2): its varying and uniforms, the frame read
 * before `i` is built, and the frame's inputs. Every layer input reads its
 * frame neutral value (contract-inputs.ts), and so do `sun`, `lit` and
 * `camera`: this layer uploads no light or camera.
 *
 * `i.frameSize` is the frame's size and `i.screen` a position on its grid:
 * past DPR 2 the frame runs at an internal size smaller than the drawing
 * buffer (layer.ts), and the last pass, drawing the full-size frame, maps
 * `gl_FragCoord` onto that grid with `u_fx_pixel_scale` (1 everywhere else).
 *
 * On a block grid (`u_fx_block` > 1: this pass, or one before it in the
 * placement, declared `block`) the pass runs once per block: `i.color` is
 * the frame pixel at the block's centre, fetched exactly, `i.frameUv` that
 * pixel's uv, and `i.screen` and `i.frameSize` count blocks, so a dither or
 * a grain written per pixel follows the blocks.
 *
 * @internal
 */
export const FRAME_FRAGMENT: FragmentKind = {
  kinds: ["frame"],
  varyings: "in vec2 fx_v_uv;",
  uniforms: "uniform sampler2D u_fx_frame;\nuniform vec2 u_fx_size;\nuniform vec2 u_fx_pixel_scale;\n",
  preamble: `  vec2 fx_p = gl_FragCoord.xy * u_fx_pixel_scale;
  vec2 fx_uv;
  vec4 fx_c;
  if (u_fx_block > 1.0) {
    // On a block grid: the frame pixel at the block's centre (floor(block / 2)
    // pixels into it), fetched exactly, and its uv.
    vec2 fx_at = min(floor(floor(fx_p) / u_fx_block) * u_fx_block + floor(u_fx_block * 0.5), u_fx_size - 1.0);
    fx_uv = (fx_at + 0.5) / u_fx_size;
    fx_c = texelFetch(u_fx_frame, ivec2(fx_at), 0);
  } else {
    fx_uv = fx_v_uv;
    fx_c = texture(u_fx_frame, fx_v_uv);
  }
`,
  inputs: {
    screen: "fx_p / max(u_fx_block, 1.0)",
    sun: neutralFor("sun", "frame"),
    camera: neutralFor("camera", "frame"),
    color: "fx_c",
    frameUv: "fx_uv",
    frameSize: "u_fx_size / max(u_fx_block, 1.0)",
  },
};

/**
 * Assemble one screen effect's fragment shader: the shared assembly over
 * {@link FRAME_FRAGMENT}, with the frame's helpers ({@link SCREEN_PRELUDE},
 * and `fx_glow` with `glow`). A deprecated `screen_color` fragment arrives
 * here already bridged (registry.ts `LEGACY_SCREEN_BRIDGE`).
 */
export function buildScreenShader(fragment: string, uniforms: ResolvedUniform[], glow: boolean): string {
  const kind: FragmentKind = {
    ...FRAME_FRAGMENT,
    uniforms: FRAME_FRAGMENT.uniforms + (glow ? "uniform sampler2D u_fx_glow;\n" : ""),
    prelude: SCREEN_PRELUDE + (glow ? "vec3 fx_glow(vec2 uv) { return texture(u_fx_glow, uv).rgb; }\n" : ""),
  };
  return assembleFragment(kind, fragment, uniforms, [], null, 0);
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
