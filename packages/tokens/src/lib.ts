/**
 * @file The token file's reader and the CSS/d.ts generator
 * @module @maplibre-yaml/tokens
 *
 * @description
 * Reads `tokens.json` (W3C Design Tokens Format 2025.10), checks the shape
 * this package relies on, resolves `{references}`, and writes the two
 * artefacts consumers import: `dist/nolli.css` (the `--nolli-*` custom
 * properties on a host selector, semantic colours as `light-dark()` pairs)
 * and `dist/tokens.d.ts` (the token and variable names as types).
 *
 * Dependency-free on purpose: the format subset is small (colour, dimension,
 * duration, fontFamily, fontWeight, shadow, aliases) and a generator we can
 * read end to end is worth more than style-dictionary's transforms for one
 * output. If a second output format ever needs its platform transforms, that
 * is the moment to adopt it.
 */

/** A DTCG token: an object with a `$value`. `$type` may be inherited from a group. */
export interface Token {
  $type?: string;
  $value: unknown;
  $description?: string;
  $extensions?: Record<string, unknown>;
}

/** A DTCG group: any object without a `$value`; `$`-keys are metadata, the rest children. */
export type Group = { [name: string]: Group | Token | unknown };

/** One token found by walking the file, with its path and effective type. */
export interface FlatToken {
  /** Dot path, e.g. `primitive.color.neutral.500`. */
  path: string;
  type: string;
  value: unknown;
  description: string | undefined;
  extensions: Record<string, unknown>;
}

const isToken = (node: unknown): node is Token =>
  typeof node === "object" && node !== null && !Array.isArray(node) && "$value" in node;

const isGroup = (node: unknown): node is Group => typeof node === "object" && node !== null && !Array.isArray(node);

/** The DTCG name rule: no `{`, `}`, `.`, and not starting with `$`. */
const NAME_OK = /^[^${}.][^{}.]*$/;

/** Walks a token tree into a flat list, inheriting `$type` down groups. Throws on a malformed name. */
export function flatten(root: Group, prefix: string[] = [], inheritedType?: string): FlatToken[] {
  const out: FlatToken[] = [];
  const groupType = typeof root.$type === "string" ? root.$type : inheritedType;
  for (const [name, node] of Object.entries(root)) {
    if (name.startsWith("$")) continue;
    if (!NAME_OK.test(name)) throw new Error(`token name "${[...prefix, name].join(".")}" breaks the DTCG name rule (no $ prefix, no { } .)`);
    const path = [...prefix, name];
    if (isToken(node)) {
      const type = typeof node.$type === "string" ? node.$type : groupType;
      if (!type) throw new Error(`token ${path.join(".")} has no $type (own or inherited)`);
      out.push({
        path: path.join("."),
        type,
        value: node.$value,
        description: node.$description,
        extensions: node.$extensions ?? {},
      });
    } else if (isGroup(node)) {
      out.push(...flatten(node, path, groupType));
    } else {
      throw new Error(`${path.join(".")} is neither a token nor a group`);
    }
  }
  return out;
}

const REF = /^\{([^{}]+)\}$/;

/** The path a whole-value reference points at, or undefined. */
export const referenceOf = (value: unknown): string | undefined =>
  typeof value === "string" ? REF.exec(value)?.[1] : undefined;

/** Every reference inside a value, whole or nested in a composite (a shadow's colour). */
export function referencesIn(value: unknown): string[] {
  const whole = referenceOf(value);
  if (whole) return [whole];
  if (Array.isArray(value)) return value.flatMap(referencesIn);
  if (typeof value === "object" && value !== null) return Object.values(value).flatMap(referencesIn);
  return [];
}

/** A token's value with every reference replaced by the referenced token's (resolved) value. Throws on a dangling reference or a cycle. */
export function resolveValue(value: unknown, byPath: Map<string, FlatToken>, visiting: string[] = []): unknown {
  const ref = referenceOf(value);
  if (ref) {
    if (visiting.includes(ref)) throw new Error(`reference cycle: ${[...visiting, ref].join(" -> ")}`);
    const target = byPath.get(ref);
    if (!target) throw new Error(`dangling reference {${ref}}${visiting.length ? ` from ${visiting.at(-1)}` : ""}`);
    return resolveValue(target.value, byPath, [...visiting, ref]);
  }
  if (Array.isArray(value)) return value.map((v) => resolveValue(v, byPath, visiting));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveValue(v, byPath, visiting)]));
  }
  return value;
}

/** Checks the shape the generator relies on and returns the flat list. Throws with the first problem. */
export function validate(root: Group): FlatToken[] {
  const tokens = flatten(root);
  const byPath = new Map(tokens.map((t) => [t.path, t]));
  for (const t of tokens) {
    resolveValue(t.value, byPath, [t.path]); // dangling or cyclic references throw
    const resolved = resolveValue(t.value, byPath);
    const target = referenceOf(t.value) ? byPath.get(referenceOf(t.value)!) : undefined;
    if (target && target.type !== t.type) {
      throw new Error(`${t.path} ($type ${t.type}) references ${target.path} of $type ${target.type}`);
    }
    checkValue(t.path, t.type, resolved);
  }
  return tokens;
}

const isDimension = (v: unknown): v is { value: number; unit: string } =>
  typeof v === "object" && v !== null && typeof (v as { value?: unknown }).value === "number" && typeof (v as { unit?: unknown }).unit === "string";

interface ColorValue {
  colorSpace: string;
  components: number[];
  alpha?: number;
  hex?: string;
}

const isColor = (v: unknown): v is ColorValue =>
  typeof v === "object" &&
  v !== null &&
  (v as ColorValue).colorSpace === "srgb" &&
  Array.isArray((v as ColorValue).components) &&
  (v as ColorValue).components.length === 3;

function checkValue(path: string, type: string, v: unknown): void {
  const bad = (why: string) => new Error(`${path}: ${why}`);
  switch (type) {
    case "color": {
      if (!isColor(v)) throw bad("a color is { colorSpace: 'srgb', components: [r, g, b], alpha?, hex? }");
      if (v.components.some((c) => typeof c !== "number" || c < 0 || c > 1)) throw bad("sRGB components are numbers in 0..1");
      if (v.hex !== undefined && !/^#[0-9a-f]{6}$/i.test(v.hex)) throw bad("hex is #rrggbb");
      if (v.hex) {
        const fromComponents = v.components.map((c) => Math.round(c * 255));
        const fromHex = [1, 3, 5].map((i) => parseInt(v.hex!.slice(i, i + 2), 16));
        if (fromComponents.some((c, i) => Math.abs(c - fromHex[i]!) > 1)) throw bad(`hex ${v.hex} and components ${v.components.join(",")} disagree`);
      }
      return;
    }
    case "dimension":
      if (!isDimension(v) || !["px", "rem"].includes(v.unit)) throw bad("a dimension is { value, unit: 'px' | 'rem' }");
      return;
    case "duration":
      if (!isDimension(v) || !["ms", "s"].includes(v.unit)) throw bad("a duration is { value, unit: 'ms' | 's' }");
      return;
    case "fontFamily":
      if (!(typeof v === "string" || (Array.isArray(v) && v.every((f) => typeof f === "string")))) throw bad("a fontFamily is a string or string[]");
      return;
    case "fontWeight":
      if (typeof v !== "number" || v < 1 || v > 1000) throw bad("a fontWeight is a number in 1..1000");
      return;
    case "shadow": {
      const list = Array.isArray(v) ? v : [v];
      for (const s of list) {
        const sh = s as Record<string, unknown>;
        if (!isColor(sh.color) || !["offsetX", "offsetY", "blur", "spread"].every((k) => isDimension(sh[k]))) {
          throw bad("a shadow is { color, offsetX, offsetY, blur, spread }");
        }
      }
      return;
    }
    default:
      throw bad(`unsupported $type ${type} (the generator knows color, dimension, duration, fontFamily, fontWeight, shadow)`);
  }
}

// ---------------------------------------------------------------------------
// CSS

/** The `--nolli-*` custom property for a token path: the tier prefix dropped, dots to dashes. */
export function cssVariable(path: string): string {
  const parts = path.split(".");
  const tier = parts[0];
  const rest = tier === "primitive" || tier === "semantic" || tier === "component" ? parts.slice(1) : parts;
  return `--nolli-${rest.join("-")}`;
}

const cssColor = (c: ColorValue): string => {
  const hex = c.hex ?? "#" + c.components.map((x) => Math.round(x * 255).toString(16).padStart(2, "0")).join("");
  const alpha = c.alpha ?? 1;
  if (alpha >= 1) return hex;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `rgb(${r} ${g} ${b} / ${alpha})`;
};

const cssDimension = (d: { value: number; unit: string }): string => `${d.value}${d.unit}`;

const cssFont = (f: string | string[]): string =>
  (Array.isArray(f) ? f : [f]).map((name) => (/[^a-z0-9-]/i.test(name) ? `"${name}"` : name)).join(", ");

/** A resolved token value as CSS text. */
export function cssValue(type: string, v: unknown): string {
  switch (type) {
    case "color":
      return cssColor(v as ColorValue);
    case "dimension":
    case "duration":
      return cssDimension(v as { value: number; unit: string });
    case "fontFamily":
      return cssFont(v as string | string[]);
    case "fontWeight":
      return String(v);
    case "shadow": {
      const list = (Array.isArray(v) ? v : [v]) as Array<Record<string, unknown>>;
      return list
        .map((s) =>
          [s.offsetX, s.offsetY, s.blur, s.spread].map((d) => cssDimension(d as { value: number; unit: string })).join(" ") + " " + cssColor(s.color as ColorValue)
        )
        .join(", ");
    }
    default:
      throw new Error(`no CSS for $type ${type}`);
  }
}

/**
 * A token's CSS declaration value: a reference becomes `var(--nolli-…)` so the
 * chain stays live (override a primitive and every role built on it moves);
 * anything else is its literal value.
 */
function declarationValue(t: FlatToken, byPath: Map<string, FlatToken>): string {
  const ref = referenceOf(t.value);
  if (ref) {
    // A light/dark half has no variable of its own (its pair is one
    // light-dark() declaration), so a reference to one follows through to
    // what that half references.
    if (MODE_HALF.test(ref)) return declarationValue(byPath.get(ref)!, byPath);
    return `var(${cssVariable(ref)})`;
  }
  return cssValue(t.type, resolveValue(t.value, byPath));
}

const MODE_HALF = /^semantic\.color\.[^.]+\.(light|dark)$/;

/** The host selector the generated custom properties live on. */
export const HOST_SELECTOR = ":where(.nolli, [data-nolli])";

/** The light/dark pair a semantic colour group holds, if it is one. */
function modePair(tokens: FlatToken[], groupPath: string): { light: FlatToken; dark: FlatToken } | undefined {
  const light = tokens.find((t) => t.path === `${groupPath}.light`);
  const dark = tokens.find((t) => t.path === `${groupPath}.dark`);
  return light && dark && light.type === "color" && dark.type === "color" ? { light, dark } : undefined;
}

/** Every declaration the stylesheet carries, in order: `[variable, value]`. */
export function cssDeclarations(root: Group, tokens: FlatToken[]): Array<[string, string]> {
  const byPath = new Map(tokens.map((t) => [t.path, t]));
  const out: Array<[string, string]> = [];
  const paired = new Set<string>();
  // Semantic colour pairs → one light-dark() each, bridged to maplibre-theme where the group says so.
  const semanticColor = (root.semantic as Group | undefined)?.color as Group | undefined;
  for (const [name, node] of Object.entries(semanticColor ?? {})) {
    if (name.startsWith("$") || !isGroup(node)) continue;
    const groupPath = `semantic.color.${name}`;
    const pair = modePair(tokens, groupPath);
    if (!pair) continue;
    paired.add(pair.light.path);
    paired.add(pair.dark.path);
    const bridge = (node.$extensions as Record<string, unknown> | undefined)?.["org.maplibre-yaml.bridge"];
    const lightDark = `light-dark(${declarationValue(pair.light, byPath)}, ${declarationValue(pair.dark, byPath)})`;
    out.push([`--nolli-${name}`, typeof bridge === "string" ? `var(${bridge}, ${lightDark})` : lightDark]);
  }
  for (const t of tokens) {
    if (paired.has(t.path)) continue;
    out.push([cssVariable(t.path), declarationValue(t, byPath)]);
  }
  // Primitives first, then roles, then components, so the file reads top-down.
  const rank = (v: string) => (tokens.some((t) => cssVariable(t.path) === v && t.path.startsWith("primitive.")) ? 0 : tokens.some((t) => cssVariable(t.path) === v && t.path.startsWith("component.")) ? 2 : 1);
  return out.sort((a, b) => rank(a[0]) - rank(b[0]));
}

/** `dist/nolli.css`. */
export function toCss(root: Group, tokens: FlatToken[]): string {
  const decls = cssDeclarations(root, tokens);
  const durations = tokens.filter((t) => t.type === "duration").map((t) => cssVariable(t.path));
  const lines = [
    "/* Generated by @maplibre-yaml/tokens from tokens.json. Do not edit; edit the token file. */",
    "/* Host: add class=\"nolli\" or data-nolli to the element whose subtree reads the tokens (an <ml-map>, the docs' <html>). */",
    `${HOST_SELECTOR} {`,
    "  color-scheme: light dark;",
    ...decls.map(([v, value]) => `  ${v}: ${value};`),
    "}",
    "",
    "/* A resolved mode on the host (data-theme, which <ml-map> and <ml-scrollytelling> set from prefers-color-scheme) pins color-scheme, so every light-dark() pair follows it. */",
    `${HOST_SELECTOR}[data-theme="light"] { color-scheme: light; }`,
    `${HOST_SELECTOR}[data-theme="dark"] { color-scheme: dark; }`,
  ];
  if (durations.length) {
    lines.push(
      "",
      "/* Reduced motion: both duration steps collapse to zero, so anything timed by them completes at once. */",
      "@media (prefers-reduced-motion: reduce) {",
      `  ${HOST_SELECTOR} {`,
      ...durations.map((v) => `    ${v}: 0ms;`),
      "  }",
      "}"
    );
  }
  return lines.join("\n") + "\n";
}

/** `dist/tokens.d.ts`: the DTCG paths and the CSS variables as string-literal unions. */
export function toDts(root: Group, tokens: FlatToken[]): string {
  const variables = cssDeclarations(root, tokens).map(([v]) => v);
  const union = (xs: string[]) => xs.map((x) => `  | ${JSON.stringify(x)}`).join("\n");
  return [
    "/* Generated by @maplibre-yaml/tokens from tokens.json. Do not edit. */",
    "",
    "/** A token's path in tokens.json, `tier.group.name`. */",
    "export type NolliTokenPath =",
    union(tokens.map((t) => t.path)) + ";",
    "",
    "/** A `--nolli-*` custom property dist/nolli.css declares on the host. */",
    "export type NolliCssVariable =",
    union(variables) + ";",
    "",
    "/** Every token path, in file order. */",
    "export declare const tokenPaths: readonly NolliTokenPath[];",
    "/** Every CSS variable, in stylesheet order. */",
    "export declare const cssVariables: readonly NolliCssVariable[];",
    "",
  ].join("\n");
}

/** `dist/tokens.js`: the runtime counterpart of the d.ts. */
export function toJs(root: Group, tokens: FlatToken[]): string {
  const variables = cssDeclarations(root, tokens).map(([v]) => v);
  return [
    "/* Generated by @maplibre-yaml/tokens from tokens.json. Do not edit. */",
    `export const tokenPaths = Object.freeze(${JSON.stringify(tokens.map((t) => t.path))});`,
    `export const cssVariables = Object.freeze(${JSON.stringify(variables)});`,
    "",
  ].join("\n");
}

/** Every token with its value fully resolved, keyed by path: for consumers that are not CSS. */
export function toResolvedJson(tokens: FlatToken[]): Record<string, { type: string; value: unknown; css: string; variable: string; description?: string }> {
  const byPath = new Map(tokens.map((t) => [t.path, t]));
  return Object.fromEntries(
    tokens.map((t) => {
      const value = resolveValue(t.value, byPath);
      return [
        t.path,
        { type: t.type, value, css: cssValue(t.type, value), variable: cssVariable(t.path), ...(t.description ? { description: t.description } : {}) },
      ];
    })
  );
}
