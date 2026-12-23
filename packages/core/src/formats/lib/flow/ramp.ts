/**
 * @file A `field-color` / `flow-color` ramp as a lookup texture (flow and field layers U2)
 * @module @maplibre-yaml/core/formats/lib/flow/ramp
 *
 * @description
 * `field-color` and `flow-color` are one colour or an `interpolate` ramp
 * over `["field-value"]` / `["flow-speed"]` (KTD13), already checked at
 * parse (parser/grid-checks.ts). The shaders read the ramp from a
 * {@link RAMP_SIZE}-texel RGBA8 lookup spanning a domain — the field's range
 * for `field`, `[0, max speed]` for `flow` — evaluated here in JS, so no
 * MapLibre expression support for these inputs is needed.
 *
 * The evaluation follows MapLibre's `interpolate` (style-spec
 * `Interpolate.evaluate` and `Color.interpolate`):
 *
 * - below the first stop and above the last, the end colour (clamp); one
 *   stop is that colour everywhere;
 * - between stops, `t = progress / range` (linear) or
 *   `(base^progress - 1) / (base^range - 1)` (exponential; base 1 is linear);
 * - colours interpolate in sRGB, **not premultiplied**, red, green, blue and
 *   alpha each linearly — MapLibre's default `rgb` space interpolates
 *   `unclippedRgb`, the straight-alpha channels. So `transparent → red`
 *   passes through dark half-transparent red, as it does in MapLibre.
 *
 * The texels keep straight alpha; the shaders premultiply (MapLibre blends
 * custom layers as `ONE, ONE_MINUS_SRC_ALPHA`).
 *
 * The colour parser is the chunk's own (the style-spec package is only a
 * devDependency): hex in 3, 4, 6 or 8 digits, `rgb()`/`rgba()` and
 * `hsl()`/`hsla()` in comma or space syntax with an optional `/ alpha`, the
 * CSS named colours and `transparent` — MapLibre's grammar for those forms.
 * `oklch()`, `oklab()` and `color()` (which MapLibre 5+ also reads, and the
 * schema lets through) are not read: such a ramp draws in the fallback colour
 * and the layer says why.
 */

/** Texels in a ramp lookup. Texel `i` is the colour at `min + i / (RAMP_SIZE - 1) * (max - min)`. */
export const RAMP_SIZE = 256;

/** A colour as straight (not premultiplied) red, green, blue, alpha, each 0..1. */
export type Rgba = [number, number, number, number];

// The CSS named colours, as maplibre-gl's parser reads them (CSS Color 4).
const NAMED_TABLE =
  "aliceblue:f0f8ff,antiquewhite:faebd7,aqua:00ffff,aquamarine:7fffd4,azure:f0ffff,beige:f5f5dc,bisque:ffe4c4,black:000000,blanchedalmond:ffebcd,blue:0000ff,blueviolet:8a2be2,brown:a52a2a,burlywood:deb887,cadetblue:5f9ea0,chartreuse:7fff00,chocolate:d2691e,coral:ff7f50,cornflowerblue:6495ed,cornsilk:fff8dc,crimson:dc143c,cyan:00ffff,darkblue:00008b,darkcyan:008b8b,darkgoldenrod:b8860b,darkgray:a9a9a9,darkgreen:006400,darkgrey:a9a9a9,darkkhaki:bdb76b,darkmagenta:8b008b,darkolivegreen:556b2f,darkorange:ff8c00,darkorchid:9932cc,darkred:8b0000,darksalmon:e9967a,darkseagreen:8fbc8f,darkslateblue:483d8b,darkslategray:2f4f4f,darkslategrey:2f4f4f,darkturquoise:00ced1,darkviolet:9400d3,deeppink:ff1493,deepskyblue:00bfff,dimgray:696969,dimgrey:696969,dodgerblue:1e90ff,firebrick:b22222,floralwhite:fffaf0,forestgreen:228b22,fuchsia:ff00ff,gainsboro:dcdcdc,ghostwhite:f8f8ff,gold:ffd700,goldenrod:daa520,gray:808080,green:008000,greenyellow:adff2f,grey:808080,honeydew:f0fff0,hotpink:ff69b4,indianred:cd5c5c,indigo:4b0082,ivory:fffff0,khaki:f0e68c,lavender:e6e6fa,lavenderblush:fff0f5,lawngreen:7cfc00,lemonchiffon:fffacd,lightblue:add8e6,lightcoral:f08080,lightcyan:e0ffff,lightgoldenrodyellow:fafad2,lightgray:d3d3d3,lightgreen:90ee90,lightgrey:d3d3d3,lightpink:ffb6c1,lightsalmon:ffa07a,lightseagreen:20b2aa,lightskyblue:87cefa,lightslategray:778899,lightslategrey:778899,lightsteelblue:b0c4de,lightyellow:ffffe0,lime:00ff00,limegreen:32cd32,linen:faf0e6,magenta:ff00ff,maroon:800000,mediumaquamarine:66cdaa,mediumblue:0000cd,mediumorchid:ba55d3,mediumpurple:9370db,mediumseagreen:3cb371,mediumslateblue:7b68ee,mediumspringgreen:00fa9a,mediumturquoise:48d1cc,mediumvioletred:c71585,midnightblue:191970,mintcream:f5fffa,mistyrose:ffe4e1,moccasin:ffe4b5,navajowhite:ffdead,navy:000080,oldlace:fdf5e6,olive:808000,olivedrab:6b8e23,orange:ffa500,orangered:ff4500,orchid:da70d6,palegoldenrod:eee8aa,palegreen:98fb98,paleturquoise:afeeee,palevioletred:db7093,papayawhip:ffefd5,peachpuff:ffdab9,peru:cd853f,pink:ffc0cb,plum:dda0dd,powderblue:b0e0e6,purple:800080,rebeccapurple:663399,red:ff0000,rosybrown:bc8f8f,royalblue:4169e1,saddlebrown:8b4513,salmon:fa8072,sandybrown:f4a460,seagreen:2e8b57,seashell:fff5ee,sienna:a0522d,silver:c0c0c0,skyblue:87ceeb,slateblue:6a5acd,slategray:708090,slategrey:708090,snow:fffafa,springgreen:00ff7f,steelblue:4682b4,tan:d2b48c,teal:008080,thistle:d8bfd8,tomato:ff6347,turquoise:40e0d0,violet:ee82ee,wheat:f5deb3,white:ffffff,whitesmoke:f5f5f5,yellow:ffff00,yellowgreen:9acd32";

let named: Map<string, number> | undefined;

function namedColor(name: string): Rgba | null {
  named ??= new Map(NAMED_TABLE.split(",").map((entry) => [entry.slice(0, entry.indexOf(":")), parseInt(entry.slice(entry.indexOf(":") + 1), 16)]));
  const hex = named.get(name);
  return hex === undefined ? null : [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255, 1];
}

const clamp01 = (n: number) => Math.min(Math.max(n, 0), 1);

/** Comma syntax throughout (`,,` or `,,,`) or space syntax throughout (`  ` or `  /`). */
function wellSeparated(f1: string | undefined, f2: string | undefined, f3: string | undefined): boolean {
  const format = (f1 || " ") + (f2 || " ") + (f3 ?? "");
  return format === "  " || format === "  /" || format === ",," || format === ",,,";
}

const alphaOf = (a: string | undefined, percent: string | undefined) => (a === undefined ? 1 : clamp01(percent ? +a / 100 : +a));

const RGB = /^rgba?\(\s*([\de.+-]+)(%)?(?:\s+|\s*(,)\s*)([\de.+-]+)(%)?(?:\s+|\s*(,)\s*)([\de.+-]+)(%)?(?:\s*([,/])\s*([\de.+-]+)(%)?)?\s*\)$/;
const HSL = /^hsla?\(\s*([\de.+-]+)(?:deg)?(?:\s+|\s*(,)\s*)([\de.+-]+)%(?:\s+|\s*(,)\s*)([\de.+-]+)%(?:\s*([,/])\s*([\de.+-]+)(%)?)?\s*\)$/;

/** Every component a number (the patterns accept a few strings that aren't). */
const numbers = (c: Rgba): Rgba | null => (c.some(Number.isNaN) ? null : c);

/**
 * A CSS colour string as straight RGBA, 0..1, or null when it is not one this
 * parser reads (see the module notes).
 */
export function parseColor(input: string): Rgba | null {
  const s = input.trim().toLowerCase();
  if (s === "transparent") return [0, 0, 0, 0];
  if (s.startsWith("#")) {
    if (!/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(s)) return null;
    const step = s.length < 6 ? 1 : 2;
    const at = (i: number) => {
      const hex = s.slice(1 + i * step, 1 + (i + 1) * step) || "ff";
      return parseInt(hex.length === 1 ? hex + hex : hex, 16) / 255;
    };
    return [at(0), at(1), at(2), at(3)];
  }
  const rgb = RGB.exec(s);
  if (rgb) {
    const [, r, rp, f1, g, gp, f2, b, bp, f3, a, ap] = rgb;
    if (!wellSeparated(f1, f2, f3)) return null;
    const units = (rp ?? "") + (gp ?? "") + (bp ?? "");
    const max = units === "%%%" ? 100 : units === "" ? 255 : 0;
    if (!max) return null;
    return numbers([clamp01(+r! / max), clamp01(+g! / max), clamp01(+b! / max), alphaOf(a, ap)]);
  }
  const hsl = HSL.exec(s);
  if (hsl) {
    const [, h, f1, sat, f2, l, f3, a, ap] = hsl;
    if (!wellSeparated(f1, f2, f3)) return null;
    const hue = ((+h! % 360) + 360) % 360;
    const sa = Math.min(Math.max(+sat!, 0), 100) / 100;
    const li = Math.min(Math.max(+l!, 0), 100) / 100;
    // CSS Color 4's hslToRgb, as the style spec has it.
    const f = (n: number) => {
      const k = (n + hue / 30) % 12;
      return li - sa * Math.min(li, 1 - li) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    return numbers([f(0), f(8), f(4), alphaOf(a, ap)]);
  }
  return namedColor(s);
}

/** A parsed ramp: ascending stop inputs, their colours, and the interpolation base (1 = linear). */
interface Stops {
  inputs: number[];
  colors: Rgba[];
  base: number;
}

/** The ramp's stops, or the unreadable colour string that stops it being one. */
function stopsOf(ramp: unknown): Stops | string {
  if (typeof ramp === "string") {
    const c = parseColor(ramp);
    return c ? { inputs: [0], colors: [c], base: 1 } : ramp;
  }
  if (!Array.isArray(ramp)) return String(ramp);
  const [, interpolation, , ...rest] = ramp as unknown[];
  const how = Array.isArray(interpolation) ? interpolation : [interpolation];
  const base = how[0] === "exponential" && typeof how[1] === "number" ? how[1] : 1;
  const inputs: number[] = [];
  const colors: Rgba[] = [];
  for (let i = 0; i + 1 < rest.length; i += 2) {
    const raw = rest[i + 1];
    const c = typeof raw === "string" ? parseColor(raw) : null;
    if (!c) return String(raw);
    inputs.push(Number(rest[i]));
    colors.push(c);
  }
  return inputs.length > 0 ? { inputs, colors, base } : JSON.stringify(ramp);
}

/** MapLibre's interpolation factor between `lower` and `upper` (style-spec `exponentialInterpolation`). */
function factor(input: number, base: number, lower: number, upper: number): number {
  const difference = upper - lower;
  const progress = input - lower;
  if (difference === 0) return 0;
  if (base === 1) return progress / difference;
  return (Math.pow(base, progress) - 1) / (Math.pow(base, difference) - 1);
}

function evaluateStops({ inputs, colors, base }: Stops, x: number): Rgba {
  const last = inputs.length - 1;
  if (last === 0 || x <= inputs[0]!) return [...colors[0]!];
  if (x >= inputs[last]!) return [...colors[last]!];
  let i = 0;
  while (i < last - 1 && x >= inputs[i + 1]!) i++;
  const t = factor(x, base, inputs[i]!, inputs[i + 1]!);
  const a = colors[i]!;
  const b = colors[i + 1]!;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t];
}

/**
 * The ramp's colour at `x` (straight RGBA, 0..1): a colour string, or an
 * `interpolate` ramp in the shape the parse rules accept. A colour it can't
 * read evaluates to transparent; {@link rampTexels} reports it instead.
 */
export function evaluateRamp(ramp: unknown, x: number): Rgba {
  const stops = stopsOf(ramp);
  return typeof stops === "string" ? [0, 0, 0, 0] : evaluateStops(stops, x);
}

/**
 * The ramp as {@link RAMP_SIZE} RGBA8 texels (straight alpha) across
 * `domain`, `[min, max]`; a degenerate domain fills every texel with the
 * colour at `min`. An absent ramp, or one with a colour this parser can't
 * read, is `fallback` throughout — the latter with a `problem` naming the
 * colour, for the layer to say once.
 */
export function rampTexels(ramp: unknown, domain: readonly [number, number], fallback: string): { data: Uint8Array; problem?: string } {
  let stops = ramp === undefined ? stopsOf(fallback) : stopsOf(ramp);
  let problem: string | undefined;
  if (typeof stops === "string") {
    problem = `the colour ${stops} can't be drawn here (use hex, rgb(), hsl() or a CSS colour name)`;
    stops = stopsOf(fallback) as Stops;
  }
  const data = new Uint8Array(RAMP_SIZE * 4);
  const [min, max] = domain;
  for (let i = 0; i < RAMP_SIZE; i++) {
    const c = evaluateStops(stops, min + ((max - min) * i) / (RAMP_SIZE - 1));
    for (let k = 0; k < 4; k++) data[i * 4 + k] = Math.round(clamp01(c[k]!) * 255);
  }
  return problem === undefined ? { data } : { data, problem };
}
