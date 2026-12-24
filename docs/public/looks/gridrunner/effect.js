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
 * Two effects. `gridrunner`, on the buildings, is built on the base
 * contract (`uv`, `faceSize`, `diffuse`, `world`): opaque, edges from `uv`,
 * window bands from `uv × faceSize`. Per-building variation is seeded from
 * the wall height, the one value every wall of a building shares; roofs
 * carry no outline yet. `datastream`, on the roads, is a line effect
 * (`backends.lines`): pulses along `i.along`, a core across `i.across`.
 */

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** The effect type the look's document names. */
export const TYPE = "gridrunner";
/** The roads' effect: datastreams along the lines. */
export const DATASTREAM = "datastream";

/** Register the `gridrunner` and `datastream` effects through the public API. */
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
  registerDatastream({ registerEffect, backends, z, hex });
}

/**
 * Datastreams: the roads as light that moves. A line effect (the line
 * backend, `backends.lines`): a bright core fading to the stroke's edges
 * (`i.across`), and pulses running along each road (`i.along`, metres —
 * continuous across tile seams), each road at its own phase and in its own
 * direction (`i.feature`). Arterials run in the accent colour: the document
 * binds `arterial` to its road classes (an attribute, so the shader never
 * names a schema); where the data has no class, a share of roads picked by
 * their hash runs in the accent instead. Additive: the streams brighten the
 * blurred road glow beneath them. Animated, under the library's one
 * animation policy — no frames in a hidden tab or off screen, and still
 * under reduced motion.
 */
function registerDatastream({ registerEffect, backends, z, hex }) {
  if (!backends.lines) return; // an effects package without the line backend: the roads stay static
  registerEffect({
    type: DATASTREAM,
    description: "Pulses of light running along the roads (after tangrams/tron-style).",
    backend: backends.lines,
    blend: "additive",
    animated: true,
    attributes: { arterial: { type: "number" } },
    params: z
      .object({
        /** The streams' light. */
        color: hex("#2ef2ff"),
        /** The arterials' light (where `arterial` is 1). */
        accent: hex("#ff7a1a"),
        /** Metres between pulses on one road. */
        spacing: z.number().positive().max(2000).default(140),
        /** A pulse's tail, metres. */
        length: z.number().positive().max(500).default(36),
        /** Pulse speed, metres per second. */
        speed: z.number().min(0).max(500).default(45),
        /** The steady core's brightness under the pulses (0–1). */
        core: z.number().min(0).max(1).default(0.3),
        /** Overall brightness: the halo's blur leaves the stroke faint, so the streams are lifted. */
        gain: z.number().min(0).max(8).default(2.4),
      })
      .strict(),
    uniforms: (p) => ({
      u_color: p.color,
      u_accent: p.accent,
      u_spacing: p.spacing,
      u_length: p.length,
      u_speed: p.speed,
      u_core: p.core,
      u_gain: p.gain,
    }),
    // The document's own static line is the fallback.
    fallback: (_p, layer) => layer,
    fragment: /* glsl */ `
vec4 effect_color(EffectInput i) {
  // No road class in the data (arterial absent): about one road in seven
  // runs in the accent, picked by its hash.
  bool arterial = i.has.arterial ? i.attr.arterial > 0.5 : fract(i.feature * 3.71) < 0.15;
  vec3 tint = arterial ? u_accent : u_color;
  // brightest on the centre line, fading to the stroke's edges
  float across = 1.0 - abs(i.across);
  float body = across * across;
  // pulses: per road a phase, a direction and a slightly different speed
  float dir = i.feature < 0.5 ? 1.0 : -1.0;
  float rate = u_speed * (0.75 + 0.5 * fract(i.feature * 13.7));
  float f = fract((i.along - dir * i.time * rate) / u_spacing + fract(i.feature * 7.31));
  // a sharp head where f wraps, a tail fading behind it
  float behind = (dir > 0.0 ? 1.0 - f : f) * u_spacing;
  float pulse = exp(-behind / u_length);
  vec3 c = u_gain * body * (tint * (u_core + 3.0 * pulse) + vec3(pow(pulse, 4.0)));
  return vec4(c, 1.0);
}
`,
  });
}
