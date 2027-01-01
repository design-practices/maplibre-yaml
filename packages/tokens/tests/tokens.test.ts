/**
 * @file tokens.json follows the DTCG shape the generator relies on, every
 * value follows its stated rule (P0), and the generated CSS carries every
 * semantic token in both modes.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { contrast, greyAtLightness, oklchToHex } from "../src/color";
import {
  cssDeclarations,
  cssVariable,
  flatten,
  resolveValue,
  toCss,
  toDts,
  validate,
  type Group,
} from "../src/lib";

const PKG_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = JSON.parse(readFileSync(join(PKG_ROOT, "tokens.json"), "utf8")) as Group;
const tokens = validate(root);
const byPath = new Map(tokens.map((t) => [t.path, t]));

const hexOf = (path: string): string => {
  const t = byPath.get(path);
  if (!t) throw new Error(`no token ${path}`);
  const v = resolveValue(t.value, byPath) as { hex: string };
  return v.hex;
};
const pxOf = (path: string): number => (resolveValue(byPath.get(path)!.value, byPath) as { value: number }).value;

/** Every `$value`-bearing node in the raw tree with the keys it carries itself (no inheritance). */
function rawTokens(node: Group, prefix: string[] = []): Array<{ path: string; own: Record<string, unknown> }> {
  const out: Array<{ path: string; own: Record<string, unknown> }> = [];
  for (const [name, child] of Object.entries(node)) {
    if (name.startsWith("$") || typeof child !== "object" || child === null) continue;
    const path = [...prefix, name];
    if ("$value" in child) out.push({ path: path.join("."), own: child as Record<string, unknown> });
    else out.push(...rawTokens(child as Group, path));
  }
  return out;
}

describe("tokens.json is a DTCG 2025.10 file of the shape the generator reads", () => {
  it("has the three tiers and nothing else at the top", () => {
    const groups = Object.keys(root).filter((k) => !k.startsWith("$"));
    expect(groups).toEqual(["primitive", "semantic", "component"]);
  });

  it("every token carries its own $type and $value (no inherited types; a reader without group inheritance sees the same file)", () => {
    for (const { path, own } of rawTokens(root)) {
      expect(own.$type, `${path} has no $type of its own`).toBeTypeOf("string");
      expect(own, `${path} has no $value`).toHaveProperty("$value");
    }
  });

  it("every token (and every tier group) explains itself: a $description with the rule (P0)", () => {
    for (const { path, own } of rawTokens(root)) {
      // A light/dark half is described by its pair's group.
      if (/^semantic\.color\.[^.]+\.(light|dark)$/.test(path)) continue;
      if (/^component\.panel-padding\.(block|inline)$/.test(path)) continue;
      expect(typeof own.$description === "string" && own.$description.length > 20, `${path} has no rule in its $description`).toBe(true);
    }
  });

  it("every reference resolves to a token of the same $type and there are no cycles (validate() throws otherwise)", () => {
    expect(() => validate(root)).not.toThrow();
    const dangling: Group = { a: { $type: "dimension", $value: "{nope}" } };
    expect(() => validate(dangling)).toThrow(/dangling reference \{nope\}/);
    const cyclic: Group = {
      a: { $type: "dimension", $value: "{b}" },
      b: { $type: "dimension", $value: "{a}" },
    };
    expect(() => validate(cyclic)).toThrow(/reference cycle: a -> b -> a/);
    const mistyped: Group = {
      a: { $type: "color", $value: "{b}" },
      b: { $type: "dimension", $value: { value: 4, unit: "px" } },
    };
    expect(() => validate(mistyped)).toThrow(/references b of \$type dimension/);
    expect(() => flatten({ "bad.name": { $type: "dimension", $value: { value: 1, unit: "px" } } })).toThrow(/DTCG name rule/);
  });

  it("the semantic tier references, never restates, primitives (P3: no second palette anywhere)", () => {
    for (const t of tokens.filter((t) => t.path.startsWith("semantic.color."))) {
      expect(typeof t.value === "string" && /^\{(primitive|semantic)\./.test(t.value), `${t.path} should reference a primitive`).toBe(true);
    }
  });

  it("has the tiers' expected counts (update with intent when a token is added)", () => {
    const count = (tier: string) => tokens.filter((t) => t.path.startsWith(`${tier}.`)).length;
    expect({ primitive: count("primitive"), semantic: count("semantic"), component: count("component") }).toEqual({
      primitive: 38,
      semantic: 22,
      component: 9,
    });
  });
});

describe("every value follows its stated rule (P0)", () => {
  it("the neutral ramp: OKLab L from 1.00 to 0.15 in equal steps of 0.085", () => {
    const steps = [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000];
    for (const s of steps) {
      expect(hexOf(`primitive.color.neutral.${s}`), `neutral.${s}`).toBe(greyAtLightness(1 - 0.085 * (s / 100)));
    }
    expect(Object.keys((root.primitive as Group).color as Group).filter((k) => !k.startsWith("$"))).toEqual(["neutral", "blue", "amber", "red"]);
    expect(Object.keys(((root.primitive as Group).color as Group).neutral as Group).filter((k) => !k.startsWith("$"))).toHaveLength(steps.length);
  });

  it("the chromatic primitives: OKLCH at the stated hue, chroma 0.13 clipped to gamut, L 0.50 light and 0.75 dark", () => {
    const hues = { blue: 245, amber: 70, red: 25 } as const;
    for (const [name, hue] of Object.entries(hues)) {
      expect(hexOf(`primitive.color.${name}.l50`), `${name}.l50`).toBe(oklchToHex(0.5, 0.13, hue).hex);
      expect(hexOf(`primitive.color.${name}.l75`), `${name}.l75`).toBe(oklchToHex(0.75, 0.13, hue).hex);
    }
  });

  it("the semantic pairs meet their contrast targets against the surface in both modes", () => {
    for (const mode of ["light", "dark"] as const) {
      const surface = hexOf(`semantic.color.surface.${mode}`);
      const c = (role: string) => contrast(hexOf(`semantic.color.${role}.${mode}`), surface);
      expect(c("text"), `${mode} text ≥ 7:1 (AAA)`).toBeGreaterThanOrEqual(7);
      expect(c("text-muted"), `${mode} text-muted ≥ 4.5:1`).toBeGreaterThanOrEqual(4.5);
      expect(c("border"), `${mode} border ≥ 3:1 (1.4.11)`).toBeGreaterThanOrEqual(3);
      for (const role of ["accent", "focus", "info", "warning", "error"]) {
        expect(c(role), `${mode} ${role} ≥ 4.5:1`).toBeGreaterThanOrEqual(4.5);
      }
      // surface-muted is one ramp step off the surface: distinct, not a boundary.
      expect(c("surface-muted")).toBeGreaterThan(1.2);
      expect(c("surface-muted")).toBeLessThan(1.5);
    }
  });

  it("text-muted and border are the *lightest* steps that meet their target (the next lighter step fails)", () => {
    const neutral = (s: number) => hexOf(`primitive.color.neutral.${s}`);
    const light = neutral(0);
    const dark = neutral(900);
    // light: text-muted 600 (500 fails 4.5), border 400 (300 fails 3)
    expect(hexOf("semantic.color.text-muted.light")).toBe(neutral(600));
    expect(contrast(neutral(500), light)).toBeLessThan(4.5);
    expect(hexOf("semantic.color.border.light")).toBe(neutral(400));
    expect(contrast(neutral(300), light)).toBeLessThan(3);
    // dark: text-muted 400 (500 fails 4.5), border 500 (600 fails 3)
    expect(hexOf("semantic.color.text-muted.dark")).toBe(neutral(400));
    expect(contrast(neutral(500), dark)).toBeLessThan(4.5);
    expect(hexOf("semantic.color.border.dark")).toBe(neutral(500));
    expect(contrast(neutral(600), dark)).toBeLessThan(3);
  });

  it("the dark theme is the light one mirrored: text is the surface's mirror step, accent and roles keep hue and chroma and swap lightness", () => {
    expect(hexOf("semantic.color.surface.light")).toBe(hexOf("primitive.color.neutral.0"));
    expect(hexOf("semantic.color.text.light")).toBe(hexOf("primitive.color.neutral.900"));
    expect(hexOf("semantic.color.surface.dark")).toBe(hexOf("primitive.color.neutral.900"));
    expect(hexOf("semantic.color.text.dark")).toBe(hexOf("primitive.color.neutral.100"));
    for (const role of ["accent", "info", "warning", "error"]) {
      const light = byPath.get(`semantic.color.${role}.light`)!.value as string;
      const dark = byPath.get(`semantic.color.${role}.dark`)!.value as string;
      expect(light.replace(/\.l50\}$/, "")).toBe(dark.replace(/\.l75\}$/, ""));
    }
  });

  it("the 4 px grid: spacing, type, radii and component sizes are multiples of 4; the space names are their unit counts", () => {
    const onGrid = tokens.filter(
      (t) => t.type === "dimension" && /^(primitive\.(space|type\.leading|radius)|component\.)/.test(t.path) && !/focus-ring-width/.test(t.path)
    );
    expect(onGrid.length).toBeGreaterThan(10);
    for (const t of onGrid) {
      const px = pxOf(t.path);
      expect(px % 4, `${t.path} = ${px}px is off the 4 px grid`).toBe(0);
    }
    for (const [name, units] of Object.entries({ "1": 4, "2": 8, "3": 12, "4": 16, "6": 24 })) {
      expect(pxOf(`primitive.space.${name}`)).toBe(units);
    }
  });

  it("the baseline type grid: line height is the smallest multiple of 4 that is at least 1.3 × the size; sizes step by 2 from 12", () => {
    const sizes = ["s", "m", "l"].map((k) => pxOf(`primitive.type.size.${k}`));
    expect(sizes).toEqual([12, 14, 16]);
    for (const k of ["s", "m", "l"]) {
      const size = pxOf(`primitive.type.size.${k}`);
      expect(pxOf(`primitive.type.leading.${k}`)).toBe(Math.ceil((size * 1.3) / 4) * 4);
    }
  });

  it("the component tier is derived: hit area 24 (WCAG 2.5.8), control 32 = 24 + 2 × 4, corner gap and swatch from the space scale, popup width MapLibre's 240", () => {
    expect(pxOf("component.control-hit-area")).toBe(24);
    expect(pxOf("component.control-size")).toBe(pxOf("component.control-hit-area") + 2 * pxOf("primitive.space.1"));
    expect(byPath.get("component.corner-gap")!.value).toBe("{primitive.space.2}");
    expect(byPath.get("component.legend-swatch-size")!.value).toBe("{primitive.space.3}");
    expect(pxOf("component.popup-max-width")).toBe(240);
    expect(pxOf("component.popup-max-width") % 4).toBe(0);
  });

  it("the ring is MapLibre's, verbatim, and the two durations stay under 250 ms", () => {
    const ring = resolveValue(byPath.get("primitive.shadow.ring")!.value, byPath) as { spread: { value: number }; color: { alpha: number } };
    expect(ring.spread.value).toBe(2);
    expect(ring.color.alpha).toBe(0.1);
    expect(byPath.get("component.panel-ring")!.value).toBe("{primitive.shadow.ring}");
    const durations = tokens.filter((t) => t.type === "duration");
    expect(durations).toHaveLength(2);
    for (const d of durations) expect(pxOf(d.path)).toBeLessThan(250);
  });
});

describe("dist/nolli.css (as generated) carries every token, every semantic colour in both modes", () => {
  const css = toCss(root, tokens);
  const decls = new Map(cssDeclarations(root, tokens));

  /** A declaration's value with `var(--nolli-x)` chains substituted, so a mode's hex can be read. */
  const substitute = (value: string): string =>
    value.replace(/var\((--nolli-[a-z0-9-]+)\)/g, (_, v: string) => substitute(decls.get(v) ?? `MISSING(${v})`));

  it("declares the custom properties on the documented host selector with color-scheme: light dark", () => {
    expect(css).toContain(":where(.nolli, [data-nolli]) {\n  color-scheme: light dark;");
  });

  it("every token has a declaration, and every var() reference points at a declared variable", () => {
    const paired = new Set(tokens.filter((t) => /^semantic\.color\.[^.]+\.(light|dark)$/.test(t.path)).map((t) => t.path));
    for (const t of tokens) {
      if (paired.has(t.path)) continue;
      expect(decls.has(cssVariable(t.path)), `${t.path} → ${cssVariable(t.path)} not declared`).toBe(true);
    }
    for (const [v, value] of decls) {
      expect(substitute(value), `${v}: ${value}`).not.toContain("MISSING(");
    }
  });

  it("each semantic colour is one light-dark() pair whose two halves resolve to the tokens' light and dark hexes", () => {
    const roles = ["surface", "surface-muted", "text", "text-muted", "border", "accent", "focus", "info", "warning", "error"];
    for (const role of roles) {
      const decl = decls.get(`--nolli-${role}`);
      expect(decl, `--nolli-${role} declared`).toBeDefined();
      const resolved = substitute(decl!);
      const m = /light-dark\((#[0-9a-f]{6}), (#[0-9a-f]{6})\)/.exec(resolved);
      expect(m, `--nolli-${role} resolves to light-dark(hex, hex): ${resolved}`).not.toBeNull();
      expect(m![1]).toBe(hexOf(`semantic.color.${role}.light`));
      expect(m![2]).toBe(hexOf(`semantic.color.${role}.dark`));
      expect(css).toContain(`  --nolli-${role}: `);
    }
  });

  it("the surface roles bridge to maplibre-theme's variables, falling back to our pair; nothing else reads or writes --ml-*", () => {
    expect(decls.get("--nolli-surface")).toMatch(/^var\(--ml-c-bg-1, light-dark\(/);
    expect(decls.get("--nolli-surface-muted")).toMatch(/^var\(--ml-c-bg-2, light-dark\(/);
    const mlDeclared = [...decls.keys()].filter((v) => v.startsWith("--ml-"));
    expect(mlDeclared, "we never declare in maplibre-theme's namespace").toEqual([]);
    const mlRead = [...decls.values()].flatMap((v) => v.match(/--ml-[a-z0-9-]+/g) ?? []);
    expect(new Set(mlRead)).toEqual(new Set(["--ml-c-bg-1", "--ml-c-bg-2"]));
  });

  it("emits the public knobs the brainstorm names: --nolli-font, the ring width, the component sizes", () => {
    expect(decls.get("--nolli-font")).toBe("var(--nolli-font-family-system)");
    expect(substitute(decls.get("--nolli-font")!)).toMatch(/^system-ui, -apple-system, "Segoe UI"/);
    expect(decls.get("--nolli-focus-ring-width")).toBe("2px");
    expect(decls.get("--nolli-control-size")).toBe("32px");
    expect(substitute(decls.get("--nolli-control-hit-area")!)).toBe("24px");
    expect(substitute(decls.get("--nolli-corner-gap")!)).toBe("8px");
    expect(substitute(decls.get("--nolli-panel-ring")!)).toBe("0px 0px 0px 2px rgb(0 0 0 / 0.1)");
  });

  it("a resolved data-theme on the host pins color-scheme (the element sets data-theme; ml-djax.7)", () => {
    expect(css).toContain(':where(.nolli, [data-nolli])[data-theme="light"] { color-scheme: light; }');
    expect(css).toContain(':where(.nolli, [data-nolli])[data-theme="dark"] { color-scheme: dark; }');
  });

  it("zeroes both durations under prefers-reduced-motion", () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\n\s+:where\(\.nolli, \[data-nolli\]\) \{\n\s+--nolli-duration-quick: 0ms;\n\s+--nolli-duration-move: 0ms;/);
  });

  it("the d.ts lists every path and every variable", () => {
    const dts = toDts(root, tokens);
    for (const t of tokens) expect(dts).toContain(JSON.stringify(t.path));
    for (const v of decls.keys()) expect(dts).toContain(JSON.stringify(v));
    expect(dts).toContain("export type NolliCssVariable =");
  });

  it("keeps the stylesheet small: well under 4 KB", () => {
    expect(Buffer.byteLength(css)).toBeLessThan(4096);
  });
});
