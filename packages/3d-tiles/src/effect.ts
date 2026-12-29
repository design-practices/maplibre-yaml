// @file Effects on the mesh: the shader surgery on three.js's own materials (ml-3mwb.7.17 U6, DECISION 5)
// @module @maplibre-yaml/3d-tiles/effect
//
// @description
// An `effect:` on a `3d-tiles` layer reaches @maplibre-yaml/effects by
// layer id, as any layer's does; its `tiles` backend finds this package's
// custom layer under that id (`layerType: "3d-tiles"`), assembles the
// effect's GLSL against the contract's `i.*` and hands it over with
// `setEffect` (the protocol below, mirrored from the effects package's
// `backends/tiles/impl.ts`; neither package imports the other). The scene
// applies it to every tile material three.js and 3DTilesRendererJS built —
// PBR, textures and all, so the un-effected look stays three's — through
// `onBeforeCompile`, at three's own shader chunks:
//
// - vertex, before three's code: the varyings the effect reads
//   (`fx_v_world`, `fx_v_normal`, `fx_v_feature`) and the uniform that
//   takes a vertex to the effect's anchor frame (`u_fx_toFixed`); after
//   `#include <project_vertex>`: the vertex's position and normal in that
//   frame (metres east, north and up of the tileset's centre) and its
//   feature's hash (`fx_feature`, an attribute this package writes when the
//   effect reads `i.feature`);
// - fragment, before three's code: the effect's code (the struct, helpers,
//   its source and `fx_tiles_color()`); after `#include
//   <dithering_fragment>`: the effect's colour replaces three's, times the
//   material's `opacity` (`3d-tiles-opacity`).
//
// The effect's code goes before three's, so three's macros (`PI`,
// `saturate`, …) never rewrite it. Those chunk names are three's internals:
// the peer range admits one three minor and `tests/peers.test.ts` pins the
// chunks this surgery needs (DECISION 5). Toggling is a uniform
// (`u_fx_on`, the effect's `frame()`); a new effect is a recompile
// (`customProgramCacheKey`).
//
// This module imports nothing (three included): the scene passes it three's
// shader objects.
// (Line comments: this header stays out of the published declarations.)

/** A uniform as three.js reads one. */
export interface TilesUniform {
  value: unknown;
}

/** How the effect's premultiplied colour combines with the frame (the effects contract's `blend`). */
export type TilesBlend = "opaque" | "alpha" | "additive";

/** Decoded pixels the effect samples (the effects package's resolved `TextureSource`). */
export type TilesTextureSource =
  | ImageBitmap
  | HTMLImageElement
  | HTMLCanvasElement
  | ImageData
  | { width: number; height: number; data: Uint8Array | Uint8ClampedArray };

/**
 * The effect, assembled for a 3D Tiles mesh by @maplibre-yaml/effects'
 * `tiles` backend (its `TilesEffect`, mirrored).
 */
export interface TilesEffect {
  /** The program's identity: a new key recompiles the materials. */
  key: string;
  /** GLSL for the start of the fragment shader, defining `vec4 fx_tiles_color()`. */
  fragment: string;
  /** The value uniforms, updated in place by `frame()`. */
  uniforms: Record<string, TilesUniform>;
  /** The samplers, decoded. */
  textures: Record<string, TilesTextureSource>;
  blend: TilesBlend;
  /** When the effect reads `i.feature`: a feature's hash from its properties (else its id). */
  feature?: (properties: Record<string, unknown> | null | undefined, id: number) => number;
  /** Before each frame, with MapLibre's render arguments; false while the effect is suspended (the mesh draws unshaded). */
  frame(renderArgs?: unknown): boolean;
}

/** What a material's first mesh tells the surgery. */
export interface MeshInfo {
  /** The geometry has a `normal` attribute (Google's tiles have none: faceted normals). */
  hasNormal: boolean;
  /** The geometry carries the per-vertex feature hash (`fx_feature`). */
  hasFeature: boolean;
}

/** The program key: the effect, and what the mesh gives it. */
export function programKey(effect: TilesEffect | null, info: MeshInfo): string {
  return effect ? `fx:${effect.key}|n${+info.hasNormal}|f${+info.hasFeature}` : "fx:none";
}

const VERTEX_HEADER = `uniform mat4 u_fx_toFixed;
out vec3 fx_v_world;
out vec3 fx_v_normal;
flat out float fx_v_feature;
#ifdef FX_FEATURE
in float fx_feature;
#endif
`;

const VERTEX_BODY = `
  fx_v_world = (u_fx_toFixed * modelMatrix * vec4(transformed, 1.0)).xyz;
#ifdef FX_HAS_NORMAL
  fx_v_normal = normalize(mat3(u_fx_toFixed) * mat3(modelMatrix) * normal);
#else
  fx_v_normal = vec3(0.0, 0.0, 1.0);
#endif
#ifdef FX_FEATURE
  fx_v_feature = fx_feature;
#else
  fx_v_feature = 0.0;
#endif
`;

const FRAGMENT_TAIL = `
  if (u_fx_on > 0.5) gl_FragColor = fx_tiles_color() * opacity;
`;

/** The chunks the surgery injects at (three's internals; pinned by tests/peers.test.ts). */
export const VERTEX_CHUNK = "#include <project_vertex>";
export const FRAGMENT_CHUNK = "#include <dithering_fragment>";

/**
 * Put `effect` into three's shader sources (`onBeforeCompile`'s shader).
 * Returns false (sources untouched) when a chunk the surgery needs is
 * missing: the material then draws unshaded.
 */
export function patchShader(shader: { vertexShader: string; fragmentShader: string }, effect: TilesEffect, info: MeshInfo): boolean {
  if (!shader.vertexShader.includes(VERTEX_CHUNK) || !shader.fragmentShader.includes(FRAGMENT_CHUNK)) return false;
  const defines = `${info.hasNormal ? "#define FX_HAS_NORMAL\n" : ""}${info.hasFeature ? "#define FX_FEATURE\n" : ""}`;
  shader.vertexShader = defines + VERTEX_HEADER + shader.vertexShader.replace(VERTEX_CHUNK, `${VERTEX_CHUNK}${VERTEX_BODY}`);
  shader.fragmentShader =
    `${defines}uniform float u_fx_on;\n${effect.fragment}\n#line 1\n` +
    shader.fragmentShader.replace(FRAGMENT_CHUNK, `${FRAGMENT_CHUNK}${FRAGMENT_TAIL}`);
  return true;
}
