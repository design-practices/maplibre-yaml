/*! @license
 * graticule — a docs example effect for maplibre-yaml (MIT).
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
 * A page registers it before its documents parse:
 *
 *   import { registerEffect, backends, z } from "@maplibre-yaml/effects";
 *   import { register } from "/effects-examples/graticule.js";
 *   register({ registerEffect, backends, z });
 */

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** The effect's type, as a document names it. */
export const TYPE = "graticule";

/** Register the effect through the public API. */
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
}
