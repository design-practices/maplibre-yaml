/*! @license
 * Night — an effects-gallery look for maplibre-yaml (MIT). Original
 * procedural GLSL: a city after dark, as a black-and-white film still
 * (Metropolis) or a deep-blue colour night (Kodachrome).
 */

/**
 * The look's shaders, registered by the page — never by a document, and not
 * shipped in @maplibre-yaml/effects (looks stay out of the library until two
 * of them share a piece). A page calls:
 *
 *   import { registerEffect, backends, z } from "@maplibre-yaml/effects";
 *   import { register } from "/looks/night/effect.js";
 *   register({ registerEffect, backends, z });
 *
 * Three effects, one per part of the frame. Both presets (night.yaml is
 * Metropolis, night-kodachrome.yaml Kodachrome) use all three; the documents
 * differ only in their params and static colours.
 *
 *  - `night-windows`, on the buildings (`backends.extrusions`): dark masses
 *    with a window grid in metres, a random share of it lit per building
 *    (`i.feature`, seam-stable), and haze that deepens with the distance from
 *    the camera (`i.world − i.camera`). The document binds `tone` to the
 *    data's building colour where it has one; without it each building's
 *    tone comes from `i.feature`.
 *  - `night-streaks`, on the avenues (`backends.lines`): long-exposure light
 *    trails, headlights on one side of the road and tail lights on the
 *    other (`i.across`), their density drifting slowly along it (`i.along`,
 *    `i.time`). Additive; `major` brightens the larger roads (without it, a
 *    share of roads picked by their hash).
 *  - `night-film`, a screen pass (`backends.screen`): halation — the bright
 *    parts of the frame bleed a tinted glow (`fx_glow`) — the film's grade,
 *    from colour to black and white (`mono`), and haze toward the top of the
 *    frame where a pitched map shows the far city. The built-in `grain` and
 *    `vignette` passes finish the frame.
 */

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** The buildings' effect. */
export const WINDOWS = "night-windows";
/** The avenues' effect. */
export const STREAKS = "night-streaks";
/** The frame's effect. */
export const FILM = "night-film";

/** Register the look's three effects through the public API. */
export function register({ registerEffect, backends, z }) {
  const hex = (fallback) => z.string().regex(HEX, "expected a hex color like #ffc46b").default(fallback);
  registerWindows({ registerEffect, backends, z, hex });
  if (backends.lines) registerStreaks({ registerEffect, backends, z, hex }); // else the avenues stay static
  if (backends.screen) registerFilm({ registerEffect, backends, z, hex }); // else the frame is ungraded
}

function registerWindows({ registerEffect, backends, z, hex }) {
  registerEffect({
    type: WINDOWS,
    description: "Dark masses with scattered lit windows, hazing with distance.",
    backend: backends.extrusions,
    animated: false,
    // The building's own colour, where the data has one (OpenMapTiles `colour`).
    attributes: { tone: { type: "color" } },
    params: z
      .object({
        /** The buildings' mass. */
        body: hex("#070b16"),
        /** Lit windows: the warm light. */
        window: hex("#ffc46b"),
        /** Lit windows: the cool light (fluorescent offices, screens). */
        cool: hex("#a9d6ff"),
        /** Share of lit windows that are cool. */
        coolShare: z.number().min(0).max(1).default(0.3),
        /** Share of windows lit, on average; each building varies around it. */
        lit: z.number().min(0).max(1).default(0.22),
        /** Metres per floor: the window rows' pitch. */
        floor: z.number().min(2).max(10).default(3.4),
        /** Metres between window columns. */
        bay: z.number().min(1).max(12).default(2.6),
        /** How strongly the data's building colour tints the mass, 0–1. */
        toneMix: z.number().min(0).max(1).default(0.25),
        /** The haze the city fades into. */
        haze: hex("#1b2c55"),
        /** Metres from the camera where the haze starts. */
        hazeNear: z.number().min(0).max(20000).default(300),
        /** Metres from the camera where it is at its deepest. */
        hazeFar: z.number().min(1).max(50000).default(2400),
        /** The deepest haze, 0–1. */
        hazeMax: z.number().min(0).max(1).default(0.85),
      })
      .strict(),
    uniforms: (p) => ({
      u_body: p.body,
      u_window: p.window,
      u_cool: p.cool,
      u_cool_share: p.coolShare,
      u_lit: p.lit,
      u_floor: p.floor,
      u_bay: p.bay,
      u_tone_mix: p.toneMix,
      u_haze: p.haze,
      u_haze_near: p.hazeNear,
      u_haze_far: Math.max(p.hazeFar, p.hazeNear + 1),
      u_haze_max: p.hazeMax,
    }),
    // The document's own static layer is the fallback.
    fallback: (_p, layer) => layer,
    fragment: /* glsl */ `
float nw_hash(float x) { return fract(sin(x * 78.233 + 4.1) * 43758.5453); }

// 1 inside [lo, hi] of a repeating cell coordinate f in [0, 1), anti-aliased.
float nw_band(float f, float lo, float hi, float aa) {
  return smoothstep(lo - aa, lo + aa, f) * (1.0 - smoothstep(hi - aa, hi + aa, f));
}

vec4 effect_color(EffectInput i) {
  float id = i.feature;
  // The mass: the data's colour where it has one, faintly; else a tone per building.
  vec3 body = u_body * mix(0.75, 1.3, nw_hash(id * 11.0));
  if (i.has.tone) body = mix(body, i.attr.tone.rgb * 0.12, u_tone_mix);
  // walls catch a little of the city's glow; roofs stay darkest
  vec3 c = body * (i.isRoof ? 0.7 : 0.6 + 0.4 * clamp(i.diffuse, 0.0, 1.0));

  if (!i.isRoof) {
    float along = i.uv.x * i.faceSize.x;
    float up = i.uv.y * i.faceSize.y;
    float fy = up / u_floor;
    float fx = along / u_bay;
    float level = floor(fy);
    // Each building its own share of lit windows: some dark, a few blazing.
    float share = clamp(u_lit * mix(0.15, 2.2, pow(nw_hash(id * 23.0 + 1.0), 1.6)), 0.0, 0.95);
    // the street floor: shopfronts, lit more often
    if (level < 1.0) share = max(share, 0.55);
    float cell = level * 131.0 + floor(fx);
    float r = nw_hash(cell * 0.618 + id * 917.0);
    float on = step(1.0 - share, r);
    float aaY = fwidth(fy), aaX = fwidth(fx);
    float pane = nw_band(fract(fy), 0.3, 0.78, aaY) * nw_band(fract(fx), 0.22, 0.78, aaX);
    // per window a colour and a brightness
    float k = nw_hash(cell * 1.37 + id * 53.0);
    vec3 light = (k < u_cool_share ? u_cool : u_window) * mix(0.45, 1.25, nw_hash(cell * 3.1 + id * 7.0));
    float win = on * pane;
    // Cells closer than ~3 px merge into an even glow instead of sparkling.
    float crowd = smoothstep(0.18, 0.45, max(aaX, aaY));
    vec3 lit = mix(light * win, mix(u_window, u_cool, u_cool_share) * share * 0.25, crowd);
    c += lit * 1.35;
    // the unlit glass: a faint reflection
    c += (1.0 - on) * pane * (1.0 - crowd) * u_haze * 0.12;
  }

  // Haze deepens with the distance from the camera; lights fade into it last.
  float d = length(i.world - i.camera);
  float h = u_haze_max * smoothstep(u_haze_near, u_haze_far, d);
  c = mix(c, u_haze, h);
  return vec4(c, 1.0);
}
`,
  });
}

function registerStreaks({ registerEffect, backends, z, hex }) {
  registerEffect({
    type: STREAKS,
    description: "Long-exposure light trails: headlights one way, tail lights the other.",
    backend: backends.lines,
    blend: "additive",
    animated: true,
    // 1 on the larger roads, 0 on the rest (the document binds it to its road classes).
    attributes: { major: { type: "number" } },
    params: z
      .object({
        /** Headlights: the lane on the line's left. */
        head: hex("#ffe2b0"),
        /** Tail lights: the lane on its right. */
        tail: hex("#ff3a1c"),
        /** Metres over which the traffic's density varies along a road. */
        spacing: z.number().positive().max(5000).default(220),
        /** How fast that density drifts, metres per second (0: still). */
        speed: z.number().min(0).max(200).default(6),
        /** Overall brightness. */
        gain: z.number().min(0).max(8).default(1.6),
        /** Brightness of the minor roads, relative to the major ones. */
        minor: z.number().min(0).max(1).default(0.45),
      })
      .strict(),
    uniforms: (p) => ({
      u_head: p.head,
      u_tail: p.tail,
      u_spacing: p.spacing,
      u_speed: p.speed,
      u_gain: p.gain,
      u_minor: p.minor,
    }),
    // The document's own static line is the fallback.
    fallback: (_p, layer) => layer,
    fragment: /* glsl */ `
vec4 effect_color(EffectInput i) {
  // two lanes of light: headlights on the left of the line, tail lights on the right
  bool left = i.across > 0.0;
  vec3 tint = left ? u_head : u_tail;
  float a = abs(i.across);
  float lane = exp(-pow((a - 0.42) / 0.2, 2.0));
  float core = exp(-pow((a - 0.42) / 0.06, 2.0));
  // Traffic: a density drifting along each road, the lanes opposite ways.
  float dir = left ? -1.0 : 1.0;
  float s = i.along / u_spacing - dir * i.time * u_speed / u_spacing;
  float traffic = fx_noise(vec2(s * 3.0, i.feature * 97.0 + (left ? 0.0 : 41.0)));
  traffic = mix(0.3, 1.0, smoothstep(0.15, 0.85, traffic));
  // No road class in the data (major absent): about three roads in ten
  // burn bright, picked by their hash.
  float weight = mix(u_minor, 1.0, i.has.major ? clamp(i.attr.major, 0.0, 1.0) : step(0.7, fract(i.feature * 5.83)));
  vec3 c = u_gain * weight * traffic * (tint * lane + mix(tint, vec3(1.0), 0.6) * core * 0.8);
  return vec4(c, 1.0);
}
`,
  });
}

function registerFilm({ registerEffect, backends, z, hex }) {
  registerEffect({
    type: FILM,
    description: "Halation, the film's grade (colour to black and white) and haze toward the horizon.",
    backend: backends.screen,
    params: z
      .object({
        /** 0 is colour; 1 is black and white. */
        mono: z.number().min(0).max(1).default(0),
        /** The halation's colour: the glow the bright parts bleed. */
        halation: hex("#ff6a3a"),
        /** How much glow is added back. */
        glow: z.number().min(0).max(8).default(1.2),
        /** Luminance (0–0.99) above which the frame glows. */
        threshold: z.number().min(0).max(0.99).default(0.45),
        /** The glow's blur step, in quarter-resolution texels. */
        radius: z.number().min(0).max(3).default(2),
        /** The shadows' colour (the grade's toe). */
        shadows: hex("#02040c"),
        /** The highlights' colour (the grade's shoulder). */
        highlights: hex("#fff3e0"),
        /** Contrast around the middle grey: 1 is unchanged. */
        contrast: z.number().min(0.5).max(2).default(1.15),
        /** The haze toward the top of the frame. */
        haze: hex("#1b2c55"),
        /** How much of it at the top edge, 0–1. */
        hazeTop: z.number().min(0).max(1).default(0.35),
      })
      .strict(),
    glow: (p) => ({ threshold: p.threshold, radius: p.radius }),
    uniforms: (p) => ({
      u_mono: p.mono,
      u_halation: p.halation,
      u_glow: p.glow,
      u_shadows: p.shadows,
      u_highlights: p.highlights,
      u_contrast: p.contrast,
      u_haze: p.haze,
      u_haze_top: p.hazeTop,
    }),
    fragment: /* glsl */ `
vec4 effect_color(EffectInput i) {
  vec3 c = i.color.a > 0.0 ? i.color.rgb / i.color.a : vec3(0.0);
  // haze toward the top of the frame: the far city on a pitched map
  float far = smoothstep(0.35, 1.0, i.frameUv.y);
  c = mix(c, u_haze, u_haze_top * far);
  // halation: the bright parts bleed a tinted glow
  vec3 g = fx_glow(i.frameUv);
  c += u_glow * (g * 0.35 + u_halation * fx_luma(g));
  // the grade: contrast about a dark pivot (a night frame lives below middle
  // grey), then the film's colour by brightness — toe to shoulder — and
  // colour to black and white
  c = clamp(0.18 * pow(max(c, 0.0) / 0.18, vec3(u_contrast)), 0.0, 1.0);
  float y = fx_luma(c);
  vec3 ramp = mix(u_shadows, u_highlights, y);
  vec3 colour = c + (ramp - vec3(y)) * 0.35;
  c = mix(colour, ramp, u_mono);
  return vec4(clamp(c, 0.0, 1.0) * i.color.a, i.color.a);
}
`,
  });
}
