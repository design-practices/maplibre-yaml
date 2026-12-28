/**
 * The fills vertex stage writes every varying the shared fragment stage
 * reads (a link error otherwise, which only a real GL reports): U5 added
 * `fx_v_edge` to the fragment stage after U10's fill stage was written.
 * Since ml-3mwb.7 U4 that fragment stage is the surface assembly every
 * extrusion and fill shares (glsl.ts `SURFACE_FRAGMENT`), so the extrusions
 * stage is held to the same rule; and a fill reads the fill neutral value of
 * every input it cannot supply (AE2).
 */
import { describe, expect, it } from "vitest";
import { FILL_VERTEX_SHADER, fillVertexShader } from "../src/backends/fills/impl";
import { buildFragmentShader, buildVertexShader, tableFetch } from "../src/glsl";
import { neutralFor } from "../src/contract-inputs";
import { attributeLayout } from "../src/backends/shared/feature-table";

const varyings = (src: string, q: "in" | "out") =>
  [...src.matchAll(new RegExp(`^(?:flat )?${q} (\\w+) (fx_v_\\w+);`, "gm"))].map((m) => `${m[1]} ${m[2]}`).sort();

/** `flat? <type> <name>` of every varying a stage declares with `q`, interpolation qualifier included. */
const declared = (src: string, q: "in" | "out") =>
  [...src.matchAll(new RegExp(`^(flat )?${q} (\\w+) (fx_v_\\w+);`, "gm"))].map((m) => `${m[1] ?? ""}${m[2]} ${m[3]}`).sort();

/** The names a vertex stage's main() assigns. */
const written = (vs: string) => new Set([...vs.slice(vs.indexOf("void main()")).matchAll(/^\s*(fx_v_\w+) = /gm)].map((m) => m[1]!));

describe("the fills vertex stage", () => {
  it("declares every varying an effect's fragment stage reads", () => {
    const fs = buildFragmentShader("vec4 effect_color(EffectInput i) { return vec4(i.edge, i.world.xy, 1.0); }", [], []);
    const reads = varyings(fs, "in");
    expect(reads.length).toBeGreaterThan(0);
    expect(varyings(FILL_VERTEX_SHADER, "out")).toEqual(expect.arrayContaining(reads));
  });
});

describe("each surface kind's vertex stage writes every varying the shared fragment stage reads (ml-3mwb.7 U4)", () => {
  const layout = attributeLayout({ floors: { type: "number" }, tint: { type: "color" } });
  const plain = "vec4 effect_color(EffectInput i) { return vec4(i.uv, i.edge, 1.0); }";
  const attrs = "vec4 effect_color(EffectInput i) { return i.has.tint ? i.attr.tint : vec4(i.attr.floors); }";
  const cases = [
    { label: "extrusions, no table", vs: buildVertexShader(0), fs: buildFragmentShader(plain, [], []) },
    { label: "extrusions, a table", vs: buildVertexShader(layout.texels), fs: buildFragmentShader(attrs, [], [], layout) },
    { label: "fills, no table", vs: fillVertexShader(), fs: buildFragmentShader(plain, [], []) },
    { label: "fills, a table", vs: fillVertexShader(tableFetch(layout.texels, 1)), fs: buildFragmentShader(attrs, [], [], layout) },
  ];

  it.each(cases)("$label: declared out with the same type and interpolation, and assigned in main()", ({ vs, fs }) => {
    const reads = declared(fs, "in");
    expect(reads.length).toBeGreaterThan(6);
    expect(declared(vs, "out")).toEqual(expect.arrayContaining(reads));
    const assigned = written(vs);
    for (const r of reads) expect(assigned.has(r.split(" ").pop()!), r).toBe(true);
  });
});

describe("AE2: an input a fill cannot supply reads the fill's neutral value (ml-3mwb.7 U4)", () => {
  it("an effect reading the line along-distance on a fill assembles, and along reads 0.0", () => {
    const fragment = "vec4 effect_color(EffectInput i) { return vec4(i.along, i.across, i.width, 1.0); }";
    const fs = buildFragmentShader(fragment, [], []);
    expect(neutralFor("along", "fill")).toBe("0.0");
    for (const name of ["along", "across", "width"]) expect(fs).toContain(`  i.${name} = 0.0;\n`);
    // well formed: the prototype, main() calling it, and the author's source last under #line 1
    expect(fs).toMatch(/vec4 effect_color\(EffectInput i\);\nvoid main\(\) \{[\s\S]*fx_fragColor = effect_color\(i\);\n\}\n#line 1\n/);
    expect(fs.trimEnd().endsWith(fragment)).toBe(true);
    // and links: the fills stage writes every varying it reads
    expect(declared(FILL_VERTEX_SHADER, "out")).toEqual(expect.arrayContaining(declared(fs, "in")));
  });

  it("a fill reading edge gets 1024.0 and a wall 0.0, as before U4", () => {
    const fs = buildFragmentShader("vec4 effect_color(EffectInput i) { return vec4(i.edge); }", [], []);
    expect(fs).toContain(`  i.edge = fx_v_roof > 0.5 ? min(min(fx_v_edge.x, fx_v_edge.y), fx_v_edge.z) : 0.0;\n`);
    // a fill is a roof whose three edge distances are the "not an edge" sentinel: min(1024, 1024, 1024)
    expect(FILL_VERTEX_SHADER).toContain("fx_v_roof = 1.0;");
    expect(FILL_VERTEX_SHADER).toContain("fx_v_edge = vec3(1024.0);");
    expect(neutralFor("edge", "fill")).toBe("1024.0");
    // a wall takes the else branch: its neutral value
    expect(buildVertexShader(0)).toContain("fx_v_roof = roof ? 1.0 : 0.0;");
    expect(neutralFor("edge", "wall")).toBe("0.0");
  });
});
