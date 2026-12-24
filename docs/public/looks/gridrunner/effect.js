/*! @license
 * Gridrunner — an effects-gallery look for maplibre-yaml.
 * After tangrams/tron-style (https://github.com/tangrams/tron-style),
 * MIT © 2013-2016 Mapzen. Original procedural GLSL; the cyan-and-orange
 * mood, glowing wall edges and per-building window bands follow that style.
 *
 * The MIT License (MIT) — Copyright (c) 2013-2016 Mapzen
 * Permission is hereby granted, free of charge, to any person obtaining a
 * copy of this software and associated documentation files (the
 * "Software"), to deal in the Software without restriction, including
 * without limitation the rights to use, copy, modify, merge, publish,
 * distribute, sublicense, and/or sell copies of the Software, and to permit
 * persons to whom the Software is furnished to do so, subject to the
 * following conditions: The above copyright notice and this permission
 * notice shall be included in all copies or substantial portions of the
 * Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.
 */

/**
 * The look's shader, registered by the page — never by a document, and not
 * shipped in @maplibre-yaml/effects (looks stay out of the library until two
 * of them share a piece). A page calls:
 *
 *   import "@maplibre-yaml/effects/register";
 *   import { registerEffect, backends, z } from "@maplibre-yaml/effects";
 *   import { register } from "/looks/gridrunner/effect.js";
 *   register({ registerEffect, backends, z });
 *
 * Built on today's effect contract only (`uv`, `faceSize`, `diffuse`,
 * `world`): opaque, edges from `uv`, window bands from `uv × faceSize`.
 * Per-building variation is seeded from the wall height, the one value every
 * wall of a building shares today; `i.feature` (a seam-stable feature hash)
 * replaces it later. Roofs carry no outline until the contract reports the
 * distance to a roof edge.
 */

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** The effect type the look's document names. */
export const TYPE = "gridrunner";

/** Register the `gridrunner` effect through the public API. */
export function register({ registerEffect, backends, z }) {
  const hex = (fallback) => z.string().regex(HEX, "expected a hex color like #2ef2ff").default(fallback);
  registerEffect({
    type: TYPE,
    description: "Glowing wall edges and banded windows on a black grid (after tangrams/tron-style).",
    backend: backends.extrusions,
    params: z
      .object({
        /** Wall-edge and window light. */
        edge: hex("#2ef2ff"),
        /** Light of the accent buildings. */
        accent: hex("#ff7a1a"),
        /** Wall and roof colour. */
        body: hex("#04111c"),
        /** Share of buildings lit in the accent colour. */
        accentShare: z.number().min(0).max(1).default(0.22),
        /** Share of window bands lit. */
        lit: z.number().min(0).max(1).default(0.55),
        /** Metres per floor: the window band pitch. */
        floor: z.number().min(1).max(20).default(3.4),
        /** Metres between roof grid lines. */
        grid: z.number().positive().max(200).default(8),
      })
      .strict(),
    uniforms: (p) => ({
      u_edge: p.edge,
      u_accent: p.accent,
      u_body: p.body,
      u_accent_share: p.accentShare,
      u_lit: p.lit,
      u_floor: p.floor,
      u_grid: p.grid,
    }),
    // The document's own static layer is the fallback.
    fallback: (_p, layer) => layer,
    animated: false,
    fragment: /* glsl */ `
float gr_hash(float x) { return fract(sin(x * 91.3458 + 1.7) * 47453.5453); }

// 1 inside [lo, hi] of a repeating cell coordinate f in [0, 1), anti-aliased.
float gr_band(float f, float lo, float hi, float aa) {
  return smoothstep(lo - aa, lo + aa, f) * (1.0 - smoothstep(hi - aa, hi + aa, f));
}

// A faint metre grid on the roofs: the "grid" the city stands on.
vec3 gr_roof(EffectInput i) {
  vec2 q = i.world.xy / u_grid;
  vec2 w = max(fwidth(q), vec2(1e-5));
  vec2 g = abs(fract(q - 0.5) - 0.5) / w;
  float line = 1.0 - clamp(min(g.x, g.y), 0.0, 1.0);
  float fade = 1.0 - smoothstep(0.1, 0.3, max(w.x, w.y));
  return u_body * 1.15 + u_edge * line * fade * 0.12;
}

vec4 effect_color(EffectInput i) {
  if (i.isRoof) return vec4(gr_roof(i), 1.0);

  // One seed per building: every wall of an extrusion has the same height.
  float seed = gr_hash(floor(i.faceSize.y * 4.0) + 0.37);
  vec3 tint = seed > 1.0 - u_accent_share ? u_accent : u_edge;

  // Window bands from uv x faceSize: metres along the wall and up from its foot.
  float along = i.uv.x * i.faceSize.x;
  float up = i.uv.y * i.faceSize.y;
  float fy = up / u_floor;
  float level = floor(fy);
  // Per building: continuous ribbons or a window grid, and its column pitch.
  bool ribbons = gr_hash(seed * 17.0 + 3.0) < 0.4;
  float colW = mix(1.8, 4.2, gr_hash(seed * 29.0 + 5.0));
  float fx = along / colW;
  float cell = ribbons ? level : level * 157.0 + floor(fx);
  float on = step(1.0 - u_lit, gr_hash(cell * 0.731 + seed * 97.0));
  float aaY = fwidth(fy), aaX = fwidth(fx);
  float win = on * gr_band(fract(fy), 0.28, 0.72, aaY)
            * (ribbons ? 1.0 : gr_band(fract(fx), 0.18, 0.82, aaX));
  // Cells closer than ~3 px merge into an even wash instead of sparkling.
  float crowd = smoothstep(0.16, 0.42, max(aaY, ribbons ? 0.0 : aaX));
  win = mix(win, u_lit * 0.3, crowd);
  // Brighter at the foot, fading up the wall (tron-style's wall gradient).
  float rise = 1.0 - 0.5 * i.uv.y;

  vec3 c = u_body * (0.5 + 0.7 * clamp(i.diffuse, 0.0, 1.0));
  c += tint * win * 0.42 * rise;

  // Wall edges: building corners and the roofline, from uv.
  float px = fx_edge_px(i.uv, false);
  float core = 1.0 - smoothstep(0.5, 1.5, px);
  float glow = exp(-px * 0.45) * 0.4;
  c = mix(c, tint, clamp(glow, 0.0, 1.0));
  c = mix(c, mix(tint, vec3(1.0), 0.45), core);
  return vec4(c, 1.0);
}
`,
  });
}
