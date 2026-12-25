/*! @license
 * Isometric — an effects-gallery look for maplibre-yaml (MIT). Original
 * procedural GLSL: the city as isometric pixel art, from open data. The
 * visual grammar follows the pixel-art city maps of the "Isometric NYC"
 * kind; nothing is traced from them.
 */

/**
 * The look's shaders, registered by the page — never by a document, and not
 * shipped in @maplibre-yaml/effects (looks stay out of the library until two
 * of them share a piece). A page calls:
 *
 *   import { registerEffect, backends, z } from "@maplibre-yaml/effects";
 *   import { register } from "/looks/isometric/effect.js";
 *   register({ registerEffect, backends, z });
 *
 * Three effects, one per part of the city:
 *
 *  - `iso-block`, on the buildings (`backends.extrusions`): pixel-art
 *    blocks in three tones — the roof, the side the light falls on and the
 *    side in shade (from each face's `normal`, through `i.lit`) — in one of
 *    four materials (brick, limestone, white, glass). The material comes
 *    from the data's building colour where it has one (`i.attr.tone`), and
 *    otherwise from the building's hash (`i.feature`), weighted by its
 *    height band (`i.attr.tall`, or else its height as drawn). Window
 *    grids are snapped to the pixel
 *    pitch: a floor and a bay are whole pixels, merged two (or four) floors
 *    to a row when a floor is drawn smaller than `rowPx`. One-pixel ink
 *    outlines draw the roof's true edge (`i.edge`) and the walls' corners,
 *    roofline and ground line (their `uv`). Roofs carry clutter: plant
 *    boxes and, on mid-rise roofs, the odd water tank, each with its shadow.
 *  - `iso-canopy`, on the lawns and woods (`backends.fills`): grass in two
 *    tones and tree canopies standing up out of it — round dithered blobs
 *    shaded from the upper left, each with its shadow on the grass.
 *  - `iso-water`, on the water (`backends.fills`): the water's colour with
 *    short horizontal glints, a pixel tall.
 *
 * The document puts the library's own `pixelate` and `palette` screen
 * built-ins over the whole frame: square pixels whose size follows the zoom
 * (a zoom expression on `pixelate`'s `size`), then every pixel one of a fixed
 * sixteen colours, with ordered dither per pixel — the labels, the streets
 * and anything else drawn included. The effects draw in the palette's own
 * colours, so they pass through it unchanged, and they measure their
 * "pixels" in `i.block`, the pixelate pass's block in drawing-buffer pixels:
 * a one-pixel outline, a window or a glint drawn `i.block` wide lands on
 * exactly one of its blocks, at every zoom and on every screen. The
 * near-isometric camera's narrow field of view is the page's
 * (`map.setVerticalFieldOfView`): a document cannot set it.
 */

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** The buildings' effect. */
export const BLOCK = "iso-block";
/** The parks' effect. */
export const CANOPY = "iso-canopy";
/** The water's effect. */
export const WATER = "iso-water";

/** Register the look's effects through the public API. */
export function register({ registerEffect, backends, z }) {
  const hex = (fallback) => z.string().regex(HEX, "expected a hex color like #14141e").default(fallback);
  const tones = (fallback) => z.array(z.string().regex(HEX, "expected a hex color like #14141e")).length(fallback.length).default(fallback);
  registerBlock({ registerEffect, backends, z, hex, tones });
  if (backends.fills) {
    // else the parks and the water stay flat
    registerCanopy({ registerEffect, backends, z, tones });
    registerWater({ registerEffect, backends, z, hex });
  }
}

/** Shared GLSL: hashes and a 4×4 ordered (Bayer) threshold in screen pixels (each effect compiles its own copy). */
const COMMON = /* glsl */ `
float iso_h1(float x) { return fract(sin(x * 78.233 + 4.1) * 43758.5453); }
float iso_h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float iso_noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(iso_h2(i), iso_h2(i + vec2(1.0, 0.0)), u.x), mix(iso_h2(i + vec2(0.0, 1.0)), iso_h2(i + vec2(1.0, 1.0)), u.x), u.y);
}
// The 4x4 Bayer threshold of a picture pixel (px counts them), in (0, 1).
float iso_bayer(vec2 px) {
  ivec2 q = ivec2(floor(px)) & ivec2(3);
  int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
  return (float(m[q.y * 4 + q.x]) + 0.5) / 16.0;
}
`;

function registerBlock({ registerEffect, backends, z, hex, tones }) {
  registerEffect({
    type: BLOCK,
    description: "Pixel-art blocks: three-tone faces, one-pixel outlines, pixel-pitch windows, materials and roof clutter.",
    backend: backends.extrusions,
    animated: false,
    // The data's building colour (OpenMapTiles `colour`) picks the material;
    // the height band weights the fallback.
    attributes: { tone: { type: "color" }, tall: { type: "number" } },
    params: z
      .object({
        /** Brick: the shaded side, the lit side, the roof. */
        brick: tones(["#5c2a26", "#93412f", "#c4674a"]),
        /** Limestone (and brownstone): shaded, lit, roof. */
        limestone: tones(["#7d6345", "#b89a6c", "#e0c99a"]),
        /** White (and pale grey) stone and render: shaded, lit, roof. */
        white: tones(["#7a869e", "#b4bccb", "#e8e6dc"]),
        /** Glass and steel: shaded, lit, roof. */
        glass: tones(["#2e3450", "#4c5672", "#7a869e"]),
        /** Windows: on the shaded side, on the lit side, and the glint of a few. */
        windows: tones(["#14141e", "#2e3450", "#b4bccb"]),
        /** The outlines. */
        ink: hex("#14141e"),
        /** Metres per floor. */
        floor: z.number().min(2).max(10).default(3.4),
        /** Metres between window columns. */
        bay: z.number().min(1).max(12).default(3),
        /** The fewest pixels a window row is drawn: smaller floors merge, two or four to a row. */
        rowPx: z.number().int().min(2).max(16).default(3),
        /** The fewest pixels between window columns. */
        colPx: z.number().int().min(2).max(16).default(2),
        /** A wall is the lit side when `i.lit` is above this. */
        split: z.number().min(0).max(1).default(0.3),
        /** Share of windows that catch the light. */
        glint: z.number().min(0).max(1).default(0.12),
        /** Share of roof cells carrying a plant box, 0–1. */
        clutter: z.number().min(0).max(1).default(0.22),
        /** Share of mid-rise roofs with a water tank, 0–1. */
        tanks: z.number().min(0).max(1).default(0.45),
        /** Wall segments shorter than this (metres) draw no corner lines: the facets of curves. */
        corner: z.number().min(0).max(50).default(4),
      })
      .strict(),
    uniforms: (p) => ({
      u_brick: p.brick,
      u_limestone: p.limestone,
      u_white: p.white,
      u_glass: p.glass,
      u_windows: p.windows,
      u_ink: p.ink,
      u_floor: p.floor,
      u_bay: p.bay,
      u_row_px: p.rowPx,
      u_col_px: p.colPx,
      u_split: p.split,
      u_glint: p.glint,
      u_clutter: p.clutter,
      u_tanks: p.tanks,
      u_corner: p.corner,
    }),
    // The document's own static layer is the fallback.
    fallback: (_p, layer) => layer,
    fragment: /* glsl */ `${COMMON}
// The material: 0 brick, 1 limestone, 2 white, 3 glass.
float iso_material(EffectInput i, float tall) {
  if (i.has.tone) {
    vec3 c = i.attr.tone.rgb;
    float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
    float sat = mx > 0.0 ? (mx - mn) / mx : 0.0;
    if (mx < 0.25) return 3.0;                              // black: dark glass and steel
    if (c.b > c.r + 0.04 && c.b >= c.g) return 3.0;         // blue-grey: glass
    if (sat < 0.12) return mx > 0.7 ? 2.0 : 3.0;            // white and pale grey; dark grey: steel
    if (c.g < c.r * 0.78 && sat > 0.25) return 0.0;         // red-brown: brick
    return 1.0;                                             // tan, beige, cream: limestone
  }
  // No colour in the data: a material from the building's hash, weighted by its height.
  float r = iso_h1(i.feature * 31.0 + 0.7);
  if (tall > 90.0) return r < 0.5 ? 3.0 : (r < 0.8 ? 1.0 : 2.0);
  if (tall > 30.0) return r < 0.35 ? 1.0 : (r < 0.6 ? 0.0 : (r < 0.85 ? 2.0 : 3.0));
  return r < 0.6 ? 0.0 : (r < 0.85 ? 1.0 : 2.0);
}
vec3 iso_tone(float m, int k) {
  if (m < 0.5) return u_brick[k];
  if (m < 1.5) return u_limestone[k];
  if (m < 2.5) return u_white[k];
  return u_glass[k];
}

vec4 effect_color(EffectInput i) {
  float id = i.feature;
  // The height band: the bound height, else the building's own as drawn (the
  // top of its walls; the roof's height), so roof and walls agree.
  float top = i.isRoof ? i.height : i.height + (1.0 - i.uv.y) * i.faceSize.y;
  float tall = i.has.tall ? i.attr.tall : top;
  float m = iso_material(i, tall);
  vec3 c;

  if (i.isRoof) {
    // Roofs: the lightest tone, outlined at their true edge, a pixel of
    // parapet shadow inside it, and the clutter.
    vec2 w = i.world.xy;
    float mpp = max(length(fwidth(w)) * 0.75 * i.block, 1e-3);   // metres per (picture) pixel on the roof
    float e = i.edge / mpp;                             // pixels to the edge
    c = iso_tone(m, 2);
    vec2 sunXY = length(i.sun.xy) > 1e-3 ? normalize(i.sun.xy) : vec2(0.0, -1.0);
    // plant boxes and bulkheads: a box per lucky 5 m cell, its shadow away from the light
    vec2 cell = floor(w / 5.0);
    vec2 f = w - (cell + 0.5) * 5.0;
    float hb = iso_h2(cell + vec2(id * 91.0, 3.0));
    float size = mix(0.9, 1.6, iso_h2(cell + 7.0));
    if (hb < u_clutter && i.edge > 2.4 && tall > 8.0) {
      vec2 sh = f + sunXY * 0.9;
      if (max(abs(f.x), abs(f.y)) < size) c = hb < u_clutter * 0.4 ? iso_tone(1.0, 1) : iso_tone(2.0, 1);
      else if (max(abs(sh.x), abs(sh.y)) < size) c = iso_tone(m, 1);
    }
    // a water tank: mid-rise roofs, one lucky 9 m cell, round, on its own shadow
    vec2 tcell = floor(w / 9.0);
    vec2 tf = w - (tcell + 0.5) * 9.0;
    if (tall > 14.0 && tall < 110.0 && iso_h1(id * 13.0) < u_tanks && iso_h2(tcell + id * 17.0) < 0.16 && i.edge > 3.2) {
      float d = length(tf);
      float ds = length(tf + sunXY * 1.2);
      if (d < 1.7) c = (tf.x - tf.y) < -0.6 ? u_limestone[1] : (d > 1.25 ? u_brick[0] : u_limestone[0]);
      else if (ds < 1.7) c = iso_tone(m, 1);
    }
    if (e < 2.0) c = iso_tone(m, 1);                    // the parapet's shadow
    if (e < 1.0) c = u_ink;                             // the outline
    return vec4(c, 1.0);
  }

  // Walls: the lit side or the shaded side.
  bool lit = i.lit > u_split;
  c = iso_tone(m, lit ? 1 : 0);
  // The wall's plane in (picture) pixels, i.block device pixels each: along
  // it (screen x) and up it (screen y).
  float a = i.uv.x * i.faceSize.x;
  float mh = max(abs(dFdx(a)) * i.block, 1e-4);         // metres per pixel along the wall
  float mv = max(abs(dFdy(i.height)) * i.block, 1e-4);  // metres per pixel up the wall
  float px = a / mh, py = i.height / mv;
  float wpx = i.faceSize.x / mh;                        // the wall's width on screen, pixels
  // Window rows: a whole number of pixels, merged two or four floors to a row
  // when a floor is drawn under rowPx.
  float fpx = u_floor / mv;
  float k = exp2(clamp(ceil(log2(u_row_px / max(fpx, 1e-3))), 0.0, 2.0));
  float rowPx = max(u_row_px, floor(fpx * k + 0.5));
  float colPx = max(u_col_px, floor(u_bay / mh + 0.5));
  float rr = floor(py / rowPx), fy = py - rr * rowPx;
  float cc = floor(px / colPx), fx = px - cc * colPx;
  float wy = max(1.0, floor(rowPx * 0.5));
  float wx = max(1.0, floor(colPx * 0.5));
  float fromTop = (1.0 - i.uv.y) * i.faceSize.y / mv;   // pixels below the roofline
  float fromBottom = i.uv.y * i.faceSize.y / mv;        // pixels above the wall's foot
  bool rowIn = fy >= 1.0 && fy < 1.0 + wy && fromTop > 1.5 && fromBottom > 1.0;
  bool colIn = m > 2.5 ? mod(cc, 4.0) > 0.5 : (fx >= 1.0 && fx < 1.0 + wx);   // glass: ribbons, a mullion every few bays
  if (wpx > 3.0 && rowIn && colIn && px > 1.0 && px < wpx - 1.0) {
    float g = iso_h2(vec2(cc, rr) + id * 57.0);
    c = lit ? (g < u_glint ? u_windows[2] : u_windows[1]) : u_windows[0];
  }
  // Outlines, a pixel wide: the roofline and the ground line always; the
  // corners unless the segment is a facet of a curve.
  float side = i.faceSize.x >= u_corner ? min(px, wpx - px) : 1e6;
  if (min(min(fromTop, fromBottom), side) < 1.0) c = u_ink;
  return vec4(c, 1.0);
}
`,
  });
}

function registerCanopy({ registerEffect, backends, z, tones }) {
  registerEffect({
    type: CANOPY,
    description: "Grass in two tones and dithered tree canopies standing up out of it, each with its shadow.",
    backend: backends.fills,
    animated: false,
    params: z
      .object({
        /** The grass: its two tones. */
        grass: tones(["#3d7a3f", "#79b04d"]),
        /** The canopies: shaded, mid, lit — and the outline under them. */
        trees: tones(["#1f4a37", "#3d7a3f", "#79b04d", "#14141e"]),
        /** Metres between trees, at the closest. */
        spacing: z.number().min(2).max(100).default(7),
        /** Share of the places a tree could stand that have one, 0–1. */
        density: z.number().min(0).max(1).default(0.6),
        /** A canopy's radius, metres (each tree varies around it). */
        size: z.number().min(0.5).max(30).default(3.2),
      })
      .strict(),
    uniforms: (p) => ({
      u_grass: p.grass,
      u_trees: p.trees,
      u_spacing: p.spacing,
      u_density: p.density,
      u_size: p.size,
    }),
    // The document's own static fill is the fallback.
    fallback: (_p, layer) => layer,
    fragment: /* glsl */ `${COMMON}
vec4 effect_color(EffectInput i) {
  vec2 w = i.world.xy;
  // (picture) pixels <-> ground metres (columns: metres per pixel along screen x and y)
  mat2 J = mat2(dFdx(w), dFdy(w)) * i.block;
  float det = determinant(J);
  if (abs(det) < 1e-9) return vec4(u_grass[0], 1.0);
  mat2 Ji = inverse(J);
  float mx = length(J[0]);                              // metres per pixel along screen x
  float cosP = clamp(mx / max(length(J[1]), 1e-6), 0.0, 1.0);
  float up = sqrt(1.0 - cosP * cosP) / mx;              // pixels per metre of height
  float b = iso_bayer(floor(i.screen / i.block));
  // the grass: two tones in slow patches, dithered where they meet
  float n = iso_noise(w / 23.0) * 0.7 + iso_noise(w / 7.0) * 0.3;
  vec3 c = n + (b - 0.5) * 0.3 > 0.56 ? u_grass[0] : u_grass[1];
  // the trees: a jittered grid; the nearest canopy covering this pixel wins
  vec2 cell = floor(w / u_spacing);
  float nearest = -1e9;
  bool shade = false;
  for (int dy = -1; dy <= 2; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      vec2 cc = cell + vec2(float(dx), float(dy));
      if (iso_h2(cc + 0.37) > u_density) continue;
      vec2 base = (cc + 0.5 + (vec2(iso_h2(cc + 3.1), iso_h2(cc + 7.3)) - 0.5) * 0.7) * u_spacing;
      float r = u_size * mix(0.7, 1.3, iso_h2(cc + 11.9));
      vec2 d = Ji * (w - base);                         // pixels from the trunk's foot
      float rp = max(r / mx, 1.0);                      // the canopy's radius, pixels
      vec2 o = d - vec2(0.0, r * 1.2 * up);             // from the canopy's centre (it stands up)
      float q = length(o) / rp;
      if (q < 1.0 + (b - 0.5) * 0.35) {
        if (d.y > nearest) {
          nearest = d.y;
          // lit from the upper left, three tones, dithered between them
          float t = 0.55 + 0.55 * dot(o / rp, normalize(vec2(-0.6, 0.8))) + (b - 0.5) * 0.35;
          c = t > 0.85 ? u_trees[2] : (t > 0.35 ? u_trees[1] : u_trees[0]);
          if (q > 0.88 && o.y < 0.0) c = u_trees[3];   // the outline under the canopy
        }
      } else if (nearest < -1e8) {
        // its shadow on the grass, to the lower right: a dithered ellipse
        vec2 s = (d - vec2(rp * 0.6, -rp * 0.1)) / vec2(rp * 1.15, rp * 0.6);
        if (length(s) < 1.0 && b < 0.6) shade = true;
      }
    }
  }
  if (nearest < -1e8 && shade) c = u_trees[0];
  return vec4(c, 1.0);
}
`,
  });
}

function registerWater({ registerEffect, backends, z, hex }) {
  registerEffect({
    type: WATER,
    description: "Water with short horizontal glints, a pixel tall.",
    backend: backends.fills,
    animated: false,
    params: z
      .object({
        /** The water. */
        water: hex("#3a6e9c"),
        /** The glints. */
        glint: hex("#b4bccb"),
        /** Metres between glints (zoomed out, they thin out to stay a few pixels apart). */
        spacing: z.number().min(2).max(500).default(26),
        /** Share of the places a glint could be that have one, 0–1. */
        density: z.number().min(0).max(1).default(0.5),
        /** A glint's length, pixels at the longest. */
        length: z.number().min(1).max(20).default(5),
      })
      .strict(),
    uniforms: (p) => ({ u_water: p.water, u_glint: p.glint, u_spacing: p.spacing, u_density: p.density, u_length: p.length }),
    // The document's own static fill is the fallback.
    fallback: (_p, layer) => layer,
    fragment: /* glsl */ `${COMMON}
vec4 effect_color(EffectInput i) {
  vec2 w = i.world.xy;
  mat2 J = mat2(dFdx(w), dFdy(w)) * i.block;            // metres per (picture) pixel
  if (abs(determinant(J)) < 1e-9) return vec4(u_water, 1.0);
  mat2 Ji = inverse(J);
  vec3 c = u_water;
  // Zoomed out, a pixel covers many metres and glints every u_spacing would
  // cover the water: past 8 m a pixel (zoomed out beyond about z15) they thin out
  // so it reads as water. By 16 m a pixel the glints stand at least 8 pixels
  // apart (the cells grow by doublings: steady within a doubling) and only a
  // sixth of the places that could have one do.
  float mpp = length(J[0]);                             // metres per pixel along screen x
  float far = clamp((mpp - 8.0) / 8.0, 0.0, 1.0);
  float spacing = u_spacing * exp2(max(0.0, ceil(log2(max(mpp * 8.0 * far, 1e-3) / u_spacing))));
  float density = u_density * mix(1.0, 0.15, far);
  vec2 cell = floor(w / spacing);
  for (int dy = -1; dy <= 1; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      vec2 cc = cell + vec2(float(dx), float(dy));
      if (iso_h2(cc + 0.61) > density) continue;
      vec2 at = (cc + 0.5 + (vec2(iso_h2(cc + 2.3), iso_h2(cc + 5.9)) - 0.5) * 0.8) * spacing;
      // in whole (picture) pixels, so the glint is a crisp pixel run
      vec2 d = floor(Ji * (w - at) + 0.5);
      float len = floor(mix(2.0, u_length, iso_h2(cc + 9.7)) + 0.5);
      if (d.y == 0.0 && abs(d.x) < len * 0.5) c = u_glint;
      else if (d.y == -1.0 && abs(d.x - 1.0) < len * 0.3) c = u_glint;
    }
  }
  return vec4(c, 1.0);
}
`,
  });
}
