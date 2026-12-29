/*! @license
 * graticule, route and bands — docs example effects for maplibre-yaml (MIT).
 */

/**
 * A planetary-scale grid on a fill (docs
 * /examples/effects-in-practice/#on-the-globe): lines every `spacing`
 * metres of `i.world`, about a pixel and a half wide, over a flat ground.
 *
 * `i.world` is metres from the anchor in the Mercator plane, scaled at the
 * anchor's latitude, on every projection, so on a globe zoomed out to a
 * sphere the same lines draw — and curve with the sphere, since the fill's
 * mesh is cut on MapLibre's own fill grid. A grid hundreds of kilometres
 * apart is what reads from that far out (the built-in `blueprint` caps its
 * grid at 1 km, which a sphere shows as one blended colour).
 *
 * `route` is its line companion (the same page's great-circle route): dashes
 * every `dash` metres of `i.along`, brighter along the stroke's centre by
 * `i.across`. `i.along` is metres in the same Mercator-plane frame, and the
 * line's segments are cut on MapLibre's own line grid, so the dashes keep
 * their spacing and the stroke its width as it curves over the sphere.
 *
 * `bands` is the extrusion companion (the same page's population towers):
 * bands every `band` metres up the walls, by `i.world.z` — the height in
 * metres, on the globe as on Mercator — under a solid roof, both shaded by
 * the building's own `i.diffuse`. A band tens of kilometres tall is what
 * reads on a tower seen from space.
 *
 * A page registers all three before its documents parse:
 *
 *   import { registerEffect, backends, z } from "@maplibre-yaml/effects";
 *   import { register } from "/effects-examples/graticule.js";
 *   register({ registerEffect, backends, z });
 */

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** The effects' types, as a document names them. */
export const TYPE = "graticule";
export const ROUTE = "route";
export const BANDS = "bands";

/** Register the effects through the public API. */
export function register({ registerEffect, z }) {
  const hex = (fallback) => z.string().regex(HEX, "expected a hex color like #14498f").default(fallback);
  registerEffect({
    type: TYPE,
    description: "Grid lines every few hundred kilometres of the world frame, over a flat ground.",
    animated: false,
    params: z
      .object({
        /** The ground between the lines. */
        ground: hex("#14498f"),
        /** The lines. */
        line: hex("#cfeeff"),
        /** Metres between grid lines. */
        spacing: z.number().positive().default(250000),
      })
      .strict(),
    uniforms: (p) => ({ u_ground: p.ground, u_line: p.line, u_spacing: p.spacing }),
    // The document's own static layer is the fallback.
    fallback: (_p, layer) => layer,
    fragment: /* glsl */ `
vec4 effect_color(EffectInput i) {
  vec2 p = i.world.xy / u_spacing;
  vec2 w = max(fwidth(p), vec2(1e-6));
  vec2 g = abs(fract(p - 0.5) - 0.5) / (1.5 * w);
  float line = 1.0 - clamp(min(g.x, g.y), 0.0, 1.0);
  return vec4(mix(u_ground, u_line, line), 1.0);
}
`,
  });
  registerEffect({
    type: ROUTE,
    description: "Dashes along a line every few hundred kilometres, bright along the stroke's centre.",
    animated: false,
    params: z
      .object({
        /** The dashes. */
        color: hex("#ffd166"),
        /** Metres from one dash's start to the next's. */
        dash: z.number().positive().default(400000),
      })
      .strict(),
    uniforms: (p) => ({ u_color: p.color, u_dash: p.dash }),
    fallback: (_p, layer) => layer,
    fragment: /* glsl */ `
vec4 effect_color(EffectInput i) {
  float on = step(0.45, fract(i.along / u_dash));
  float core = 1.0 - 0.5 * abs(i.across);
  return vec4(u_color * mix(0.25, 1.0, on) * core, 1.0);
}
`,
  });
  registerEffect({
    type: BANDS,
    description: "Bands every few tens of kilometres up an extrusion's walls, under a solid roof.",
    animated: false,
    params: z
      .object({
        /** The walls' bands, alternating. */
        wall: hex("#ff8a3d"),
        alt: hex("#7a2e8f"),
        /** The roofs. */
        roof: hex("#ffe08a"),
        /** Metres of height per band. */
        band: z.number().positive().default(25000),
      })
      .strict(),
    uniforms: (p) => ({ u_wall: p.wall, u_alt: p.alt, u_roof: p.roof, u_band: p.band }),
    fallback: (_p, layer) => layer,
    fragment: /* glsl */ `
vec4 effect_color(EffectInput i) {
  float shade = 0.55 + 0.45 * i.diffuse;
  if (i.isRoof) return vec4(u_roof * shade, 1.0);
  vec3 c = mix(u_wall, u_alt, step(0.5, fract(i.world.z / u_band)));
  return vec4(c * shade, 1.0);
}
`,
  });
}
