/**
 * Effects on the mesh (ml-3mwb.7.17 U6, DECISION 5): the shader surgery
 * (src/effect.ts) on three.js's own programs, against the pinned three
 * (tests/peers.test.ts pins the version), with the program the effects
 * package's `tiles` backend really assembles.
 *
 * - every material three.js and 3DTilesRendererJS build for a tile
 *   (standard and physical PBR, KHR_materials_unlit's basic, lambert and
 *   phong) has the chunks the surgery injects at, the variables it reads
 *   (`transformed`, `modelMatrix`, `normal`, `opacity`) and writes its
 *   colour after the last chunk that touches `gl_FragColor`;
 * - the effect's code goes first (three's macros never rewrite it), the
 *   vertex stage writes the varyings it reads, the colour replaces three's
 *   times `opacity`;
 * - the protocol the effects package hands over is the one this package
 *   takes (mirrored types, no import either way);
 * - a missing chunk leaves the material unshaded rather than broken.
 *
 * The browser half — the effect drawing on the fixture tileset, Mercator
 * and the globe, faceted normals, a property hash — is e2e/3d-tiles.spec.ts.
 */
import { describe, expect, it } from "vitest";
import { ShaderChunk, ShaderLib } from "three";
import { FRAGMENT_CHUNK, VERTEX_CHUNK, patchShader, programKey, type TilesEffect } from "../src/effect";
// The effects package's own assembly (a sibling workspace package, read from its source: the
// protocol is mirrored, so neither package depends on the other at run time).
import { assembleTilesFragment, type TilesEffect as EffectsTilesEffect } from "../../effects/src/backends/tiles/impl";

const BODY = "vec4 effect_color(EffectInput i) { return vec4(i.normal * 0.5 + 0.5, 1.0); }";

/** The materials a tile can carry: glTF's PBR (standard, physical), KHR_materials_unlit (basic), and the classic ones. */
const MATERIALS = ["standard", "physical", "basic", "lambert", "phong"] as const;

function effect(fragment = assembleTilesFragment(BODY, [], [], null)): TilesEffect {
  return { key: "probe:1", fragment, uniforms: {}, textures: {}, blend: "opaque", frame: () => true };
}

describe("three's programs have what the surgery needs (r188, DECISION 5)", () => {
  for (const name of MATERIALS) {
    it(`${name}: the two chunks, transformed, modelMatrix, normal and opacity; gl_FragColor last written before ${FRAGMENT_CHUNK}`, () => {
      const lib = (ShaderLib as Record<string, { vertexShader: string; fragmentShader: string }>)[name]!;
      expect(lib.vertexShader).toContain(VERTEX_CHUNK);
      expect(lib.fragmentShader).toContain(FRAGMENT_CHUNK);
      expect(lib.vertexShader).toContain("#include <begin_vertex>");
      expect(ShaderChunk.begin_vertex).toMatch(/vec3 transformed = vec3\( position \);/);
      expect(lib.fragmentShader).toMatch(/uniform float opacity;/);
      // nothing after the dithering chunk but main()'s closing brace: the effect's colour is final
      const tail = lib.fragmentShader.slice(lib.fragmentShader.indexOf(FRAGMENT_CHUNK) + FRAGMENT_CHUNK.length);
      expect(tail.trim()).toBe("}");
      expect(ShaderChunk.dithering_fragment).toContain("gl_FragColor");
    });
  }

  it("project_vertex is where three takes the vertex to the camera (modelViewMatrix): the world position is known there", () => {
    expect(ShaderChunk.project_vertex).toContain("modelViewMatrix");
    expect(ShaderChunk.project_vertex).toContain("transformed");
  });
});

describe("patchShader", () => {
  const lib = ShaderLib.standard;

  it("puts the effect's code first and its colour after three's, times the material's opacity", () => {
    const shader = { vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader };
    const e = effect();
    expect(patchShader(shader, e, { hasNormal: true, hasFeature: false })).toBe(true);
    expect(shader.fragmentShader.startsWith("#define FX_HAS_NORMAL\nuniform float u_fx_on;\n" + e.fragment)).toBe(true);
    expect(shader.fragmentShader).toContain(`${FRAGMENT_CHUNK}\n  if (u_fx_on > 0.5) gl_FragColor = fx_tiles_color() * opacity;\n`);
    // three's own code is all still there, after the effect's
    expect(shader.fragmentShader.indexOf("#include <common>")).toBeGreaterThan(shader.fragmentShader.indexOf("vec4 fx_tiles_color()"));
    // the vertex stage writes what the effect reads
    for (const v of ["fx_v_world", "fx_v_normal", "fx_v_feature"]) {
      expect(shader.vertexShader).toMatch(new RegExp(`out vec3 ${v};|flat out float ${v};`));
      expect(e.fragment).toMatch(new RegExp(`in vec3 ${v};|flat in float ${v};`));
    }
    expect(shader.vertexShader).toContain("fx_v_world = (u_fx_toFixed * modelMatrix * vec4(transformed, 1.0)).xyz;");
    expect(shader.vertexShader.indexOf("fx_v_world =")).toBeGreaterThan(shader.vertexShader.indexOf(VERTEX_CHUNK));
  });

  it("a mesh without normals (Google's) leaves FX_HAS_NORMAL undefined: the effect reads faceted normals", () => {
    const shader = { vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader };
    patchShader(shader, effect(), { hasNormal: false, hasFeature: true });
    expect(shader.fragmentShader).not.toContain("#define FX_HAS_NORMAL");
    expect(shader.fragmentShader.startsWith("#define FX_FEATURE\n")).toBe(true);
    expect(shader.fragmentShader).toContain("normalize(cross(dFdx(fx_v_world), dFdy(fx_v_world)))");
    expect(shader.vertexShader).toContain("in float fx_feature;");
  });

  it("a program without the chunks is left as it is (the material draws unshaded)", () => {
    const shader = { vertexShader: "void main() {}", fragmentShader: "void main() {}" };
    expect(patchShader(shader, effect(), { hasNormal: true, hasFeature: false })).toBe(false);
    expect(shader).toEqual({ vertexShader: "void main() {}", fragmentShader: "void main() {}" });
  });

  it("the program key follows the effect and what the mesh gives it", () => {
    const e = effect();
    expect(programKey(null, { hasNormal: true, hasFeature: false })).toBe("fx:none");
    expect(programKey(e, { hasNormal: true, hasFeature: false })).not.toBe(programKey(e, { hasNormal: false, hasFeature: false }));
    expect(programKey(e, { hasNormal: true, hasFeature: true })).not.toBe(programKey(e, { hasNormal: true, hasFeature: false }));
  });
});

describe("the protocol", () => {
  it("what the effects package hands over is what this package takes", () => {
    // compile-time: assigning one to the other type-checks (vitest's esbuild strips types, so
    // this is checked by reading: both declare key, fragment, uniforms, textures, blend, feature?, frame)
    const handed: EffectsTilesEffect = { key: "k", fragment: "", uniforms: {}, textures: {}, blend: "additive", frame: () => true };
    const taken: TilesEffect = handed;
    expect(Object.keys(taken).sort()).toEqual(["blend", "fragment", "frame", "key", "textures", "uniforms"]);
  });
});
