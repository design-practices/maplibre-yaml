/**
 * The effect contract's inputs as data (ml-3mwb.7 U1): the emitted
 * `EffectInput` struct, the hand-written copy of it (contract.ts's comment;
 * the guides' tables are generated since ml-3mwb.7 U8) and the docs part all agree with
 * contract-inputs.ts; every input has a neutral value on every kind that
 * parses as a GLSL literal of its type; the built kinds' neutral values are
 * what each kind supplies today; and emitting the struct from data left
 * every assembled shader byte-identical.
 */
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BUILT_KINDS,
  CONTRACT_INPUTS,
  CONTRACT_NEUTRALS,
  CONTRACT_STRUCT_INPUTS,
  CONTRACT_STRUCT_NEUTRALS,
  neutralFor,
  type BuiltKind,
  type ScalarInputName,
} from "../src/contract-inputs";
import { CONTRACT_KINDS, EFFECT_INPUT_DOCS } from "../src/contract-inputs-doc";
import {
  assembleFragment,
  buildFragmentShader,
  buildVertexShader,
  fragmentPrelude,
  FRAGMENT_PRELUDE,
  resolveUniform,
  tableFetch,
} from "../src/glsl";
import { FILL_VERTEX_SHADER, fillVertexShader } from "../src/backends/fills/impl";
import { buildLineFragmentShader } from "../src/backends/lines/shader";
import { expandProjection } from "./helpers";
import { buildScreenShader } from "../src/backends/screen/shader";
import { assembleTilesFragment } from "../src/backends/tiles/impl";
import { attributeLayout } from "../src/backends/shared/feature-table";
import { packVertices, readVertex, STAGING } from "../src/backends/extrusions/vertex-format";
import { blueprint, tonalHatch } from "../src/builtins";

const PKG_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const GUIDE = join(PKG_ROOT, "../../docs/src/content/docs/guides/effects.mdx");

const LAYOUT = attributeLayout({
  floors: { type: "number" },
  tint: { type: "color" },
  use: { type: "category", values: ["a", "b"] },
});

/** `[type, name]` of every field between `struct EffectInput {` and `};` (comment `*` prefixes allowed). */
function structFields(src: string): string[][] {
  const start = src.indexOf("struct EffectInput {");
  expect(start, "struct EffectInput { not found").toBeGreaterThanOrEqual(0);
  const body = src.slice(start, src.indexOf("};", start)).split("\n").slice(1);
  return body
    .map((l) => /^\s*(?:\*\s*)?(\w+)\s+(\w+);/.exec(l))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => [m[1]!, m[2]!]);
}

const FLOAT = /^-?(?:\d+\.\d*|\.\d+)(?:e[+-]?\d+)?$/;

/** A GLSL literal of `type` as its components, or null if it is not one. */
function literal(type: string, s: string): number[] | null {
  if (type === "bool") return s === "true" ? [1] : s === "false" ? [0] : null;
  if (type === "float") return FLOAT.test(s) ? [parseFloat(s)] : null;
  const m = /^(vec[234])\((.*)\)$/.exec(s);
  if (!m || m[1] !== type) return null;
  const n = Number(type[3]);
  const args = m[2]!.split(",").map((a) => a.trim());
  if (!args.every((a) => FLOAT.test(a))) return null;
  if (args.length === 1) return Array.from({ length: n }, () => parseFloat(args[0]!));
  return args.length === n ? args.map(parseFloat) : null;
}

const typeOf = (name: string) => CONTRACT_INPUTS.find(([, n]) => n === name)![0];

describe("the EffectInput struct is emitted from the data", () => {
  const scalar = CONTRACT_INPUTS.map(([t, n]) => [t, n]);
  const structs = CONTRACT_STRUCT_INPUTS.map(([t, n]) => [t, n]);

  it("without attributes: every field is a data entry and every scalar entry a field, in order", () => {
    expect(structFields(FRAGMENT_PRELUDE)).toEqual(scalar);
  });

  it("with attributes: attr and has follow, from the struct-input data", () => {
    expect(structFields(fragmentPrelude(LAYOUT))).toEqual([...scalar, ...structs]);
  });

  it("the hand-written copy (contract.ts's comment) lists the same fields and types; the guide keeps none", () => {
    const contract = readFileSync(join(PKG_ROOT, "src/contract.ts"), "utf8");
    expect(structFields(contract)).toEqual([...scalar, ...structs]);
    // effects.mdx links the Writing effects guide, whose input tables are
    // generated from the docs part (ml-3mwb.7 U8; docs/test/effects-matrix.test.mjs)
    const guide = readFileSync(GUIDE, "utf8");
    expect(guide).not.toContain("struct EffectInput {");
    expect(guide).toContain("](/guides/writing-effects/#the-inputs)");
  });

  it("the docs part lists every input once, in struct order", () => {
    expect(EFFECT_INPUT_DOCS.map((d) => [d.type, d.name])).toEqual([...scalar, ...structs]);
  });
});

describe("neutral values", () => {
  it("every scalar input has a GLSL literal of its type on every built kind", () => {
    for (const [type, name] of CONTRACT_INPUTS) {
      for (const kind of BUILT_KINDS) {
        const v = neutralFor(name, kind);
        expect(literal(type, v), `${name} on ${kind}: ${v} is not a ${type} literal`).not.toBeNull();
      }
    }
  });

  it("every input has a neutral value on every kind the contract covers (R6), a literal of its type", () => {
    expect(CONTRACT_KINDS.map((k) => k.id)).toEqual([
      ...BUILT_KINDS,
      "model",
      "circle",
      "symbol",
      "heatmap",
      "raster",
      "hillshade",
    ]);
    expect(CONTRACT_KINDS.filter((k) => k.status === "built").map((k) => k.id)).toEqual([...BUILT_KINDS]);
    for (const doc of EFFECT_INPUT_DOCS) {
      expect(Object.keys(doc.kinds).sort()).toEqual(CONTRACT_KINDS.map((k) => k.id).sort());
      expect(doc.units && doc.frame && doc.summary, doc.name).toBeTruthy();
      for (const [kind, cell] of Object.entries(doc.kinds)) {
        expect(cell.meaning, `${doc.name} on ${kind}`).toBeTruthy();
        if (doc.type.startsWith("Effect")) continue; // attr / has: below
        expect(literal(doc.type, cell.neutral), `${doc.name} on ${kind}: ${cell.neutral}`).not.toBeNull();
      }
    }
  });

  it("attr and has members read zero and false (the feature table's cleared channels and bit)", () => {
    for (const [, name] of CONTRACT_STRUCT_INPUTS) {
      for (const [type, v] of Object.entries(CONTRACT_STRUCT_NEUTRALS[name])) {
        expect(literal(type, v), `${name} ${type}: ${v}`).not.toBeNull();
      }
    }
    expect(CONTRACT_STRUCT_NEUTRALS).toEqual({ attr: { float: "0.0", vec4: "vec4(0.0)" }, has: { bool: "false" } });
  });

  it("the docs part takes the built kinds' neutral values from the runtime part", () => {
    for (const doc of EFFECT_INPUT_DOCS) {
      if (doc.type.startsWith("Effect")) continue;
      for (const kind of BUILT_KINDS) {
        expect(doc.kinds[kind].neutral, `${doc.name} on ${kind}`).toBe(neutralFor(doc.name as ScalarInputName, kind));
      }
    }
  });
});

/**
 * What each built kind supplies as a constant today, each with the source
 * that writes it (asserted present below). A kind's neutral value for these
 * inputs IS that constant (KTD5).
 */
const VS = buildVertexShader(0);
// both read i.screen, so screen is the live gl_FragCoord (a source that never reads it gets (0, 0))
const FS = buildFragmentShader("vec4 effect_color(EffectInput i) { return vec4(i.screen, 0.0, 1.0); }", [], []);
const LINE_FS = buildLineFragmentShader(
  "vec4 effect_color(EffectInput i) { return vec4(i.screen, 0.0, 1.0); }",
  [],
  [],
  null,
  1,
  assembleFragment
);

// the whole frame: a pass that reads every frame input (ml-3mwb.7.10)
// the 3D Tiles mesh's function-form assembly (backends/tiles/impl.ts), what three.js's shader calls
const TILES_FS = assembleTilesFragment("vec4 effect_color(EffectInput i) { return vec4(i.uv, i.screen.x, 1.0); }", [], [], null);
const FRAME_FS = buildScreenShader("vec4 effect_color(EffectInput i) { return i.color; }", [], false);

type Today = Partial<Record<ScalarInputName, { value: string; evidence: [src: string, line: string][] }>>;
/** The whole frame's own inputs, which every layer kind writes as its neutral constant. */
const frameInputs = (src: string): Today => ({
  color: { value: "vec4(0.0)", evidence: [[src, "i.color = vec4(0.0);"]] },
  frameUv: { value: "vec2(0.5)", evidence: [[src, "i.frameUv = vec2(0.5);"]] },
  frameSize: { value: "vec2(1.0)", evidence: [[src, "i.frameSize = vec2(1.0);"]] },
});
const TODAY: Record<BuiltKind, Today> = {
  wall: {
    ...frameInputs(FS),
    isRoof: { value: "false", evidence: [[VS, "fx_v_roof = roof ? 1.0 : 0.0;"], [FS, "i.isRoof = fx_v_roof > 0.5;"]] },
    edge: { value: "0.0", evidence: [[FS, "i.edge = fx_v_roof > 0.5 ? min(min(fx_v_edge.x, fx_v_edge.y), fx_v_edge.z) : 0.0;"]] },
    along: { value: "0.0", evidence: [[FS, "i.along = 0.0;"]] },
    across: { value: "0.0", evidence: [[FS, "i.across = 0.0;"]] },
    width: { value: "0.0", evidence: [[FS, "i.width = 0.0;"]] },
  },
  roof: {
    ...frameInputs(FS),
    uv: { value: "vec2(0.5)", evidence: [[VS, "fx_v_uv = roof ? vec2(0.5) : a_uv;"], [FS, "i.uv = fx_v_uv;"]] },
    // (0, a_fh) with a_fh packed 0 on a roof: see "roof faceSize" below
    faceSize: {
      value: "vec2(0.0)",
      evidence: [[VS, "fx_v_face = vec2(roof ? 0.0 : a_facew, mix(a_fh.x, a_fh.y, u_fx_zt) * u_fx_zex);"]],
    },
    normal: { value: "vec3(0.0, 0.0, 1.0)", evidence: [[VS, "vec3 n = roof ? vec3(0.0, 0.0, 1.0) : vec3(normalize(a_nrm), 0.0);"]] },
    // the two fixed lights on (0, 0, 1): checked numerically below
    diffuse: { value: "0.9196919", evidence: [[VS, "fx_v_diffuse = max(0.0, dot(n, FX_LD)) + 0.5 * max(0.0, dot(n, FX_LP));"]] },
    isRoof: { value: "true", evidence: [[VS, "fx_v_roof = roof ? 1.0 : 0.0;"], [FS, "i.isRoof = fx_v_roof > 0.5;"]] },
    along: { value: "0.0", evidence: [[FS, "i.along = 0.0;"]] },
    across: { value: "0.0", evidence: [[FS, "i.across = 0.0;"]] },
    width: { value: "0.0", evidence: [[FS, "i.width = 0.0;"]] },
  },
  fill: {
    ...frameInputs(FS),
    uv: { value: "vec2(0.5)", evidence: [[FILL_VERTEX_SHADER, "fx_v_uv = vec2(0.5);"], [FS, "i.uv = fx_v_uv;"]] },
    faceSize: { value: "vec2(0.0)", evidence: [[FILL_VERTEX_SHADER, "fx_v_face = vec2(0.0);"], [FS, "i.faceSize = fx_v_face;"]] },
    normal: {
      value: "vec3(0.0, 0.0, 1.0)",
      evidence: [[FILL_VERTEX_SHADER, "fx_v_normal = vec3(0.0, 0.0, 1.0);"], [FS, "i.normal = fx_v_normal;"]],
    },
    diffuse: { value: "0.9196919", evidence: [[FILL_VERTEX_SHADER, "fx_v_diffuse = 0.9196919;"], [FS, "i.diffuse = fx_v_diffuse;"]] },
    height: {
      value: "0.0",
      evidence: [[FILL_VERTEX_SHADER, "fx_v_world = vec3(u_fx_origin + vec2(pos.x, -pos.y) * u_fx_mpu, 0.0);"], [FS, "i.height = fx_v_world.z;"]],
    },
    isRoof: { value: "true", evidence: [[FILL_VERTEX_SHADER, "fx_v_roof = 1.0;"], [FS, "i.isRoof = fx_v_roof > 0.5;"]] },
    edge: {
      value: "1024.0",
      evidence: [
        [FILL_VERTEX_SHADER, "fx_v_roof = 1.0;"],
        [FILL_VERTEX_SHADER, "fx_v_edge = vec3(1024.0);"],
        [FS, "i.edge = fx_v_roof > 0.5 ? min(min(fx_v_edge.x, fx_v_edge.y), fx_v_edge.z) : 0.0;"],
      ],
    },
    along: { value: "0.0", evidence: [[FS, "i.along = 0.0;"]] },
    across: { value: "0.0", evidence: [[FS, "i.across = 0.0;"]] },
    width: { value: "0.0", evidence: [[FS, "i.width = 0.0;"]] },
  },
  line: {}, // read from the line shader's own main() below
  frame: {}, // and the frame's
  tiles: {}, // and the 3D Tiles mesh's (ml-3mwb.7.17)
};

/** Every `i.<name> = <GLSL literal>;` an assembled shader's main() writes. */
function constants(src: string): Today {
  const out: Today = {};
  for (const m of src.matchAll(/^ {2}i\.(\w+) = ([^;]+);$/gm)) {
    const name = m[1] as ScalarInputName;
    if (!CONTRACT_INPUTS.some(([, n]) => n === name)) continue;
    if (literal(typeOf(name), m[2]!)) out[name] = { value: m[2]!, evidence: [[src, m[0].trim()]] };
  }
  return out;
}
TODAY.line = constants(LINE_FS);
TODAY.frame = constants(FRAME_FS);
TODAY.tiles = constants(TILES_FS);

const same = (type: string, a: string, b: string) => expect(literal(type, a), `${a} vs ${b}`).toEqual(literal(type, b));

describe("the built kinds' neutral values are what each kind supplies today (KTD5)", () => {
  it("every characterised constant is still written by today's shaders", () => {
    for (const [kind, today] of Object.entries(TODAY)) {
      for (const [name, { evidence }] of Object.entries(today)) {
        for (const [src, line] of evidence) expect(src, `${kind} ${name}: ${line}`).toContain(line);
      }
    }
  });

  it("lines write normal, diffuse, height, isRoof and edge as constants (and nothing else, beyond the frame's inputs)", () => {
    expect(Object.keys(TODAY.line).sort()).toEqual(["color", "diffuse", "edge", "frameSize", "frameUv", "height", "isRoof", "normal"]);
  });

  it("the whole frame writes every layer input, and sun, lit and camera, as constants; its own inputs, time, screen and block live (ml-3mwb.7.10)", () => {
    const live = ["screen", "time", "block", "color", "frameUv", "frameSize"];
    expect(Object.keys(TODAY.frame).sort()).toEqual(CONTRACT_INPUTS.map(([, n]) => n as string).filter((n) => !live.includes(n)).sort());
    expect(FRAME_FS).toContain("  i.screen = fx_p / max(u_fx_block, 1.0);\n");
    expect(FRAME_FS).toContain("  i.color = fx_c;\n");
    expect(FRAME_FS).toContain("  i.frameUv = fx_uv;\n");
    expect(FRAME_FS).toContain("  i.frameSize = u_fx_size / max(u_fx_block, 1.0);\n");
    expect(FRAME_FS).toContain("  i.sun = vec3(0.0, 0.0, 1.0);\n");
  });

  it("each constant equals the kind's neutral value", () => {
    for (const kind of BUILT_KINDS) {
      for (const [name, { value }] of Object.entries(TODAY[kind])) {
        same(typeOf(name), neutralFor(name as ScalarInputName, kind), value);
      }
    }
  });

  it("the plan's named values: wall edge 0, fill and line edge 1024, flat diffuse 0.9196919, roof and fill uv (0.5, 0.5)", () => {
    expect(neutralFor("edge", "wall")).toBe("0.0");
    expect(neutralFor("edge", "fill")).toBe("1024.0");
    expect(neutralFor("edge", "line")).toBe("1024.0");
    for (const k of ["roof", "fill", "line"] as const) expect(neutralFor("diffuse", k)).toBe("0.9196919");
    for (const k of ["roof", "fill"] as const) expect(neutralFor("uv", k)).toBe("vec2(0.5)");
    for (const k of ["fill", "line"] as const) expect(neutralFor("height", k)).toBe("0.0");
    for (const k of ["wall", "roof", "fill"] as const) {
      for (const n of ["along", "across", "width"] as const) expect(neutralFor(n, k)).toBe("0.0");
    }
    for (const k of BUILT_KINDS) expect(neutralFor("feature", k)).toBe("0.0");
  });

  it("0.9196919 is the two fixed lights on an upward face", () => {
    const vec = (name: string) =>
      new RegExp(`const vec3 ${name} = vec3\\(([^)]+)\\);`).exec(VS)![1]!.split(",").map(Number) as [number, number, number];
    const [, , ldz] = vec("FX_LD");
    const [, , lpz] = vec("FX_LP");
    expect(Math.max(0, ldz) + 0.5 * Math.max(0, lpz)).toBeCloseTo(0.9196919, 6);
  });

  it("the docs part marks as neutral exactly the inputs a built kind supplies as a constant", () => {
    for (const kind of BUILT_KINDS) {
      const neutral = EFFECT_INPUT_DOCS.filter((d) => !d.type.startsWith("Effect") && d.kinds[kind].reads === "neutral").map(
        (d) => d.name
      );
      expect(neutral.sort(), kind).toEqual(Object.keys(TODAY[kind]).sort());
    }
  });
});

describe("roof faceSize", () => {
  it("is (0, 0) as drawn: the vertex stage writes (0, a_fh) and the packer writes a_fh 0 on a roof", () => {
    // one roof vertex (normal (0, 0)) of a building 30 m tall on a 10 m base
    const staging = new Float32Array(STAGING);
    staging.set([100, 200, 30, 30, 10, 10, 5, 6, 0, 0, 7, 0]);
    const roof = readVertex(packVertices(staging, 8), 0);
    expect([roof.fh0, roof.fh1]).toEqual([0, 0]);
    same("vec2", neutralFor("faceSize", "roof"), "vec2(0.0, 0.0)");
  });

  it("the contract comment says roofs read (0, 0) (the guide's table is generated from neutralFor)", () => {
    const line = /^\s*(?:\*\s*)?vec2\s+faceSize;\s*\/\/(.*)$/m;
    expect(line.exec(readFileSync(join(PKG_ROOT, "src/contract.ts"), "utf8"))![1]).toMatch(/roofs: \(0, 0\)/);
  });
});

describe("emitting the struct from data changed no shader (captured at ce231954, before ml-3mwb.7 U1)", () => {
  const u = [resolveUniform("t", "u_ink", "#123456"), resolveUniform("t", "u_gain", 1.5)];
  const plain = "vec4 effect_color(EffectInput i) { return vec4(i.uv, i.edge, 1.0); }";
  const screen = "vec4 effect_color(EffectInput i) { return vec4(i.screen, i.feature, 1.0); }";
  const attrs = "vec4 effect_color(EffectInput i) { return i.has.tint ? i.attr.tint : vec4(i.attr.floors); }";
  const cases: Record<string, () => string> = {
    prelude: () => FRAGMENT_PRELUDE,
    preludeAttrs: () => fragmentPrelude(LAYOUT),
    fsPlain: () => buildFragmentShader(plain, [], []),
    fsScreen: () => buildFragmentShader(screen, u, ["u_atlas"]),
    fsAttrs: () => buildFragmentShader(attrs, u, [], LAYOUT),
    fsTonal: () => buildFragmentShader(tonalHatch.fragment, u, ["u_atlas"]),
    fsBlueprint: () => buildFragmentShader(blueprint.fragment, u, []),
    vs0: () => buildVertexShader(0),
    vs3: () => buildVertexShader(LAYOUT.texels),
    fillVs0: () => fillVertexShader(),
    fillVs3: () => fillVertexShader(tableFetch(LAYOUT.texels, 1)),
    linePlain: () => buildLineFragmentShader(plain, [], [], null, 1, assembleFragment),
    lineScreen: () => buildLineFragmentShader(screen, u, ["u_atlas"], null, 1, assembleFragment),
    lineAttrs: () => buildLineFragmentShader(attrs, u, [], LAYOUT, LAYOUT.texels, assembleFragment),
  };
  /**
   * sha-256 (first 16 hex) of each case's output at the base commit, with
   * the whole frame's three inputs (ml-3mwb.7.10: `color`, `frameUv` and
   * `frameSize`, one struct field and one neutral assignment each) taken
   * out: the only text they added to a layer shader. The
   * extrusion and fill shaders are still byte-identical after U4's shared
   * assembly. The line shaders were re-captured at ml-3mwb.7 U4, which
   * moved lines onto that assembly with exactly two text changes and no
   * value change: the comment above `i.across` moved out of the GLSL into
   * the line descriptor's TypeScript, and the coverage scale became the
   * descriptor's epilogue (`fx_fragColor = effect_color(i) * alpha;` is now
   * `fx_fragColor = effect_color(i);` then `fx_fragColor *= alpha;`, the
   * same product). e2e/effects-looks-unchanged.spec.ts shows the lines
   * draw the same pixels as before.
   */
  const BASELINE: Record<string, string> = {
    prelude: "a53bf545912acf55",
    preludeAttrs: "f832e90dadc96f8d",
    fsPlain: "1b6c4de6319e5c70",
    fsScreen: "5d77612f83c0e263",
    fsAttrs: "c2b467c6f9bd7d3d",
    fsTonal: "a19dfa975cc2ba00",
    fsBlueprint: "e2344532a3e93e76",
    vs0: "32f19551d3a4870b",
    vs3: "52d661d71631f9ca",
    fillVs0: "0bfd9af2180e05eb",
    fillVs3: "e91b17fae68a75af",
    linePlain: "8a31c3e4f8ba1fd3",
    lineScreen: "9b999e8ece4f251b",
    lineAttrs: "de6053ba0c9aad76",
  };

  const FRAME_INPUTS = /^ {2}(?:(?:vec4 color|vec2 frameUv|vec2 frameSize);|i\.(?:color|frameUv|frameSize) = [^;\n]+;)\n/gm;
  // ml-chh.20: the vertex stages project through FX_PROJECT, whose default
  // (tests/projection.test.ts) expands to the expression they wrote before:
  // expanded here, each stage hashes as it did
  const withoutFrameInputs = (src: string) => expandProjection(src).replace(FRAME_INPUTS, "");

  it("a layer shader's only new text is the frame's three inputs: one field and one neutral assignment each", () => {
    for (const [k, f] of Object.entries(cases)) {
      const src = f();
      const removed = src.match(FRAME_INPUTS) ?? [];
      // a vertex stage has neither; a prelude the three fields; a fragment shader those and main()'s three assignments
      const expected = !src.includes("struct EffectInput {") ? 0 : src.includes("void main()") ? 6 : 3;
      expect(removed.length, k).toBe(expected);
    }
  });

  it("every extrusion, fill and line shader is byte-identical to the baseline (lines: as re-captured at U4)", () => {
    const now = Object.fromEntries(
      Object.entries(cases).map(([k, f]) => [k, createHash("sha256").update(withoutFrameInputs(f())).digest("hex").slice(0, 16)])
    );
    expect(now).toEqual(BASELINE);
  });
});

describe("CONTRACT_NEUTRALS", () => {
  it("names exactly the scalar inputs", () => {
    expect(Object.keys(CONTRACT_NEUTRALS).sort()).toEqual(CONTRACT_INPUTS.map(([, n]) => n).sort());
  });
});
