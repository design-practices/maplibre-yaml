// The 3DTilesRendererJS route (ml-u5np spike): OGC 3D Tiles in a MapLibre
// custom layer that shares MapLibre's WebGL context and depth buffer.
//
// This module is what a lazy `3d-tiles` chunk would hold: the page imports it
// only once a tileset is on the map, and it pulls three.js and
// 3d-tiles-renderer (from the import map: a CDN here; a peer dependency or a
// bundled chunk in the product — a decision for the plan).
//
// Frames: the tileset is ECEF. Each frame the scene is re-anchored at the map
// centre (ECEF -> east/north/up metres, geo.js) so every matrix three.js
// multiplies stays near the origin (float32 safe), and the camera is the
// MapLibre camera decomposed into a view and a projection — the decomposition
// maplibre-gl-three uses (MIT, safwat-halaby/maplibre-gl-three,
// src/library/helpers/mapCamera.ts) — so 3DTilesRendererJS's screen-space
// error sees the real eye position and picks the right level of detail.
//
// Projection: on MapLibre's `mercator` variant (a Mercator map, and a globe
// map at street zoom once it renders flat) the anchor frame maps to the
// Mercator world (enuToMercator). On the globe variant it maps to MapLibre's
// unit sphere (enuToGlobe) under the globe `mainMatrix`; during the
// globe<->Mercator transition (0 < projectionTransition < 1) MapLibre blends
// per vertex in its projectTile prelude, which a three.js material does not
// run, so the mesh draws with the sphere matrix and slides slightly against
// the basemap until the transition ends (reported on the HUD).
import * as THREE from "three";
import { TilesRenderer, WGS84_ELLIPSOID } from "3d-tiles-renderer";
import { GLTFExtensionsPlugin, GoogleCloudAuthPlugin, TilesFadePlugin } from "3d-tiles-renderer/plugins";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { ecefFromLngLat, ecefToEnu, enuToMercator, enuToGlobe, lngLatFromEcef, sunFromLight } from "./geo.js";
import { buildTilesFragment, effectUniformValues } from "./tiles-effect.js";

const THREE_BASE = new URL("../", import.meta.resolve("three")).href; // .../three@x/
const M = () => new THREE.Matrix4();

/**
 * @param {object} o
 * @param {string} o.url            tileset.json (or Google's root.json)
 * @param {string} [o.googleKey]     Map Tiles API key: adds GoogleCloudAuthPlugin (session + key on every child request)
 * @param {number} [o.ground]        ellipsoidal height (m) drawn at MapLibre's ground; null = the tileset's lowest bound
 * @param {typeof import("maplibre-gl").MercatorCoordinate} o.MercatorCoordinate
 */
export function createThreeTilesLayer(o) {
  const scene = new THREE.Scene();
  const anchorGroup = new THREE.Group(); // ECEF -> anchor ENU
  anchorGroup.matrixAutoUpdate = false;
  scene.add(anchorGroup);
  scene.add(new THREE.AmbientLight(0xffffff, 1.2));
  const sunLight = new THREE.DirectionalLight(0xffffff, 2.2);
  scene.add(sunLight, sunLight.target);
  const camera = new THREE.PerspectiveCamera();
  camera.matrixAutoUpdate = false;

  const tiles = new TilesRenderer(o.url);
  anchorGroup.add(tiles.group);
  const draco = new DRACOLoader().setDecoderPath(`${THREE_BASE}examples/jsm/libs/draco/gltf/`);
  const ktx2 = new KTX2Loader().setTranscoderPath(`${THREE_BASE}examples/jsm/libs/basis/`);
  tiles.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: draco, ktxLoader: ktx2, meshoptDecoder: MeshoptDecoder, rtc: true, metadata: true }));
  if (o.googleKey) tiles.registerPlugin(new GoogleCloudAuthPlugin({ apiToken: o.googleKey, autoRefreshToken: true }));
  tiles.registerPlugin(new TilesFadePlugin());

  // --- state the page reads and sets ---------------------------------------
  const state = {
    ground: o.ground ?? null, // ellipsoidal height of MapLibre's ground plane; null until the root bounds say
    fixedAnchor: null, // the effect's anchor (contract `world` origin): the tileset centre, fixed
    variant: "mercator",
    transition: 0,
    drawn: 0,
    renderMs: 0,
    depthTest: true,
    effect: null, // { def, params } from the effects package
    effectOn: false,
    lastError: null,
  };

  // The contract's frame uniforms, shared by every patched material.
  const fx = {
    u_fx_on: { value: 0 },
    u_fx_time: { value: 0 },
    u_fx_sun: { value: new THREE.Vector3(0, 0, 1) },
    u_fx_camera: { value: new THREE.Vector3() },
    u_fx_toFixed: { value: new THREE.Matrix4() }, // anchor ENU -> fixed-anchor ENU
  };
  const effectUniforms = {}; // u_line etc., from the effect's uniforms(params)
  const patched = new Set();
  let fxKey = "none";

  function patchMaterial(mat, geometry) {
    if (patched.has(mat)) return;
    patched.add(mat);
    const featureAttr = geometry.attributes._batchid ? "_batchid" : geometry.attributes._feature_id_0 ? "_feature_id_0" : null;
    const hasNormal = !!geometry.attributes.normal;
    mat.userData.fxFeature = featureAttr;
    mat.depthTest = state.depthTest;
    mat.customProgramCacheKey = () => `${fxKey}|${featureAttr}|${hasNormal}`;
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, fx, effectUniforms);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>
uniform mat4 u_fx_toFixed;
out vec3 fx_v_world;
out vec3 fx_v_normal;
flat out float fx_v_fid;
${featureAttr ? `in float ${featureAttr};` : ""}`)
        .replace("#include <project_vertex>", `#include <project_vertex>
  fx_v_world = (u_fx_toFixed * modelMatrix * vec4(transformed, 1.0)).xyz;
  fx_v_normal = ${hasNormal ? "normalize(mat3(u_fx_toFixed) * mat3(modelMatrix) * normal)" : "vec3(0.0)"};
  fx_v_fid = ${featureAttr ?? "-1.0"};`);
      if (!state.effect) return;
      const { header, body } = buildTilesFragment(state.effect.def, state.effect.params, effectUniforms, { hasNormal });
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\n${header}`)
        .replace("#include <dithering_fragment>", `#include <dithering_fragment>\n${body}`);
    };
    mat.needsUpdate = true;
  }

  tiles.addEventListener("load-model", ({ scene: model }) => {
    model.traverse((c) => {
      if (!c.isMesh) return;
      for (const m of Array.isArray(c.material) ? c.material : [c.material]) patchMaterial(m, c.geometry);
    });
  });
  tiles.addEventListener("dispose-model", ({ scene: model }) => {
    model.traverse((c) => c.isMesh && [c.material].flat().forEach((m) => patched.delete(m)));
  });
  tiles.addEventListener("load-error", (e) => { state.lastError = String(e.error?.message ?? e.error); });
  tiles.addEventListener("load-root-tileset", () => {
    // MapLibre has no ellipsoid: its ground is height 0. Draw the tileset's
    // lowest bound at the ground unless the page set one (Google's root
    // spans the planet, so it sets ground from a raycast instead).
    const box = new THREE.Box3(), mat = new THREE.Matrix4();
    if (!tiles.getOrientedBoundingBox(box, mat)) return;
    const corners = [];
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) corners.push(new THREE.Vector3(x, y, z).applyMatrix4(mat));
    const centre = new THREE.Vector3(); box.getCenter(centre).applyMatrix4(mat);
    const c = lngLatFromEcef(centre.toArray());
    if (Math.hypot(box.max.x - box.min.x, box.max.y - box.min.y) < 2e6) {
      state.fixedAnchor = { lng: c.lng, lat: c.lat };
      if (state.ground === null) state.ground = Math.min(...corners.map((p) => lngLatFromEcef(p.toArray()).h));
    }
  });

  let map = null, renderer = null;
  const local = M(), toMap = M(), combined = M(), view = M(), proj = M(), scl = new THREE.Vector3();
  const t0 = performance.now();

  function syncCamera(args) {
    // maplibre-gl 4 passes the matrix itself; 5+ the render arguments.
    const main = args.defaultProjectionData?.mainMatrix ?? args;
    combined.fromArray(main).multiply(toMap);
    proj.fromArray(args.projectionMatrix ?? main);
    view.copy(proj).invert().multiply(combined);
    view.invert().decompose(camera.position, camera.quaternion, scl);
    camera.scale.set(1, 1, 1);
    camera.updateMatrix();
    camera.updateMatrixWorld(true);
    camera.projectionMatrix.multiplyMatrices(combined, camera.matrixWorld);
    const k = -camera.projectionMatrix.elements[11];
    if (k !== 0) camera.projectionMatrix.multiplyScalar(1 / k);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  }

  const layer = {
    id: "3d-tiles",
    type: "custom",
    renderingMode: "3d",
    onAdd(m, gl) {
      map = m;
      renderer = new THREE.WebGLRenderer({ canvas: m.getCanvas(), context: gl, antialias: true });
      renderer.autoClear = false;
      ktx2.detectSupport(renderer);
      tiles.setCamera(camera);
      tiles.setResolutionFromRenderer(camera, renderer);
      tiles.addEventListener("needs-update", () => map?.triggerRepaint());
      tiles.addEventListener("load-model", () => map?.triggerRepaint());
    },
    onRemove() {
      tiles.dispose();
      renderer?.dispose();
      map = renderer = null;
    },
    render(gl, args) {
      if (!map || !renderer) return;
      const start = performance.now();
      const variant = args.shaderData?.variantName ?? "mercator";
      const transition = args.defaultProjectionData?.projectionTransition ?? 0;
      state.variant = variant;
      state.transition = transition;
      const { lng, lat } = map.getCenter();
      const ground = state.ground ?? 0;
      local.fromArray(ecefToEnu(lng, lat, ground));
      anchorGroup.matrix.copy(local);
      toMap.fromArray(variant === "mercator" ? enuToMercator(lng, lat, o.MercatorCoordinate) : enuToGlobe(lng, lat));
      syncCamera(args);
      scene.updateMatrixWorld(true);

      // the contract's frame inputs (i.sun, i.camera, i.time) in the fixed anchor's frame
      const fa = state.fixedAnchor ?? { lng, lat };
      fx.u_fx_toFixed.value.fromArray(ecefToEnu(fa.lng, fa.lat, ground)).multiply(local.clone().invert());
      const sun = sunFromLight(map.getLight?.(), map.getBearing());
      fx.u_fx_sun.value.set(...sun);
      fx.u_fx_camera.value.copy(camera.position).applyMatrix4(fx.u_fx_toFixed.value);
      fx.u_fx_time.value = (performance.now() - t0) / 1000;
      fx.u_fx_on.value = state.effectOn ? 1 : 0;
      sunLight.position.set(...sun).multiplyScalar(1000);

      tiles.setResolutionFromRenderer(camera, renderer);
      tiles.update();
      renderer.resetState();
      renderer.render(scene, camera);
      state.drawn = renderer.info.render.triangles;
      state.renderMs = performance.now() - start;
      if (tiles.stats.downloading || tiles.stats.parsing || state.effect?.def.animated) map.triggerRepaint();
    },
  };

  return {
    layer,
    tiles,
    state,
    setDepthTest(on) {
      state.depthTest = on;
      for (const m of patched) m.depthTest = on;
      map?.triggerRepaint();
    },
    setGround(h) { state.ground = h; map?.triggerRepaint(); },
    /** Ground the tileset where a ray straight down at the map centre first hits it. */
    groundHere() {
      if (!map) return null;
      const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, 9000), new THREE.Vector3(0, 0, -1));
      ray.firstHitOnly = true;
      const hits = [];
      tiles.raycast(ray, hits);
      if (!hits.length) return null;
      state.ground = (state.ground ?? 0) + hits[0].point.z;
      map.triggerRepaint();
      return state.ground;
    },
    /** Swap the effect (a recompile) or clear it. */
    setEffect(effect) {
      state.effect = effect;
      state.effectOn = !!effect;
      fxKey = effect ? `${effect.def.type}:${JSON.stringify(effect.params)}` : "none";
      for (const k of Object.keys(effectUniforms)) delete effectUniforms[k];
      if (effect) Object.assign(effectUniforms, effectUniformValues(effect.def, effect.params, THREE));
      for (const m of patched) m.needsUpdate = true;
      map?.triggerRepaint();
    },
    /** Where the last frame's matrices put a lng/lat/height (ellipsoidal), in CSS pixels: the globe check. */
    debugProject(lngP, latP, h = state.ground ?? 0) {
      const p = new THREE.Vector4(...ecefFromLngLat(lngP, latP, h), 1).applyMatrix4(local).applyMatrix4(combined);
      const c = map.getCanvas();
      return [((p.x / p.w + 1) / 2) * c.clientWidth, ((1 - p.y / p.w) / 2) * c.clientHeight];
    },
    attributions() {
      return tiles.getAttributions([]).filter((a) => a.type === "string").map((a) => a.value).filter(Boolean);
    },
    stats() {
      const s = tiles.stats;
      return {
        variant: state.variant,
        transition: state.transition,
        triangles: state.drawn,
        renderMs: state.renderMs,
        calls: renderer?.info.render.calls ?? 0,
        geometries: renderer?.info.memory.geometries ?? 0,
        textures: renderer?.info.memory.textures ?? 0,
        tilesVisible: s.visible,
        tilesLoaded: s.loaded,
        downloading: s.downloading,
        parsing: s.parsing,
        failed: s.failed,
        cachedBytes: tiles.lruCache?.cachedBytes ?? null,
        ground: state.ground,
        error: state.lastError,
      };
    },
  };
}

export { WGS84_ELLIPSOID };
