/**
 * @file `backends.extrusions` — shader effects on fill-extrusion layers
 * @module @maplibre-yaml/effects/backends/extrusions
 *
 * @description
 * Graduated from the U12 spike's route 2 (ml-rzm; D-A1): one MapLibre
 * `CustomLayerInterface` (`renderingMode: "3d"`, sharing MapLibre's depth
 * buffer) per effect layer, inserted in the static layer's slot — directly
 * above it, below whatever was above it (labels stay on top). The static
 * layer is hidden with `fill-extrusion-opacity: 0` (not `visibility: none`,
 * which would stop MapLibre loading the source's tiles when nothing else
 * uses it) and restored on detach.
 *
 * - **Geometry:** MapLibre's own tile selection and raw tile bytes (via the
 *   adapter), meshed in a worker pool with the static layer's own filter
 *   and height/base expressions; finished meshes upload under a per-frame
 *   budget, and a tile still building draws its nearest cached ancestor or
 *   children, so pans and zooms never show holes. Each area draws from one
 *   tile level only, even while MapLibre briefly holds a parent tile beside
 *   its children (tile-select.ts).
 * - **Draw:** per tile, a float64-composed matrix (MapLibre's projection ×
 *   tile offset/scale × metres→mercator), back-face culling and an optional
 *   depth prepass, then the effect's fragment shader.
 * - **Light:** `i.sun` is read from the map's live light each frame
 *   (light.ts; MapLibre's `setLight` repaints) and uploaded as `u_fx_sun`;
 *   `i.camera` from the public camera state as `u_fx_camera`.
 * - **Features:** each tile mesh carries a feature table (feature-table.ts:
 *   `i.feature`, the declared attributes evaluated from the document's
 *   bindings), bound as `u_fx_table` when the effect reads it. The seam
 *   registry unifies the hash of a building split across tiles and the
 *   affected tables are re-uploaded once per frame (KTD11).
 * - **Blend:** `opaque` effects get the depth prepass; `alpha` and
 *   `additive` skip it and draw with depth writes off and the depth test on
 *   (R7).
 * - **Idle:** nothing repaints on its own unless uploads are pending or the
 *   effect is `animated` (KTD7's static clause) — and an animated effect
 *   asks for frames only while its AnimationGate runs: not in a hidden tab,
 *   not off screen, not under reduced motion (animation.ts, R19).
 * - **Robustness:** WebGL context loss re-adds the layer after restore;
 *   globe projection, 3D terrain, a missing internal, a worker that cannot
 *   load, a shader that does not compile, or a texture that never arrives
 *   (or whose URL the host's `refuseUrl` refuses, never requested) each
 *   declare absence — one warning, static layer visible.
 */

import type { Map as MapLibreMap, CustomLayerInterface } from "maplibre-gl";
import type { Backend, BackendContext, BackendHandle, EffectDefinition, TextureSource } from "../../contract";
import {
  buildVertexShader,
  tableTexels,
  DEPTH_VERTEX_SHADER,
  DEPTH_FRAGMENT_SHADER,
  buildFragmentShader,
  resolveUniform,
  checkUniformName,
  type ResolvedUniform,
} from "../../glsl";
import { warnOnce } from "../../log";
import { SunTracker } from "../../light";
import { AnimationGate } from "../../animation";
import { probeTiles, probeMainMatrix, isMercator, hasTerrain, layerOrder, type TileView, type TileCoord } from "./adapter";
import { acquirePool, releasePool, WorkerUnavailableError, type MeshWorkerPool } from "./workers";
import { readCuts, type MeshData } from "./mesh-build";
import { VERTEX_BYTES, VB } from "./vertex-format";
import { zoomFactor } from "./interp";
import { SeamRegistry } from "./seams";
import { FeatureTable, attributeLayout, type AttributeLayout } from "./feature-table";
import { selectTiles } from "./tile-select";
import { addCaster, removeCaster, type FrameDraw, type PreparedFrame, type ShadowCaster } from "./casters";

const EARTH_CIRCUMFERENCE = 40075016.68557849;

/**
 * Seam-matching allowance, in tile units, for maplibre-gl 6's re-encoded
 * overzoom slices (adapter.ts): ≤ 4 units of vertex drift measured, doubled.
 */
const REENCODED_DRIFT_UNITS = 8;

interface GpuMesh {
  key: string;
  /** Tile units per packed position unit. */
  unit: number;
  vao: WebGLVertexArrayObject;
  vbo: WebGLBuffer;
  ibo: WebGLBuffer;
  count: number;
  extent: number;
  zoom: number;
  interp: MeshData["interp"];
  rawLen: number;
  lastUsed: number;
  /** The static layer's filter/height/base generation it was built from. */
  gen: number;
  /** The tile's feature table (null when the effect reads none). */
  table: FeatureTable | null;
}

interface Texture {
  name: string;
  source: Exclude<TextureSource, string>;
  tex: WebGLTexture | null;
}

type Status = "pending" | "active" | "suspended" | "absent" | "detached";

/** `out = a · b`, column-major 4×4, float64. */
function mul(out: Float64Array, a: ArrayLike<number>, b: ArrayLike<number>): void {
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[r]! * b[c * 4]! + a[4 + r]! * b[c * 4 + 1]! + a[8 + r]! * b[c * 4 + 2]! + a[12 + r]! * b[c * 4 + 3]!;
    }
  }
}

function compile(gl: WebGL2RenderingContext, type: number, src: string, label: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`${label} shader failed to compile: ${log}`);
  }
  return sh;
}

/** Compile and link a program; throws with the shader log. @internal */
export function link(gl: WebGL2RenderingContext, vsSource: string, fs: string, label: string): WebGLProgram {
  const prog = gl.createProgram()!;
  const vs = compile(gl, gl.VERTEX_SHADER, vsSource, "vertex");
  const fsh = compile(gl, gl.FRAGMENT_SHADER, fs, label);
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fsh);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fsh);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(`${label} program failed to link: ${gl.getProgramInfoLog(prog)}`);
  }
  return prog;
}

/** Wait (bounded) for a named image to exist in the map's style. */
function waitForImage(map: MapLibreMap, name: string, ms: number): Promise<boolean> {
  if (map.hasImage(name)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const check = () => {
      if (map.hasImage(name)) done(true);
    };
    const done = (ok: boolean) => {
      clearTimeout(timer);
      map.off("styledata", check);
      map.off("data", check);
      resolve(ok);
    };
    const timer = setTimeout(() => done(map.hasImage(name)), ms);
    map.on("styledata", check);
    map.on("data", check);
  });
}

/**
 * A texture's pixels: as given, from the map's images, or — a string with a
 * `/` — fetched, once the host's `refuseUrl` (the page's `allowedOrigins`)
 * allows it. A refused URL is never requested; it throws, and the effect
 * declares absence with the refusal's wording.
 *
 * @internal exported for tests
 */
export async function resolveTexture(
  map: MapLibreMap,
  name: string,
  src: TextureSource,
  refuseUrl?: (url: string) => Error | undefined
): Promise<Exclude<TextureSource, string>> {
  if (typeof src !== "string") return src;
  if (await waitForImage(map, src, src.includes("/") ? 0 : 10_000)) {
    const image = map.getImage(src) as unknown as {
      data?: { width: number; height: number; data: Uint8Array | Uint8ClampedArray };
    } | null;
    if (image?.data?.data) return image.data;
  }
  if (src.includes("/")) {
    let refused: Error | undefined;
    try {
      refused = refuseUrl?.(src);
    } catch (err) {
      // A check that throws refuses: fail closed.
      refused = err instanceof Error ? err : new Error(String(err));
    }
    if (refused) throw new Error(`texture "${name}": ${refused.message}`);
    const res = await fetch(src);
    if (!res.ok) throw new Error(`texture "${name}" (${src}) failed to load: HTTP ${res.status}`);
    return createImageBitmap(await res.blob());
  }
  throw new Error(
    `texture "${name}" names image "${src}", which never appeared in the map — ` +
      "declare it under the document's `images:`"
  );
}

class ExtrusionEffect implements ShadowCaster {
  status: Status = "pending";
  reason?: string;
  customLayerId: string;
  beforeId: string | undefined;
  readonly stats = {
    tilesDrawn: 0,
    meshes: 0,
    builds: 0,
    buildMs: 0,
    triangles: 0,
    fallbackDraws: 0,
    droppedBoundaryWalls: 0,
    cutWalls: 0,
    seamGroupsResolved: 0,
    seamWallsPatched: 0,
    maxFrameUploadMs: 0,
    placementOk: 0,
    /** Tiles skipped this frame because another tile level drew their area. */
    overlapSkipped: 0,
    /** Feature-table rows uploaded (cumulative). */
    featureRows: 0,
    /** Rows whose `i.feature` came from the source's promoteId (cumulative). */
    promotedRows: 0,
    /** Row hashes the seam union changed (cumulative). */
    unifiedFeatures: 0,
    /** Feature tables re-uploaded after a seam union (cumulative). */
    tablePatches: 0,
  };

  private readonly map: MapLibreMap;
  readonly layerId: string;
  private readonly def: EffectDefinition<unknown>;
  private readonly params: unknown;
  private readonly cull: boolean;
  private readonly prepass: boolean;
  private readonly budget: number;
  private readonly workerUrl: string | URL | undefined;
  private readonly refuseUrl: ((url: string) => Error | undefined) | undefined;

  private tiles!: TileView;
  private sourceId = "";
  private sourceLayer = "";
  private exprs: { filter?: unknown; height?: unknown; base?: unknown } = {};
  /** Bumped when the static layer's filter, height or base changes: older meshes rebuild. */
  private gen = 0;
  private exprsKey = "";
  /** The source's promoteId for this layer's source layer, when declared. */
  private promoteId: string | undefined;
  private readonly layout: AttributeLayout;
  /** Feature-table texels the shaders fetch per row (0 = no table). */
  private readonly texels: number;
  private readonly bindings: Readonly<Record<string, unknown>>;
  private readonly blend: "opaque" | "alpha" | "additive";
  private camera: [number, number, number] = [0, 0, 0];
  /** The map's CSS height, read on attach and on each resize (not every frame). */
  private viewHeight = 0;
  private minzoom = 0;
  private maxzoom = 24;
  private uniforms: ResolvedUniform[] = [];
  private textures: Texture[] = [];
  private pool: MeshWorkerPool | null = null;
  private savedOpacity: unknown = undefined;
  private staticHidden = false;
  private anchor: [number, number] = [0, 0];
  private anchorMetresPerMerc = 1;
  /** The animation policy, for an `animated` effect only (R19). */
  private gate: AnimationGate | null = null;
  private readonly sun = new SunTracker();

  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private depthProgram: WebGLProgram | null = null;
  private loc: Record<string, WebGLUniformLocation | null> = {};
  private depthLoc: Record<string, WebGLUniformLocation | null> = {};
  private readonly meshes = new Map<string, GpuMesh | null>();
  private readonly byCanonical = new Map<string, GpuMesh>();
  private readonly building = new Set<string>();
  /** Tiles whose last build was empty (null mesh), by the generation it was built at. */
  private readonly emptyGen = new Map<string, number>();
  private readonly ready = new Map<string, { data: MeshData | null; rawLen: number; ms: number; coord: TileCoord; gen: number }>();
  private readonly patches = new Map<string, Array<{ vi: number; verts: Uint8Array }>>();
  private readonly seams: SeamRegistry;
  /** Diagnostic: false disables the seam stitching (A/B in the browser suite). */
  private readonly stitch: boolean;
  /** Diagnostic: false draws parent and child tiles together (the pre-fix overlap). */
  private readonly dedupe: boolean;
  /** The tiles drawn in the last frame (canonical z/x/y, wrap), for tests. */
  private lastDrawn: ReadonlyArray<{ z: number; x: number; y: number; wrap: number; overscaledZ: number }> = [];
  private frame = 0;
  private pendingWork = 0;
  private noRawFrames = 0;
  private readonly M = new Float64Array(16);
  private readonly T = new Float64Array(16);
  private readonly listeners: Array<[string, (...args: unknown[]) => void]> = [];
  private readonly custom: CustomLayerInterface;

  /**
   * @param shadowOnly - a plain extrusion that only casts ground shadows
   *   (`shadows.layers`, U7): no colour pass, no custom layer, the static
   *   layer left as drawn; the shadow layer prepares its frames.
   */
  constructor(ctx: BackendContext<unknown>, readonly shadowOnly = false) {
    this.map = ctx.map;
    this.layerId = ctx.layerId;
    this.def = ctx.definition;
    this.params = ctx.params;
    this.cull = ctx.options.cull ?? true;
    this.prepass = ctx.options.prepass ?? true;
    this.budget = ctx.options.buildBudgetMs ?? 12;
    this.workerUrl = ctx.options.workerUrl;
    this.refuseUrl = ctx.options.refuseUrl;
    this.stitch = ctx.options.seams ?? true;
    this.dedupe = ctx.options.dedupeTiles ?? true;
    this.customLayerId = `${ctx.layerId}::fx-${ctx.definition.type}`;
    this.layout = attributeLayout(ctx.definition.attributes);
    this.texels = tableTexels(ctx.definition.fragment, this.layout);
    this.bindings = ctx.bindings ?? {};
    this.blend = ctx.definition.blend ?? "opaque";
    this.seams = new SeamRegistry(
      (meshKey, vi, verts) => {
        const list = this.patches.get(meshKey) ?? [];
        list.push({ vi, verts });
        this.patches.set(meshKey, list);
      },
      // a building split across tiles: every piece takes the union's hash
      (meshKey, fidx, hash) => {
        this.meshes.get(meshKey)?.table?.setHash(fidx, hash);
        this.stats.unifiedFeatures++;
      }
    );
    this.custom = {
      id: this.customLayerId,
      type: "custom",
      renderingMode: "3d",
      onAdd: (_map, gl) => {
        this.gl = gl as WebGL2RenderingContext;
      },
      render: (gl, args) => this.render(gl as WebGL2RenderingContext, args),
      onRemove: () => this.freeGl(),
    };
  }

  /** The layer the ground shadows go directly below: its own layer, or the static one when it only casts. */
  get slotId(): string {
    return this.shadowOnly ? this.layerId : this.customLayerId;
  }

  /** Whether the building a reader sees is shown: neither the static layer nor its slot has `visibility: none`. */
  visible(): boolean {
    const map = this.map as MapLibreMap & { getLayoutProperty?: (id: string, p: string) => unknown };
    if (typeof map.getLayoutProperty !== "function") return true;
    for (const id of new Set([this.layerId, this.slotId])) {
      try {
        if (map.getLayer(id) && map.getLayoutProperty(id, "visibility") === "none") return false;
      } catch {
        /* a layer mid-removal: treat as shown */
      }
    }
    return true;
  }

  // ------------------------------------------------------------------ setup

  /** Synchronous checks, then the async start. */
  start(): void {
    const reason = this.check();
    if (reason) {
      this.absent(reason);
      return;
    }
    void this.startAsync().catch((err: unknown) => this.absent(err instanceof Error ? err.message : String(err)));
  }

  private check(): string | undefined {
    const map = this.map;
    const layer = map.getLayer(this.layerId) as
      | { type: string; source?: string; sourceLayer?: string; minzoom?: number; maxzoom?: number }
      | undefined;
    if (!layer) return `layer "${this.layerId}" is not in the map`;
    if (layer.type !== "fill-extrusion") {
      return `the extrusions backend enhances fill-extrusion layers; "${this.layerId}" is ${layer.type}`;
    }
    const sourceId = layer.source;
    const source = sourceId
      ? (map.getStyle()?.sources?.[sourceId] as
          | { type?: string; encoding?: string; promoteId?: string | Record<string, string> }
          | undefined)
      : undefined;
    if (!source || (source.type !== "vector" && source.type !== "geojson")) {
      return `"${this.layerId}" must draw from a vector or geojson source`;
    }
    if (source.encoding && source.encoding !== "mvt") {
      return `source "${sourceId}" uses ${source.encoding} tiles; the backend decodes Mapbox Vector Tiles only`;
    }
    this.sourceLayer = layer.sourceLayer ?? (source.type === "geojson" ? "_geojsonTileLayer" : "");
    if (!this.sourceLayer) return `"${this.layerId}" has no source-layer`;
    // MapLibre's promoteId: one property name, or one per source layer
    const promote = source.promoteId;
    this.promoteId =
      typeof promote === "string"
        ? promote
        : promote && typeof promote === "object"
          ? (promote[layer.sourceLayer ?? ""] ?? undefined)
          : undefined;
    if (!isMercator(map)) return "the map uses a non-mercator projection (globe); effects are mercator-only";
    if (hasTerrain(map)) return "3D terrain is enabled; effects do not drape onto terrain";
    const canvas = map.getCanvas();
    if (!(canvas.getContext("webgl2") instanceof WebGL2RenderingContext)) {
      return "the map is not rendering with WebGL2";
    }
    this.sourceId = sourceId!;
    const probe = probeTiles(map, sourceId!);
    if (!probe.ok) return probe.reason;
    this.tiles = probe.value;
    this.minzoom = layer.minzoom ?? 0;
    this.maxzoom = layer.maxzoom ?? 24;
    this.readExprs();
    try {
      const values = this.def.uniforms?.(this.params) ?? {};
      this.uniforms = Object.entries(values).map(([name, value]) => resolveUniform(this.def.type, name, value));
      for (const name of Object.keys(this.def.textures?.(this.params) ?? {})) checkUniformName(this.def.type, name);
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
    return undefined;
  }

  /**
   * The static layer's filter and height/base expressions, as the mesh
   * worker evaluates them. True when they changed since the last read: the
   * meshes built from the old ones rebuild (a stale mesh keeps drawing until
   * its replacement uploads, so nothing pops).
   */
  private readExprs(): boolean {
    const map = this.map;
    if (!map.getLayer(this.layerId)) return false;
    const exprs = {
      filter: map.getFilter(this.layerId) ?? undefined,
      height: map.getPaintProperty(this.layerId, "fill-extrusion-height"),
      base: map.getPaintProperty(this.layerId, "fill-extrusion-base"),
    };
    const key = JSON.stringify([exprs.filter ?? null, exprs.height ?? null, exprs.base ?? null]);
    if (key === this.exprsKey) return false;
    const first = this.exprsKey === "";
    this.exprs = exprs;
    this.exprsKey = key;
    if (first) return false;
    this.gen++;
    return true;
  }

  /**
   * MapLibre fires `styledata` after a `setPaintProperty`, `setFilter` (and
   * every other style change) is applied: re-read what the meshes are built
   * from, so a changed height, base or filter — a live document update, a
   * page's own call — reaches the buildings and their shadows.
   */
  private onStyleData(): void {
    if (this.status !== "active" && this.status !== "suspended") return;
    if (this.readExprs()) this.map.triggerRepaint();
  }

  private async startAsync(): Promise<void> {
    const map = this.map;
    // Placement reads the live layer order, which is only final once the
    // style has loaded (the spike's silent-placement lesson).
    if (!map.isStyleLoaded()) {
      await new Promise<void>((resolve) => {
        const check = () => {
          if (map.isStyleLoaded()) {
            map.off("idle", check);
            resolve();
          }
        };
        map.on("idle", check);
        map.triggerRepaint();
      });
    }
    const textures = this.def.textures?.(this.params) ?? {};
    for (const [name, src] of Object.entries(textures)) {
      this.textures.push({ name, source: await resolveTexture(map, name, src, this.refuseUrl), tex: null });
    }
    if (this.status !== "pending") return; // detached meanwhile
    this.pool = acquirePool(this.workerUrl);

    const c = map.getCenter();
    const latRad = (c.lat * Math.PI) / 180;
    this.anchorMetresPerMerc = EARTH_CIRCUMFERENCE * Math.cos(latRad);
    // world-metre anchor: the map centre snapped to a 1 km grid, so grids
    // whose period divides 1 km stay put across re-attaches
    const mx = (c.lng + 180) / 360;
    const my = (1 - Math.log(Math.tan(Math.PI / 4 + latRad / 2)) / Math.PI) / 2;
    const snap = (v: number) => (Math.round((v * this.anchorMetresPerMerc) / 1000) * 1000) / this.anchorMetresPerMerc;
    this.anchor = [snap(mx), snap(my)];
    if (this.def.animated) {
      this.gate = new AnimationGate(map.getContainer(), () => {
        if (this.status === "active") map.triggerRepaint();
      });
    }

    this.viewHeight = this.readViewHeight();
    this.on("resize", () => (this.viewHeight = this.readViewHeight()));
    this.on("webglcontextlost", () => this.onContextLost());
    this.on("webglcontextrestored", () => this.onContextRestored());
    this.on("projectiontransition", () => this.onEnvironmentChange());
    this.on("terrain", () => this.onEnvironmentChange());
    this.on("styledata", () => this.onStyleData());

    this.status = "active";
    this.install();
  }

  private on(event: string, fn: (...args: unknown[]) => void): void {
    this.map.on(event as never, fn as never);
    this.listeners.push([event, fn]);
  }

  /** Add the custom layer in the static layer's slot and hide the static layer. */
  private install(): void {
    const map = this.map;
    if (this.shadowOnly) {
      this.stats.placementOk = 1;
      addCaster(map, this);
      return;
    }
    const order = layerOrder(map);
    const idx = order.indexOf(this.layerId);
    this.beforeId = idx >= 0 && idx < order.length - 1 ? order[idx + 1] : undefined;
    if (this.beforeId === this.customLayerId) this.beforeId = order[idx + 2];
    if (!map.getLayer(this.customLayerId)) {
      map.addLayer(this.custom, this.beforeId && map.getLayer(this.beforeId) ? this.beforeId : undefined);
    }
    this.hideStatic();
    const after = layerOrder(map);
    const at = after.indexOf(this.customLayerId);
    const ok = after[at - 1] === this.layerId && (!this.beforeId || after[at + 1] === this.beforeId);
    this.stats.placementOk = ok ? 1 : 0;
    if (!ok) warnOnce(`[effects] ${this.def.type} on "${this.layerId}": could not take the static layer's slot`);
    addCaster(map, this);
  }

  private uninstall(): void {
    const map = this.map;
    removeCaster(map, this);
    try {
      if (map.getLayer(this.customLayerId)) map.removeLayer(this.customLayerId);
    } catch {
      /* the map may already be removed */
    }
    this.showStatic();
  }

  private hideStatic(): void {
    if (this.staticHidden || !this.map.getLayer(this.layerId)) return;
    this.savedOpacity = this.map.getPaintProperty(this.layerId, "fill-extrusion-opacity");
    this.map.setPaintProperty(this.layerId, "fill-extrusion-opacity", 0);
    this.staticHidden = true;
  }

  private showStatic(): void {
    if (!this.staticHidden) return;
    this.staticHidden = false;
    try {
      if (this.map.getLayer(this.layerId)) {
        this.map.setPaintProperty(this.layerId, "fill-extrusion-opacity", this.savedOpacity as never);
      }
    } catch {
      /* the map may already be removed */
    }
  }

  /** Declare absence: warn once, keep the static layer. */
  absent(reason: string): void {
    if (this.status === "absent" || this.status === "detached") return;
    this.reason = reason;
    warnOnce(
      this.shadowOnly
        ? `[effects] "${this.layerId}" casts no ground shadow (${reason}).`
        : `[effects] ${this.def.type} on "${this.layerId}" is not drawn (${reason}); ` +
            "the static layer renders instead — its declared fallback."
    );
    this.status = "absent";
    removeCaster(this.map, this, reason);
    this.teardown();
  }

  private onEnvironmentChange(): void {
    const unsupported = !isMercator(this.map) || hasTerrain(this.map);
    if (unsupported && this.status === "active") {
      this.status = "suspended";
      this.uninstall();
    } else if (!unsupported && this.status === "suspended") {
      this.status = "active";
      this.install();
    }
  }

  private onContextLost(): void {
    // Every GL handle died with the context: drop them all (programs
    // recompile and meshes re-upload on the first frame after restore), and
    // the seam state that patches those meshes' buffers with them.
    this.program = null;
    this.depthProgram = null;
    for (const t of this.textures) t.tex = null;
    this.meshes.clear();
    this.emptyGen.clear();
    this.byCanonical.clear();
    this.ready.clear();
    this.patches.clear();
    this.seams.clear();
    this.noRawFrames = 0;
  }

  /**
   * MapLibre (5.x and 6.x alike) destroys its style on a lost context and,
   * on restore, rebuilds it from the serialization it took at loss: new
   * tile managers, and no custom layers ("cannot be restored"). So the tile
   * view is re-acquired — the old one reads a destroyed manager that never
   * sees a tile again — and the custom layer is added back.
   */
  private onContextRestored(): void {
    const again = () => {
      if (this.status !== "active" && this.status !== "suspended") return;
      if (!this.map.isStyleLoaded()) {
        this.map.once("idle", again);
        this.map.triggerRepaint();
        return;
      }
      const probe = probeTiles(this.map, this.sourceId);
      if (!probe.ok) return this.absent(probe.reason);
      this.tiles = probe.value;
      // The rebuilt static layer carries the opacity it was serialized
      // with: 0 while hidden. Hide it again WITHOUT re-reading that 0 as the
      // layer's own opacity, which detach would then "restore".
      if (this.staticHidden && this.map.getLayer(this.layerId)) {
        this.map.setPaintProperty(this.layerId, "fill-extrusion-opacity", 0);
      }
      // (Re-)registering as a caster puts the ground shadows back too.
      if (this.status === "active" && (this.shadowOnly || !this.map.getLayer(this.customLayerId))) this.install();
    };
    again();
  }

  // ------------------------------------------------------------------ GL

  private initGl(gl: WebGL2RenderingContext): void {
    const fs = buildFragmentShader(
      this.def.fragment,
      this.uniforms,
      this.textures.map((t) => t.name),
      this.layout
    );
    this.program = link(gl, buildVertexShader(this.texels), fs, `effect "${this.def.type}"`);
    this.depthProgram = link(gl, DEPTH_VERTEX_SHADER, DEPTH_FRAGMENT_SHADER, "depth");
    const names = [
      "u_fx_matrix", "u_fx_unit", "u_fx_zt", "u_fx_zex", "u_fx_mpu", "u_fx_origin",
      "u_fx_time", "u_fx_sun", "u_fx_camera", "u_fx_table",
    ];
    this.loc = {};
    this.depthLoc = {};
    for (const n of names) {
      this.loc[n] = gl.getUniformLocation(this.program, n);
      this.depthLoc[n] = gl.getUniformLocation(this.depthProgram, n);
    }
    for (const u of this.uniforms) this.loc[u.name] = gl.getUniformLocation(this.program, u.name);
    for (const t of this.textures) {
      this.loc[t.name] = gl.getUniformLocation(this.program, t.name);
      t.tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t.tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      const s = t.source as { width: number; height: number; data?: Uint8Array | Uint8ClampedArray };
      if (s.data && !(t.source instanceof ImageData)) {
        const data = s.data instanceof Uint8Array ? s.data : new Uint8Array(s.data.buffer, s.data.byteOffset, s.data.byteLength);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, s.width, s.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
      } else {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, t.source as TexImageSource);
      }
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    }
  }

  private upload(gl: WebGL2RenderingContext, key: string, m: MeshData, rawLen: number, zoom: number, gen: number): GpuMesh {
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, m.vertices, gl.STATIC_DRAW);
    const stride = VERTEX_BYTES;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.UNSIGNED_SHORT, false, stride, VB.posz);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.UNSIGNED_SHORT, true, stride, VB.uv);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.HALF_FLOAT, false, stride, VB.fh);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 2, gl.BYTE, true, stride, VB.nrm);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 1, gl.HALF_FLOAT, false, stride, VB.facew);
    gl.enableVertexAttribArray(5);
    gl.vertexAttribIPointer(5, 1, gl.UNSIGNED_INT, stride, VB.fidx);
    const ibo = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    let table: FeatureTable | null = null;
    if (this.texels > 0) {
      table = new FeatureTable(m.table, m.tableTexels);
      table.upload(gl);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
    this.stats.triangles += m.indices.length / 3;
    this.stats.droppedBoundaryWalls += m.droppedBoundaryWalls;
    this.stats.featureRows += m.rows;
    this.stats.promotedRows += m.promoted;
    for (const w of m.warnings) warnOnce(`[effects] ${this.def.type} on "${this.layerId}": ${w}`);
    return {
      key, vao, vbo, ibo, table,
      unit: 1 / m.posScale,
      count: m.indices.length,
      extent: m.extent,
      zoom,
      interp: m.interp,
      rawLen,
      lastUsed: this.frame,
      gen,
    };
  }

  private free(m: GpuMesh | null | undefined): void {
    const gl = this.gl;
    if (!m || !gl) return;
    gl.deleteVertexArray(m.vao);
    gl.deleteBuffer(m.vbo);
    gl.deleteBuffer(m.ibo);
    m.table?.free(gl);
  }

  private freeGl(): void {
    const gl = this.gl;
    if (gl) {
      for (const m of this.meshes.values()) this.free(m);
      if (this.program) gl.deleteProgram(this.program);
      if (this.depthProgram) gl.deleteProgram(this.depthProgram);
      for (const t of this.textures) if (t.tex) gl.deleteTexture(t.tex);
    }
    for (const t of this.textures) t.tex = null;
    this.meshes.clear();
    this.emptyGen.clear();
    this.byCanonical.clear();
    this.patches.clear();
    this.seams.clear();
    this.program = null;
    this.depthProgram = null;
  }

  // ------------------------------------------------------------------ frame

  private render(gl: WebGL2RenderingContext, args: unknown): void {
    const frame = this.prepareFrame(gl, args);
    if (frame) this.drawColour(gl, frame);
  }

  /** This frame's prepared tiles; reset when the frame's task ends. */
  private prepared: PreparedFrame | null | undefined = undefined;
  /** The camera the prepared frame is for: the main matrix and zoom. */
  private readonly preparedKey = new Float64Array(17);
  private resetQueued = false;

  /**
   * Uploads under budget, seam patches, tile selection and the per-tile
   * matrices — once per frame however many passes ask: this layer's
   * `render`, and the shadow layer's `prerender`, which MapLibre runs first
   * (its offscreen pass), so shadows and buildings always draw the same
   * tiles (KTD4). MapLibre runs a frame's passes in one synchronous task,
   * so a microtask marks the frame's end; and the frame is keyed on its
   * camera (the main matrix and zoom), so a second frame in the same task
   * (`map.redraw()` after a `jumpTo`) is prepared afresh.
   */
  prepareFrame(gl: WebGL2RenderingContext, args: unknown): PreparedFrame | null {
    const main = probeMainMatrix(args);
    const zoom = this.map.getZoom();
    const key = this.preparedKey;
    if (this.prepared !== undefined && main && key[16] === zoom) {
      let same = true;
      for (let i = 0; i < 16 && same; i++) same = key[i] === main[i];
      if (same) return this.prepared;
    }
    if (main) for (let i = 0; i < 16; i++) key[i] = main[i]!;
    key[16] = zoom;
    if (!this.resetQueued) {
      this.resetQueued = true;
      queueMicrotask(() => {
        this.resetQueued = false;
        this.prepared = undefined;
      });
    }
    return (this.prepared = this.prepareFrameOnce(gl, args));
  }

  private prepareFrameOnce(gl: WebGL2RenderingContext, args: unknown): PreparedFrame | null {
    this.frame++;
    this.stats.tilesDrawn = 0;
    this.stats.overlapSkipped = 0;
    this.lastDrawn = [];
    if (this.status !== "active") return null;
    const map = this.map;
    const main = probeMainMatrix(args);
    if (!main) {
      setTimeout(() =>
        this.absent("the custom-layer render arguments carry no defaultProjectionData (maplibre-gl 5 required)")
      );
      return null;
    }
    const zoom = map.getZoom();
    if (zoom < this.minzoom || zoom >= this.maxzoom) return null;
    this.gl = gl;
    if (!this.program && !this.shadowOnly) {
      try {
        this.initGl(gl);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setTimeout(() => this.absent(message));
        return null;
      }
    }

    const t0 = performance.now();
    let pending = 0;

    // Finished worker builds: upload under the frame budget (GL work must
    // happen inside render()).
    for (const [key, r] of this.ready) {
      if (performance.now() - t0 > this.budget) {
        pending++;
        break;
      }
      this.free(this.meshes.get(key));
      this.seams.remove(key);
      const { z, x, y } = r.coord.canonical;
      const mesh = r.data ? this.upload(gl, key, r.data, r.rawLen, r.coord.overscaledZ, r.gen) : null;
      this.meshes.set(key, mesh);
      if (mesh) this.emptyGen.delete(key);
      else this.emptyGen.set(key, r.gen);
      if (mesh) this.byCanonical.set(`${z}/${x}/${y}`, mesh);
      if (r.data && r.data.cuts.length && this.stitch) {
        const cuts = readCuts(r.data.cuts);
        this.stats.cutWalls += cuts.length;
        this.seams.add(
          key,
          { z, x, y },
          r.data.extent,
          cuts,
          r.data.vertices,
          this.tiles.reencoded(r.coord) ? REENCODED_DRIFT_UNITS : 0,
          // promoted rows are zoom-stable already: kept out of the union
          mesh?.table ? (fidx) => (mesh.table!.promoted(fidx) ? undefined : mesh.table!.hash(fidx)) : undefined
        );
      }
      this.ready.delete(key);
      this.stats.builds++;
      this.stats.buildMs += r.ms;
    }
    // One union pass for every upload above (and last frame's evictions).
    this.seams.unify();
    // Seam patches for uploaded meshes.
    if (this.patches.size) {
      for (const [key, list] of this.patches) {
        const mesh = this.meshes.get(key);
        if (mesh) {
          gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vbo);
          for (const p of list) gl.bufferSubData(gl.ARRAY_BUFFER, p.vi * VERTEX_BYTES, p.verts);
        }
      }
      this.patches.clear();
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }
    this.stats.seamGroupsResolved = this.seams.resolvedGroups;
    this.stats.seamWallsPatched = this.seams.patchedWalls;
    // Feature tables whose hashes the seam union changed: one upload each.
    if (this.texels > 0) {
      for (const m of this.meshes.values()) if (m?.table?.flush(gl)) this.stats.tablePatches++;
      gl.bindTexture(gl.TEXTURE_2D, null);
    }

    // Heights: metres → mercator at the map centre (what fill-extrusion
    // does), × the effect's height scale.
    const lat = (map.getCenter().lat * Math.PI) / 180;
    const zMerc = 1 / (EARTH_CIRCUMFERENCE * Math.cos(lat));
    const zex = this.def.heightScale?.(zoom, this.params) ?? 1;
    type Candidate = { mesh: GpuMesh; z: number; x: number; y: number; wrap: number; overscaledZ: number };
    const candidates: Candidate[] = [];
    const drawn = new Set<string>();
    const pushDraw = (mesh: GpuMesh, z: number, x: number, y: number, wrap: number) => {
      const dk = `${mesh.key}@${wrap}`;
      if (drawn.has(dk)) return;
      drawn.add(dk);
      mesh.lastUsed = this.frame;
      candidates.push({ mesh, z, x, y, wrap, overscaledZ: mesh.zoom });
    };
    /**
     * While a tile builds, draw what MapLibre would: the same tile at
     * another zoom, the nearest cached ancestor, else whichever cached
     * children exist — no holes, no pops.
     */
    const fallback = (z: number, x: number, y: number, wrap: number): boolean => {
      const same = this.byCanonical.get(`${z}/${x}/${y}`);
      if (same) {
        pushDraw(same, z, x, y, wrap);
        return true;
      }
      for (let dz = 1; dz <= 4 && z - dz >= 0; dz++) {
        const m = this.byCanonical.get(`${z - dz}/${x >> dz}/${y >> dz}`);
        if (m) {
          pushDraw(m, z - dz, x >> dz, y >> dz, wrap);
          return true;
        }
      }
      let any = false;
      for (let i = 0; i < 4; i++) {
        const cx = x * 2 + (i & 1), cy = y * 2 + (i >> 1);
        const m = this.byCanonical.get(`${z + 1}/${cx}/${cy}`);
        if (m) {
          pushDraw(m, z + 1, cx, cy, wrap);
          any = true;
        }
      }
      return any;
    };

    let loadedWithoutBytes = 0;
    let loadedTiles = 0;
    for (const coord of this.tiles.coords()) {
      const { z, x, y } = coord.canonical;
      const key = `${coord.overscaledZ}/${z}/${x}/${y}`;
      const raw = this.tiles.raw(coord);
      if (this.tiles.loaded(coord)) {
        loadedTiles++;
        if (!raw) loadedWithoutBytes++;
      }
      let mesh = this.meshes.get(key);
      const stale =
        mesh !== undefined && mesh !== null && raw !== null && (mesh.rawLen !== raw.byteLength || mesh.gen !== this.gen);
      // a tile that built to nothing under the old expressions may build to something now
      const emptyStale = mesh === null && raw !== null && this.emptyGen.get(key) !== this.gen;
      if (raw && (mesh === undefined || stale || emptyStale) && !this.building.has(key) && !this.ready.has(key) && this.pool) {
        this.building.add(key);
        const rawLen = raw.byteLength;
        const gen = this.gen;
        this.pool
          .build({
            // a copy: the bytes are MapLibre's and must not be transferred away
            raw: raw.slice(0),
            sourceLayer: this.sourceLayer,
            ...this.exprs,
            rootKey: `layers.${this.layerId}`,
            ...(this.promoteId ? { promoteId: this.promoteId } : {}),
            ...(this.layout.slots.length ? { attributes: this.def.attributes, bindings: this.bindings } : {}),
            // an effect that reads no table: no hashes, no bindings evaluated
            ...(this.texels > 0 ? {} : { table: false }),
            z, x, y,
            zoom: coord.overscaledZ,
          })
          .then((r) => this.ready.set(key, { data: r.mesh, rawLen, ms: r.ms, coord, gen }))
          .catch((err: unknown) => {
            const message = err instanceof Error ? err.message : String(err);
            if (err instanceof WorkerUnavailableError) this.absent(message);
            else this.absent(`the static layer's expressions could not be evaluated: ${message}`);
          })
          .finally(() => {
            this.building.delete(key);
            if (this.status === "active") map.triggerRepaint();
          });
      }
      // No bytes yet = MapLibre is still loading the tile; its arrival
      // triggers a render on its own, so no repaint request here.
      mesh = this.meshes.get(key);
      if (mesh) pushDraw(mesh, z, x, y, coord.wrap);
      else if (mesh === undefined && fallback(z, x, y, coord.wrap)) this.stats.fallbackDraws++;
    }
    // Loaded tiles that never expose their bytes mean the internal is gone.
    if (loadedTiles > 0 && loadedWithoutBytes === loadedTiles) {
      if (++this.noRawFrames > 30) {
        setTimeout(() => this.absent("MapLibre's tiles expose no raw bytes (tile.latestRawTileData)"));
        return null;
      }
    } else this.noRawFrames = 0;
    this.stats.maxFrameUploadMs = Math.max(this.stats.maxFrameUploadMs, performance.now() - t0);

    // One tile level per area: no parent drawn over its own children.
    const chosen = this.dedupe ? selectTiles(candidates) : candidates;
    this.stats.overlapSkipped = candidates.length - chosen.length;
    this.lastDrawn = chosen;
    const draws: FrameDraw[] = [];
    const T = this.T, M = this.M;
    for (const { mesh, z, x, y, wrap } of chosen) {
      const n = 2 ** z;
      const s = 1 / (n * mesh.extent);
      T.fill(0);
      T[0] = s;
      T[5] = s;
      T[10] = zMerc;
      T[15] = 1;
      T[12] = (x + wrap * n) / n;
      T[13] = y / n;
      mul(M, main, T);
      draws.push({
        mesh,
        matrix: Float32Array.from(M),
        mpu: this.anchorMetresPerMerc / (n * mesh.extent),
        groundMpu: 1 / (zMerc * n * mesh.extent),
        origin: [
          ((x + wrap * n) / n - this.anchor[0]) * this.anchorMetresPerMerc,
          -(y / n - this.anchor[1]) * this.anchorMetresPerMerc,
        ],
      });
    }

    // Evict meshes unused for ~10 s of frames once the cache grows.
    if (this.meshes.size > 96) {
      for (const [k, m] of this.meshes) {
        if (!m || this.frame - m.lastUsed > 600) {
          this.free(m);
          this.meshes.delete(k);
          this.emptyGen.delete(k);
          this.seams.remove(k);
          if (m) {
            const c = k.split("/").slice(1).join("/");
            if (this.byCanonical.get(c) === m) this.byCanonical.delete(c);
          }
        }
      }
      // the evicted pieces' neighbours revert to their own hashes
      this.seams.unify();
    }
    this.stats.meshes = this.meshes.size;

    // Tables the union changed after this frame's flush (an eviction's
    // reverts) upload on the next frame: ask for it, even on an idle map.
    let tablesPending = 0;
    if (this.texels > 0) for (const m of this.meshes.values()) if (m?.table?.pending) tablesPending++;
    this.pendingWork = pending + this.building.size + this.ready.size + tablesPending;
    if (pending > 0 || this.ready.size > 0 || this.patches.size > 0 || tablesPending > 0 || this.gate?.running) {
      map.triggerRepaint();
    }
    return { draws, zoom, zex };
  }

  /** The depth prepass and the effect's colour pass over a prepared frame. */
  private drawColour(gl: WebGL2RenderingContext, { draws, zoom, zex }: PreparedFrame): void {
    const map = this.map;
    if (this.cull) {
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
      // walls and roofs are wound clockwise seen from outside
      gl.frontFace(gl.CW);
    } else gl.disable(gl.CULL_FACE);

    const setCommon = (loc: Record<string, WebGLUniformLocation | null>, d: (typeof draws)[number]) => {
      gl.uniformMatrix4fv(loc["u_fx_matrix"]!, false, d.matrix);
      gl.uniform1f(loc["u_fx_unit"]!, d.mesh.unit);
      // One blend factor for the vertex's own height: the height's when it
      // varies with zoom, else the base's (when only one of the two varies,
      // the other's lo == hi and any factor is exact; both zoom-dependent
      // with different curve types is approximated by the height's curve).
      const { height, base } = d.mesh.interp;
      gl.uniform1f(loc["u_fx_zt"]!, zoomFactor(height.zoomDependent ? height : base, zoom, d.mesh.zoom));
    };

    const opaque = this.blend === "opaque";
    if (this.prepass && opaque && draws.length) {
      gl.useProgram(this.depthProgram);
      gl.uniform1f(this.depthLoc["u_fx_zex"]!, zex);
      gl.colorMask(false, false, false, false);
      for (const d of draws) {
        setCommon(this.depthLoc, d);
        gl.bindVertexArray(d.mesh.vao);
        gl.drawElements(gl.TRIANGLES, d.mesh.count, gl.UNSIGNED_INT, 0);
      }
      gl.colorMask(true, true, true, true);
    }

    gl.useProgram(this.program);
    gl.uniform1f(this.loc["u_fx_zex"]!, zex);
    gl.uniform1f(this.loc["u_fx_time"]!, this.gate ? this.gate.time() : 0);
    const sun = this.sun.read(map);
    gl.uniform3f(this.loc["u_fx_sun"]!, sun[0], sun[1], sun[2]);
    this.camera = this.cameraMetres();
    gl.uniform3f(this.loc["u_fx_camera"]!, this.camera[0], this.camera[1], this.camera[2]);
    for (const u of this.uniforms) {
      const l = this.loc[u.name];
      if (!l) continue;
      if (u.type === "float") gl.uniform1f(l, u.value[0]!);
      else if (u.type === "bool") gl.uniform1i(l, u.value[0]!);
      else if (u.type === "vec2") gl.uniform2fv(l, u.value);
      else if (u.type === "vec3") gl.uniform3fv(l, u.value);
      else gl.uniform4fv(l, u.value);
    }
    this.textures.forEach((t, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t.tex);
      const l = this.loc[t.name];
      if (l) gl.uniform1i(l, unit);
    });
    const tableUnit = this.textures.length;
    if (this.texels > 0) {
      gl.activeTexture(gl.TEXTURE0 + tableUnit);
      gl.uniform1i(this.loc["u_fx_table"]!, tableUnit);
    }
    if (!opaque) {
      // R7: the effect's own surfaces all draw; MapLibre's depth still hides them
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, this.blend === "additive" ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
    }
    for (const d of draws) {
      setCommon(this.loc, d);
      gl.uniform1f(this.loc["u_fx_mpu"]!, d.mpu);
      gl.uniform2f(this.loc["u_fx_origin"]!, d.origin[0], d.origin[1]);
      if (this.texels > 0) gl.bindTexture(gl.TEXTURE_2D, (d.mesh as GpuMesh).table?.tex ?? null);
      gl.bindVertexArray(d.mesh.vao);
      gl.drawElements(gl.TRIANGLES, d.mesh.count, gl.UNSIGNED_INT, 0);
    }
    if (!opaque) {
      gl.depthMask(true);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }
    this.stats.tilesDrawn = draws.length;
    gl.bindVertexArray(null);
    gl.disable(gl.CULL_FACE);
    if (this.texels > 0) gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
  }

  /**
   * The camera in `i.world`'s frame (R6): metres from the anchor, x east,
   * y north, z up. MapLibre has no `getFreeCameraOptions()` (Mapbox GL's),
   * and 6.x moved the transform off the map, so this is MapLibre's own
   * camera placement from the public camera state: the camera sits
   * `0.5 / tan(fov / 2) × height` pixels from the centre, tilted back by the
   * pitch, opposite the bearing.
   */
  private cameraMetres(): [number, number, number] {
    const map = this.map as unknown as {
      getVerticalFieldOfView?(): number;
      getCenterElevation?(): number;
    };
    const fov = map.getVerticalFieldOfView?.() ?? 36.87;
    const height = this.viewHeight || (this.viewHeight = this.readViewHeight());
    if (!height || !Number.isFinite(fov)) return this.camera;
    const c = this.map.getCenter();
    const latRad = (c.lat * Math.PI) / 180;
    const pixelsToCentre = (0.5 / Math.tan((fov * Math.PI) / 360)) * height;
    const metresPerPixel = (EARTH_CIRCUMFERENCE * Math.cos(latRad)) / (512 * 2 ** this.map.getZoom());
    const d = pixelsToCentre * metresPerPixel;
    const pitch = (this.map.getPitch() * Math.PI) / 180;
    const bearing = (this.map.getBearing() * Math.PI) / 180;
    const mx = (c.lng + 180) / 360;
    const my = (1 - Math.log(Math.tan(Math.PI / 4 + latRad / 2)) / Math.PI) / 2;
    const back = d * Math.sin(pitch);
    return [
      (mx - this.anchor[0]) * this.anchorMetresPerMerc - back * Math.sin(bearing),
      -(my - this.anchor[1]) * this.anchorMetresPerMerc - back * Math.cos(bearing),
      (map.getCenterElevation?.() ?? 0) + d * Math.cos(pitch),
    ];
  }

  private readViewHeight(): number {
    return this.map.getCanvas().clientHeight || this.map.getContainer().clientHeight;
  }

  // ------------------------------------------------------------------ handle

  /** The unified `i.feature` hash of a mesh's feature row, for tests. */
  featureRows(): Array<{ meshKey: string; z: number; x: number; y: number; hashes: number[] }> {
    const out = [];
    for (const [key, m] of this.meshes) {
      if (!m?.table) continue;
      const [, z, x, y] = key.split("/").map(Number);
      const n = m.table.data.length / (m.table.texels * 4);
      const hashes: number[] = [];
      for (let i = 0; i < n; i++) hashes.push(m.table.hash(i));
      out.push({ meshKey: key, z: z!, x: x!, y: y!, hashes });
    }
    return out;
  }

  seamReport() {
    return this.seams.report();
  }

  /** The `i.camera` uploaded with the last frame. */
  cameraVector() {
    return this.camera;
  }

  /** `i.world`'s anchor (mercator) and scale, for tests. */
  worldFrame() {
    return { anchor: [...this.anchor], metresPerMerc: this.anchorMetresPerMerc };
  }

  /** The `i.sun` uploaded with the last frame. */
  sunVector() {
    return this.sun.current;
  }

  /** The animation gate's state (null for a static effect). */
  animation() {
    return this.gate?.snapshot() ?? null;
  }

  drawnTiles() {
    return this.lastDrawn.map(({ z, x, y, wrap, overscaledZ }) => ({ z, x, y, wrap, overscaledZ }));
  }

  readyPromise(): Promise<void> {
    return new Promise<void>((resolve) => {
      const poll = () => {
        if (this.status === "absent" || this.status === "detached" || this.status === "suspended") return resolve();
        const map = this.map;
        const zoom = map.getZoom();
        const idleOk =
          this.status === "active" &&
          this.pendingWork === 0 &&
          this.ready.size === 0 &&
          this.building.size === 0 &&
          map.loaded() &&
          (this.stats.builds > 0 || zoom < this.minzoom || zoom >= this.maxzoom);
        if (idleOk) resolve();
        else {
          map.once("idle", poll);
          map.triggerRepaint();
        }
      };
      poll();
    });
  }

  private teardown(): void {
    this.gate?.dispose();
    this.gate = null;
    for (const [event, fn] of this.listeners) this.map.off(event as never, fn as never);
    this.listeners.length = 0;
    this.uninstall();
    if (this.pool) releasePool(this.pool);
    this.pool = null;
  }

  detach(): void {
    if (this.status === "detached") return;
    const wasAbsent = this.status === "absent";
    this.status = "detached";
    if (!wasAbsent) this.teardown();
  }
}

/**
 * The extrusions backend: shader effects on `fill-extrusion` layers.
 *
 * @experimental
 */
export const extrusions: Backend = {
  name: "extrusions",
  layerTypes: ["fill-extrusion"],
  attach<P>(ctx: BackendContext<P>): BackendHandle {
    const fx = new ExtrusionEffect(ctx as BackendContext<unknown>);
    fx.start();
    return {
      get active() {
        return fx.status === "active" || fx.status === "pending";
      },
      get reason() {
        return fx.reason;
      },
      get stats() {
        return fx.stats;
      },
      get customLayerId() {
        return fx.customLayerId;
      },
      get beforeId() {
        return fx.beforeId;
      },
      debug: {
        seams: () => fx.seamReport(),
        drawnTiles: () => fx.drawnTiles(),
        sun: () => [...fx.sunVector()],
        camera: () => [...fx.cameraVector()],
        // i.world's frame: metres = (mercator - anchor) × metresPerMerc, y flipped north
        worldFrame: () => fx.worldFrame(),
        features: () => fx.featureRows(),
        animation: () => fx.animation(),
      },
      ready: () => fx.readyPromise(),
      detach: () => fx.detach(),
    } as BackendHandle;
  },
};

/** The definition behind a shadow-only caster: it is never compiled or drawn. */
const CASTER: EffectDefinition<unknown> = {
  type: "shadow-caster",
  backend: extrusions,
  params: { safeParse: () => ({ success: true, data: {} }) } as never,
  fragment: "",
  fallback: (_p, layer) => layer,
};

/**
 * A plain `fill-extrusion` layer that casts ground shadows and nothing else
 * (`shadows.layers`, ml-3mwb U7): meshed like an effect layer so the shadow
 * pass can draw it, with no colour pass and its static layer left as drawn.
 * Declares absence as an effect does (one warning). @internal
 */
export function attachShadowCaster(map: MapLibreMap, layerId: string, options: BackendContext<unknown>["options"] = {}) {
  const fx = new ExtrusionEffect({ map, layerId, definition: CASTER, params: {}, options }, true);
  fx.start();
  return {
    get active() {
      return fx.status === "active" || fx.status === "pending";
    },
    get reason() {
      return fx.reason;
    },
    get stats() {
      return fx.stats;
    },
    ready: () => fx.readyPromise(),
    detach: () => fx.detach(),
  };
}
