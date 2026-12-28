/*! @license
 * feature-tint — a docs example effect for maplibre-yaml (MIT).
 */

/**
 * One fill effect that reads three per-feature and per-frame inputs
 * (docs /examples/effects-in-practice/#per-feature-fills):
 *
 *  - `i.feature`, a number in [0, 1) per feature, hashed from the feature's
 *    properties on a fill: every piece of a polygon a tile seam cuts gets
 *    the same value, so each polygon is one tint across the seam;
 *  - `i.camera`, the camera's position in the same metre frame as
 *    `i.world`: `length(i.world - i.camera)` is the distance to the eye,
 *    which fades the tint into a haze;
 *  - `i.attr.pale` / `i.has.pale`, one per-feature number the DOCUMENT
 *    binds to an expression (`pale: [match, [get, class], …]`), so the
 *    shader names no field of any tile schema. A layer that doesn't bind it
 *    reads `i.has.pale` false and draws its tints at full strength.
 *
 * The definition names no `backend:`, so the same effect applies to fill,
 * line and fill-extrusion layers; the example puts it on two fills.
 *
 * A page registers it before its documents parse:
 *
 *   import { registerEffect, backends, z } from "@maplibre-yaml/effects";
 *   import { register } from "/effects-examples/feature-tint.js";
 *   register({ registerEffect, backends, z });
 */

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** The effect's type, as a document names it. */
export const TYPE = "feature-tint";

/** Register the effect through the public API. */
export function register({ registerEffect, z }) {
  const hex = (fallback) => z.string().regex(HEX, "expected a hex color like #5a8f4e").default(fallback);
  registerEffect({
    type: TYPE,
    description: "Each feature its own tint of one colour, paled by a bound attribute, fading into haze with distance.",
    animated: false,
    // Bound per layer by the document; absent where a layer doesn't bind it.
    attributes: { pale: { type: "number" } },
    params: z
      .object({
        /** The colour every feature's tint is picked around. */
        color: hex("#5a8f4e"),
        /** How far a feature's tint strays from `color`, 0–1. */
        spread: z.number().min(0).max(1).default(0.45),
        /** What a fully pale feature (`pale: 1`) mixes toward. */
        paper: hex("#f4efe2"),
        /** The haze far features fade into. */
        haze: hex("#dfe7ee"),
        /** Metres from the camera where the haze starts. */
        near: z.number().min(0).default(1500),
        /** Metres from the camera where the haze is full. */
        far: z.number().min(1).default(6000),
        /** The haze's strength at `far`, 0–1. */
        hazeMax: z.number().min(0).max(1).default(0.85),
      })
      .strict(),
    uniforms: (p) => ({
      u_color: p.color,
      u_spread: p.spread,
      u_paper: p.paper,
      u_haze: p.haze,
      u_near: p.near,
      u_far: Math.max(p.far, p.near + 1),
      u_haze_max: p.hazeMax,
    }),
    // The document's own static layer is the fallback.
    fallback: (_p, layer) => layer,
    fragment: /* glsl */ `
vec4 effect_color(EffectInput i) {
  // A tint per feature: lighter or darker, warmer or cooler, from i.feature.
  float h = i.feature;
  float h2 = fract(h * 7.31 + 0.27);
  vec3 warm = vec3(1.0, 0.86, 0.62);
  vec3 cool = vec3(0.62, 0.8, 1.0);
  vec3 tint = u_color * mix(1.0 - u_spread, 1.0 + u_spread, h);
  tint *= mix(vec3(1.0), mix(cool, warm, h2), u_spread);
  // The bound attribute pales a feature toward the paper.
  float pale = i.has.pale ? clamp(i.attr.pale, 0.0, 1.0) : 0.0;
  tint = mix(tint, u_paper, pale);
  // Distance haze from the real camera.
  float d = length(i.world - i.camera);
  float haze = u_haze_max * smoothstep(u_near, u_far, d);
  return vec4(mix(clamp(tint, 0.0, 1.0), u_haze, haze), 1.0);
}
`,
  });
}
