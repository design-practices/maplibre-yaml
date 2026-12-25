/**
 * Screen-pass params that follow the zoom (ml-5ya9): the evaluator against
 * MapLibre's own (`createExpression`), the parse-time checks core turns into
 * positioned errors, and the per-frame params.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createExpression, type StylePropertySpecification } from "@maplibre/maplibre-gl-style-spec";
import { EffectRegistry, registerBuiltins, validateScene, z, effectRegistry, installEffectsHost } from "../src/index";
// core's source, not its dist: the effects host is found through the realm-wide slot.
import { YAMLParser } from "../../core/src/parser";
import { resetEffectsHostForTests } from "../../core/src/effects-host";
import { compileZoomNumber, checkZoomParams, zoomParams, looksLikeExpression } from "../src/zoom";
import { blockPixels } from "../src/backends/shared/block";

const builtins = () => {
  const r = new EffectRegistry();
  registerBuiltins(r);
  return r;
};

/** A zoom-interpolated number property, as MapLibre types `line-width`. */
const NUMBER_SPEC = {
  type: "number",
  "property-type": "data-constant",
  expression: { interpolated: true, parameters: ["zoom"] },
} as unknown as StylePropertySpecification;

function maplibre(expression: unknown): (zoom: number) => number {
  const parsed = createExpression(expression, NUMBER_SPEC);
  if (parsed.result !== "success") throw new Error(JSON.stringify(parsed.value));
  return (zoom) => parsed.value.evaluate({ zoom }) as number;
}

describe("the evaluator is MapLibre's (createExpression)", () => {
  const cases: unknown[][] = [
    ["interpolate", ["linear"], ["zoom"], 12, 1, 13, 2],
    ["interpolate", ["linear"], ["zoom"], 12, 1, 14, 2],
    ["interpolate", ["linear"], ["zoom"], 3, 0.2, 8, 0.9, 15, 0.1],
    ["interpolate", ["exponential", 2], ["zoom"], 10, 1, 16, 8],
    ["interpolate", ["exponential", 0.5], ["zoom"], 10, 4, 18, 1],
    ["interpolate", ["exponential", 1], ["zoom"], 10, 4, 18, 1],
    ["interpolate", ["linear"], ["zoom"], 14, 3],
    ["step", ["zoom"], 1, 13, 2],
    ["step", ["zoom"], 0.5, 10, 0.6, 12, 0.7, 16.5, 0.95],
  ];
  for (const expr of cases) {
    it(JSON.stringify(expr), () => {
      const ours = compileZoomNumber(expr);
      expect(ours.issues).toBeUndefined();
      const theirs = maplibre(expr);
      for (let zoom = 0; zoom <= 24; zoom += 0.0625) {
        expect(ours.value!.evaluate(zoom)).toBeCloseTo(theirs(zoom), 10);
      }
      // exactly at every stop too
      for (const stop of expr.filter((v, k) => typeof v === "number" && k >= 3 && (k - 3) % 2 === 0) as number[]) {
        expect(ours.value!.evaluate(stop)).toBeCloseTo(theirs(stop), 10);
      }
    });
  }

  it("clamps outside the stops, and a step holds until each stop", () => {
    const lin = compileZoomNumber(["interpolate", ["linear"], ["zoom"], 12, 1, 13, 2]).value!;
    expect([lin.evaluate(0), lin.evaluate(12), lin.evaluate(12.5), lin.evaluate(13), lin.evaluate(22)]).toEqual([1, 1, 1.5, 2, 2]);
    const step = compileZoomNumber(["step", ["zoom"], 1, 13, 2]).value!;
    expect([step.evaluate(12.99), step.evaluate(13), step.evaluate(20)]).toEqual([1, 2, 2]);
  });

  it("lists every output with its index, for range checks", () => {
    expect(compileZoomNumber(["interpolate", ["linear"], ["zoom"], 12, 1, 13, 2]).value!.outputs).toEqual([
      { index: 4, value: 1 },
      { index: 6, value: 2 },
    ]);
    expect(compileZoomNumber(["step", ["zoom"], 1, 13, 2]).value!.outputs).toEqual([
      { index: 2, value: 1 },
      { index: 4, value: 2 },
    ]);
  });
});

describe("what is refused, in words, at the expression's own index", () => {
  const issue = (expr: unknown[]) => compileZoomNumber(expr).issues?.[0];

  it("only [\"zoom\"] drives a param", () => {
    for (const [expr, at] of [
      [["interpolate", ["linear"], ["get", "height"], 0, 1, 10, 2], 2],
      [["step", ["pitch"], 1, 30, 2], 1],
      [["interpolate", ["linear"], ["zoom", 2], 0, 1, 10, 2], 2],
    ] as const) {
      const i = issue(expr as unknown as unknown[])!;
      expect(i.path).toEqual([at]);
      expect(i.message).toMatch(/only \["zoom"\] can drive a screen-pass param/);
    }
  });

  it("only interpolate and step", () => {
    for (const op of ["get", "case", "match", "literal", "zoom", "coalesce", "+"]) {
      const i = issue([op, 1, 2, 3, 4])!;
      expect(i.path).toEqual([0]);
      expect(i.message).toMatch(/can't drive a screen-pass param: a number param takes a number or a zoom expression/);
    }
  });

  it("linear or exponential; cubic-bezier is named as unsupported", () => {
    expect(issue(["interpolate", ["cubic-bezier", 0, 0, 1, 1], ["zoom"], 0, 1, 10, 2])).toMatchObject({
      path: [1, 0],
      message: expect.stringMatching(/"cubic-bezier" interpolation is not supported/),
    });
    expect(issue(["interpolate", ["smooth"], ["zoom"], 0, 1, 10, 2])).toMatchObject({ path: [1, 0], message: expect.stringMatching(/Unknown interpolation type smooth/) });
    expect(issue(["interpolate", ["exponential", "2"], ["zoom"], 0, 1, 10, 2])).toMatchObject({ path: [1, 1], message: "Exponential interpolation requires a numeric base." });
    expect(issue(["interpolate", "linear", ["zoom"], 0, 1, 10, 2])).toMatchObject({ path: [1], message: "Expected an interpolation type expression." });
  });

  it("MapLibre's argument rules: counts, literal ascending stops, number outputs", () => {
    expect(issue(["interpolate", ["linear"], ["zoom"], 12])!.message).toBe("Expected at least 4 arguments, but found only 3.");
    expect(issue(["step", ["zoom"], 1, 13])!.message).toBe("Expected at least 4 arguments, but found only 3.");
    expect(issue(["interpolate", ["linear"], ["zoom"], 12, 1, 13])!.message).toBe("Expected an even number of arguments.");
    expect(issue(["interpolate", ["linear"], ["zoom"], 13, 1, 12, 2])).toMatchObject({ path: [5], message: expect.stringMatching(/strictly ascending order/) });
    expect(issue(["step", ["zoom"], 1, 13, 2, 13, 3])).toMatchObject({ path: [5], message: expect.stringMatching(/strictly ascending order/) });
    expect(issue(["interpolate", ["linear"], ["zoom"], ["zoom"], 1, 13, 2])).toMatchObject({ path: [3], message: expect.stringMatching(/literal numeric values/) });
    expect(issue(["interpolate", ["linear"], ["zoom"], 12, "big", 13, 2])).toMatchObject({ path: [4], message: expect.stringMatching(/expected a number here/) });
    expect(issue(["step", ["zoom"], ["get", "x"], 13, 2])).toMatchObject({ path: [2], message: expect.stringMatching(/expected a number here/) });
  });

  it("a list of colours is not an expression", () => {
    expect(looksLikeExpression(["#000000", "#ffffff"])).toBe(false);
    expect(looksLikeExpression(["interpolate"])).toBe(true);
    expect(looksLikeExpression([1, 2])).toBe(false);
  });
});

describe("validateScene: zoom expressions on every built-in's number params (positioned errors)", () => {
  const r = builtins();
  const ramp = (a: number, b: number) => ["interpolate", ["linear"], ["zoom"], 12, a, 14, b];

  it("any number param of any built-in takes one", () => {
    const screen = [
      { type: "bloom", threshold: ramp(0.5, 0.7), intensity: ["step", ["zoom"], 0.5, 15, 1.2], radius: ramp(1, 2) },
      { type: "grain", amount: ramp(0.02, 0.1), size: ["interpolate", ["exponential", 2], ["zoom"], 10, 1, 16, 4] },
      { type: "vignette", strength: ramp(0.2, 0.6), radius: ramp(0.3, 0.5), softness: ramp(0.4, 0.6) },
      { type: "palette", colors: ["#000", "#fff"], spread: ramp(0.02, 0.1) },
      { type: "edges", threshold: ramp(0.1, 0.3), width: ramp(1, 2), opacity: ramp(0.5, 1) },
      { type: "pixelate", size: ["interpolate", ["linear"], ["zoom"], 12, 1, 13, 2] },
    ];
    expect(validateScene({ screen }, r)).toEqual([]);
  });

  it("an output outside the param's range is an issue at that output", () => {
    const issues = validateScene({ screen: [{ type: "bloom" }, { type: "pixelate", size: ["interpolate", ["linear"], ["zoom"], 12, 0.25, 13, 2, 15, 99] }] }, r);
    expect(issues.map((i) => i.path)).toEqual([
      ["screen", 1, "size", 4],
      ["screen", 1, "size", 8],
    ]);
    expect(issues[0]!.message).toMatch(/^pixelate: Number must be greater than or equal to 1/);
    expect(issues[1]!.message).toMatch(/^pixelate: Number must be less than or equal to 64/);
  });

  it("a malformed expression is an issue inside it; the pass's other params still validate", () => {
    const issues = validateScene({ screen: [{ type: "vignette", strength: ["interpolate", ["linear"], ["get", "h"], 0, 0, 1, 1], color: "red" }] }, r);
    expect(issues.map((i) => i.path)).toEqual([
      ["screen", 0, "strength", 2],
      ["screen", 0, "color"],
    ]);
    expect(issues[0]!.message).toMatch(/^vignette: only \["zoom"\] can drive a screen-pass param/);
  });

  it("only number params follow the zoom: a colour or a choice refuses one, by name", () => {
    const issues = validateScene(
      { screen: [{ type: "vignette", color: ["step", ["zoom"], "#000", 12, "#fff"] }, { type: "palette", dither: ["step", ["zoom"], 0, 14, 4] }] },
      r
    );
    expect(issues).toEqual([
      { path: ["screen", 0, "color"], message: 'vignette: only number params can follow the zoom; "color" is not a number param.' },
      { path: ["screen", 1, "dither"], message: 'palette: only number params can follow the zoom; "dither" is not a number param.' },
    ]);
  });

  it("a third-party pass's number params take one too (found through .default() and refinements)", () => {
    const schema = z.object({ k: z.number().min(0).max(1).default(0.5), name: z.string().default("x") }).strict();
    expect(checkZoomParams(schema, { k: ["step", ["zoom"], 0.2, 10, 0.8] })).toEqual([]);
    expect(checkZoomParams(schema, { k: ["step", ["zoom"], 0.2, 10, 2] })).toMatchObject([{ path: ["k", 4] }]);
    // a refined object
    const refined = schema.refine(() => true);
    expect(checkZoomParams(refined, { k: ["step", ["zoom"], 0.2, 10, 0.8] })).toEqual([]);
  });
});

describe("core reports them as line-numbered parse errors (package loaded)", () => {
  beforeAll(() => {
    resetEffectsHostForTests();
    registerBuiltins(effectRegistry);
    installEffectsHost();
  });
  afterAll(() => resetEffectsHostForTests());

  const DOC = (size: string) => `type: map
id: fx
config:
  center: [-74.01, 40.70]
  zoom: 15
  mapStyle: "https://example.com/style.json"
layers:
  - id: ground
    type: background
    paint: { background-color: "#101010" }
screen:
  - type: pixelate
    size: ${size}
  - type: palette
`;

  it("a zoom expression parses", () => {
    const r = YAMLParser.safeParseMapBlock(DOC('["interpolate", ["linear"], ["zoom"], 12, 1, 13, 2]'));
    expect(r.success, JSON.stringify(r.errors)).toBe(true);
  });

  it("a non-zoom input, and an output out of range, each at the size's line, worded", () => {
    const a = YAMLParser.safeParseMapBlock(DOC('["interpolate", ["linear"], ["get", "h"], 12, 1, 13, 2]'));
    expect(a.success).toBe(false);
    const ea = a.errors.find((x) => x.path.includes("size"));
    expect(ea, JSON.stringify(a.errors)).toBeDefined();
    expect(ea!.line).toBe(13);
    expect(ea!.message).toMatch(/pixelate: only \["zoom"\] can drive a screen-pass param/);
    const b = YAMLParser.safeParseMapBlock(DOC('["step", ["zoom"], 1, 13, 200]'));
    const eb = b.errors.find((x) => x.path.includes("size"));
    expect(eb!.line).toBe(13);
    expect(eb!.message).toMatch(/pixelate: Number must be less than or equal to 64/);
  });
});

describe("params at a zoom", () => {
  const schema = z.object({ size: z.number().min(1).max(64).default(4), on: z.boolean().default(true) }).strict();

  it("a static pass parses once; a dynamic one follows the zoom, defaults and all", () => {
    const fixed = zoomParams(schema, { size: 3 });
    expect(fixed.dynamic).toBe(false);
    expect(fixed.at(5)).toBe(fixed.at(17));
    const moving = zoomParams(schema, { size: ["interpolate", ["linear"], ["zoom"], 12, 1, 13, 2] });
    expect(moving.dynamic).toBe(true);
    expect(moving.at(11)).toEqual({ size: 1, on: true });
    expect(moving.at(12.5)).toEqual({ size: 1.5, on: true });
    expect(moving.at(16)).toEqual({ size: 2, on: true });
  });

  it("a block rounds to whole frame pixels, at least one", () => {
    expect(blockPixels(1, 1)).toBe(1);
    expect(blockPixels(1.5, 1)).toBe(2);
    expect(blockPixels(1.49, 1)).toBe(1);
    expect(blockPixels(2, 1)).toBe(2);
    expect(blockPixels(1.5, 2)).toBe(3);
    expect(blockPixels(2, 2 * (2 / 3) * 1.5)).toBe(4);
    expect(blockPixels(0.2, 1)).toBe(1);
    expect(blockPixels(NaN, 2)).toBe(1);
  });
});
