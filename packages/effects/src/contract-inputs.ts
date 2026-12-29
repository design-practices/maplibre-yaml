/**
 * @file The effect contract's inputs, as data (runtime part)
 * @module @maplibre-yaml/effects
 *
 * @description
 * Every field of the `EffectInput` struct an effect reads as `i.*`: its
 * GLSL type and name ({@link CONTRACT_INPUTS}), and the value it reads on
 * each kind that is built today when the kind cannot supply it, its
 * neutral value ({@link CONTRACT_NEUTRALS}). `glsl.ts` emits the struct
 * from the list, so the struct cannot drift from it; the TypeScript mirror
 * (`EffectInputDoc` in contract.ts) is pinned to it at compile time.
 *
 * Only what a shader needs lives here, because `glsl.ts` ships in the main
 * entries. Units, frames, per-kind meanings and the kinds that are not
 * built yet are the docs part, `contract-inputs-doc.ts` (its own subpath,
 * reached by no main entry). The neutral values are their own export so
 * they reach a bundle only once a shader assembly reads them.
 *
 * **Neutral values are per kind, and they are today's values** (KTD5): a
 * value that means "nothing here" differs by kind — `edge` reads 0 on walls
 * but 1024 ("far from any edge") on fills and lines — and unifying them
 * would change what an existing effect draws. Where a kind supplies an
 * input as a constant today, that constant is its neutral; where it
 * supplies a live value, the neutral is what an assembly that omits the
 * input reads.
 *
 * @internal
 */

/** The kinds whose `i.*` assembly is built: extrusion walls and roofs, fills, lines, the whole frame (screen passes) and 3D Tiles meshes. @internal */
export const BUILT_KINDS = ["wall", "roof", "fill", "line", "frame", "tiles"] as const;

/** One built kind. @internal */
export type BuiltKind = (typeof BUILT_KINDS)[number];

/** The GLSL type of an `i.*` input. @internal */
export type InputGlslType = "float" | "bool" | "vec2" | "vec3" | "vec4";

/**
 * The struct's fields, `[type, name]` in struct order (`vec2 uv;`) — tuples,
 * not objects, because this list ships in the main entries.
 *
 * @internal
 */
export const CONTRACT_INPUTS = [
  ["vec2", "uv"],
  ["vec2", "faceSize"],
  ["vec3", "normal"],
  ["float", "diffuse"],
  ["float", "height"],
  ["bool", "isRoof"],
  ["vec2", "screen"],
  ["float", "time"],
  ["vec3", "world"],
  ["vec3", "sun"],
  ["float", "lit"],
  ["float", "feature"],
  ["vec3", "camera"],
  ["float", "edge"],
  ["float", "along"],
  ["float", "across"],
  ["float", "width"],
  ["float", "block"],
  ["vec4", "color"],
  ["vec2", "frameUv"],
  ["vec2", "frameSize"],
] as const satisfies readonly (readonly [InputGlslType, string])[];

/**
 * The struct-valued fields, present only for an effect that declares
 * `attributes`: their members are the declared attributes.
 *
 * @internal
 */
export const CONTRACT_STRUCT_INPUTS = [
  ["EffectAttributes", "attr"],
  ["EffectPresence", "has"],
] as const;

/** The name of a scalar (non-struct) input. @internal */
export type ScalarInputName = (typeof CONTRACT_INPUTS)[number][1];

/** The name of every `i.*` input. @internal */
export type EffectInputName = ScalarInputName | (typeof CONTRACT_STRUCT_INPUTS)[number][1];

/**
 * A neutral value: a GLSL literal of the input's type, one for every built
 * kind or one per kind in {@link BUILT_KINDS} order.
 *
 * @internal
 */
export type Neutral = string | readonly [wall: string, roof: string, fill: string, line: string, frame: string, tiles: string];

/**
 * Every scalar input's neutral value: what the shared assembly (`glsl.ts`
 * `assembleFragment`, ml-3mwb.7 U4) writes for every input a kind's
 * descriptor omits. Where a kind supplied one as a constant before that
 * assembly (`glsl.ts` main() with the extrusions and fills vertex stages,
 * `backends/lines/shader.ts`), this is that constant:
 *
 * - `uv` (0.5, 0.5) on roofs and fills; `faceSize` (0, 0) on roofs (the
 *   vertex stage writes (0, a_fh), and the packer writes a_fh 0 on a roof,
 *   vertex-format.ts) and fills; `normal` (0, 0, 1) and `diffuse`
 *   0.9196919 (the two fixed lights on an upward face) on roofs, fills and
 *   lines; `height` 0 on fills and lines;
 * - `isRoof` false on walls, true on roofs, fills and lines;
 * - `screen` (0, 0) when the effect's source never reads `.screen`;
 *   `feature` 0 without a feature table; `time` 0 when not animated;
 * - `edge` 0 on walls, 1024 on fills and lines (and on a roof fragment far
 *   from every true edge: the packer's "not an edge" sentinel);
 * - `along`, `across` and `width` 0 off lines;
 * - on the whole frame (a screen pass, ml-3mwb.7.10) every layer input reads
 *   its flat-kind value (a fill's), and `sun`, `lit` and `camera` their
 *   neutral values: the screen layer uploads no light or camera;
 * - `color`, `frameUv` and `frameSize`, the frame's own inputs, read
 *   (0, 0, 0, 0), (0.5, 0.5) and (1, 1) on every layer kind;
 * - on a 3D Tiles mesh (ml-3mwb.7.17) `uv` and `faceSize` read their
 *   flat-kind values (a tileset's texture coordinates are not the
 *   contract's uv), `edge` 1024 (no edge distances), and `along`,
 *   `across` and `width` 0; `isRoof` is supplied (its neutral, true, is
 *   never read there).
 *
 * @internal
 */
export const CONTRACT_NEUTRALS = {
  uv: "vec2(0.5)",
  faceSize: "vec2(0.0)",
  normal: "vec3(0.0, 0.0, 1.0)",
  diffuse: "0.9196919",
  height: "0.0",
  isRoof: ["false", "true", "true", "true", "true", "true"],
  screen: "vec2(0.0)",
  time: "0.0",
  world: "vec3(0.0)",
  sun: "vec3(0.0, 0.0, 1.0)",
  lit: "1.0",
  feature: "0.0",
  camera: "vec3(0.0)",
  edge: ["0.0", "1024.0", "1024.0", "1024.0", "1024.0", "1024.0"],
  along: "0.0",
  across: "0.0",
  width: "0.0",
  block: "1.0",
  color: "vec4(0.0)",
  frameUv: "vec2(0.5)",
  frameSize: "vec2(1.0)",
} as const satisfies Record<ScalarInputName, Neutral>;

/**
 * What a member of `attr` / `has` reads for a feature without a value (the
 * feature table's zeroed channels and clear presence bit), by the member's
 * GLSL type, on every kind.
 *
 * @internal
 */
export const CONTRACT_STRUCT_NEUTRALS = {
  attr: { float: "0.0", vec4: "vec4(0.0)" },
  has: { bool: "false" },
} as const satisfies Record<(typeof CONTRACT_STRUCT_INPUTS)[number][1], Record<string, string>>;

/** A scalar input's neutral value on one built kind (a GLSL literal of its type). @internal */
export function neutralFor(name: ScalarInputName, kind: BuiltKind): string {
  const neutral: Neutral = CONTRACT_NEUTRALS[name];
  return typeof neutral === "string" ? neutral : neutral[BUILT_KINDS.indexOf(kind)]!;
}
