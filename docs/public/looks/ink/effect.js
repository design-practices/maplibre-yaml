/*! @license
 * Ink — an effects-gallery look for maplibre-yaml (MIT). Original
 * procedural GLSL: a dense city drawn as a pen-and-ink elevation on cream
 * paper. The mood follows the arcology elevation drawings of Paolo Soleri;
 * nothing is traced from them.
 */

/**
 * The look's shaders, registered by the page — never by a document, and not
 * shipped in @maplibre-yaml/effects (looks stay out of the library until two
 * of them share a piece). A page calls:
 *
 *   import { registerEffect, backends, z } from "@maplibre-yaml/effects";
 *   import { register } from "/looks/ink/effect.js";
 *   register({ registerEffect, backends, z });
 *
 * Three effects, one per part of the frame:
 *
 *  - `ink-elevation`, on the buildings (`backends.extrusions`): every wall
 *    a dense cellular texture. The cells are a grid in the wall's own
 *    metres (`uv × faceSize`), coarsened in powers of two so a cell never
 *    shrinks under a few pixels; each cell is an opening in a wall, and how
 *    much ink each carries follows the light (`i.lit`): hatching in the
 *    openings and stipple on the wall between them, sparse where the light
 *    falls and dense in shade, with the darkest openings solid ink. Some
 *    cells are left as white voids. Every few bays (per building, from
 *    `i.feature`) a column stripe runs the wall's full height. Crisp ink
 *    lines draw the corners, the roofline and the ground line (walls, from
 *    their `uv`) and the roof's true outline (roofs, from `i.edge`); a wall
 *    segment shorter than `corner` metres — the facets of a curved wall —
 *    draws no corner lines, so a round tower reads as one surface.
 *  - `ink-ruling`, on the ground's polygons (`backends.fills`): ruled lines
 *    in world metres (the water) or a stipple of dots (the parks), each
 *    coarsened in powers of two with distance so it never greys to mush.
 *  - `ink-paper`, a screen pass (`backends.screen`): the frame as ink on
 *    paper — every colour mapped onto the line from the ink to the paper,
 *    so the drawing is monochrome whatever the layers below it are; the
 *    pen skipping on the paper's tooth, a little ink bleeding into the
 *    fibres, and the paper's own mottle. Procedural, so a canvas export or
 *    a screenshot carries it (no CSS overlay).
 *
 * The document also places MapLibre's own `edges` screen built-in below
 * the water, so every street, block and park edge is inked before the
 * buildings stand on it.
 */

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** The buildings' effect. */
export const ELEVATION = "ink-elevation";
/** The ground's effect. */
export const RULING = "ink-ruling";
/** The frame's effect. */
export const PAPER = "ink-paper";

/** Register the look's three effects through the public API. */
export function register({ registerEffect, backends, z }) {
  const hex = (fallback) => z.string().regex(HEX, "expected a hex color like #1b1815").default(fallback);
  registerElevation({ registerEffect, backends, z, hex });
  if (backends.fills) registerRuling({ registerEffect, backends, z, hex }); // else the water and parks stay flat
  if (backends.screen) registerPaper({ registerEffect, backends, z, hex }); // else no paper
}

/** Shared GLSL: hashes and a value noise (each effect compiles its own copy). */
const NOISE = /* glsl */ `
float ink_h1(float x) { return fract(sin(x * 78.233 + 4.1) * 43758.5453); }
float ink_h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float ink_noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(ink_h2(i), ink_h2(i + vec2(1.0, 0.0)), u.x), mix(ink_h2(i + vec2(0.0, 1.0)), ink_h2(i + vec2(1.0, 1.0)), u.x), u.y);
}
// An anti-aliased band: 1 where x (in units with derivative fw) is within w of 0 (mod 1).
float ink_band(float x, float w, float fw) {
  float d = abs(fract(x + 0.5) - 0.5);
  return 1.0 - smoothstep(w - 0.6 * fw, w + 0.6 * fw, d);
}
`;

function registerElevation({ registerEffect, backends, z, hex }) {
  registerEffect({
    type: ELEVATION,
    description: "A pen-and-ink elevation: cellular walls hatched and stippled by the light, crisp outlines.",
    backend: backends.extrusions,
    animated: false,
    params: z
      .object({
        /** The ink. */
        ink: hex("#1b1815"),
        /** The paper. */
        paper: hex("#f4ecd8"),
        /** Metres between the cells' columns (a bay). */
        bay: z.number().min(1).max(20).default(3.2),
        /** Metres between the cells' rows (a floor). */
        floor: z.number().min(1).max(20).default(3.4),
        /** The smallest a cell is drawn, pixels: finer grids coarsen in powers of two. */
        cellPx: z.number().min(3).max(40).default(8),
        /** Ink on a face the light falls on squarely, 0–1. */
        light: z.number().min(0).max(1).default(0.08),
        /** Ink on a face in full shade, 0–1. */
        dark: z.number().min(0).max(1).default(0.88),
        /** Share of cells left as white voids, 0–1. */
        voids: z.number().min(0).max(1).default(0.14),
        /** Hatch lines across one opening. */
        hatch: z.number().min(1).max(8).default(4),
        /** Bays between column stripes, at the fewest (each building picks its own, up to twice this). */
        columns: z.number().min(2).max(24).default(4),
        /** The grid lines' weight, pixels. */
        gridWidth: z.number().min(0).max(3).default(0.55),
        /** The outlines' weight, pixels. */
        lineWidth: z.number().min(0).max(4).default(1.1),
        /** How much the texture fades in the distance (where its cells have coarsened), 0–1. */
        distance: z.number().min(0).max(1).default(0.5),
        /** Wall segments shorter than this (metres) draw no corner lines: the facets of curves. */
        corner: z.number().min(0).max(50).default(4),
      })
      .strict(),
    uniforms: (p) => ({
      u_ink: p.ink,
      u_paper: p.paper,
      u_cell: [p.bay, p.floor],
      u_cell_px: p.cellPx,
      u_light: p.light,
      u_dark: p.dark,
      u_voids: p.voids,
      u_hatch: p.hatch,
      u_columns: p.columns,
      u_grid_width: p.gridWidth,
      u_line_width: p.lineWidth,
      u_corner: p.corner,
      u_distance: p.distance,
    }),
    // The document's own static layer is the fallback.
    fallback: (_p, layer) => layer,
    fragment: /* glsl */ `${NOISE}
// One level of the cellular texture: ink coverage 0..1 at face-plane metres p,
// for cells of size s (metres), d = how much ink the face carries.
float ink_cells(vec2 p, vec2 s, float d, float id, float level) {
  vec2 q = p / s;
  vec2 fq = max(fwidth(q), vec2(1e-5));
  vec2 ci = floor(q);
  vec2 f = q - ci;
  float h = ink_h2(ci + vec2(id * 731.0, level * 17.0));
  float h2 = ink_h2(ci * 1.37 + vec2(level * 5.0, id * 113.0));
  // a column stripe every few bays (each building its own rhythm), full height
  float every = floor(u_columns * mix(1.0, 2.0, ink_h1(id * 7.0 + level)));
  float column = step(mod(ci.x + floor(id * 50.0), every), 0.5);
  // the grid: thin lines at the cells' borders
  float grid = max(ink_band(q.x, u_grid_width * 0.5 * fq.x, fq.x), ink_band(q.y, u_grid_width * 0.5 * fq.y, fq.y));
  if (column > 0.5) {
    // the stripe: close vertical hatching, deeper than the wall around it, framed
    float lines = ink_band(f.x * (u_hatch + 2.0), mix(0.18, 0.5, d), fq.x * (u_hatch + 2.0));
    float frame = max(ink_band(q.x, 1.1 * fq.x, fq.x), ink_band(q.x - 0.999, 1.1 * fq.x, fq.x));
    return max(max(lines * clamp(d + 0.35, 0.0, 1.0), frame), 0.5 * grid);
  }
  // a white void: a block of cells left as paper (two bays by three floors), no grid inside it
  if (ink_h2(floor(ci / vec2(2.0, 3.0)) + vec2(id * 53.0, level * 7.0)) < u_voids) return 0.0;
  // the opening, inset in its cell
  vec2 o = abs(f - vec2(0.5, 0.52)) - vec2(0.3, 0.31);
  float inside = 1.0 - smoothstep(-0.6, 0.6, max(o.x / fq.x, o.y / fq.y));
  float rim = 1.0 - smoothstep(0.35, 1.0, abs(max(o.x / fq.x, o.y / fq.y)));
  // inside the opening: hatching that thickens with the shade; cross-hatched,
  // then solid, in the deepest
  vec2 g = (f - vec2(0.2, 0.21)) / vec2(0.6, 0.62) * u_hatch;
  float vert = ink_band(g.x, mix(0.06, 0.5, d), fq.x * u_hatch / 0.6);
  float horiz = ink_band(g.y, mix(0.06, 0.5, d), fq.y * u_hatch / 0.62) * smoothstep(0.45, 0.75, d);
  float solid = step(h2, d * d * 0.55);
  float opening = max(max(vert * smoothstep(0.02, 0.2, d), horiz), solid);
  // the wall between the openings: a stipple that thickens with the shade
  vec2 sq = f * 6.0;
  vec2 sc = floor(sq);
  vec2 sj = vec2(ink_h2(sc + ci * 7.0), ink_h2(sc.yx + ci * 3.0)) * 0.5 + 0.25;
  float r = length((fract(sq) - sj) / max(fq * 6.0, vec2(1e-5)));
  float dot_ = (1.0 - smoothstep(0.3, 1.1, r)) * step(ink_h2(sc * 1.9 + ci), (d - 0.25) * 1.2);
  return max(max(inside * opening, rim * mix(0.4, 0.95, d)), max(grid * mix(0.5, 1.0, d), (1.0 - inside) * dot_));
}

vec4 effect_color(EffectInput i) {
  float id = i.feature;
  // How much ink: little where the light falls squarely on the face, a lot in shade.
  float lightness = smoothstep(0.04, 0.75, i.lit);
  float d = mix(u_dark, u_light, lightness);
  float ink = 0.0;

  if (i.isRoof) {
    // Roofs: white voids, outlined at their true edge.
    float mpp = max(length(fwidth(i.world.xy)), 1e-3);
    ink = 1.0 - smoothstep(u_line_width - 0.5, u_line_width + 0.5, i.edge / mpp);
  } else {
    // Walls: the face's own plane in metres (along the wall, up from the ground).
    vec2 p = vec2(i.uv.x * i.faceSize.x + id * 997.0, i.height);
    vec2 fw = max(fwidth(p), vec2(1e-4));
    // the cells' level: a power of two that keeps a cell at least cellPx across
    float lv = max(0.0, log2(u_cell_px * max(fw.x / u_cell.x, fw.y / u_cell.y)));
    float l0 = floor(lv);
    float t = smoothstep(0.7, 1.0, fract(lv));
    float a = ink_cells(p, u_cell * exp2(l0), d, id, l0);
    float b = t > 0.0 ? ink_cells(p, u_cell * exp2(l0 + 1.0), d, id, l0 + 1.0) : 0.0;
    // the distance lightens: fewer, fainter strokes where the cells have coarsened
    ink = mix(a, b, t) * (1.0 - u_distance * smoothstep(1.0, 3.5, lv));
    // Outlines: the roofline and the ground line always; the corners unless the
    // segment is a facet of a curve (shorter than u_corner metres).
    vec2 fu = max(fwidth(i.uv), vec2(1e-5));
    float top = (1.0 - i.uv.y) / fu.y;
    float bottom = i.uv.y / fu.y;
    float side = i.faceSize.x >= u_corner ? min(i.uv.x, 1.0 - i.uv.x) / fu.x : 1e6;
    float w = u_line_width;
    float outline = 1.0 - smoothstep(w - 0.5, w + 0.5, min(min(top, side), bottom));
    ink = max(ink, outline);
  }
  // the far distance pales, outlines too: an elevation's background is drawn lighter
  float far = smoothstep(700.0, 2600.0, length(i.world - i.camera));
  ink *= 1.0 - u_distance * 0.8 * far;
  return vec4(mix(u_paper, u_ink, clamp(ink, 0.0, 1.0)), 1.0);
}
`,
  });
}

function registerRuling({ registerEffect, backends, z, hex }) {
  registerEffect({
    type: RULING,
    description: "Ruled lines (or a stipple of dots) in world metres, coarsening with distance.",
    backend: backends.fills,
    animated: false,
    params: z
      .object({
        /** The ink. */
        ink: hex("#1b1815"),
        /** The paper. */
        paper: hex("#f4ecd8"),
        /** Metres between the lines (or the dots). */
        spacing: z.number().min(0.5).max(500).default(6),
        /** The closest the lines (or dots) are drawn, pixels: finer rulings coarsen in powers of two. */
        minPx: z.number().min(2).max(40).default(4),
        /** A line's (or a dot's) weight, pixels. */
        weight: z.number().min(0.2).max(6).default(0.8),
        /** The lines' direction, degrees clockwise from east. */
        angle: z.number().min(-180).max(180).default(0),
        /** Dots instead of lines: a stipple. */
        dots: z.boolean().default(false),
        /** With dots: the share of the lattice inked, 0–1. */
        density: z.number().min(0).max(1).default(0.5),
      })
      .strict(),
    uniforms: (p) => ({
      u_ink: p.ink,
      u_paper: p.paper,
      u_spacing: p.spacing,
      u_min_px: p.minPx,
      u_weight: p.weight,
      u_angle: (p.angle * Math.PI) / 180,
      u_dots: p.dots ? 1 : 0,
      u_density: p.density,
    }),
    // The document's own static fill is the fallback.
    fallback: (_p, layer) => layer,
    fragment: /* glsl */ `${NOISE}
float ink_rule(vec2 p, float s) {
  vec2 q = p / s;
  vec2 fq = max(fwidth(q), vec2(1e-5));
  if (u_dots > 0.5) {
    vec2 c = floor(q);
    vec2 j = vec2(ink_h2(c), ink_h2(c + 19.0)) * 0.5 + 0.25;
    float r = length((fract(q) - j) / fq);
    return (1.0 - smoothstep(u_weight - 0.5, u_weight + 0.5, r)) * step(ink_h2(c * 1.7 + 3.0), u_density);
  }
  // a line, its ink a little uneven along its length
  float w = u_weight * 0.5 * fq.y;
  return ink_band(q.y, w, fq.y) * mix(0.75, 1.0, ink_noise(vec2(q.x * 0.3, floor(q.y + 0.5))));
}
vec4 effect_color(EffectInput i) {
  float ca = cos(u_angle), sa = sin(u_angle);
  vec2 p = vec2(ca * i.world.x + sa * i.world.y, -sa * i.world.x + ca * i.world.y);
  // the ruling's level: a power of two that keeps the lines at least minPx apart
  float px = max(fwidth(p.y), 1e-4);
  float lv = max(0.0, log2(u_min_px * px / u_spacing));
  float l0 = floor(lv);
  float t = smoothstep(0.6, 1.0, fract(lv));
  float a = ink_rule(p, u_spacing * exp2(l0));
  float b = t > 0.0 ? ink_rule(p, u_spacing * exp2(l0 + 1.0)) : 0.0;
  float ink = mix(a, b, t);
  return vec4(mix(u_paper, u_ink, ink), 1.0);
}
`,
  });
}

function registerPaper({ registerEffect, backends, z, hex }) {
  registerEffect({
    type: PAPER,
    description: "The frame as ink on paper: monochrome, the pen skipping on the paper's tooth.",
    backend: backends.screen,
    params: z
      .object({
        /** The ink. */
        ink: hex("#1b1815"),
        /** The paper. */
        paper: hex("#f4ecd8"),
        /** How far the frame's tones are pushed apart, 0 (as drawn) – 1 (pure ink or paper). */
        contrast: z.number().min(0).max(1).default(0.35),
        /** The pen skipping on the tooth: how much of the ink the paper's grain lifts, 0–1. */
        skip: z.number().min(0).max(1).default(0.18),
        /** Ink bleeding into the fibres around a line, 0–1. */
        bleed: z.number().min(0).max(1).default(0.25),
        /** The paper's mottle: slow variation of its tone, 0–1. */
        mottle: z.number().min(0).max(1).default(0.05),
        /** Pixels across one grain of the paper. */
        grain: z.number().min(0.5).max(12).default(1.6),
      })
      .strict(),
    uniforms: (p) => ({
      u_ink: p.ink,
      u_paper: p.paper,
      u_contrast: p.contrast,
      u_skip: p.skip,
      u_bleed: p.bleed,
      u_mottle: p.mottle,
      u_grain: p.grain,
    }),
    fragment: /* glsl */ `${NOISE}
// The frame's tone at uv: 0 is the ink, 1 the paper.
float ink_tone(vec2 uv) {
  vec4 f = fx_frame(uv);
  vec3 c = f.a > 0.0 ? f.rgb / f.a : vec3(1.0);
  float li = fx_luma(u_ink), lp = fx_luma(u_paper);
  return clamp((fx_luma(c) - li) / max(lp - li, 1e-3), 0.0, 1.0);
}

vec4 effect_color(EffectInput i) {
  float t = ink_tone(i.frameUv);
  // push the tones apart: a drawing is ink or paper, little in between
  float hard = smoothstep(0.15, 0.85, t);
  t = mix(t, hard, u_contrast);
  // a little ink bleeds into the fibres round a line
  vec2 r = 1.0 / i.frameSize;
  float around = min(min(ink_tone(i.frameUv + vec2(r.x, 0.0)), ink_tone(i.frameUv - vec2(r.x, 0.0))),
                     min(ink_tone(i.frameUv + vec2(0.0, r.y)), ink_tone(i.frameUv - vec2(0.0, r.y))));
  t = min(t, mix(1.0, around, u_bleed * 0.6));
  // the paper's tooth: the pen skips where the grain stands up
  vec2 g = i.screen / u_grain;
  float tooth = 0.6 * ink_noise(g) + 0.4 * ink_noise(vec2(g.x * 0.4, g.y * 2.6) + 11.0);
  float inked = 1.0 - t;
  t += inked * u_skip * smoothstep(0.55, 0.9, tooth);
  // the paper's mottle: its tone drifts a little (toward the ink: still on the ink-paper line)
  float m = ink_noise(i.screen / 160.0) * 0.6 + ink_noise(i.screen / 37.0) * 0.4;
  t *= 1.0 - u_mottle * m;
  vec3 c = mix(u_ink, u_paper, clamp(t, 0.0, 1.0));
  return vec4(c * i.color.a, i.color.a);
}
`,
  });
}
