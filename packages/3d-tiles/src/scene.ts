/**
 * @file The 3D Tiles scene: three.js and 3DTilesRendererJS drawing in MapLibre's context (lazy)
 * @module @maplibre-yaml/3d-tiles/scene
 *
 * @description
 * The package's lazy entry (`dist/scene.js`): the register entry imports it
 * on a `3d-tiles` layer's first `onAdd`, so a page pays for three.js and
 * 3d-tiles-renderer (peers, from the page's import map or bundle) only once
 * a map draws a tileset.
 *
 * Frames. The tileset is ECEF. Every frame the scene is re-anchored at the
 * map centre (ECEF to east/north/up metres, `geo.ts`), so every matrix
 * three.js multiplies on the CPU stays near the origin and float32 jitter
 * stays out at street zoom. The anchor frame maps to MapLibre's world:
 *
 * - on the `mercator` variant (a Mercator map, and a globe map at the zooms
 *   MapLibre draws flat), to the Mercator world (`enuToMercator`);
 * - on the globe variant, to MapLibre's unit sphere (`enuToGlobe`).
 *
 * Either way it is multiplied by `defaultProjectionData.mainMatrix`. During
 * the globe/Mercator transition MapLibre blends per vertex in its
 * `projectTile` prelude, which three.js materials don't run, so the mesh
 * draws with the sphere matrix and slides slightly against the basemap until
 * the transition ends (cosmetic; documented).
 *
 * Camera. The combined matrix is decomposed into a view and a projection
 * with `args.projectionMatrix` — maplibre-gl-three's `MapCameraSync` (MIT,
 * safwat-halaby/maplibre-gl-three, src/library/helpers/mapCamera.ts) — so
 * 3DTilesRendererJS's screen-space error sees the real eye position and
 * picks the right level of detail. maplibre-gl 4 passes `render` a matrix,
 * not these arguments, which is why the floor is 5.24.
 *
 * Ground (`ground:`). MapLibre's ground is height 0; 3D Tiles heights are
 * ellipsoidal. A number is the ellipsoidal height drawn at MapLibre's 0.
 * `auto` takes the root bounding volume's lowest height. A tileset that spans
 * the planet (Google's) has no lowest height: there the ground is measured
 * under the map centre, from the mesh (the lowest of five rays straight
 * down) or, before any fine mesh is under it, from the deepest bounding
 * volume the centre's vertical crosses. Each measure carries its error —
 * the hit tile's `geometricError` (what the spec says its mesh may be off
 * by), half the volume's height — and a measure is taken only when it is
 * finer than the one in use and its error is within `GROUND_TRUST` of
 * the camera's distance, measured again whenever the tiles change. A coarse
 * level of detail of a curved planet sags kilometres under the true surface
 * mid-tile (ml-d0gv: grounding on it lifted Google's fine tiles out of view
 * for good); its error bound keeps it out. After the centre moves more than
 * {@link REGROUND_METRES} the next measure is taken whatever its predecessor.
 *
 * Effects (ml-3mwb.7.17 U6). An `effect:` on the layer reaches the scene
 * through the custom layer's `setEffect` (effect.ts): every tile material is
 * patched in `onBeforeCompile` — the effect's colour replacing three's — and
 * `u_fx_toFixed` takes the mesh to the effect's anchor frame: east/north/up
 * metres at the tileset's centre (fixed when the root loads; a
 * planet-spanning tileset's: the map centre when the effect arrived), at the
 * ground height, so `i.world.z` is the height above MapLibre's ground.
 */

import {
  AdditiveBlending,
  AmbientLight,
  BufferAttribute,
  Box3,
  Color,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RepeatWrapping,
  Texture,
  DirectionalLight,
  Group,
  Matrix4,
  PerspectiveCamera,
  Ray,
  Raycaster,
  REVISION,
  Scene,
  Vector3,
  Vector4,
  WebGLRenderer,
  type Blending,
  type BufferGeometry,
  type Material,
  type Mesh,
  type Object3D,
} from "three";
import { TilesRenderer } from "3d-tiles-renderer";
import { GLTFExtensionsPlugin, GoogleCloudAuthPlugin } from "3d-tiles-renderer/plugins";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { TilesLayerContext, TilesLayerSpec } from "@maplibre-yaml/core";
import { distanceMetres, ecefFromLngLat, ecefToEnu, enuToGlobe, enuToMercator, lngLatFromEcef, sunFromLight, type LightLike } from "./geo";
import type { TilesBudget } from "./budget";
import { patchShader, programKey, type MeshInfo, type TilesEffect, type TilesTextureSource } from "./effect";

/** The tested three.js revision: the peer range is `~0.188.0` (DECISION 5). */
export const TESTED_THREE_REVISION = "188";

/** The running three.js revision (for the decoders' default URLs). */
export const THREE_REVISION: string = REVISION;

/** `ground: auto` on a planet-spanning tileset grounds again after the centre moves this far. */
export const REGROUND_METRES = 10_000;

/**
 * A planet-spanning tileset's ground measure is taken only when its error is
 * at most this fraction of the camera's distance from the centre: the mesh
 * then stays in the view while finer tiles load (ml-d0gv).
 */
const GROUND_TRUST = 0.25;

/** A root bounding box wider than this (m) spans the planet: no single lowest height grounds it. */
const PLANET_SPAN_METRES = 2e6;

/** Google's credits refresh at most this often (ms). */
const CREDITS_EVERY_MS = 500;

/** What the register entry hands the scene. */
export interface SceneInit {
  map: MapLibreMap;
  gl: WebGL2RenderingContext | WebGLRenderingContext;
  spec: TilesLayerSpec;
  /** The tileset URL, absolute (Google's root for `provider: google`). */
  url: string;
  context: TilesLayerContext;
  budget: TilesBudget;
  /** Where the Draco decoder and the Basis transcoder load from. */
  decoders: { draco: string; ktx2: string };
  /** An effect set before the scene was built. */
  effect?: TilesEffect | null;
}

/** What `render` gets on maplibre-gl 5.24+ (CustomRenderMethodInput). */
interface RenderArgs {
  projectionMatrix?: ArrayLike<number>;
  shaderData?: { variantName?: string };
  defaultProjectionData?: { mainMatrix?: ArrayLike<number>; projectionTransition?: number };
}

/** The layer's state, as `stats()` reports it (tests and the verification page read it). */
export interface SceneStats {
  /** MapLibre's projection variant last frame: `mercator` or a globe variant. */
  variant: string;
  /** `projectionTransition` last frame (0 Mercator … 1 globe). */
  transition: number;
  /** Triangles three.js drew last frame. */
  triangles: number;
  tilesVisible: number;
  tilesLoaded: number;
  downloading: number;
  parsing: number;
  failed: number;
  /** The tile cache's bytes, as 3DTilesRendererJS counts them. */
  cachedBytes: number | null;
  /** The ellipsoidal height drawn at MapLibre's 0, once known. */
  ground: number | null;
  /** How the ground was taken: `metres` (the document), `bounds`, `raycast`, or `pending`. */
  groundFrom: "metres" | "bounds" | "raycast" | "pending";
  /** A planet-spanning tileset's ground: the error of the measure in use (m; null otherwise or before one). */
  groundError: number | null;
  /** The camera's distance from the map centre on the ground, and its clip planes (m), last frame. */
  camera: { distance: number; near: number; far: number };
  errorTarget: number;
  maxBytes: number;
  /** The last credits reported to core (Google). */
  credits: string[];
  /** `3d-tiles-opacity`, `3d-tiles-color` as applied. */
  opacity: number;
  color: string;
  /** The effect's key while one shades the mesh (null without), and the materials it patched. */
  effect: string | null;
  effectMaterials: number;
}

/** The scene for one layer; the register entry's custom layer drives it. */
export interface TilesScene {
  render(args: RenderArgs | ArrayLike<number>): void;
  setPaint(paint: Record<string, unknown>): void;
  /** Shade the mesh with an effect, or (null) draw it as three does again. */
  setEffect(effect: TilesEffect | null): void;
  /** Settles once the visible tiles are loaded and drawn (with the effect, when one is set). */
  whenDrawn(): Promise<void>;
  stats(): SceneStats;
  /** Where the last frame's matrices put a lng/lat at an ellipsoidal height (default: the ground), CSS px. */
  debugProject(lng: number, lat: number, h?: number): [number, number] | null;
  dispose(): void;
}

/** One three.js renderer per map, shared by its 3D Tiles layers. */
const renderers = new WeakMap<MapLibreMap, { renderer: WebGLRenderer; users: number }>();

function rendererFor(map: MapLibreMap, gl: SceneInit["gl"]): WebGLRenderer {
  const shared = renderers.get(map);
  if (shared) {
    shared.users++;
    return shared.renderer;
  }
  const renderer = new WebGLRenderer({ canvas: map.getCanvas(), context: gl as WebGL2RenderingContext, antialias: true });
  renderer.autoClear = false;
  renderers.set(map, { renderer, users: 1 });
  return renderer;
}

function releaseRenderer(map: MapLibreMap): void {
  const shared = renderers.get(map);
  if (!shared) return;
  if (--shared.users > 0) return;
  renderers.delete(map);
  shared.renderer.dispose();
}

/** A paint value as a number in 0..1 (default 1). */
function opacityOf(paint: Record<string, unknown>): number {
  const v = paint["3d-tiles-opacity"];
  return typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1;
}

/** `3d-tiles-color` as a CSS colour (default white: no tint). */
function colorOf(paint: Record<string, unknown>): string {
  const v = paint["3d-tiles-color"];
  return typeof v === "string" && v.trim() ? v : "#ffffff";
}

/** Strip a key from anything that might name a URL: a message never carries one (R-T3). */
export function redactKey(text: string): string {
  return text.replace(/([?&](?:key|session)=)[^&\s"')]+/gi, "$1…");
}

/** Every material of a mesh. */
function materialsOf(mesh: Mesh): Material[] {
  return Array.isArray(mesh.material) ? mesh.material : [mesh.material];
}

interface Base {
  color?: Color;
  opacity: number;
  transparent: boolean;
  blending: Blending;
  premultipliedAlpha: boolean;
  depthWrite: boolean;
  /** What its first mesh gives an effect. */
  info: MeshInfo;
}

/** The feature ID attribute 3DTilesRendererJS leaves on a mesh: b3dm's batch id, or EXT_mesh_features' first set. */
function featureIdAttribute(geometry: BufferGeometry): "_batchid" | "_feature_id_0" | null {
  return geometry.attributes["_batchid"] ? "_batchid" : geometry.attributes["_feature_id_0"] ? "_feature_id_0" : null;
}

type PropertyReader = (id: number) => Record<string, unknown> | null;

/** Where a mesh's features' properties are: EXT_structural_metadata's property table, or a b3dm's batch table. */
function propertiesOf(mesh: Mesh): PropertyReader | null {
  const data = mesh.userData as {
    meshFeatures?: { getFeatureInfo(): Array<{ propertyTable?: number | null }> };
    structuralMetadata?: { getPropertyTableData(table: number, id: number): Record<string, unknown> };
  };
  const table = data.meshFeatures?.getFeatureInfo()?.[0]?.propertyTable;
  if (data.structuralMetadata && typeof table === "number") {
    const metadata = data.structuralMetadata;
    return (id) => metadata.getPropertyTableData(table, id);
  }
  for (let o: Object3D | null = mesh; o; o = o.parent) {
    const batch = (o as Object3D & { batchTable?: { getDataFromId(id: number): Record<string, unknown> } }).batchTable;
    if (batch) return (id) => batch.getDataFromId(id);
  }
  return null;
}

/** Three's texture for the effect's decoded pixels: unflipped, straight alpha, mipmapped, repeating (the effects package's upload). */
function effectTexture(source: TilesTextureSource): Texture {
  const s = source as { width: number; height: number; data?: Uint8Array | Uint8ClampedArray };
  const texture =
    s.data && !(typeof ImageData !== "undefined" && source instanceof ImageData)
      ? new DataTexture(new Uint8Array(s.data.buffer, s.data.byteOffset, s.data.byteLength), s.width, s.height)
      : new Texture(source as TexImageSource);
  texture.flipY = false;
  texture.premultiplyAlpha = false;
  texture.generateMipmaps = true;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

/** Build the scene for one `3d-tiles` layer. Throws when three.js can't run in this context (no WebGL2). */
export function createTilesScene(init: SceneInit): TilesScene {
  const { map, spec, context, budget } = init;
  const google = spec.source.provider === "google";
  const renderer = rendererFor(map, init.gl);
  let disposed = false;
  // Never after dispose: MapLibre may be tearing its style down (a lost context), and a frame then would throw.
  const repaint = () => {
    if (!disposed) map.triggerRepaint();
  };

  const scene = new Scene();
  const anchor = new Group(); // ECEF -> anchor ENU
  anchor.matrixAutoUpdate = false;
  scene.add(anchor);
  scene.add(new AmbientLight(0xffffff, 1.2));
  const sun = new DirectionalLight(0xffffff, 2.2);
  scene.add(sun, sun.target);
  const camera = new PerspectiveCamera();
  camera.matrixAutoUpdate = false;

  const tiles = new TilesRenderer(init.url);
  anchor.add(tiles.group);

  // The page's allowedOrigins, asked before every request (a child tile on
  // another origin included): first in the plugin chain, so a refusal is
  // never fetched.
  let refusedOnce = false;
  tiles.registerPlugin({
    name: "MAPLIBRE_YAML_REFUSE_URL",
    priority: -1000,
    fetchData(url: string) {
      const refusal = context.refuseUrl(url);
      if (!refusal) return null;
      if (!refusedOnce) {
        refusedOnce = true;
        context.warn(`The 3d-tiles layer "${spec.id}" skipped tiles the page's allowedOrigins refuse: ${redactKey(refusal.message)}`);
      }
      return Promise.reject(refusal);
    },
  } as never);

  const draco = new DRACOLoader().setDecoderPath(init.decoders.draco);
  const ktx2 = new KTX2Loader().setTranscoderPath(init.decoders.ktx2);
  ktx2.detectSupport(renderer);
  tiles.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: draco, ktxLoader: ktx2, meshoptDecoder: MeshoptDecoder, rtc: true, metadata: true }));
  // Google: the key on every request to Google's host, the session taken
  // from the root, a new root (and session) when a request is refused after
  // the session expires; credits collected per visible tile. No cache beyond
  // what the responses' headers allow: requests go through fetch's default
  // cache mode, and nothing is prefetched or stored.
  let auth: GoogleCloudAuthPlugin | null = null;
  if (google) {
    auth = new GoogleCloudAuthPlugin({ apiToken: spec.source.key ?? "", autoRefreshToken: true, useRecommendedSettings: true });
    tiles.registerPlugin(auth);
  }

  // The device budget (DECISION 6); Google's recommended errorTarget (20) where it is coarser.
  tiles.errorTarget = Math.max(tiles.errorTarget, budget.errorTarget);
  if (!google) tiles.errorTarget = budget.errorTarget;
  tiles.lruCache.minBytesSize = budget.minBytes;
  tiles.lruCache.maxBytesSize = budget.maxBytes;
  tiles.lruCache.maxSize = budget.maxTiles;

  if (REVISION !== TESTED_THREE_REVISION) {
    console.warn(`[maplibre-yaml] @maplibre-yaml/3d-tiles is tested with three.js r${TESTED_THREE_REVISION}; this page has r${REVISION}.`);
  }

  // --- paint -----------------------------------------------------------------
  let opacity = opacityOf(spec.paint);
  let color = colorOf(spec.paint);
  const tint = new Color();
  const setTint = () => {
    try {
      tint.setStyle(color);
    } catch {
      tint.set(0xffffff);
    }
  };
  setTint();
  const materials = new Map<Material, Base>();
  // The effect (effect.ts), its textures and the frame uniforms the scene owns.
  let effect: TilesEffect | null = init.effect ?? null;
  let effectTextures: Record<string, { value: Texture }> = {};
  const fxUniforms = {
    u_fx_toFixed: { value: new Matrix4() },
    u_fx_camera: { value: new Vector3() },
    u_fx_on: { value: 0 },
  };
  const applyPaint = (material: Material, base: Base) => {
    const m = material as Material & { color?: Color };
    if (base.color && m.color) m.color.copy(base.color).multiply(tint);
    material.opacity = base.opacity * opacity;
    // With an effect: its premultiplied colour, blended as the contract's blend says (depth writes off unless opaque).
    const blend = effect?.blend ?? "opaque";
    const transparent = base.transparent || opacity < 1 || blend !== "opaque";
    const premultiplied = effect ? true : base.premultipliedAlpha;
    const blending = blend === "additive" ? AdditiveBlending : base.blending;
    material.depthWrite = blend === "opaque" ? base.depthWrite : false;
    if (material.transparent !== transparent || material.premultipliedAlpha !== premultiplied || material.blending !== blending) {
      material.transparent = transparent;
      material.premultipliedAlpha = premultiplied;
      material.blending = blending;
      material.needsUpdate = true;
    }
  };

  /** Patch a material once: its program then follows the current effect. */
  const patch = (material: Material, base: Base) => {
    material.customProgramCacheKey = () => programKey(effect, base.info);
    material.onBeforeCompile = (shader) => {
      if (!effect) return;
      if (!patchShader(shader, effect, base.info)) return;
      Object.assign(shader.uniforms, fxUniforms, effect.uniforms, effectTextures);
    };
  };

  /** Each vertex's feature hash (`fx_feature`), from the feature's properties when the tileset has them. */
  const writeFeatures = (mesh: Mesh) => {
    const geometry = mesh.geometry;
    const hash = effect?.feature;
    const name = featureIdAttribute(geometry);
    if (!hash || !name || geometry.attributes["fx_feature"]) return;
    const ids = geometry.attributes[name]!;
    const read = propertiesOf(mesh);
    const seen = new Map<number, number>();
    const out = new Float32Array(ids.count);
    for (let v = 0; v < ids.count; v++) {
      const id = Math.round(ids.getX(v));
      let h = seen.get(id);
      if (h === undefined) {
        let properties: Record<string, unknown> | null = null;
        try {
          properties = read?.(id) ?? null;
        } catch {
          properties = null;
        }
        h = hash(properties, id);
        seen.set(id, h);
      }
      out[v] = h;
    }
    geometry.setAttribute("fx_feature", new BufferAttribute(out, 1));
  };

  /** Every loaded mesh's materials recompile for the current effect (and its feature hashes are written). */
  const refreshEffect = () => {
    for (const t of Object.values(effectTextures)) t.value.dispose();
    effectTextures = {};
    if (effect) for (const [name, source] of Object.entries(effect.textures)) effectTextures[name] = { value: effectTexture(source) };
    tiles.group.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      writeFeatures(mesh);
      for (const material of materialsOf(mesh)) {
        const base = materials.get(material);
        if (!base) continue;
        base.info.hasFeature = !!mesh.geometry.attributes["fx_feature"];
        applyPaint(material, base);
        material.needsUpdate = true;
      }
    });
    repaint();
  };

  tiles.addEventListener("load-model", ({ scene: model }: { scene: Object3D }) => {
    model.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      writeFeatures(mesh);
      for (const material of materialsOf(mesh)) {
        if (materials.has(material)) continue;
        const c = (material as Material & { color?: Color }).color;
        const base: Base = {
          opacity: material.opacity,
          transparent: material.transparent,
          blending: material.blending,
          premultipliedAlpha: material.premultipliedAlpha,
          depthWrite: material.depthWrite,
          info: { hasNormal: !!mesh.geometry.attributes["normal"], hasFeature: !!mesh.geometry.attributes["fx_feature"] },
          ...(c ? { color: c.clone() } : {}),
        };
        materials.set(material, base);
        patch(material, base);
        applyPaint(material, base);
      }
    });
    repaint();
  });
  tiles.addEventListener("dispose-model", ({ scene: model }: { scene: Object3D }) => {
    model.traverse((o) => {
      const mesh = o as Mesh;
      if (mesh.isMesh) for (const material of materialsOf(mesh)) materials.delete(material);
    });
  });
  tiles.addEventListener("needs-update", () => repaint());
  // A planet's ground is measured again whenever what is under the centre may have changed.
  const regroundSoon = () => {
    groundDirty = true;
  };
  for (const type of ["load-model", "load-tileset", "tile-visibility-change"] as const) tiles.addEventListener(type, regroundSoon);

  // --- errors: the root's, once, with no key in the words --------------------
  let rootFailed = false;
  tiles.addEventListener("load-error", ({ tile, error }: { tile: unknown; error: unknown }) => {
    if (tile !== null || rootFailed) return;
    rootFailed = true;
    const why = error instanceof Error ? error.message : String(error);
    context.warn(`The 3d-tiles layer "${spec.id}" could not load its tileset: ${redactKey(why)}`);
  });

  // --- ground ----------------------------------------------------------------
  let ground: number | null = typeof spec.ground === "number" ? spec.ground : null;
  /** The effect's anchor: the tileset's centre (city-scale), else the map centre when the effect first draws. */
  let fixedAnchor: { lng: number; lat: number } | null = null;
  let groundFrom: SceneStats["groundFrom"] = typeof spec.ground === "number" ? "metres" : "pending";
  let planet = false;
  let groundAt: { lng: number; lat: number } | null = null;
  /** The error of the planet ground in use (Infinity: none, or the centre moved on); measure again when the tiles change. */
  let groundError = Infinity;
  let groundDirty = true;
  tiles.addEventListener("load-root-tileset", () => {
    const box = new Box3();
    const mat = new Matrix4();
    if (!tiles.getOrientedBoundingBox(box, mat)) return;
    planet = Math.hypot(box.max.x - box.min.x, box.max.y - box.min.y) >= PLANET_SPAN_METRES;
    if (!planet) {
      const centre = new Vector3();
      box.getCenter(centre).applyMatrix4(mat);
      const c = lngLatFromEcef([centre.x, centre.y, centre.z]);
      fixedAnchor = { lng: c.lng, lat: c.lat };
    }
    if (spec.ground !== "auto" || planet) return;
    let lowest = Infinity;
    for (const x of [box.min.x, box.max.x])
      for (const y of [box.min.y, box.max.y])
        for (const z of [box.min.z, box.max.z]) {
          const p = new Vector3(x, y, z).applyMatrix4(mat);
          lowest = Math.min(lowest, lngLatFromEcef([p.x, p.y, p.z]).h);
        }
    if (Number.isFinite(lowest)) {
      ground = lowest;
      groundFrom = "bounds";
      repaint();
    }
  });

  const ray = new Raycaster();
  (ray as Raycaster & { firstHitOnly?: boolean }).firstHitOnly = true;
  const down = new Vector3(0, 0, -1);
  interface GroundMeasure {
    /** Ellipsoidal height (m). */
    h: number;
    /** What it may be off by (m). */
    error: number;
    from: "raycast" | "bounds";
  }
  type BoundingVolumeLike = { intersectsRay(ray: Ray): boolean; intersectRay(ray: Ray, target: Vector3): Vector3 | null };
  type TileLike = { geometricError?: number; children?: TileLike[]; traversal?: unknown; engineData?: { boundingVolume?: BoundingVolumeLike } };
  /** The tile a hit object belongs to (3DTilesRendererJS stamps it on every object of a tile's scene). */
  const tileOf = (o: Object3D | null): TileLike | null => {
    for (; o; o = o.parent) if (o.userData["tile"]) return o.userData["tile"] as TileLike;
    return null;
  };
  /** The mesh under the centre: the lowest nearest hit of five rays down around the anchor, its error the coarsest hit tile's. */
  function meshUnder(): GroundMeasure | null {
    let lowest: number | null = null;
    let error = 0;
    for (const [x, y] of [[0, 0], [150, 0], [-150, 0], [0, 150], [0, -150]] as const) {
      ray.set(new Vector3(x, y, 20_000), down);
      const hits: Array<{ point: Vector3; distance: number; object: Object3D }> = [];
      (tiles as unknown as { raycast(r: Raycaster, out: unknown[]): void }).raycast(ray, hits);
      // The traversal pushes every tile's hits unsorted: the nearest is the surface seen from above.
      let hit: (typeof hits)[number] | null = null;
      for (const h of hits) if (hit === null || h.distance < hit.distance) hit = h;
      if (!hit) continue;
      const e = tileOf(hit.object)?.geometricError;
      error = Math.max(error, typeof e === "number" && Number.isFinite(e) ? e : Infinity);
      if (lowest === null || hit.point.z < lowest) lowest = hit.point.z;
    }
    return lowest === null ? null : { h: (ground ?? 0) + lowest, error, from: "raycast" };
  }
  const rayDown = new Ray();
  const rayUp = new Ray();
  const enter = new Vector3();
  const leave = new Vector3();
  /**
   * The deepest bounding volume the centre's vertical crosses (a tileset's
   * JSON is known before its meshes load, and Google's fine volumes are
   * tight): its middle height, off by at most half its height.
   */
  function boundsUnder(lng: number, lat: number): GroundMeasure | null {
    const top = ecefFromLngLat(lng, lat, 20_000);
    const bottom = ecefFromLngLat(lng, lat, -20_000);
    rayDown.origin.set(...top);
    rayDown.direction.set(bottom[0] - top[0], bottom[1] - top[1], bottom[2] - top[2]).normalize();
    rayUp.origin.set(...bottom);
    rayUp.direction.copy(rayDown.direction).negate();
    let found: GroundMeasure | null = null;
    let tile = (tiles as unknown as { root: TileLike | null }).root;
    while (tile) {
      let next: TileLike | null = null;
      for (const child of tile.children ?? []) {
        const volume = child.traversal ? child.engineData?.boundingVolume : undefined;
        if (!volume?.intersectsRay(rayDown)) continue;
        if (!volume.intersectRay(rayDown, enter) || !volume.intersectRay(rayUp, leave)) continue;
        const hi = lngLatFromEcef([enter.x, enter.y, enter.z]).h;
        const lo = lngLatFromEcef([leave.x, leave.y, leave.z]).h;
        if (!(hi >= lo)) continue;
        next = child;
        found = { h: (hi + lo) / 2, error: (hi - lo) / 2, from: "bounds" };
        break;
      }
      tile = next;
    }
    return found;
  }

  // --- credits (Google) ------------------------------------------------------
  let credits: string[] = [];
  let creditsTimer: ReturnType<typeof setTimeout> | undefined;
  // Each visible tile's `asset.copyright` counts (the auth plugin tallies
  // them as tiles show and hide); the line is read again at most every
  // CREDITS_EVERY_MS after a change.
  if (google) {
    tiles.addEventListener("tile-visibility-change", () => {
      creditsTimer ??= setTimeout(reportCredits, CREDITS_EVERY_MS);
    });
  }
  function reportCredits(): void {
    creditsTimer = undefined;
    if (disposed) return;
    const found: Array<{ type: string; value: unknown }> = [];
    tiles.getAttributions(found as never);
    const line = found.filter((a) => a.type === "string" && typeof a.value === "string").map((a) => a.value as string).join(";");
    // Sorted by occurrence already (most first); split, trimmed, once each.
    const next = [...new Set(line.split(";").map((s) => s.trim()).filter(Boolean))];
    if (next.join("\n") === credits.join("\n")) return;
    credits = next;
    context.credits(next);
  }

  // --- frame -----------------------------------------------------------------
  const local = new Matrix4();
  const toMap = new Matrix4();
  const combined = new Matrix4();
  const view = new Matrix4();
  const proj = new Matrix4();
  const scale = new Vector3();
  const inverse = new Matrix4();
  let variant = "mercator";
  // whenDrawn(): settled one frame after the first with the visible tiles loaded (that frame compiled the programs).
  let drawn: { promise: Promise<void>; resolve: () => void } | null = null;
  let drawnNext = false;
  const settle = () => {
    if (!drawn) return;
    if (!drawnNext) {
      drawnNext = true;
      repaint();
      return;
    }
    drawn.resolve();
    drawn = null;
    drawnNext = false;
  };
  let transition = 0;
  let triangles = 0;

  function syncCamera(main: ArrayLike<number>, projection: ArrayLike<number> | undefined): void {
    combined.fromArray(main as number[]).multiply(toMap);
    proj.fromArray((projection ?? main) as number[]);
    view.copy(proj).invert().multiply(combined);
    view.invert().decompose(camera.position, camera.quaternion, scale);
    camera.scale.set(1, 1, 1);
    camera.updateMatrix();
    camera.updateMatrixWorld(true);
    camera.projectionMatrix.multiplyMatrices(combined, camera.matrixWorld);
    const k = -camera.projectionMatrix.elements[11]!;
    if (k !== 0) camera.projectionMatrix.multiplyScalar(1 / k);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  }

  tiles.setCamera(camera);

  /** The camera's distance and clip planes (m), from last frame's matrices. */
  function cameraStats(): SceneStats["camera"] {
    const m = camera.projectionMatrix.elements;
    return { distance: camera.position.length(), near: m[14]! / (m[10]! - 1), far: m[14]! / (m[10]! + 1) };
  }

  return {
    render(args) {
      if (disposed) return;
      const a = (Array.isArray(args) || ArrayBuffer.isView(args) ? {} : args) as RenderArgs;
      const main = a.defaultProjectionData?.mainMatrix ?? (args as ArrayLike<number>);
      variant = a.shaderData?.variantName ?? "mercator";
      transition = a.defaultProjectionData?.projectionTransition ?? 0;
      const { lng, lat } = map.getCenter();
      local.fromArray(ecefToEnu(lng, lat, ground ?? 0) as unknown as number[]);
      anchor.matrix.copy(local);
      toMap.fromArray((variant === "mercator" ? enuToMercator(lng, lat) : enuToGlobe(lng, lat)) as unknown as number[]);
      syncCamera(main, a.projectionMatrix);
      scene.updateMatrixWorld(true);

      const light = sunFromLight((map as unknown as { getLight?: () => LightLike }).getLight?.(), map.getBearing());
      sun.position.set(light[0], light[1], light[2]).multiplyScalar(1000);

      tiles.setResolutionFromRenderer(camera, renderer);
      tiles.update();

      // ground: auto on a planet: the finest trusted measure under the centre, measured again as tiles change.
      if (spec.ground === "auto" && planet) {
        if (groundAt !== null && groundError !== Infinity && distanceMetres(groundAt, { lng, lat }) > REGROUND_METRES) {
          groundError = Infinity;
          groundDirty = true;
        }
        if (groundDirty && groundError > 0) {
          groundDirty = false;
          const reach = GROUND_TRUST * camera.position.length();
          const mesh = meshUnder();
          const box = boundsUnder(lng, lat);
          const best = mesh && (!box || mesh.error <= box.error) ? mesh : box;
          if (best && best.error < groundError && best.error <= reach) {
            ground = best.h;
            groundError = best.error;
            groundFrom = best.from;
            groundAt = { lng, lat };
            repaint();
          }
        }
      }

      // The effect's frame: the anchor frame, the camera in it, then the effect's own uniforms.
      if (effect) {
        fixedAnchor ??= { lng, lat };
        const toFixed = fxUniforms.u_fx_toFixed.value;
        toFixed.fromArray(ecefToEnu(fixedAnchor.lng, fixedAnchor.lat, ground ?? 0) as unknown as number[]).multiply(inverse.copy(local).invert());
        fxUniforms.u_fx_camera.value.copy(camera.position).applyMatrix4(toFixed);
        fxUniforms.u_fx_on.value = effect.frame(args) ? 1 : 0;
      }

      renderer.resetState();
      renderer.render(scene, camera);
      triangles = renderer.info.render.triangles;
      const busy = (tiles as unknown as { stats: Record<string, number> }).stats;
      if (busy["downloading"] || busy["parsing"]) repaint();
      else if (tiles.visibleTiles.size > 0 || rootFailed) settle();
    },

    setEffect(next) {
      if (next === effect) return;
      effect = next;
      fxUniforms.u_fx_on.value = 0;
      drawnNext = false;
      refreshEffect();
    },

    whenDrawn() {
      if (disposed) return Promise.resolve();
      if (!drawn) {
        let resolve!: () => void;
        const promise = new Promise<void>((r) => (resolve = r));
        drawn = { promise, resolve };
      }
      repaint();
      return drawn.promise;
    },

    setPaint(paint) {
      opacity = opacityOf(paint);
      color = colorOf(paint);
      setTint();
      for (const [material, base] of materials) applyPaint(material, base);
      repaint();
    },

    stats() {
      const s = (tiles as unknown as { stats: Record<string, number> }).stats;
      return {
        variant,
        transition,
        triangles,
        tilesVisible: tiles.visibleTiles.size,
        tilesLoaded: s["loaded"] ?? 0,
        downloading: s["downloading"] ?? 0,
        parsing: s["parsing"] ?? 0,
        failed: s["failed"] ?? 0,
        cachedBytes: (tiles.lruCache as unknown as { cachedBytes?: number }).cachedBytes ?? null,
        ground,
        groundFrom,
        groundError: planet && groundError !== Infinity ? groundError : null,
        camera: cameraStats(),
        errorTarget: tiles.errorTarget,
        maxBytes: tiles.lruCache.maxBytesSize,
        credits: [...credits],
        opacity,
        color,
        effect: effect?.key ?? null,
        effectMaterials: effect ? materials.size : 0,
      };
    },

    debugProject(lng, lat, h = ground ?? 0) {
      const p = new Vector4(...ecefFromLngLat(lng, lat, h), 1).applyMatrix4(local).applyMatrix4(combined);
      if (p.w <= 0) return null;
      const c = map.getCanvas();
      return [((p.x / p.w + 1) / 2) * c.clientWidth, ((1 - p.y / p.w) / 2) * c.clientHeight];
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      drawn?.resolve();
      drawn = null;
      for (const t of Object.values(effectTextures)) t.value.dispose();
      effectTextures = {};
      if (creditsTimer !== undefined) clearTimeout(creditsTimer);
      tiles.dispose();
      draco.dispose();
      ktx2.dispose();
      materials.clear();
      releaseRenderer(map);
    },
  };
}
