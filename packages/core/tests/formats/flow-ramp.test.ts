/**
 * @file The flow chunk's ramp lookup (flow and field layers U2)
 *
 * @description
 * `field-color` and `flow-color` are a colour or an `interpolate` ramp over
 * `["field-value"]` / `["flow-speed"]` (KTD13). The chunk evaluates either to
 * a 256-texel RGBA8 lookup in JS, with MapLibre's `interpolate` semantics:
 * stops clamp at both ends, exponential uses the style spec's
 * `(base^progress - 1) / (base^range - 1)`, and colours interpolate in
 * non-premultiplied sRGB, alpha included (style-spec `Color.interpolate`,
 * space `rgb`, on `unclippedRgb`). The texels are straight (not
 * premultiplied) alpha; the shaders premultiply.
 */

import { describe, it, expect } from "vitest";
import { evaluateRamp, parseColor, rampTexels, RAMP_SIZE } from "../../src/formats/lib/flow/ramp";

const close = (a: readonly number[], b: readonly number[], eps = 1e-6) => {
  expect(a.length).toBe(b.length);
  a.forEach((v, i) => expect(Math.abs(v - b[i]!), `component ${i}: ${v} vs ${b[i]}`).toBeLessThan(eps));
};

const texel = (data: Uint8Array, i: number) => [...data.subarray(i * 4, i * 4 + 4)];

describe("parseColor", () => {
  it("reads hex in 3, 4, 6 and 8 digits", () => {
    close(parseColor("#f00")!, [1, 0, 0, 1]);
    close(parseColor("#f008")!, [1, 0, 0, 0x88 / 255]);
    close(parseColor("#3366CC")!, [0x33 / 255, 0x66 / 255, 0xcc / 255, 1]);
    close(parseColor("#33669980")!, [0x33 / 255, 0x66 / 255, 0x99 / 255, 0x80 / 255]);
  });

  it("reads rgb() and rgba(), comma and space syntax, numbers and percentages", () => {
    close(parseColor("rgb(255, 128, 0)")!, [1, 128 / 255, 0, 1]);
    close(parseColor("rgba(255,0,0,0.5)")!, [1, 0, 0, 0.5]);
    close(parseColor("rgb(255 0 0 / 50%)")!, [1, 0, 0, 0.5]);
    close(parseColor("rgb(100% 50% 0%)")!, [1, 0.5, 0, 1]);
    close(parseColor("RGBA( 0 , 0 , 255 , 1 )")!, [0, 0, 1, 1]);
  });

  it("reads hsl() and hsla()", () => {
    close(parseColor("hsl(0, 100%, 50%)")!, [1, 0, 0, 1]);
    close(parseColor("hsl(120 100% 25%)")!, [0, 0.5, 0, 1]);
    close(parseColor("hsla(240, 100%, 50%, 0.25)")!, [0, 0, 1, 0.25]);
    close(parseColor("hsl(60deg 100% 50% / 1)")!, [1, 1, 0, 1]);
  });

  it("reads the CSS named colours and transparent", () => {
    close(parseColor("steelblue")!, [70 / 255, 130 / 255, 180 / 255, 1]);
    close(parseColor("RebeccaPurple")!, [102 / 255, 51 / 255, 153 / 255, 1]);
    close(parseColor("transparent")!, [0, 0, 0, 0]);
  });

  it("answers null for what it can't read", () => {
    for (const s of ["", "bleu", "#12", "#12345", "rgb(1,2)", "var(--accent)", "oklch(0.5 0.1 120)", "hsl(x, 1%, 1%)"]) {
      expect(parseColor(s), s).toBeNull();
    }
  });
});

describe("evaluateRamp (MapLibre interpolate semantics)", () => {
  const linear = ["interpolate", ["linear"], ["field-value"], 0, "#000000", 10, "#ffffff"];

  it("hits the stops exactly and interpolates linearly between them", () => {
    close(evaluateRamp(linear, 0), [0, 0, 0, 1]);
    close(evaluateRamp(linear, 10), [1, 1, 1, 1]);
    close(evaluateRamp(linear, 5), [0.5, 0.5, 0.5, 1]);
    close(evaluateRamp(linear, 2.5), [0.25, 0.25, 0.25, 1]);
  });

  it("clamps below the first stop and above the last", () => {
    close(evaluateRamp(linear, -100), [0, 0, 0, 1]);
    close(evaluateRamp(linear, 1e9), [1, 1, 1, 1]);
  });

  it("uses the style spec's exponential factor (base^progress - 1) / (base^range - 1)", () => {
    const exp = ["interpolate", ["exponential", 2], ["flow-speed"], 0, "#000000", 4, "#ffffff"];
    const t = (2 ** 2 - 1) / (2 ** 4 - 1); // at 2: 3/15
    close(evaluateRamp(exp, 2), [t, t, t, 1]);
    close(evaluateRamp(exp, 4), [1, 1, 1, 1]);
  });

  it("an exponential base of 1 is linear", () => {
    const exp1 = ["interpolate", ["exponential", 1], ["field-value"], 0, "#000000", 10, "#ffffff"];
    for (const x of [0, 1, 3.3, 5, 9.9, 10]) close(evaluateRamp(exp1, x), evaluateRamp(linear, x));
  });

  it("finds the right segment among several stops", () => {
    const ramp = ["interpolate", ["linear"], ["field-value"], 0, "red", 10, "lime", 20, "blue"];
    close(evaluateRamp(ramp, 15), [0, 0.5, 0.5, 1]);
    close(evaluateRamp(ramp, 10), [0, 1, 0, 1]);
  });

  it("interpolates alpha and non-premultiplied channels (transparent to red darkens, as in MapLibre)", () => {
    const ramp = ["interpolate", ["linear"], ["field-value"], 0, "transparent", 1, "red"];
    close(evaluateRamp(ramp, 0.5), [0.5, 0, 0, 0.5]);
    const half = ["interpolate", ["linear"], ["field-value"], 0, "rgba(255,0,0,0)", 1, "rgba(255,0,0,1)"];
    close(evaluateRamp(half, 0.5), [1, 0, 0, 0.5]);
  });

  it("a single stop is that colour everywhere", () => {
    const one = ["interpolate", ["linear"], ["field-value"], 5, "#ff0000"];
    for (const x of [-1, 5, 99]) close(evaluateRamp(one, x), [1, 0, 0, 1]);
  });

  it("a colour constant is that colour everywhere", () => {
    for (const x of [-1, 0, 1e6]) close(evaluateRamp("#00ff00", x), [0, 1, 0, 1]);
  });

  it("accepts the bare-string interpolation form the parse rules allow", () => {
    const bare = ["interpolate", "linear", ["field-value"], 0, "#000000", 10, "#ffffff"];
    close(evaluateRamp(bare, 5), [0.5, 0.5, 0.5, 1]);
  });
});

describe("rampTexels", () => {
  it("is RAMP_SIZE RGBA8 texels spanning the domain, texel i at min + i/(RAMP_SIZE-1) of the range", () => {
    expect(RAMP_SIZE).toBe(256);
    const { data, problem } = rampTexels(["interpolate", ["linear"], ["field-value"], 0, "#000000", 255, "#ffffff"], [0, 255], "#808080");
    expect(problem).toBeUndefined();
    expect(data).toBeInstanceOf(Uint8Array);
    expect(data.length).toBe(256 * 4);
    expect(texel(data, 0)).toEqual([0, 0, 0, 255]);
    expect(texel(data, 255)).toEqual([255, 255, 255, 255]);
    expect(texel(data, 100)).toEqual([100, 100, 100, 255]);
  });

  it("clamps when the domain extends past the stops", () => {
    const { data } = rampTexels(["interpolate", ["linear"], ["flow-speed"], 10, "#000000", 20, "#ffffff"], [0, 30], "#808080");
    expect(texel(data, 0)).toEqual([0, 0, 0, 255]);
    expect(texel(data, 60)).toEqual([0, 0, 0, 255]); // value ≈ 7.06
    expect(texel(data, 255)).toEqual([255, 255, 255, 255]);
  });

  it("a degenerate domain fills every texel with the value at min", () => {
    const { data } = rampTexels(["interpolate", ["linear"], ["field-value"], 0, "#000000", 10, "#ffffff"], [5, 5], "#808080");
    for (let i = 0; i < 256; i++) expect(texel(data, i)).toEqual([128, 128, 128, 255]);
  });

  it("keeps straight (not premultiplied) alpha", () => {
    const { data } = rampTexels("rgba(255, 0, 0, 0.5)", [0, 1], "#808080");
    expect(texel(data, 0)).toEqual([255, 0, 0, 128]);
  });

  it("uses the fallback for an absent ramp", () => {
    const { data, problem } = rampTexels(undefined, [0, 1], "#ffffff");
    expect(problem).toBeUndefined();
    expect(texel(data, 17)).toEqual([255, 255, 255, 255]);
  });

  it("uses the fallback, and says why, for a colour it can't read", () => {
    const { data, problem } = rampTexels(["interpolate", ["linear"], ["field-value"], 0, "oklch(0.5 0.1 120)", 1, "red"], [0, 1], "#ffffff");
    expect(problem).toMatch(/oklch\(0\.5 0\.1 120\)/);
    expect(texel(data, 0)).toEqual([255, 255, 255, 255]);
  });
});
