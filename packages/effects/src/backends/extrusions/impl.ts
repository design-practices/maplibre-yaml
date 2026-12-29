/**
 * @file The extrusions backend's implementation — shader effects on fill-extrusion layers
 * @module @maplibre-yaml/effects/backends/extrusions
 *
 * @description
 * The stable-named lazy entry `backends/extrusions.js` (KTD14): the
 * `backends.extrusions` stub (backend.ts) imports it on the first
 * extrusion effect or shadow-only caster, so a page without one never
 * fetches it.
 *
 * Graduated from the U12 spike's route 2 (ml-rzm; D-A1): one MapLibre
 * `CustomLayerInterface` (`renderingMode: "3d"`, sharing MapLibre's depth
 * buffer) per effect layer, inserted in the static layer's slot — directly
 * above it, below whatever was above it (labels stay on top). The static
 * layer is hidden with `fill-extrusion-opacity: 0` (not `visibility: none`,
 * which would stop MapLibre loading the source's tiles when nothing else
 * uses it) and restored on detach — the page's later edits to the static
 * layer followed (backends/shared/static-layer.ts: `visibility: none`
 * stops the effect drawing; a new opacity is what detach restores; a new
 * filter, height or base rebuilds the meshes).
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
 * - **Robustness:** after a WebGL context loss the effect re-acquires the
 *   rebuilt style's tiles and re-adds its layer (static-layer.ts);
 *   3D terrain, a missing internal, a worker that cannot load, a shader
 *   that does not compile, or a texture that never arrives (or whose URL
 *   the host's `refuseUrl` refuses, never requested) each declare absence
 *   — one warning, static layer visible.
 * - **On a globe map** (ml-chh.20): the backend decides by the projection
 *   variant MapLibre draws each frame (`args.shaderData`), not the
 *   projection type. On the `mercator` variant — a Mercator map, and a
 *   globe map from about z12 up — it draws and casts with today's programs
 *   and meshes, unchanged. On the sphere and through the transition (U5) it
 *   draws through the lazy globe chunk (backends/globe.js, shared/globe.ts
 *   `GlobePrograms`: one for the colour pass and one for the depth prepass,
 *   `FX_PROJECT` as `projectTileFor3D`, each tile's projection uniforms with
 *   the metres → mercator height factor in its fallback matrix, so heights
 *   reach the GPU in metres for both — MapLibre's static fill-extrusion on
 *   the globe, far side included, D7), fetched on the first such frame —
 *   the static layer shows until it arrives, without a warning — with
 *   meshes cut on MapLibre's fill-extrusion grid (the request's
 *   `granularity`, 128 / 2^z and at least 2), cached apart (`…~g`;
 *   `drawFallback` draws the tile's other mesh while one builds). The
 *   `i.*` inputs are the Mercator ones (KTD5). Ground shadows draw only on
 *   the `mercator` variant (D3: the shadow layer skips the sphere,
 *   silently). The depth prepass's stages are depth-stage.ts.
 */

import type { Map as MapLibreMap, CustomLayerInterface } from "maplibre-gl";
import type { Backend, BackendContext, BackendHandle, EffectDefinition, TextureSource } from "../../contract";
import { DEPTH_VERTEX_SHADER, DEPTH_FRAGMENT_SHADER } from "./depth-stage";
import {
  buildVertexShader,
  tableTexels,
  buildFragmentShader,
  resolveUniform,
  checkUniformName,
  type ResolvedUniform,
} from "../../glsl";
import { warnOnce } from "../../log";
import { SunTracker } from "../../light";
import { AnimationGate } from "../../animation";
import { probeTiles, probeMainMatrix, type TileView, type TileCoord } from "./adapter";
import { effectsUnsupported, runtimeFloor, notDrawnWarning } from "../shared/guard";
import { StaticLayer, type Status } from "../shared/static-layer";
import { isMercatorVariant } from "../shared/projection";
import type { GlobePrograms, patchSplits } from "../shared/globe";
import { acquirePool, releasePool, WorkerUnavailableError, type MeshWorkerPool } from "./workers";
import { readCuts, type MeshData } from "./mesh-build";
import { VERTEX_BYTES, VB } from "./vertex-format";
import { zoomFactor } from "./interp";
import { SeamRegistry } from "./seams";
import { FeatureTable, attributeLayout, type AttributeLayout } from "../shared/feature-table";
import { selectTiles } from "./tile-select";
import { addCaster, removeCaster, type FrameDraw, type PreparedFrame, type ShadowCaster } from "./casters";
import { link, resolveTexture } from "../shared/gl";
import { meshEvictions, cachedBytes } from "../shared/mesh-cache";
import { sceneBlock } from "../shared/block";
import {
  EARTH_CIRCUMFERENCE,
  cameraMetres,
  viewHeight,
  uploadTexture,
  setUniforms,
  worldAnchor,
  placeTile,
  drawFallback,
  type WorldAnchor,
} from "../shared/pipeline";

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
  /** GPU bytes it holds: vertices, indices and its feature table (the cache's byte budget). */
  bytes: number;
  /** The tile's feature table (null when the effect reads none). */
  table: FeatureTable | null;
  /** Its heights' scale (mesh-build.ts `MeshData.zs`; 1 but on the globe past 4096 m). */
  zs: number;
  /** A subdivided mesh's wall cuts, for the seam patches (mesh-build.ts `MeshData.splits`). */
  splits?: Float64Array;
}

/** The lazy globe chunk (backends/globe.js), once loaded: its patch helper, and the colour pass's and the depth prepass's programs. */
interface Globe {
  patch: typeof patchSplits;
  p: GlobePrograms;
  d: GlobePrograms;
}

interface Texture {
  name: string;
  source: Exclude<TextureSource, string>;
  tex: WebGLTexture | null;
}

class ExtrusionEffect implements ShadowCaster {
  status: Status = "pending";
  reason?: string;
  customLayerId: string;
  get beforeId(): string | undefined {
    return this.slot.beforeId;
  }
  readonly stats = {
    tilesDrawn: 0,
    meshes: 0,
    builds: 0,
    buildMs: 0,
    /** GPU bytes the mesh cache holds (vertices, indices, feature tables). */
    meshBytes: 0,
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
  private exprsKey = "";
  /** Bumped when the static layer's filter/height/base change: meshes of an older generation rebuild. */
  private gen = 0;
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
  private readonly slot: StaticLayer;
  /** The globe chunk: undefined before the first sphere frame, 0 while it loads. */
  private globe?: Globe | 0;
  private fs = "";
  private anchor: WorldAnchor = { merc: [0, 0], metresPerMerc: 1 };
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
  /** Tile key → the generation its in-flight build was posted under. */
  private readonly building = new Map<string, number>();
  /** Tile key → the generation its cached mesh (or null) was built under. */
  private readonly meshGen = new Map<string, number>();
  private readonly ready = new Map<
    string,
    { data: MeshData | null; rawLen: number; ms: number; coord: TileCoord; gen: number }
  >();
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
    this.slot = new StaticLayer(
      this.map,
      this.layerId,
      this.custom,
      "fill-extrusion-opacity",
      `${this.def.type} on "${this.layerId}"`,
      (ok) => (this.stats.placementOk = ok ? 1 : 0)
    );
  }

  /** The layer the ground shadows go directly below: its own layer, or the static one when it only casts. */
  get slotId(): string {
    return this.shadowOnly ? this.layerId : this.customLayerId;
  }

  /**
   * Whether the building a reader sees is shown: the static layer (one
   * check, StaticLayer.visible — the colour pass and the shadow pass read
   * the same) and, for an effect, its own `::fx-` layer, are not
   * `visibility: none`.
   */
  visible(): boolean {
    if (!this.slot.visible) return false;
    if (this.shadowOnly) return true;
    const map = this.map as MapLibreMap & { getLayoutProperty?: (id: string, p: string) => unknown };
    if (typeof map.getLayoutProperty !== "function") return true;
    try {
      return !map.getLayer(this.customLayerId) || map.getLayoutProperty(this.customLayerId, "visibility") !== "none";
    } catch {
      return true; // a layer mid-removal: treat as shown
    }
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
    const unsupported = effectsUnsupported(map, "extrusion");
    if (unsupported) return unsupported;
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
   * worker evaluates them. True when they changed since the last read (not
   * on the first): the caller bumps the generation and the meshes built
   * from the old ones rebuild (a stale mesh keeps drawing until its
   * replacement uploads, so nothing pops).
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
    return !first;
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

    // world-metre anchor: the map centre snapped to a 1 km grid, so grids
    // whose period divides 1 km stay put across re-attaches
    this.anchor = worldAnchor(map);
    if (this.def.animated) {
      this.gate = new AnimationGate(map.getContainer(), () => {
        if (this.status === "active") map.triggerRepaint();
      });
    }

    this.viewHeight = viewHeight(map);
    this.on("resize", () => (this.viewHeight = viewHeight(map)));
    this.on("webglcontextlost", () => this.onContextLost());
    // (Re-)registering as a caster on restore puts the ground shadows back too.
    this.on("webglcontextrestored", () =>
      this.slot.restored(
        () => this.status,
        () => this.reprobe(),
        (reason) => this.absent(reason),
        () => this.install()
      )
    );
    this.on("styledata", () => this.onStyleData());
    this.on("projectiontransition", () => this.onEnvironmentChange());
    this.on("terrain", () => this.onEnvironmentChange());

    this.status = "active";
    this.install();
  }

  private on(event: string, fn: (...args: unknown[]) => void): void {
    this.map.on(event as never, fn as never);
    this.listeners.push([event, fn]);
  }

  /**
   * Take the static layer's slot (StaticLayer) and register as a shadow
   * caster; a shadow-only caster has no custom layer and only registers.
   */
  private install(): void {
    if (!this.shadowOnly) this.reason = undefined;
    if (this.shadowOnly) this.stats.placementOk = 1;
    else this.slot.install();
    addCaster(this.map, this);
  }

  private uninstall(): void {
    removeCaster(this.map, this);
    if (!this.shadowOnly) this.slot.uninstall();
  }

  /** Declare absence: warn once, keep the static layer. */
  absent(reason: string): void {
    if (this.status === "absent" || this.status === "detached") return;
    this.reason = reason;
    warnOnce(
      this.shadowOnly
        ? `[effects] "${this.layerId}" casts no ground shadow (${reason}).`
        : notDrawnWarning(this.def.type, this.layerId, reason)
    );
    this.status = "absent";
    removeCaster(this.map, this, reason);
    this.teardown();
  }

  /**
   * The first sphere frame: import the globe chunk once, showing the static
   * layer (one task later: MapLibre allows no style edit inside its frame)
   * until it arrives, without a warning; then hide it and draw.
   */
  private loadGlobe(): void {
    this.globe = 0;
    setTimeout(() => this.globe || this.slot.show());
    import("../shared/globe").then(
      (m) => {
        const fail = (message: string) => this.absent(message);
        this.globe = { patch: m.patchSplits, p: new m.GlobePrograms({ link }, fail), d: new m.GlobePrograms({ link }, fail) };
        if (this.status !== "active") return;
        this.slot.hide();
        this.map.triggerRepaint();
      },
      (err: unknown) => this.absent(`the globe projection could not load (${String(err)})`)
    );
  }

  private onEnvironmentChange(): void {
    const unsupported = effectsUnsupported(this.map, "extrusion") !== undefined;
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
    if (this.globe) for (const p of [this.globe.p, this.globe.d]) p.dispose();
    for (const t of this.textures) t.tex = null;
    this.prepared = undefined; // its draws name the dead meshes
    this.meshes.clear();
    this.meshGen.clear();
    this.byCanonical.clear();
    this.ready.clear();
    this.patches.clear();
    this.seams.clear();
    this.noRawFrames = 0;
  }

  /** Re-acquire the tile view (after a context restore, StaticLayer.restored); a reason when the internals are gone. */
  private reprobe(): string | undefined {
    const probe = probeTiles(this.map, this.sourceId);
    if (!probe.ok) return probe.reason;
    this.tiles = probe.value;
    return undefined;
  }

  /**
   * The page edited the style: follow the static layer's visibility and
   * opacity (StaticLayer.sync), and rebuild every tile when its filter,
   * height or base changed.
   */
  private onStyleData(): void {
    if (this.status !== "active" && this.status !== "suspended") return;
    // the static layer's visibility and an opacity edit (StaticLayer.sync);
    // a shadow-only caster never hid its layer, so only visibility applies
    const shown = this.slot.sync();
    if (this.readExprs()) {
      this.gen++;
      this.ready.clear();
      this.prepared = undefined; // a frame prepared under the old style is not this one
      this.map.triggerRepaint();
    } else if (shown) {
      this.prepared = undefined;
      this.map.triggerRepaint();
    }
  }

  // ------------------------------------------------------------------ GL

  private initGl(gl: WebGL2RenderingContext): void {
    const fs = (this.fs = buildFragmentShader(
      this.def.fragment,
      this.uniforms,
      this.textures.map((t) => t.name),
      this.layout
    ));
    this.program = link(gl, buildVertexShader(this.texels), fs, `effect "${this.def.type}"`);
    this.depthProgram = link(gl, DEPTH_VERTEX_SHADER, DEPTH_FRAGMENT_SHADER, "depth");
    const names = [
      "u_fx_matrix", "u_fx_unit", "u_fx_zt", "u_fx_zex", "u_fx_mpu", "u_fx_origin",
      "u_fx_time", "u_fx_sun", "u_fx_camera", "u_fx_table", "u_fx_block",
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
      t.tex = uploadTexture(gl, t.source);
    }
  }

  private upload(gl: WebGL2RenderingContext, key: string, m: MeshData, rawLen: number, zoom: number): GpuMesh {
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
      zs: m.zs ?? 1,
      splits: m.splits,
      unit: 1 / m.posScale,
      count: m.indices.length,
      extent: m.extent,
      zoom,
      interp: m.interp,
      rawLen,
      lastUsed: this.frame,
      bytes: m.vertices.byteLength + m.indices.byteLength + (table?.data.byteLength ?? 0),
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
      if (this.globe) for (const p of [this.globe.p, this.globe.d]) p.dispose(gl);
      for (const t of this.textures) if (t.tex) gl.deleteTexture(t.tex);
    }
    for (const t of this.textures) t.tex = null;
    this.meshes.clear();
    this.meshGen.clear();
    this.byCanonical.clear();
    this.patches.clear();
    this.seams.clear();
    this.program = null;
    this.depthProgram = null;
  }

  // ------------------------------------------------------------------ frame

  private render(gl: WebGL2RenderingContext, args: unknown): void {
    const frame = this.prepareFrame(gl, args);
    if (frame) this.drawColour(gl, frame, args);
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
    // the sphere (or the transition) before the globe chunk arrives: nothing drawn, the static layer shown
    if (!this.globe && !isMercatorVariant(args)) {
      if (this.globe === undefined && !this.shadowOnly) this.loadGlobe();
      this.stats.tilesDrawn = 0;
      this.lastDrawn = [];
      return null;
    }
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
    // a static layer the page hid (visibility: none) draws and casts nothing
    if (this.status !== "active" || !this.slot.visible) return null;
    const map = this.map;
    const main = probeMainMatrix(args);
    if (!main) {
      setTimeout(() => this.absent(runtimeFloor())); // maplibre-gl 4's bare matrix, on a map that did not say its version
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
      // patches queued for the mesh this one replaces would land on the new buffer at the old offsets
      this.patches.delete(key);
      const { z, x, y } = r.coord.canonical;
      const mesh = r.data ? this.upload(gl, key, r.data, r.rawLen, r.coord.overscaledZ) : null;
      this.meshes.set(key, mesh);
      this.meshGen.set(key, r.gen);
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
          for (const p of list) {
            gl.bufferSubData(gl.ARRAY_BUFFER, p.vi * VERTEX_BYTES, p.verts);
            // a subdivided mesh exists only once the globe chunk has loaded
            if (mesh.splits) (this.globe as Globe).patch(gl, p.vi, p.verts, mesh.splits);
          }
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
    // While a tile builds, draw what MapLibre would (pipeline.ts drawFallback).
    const lookup = (k: string) => this.byCanonical.get(k);

    let loadedWithoutBytes = 0;
    let loadedTiles = 0;
    const sphere = !isMercatorVariant(args);
    for (const coord of this.tiles.coords()) {
      const { z, x, y } = coord.canonical;
      // MapLibre's fill-extrusion granularity on the sphere (its fill setting); none on mercator
      const g = sphere ? Math.max((128 / 2 ** z) | 0, 2) : 0;
      const key = `${coord.overscaledZ}/${z}/${x}/${y}${g ? `~${g}` : ""}`;
      const raw = this.tiles.raw(coord);
      if (this.tiles.loaded(coord)) {
        loadedTiles++;
        if (!raw) loadedWithoutBytes++;
      }
      let mesh = this.meshes.get(key);
      const stale =
        mesh !== undefined &&
        (this.meshGen.get(key) !== this.gen || (mesh !== null && raw !== null && mesh.rawLen !== raw.byteLength));
      // (a tile that built to nothing under older expressions is stale too: it may build to something now)
      const gen = this.gen;
      if (raw && (mesh === undefined || stale) && this.building.get(key) !== gen && !this.ready.has(key) && this.pool) {
        this.building.set(key, gen);
        const rawLen = raw.byteLength;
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
            granularity: g,
            ...(this.tiles.reencoded(coord) ? { drift: REENCODED_DRIFT_UNITS } : {}),
          })
          .then((r) => {
            // built under expressions the page has since replaced: dropped, the tile rebuilds
            if (gen === this.gen) this.ready.set(key, { data: r.mesh, rawLen, ms: r.ms, coord, gen });
          })
          .catch((err: unknown) => {
            const message = err instanceof Error ? err.message : String(err);
            if (err instanceof WorkerUnavailableError) this.absent(message);
            else this.absent(`the static layer's expressions could not be evaluated: ${message}`);
          })
          .finally(() => {
            if (this.building.get(key) === gen) this.building.delete(key);
            if (this.status === "active") map.triggerRepaint();
          });
      }
      // No bytes yet = MapLibre is still loading the tile; its arrival
      // triggers a render on its own, so no repaint request here.
      mesh = this.meshes.get(key);
      if (mesh) pushDraw(mesh, z, x, y, coord.wrap);
      else if (mesh === undefined && drawFallback(lookup, z, x, y, (m, mz, mx, my) => pushDraw(m, mz, mx, my, coord.wrap))) {
        this.stats.fallbackDraws++;
      }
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
    for (const c of chosen) {
      draws.push({
        mesh: c.mesh,
        tile: c,
        ...placeTile(main, c, c.mesh.extent, zMerc, this.anchor, T, M),
        // metres → mercator at the CURRENT centre, the scale heights draw at (the shadow offset's)
        groundMpu: 1 / (zMerc * 2 ** c.z * c.mesh.extent),
      });
    }

    // Evict meshes unused for ~10 s of frames once the cache grows past its
    // count, and the least recently used past its byte budget (ml-06fe: a
    // long pan on a phone) — never one drawn this frame.
    const evict = meshEvictions(this.meshes, this.frame);
    if (evict.length > 0) {
      for (const k of evict) {
        const m = this.meshes.get(k);
        this.free(m);
        this.meshes.delete(k);
        this.meshGen.delete(k);
        this.seams.remove(k);
        this.patches.delete(k);
        if (m) {
          const c = k.split(/[/~]/).slice(1, 4).join("/");
          if (this.byCanonical.get(c) === m) this.byCanonical.delete(c);
        }
      }
      // the evicted pieces' neighbours revert to their own hashes
      this.seams.unify();
    }
    this.stats.meshes = this.meshes.size;
    this.stats.meshBytes = cachedBytes(this.meshes);

    // Tables the union changed after this frame's flush (an eviction's
    // reverts) upload on the next frame: ask for it, even on an idle map.
    let tablesPending = 0;
    if (this.texels > 0) for (const m of this.meshes.values()) if (m?.table?.pending) tablesPending++;
    this.pendingWork = pending + this.building.size + this.ready.size + tablesPending;
    if (pending > 0 || this.ready.size > 0 || this.patches.size > 0 || tablesPending > 0 || this.gate?.running) {
      map.triggerRepaint();
    }
    return { draws, zoom, zex, zMerc };
  }

  /**
   * The depth prepass and the effect's colour pass over a prepared frame:
   * on the sphere, the globe chunk's programs for this variant (each tile's
   * projection uniforms set as it draws, with the frame's metres → mercator
   * height factor), else today's.
   */
  private drawColour(gl: WebGL2RenderingContext, { draws, zoom, zex, zMerc }: PreparedFrame, args: unknown): void {
    const map = this.map;
    const opaque = this.blend === "opaque";
    // (on the sphere prepareFrame draws nothing until the chunk has arrived)
    const globe = this.globe as Globe;
    const vp = !isMercatorVariant(args) && globe.p.frame(gl, args, buildVertexShader(this.texels), this.fs, this.loc, true, this.def.type);
    const vd = vp && this.prepass && opaque && globe.d.frame(gl, args, DEPTH_VERTEX_SHADER, DEPTH_FRAGMENT_SHADER, this.depthLoc, true, "depth");
    // a globe program that did not compile: absence follows, one task later
    if (vp === null || vd === null) return;
    const loc = vp ? vp.loc : this.loc;
    const depthLoc = vd ? vd.loc : this.depthLoc;
    if (this.cull) {
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
      // walls and roofs are wound clockwise seen from outside
      gl.frontFace(gl.CW);
    } else gl.disable(gl.CULL_FACE);

    const setCommon = (loc: Record<string, WebGLUniformLocation | null>, d: (typeof draws)[number]) => {
      gl.uniformMatrix4fv(loc["u_fx_matrix"]!, false, d.matrix);
      gl.uniform1f(loc["u_fx_unit"]!, d.mesh.unit);
      // the height scale, × the mesh's stored height scale (1 but on the globe past 4096 m)
      gl.uniform1f(loc["u_fx_zex"]!, zex * d.mesh.zs);
      // One blend factor for the vertex's own height: the height's when it
      // varies with zoom, else the base's (when only one of the two varies,
      // the other's lo == hi and any factor is exact; both zoom-dependent
      // with different curve types is approximated by the height's curve).
      const { height, base } = d.mesh.interp;
      gl.uniform1f(loc["u_fx_zt"]!, zoomFactor(height.zoomDependent ? height : base, zoom, d.mesh.zoom));
    };

    if (this.prepass && opaque && draws.length) {
      gl.useProgram(vd ? vd.program : this.depthProgram);
      gl.colorMask(false, false, false, false);
      for (const d of draws) {
        setCommon(depthLoc, d);
        if (vd) vd.place(d.tile, d.mesh.extent, zMerc);
        gl.bindVertexArray(d.mesh.vao);
        gl.drawElements(gl.TRIANGLES, d.mesh.count, gl.UNSIGNED_INT, 0);
      }
      gl.colorMask(true, true, true, true);
    }

    gl.useProgram(vp ? vp.program : this.program);
    gl.uniform1f(loc["u_fx_time"]!, this.gate ? this.gate.time() : 0);
    const sun = this.sun.read(map);
    gl.uniform3f(loc["u_fx_sun"]!, sun[0], sun[1], sun[2]);
    this.camera = cameraMetres(map, this.anchor, this.viewHeight || (this.viewHeight = viewHeight(map))) ?? this.camera;
    gl.uniform3f(loc["u_fx_camera"]!, this.camera[0], this.camera[1], this.camera[2]);
    gl.uniform1f(loc["u_fx_block"]!, sceneBlock(map));
    setUniforms(gl, loc, this.uniforms);
    this.textures.forEach((t, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t.tex);
      const l = loc[t.name];
      if (l) gl.uniform1i(l, unit);
    });
    const tableUnit = this.textures.length;
    if (this.texels > 0) {
      gl.activeTexture(gl.TEXTURE0 + tableUnit);
      gl.uniform1i(loc["u_fx_table"]!, tableUnit);
    }
    if (!opaque) {
      // R7: the effect's own surfaces all draw; MapLibre's depth still hides them
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, this.blend === "additive" ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
    }
    for (const d of draws) {
      setCommon(loc, d);
      gl.uniform1f(loc["u_fx_mpu"]!, d.mpu);
      gl.uniform2f(loc["u_fx_origin"]!, d.origin[0], d.origin[1]);
      if (vp) vp.place(d.tile, d.mesh.extent, zMerc);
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

  // ------------------------------------------------------------------ handle

  /** The unified `i.feature` hash of a mesh's feature row, for tests. */
  featureRows(): Array<{ meshKey: string; z: number; x: number; y: number; hashes: number[] }> {
    const out = [];
    for (const [key, m] of this.meshes) {
      if (!m?.table) continue;
      const [, z, x, y] = key.split(/[/~]/).map(Number);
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
    return { anchor: [...this.anchor.merc], metresPerMerc: this.anchor.metresPerMerc };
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
          (this.stats.builds > 0 || !this.tiles.coords().length || !this.slot.visible || zoom < this.minzoom || zoom >= this.maxzoom);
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
/** The real backend behind the `backends.extrusions` stub (tests attach it directly). @internal */
export const extrusions: Backend = {
  name: "extrusions",
  layerTypes: ["fill-extrusion"],
  attach<P>(ctx: BackendContext<P>): BackendHandle {
    const fx = new ExtrusionEffect(ctx as BackendContext<unknown>);
    fx.start();
    return {
      get active() {
        return (fx.status === "active" && !fx.reason) || fx.status === "pending";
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
