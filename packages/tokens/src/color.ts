/**
 * @file Colour arithmetic for the token rules
 * @module @maplibre-yaml/tokens/color
 *
 * @description
 * The primitives' hex values are derived, not chosen (P0): neutrals from an
 * OKLab lightness rule, chromatic colours from OKLCH coordinates, and every
 * semantic pair from a WCAG contrast target. This module is what derives
 * them, so the test can recompute each value from its stated rule and fail
 * when a hex in tokens.json drifts from it. OKLab matrices are Björn
 * Ottosson's (https://bottosson.github.io/posts/oklab/); contrast is WCAG 2.x
 * relative luminance.
 */

const linear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gamma = (c: number): number => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function oklabToLinearSrgb(L: number, a: number, b: number): [number, number, number] {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3;
  const m = m_ ** 3;
  const s = s_ ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const toHex = (rgb: [number, number, number]): string =>
  "#" +
  rgb
    .map((v) => Math.round(Math.min(1, Math.max(0, gamma(v))) * 255))
    .map((v) => v.toString(16).padStart(2, "0"))
    .join("");

/**
 * The sRGB hex of an OKLCH colour. Chroma is reduced in steps of 0.002 until
 * the colour is inside the sRGB gamut (the rule the token descriptions state
 * as "chroma clipped"); the chroma actually used is returned with the hex.
 */
export function oklchToHex(L: number, C: number, h: number): { hex: string; chroma: number } {
  const rad = (h * Math.PI) / 180;
  let c = C;
  let rgb = oklabToLinearSrgb(L, c * Math.cos(rad), c * Math.sin(rad));
  while (rgb.some((v) => v < -0.0005 || v > 1.0005) && c > 0) {
    c = Math.max(0, c - 0.002);
    rgb = oklabToLinearSrgb(L, c * Math.cos(rad), c * Math.sin(rad));
  }
  return { hex: toHex(rgb), chroma: c };
}

/** The sRGB hex of the hue-less colour at OKLab lightness `L`. */
export const greyAtLightness = (L: number): string => oklchToHex(L, 0, 0).hex;

/** WCAG 2.x relative luminance of a `#rrggbb` colour. */
export function luminance(hex: string): number {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) throw new Error(`not a #rrggbb colour: ${hex}`);
  const [r, g, b] = [m[1]!, m[2]!, m[3]!].map((h) => linear(parseInt(h, 16) / 255)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.x contrast ratio between two `#rrggbb` colours (≥ 1). */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
