/**
 * The portable GLSL subset, checked at registration (src/portable.ts): each
 * construct outside the guide's subset warns once, naming it and its line in
 * the effect's own fragment; comments are not read; and nothing we ship —
 * the built-ins, the docs looks, the docs examples, the verification pages'
 * effects — warns.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { portableWarnings, PORTABLE_HELPERS, PORTABLE_INPUTS } from "../src/portable";
import { CONTRACT_INPUTS, CONTRACT_STRUCT_INPUTS } from "../src/contract-inputs";
import { FRAGMENT_PRELUDE } from "../src/glsl";
import { SCREEN_PRELUDE, buildScreenShader } from "../src/backends/screen/shader";
import { SCREEN_BUILTINS } from "../src/backends/screen/builtins";
import { EffectRegistry, tonalHatch, blueprint, backends, z } from "../src/index";
import { resetWarnings } from "../src/log";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");

/** "<construct> (line <n>)" for each warning, the part a test pins. */
const named = (type: string, fragment: string) =>
  portableWarnings(type, fragment).map((w) => /subset: (.+?) — /.exec(w)?.[1]);

describe("portableWarnings: each construct outside the subset, with its line", () => {
  it("names #extension, #version and #pragma", () => {
    const f = "#extension GL_OES_standard_derivatives : enable\n  # version 300 es\n#pragma optimize(off)\nvec4 effect_color(EffectInput i) { return vec4(1.0); }";
    expect(named("x", f)).toEqual(["#extension (line 1)", "#version (line 2)", "#pragma (line 3)"]);
  });

  it("names a precision statement once, and a qualifier written elsewhere on its own", () => {
    const f = "precision mediump float;\nvec4 effect_color(EffectInput i) {\n  highp float k = 1.0;\n  return vec4(k);\n}";
    expect(named("x", f)).toEqual(["precision mediump float (line 1)", "highp (line 3)"]);
  });

  it("names gl_ built-ins, with i.screen as gl_FragCoord's replacement", () => {
    const f = "vec4 effect_color(EffectInput i) {\n  vec2 p = gl_FragCoord.xy;\n  gl_FragDepth = 0.5;\n  return vec4(p, 0.0, 1.0);\n}";
    expect(named("x", f)).toEqual(["gl_FragCoord (line 2)", "gl_FragDepth (line 3)"]);
    expect(portableWarnings("x", f)[0]).toMatch(/gl_FragCoord \(line 2\) — read i\.screen instead/);
  });

  it("names the library's u_fx_ and fx_v_ names", () => {
    const f = "uniform float u_fx_time;\nin vec2 fx_v_uv;\nvec4 effect_color(EffectInput i) { return vec4(u_fx_time); }";
    expect(named("x", f)).toEqual(["u_fx_time (line 1)", "fx_v_uv (line 2)"]);
  });

  it("names a field of an EffectInput parameter that is not a contract input, in any function that takes one", () => {
    const f = [
      "float shade(EffectInput e, float k) {",
      "  return e.lit * k + e.glow;",
      "}",
      "vec4 effect_color(EffectInput inp) {",
      "  vec2 i = floor(inp.world.xy);", // a local named i: its fields are not inputs
      "  return vec4(i.x, inp.attr.tint.r, inp.frameUv.y, inp.bogus);",
      "}",
    ].join("\n");
    expect(named("x", f)).toEqual(["e.glow (line 2)", "inp.bogus (line 6)"]);
  });

  it("names a call to an fx_ function no prelude defines, and allows the helpers and derivatives", () => {
    const f = "vec4 effect_color(EffectInput i) {\n  float a = fx_noise(i.uv) + fx_luma(i.color.rgb) + fwidth(i.uv.x) + dFdx(i.uv.y) + dFdy(i.uv.x);\n  return vec4(fx_blur(i.uv), a, 1.0, 1.0);\n}";
    expect(named("x", f)).toEqual(["fx_blur() (line 3)"]);
  });

  it("warns once per construct, at its first line", () => {
    const f = "vec4 effect_color(EffectInput i) {\n  float a = gl_FragCoord.x;\n  float b = gl_FragCoord.y;\n  return vec4(a, b, 0.0, 1.0);\n}";
    expect(named("x", f)).toEqual(["gl_FragCoord (line 2)"]);
  });

  it("does not read comments, and keeps the lines after them", () => {
    const f = [
      "// precision mediump float; gl_FragCoord",
      "/* #extension GL_EXT_x : enable",
      "   i.nope, fx_nope() */",
      "vec4 effect_color(EffectInput i) { // highp",
      "  return vec4(gl_FragCoord.xy, 0.0, 1.0);",
      "}",
    ].join("\n");
    expect(named("x", f)).toEqual(["gl_FragCoord (line 5)"]);
  });

  it("the message names the effect, the construct, its line, and the guide", () => {
    const [w] = portableWarnings("my-pass", "#extension GL_EXT_x : enable\nvec4 effect_color(EffectInput i) { return i.color; }");
    expect(w).toBe(
      '[effects] effect "my-pass" leaves the portable GLSL subset: #extension (line 1) — an extension does not translate; ' +
        "the subset is GLSL ES 3.0 with none. It still draws here, but may not translate to another renderer " +
        "(https://docs.maplibre-yaml.org/guides/writing-effects/#the-portable-glsl-subset)."
    );
    expect(w).not.toMatch(/\bml-[a-z0-9]/);
  });

  it("a fragment within the subset warns nothing", () => {
    expect(portableWarnings("x", "vec4 effect_color(EffectInput i) { return vec4(i.uv, i.time, 1.0); }")).toEqual([]);
  });
});

describe("the checker's copies stay equal to the contract", () => {
  it("PORTABLE_INPUTS is every EffectInput field", () => {
    expect(PORTABLE_INPUTS).toEqual([...CONTRACT_INPUTS, ...CONTRACT_STRUCT_INPUTS].map(([, name]) => name));
  });

  it("PORTABLE_HELPERS is every fx_ function the contract's and the frame's preludes define", () => {
    const glow = buildScreenShader("vec4 effect_color(EffectInput i) { return i.color; }", [], true);
    const defined = [FRAGMENT_PRELUDE, SCREEN_PRELUDE, glow].flatMap((s) =>
      [...s.matchAll(/^\w+ (fx_\w+)\(/gm)].map((m) => m[1]!)
    );
    expect([...new Set(defined)].sort()).toEqual([...PORTABLE_HELPERS].sort());
  });
});

describe("at registration: warnings, asynchronously, never a refusal", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    resetWarnings();
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());
  const portable = () => warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes("portable GLSL subset"));

  it("registers the effect and warns once per construct after it", async () => {
    const r = new EffectRegistry();
    r.register({
      type: "bad-fx",
      params: z.object({}),
      fragment: "#extension GL_EXT_x : enable\nprecision mediump float;\nvec4 effect_color(EffectInput i) { return vec4(gl_FragCoord.xy, 0.0, 1.0); }",
      fallback: (_p, l) => l,
    });
    expect(r.has("bad-fx"), "registered: the check only warns").toBe(true);
    await vi.waitFor(() => expect(portable()).toHaveLength(3));
    expect(portable().map((m) => /subset: (.+?) — /.exec(m)?.[1])).toEqual([
      "#extension (line 1)",
      "precision mediump float (line 2)",
      "gl_FragCoord (line 3)",
    ]);
  });

  it("a legacy screen_color pass: lines count in its own fragment, not the bridge, and its ScreenInput is not read as EffectInput", async () => {
    const r = new EffectRegistry();
    r.register({
      type: "old-pass",
      backend: backends.screen,
      params: z.object({}),
      fragment: "vec4 screen_color(ScreenInput s) {\n  return vec4(s.uv, gl_FragCoord.x, s.color.a);\n}",
    });
    await vi.waitFor(() => expect(portable()).toHaveLength(1));
    expect(portable()[0]).toMatch(/: gl_FragCoord \(line 2\) /);
  });

  it("a clean effect warns nothing", async () => {
    const r = new EffectRegistry();
    r.register({ type: "clean-fx", params: z.object({}), fragment: "vec4 effect_color(EffectInput i) { return vec4(i.uv, 0.0, 1.0); }", fallback: (_p, l) => l });
    await import("../src/portable.js");
    await new Promise((res) => setTimeout(res, 20));
    expect(portable()).toEqual([]);
  });
});

// ------------------------------------------------- nothing we ship warns

/** Every definition a page module registers, run against a registerEffect that only collects. */
async function collect(file: string): Promise<Array<{ type: string; fragment: string }>> {
  const mod = await import(pathToFileURL(join(ROOT, file)).href);
  const out: Array<{ type: string; fragment: string }> = [];
  mod.register({ registerEffect: (d: { type: string; fragment: string }) => out.push(d), backends, z });
  return out;
}

const LOOKS = readdirSync(join(ROOT, "docs/public/looks"), { withFileTypes: true })
  .filter((e) => e.isDirectory() && existsSync(join(ROOT, "docs/public/looks", e.name, "effect.js")))
  .map((e) => `docs/public/looks/${e.name}/effect.js`);
const EXAMPLES = readdirSync(join(ROOT, "docs/public/effects-examples"))
  .filter((f) => f.endsWith(".js"))
  .map((f) => `docs/public/effects-examples/${f}`);

/** The fragments written inline in the verification pages: template literals that define effect_color or screen_color, without interpolation. */
const PAGES = [
  "examples/verification/effects/index.html",
  "examples/verification/effects/shadows.html",
  "examples/verification/effects/story.html",
  "examples/verification/looks/index.html",
];
const inline = (file: string) =>
  [...readFileSync(join(ROOT, file), "utf8").matchAll(/`([^`]*)`/g)]
    .map((m) => m[1]!)
    .filter((s) => /\b(effect_color|screen_color)\s*\(/.test(s) && !s.includes("${"));

describe("nothing we ship leaves the subset", () => {
  it("the built-ins: tonal-hatch, blueprint and the six screen passes", () => {
    const all = [tonalHatch, blueprint, ...SCREEN_BUILTINS];
    expect(all).toHaveLength(8);
    for (const d of all) expect(portableWarnings(d.type, d.fragment), d.type).toEqual([]);
  });

  it("every docs look's effects", async () => {
    expect(LOOKS.length).toBeGreaterThanOrEqual(5);
    let n = 0;
    for (const file of LOOKS) {
      for (const d of await collect(file)) {
        n++;
        expect(portableWarnings(d.type, d.fragment), `${file}: ${d.type}`).toEqual([]);
      }
    }
    expect(n).toBeGreaterThanOrEqual(10);
  });

  it("the docs examples' effects", async () => {
    expect(EXAMPLES.length).toBeGreaterThan(0);
    for (const file of EXAMPLES) {
      for (const d of await collect(file)) expect(portableWarnings(d.type, d.fragment), `${file}: ${d.type}`).toEqual([]);
    }
  });

  it("the verification pages' inline effects", () => {
    let n = 0;
    for (const file of PAGES) {
      for (const f of inline(file)) {
        n++;
        // the portable=bad demo is the one meant to warn
        if (f.includes("#extension")) continue;
        expect(portableWarnings("page", f), `${file}:\n${f}`).toEqual([]);
      }
    }
    expect(n).toBeGreaterThanOrEqual(25);
  });
});
