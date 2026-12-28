/**
 * @file The portable GLSL subset, checked
 * @module @maplibre-yaml/effects
 *
 * @description
 * An effect's body is GLSL ES 3.0 written to a subset that translates to
 * other shading languages (the Writing effects guide, "The portable GLSL
 * subset"). This module reads a fragment as the effect wrote it and names
 * every construct outside that subset, with its line in the fragment:
 *
 * - a `#extension`, `#version` or `#pragma` directive;
 * - a `precision` statement, or a `lowp` / `mediump` / `highp` qualifier;
 * - a `gl_*` built-in (`gl_FragCoord`: read `i.screen`);
 * - a library name, `u_fx_*` or `fx_v_*`;
 * - a field of an `EffectInput` parameter that is not a contract input;
 * - a call to an `fx_*` function no helper prelude defines.
 *
 * It is a lexer-level reading, not a parser, so registration only warns: a
 * false positive must never stop a page that draws today. Comments are
 * blanked first (their lines kept). Derivatives (`fwidth`, `dFdx`, `dFdy`)
 * are in the subset: WGSL has them.
 *
 * A lazy file of its own (`dist/portable.js`, its own build: tsup.config.ts),
 * imported by `EffectRegistry.register()` after an effect registers, so the
 * main entries carry only that import. It imports nothing: the input and
 * helper names are copied here, and a unit test keeps them equal to
 * `contract-inputs.ts` and the preludes.
 *
 * @internal
 */

/** Every field of `EffectInput`: the scalar inputs, then `attr` and `has`. @internal */
export const PORTABLE_INPUTS =
  "uv faceSize normal diffuse height isRoof screen time world sun lit feature camera edge along across width block color frameUv frameSize attr has".split(
    " "
  );

/** Every `fx_*` helper an effect can call: the contract's prelude, then the frame's. @internal */
export const PORTABLE_HELPERS = "hash noise tonal_cell tonal edge_px outline frame luma bayer glow"
  .split(" ")
  .map((h) => "fx_" + h);

const GUIDE = "https://docs.maplibre-yaml.org/guides/writing-effects/#the-portable-glsl-subset";

const DIRECTIVE_HINTS: Record<string, string> = {
  extension: "an extension does not translate; the subset is GLSL ES 3.0 with none",
  version: "the library writes the #version line",
  pragma: "a pragma does not translate",
};

const GL_HINTS: Record<string, string> = {
  gl_FragCoord: "read i.screen instead",
  gl_FragColor: "return the colour from effect_color instead",
  gl_FragDepth: "an effect does not write depth",
};

/**
 * The warnings for one effect's fragment, one per construct (its first
 * line), in source order; empty when the fragment is within the subset.
 *
 * @internal
 */
export function portableWarnings(type: string, fragment: string): string[] {
  // comments blanked, newlines kept, so every offset keeps its line
  let src = fragment.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (c) => c.replace(/[^\n]/g, " "));
  const found = new Map<string, { at: number; hint: string }>();
  const flag = (construct: string, at: number, hint: string) => {
    if (!found.has(construct)) found.set(construct, { at, hint });
  };
  const each = (re: RegExp, text: string, fn: (m: RegExpExecArray) => void) => {
    for (const m of text.matchAll(re)) fn(m as RegExpExecArray);
  };

  each(/^[ \t]*#[ \t]*(extension|version|pragma)\b/gm, src, (m) =>
    flag(`#${m[1]}`, m.index! + m[0].indexOf("#"), DIRECTIVE_HINTS[m[1]!]!)
  );
  each(/\bprecision\s+(lowp|mediump|highp)\s+(\w+)\s*;/g, src, (m) =>
    flag(`precision ${m[1]} ${m[2]}`, m.index!, "the library sets the precision; don't rely on implementation-defined precision")
  );
  // the qualifiers a precision statement wrote are that statement's
  src = src.replace(/\bprecision\s+\w+\s+\w+\s*;/g, (s) => s.replace(/[^\n]/g, " "));
  each(/\b(lowp|mediump|highp)\b/g, src, (m) =>
    flag(m[1]!, m.index!, "drop the precision qualifier; the library sets the precision")
  );
  each(/\bgl_\w+/g, src, (m) => flag(m[0], m.index!, GL_HINTS[m[0]] ?? "read the contract's inputs (i.*) instead"));
  each(/\b(?:u_fx_|fx_v_)\w*/g, src, (m) =>
    flag(m[0], m.index!, "u_fx_ and fx_v_ names belong to the library; declare uniforms with uniforms() and read inputs through i")
  );
  each(/\bfx_(?!v_)\w*(?=\s*\()/g, src, (m) => {
    if (!PORTABLE_HELPERS.includes(m[0])) flag(`${m[0]}()`, m.index!, "no fx_ helper has that name; fx_ names belong to the library");
  });

  // Inside each function with an EffectInput parameter, the fields it reads on it.
  each(/\b\w+\s+\w+\s*\(([^()]*)\)\s*\{/g, src, (m) => {
    const param = /\bEffectInput\s+(\w+)/.exec(m[1]!)?.[1];
    if (!param) return;
    const open = m.index! + m[0].length;
    let depth = 1;
    let end = open;
    while (end < src.length && depth > 0) {
      const c = src[end++];
      if (c === "{") depth++;
      else if (c === "}") depth--;
    }
    each(new RegExp(`(?<![\\w.])${param}\\s*\\.\\s*([A-Za-z_]\\w*)`, "g"), src.slice(open, end), (f) => {
      if (!PORTABLE_INPUTS.includes(f[1]!)) {
        flag(`${param}.${f[1]}`, open + f.index!, `EffectInput has no input "${f[1]}"; read the contract's inputs`);
      }
    });
  });

  return [...found]
    .sort((a, b) => a[1].at - b[1].at)
    .map(([construct, { at, hint }]) => {
      const line = src.slice(0, at).split("\n").length;
      return (
        `[effects] effect "${type}" leaves the portable GLSL subset: ${construct} (line ${line}) — ${hint}. ` +
        `It still draws here, but may not translate to another renderer (${GUIDE}).`
      );
    });
}
