/**
 * @file Shader assembly — the library half of every effect's GLSL
 * @module @maplibre-yaml/effects
 *
 * @description
 * An effect supplies only `vec4 effect_color(EffectInput i)`. This module
 * wraps it: the vertex stage (shared by every effect on the extrusions
 * backend), the `EffectInput` struct, the `fx_*` helpers, the uniform and
 * sampler declarations inferred from the effect's `uniforms()`/`textures()`,
 * and `main()`. The effect's source is appended last under `#line 1`, so a
 * compile error's line number points into the author's own string.
 */

import type { UniformValue } from "./contract";
import { TABLE_WIDTH, type AttributeLayout, type AttributeSlot } from "./backends/shared/feature-table";
import {
  CONTRACT_INPUTS,
  CONTRACT_STRUCT_INPUTS,
  neutralFor,
  type BuiltKind,
  type ScalarInputName,
} from "./contract-inputs";

/** GLSL type of an inferred uniform. @experimental */
export type UniformType = "float" | "bool" | "vec2" | "vec3" | "vec4";

/** A uniform after inference: its GLSL type and the numbers to upload. @experimental */
export interface ResolvedUniform {
  name: string;
  type: UniformType;
  value: number[];
  /** Array length, for a list of colors (`uniform vec3 name[length]`). */
  length?: number;
}

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RESERVED = /^(gl_|fx_|u_fx_)/;

/**
 * GLSL ES 3.00's keywords and reserved words (spec §3.8): a uniform, sampler
 * or attribute with one of these names fails to compile, so it is refused
 * by name instead. The type families are patterns; the rest are listed.
 */
const GLSL_RESERVED = new RegExp(
  "^(?:[ibuhdf]?vec[234]|mat[234](?:x[234])?|[iu]?image(?:[123]D|Cube|Buffer|[12]DArray)|" +
    "[iu]?sampler(?:[123]D|Cube|2DRect|Buffer|2DMS|[12]DArray|2DMSArray)|sampler(?:[12]D|Cube|2DRect|[12]DArray)Shadow|" +
    "sampler3DRect|const|uniform|layout|centroid|flat|smooth|break|continue|do|for|while|switch|case|default|" +
    "if|else|in|out|inout|float|int|void|bool|true|false|invariant|discard|return|uint|lowp|mediump|highp|" +
    "precision|struct|attribute|varying|coherent|volatile|restrict|readonly|writeonly|resource|atomic_uint|" +
    "noperspective|patch|sample|subroutine|common|partition|active|asm|class|union|enum|typedef|template|this|" +
    "goto|inline|noinline|public|static|extern|external|interface|long|short|double|half|fixed|unsigned|superp|" +
    "input|output|filter|sizeof|cast|namespace|using)$|__"
);

/** `#rgb` / `#rrggbb` → 0–1 RGB, or null. @experimental */
export function parseHexColor(value: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (!m) return null;
  let hex = m[1]!;
  if (hex.length === 3) hex = hex.replace(/./g, (c) => c + c);
  const n = parseInt(hex, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Check a uniform/sampler name an effect chose. */
export function checkUniformName(effect: string, name: string): void {
  if (!NAME.test(name)) {
    throw new Error(`[effects] ${effect}: "${name}" is not a valid GLSL identifier.`);
  }
  if (RESERVED.test(name)) {
    throw new Error(
      `[effects] ${effect}: "${name}" uses a reserved prefix (gl_, fx_, u_fx_ belong to the library).`
    );
  }
  if (GLSL_RESERVED.test(name)) {
    throw new Error(
      `[effects] ${effect}: "${name}" is a reserved word in GLSL ES 3.00 (names containing "__" are too); ` +
        "the shader would not compile — choose another name."
    );
  }
}

/** The most colors a list uniform takes (a vec3 array uses one uniform vector per entry). */
export const UNIFORM_LIST_MAX = 64;

/** Infer one uniform's GLSL type from its value. @experimental */
export function resolveUniform(effect: string, name: string, value: UniformValue): ResolvedUniform {
  checkUniformName(effect, name);
  if (typeof value === "number") return { name, type: "float", value: [value] };
  if (typeof value === "boolean") return { name, type: "bool", value: [value ? 1 : 0] };
  if (typeof value === "string") {
    const rgb = parseHexColor(value);
    if (!rgb) {
      throw new Error(
        `[effects] ${effect}: uniform "${name}" is the string ${JSON.stringify(value)}; ` +
          "only hex colors (#rgb, #rrggbb) convert to a uniform."
      );
    }
    return { name, type: "vec3", value: rgb };
  }
  if (Array.isArray(value) && value.length >= 2 && value.length <= 4 && value.every((v) => typeof v === "number")) {
    return { name, type: `vec${value.length}` as UniformType, value: [...(value as readonly number[])] };
  }
  if (Array.isArray(value) && value.length >= 1 && value.every((v) => typeof v === "string")) {
    if (value.length > UNIFORM_LIST_MAX) {
      throw new Error(
        `[effects] ${effect}: uniform "${name}" lists ${value.length} colors; ` +
          `a list uniform takes at most ${UNIFORM_LIST_MAX} colors.`
      );
    }
    const colors = (value as readonly string[]).map(parseHexColor);
    const bad = colors.indexOf(null);
    if (bad >= 0) {
      throw new Error(
        `[effects] ${effect}: uniform "${name}" entry ${bad} is ${JSON.stringify(value[bad])}; ` +
          "a list uniform takes hex colors (#rgb, #rrggbb)."
      );
    }
    return { name, type: "vec3", value: colors.flatMap((c) => c!), length: colors.length };
  }
  throw new Error(
    `[effects] ${effect}: uniform "${name}" has an unsupported value ${JSON.stringify(value)} ` +
      "(use a number, boolean, hex color, a 2–4 number array, or a list of hex colors)."
  );
}

/**
 * How many feature-table texels per row an effect's shaders fetch: 0 when
 * the fragment never reads `i.feature`, `i.attr` or `i.has` (the vertex
 * stage then skips the fetch), else the layout's row width.
 *
 * @experimental
 */
export function tableTexels(fragment: string, layout?: AttributeLayout | null): number {
  if (layout && layout.slots.length) return layout.texels;
  return /\.(feature|attr|has)\b/.test(fragment) ? 1 : 0;
}

/**
 * A vertex stage's feature-table fetch (every backend with a table): the
 * `a_fidx` attribute at `location` and the `u_fx_table` sampler
 * (`inputs`), one flat varying per texel (`outputs`), and the statements
 * that fetch the vertex's row into them (`body`). Empty with 0 texels.
 *
 * @internal
 */
export function tableFetch(texels: number, location: number): { inputs: string; outputs: string; body: string } {
  if (!texels) return { inputs: "", outputs: "", body: "" };
  const k = Array.from({ length: texels }, (_, i) => i);
  return {
    inputs: `layout(location = ${location}) in uint a_fidx;\nuniform highp sampler2D u_fx_table;\n`,
    outputs: k.map((i) => `flat out vec4 fx_v_t${i};`).join("\n"),
    body:
      `  int fx_row = int(a_fidx) * ${texels};\n` +
      k
        .map(
          (i) =>
            `  fx_v_t${i} = texelFetch(u_fx_table, ivec2((fx_row + ${i}) % ${TABLE_WIDTH}, (fx_row + ${i}) / ${TABLE_WIDTH}), 0);\n`
        )
        .join(""),
  };
}

/**
 * The shared vertex stage.
 *
 * Attributes (packed, 24 bytes — see backends/extrusions/vertex-format.ts):
 * `a_posz` = (x, y) tile position × posScale and this vertex's height at the
 * tile's zoom and zoom + 1 (metres × 16), all uint16 — heights evaluated
 * from the static layer's own expressions, MapLibre's composite-expression
 * scheme; `a_uv` = (u along the whole wall, v up the wall), or on a roof two
 * of its edge distances ÷ 1024 m; `a_fh` = the face height at zoom and
 * zoom + 1; `a_nrm` = the outward normal, (0, 0) marking a roof; `a_facew`
 * = the whole wall's length in metres, or a roof's third edge distance;
 * `a_fidx` = the feature's row in the tile's feature table.
 *
 * With `texels` > 0 the stage fetches the feature's row from the table
 * (`u_fx_table`, RGBA32F, {@link TABLE_WIDTH} texels per texture row) and
 * hands it to the fragment as flat varyings.
 *
 * @experimental
 */
export function buildVertexShader(texels = 0): string {
  const { inputs, outputs: fetch, body } = tableFetch(texels, 5);
  return `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec4 a_posz;
layout(location = 1) in vec2 a_uv;
layout(location = 2) in vec2 a_fh;
layout(location = 3) in vec2 a_nrm;
layout(location = 4) in float a_facew;
${inputs}uniform mat4 u_fx_matrix;   // tile units (x, y) + metres (z) -> clip
uniform float u_fx_unit;    // tile units per position unit (1 / posScale)
uniform float u_fx_zt;      // zoom interpolation factor between the two heights
uniform float u_fx_zex;     // heightScale
uniform float u_fx_mpu;     // metres per tile unit
uniform vec2 u_fx_origin;   // tile's north-west corner, metres from the anchor (x east, y north)
invariant gl_Position;      // the depth prepass and the colour pass must agree exactly
out vec2 fx_v_uv;
out vec2 fx_v_face;
out vec3 fx_v_normal;
out float fx_v_diffuse;
out vec3 fx_v_world;
out float fx_v_roof;
out vec3 fx_v_edge;
${fetch}
// Tangram crosshatch's lights, fixed in a north-up world frame: a
// directional light (-0.2, -0.7, 0.5) and a point light south of and above
// the scene (0, -1, 1), both pre-normalized.
const vec3 FX_LD = vec3(-0.2264554, -0.7925939, 0.5661385);
const vec3 FX_LP = vec3(0.0, -0.7071068, 0.7071068);
void main() {
  vec2 pos = a_posz.xy * u_fx_unit;
  float z = mix(a_posz.z, a_posz.w, u_fx_zt) * (0.0625 * u_fx_zex);
  bool roof = a_nrm.x == 0.0 && a_nrm.y == 0.0;
  vec3 n = roof ? vec3(0.0, 0.0, 1.0) : vec3(normalize(a_nrm), 0.0);
  fx_v_normal = n;
  fx_v_diffuse = max(0.0, dot(n, FX_LD)) + 0.5 * max(0.0, dot(n, FX_LP));
  fx_v_uv = roof ? vec2(0.5) : a_uv;
  fx_v_face = vec2(roof ? 0.0 : a_facew, mix(a_fh.x, a_fh.y, u_fx_zt) * u_fx_zex);
  fx_v_roof = roof ? 1.0 : 0.0;
  // roofs: distances to the triangle's three edge lines, metres (walls: 0)
  fx_v_edge = roof ? vec3(a_uv * 1024.0, a_facew) : vec3(0.0);
  fx_v_world = vec3(u_fx_origin + vec2(pos.x, -pos.y) * u_fx_mpu, z);
${body}  gl_Position = u_fx_matrix * vec4(pos, z, 1.0);
}`;
}

/**
 * The shared vertex stage of an effect that reads no feature table
 * ({@link buildVertexShader} with 0 texels).
 *
 * @experimental
 */
export const VERTEX_SHADER = buildVertexShader(0);

/**
 * The depth prepass's vertex stage: one 8-byte attribute. Its
 * `gl_Position` is computed by exactly the same expressions as
 * {@link VERTEX_SHADER}'s, and both are `invariant`, so the colour pass's
 * depth test (LEQUAL) passes only the front-most fragment.
 *
 * @experimental
 */
export const DEPTH_VERTEX_SHADER = `#version 300 es
precision highp float;
layout(location = 0) in vec4 a_posz;
uniform mat4 u_fx_matrix;
uniform float u_fx_unit;
uniform float u_fx_zt;
uniform float u_fx_zex;
invariant gl_Position;
void main() {
  vec2 pos = a_posz.xy * u_fx_unit;
  float z = mix(a_posz.z, a_posz.w, u_fx_zt) * (0.0625 * u_fx_zex);
  gl_Position = u_fx_matrix * vec4(pos, z, 1.0);
}`;

/** Depth-only fragment stage for the prepass. */
export const DEPTH_FRAGMENT_SHADER = `#version 300 es
precision highp float;
out vec4 fx_fragColor;
void main() { fx_fragColor = vec4(0.0); }`;

const GLSL_TYPE: Record<AttributeSlot["type"], string> = { number: "float", category: "float", color: "vec4" };

/** The `EffectAttributes`/`EffectPresence` structs for a layout ('' without attributes). */
function attributeStructs(layout?: AttributeLayout | null): string {
  if (!layout || layout.slots.length === 0) return "";
  const attr = layout.slots.map((a) => `  ${GLSL_TYPE[a.type]} ${a.name};`).join("\n");
  const has = layout.slots.map((a) => `  bool ${a.name};`).join("\n");
  return `struct EffectAttributes {\n${attr}\n};\nstruct EffectPresence {\n${has}\n};\n`;
}

/** The struct's fields, one line each, from the contract's data (contract-inputs.ts). */
const field = ([type, name]: readonly [string, string]) => `  ${type} ${name};\n`;
const INPUT_FIELDS = CONTRACT_INPUTS.map(field).join("");
/** `attr` and `has`: only in the struct of a layout that declares attributes. */
const STRUCT_FIELDS = CONTRACT_STRUCT_INPUTS.map(field).join("");

/**
 * The `EffectInput` struct (with the `EffectAttributes` and `EffectPresence`
 * structs of a layout that declares attributes) and the `fx_*` helpers.
 *
 * @experimental
 */
export function fragmentPrelude(layout?: AttributeLayout | null): string {
  const attrs = !!layout && layout.slots.length > 0;
  return `${attributeStructs(layout)}struct EffectInput {
${INPUT_FIELDS}${attrs ? STRUCT_FIELDS : ""}};

float fx_hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

// Smooth value noise in [0, 1].
float fx_noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(fx_hash(i), fx_hash(i + vec2(1.0, 0.0)), u.x),
             mix(fx_hash(i + vec2(0.0, 1.0)), fx_hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

float fx_tonal_cell(sampler2D atlas, float b, vec2 st, vec2 dx, vec2 dy) {
  vec2 p = fract(vec2(floor(b * 9.0) / 3.0, floor(b * 3.0) / 3.0) + st);
  return textureGrad(atlas, vec2(p.x, 1.0 - p.y), dx, dy).a;
}

// Tonal lookup in a 3x3 atlas of 9 ink densities (Tangram's hatch atlas):
// the ink coverage (0 = paper, 1 = ink) for a brightness in [0, 1], blended
// between the two nearest tones. The mip level follows the MINOR derivative
// axis, so strokes on long thin faces don't smear (cheap anti-aliasing;
// hardware anisotropy costs ~3x in software GL).
float fx_tonal(sampler2D atlas, vec2 uv, float brightness) {
  vec2 st = fract(uv) / 3.0;
  vec2 dx = dFdx(uv / 3.0), dy = dFdy(uv / 3.0);
  float lx = length(dx), ly = length(dy);
  float k = min(lx, ly) / max(max(lx, ly), 1e-8);
  dx *= k; dy *= k;
  brightness = clamp(brightness, 0.0, 0.9999999);
  float lower = clamp(brightness - 0.111111111, 0.0, 1.0);
  return mix(fx_tonal_cell(atlas, brightness, st, dx, dy),
             fx_tonal_cell(atlas, lower, st, dx, dy),
             1.0 - fract(brightness * 9.0));
}

// Distance in pixels to the nearest face edge: left, right and top always;
// the bottom edge too when \`bottom\` is true.
float fx_edge_px(vec2 uv, bool bottom) {
  vec2 fw = max(fwidth(uv), vec2(1e-5));
  float d = min(min(uv.x, 1.0 - uv.x) / fw.x, (1.0 - uv.y) / fw.y);
  return bottom ? min(d, uv.y / fw.y) : d;
}

// Anti-aliased face outline of about \`widthPx\` pixels (1 = on the line).
float fx_outline(vec2 uv, float widthPx) {
  return 1.0 - smoothstep(widthPx - 0.4, widthPx + 0.4, fx_edge_px(uv, false));
}
`;
}

/**
 * The `EffectInput` struct and the `fx_*` helpers, available to every
 * effect's fragment (for an effect without attributes).
 *
 * @experimental
 */
export const FRAGMENT_PRELUDE = fragmentPrelude(null);

/** `uniform <type> <name>;`, or `uniform vec3 <name>[n];` for a color list. @experimental */
export function uniformDeclaration(u: ResolvedUniform): string {
  return `uniform ${u.type} ${u.name}${u.length !== undefined ? `[${u.length}]` : ""};`;
}

/**
 * What one kind of geometry brings to the shared fragment assembly
 * ({@link assembleFragment}, ml-3mwb.7 U4, KTD2): the varyings its vertex
 * stage writes, its own uniforms, the statements `main()` runs before `i`
 * is built, a GLSL expression for each input it supplies, and the
 * statements after `effect_color`. Every input it does not supply reads the
 * kind's neutral value (contract-inputs.ts), so an input a kind lacks is
 * neutral by construction (R3).
 *
 * @internal
 */
export interface FragmentKind {
  /**
   * The built kinds this assembly draws. An input the kind omits reads the
   * first one's neutral value; the kinds agree on every omitted input (a
   * unit test checks it).
   */
  kinds: readonly BuiltKind[];
  /** The `in` declarations of its varyings, one per line (no trailing newline). */
  varyings: string;
  /** Its uniforms beyond the frame's (`u_fx_time`, `u_fx_sun`, `u_fx_camera`, `u_fx_block`), each line ending in a newline. */
  uniforms?: string;
  /** Its helper functions, after the `EffectInput` struct and the `fx_*` helpers, each line ending in a newline. */
  prelude?: string;
  /** Statements before `i` is built, each line ending in a newline. */
  preamble?: string;
  /** A GLSL expression for each input the kind supplies beyond the frame's. */
  inputs: Partial<Record<ScalarInputName, string>>;
  /** Statements after `fx_fragColor = effect_color(i);`, each line ending in a newline. */
  epilogue?: string;
}

/**
 * Extrusion walls and roofs, and fills (a fill is a roof at height 0): one
 * assembly whose vertex stages (the extrusions stage above, the fills stage
 * in backends/fills/impl.ts) write the same varyings — on a fill, each
 * input's fill neutral value as a constant.
 *
 * @internal
 */
export const SURFACE_FRAGMENT: FragmentKind = {
  kinds: ["wall", "roof", "fill"],
  varyings: `in vec2 fx_v_uv;
in vec2 fx_v_face;
in vec3 fx_v_normal;
in float fx_v_diffuse;
in vec3 fx_v_world;
in float fx_v_roof;
in vec3 fx_v_edge;`,
  inputs: {
    uv: "fx_v_uv",
    faceSize: "fx_v_face",
    normal: "fx_v_normal",
    diffuse: "fx_v_diffuse",
    height: "fx_v_world.z",
    isRoof: "fx_v_roof > 0.5",
    world: "fx_v_world",
    lit: "max(dot(fx_v_normal, u_fx_sun), 0.0)",
    // a roof's distance to its nearest true edge; a wall reads its neutral value
    edge: `fx_v_roof > 0.5 ? min(min(fx_v_edge.x, fx_v_edge.y), fx_v_edge.z) : ${neutralFor("edge", "wall")}`,
  },
};

/**
 * Assemble an effect's fragment shader for one kind of geometry: the kind's
 * varyings, the feature table's flat varyings (`texels`), the frame's
 * uniforms and the kind's, the effect's uniforms and samplers, the
 * `EffectInput` prelude, and `main()` — the kind's preamble, then every
 * `i.*` input assigned exactly once in struct order (the frame's inputs, the
 * kind's, and the neutral value of each the kind omits), the attributes,
 * `effect_color`, and the kind's epilogue. The effect's source follows
 * under `#line 1`.
 *
 * The frame's inputs are the same on every kind: `time`, `sun`, `camera`
 * and `block` from their uniforms; `screen` the fragment's position only
 * when the effect's source reads `.screen` (under ANGLE gl_FragCoord can
 * cost the early depth test, so the depth prepass stops saving shading);
 * `feature` the feature table's first channel when the shader has a table.
 *
 * @internal
 */
export function assembleFragment(
  kind: FragmentKind,
  fragment: string,
  uniforms: ResolvedUniform[],
  samplers: string[],
  layout: AttributeLayout | null | undefined,
  texels: number
): string {
  const flats = Array.from({ length: texels }, (_, k) => `flat in vec4 fx_v_t${k};`).join("\n");
  const comp = "xyzw";
  const attrs = (layout?.slots ?? [])
    .map((a) => {
      const texel = `fx_v_t${1 + (a.channel >> 2)}`;
      const value = a.size === 4 ? texel : `${texel}.${comp[a.channel & 3]}`;
      return `  i.attr.${a.name} = ${value};\n  i.has.${a.name} = (fx_presence & ${1 << a.bit}) != 0;`;
    })
    .join("\n");
  const decls = [...uniforms.map(uniformDeclaration), ...samplers.map((s) => `uniform sampler2D ${s};`)].join("\n");
  const supplied: Partial<Record<ScalarInputName, string>> = {
    screen: /\.screen\b/.test(fragment) ? "gl_FragCoord.xy" : undefined,
    time: "u_fx_time",
    sun: "u_fx_sun",
    feature: texels ? "fx_v_t0.x" : undefined,
    camera: "u_fx_camera",
    block: "max(u_fx_block, 1.0)",
    ...kind.inputs,
  };
  const inputs = CONTRACT_INPUTS.map(([, name]) => `  i.${name} = ${supplied[name] ?? neutralFor(name, kind.kinds[0]!)};\n`).join("");
  return `#version 300 es
precision highp float;
precision highp int;
${kind.varyings}
${flats}
uniform float u_fx_time;
uniform vec3 u_fx_sun;
uniform vec3 u_fx_camera;
uniform float u_fx_block;
${kind.uniforms ?? ""}${decls}
${fragmentPrelude(layout)}${kind.prelude ?? ""}
out vec4 fx_fragColor;
vec4 effect_color(EffectInput i);
void main() {
${kind.preamble ?? ""}  EffectInput i;
${inputs}${attrs ? `  int fx_presence = int(fx_v_t0.y);\n${attrs}\n` : ""}  fx_fragColor = effect_color(i);
${kind.epilogue ?? ""}}
#line 1
${fragment}
`;
}

/**
 * Assemble an effect's full fragment shader on an extrusion or a fill (the
 * surface assembly: {@link assembleFragment}).
 *
 * @experimental
 */
export function buildFragmentShader(
  fragment: string,
  uniforms: ResolvedUniform[],
  samplers: string[],
  layout?: AttributeLayout | null
): string {
  return assembleFragment(SURFACE_FRAGMENT, fragment, uniforms, samplers, layout, tableTexels(fragment, layout));
}
