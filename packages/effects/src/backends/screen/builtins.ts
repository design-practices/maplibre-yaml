/**
 * @file The built-in screen effects: bloom, grain, vignette, palette, edges, pixelate (ml-3mwb U8, R14; ml-5ya9)
 * @module @maplibre-yaml/effects
 *
 * @description
 * Written against the same public contract as any third-party screen
 * effect (`registerEffect({ backend: backends.screen, ... })`), reading the
 * same `EffectInput` struct as a layer effect. Params are
 * numbers, booleans and hex colors only (R20): no URL, nothing that becomes
 * shader code. Any number param may be written as a zoom expression in the
 * document (zoom.ts): the schemas here stay plain numbers.
 */

import { z } from "zod/v3";
import type { ScreenEffectDefinition } from "../../contract";
import { screen } from "./index";

const hex = z.string().regex(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i, "expected a hex color like #000000");

/** Params of `bloom`. @experimental */
export const BloomParams = z
  .object({
    /** Luminance (0–0.99) above which the frame glows (below 1: the bright pass ramps from it to 1). */
    threshold: z.number().min(0).max(0.99).default(0.6),
    /** How much of the glow is added back. */
    intensity: z.number().min(0).max(8).default(0.9),
    /** Blur step, in quarter-resolution texels (0–3: the 9-tap blur leaves gaps past 3). */
    radius: z.number().min(0).max(3).default(1.5),
  })
  .strict();
export type BloomParams = z.infer<typeof BloomParams>;

/** Bloom: the bright parts of the frame, blurred at quarter resolution and added back. @experimental */
export const bloom: ScreenEffectDefinition<BloomParams> = {
  type: "bloom",
  description: "Bright parts of the frame glow: a quarter-resolution blur added back.",
  backend: screen,
  params: BloomParams,
  glow: (p) => ({ threshold: p.threshold, radius: p.radius }),
  uniforms: (p) => ({ u_intensity: p.intensity }),
  fragment: /* glsl */ `
vec4 effect_color(EffectInput i) {
  return vec4(i.color.rgb + u_intensity * fx_glow(i.frameUv) * i.color.a, i.color.a);
}
`,
};

/** Params of `grain`. @experimental */
export const GrainParams = z
  .object({
    /** Noise amplitude, 0–1 (0.08 is film-like). */
    amount: z.number().min(0).max(1).default(0.08),
    /** Grain size in device pixels. */
    size: z.number().min(1).max(16).default(1),
    /** Re-roll the grain over time (24 times a second); false is a fixed grain. */
    animate: z.boolean().default(true),
  })
  .strict();
export type GrainParams = z.infer<typeof GrainParams>;

/** Film grain: per-pixel noise, animated unless the reader asked for reduced motion. @experimental */
export const grain: ScreenEffectDefinition<GrainParams> = {
  type: "grain",
  description: "Film grain: per-pixel noise over the frame, re-rolled 24 times a second.",
  backend: screen,
  params: GrainParams,
  animated: (p) => p.animate,
  uniforms: (p) => ({ u_amount: p.amount, u_size: p.size }),
  fragment: /* glsl */ `
vec4 effect_color(EffectInput i) {
  float frame = floor(i.time * 24.0);
  float n = fx_hash(floor(i.screen / u_size) + vec2(frame * 17.0, frame * 59.0)) - 0.5;
  return vec4(clamp(i.color.rgb + n * u_amount * i.color.a, 0.0, 1.0), i.color.a);
}
`,
};

/** Params of `vignette`. @experimental */
export const VignetteParams = z
  .object({
    /** How far toward `color` the corners go, 0–1. */
    strength: z.number().min(0).max(1).default(0.5),
    /** Where the darkening starts: 0 at the centre, 1 at the corners. */
    radius: z.number().min(0).max(1.5).default(0.5),
    /** Width of the falloff, same units. */
    softness: z.number().min(0.01).max(1.5).default(0.5),
    /** The color the edges fall toward. */
    color: hex.default("#000000"),
  })
  .strict();
export type VignetteParams = z.infer<typeof VignetteParams>;

/** Vignette: the frame's edges fall toward a color. @experimental */
export const vignette: ScreenEffectDefinition<VignetteParams> = {
  type: "vignette",
  description: "The frame's edges fall off toward a color.",
  backend: screen,
  params: VignetteParams,
  uniforms: (p) => ({ u_strength: p.strength, u_radius: p.radius, u_softness: p.softness, u_color: p.color }),
  fragment: /* glsl */ `
vec4 effect_color(EffectInput i) {
  float r = length(i.frameUv - 0.5) * 1.41421356;
  float v = smoothstep(u_radius, u_radius + u_softness, r) * u_strength;
  return vec4(mix(i.color.rgb, u_color * i.color.a, v), i.color.a);
}
`,
};

/** The most colors `palette` takes. */
export const PALETTE_MAX = 16;

/** Params of `palette`. @experimental */
export const PaletteParams = z
  .object({
    /** The fixed palette, 2–16 hex colors: every pixel becomes the nearest one. */
    colors: z.array(hex).min(2).max(PALETTE_MAX).default(["#000000", "#555555", "#aaaaaa", "#ffffff"]),
    /** Ordered-dither matrix size: 0 (none), 2, 4 or 8. */
    dither: z.union([z.literal(0), z.literal(2), z.literal(4), z.literal(8)]).default(4),
    /** Dither strength: how far (0–1 of full range) the threshold moves a color before matching. */
    spread: z.number().min(0).max(1).default(0.25),
  })
  .strict();
export type PaletteParams = z.infer<typeof PaletteParams>;

/** The palette padded to {@link PALETTE_MAX} by repeating its last color (one shader for any size). */
export function padPalette(colors: readonly string[]): string[] {
  const out = colors.slice(0, PALETTE_MAX);
  while (out.length < PALETTE_MAX) out.push(out[out.length - 1]!);
  return out;
}

/** Palette: every pixel snaps to the nearest of a fixed set of colors, with ordered dither. @experimental */
export const palette: ScreenEffectDefinition<PaletteParams> = {
  type: "palette",
  description: "A fixed palette with ordered (Bayer) dither: every pixel becomes the nearest color.",
  backend: screen,
  params: PaletteParams,
  uniforms: (p) => ({ u_palette: padPalette(p.colors), u_dither: p.dither, u_spread: p.spread }),
  fragment: /* glsl */ `
vec4 effect_color(EffectInput i) {
  vec3 c = i.color.a > 0.0 ? i.color.rgb / i.color.a : vec3(0.0);
  int n = int(u_dither + 0.5);
  if (n > 0) c += (fx_bayer(i.screen, n) + 0.5 / float(n * n) - 0.5) * u_spread;
  vec3 best = u_palette[0];
  float bestD = 1e9;
  for (int k = 0; k < 16; k++) {
    vec3 d = c - u_palette[k];
    float dd = dot(d, d);
    if (dd < bestD) { bestD = dd; best = u_palette[k]; }
  }
  return vec4(best * i.color.a, i.color.a);
}
`,
};

/** Params of `edges`. @experimental */
export const EdgesParams = z
  .object({
    /** Outline color. */
    color: hex.default("#000000"),
    /** Color difference (0–1.7, RGB distance) across a pixel that counts as an edge. */
    threshold: z.number().min(0.001).max(1.8).default(0.2),
    /** How far apart the compared pixels are, in device pixels. */
    width: z.number().min(0.5).max(8).default(1),
    /** Outline opacity, 0–1. */
    opacity: z.number().min(0).max(1).default(1),
  })
  .strict();
export type EdgesParams = z.infer<typeof EdgesParams>;

/** Edges: outlines where the frame's color changes sharply (no depth: color differences only). @experimental */
export const edges: ScreenEffectDefinition<EdgesParams> = {
  type: "edges",
  description: "Ink outlines where the frame's color changes sharply (color differences, not depth).",
  backend: screen,
  params: EdgesParams,
  uniforms: (p) => ({ u_color: p.color, u_threshold: p.threshold, u_width: p.width, u_opacity: p.opacity }),
  fragment: /* glsl */ `
vec4 effect_color(EffectInput i) {
  vec2 d = (1.0 / i.frameSize) * u_width;
  vec3 l = fx_frame(i.frameUv - vec2(d.x, 0.0)).rgb;
  vec3 r = fx_frame(i.frameUv + vec2(d.x, 0.0)).rgb;
  vec3 b = fx_frame(i.frameUv - vec2(0.0, d.y)).rgb;
  vec3 t = fx_frame(i.frameUv + vec2(0.0, d.y)).rgb;
  float g = max(distance(l, r), distance(b, t));
  float e = smoothstep(u_threshold * 0.5, u_threshold, g) * u_opacity;
  return vec4(mix(i.color.rgb, u_color * i.color.a, e), i.color.a);
}
`,
};

/** Params of `pixelate`. @experimental */
export const PixelateParams = z
  .object({
    /** Block size, CSS pixels (1–64): rounded to whole pixels of the frame, at least one. */
    size: z.number().min(1).max(64).default(4),
  })
  .strict();
export type PixelateParams = z.infer<typeof PixelateParams>;

/**
 * Pixelate: the frame in square blocks, each the colour of its centre pixel
 * (nearest neighbour, no blending). It declares its `block`, so the passes
 * after it (a `palette`'s dither, a `grain`) work per block, and layer
 * effects under it read the block as `i.block`. @experimental
 */
export const pixelate: ScreenEffectDefinition<PixelateParams> = {
  type: "pixelate",
  description: "Pixel art: the frame in square blocks, each the colour of its centre pixel (nearest neighbour).",
  backend: screen,
  params: PixelateParams,
  block: (p) => p.size,
  // On its own block grid, i.color is already the block's centre pixel.
  fragment: /* glsl */ `
vec4 effect_color(EffectInput i) {
  return i.color;
}
`,
};

/** The built-in screen effects, in the order docs list them. */
export const SCREEN_BUILTINS = [bloom, grain, vignette, palette, edges, pixelate] as const;
