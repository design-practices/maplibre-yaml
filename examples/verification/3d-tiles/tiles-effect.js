// The effect contract on a 3D Tiles mesh (ml-u5np spike, the "tiles" kind of
// packages/effects/src/contract-inputs-doc.ts): one effect body — the same
// `vec4 effect_color(EffectInput i)` a fill-extrusion runs — assembled into
// a three.js material through onBeforeCompile, with every `i.*` the mesh
// can supply written from it and the rest at the kind's neutral value.
//
// The struct and the fx_* helpers come from @maplibre-yaml/effects itself
// (FRAGMENT_PRELUDE), so the body compiles exactly as it does on an
// extrusion. What each input reads here (the "tiles" column):
//
//   uv        neutral (0.5, 0.5): a tileset's texture coordinates are not the contract's uv
//   faceSize  neutral (0, 0)
//   normal    the mesh normal in east/north/up (vertex normals; a mesh without them —
//             Google's photorealistic tiles are unlit and carry none — reads the
//             faceted normal from screen derivatives of world)
//   diffuse   the two fixed Tangram lights on that normal
//   height    world.z: metres above MapLibre's ground plane (the page's `ground`)
//   isRoof    normal.z > 0.7 (the surface faces up)
//   screen    gl_FragCoord.xy when the body reads .screen
//   time      seconds since the layer was created
//   world     metres from the effect's anchor (the tileset's centre, fixed), x east, y north, z up
//   sun       the map's light (map.getLight(), as effects' light.ts reads it)
//   lit       max(dot(normal, sun), 0)
//   feature   a hash of the batch id / _FEATURE_ID_0 where the tile has one, else 0
//             (per tile: NOT stable across tiles or LODs — the plan must hash a
//             stable property, as promoteId does for vector features)
//   camera    the camera, in world's frame
//   edge      neutral 1024 (far from any edge)
//   along, across, width  neutral 0 (lines only)
//   block 1, color vec4(0), frameUv 0.5, frameSize 1 (frame-only inputs)
//   attr / has  not declared (a tileset's features are not bound by style expressions)

/** The effect's own uniforms (resolved like effects' glsl.ts resolveUniform) as three.js uniform objects. */
export function effectUniformValues(def, params, THREE) {
  const out = {};
  const raw = def.uniforms ? def.uniforms(params) : {};
  for (const [name, v] of Object.entries(raw)) {
    const r = window.__fx.resolveUniform(def.type, name, v);
    const val =
      r.type === "float" || r.type === "bool" ? r.value[0]
      : r.type === "vec2" ? new THREE.Vector2(...r.value)
      : r.type === "vec3" ? new THREE.Vector3(...r.value)
      : new THREE.Vector4(...r.value);
    out[name] = { value: val, fxType: r.type === "bool" ? "bool" : r.type };
  }
  // textures (tonal-hatch's atlas): the page loads them into window.__fxTextures by name
  const tex = def.textures ? def.textures(params) : {};
  for (const [name, image] of Object.entries(tex)) {
    out[name] = { value: window.__fxTextures?.[image] ?? null, fxType: "sampler2D" };
  }
  return out;
}

/** The fragment header (declarations, prelude, the effect body) and the main() tail. */
export function buildTilesFragment(def, params, uniforms, { hasNormal }) {
  const decls = Object.entries(uniforms).map(([n, u]) => `uniform ${u.fxType} ${n};`).join("\n");
  const src = def.fragment;
  const header = `
in vec3 fx_v_world;
in vec3 fx_v_normal;
flat in float fx_v_fid;
uniform float u_fx_on;
uniform float u_fx_time;
uniform vec3 u_fx_sun;
uniform vec3 u_fx_camera;
${decls}
${window.__fx.FRAGMENT_PRELUDE}
vec4 effect_color(EffectInput i);
#line 1
${src}
`;
  const normal = hasNormal
    ? "normalize(fx_v_normal) * (gl_FrontFacing ? 1.0 : -1.0)"
    : "normalize(cross(dFdx(fx_v_world), dFdy(fx_v_world)))";
  const body = `
  if (u_fx_on > 0.5) {
    vec3 fx_n = ${normal};
    const vec3 FX_LD = vec3(-0.2264554, -0.7925939, 0.5661385);
    const vec3 FX_LP = vec3(0.0, -0.7071068, 0.7071068);
    EffectInput i;
    i.uv = vec2(0.5);
    i.faceSize = vec2(0.0);
    i.normal = fx_n;
    i.diffuse = max(0.0, dot(fx_n, FX_LD)) + 0.5 * max(0.0, dot(fx_n, FX_LP));
    i.height = fx_v_world.z;
    i.isRoof = fx_n.z > 0.7;
    i.screen = ${/\.screen\b/.test(src) ? "gl_FragCoord.xy" : "vec2(0.0)"};
    i.time = u_fx_time;
    i.world = fx_v_world;
    i.sun = u_fx_sun;
    i.lit = max(dot(fx_n, u_fx_sun), 0.0);
    i.feature = fx_v_fid < 0.0 ? 0.0 : fx_hash(vec2(floor(fx_v_fid + 0.5), 17.0));
    i.camera = u_fx_camera;
    i.edge = 1024.0;
    i.along = 0.0;
    i.across = 0.0;
    i.width = 0.0;
    i.block = 1.0;
    i.color = vec4(0.0);
    i.frameUv = vec2(0.5);
    i.frameSize = vec2(1.0);
    gl_FragColor = effect_color(i);
  }`;
  return { header, body };
}

/** Spike-only probe effects: one input each, to see what the mesh supplies. */
export const PROBES = {
  "lit-probe": `vec4 effect_color(EffectInput i) { return vec4(vec3(0.15 + 0.85 * i.lit), 1.0); }`,
  "normal-probe": `vec4 effect_color(EffectInput i) { return vec4(i.normal * 0.5 + 0.5, 1.0); }`,
  "feature-probe": `vec4 effect_color(EffectInput i) {
  vec3 c = 0.5 + 0.5 * cos(6.2831853 * (i.feature + vec3(0.0, 0.33, 0.67)));
  return vec4(c * (0.45 + 0.55 * i.lit), 1.0);
}`,
  "height-probe": `vec4 effect_color(EffectInput i) {
  float t = clamp(i.height / 200.0, 0.0, 1.0);
  float band = step(0.5, fract(i.height / 10.0));
  return vec4(mix(vec3(0.1, 0.2, 0.5), vec3(1.0, 0.85, 0.3), t) * (0.8 + 0.2 * band) * (0.4 + 0.6 * i.lit), 1.0);
}`,
};
