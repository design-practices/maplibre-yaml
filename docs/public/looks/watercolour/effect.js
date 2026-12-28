/*! @license
 * Watercolour — an effects-gallery look for maplibre-yaml (MIT). Original
 * procedural GLSL: a city painted in washes on cold-pressed paper, lit by
 * the sun of any hour.
 */

/**
 * The look's shaders, registered by the page — never by a document, and not
 * shipped in @maplibre-yaml/effects (looks stay out of the library until two
 * of them share a piece). A page calls:
 *
 *   import { registerEffect, backends, z } from "@maplibre-yaml/effects";
 *   import { register } from "/looks/watercolour/effect.js";
 *   register({ registerEffect, backends, z });
 *
 * Three effects, one per part of the frame:
 *
 *  - `watercolour-facade`, on the buildings (`backends.extrusions`): every
 *    face a wash of pigment over the paper, warm ochre where the sun falls
 *    on it (`i.lit`) and a cool mauve glaze where it doesn't, so the light
 *    travels round the buildings as the document's sun moves. The wash is
 *    uneven (noise in metres) and pools darker at the edges of each face —
 *    the wall's own `uv`, the roof's `i.edge`. Ink window grids in metres,
 *    a random share of them lit per building (`i.feature`), and ink at the
 *    corners and the roofline. Below the horizon (`i.sun.z`) the city goes
 *    to dusk and more windows light.
 *  - `watercolour-wash`, on the ground's polygons (`backends.fills`): a
 *    blotchy wash of one colour in world metres (parks, water) over the
 *    ground's colour, brightening a little as the sun climbs. It is drawn
 *    opaque, so polygons that overlap in the data (a garden in a park, a
 *    river in the bay) don't wash twice.
 *  - `watercolour-paper`, a screen pass (`backends.screen`): the painted
 *    frame on paper — the colour wobbles at its edges, pigment pools where
 *    one wash meets another, a lilac wash of air toward the top of the
 *    frame, and the paper's tooth shows through, catching pigment in its
 *    hollows (granulation).
 *
 * MapLibre's `light` (a `light.sun` the document sets from its `hour`
 * parameter) drives `i.sun`/`i.lit`; the shadows on the ground are the
 * library's (`lighting.shadows`), not the look's.
 */

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** The buildings' effect. */
export const FACADE = "watercolour-facade";
/** The ground's effect. */
export const WASH = "watercolour-wash";
/** The frame's effect. */
export const PAPER = "watercolour-paper";

/** Register the look's three effects through the public API. */
export function register({ registerEffect, backends, z }) {
  const hex = (fallback) => z.string().regex(HEX, "expected a hex color like #d9a441").default(fallback);
  registerFacade({ registerEffect, backends, z, hex });
  if (backends.fills) registerWash({ registerEffect, backends, z, hex }); // else the parks stay flat
  if (backends.screen) registerPaper({ registerEffect, backends, z, hex }); // else no paper
}

/** Shared GLSL: a hash and a three-octave value noise (each effect compiles its own copy). */
const NOISE = /* glsl */ `
float wc_hash(float x) { return fract(sin(x * 78.233 + 4.1) * 43758.5453); }
float wc_h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float wc_noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(wc_h2(i), wc_h2(i + vec2(1.0, 0.0)), u.x), mix(wc_h2(i + vec2(0.0, 1.0)), wc_h2(i + vec2(1.0, 1.0)), u.x), u.y);
}
float wc_fbm(vec2 p) {
  return 0.55 * wc_noise(p) + 0.3 * wc_noise(p * 2.07 + 3.1) + 0.15 * wc_noise(p * 4.3 + 7.7);
}
`;

function registerFacade({ registerEffect, backends, z, hex }) {
  registerEffect({
    type: FACADE,
    description: "Washes of warm pigment where the sun falls and a mauve glaze in shade; ink windows.",
    backend: backends.extrusions,
    animated: false,
    // The building's own colour, where the data has one (OpenMapTiles `colour`).
    attributes: { tone: { type: "color" } },
    params: z
      .object({
        /** The paper the washes are laid on. */
        paper: hex("#f6efe0"),
        /** The warm pigment of the faces in the sun. */
        ochre: hex("#d9a441"),
        /** Its second pigment: each building mixes the two. */
        sienna: hex("#c8734a"),
        /** The cool glaze of the faces in shade. */
        mauve: hex("#7d6491"),
        /** The roofs' pigment. */
        roof: hex("#c9a27a"),
        /** How much pigment a lit face carries, 0–1 (the rest is paper). */
        density: z.number().min(0).max(1).default(0.62),
        /** How deep the shade glaze is, 0–1. */
        shade: z.number().min(0).max(1).default(0.7),
        /** Metres across one blot of the uneven wash. */
        wash: z.number().min(1).max(500).default(14),
        /** How uneven the wash is, 0–1. */
        blotch: z.number().min(0).max(1).default(0.5),
        /** Pixels over which the pigment pools at a face's edges. */
        pool: z.number().min(0).max(40).default(6),
        /** How much darker the pooled edge is, 0–1. */
        poolDepth: z.number().min(0).max(1).default(0.3),
        /** The ink. */
        ink: hex("#3a2a33"),
        /** The ink line's width, pixels. */
        inkWidth: z.number().min(0).max(4).default(0.9),
        /** Lit windows. */
        window: hex("#f2c14e"),
        /** Share of windows lit by day, on average; each building varies around it. */
        lit: z.number().min(0).max(1).default(0.1),
        /** Metres per floor: the window rows' pitch. */
        floor: z.number().min(2).max(10).default(3.6),
        /** Metres between window columns. */
        bay: z.number().min(1).max(12).default(3.2),
        /** How strongly the data's building colour tints the pigment, 0–1. */
        toneMix: z.number().min(0).max(1).default(0.2),
        /** Dusk: the colour the city goes to once the sun is down. */
        dusk: hex("#4a3d66"),
      })
      .strict(),
    uniforms: (p) => ({
      u_paper: p.paper,
      u_ochre: p.ochre,
      u_sienna: p.sienna,
      u_mauve: p.mauve,
      u_roof: p.roof,
      u_density: p.density,
      u_shade: p.shade,
      u_wash: p.wash,
      u_blotch: p.blotch,
      u_pool: p.pool,
      u_pool_depth: p.poolDepth,
      u_ink: p.ink,
      u_ink_width: p.inkWidth,
      u_window: p.window,
      u_lit: p.lit,
      u_floor: p.floor,
      u_bay: p.bay,
      u_tone_mix: p.toneMix,
      u_dusk: p.dusk,
    }),
    // The document's own static layer is the fallback.
    fallback: (_p, layer) => layer,
    fragment: /* glsl */ `${NOISE}
vec4 effect_color(EffectInput i) {
  float id = i.feature;
  // the sun: 0 below the horizon .. 1 well up; and how squarely it falls on this face
  float day = smoothstep(-0.03, 0.06, i.sun.z);
  float sunlit = day * smoothstep(0.02, 0.32, i.lit);

  // Where on the face, in metres: a wall's own plane (along, up), or the ground plan on a roof.
  float along = i.uv.x * i.faceSize.x;
  float up = i.uv.y * i.faceSize.y;
  vec2 p = i.isRoof ? i.world.xy : vec2(along + id * 517.0, i.height);
  // the uneven wash: blots of more and less pigment, and the paper's grain catching it
  float blot = mix(1.0, mix(0.55, 1.35, wc_fbm(p / u_wash)), u_blotch);
  float grain = wc_noise(p * 1.7);

  // The pigment: each building its own mix of ochre and sienna (or the data's colour).
  vec3 pig = mix(u_ochre, u_sienna, pow(wc_hash(id * 13.0), 1.5));
  if (i.has.tone) pig = mix(pig, i.attr.tone.rgb, u_tone_mix);
  if (i.isRoof) pig = mix(u_roof, pig, 0.25);
  float dens = clamp(u_density * blot * (0.9 + 0.2 * grain), 0.0, 1.0);
  vec3 lit = mix(u_paper, pig, dens * (i.isRoof ? 0.75 : 1.0));
  // shade: a mauve glaze over the same wash (multiplied, as a glaze is), deeper on walls
  vec3 glaze = mix(vec3(1.0), u_mauve / max(max(u_mauve.r, u_mauve.g), u_mauve.b), u_shade * clamp(blot, 0.0, 1.2));
  vec3 shade = mix(lit * glaze, u_mauve, 0.55 * u_shade) * (i.isRoof ? 1.08 : 0.97);
  vec3 c = mix(shade, lit, sunlit);

  // Pigment pools at a face's edges: walls from their uv, roofs from i.edge (metres to the true edge).
  float mpp = max(length(fwidth(i.world.xy)), 1e-3); // metres per pixel, about
  float edgePx = i.isRoof ? i.edge / mpp : fx_edge_px(i.uv, true);
  float wobble = (wc_noise(p * 0.35 + 9.0) - 0.5) * u_pool;
  float pool = 1.0 - smoothstep(0.0, max(u_pool, 0.5), edgePx + wobble);
  c *= 1.0 - u_pool_depth * pool * (0.7 + 0.3 * grain) * (i.isRoof ? 0.6 : 1.0);

  // Ink: at the corners and the roofline (walls), at the roof's true edge (roofs).
  float inkW = u_ink_width * mix(0.6, 1.4, wc_noise(p * 0.8 + 3.0));
  float ink = i.isRoof ? 1.0 - smoothstep(inkW - 0.5, inkW + 0.5, edgePx) : fx_outline(i.uv, inkW);

  // A window grid in metres, ink-outlined, some panes lit.
  float glow = 0.0;
  if (!i.isRoof && i.faceSize.x > u_bay && i.faceSize.y > u_floor) {
    float fy = up / u_floor;
    float fx = along / u_bay;
    vec2 fw = max(vec2(fwidth(fx), fwidth(fy)), vec2(1e-4));
    vec2 f = vec2(fract(fx), fract(fy));
    // a pane in its cell, in pixels from its border (negative inside)
    vec2 q = (abs(f - vec2(0.5, 0.55)) - vec2(0.23, 0.25)) / fw;
    float sd = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
    float pane = 1.0 - smoothstep(-0.5, 0.5, sd);
    float frame = 1.0 - smoothstep(0.35 * u_ink_width, 0.35 * u_ink_width + 0.8, abs(sd));
    // no windows in the parapet, nor in a cell cut short at the wall's end
    float rows = floor(i.faceSize.y / u_floor);
    float keep = step(floor(fy), rows - 1.0) * step(floor(fx) + 1.0, floor(i.faceSize.x / u_bay));
    // cells under ~4 px fade into an even tint instead of shimmering
    float crowd = smoothstep(0.14, 0.3, max(fw.x, fw.y));
    keep *= 1.0 - crowd;
    float cell = floor(fy) * 131.0 + floor(fx);
    float share = clamp(mix(u_lit, max(u_lit, 0.45), 1.0 - day) * mix(0.2, 2.0, wc_hash(id * 29.0 + 1.0)), 0.0, 0.9);
    float on = step(1.0 - share, wc_hash(cell * 0.618 + id * 917.0));
    // dark glass: the face's own colour, deeper and cooler; lit glass: a warm wash
    vec3 glass = mix(c * mix(0.62, 0.82, wc_hash(cell * 2.3 + id * 41.0)), u_mauve * 0.8, 0.35);
    vec3 pane_c = mix(glass, mix(c, u_window, 0.85), on);
    c = mix(c, pane_c, pane * keep * 0.85);
    ink = max(ink, frame * keep * 0.8);
    glow = on * pane * keep;
    c = mix(c, c * 0.9, crowd * 0.5); // distant walls: the grid as a slightly deeper wash
  }
  c = mix(c, u_ink, ink * 0.6);

  // Once the sun is down: dusk, with the lit windows glowing out of it.
  vec3 night = mix(u_dusk * (i.isRoof ? 0.8 : 1.0) * mix(0.85, 1.1, blot), u_window, glow);
  c = mix(night, c, day);
  return vec4(c, 1.0);
}
`,
  });
}

function registerWash({ registerEffect, backends, z, hex }) {
  registerEffect({
    type: WASH,
    description: "A blotchy wash of one colour over the ground's.",
    backend: backends.fills,
    animated: false,
    params: z
      .object({
        /** The wash's colour. */
        color: hex("#8fb27a"),
        /** The ground it is washed over (the document's background colour). */
        ground: hex("#e7dabf"),
        /** Its strongest coverage of the ground, 0–1. */
        opacity: z.number().min(0).max(1).default(0.75),
        /** Metres across one blot. */
        scale: z.number().min(1).max(2000).default(40),
        /** How uneven the wash is, 0–1. */
        blotch: z.number().min(0).max(1).default(0.6),
        /** A second colour the wash drifts toward in its blots. */
        bloom: hex("#c7c46a"),
      })
      .strict(),
    uniforms: (p) => ({
      u_color: p.color,
      u_ground: p.ground,
      u_opacity: p.opacity,
      u_scale: p.scale,
      u_blotch: p.blotch,
      u_bloom: p.bloom,
    }),
    // The document's own static fill is the fallback.
    fallback: (_p, layer) => layer,
    fragment: /* glsl */ `${NOISE}
vec4 effect_color(EffectInput i) {
  vec2 p = i.world.xy / u_scale;
  float b = wc_fbm(p);
  float tint = smoothstep(0.35, 0.8, wc_fbm(p * 0.6 + 21.0));
  vec3 c = mix(u_color, u_bloom, 0.45 * tint);
  // a lower sun, a darker wash
  c *= mix(0.88, 1.04, smoothstep(0.0, 0.8, i.lit));
  float a = u_opacity * mix(1.0, mix(0.45, 1.0, b), u_blotch) * (0.9 + 0.1 * wc_noise(i.world.xy * 0.9));
  return vec4(mix(u_ground, c, a), 1.0);
}
`,
  });
}

function registerPaper({ registerEffect, backends, z, hex }) {
  registerEffect({
    type: PAPER,
    description: "The frame on paper: wobbling edges, pigment pooling where washes meet, the paper's tooth.",
    backend: backends.screen,
    params: z
      .object({
        /** The paper's colour (the frame's unpainted white maps to it). */
        paper: hex("#f6efe0"),
        /** Pixels the colour edges wobble by. */
        wobble: z.number().min(0).max(8).default(2.2),
        /** Pixels across one wobble. */
        wobbleScale: z.number().min(2).max(200).default(26),
        /** How much darker the pigment pools where one colour meets another, 0–1. */
        edge: z.number().min(0).max(1).default(0.45),
        /** The pooling's reach, pixels. */
        edgeWidth: z.number().min(0.5).max(6).default(2),
        /** The paper's tooth: how much its texture shows, 0–1. */
        tooth: z.number().min(0).max(1).default(0.12),
        /** The air: a wash toward the top of the frame, where a pitched map shows the distance. */
        air: hex("#c4b1dc"),
        /** How much of it at the top edge, 0–1. */
        airTop: z.number().min(0).max(1).default(0.35),
        /** Granulation: pigment caught in the tooth's hollows, 0–1. */
        granulation: z.number().min(0).max(1).default(0.35),
        /** Pixels across one grain of the paper. */
        grain: z.number().min(0.5).max(12).default(2.2),
      })
      .strict(),
    uniforms: (p) => ({
      u_paper: p.paper,
      u_wobble: p.wobble,
      u_wobble_scale: p.wobbleScale,
      u_edge: p.edge,
      u_edge_width: p.edgeWidth,
      u_tooth: p.tooth,
      u_air: p.air,
      u_air_top: p.airTop,
      u_granulation: p.granulation,
      u_grain: p.grain,
    }),
    fragment: /* glsl */ `${NOISE}
vec3 wc_rgb(vec4 f) { return f.a > 0.0 ? f.rgb / f.a : vec3(1.0); }

vec4 effect_color(EffectInput i) {
  vec2 texel = 1.0 / i.frameSize;
  // the painted edges wobble: sample the frame a few pixels off, by a slow noise
  vec2 px = i.screen;
  vec2 n = vec2(wc_fbm(px / u_wobble_scale), wc_fbm(px / u_wobble_scale + 17.3)) - 0.5;
  vec2 uv = i.frameUv + n * 2.0 * u_wobble * texel;
  vec4 f = fx_frame(uv);
  vec3 c = wc_rgb(f);
  // pigment pools where one wash meets another: the colour's difference from its neighbours
  vec2 r = u_edge_width * texel;
  vec3 ring = (wc_rgb(fx_frame(uv + vec2(r.x, 0.0))) + wc_rgb(fx_frame(uv - vec2(r.x, 0.0)))
             + wc_rgb(fx_frame(uv + vec2(0.0, r.y))) + wc_rgb(fx_frame(uv - vec2(0.0, r.y)))) * 0.25;
  float step_ = length(c - ring);
  // only the darker side of an edge pools (pigment gathers at the wash's rim)
  float darker = step(fx_luma(c), fx_luma(ring) + 0.02);
  c *= 1.0 - u_edge * smoothstep(0.02, 0.22, step_) * mix(0.35, 1.0, darker);
  // the air: a lilac wash laid over the distance, unevenly
  float far = smoothstep(0.45, 1.0, i.frameUv.y) * mix(0.7, 1.0, wc_fbm(px / 90.0));
  c = mix(c, c * u_air / max(fx_luma(u_air), 1e-3) * 0.85 + u_air * 0.15, u_air_top * far);
  // the tooth: a fine, fibrous height field in screen pixels
  vec2 g = px / u_grain;
  float tooth = 0.5 * wc_noise(g) + 0.3 * wc_noise(g * 2.3 + 5.0) + 0.2 * wc_noise(vec2(g.x * 0.35, g.y * 3.1) + 11.0);
  // pigment (how far from paper) settles in the hollows
  float pigment = clamp(1.0 - fx_luma(c) / max(fx_luma(u_paper), 1e-3), 0.0, 1.0);
  c *= 1.0 + u_tooth * (tooth - 0.5);
  c *= 1.0 - u_granulation * pigment * smoothstep(0.35, 0.75, 1.0 - tooth) * 0.5;
  return vec4(clamp(c, 0.0, 1.0) * f.a, f.a);
}
`,
  });
}
