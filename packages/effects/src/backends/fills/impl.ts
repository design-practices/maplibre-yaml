/**
 * @file `backends.fills`, the implementation (lazy entry `backends/fills.js`)
 * @module @maplibre-yaml/effects/backends/fills
 *
 * @description
 * ml-3mwb U10 (R17): shader effects on `fill` layers — procedural tree
 * canopies, dithered grass, water — inside any base data's park, landcover
 * and water polygons. Loaded by the `backends.fills` stub (index.ts) on the
 * first attach, so a page without a fill effect never fetches it (KTD14).
 *
 * The extrusions backend's tile pipeline, shared (backends/shared/): one
 * MapLibre `CustomLayerInterface` per effect layer — `renderingMode: "2d"`,
 * as a fill is flat: MapLibre gives it the static layer's depth slot
 * (read-only), so the opaque layers above it still occlude it — inserted
 * directly above the static layer, which is hidden with `fill-opacity: 0`
 * (that also hides `fill-pattern` and the antialiasing outline: the effect
 * draws instead) and restored on detach. Geometry is MapLibre's own tile
 * selection and raw tile bytes, meshed in the shared worker (`kind:
 * "fill"`) with the static layer's own filter; each area draws from one tile
 * level (tile-select.ts); a tile still building draws its nearest cached
 * ancestor or children.
 *
 * What the effect's `EffectInput` holds on a fill: `world` (metres from the
 * anchor, z = 0) and `screen`; `sun` and `lit` (= max(sun.z, 0), the normal
 * being straight up); `time` under the shared animation policy
 * (animation.ts, R19). A fill is a roof at height 0: `isRoof` true,
 * `normal` (0, 0, 1), `uv` (0.5, 0.5), `faceSize` and `height` 0, `diffuse`
 * the library's roof lighting.
 *
 * Premultiplied output blends as MapLibre's translucent layers do (`ONE,
 * ONE_MINUS_SRC_ALPHA`); polygons are clipped to the tile square, so an
 * alpha fill never draws the tile buffer twice.
 *
 * Absence, one warning each, static layer visible: maplibre-gl below 5 (no
 * custom-layer projection data), no WebGL2, globe, 3D terrain, a missing
 * internal, a worker that cannot load, a shader that does not compile, a
 * texture that never arrives (or whose URL the host's `refuseUrl` refuses,
 * never requested).
 */

import type { Map as MapLibreMap, CustomLayerInterface } from "maplibre-gl";
import type { BackendContext, BackendHandle, EffectDefinition, TextureSource } from "../../contract";
import type { ResolvedUniform } from "../../glsl";
import type { AnimationGate } from "../../animation";
import type { TileView, TileCoord } from "../shared/adapter";
import type { StaticLayer, Status } from "../shared/static-layer";
import type { MeshWorkerPool } from "../shared/workers";
import type { WorldAnchor } from "../shared/pipeline";
import { fillDeps, type FillDeps } from "./deps";
import type { FillBuildInput, FillMeshData } from "./mesh-build";

/**
 * The shared modules, from the stub (deps.ts): type-only imports above, so
 * this lazy chunk imports nothing the main bundle already carries.
 */
let D: FillDeps;

/**
 * The fills vertex stage: one attribute, `a_pos` (uint16 × 2, tile units ×
 * posScale). It writes the same varyings as the extrusions stage, so every
 * effect's fragment is assembled by the same `buildFragmentShader` — a fill
 * is a roof at height 0.
 */
export const FILL_VERTEX_SHADER = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_pos;
uniform mat4 u_fx_matrix;   // tile units -> clip
uniform float u_fx_unit;    // tile units per position unit (1 / posScale)
uniform float u_fx_mpu;     // metres per tile unit
uniform vec2 u_fx_origin;   // tile's north-west corner, metres from the anchor (x east, y north)
out vec2 fx_v_uv;
out vec2 fx_v_face;
out vec3 fx_v_normal;
out float fx_v_diffuse;
out vec3 fx_v_world;
out float fx_v_roof;
out vec3 fx_v_edge;
void main() {
  vec2 pos = a_pos * u_fx_unit;
  fx_v_uv = vec2(0.5);
  fx_v_face = vec2(0.0);
  fx_v_normal = vec3(0.0, 0.0, 1.0);
  // the extrusions stage's two fixed lights on an upward face
  fx_v_diffuse = 0.9196919;
  fx_v_roof = 1.0;
  // i.edge (U5): a fill's tiles carry no roof-edge distances — the
  // extrusions stage's "not an edge" sentinel (vertex-format.ts EDGE_RANGE)
  fx_v_edge = vec3(1024.0);
  fx_v_world = vec3(u_fx_origin + vec2(pos.x, -pos.y) * u_fx_mpu, 0.0);
  gl_Position = u_fx_matrix * vec4(pos, 0.0, 1.0);
}`;

interface GpuMesh {
  key: string;
  unit: number;
  vao: WebGLVertexArrayObject;
  vbo: WebGLBuffer;
  ibo: WebGLBuffer;
  count: number;
  extent: number;
  zoom: number;
  rawLen: number;
  lastUsed: number;
  /** GPU bytes it holds: vertices and indices (the cache's byte budget, shared/mesh-cache.ts). */
  bytes: number;
}

interface Texture {
  name: string;
  source: Exclude<TextureSource, string>;
  tex: WebGLTexture | null;
}

class FillEffect {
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
    /** GPU bytes the mesh cache holds (vertices, indices). */
    meshBytes: 0,
    triangles: 0,
    polygons: 0,
    fallbackDraws: 0,
    maxFrameUploadMs: 0,
    placementOk: 0,
    overlapSkipped: 0,
  };

  private readonly map: MapLibreMap;
  private readonly layerId: string;
  private readonly def: EffectDefinition<unknown>;
  private readonly params: unknown;
  private readonly budget: number;
  private readonly workerUrl: string | URL | undefined;
  private readonly dedupe: boolean;
  private readonly refuseUrl: ((url: string) => Error | undefined) | undefined;

  private sourceId = "";
  private tiles!: TileView;
  private sourceLayer = "";
  private filter: unknown = undefined;
  private filterKey = "null";
  /** Bumped when the static layer's filter changes: meshes of an older generation rebuild. */
  private gen = 0;
  private minzoom = 0;
  private maxzoom = 24;
  private uniforms: ResolvedUniform[] = [];
  private textures: Texture[] = [];
  private pool: MeshWorkerPool<FillBuildInput, FillMeshData> | null = null;
  private readonly slot: StaticLayer;
  private anchor: WorldAnchor = { merc: [0, 0], metresPerMerc: 1 };
  private gate: AnimationGate | null = null;
  private readonly sun = new D.SunTracker();

  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private loc: Record<string, WebGLUniformLocation | null> = {};
  private readonly meshes = new Map<string, GpuMesh | null>();
  private readonly byCanonical = new Map<string, GpuMesh>();
  /** Tile key → the generation its in-flight build was posted under. */
  private readonly building = new Map<string, number>();
  /** Tile key → the generation its cached mesh (or null) was built under. */
  private readonly meshGen = new Map<string, number>();
  private readonly ready = new Map<
    string,
    { data: FillMeshData | null; rawLen: number; ms: number; coord: TileCoord; gen: number }
  >();
  private lastDrawn: ReadonlyArray<{ z: number; x: number; y: number; wrap: number; overscaledZ: number }> = [];
  private frame = 0;
  private pendingWork = 0;
  private noRawFrames = 0;
  private readonly M = new Float64Array(16);
  private readonly T = new Float64Array(16);
  private readonly listeners: Array<[string, (...args: unknown[]) => void]> = [];
  private readonly custom: CustomLayerInterface;

  constructor(ctx: BackendContext<unknown>) {
    this.map = ctx.map;
    this.layerId = ctx.layerId;
    this.def = ctx.definition;
    this.params = ctx.params;
    this.budget = ctx.options.buildBudgetMs ?? 12;
    this.workerUrl = ctx.options.workerUrl;
    this.dedupe = ctx.options.dedupeTiles ?? true;
    this.refuseUrl = ctx.options.refuseUrl;
    this.customLayerId = `${ctx.layerId}::fx-${ctx.definition.type}`;
    this.custom = {
      id: this.customLayerId,
      type: "custom",
      renderingMode: "2d",
      onAdd: (_map, gl) => {
        this.gl = gl as WebGL2RenderingContext;
      },
      render: (gl, args) => this.render(gl as WebGL2RenderingContext, args),
      onRemove: () => this.freeGl(),
    };
    this.slot = new D.StaticLayer(
      this.map,
      this.layerId,
      this.custom,
      "fill-opacity",
      `${this.def.type} on "${this.layerId}"`,
      (ok) => (this.stats.placementOk = ok ? 1 : 0)
    );
  }

  // ------------------------------------------------------------------ setup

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
    if (layer.type !== "fill") {
      return `the fills backend enhances fill layers; "${this.layerId}" is ${layer.type}`;
    }
    const sourceId = layer.source;
    const source = sourceId
      ? (map.getStyle()?.sources?.[sourceId] as { type?: string; encoding?: string } | undefined)
      : undefined;
    if (!source || (source.type !== "vector" && source.type !== "geojson")) {
      return `"${this.layerId}" must draw from a vector or geojson source`;
    }
    if (source.encoding && source.encoding !== "mvt") {
      return `source "${sourceId}" uses ${source.encoding} tiles; the backend decodes Mapbox Vector Tiles only`;
    }
    this.sourceId = sourceId!;
    this.sourceLayer = layer.sourceLayer ?? (source.type === "geojson" ? "_geojsonTileLayer" : "");
    if (!this.sourceLayer) return `"${this.layerId}" has no source-layer`;
    if (!D.isMercator(map)) return "the map uses a non-mercator projection (globe); effects are mercator-only";
    if (D.hasTerrain(map)) return "3D terrain is enabled; effects do not drape onto terrain";
    const canvas = map.getCanvas();
    if (!(canvas.getContext("webgl2") instanceof WebGL2RenderingContext)) {
      return "the map is not rendering with WebGL2";
    }
    const probe = D.probeTiles(map, this.sourceId);
    if (!probe.ok) return probe.reason;
    this.tiles = probe.value;
    this.minzoom = layer.minzoom ?? 0;
    this.maxzoom = layer.maxzoom ?? 24;
    this.readFilter();
    try {
      const values = this.def.uniforms?.(this.params) ?? {};
      this.uniforms = Object.entries(values).map(([name, value]) => D.resolveUniform(this.def.type, name, value));
      for (const name of Object.keys(this.def.textures?.(this.params) ?? {})) D.checkUniformName(this.def.type, name);
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
    return undefined;
  }

  /** The static layer's filter; true when it changed since the last read. */
  private readFilter(): boolean {
    if (!this.map.getLayer(this.layerId)) return false;
    const filter = this.map.getFilter(this.layerId) ?? undefined;
    const key = JSON.stringify(filter ?? null);
    if (key === this.filterKey) return false;
    this.filter = filter;
    this.filterKey = key;
    return true;
  }

  private async startAsync(): Promise<void> {
    const map = this.map;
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
      this.textures.push({ name, source: await D.resolveTexture(map, name, src, this.refuseUrl), tex: null });
    }
    if (this.status !== "pending") return; // detached meanwhile
    this.pool = D.acquirePool<FillBuildInput, FillMeshData>(this.workerUrl);
    this.anchor = D.worldAnchor(map);
    if (this.def.animated) {
      this.gate = new D.AnimationGate(map.getContainer(), () => {
        if (this.status === "active") map.triggerRepaint();
      });
    }
    this.on("webglcontextlost", () => this.onContextLost());
    this.on("webglcontextrestored", () =>
      this.slot.restored(() => this.status, () => this.reprobe(), (reason) => this.absent(reason))
    );
    this.on("styledata", () => this.onStyleData());
    this.on("projectiontransition", () => this.onEnvironmentChange());
    this.on("terrain", () => this.onEnvironmentChange());
    this.status = "active";
    this.slot.install();
  }

  private on(event: string, fn: (...args: unknown[]) => void): void {
    this.map.on(event as never, fn as never);
    this.listeners.push([event, fn]);
  }

  absent(reason: string): void {
    if (this.status === "absent" || this.status === "detached") return;
    this.reason = reason;
    D.warnOnce(
      `[effects] ${this.def.type} on "${this.layerId}" is not drawn (${reason}); ` +
        "the static layer renders instead — its declared fallback."
    );
    this.status = "absent";
    this.teardown();
  }

  private onEnvironmentChange(): void {
    const unsupported = !D.isMercator(this.map) || D.hasTerrain(this.map);
    if (unsupported && this.status === "active") {
      this.status = "suspended";
      this.slot.uninstall();
    } else if (!unsupported && this.status === "suspended") {
      this.status = "active";
      this.slot.install();
    }
  }

  /**
   * The page edited the style: follow the static layer's visibility and
   * opacity (StaticLayer.sync), and rebuild every tile when its filter changed.
   */
  private onStyleData(): void {
    const shown = this.slot.sync();
    if (this.readFilter()) {
      this.gen++;
      this.ready.clear();
      this.map.triggerRepaint();
    } else if (shown) this.map.triggerRepaint();
  }

  private onContextLost(): void {
    this.program = null;
    for (const t of this.textures) t.tex = null;
    this.meshes.clear();
    this.meshGen.clear();
    this.byCanonical.clear();
    this.ready.clear();
    this.noRawFrames = 0;
  }

  /** Re-acquire the tile view (after a context restore); a reason when the internals are gone. */
  private reprobe(): string | undefined {
    const probe = D.probeTiles(this.map, this.sourceId);
    if (!probe.ok) return probe.reason;
    this.tiles = probe.value;
    return undefined;
  }

  // ------------------------------------------------------------------ GL

  private initGl(gl: WebGL2RenderingContext): void {
    const fs = D.buildFragmentShader(this.def.fragment, this.uniforms, this.textures.map((t) => t.name));
    this.program = D.link(gl, FILL_VERTEX_SHADER, fs, `effect "${this.def.type}"`);
    this.loc = {};
    for (const n of ["u_fx_matrix", "u_fx_unit", "u_fx_mpu", "u_fx_origin", "u_fx_time", "u_fx_sun", "u_fx_block"]) {
      this.loc[n] = gl.getUniformLocation(this.program, n);
    }
    for (const u of this.uniforms) this.loc[u.name] = gl.getUniformLocation(this.program, u.name);
    for (const t of this.textures) {
      this.loc[t.name] = gl.getUniformLocation(this.program, t.name);
      t.tex = D.uploadTexture(gl, t.source);
    }
  }

  private upload(gl: WebGL2RenderingContext, key: string, m: FillMeshData, rawLen: number, zoom: number): GpuMesh {
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, m.vertices, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.UNSIGNED_SHORT, false, 4, 0);
    const ibo = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    this.stats.triangles += m.indices.length / 3;
    this.stats.polygons += m.polygons;
    return { key, vao, vbo, ibo, unit: 1 / m.posScale, count: m.indices.length, extent: m.extent, zoom, rawLen, lastUsed: this.frame,
      bytes: m.vertices.byteLength + m.indices.byteLength };
  }

  private free(m: GpuMesh | null | undefined): void {
    const gl = this.gl;
    if (!m || !gl) return;
    gl.deleteVertexArray(m.vao);
    gl.deleteBuffer(m.vbo);
    gl.deleteBuffer(m.ibo);
  }

  private freeGl(): void {
    const gl = this.gl;
    if (gl) {
      for (const m of this.meshes.values()) this.free(m);
      if (this.program) gl.deleteProgram(this.program);
      for (const t of this.textures) if (t.tex) gl.deleteTexture(t.tex);
    }
    for (const t of this.textures) t.tex = null;
    this.meshes.clear();
    this.meshGen.clear();
    this.byCanonical.clear();
    this.program = null;
  }

  // ------------------------------------------------------------------ frame

  private render(gl: WebGL2RenderingContext, args: unknown): void {
    this.frame++;
    this.stats.tilesDrawn = 0;
    this.stats.overlapSkipped = 0;
    this.lastDrawn = [];
    if (this.status !== "active" || !this.slot.visible) return;
    const map = this.map;
    const main = D.probeMainMatrix(args);
    if (!main) {
      setTimeout(() =>
        this.absent("the custom-layer render arguments carry no defaultProjectionData (maplibre-gl 5 required)")
      );
      return;
    }
    const zoom = map.getZoom();
    if (zoom < this.minzoom || zoom >= this.maxzoom) return;
    this.gl = gl;
    if (!this.program) {
      try {
        this.initGl(gl);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setTimeout(() => this.absent(message));
        return;
      }
    }

    const t0 = performance.now();
    let pending = 0;
    for (const [key, r] of this.ready) {
      if (performance.now() - t0 > this.budget) {
        pending++;
        break;
      }
      this.free(this.meshes.get(key));
      const { z, x, y } = r.coord.canonical;
      const mesh = r.data ? this.upload(gl, key, r.data, r.rawLen, r.coord.overscaledZ) : null;
      this.meshes.set(key, mesh);
      this.meshGen.set(key, r.gen);
      if (mesh) this.byCanonical.set(`${z}/${x}/${y}`, mesh);
      this.ready.delete(key);
      this.stats.builds++;
      this.stats.buildMs += r.ms;
    }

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
    const lookup = (k: string) => this.byCanonical.get(k);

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
        mesh !== undefined &&
        (this.meshGen.get(key) !== this.gen || (mesh !== null && raw !== null && mesh.rawLen !== raw.byteLength));
      const gen = this.gen;
      if (raw && (mesh === undefined || stale) && this.building.get(key) !== gen && !this.ready.has(key) && this.pool) {
        this.building.set(key, gen);
        const rawLen = raw.byteLength;
        this.pool
          .build({
            kind: "fill",
            // a copy: the bytes are MapLibre's and must not be transferred away
            raw: raw.slice(0),
            sourceLayer: this.sourceLayer,
            filter: this.filter,
            rootKey: `layers.${this.layerId}`,
            z, x, y,
            zoom: coord.overscaledZ,
          })
          .then((r) => {
            // built under a filter the page has since replaced: dropped, the tile rebuilds
            if (gen === this.gen) this.ready.set(key, { data: r.mesh, rawLen, ms: r.ms, coord, gen });
          })
          .catch((err: unknown) => {
            const message = err instanceof Error ? err.message : String(err);
            if (err instanceof D.WorkerUnavailableError) this.absent(message);
            else this.absent(`the static layer's filter could not be evaluated: ${message}`);
          })
          .finally(() => {
            if (this.building.get(key) === gen) this.building.delete(key);
            if (this.status === "active") map.triggerRepaint();
          });
      }
      mesh = this.meshes.get(key);
      if (mesh) pushDraw(mesh, z, x, y, coord.wrap);
      else if (mesh === undefined && D.drawFallback(lookup, z, x, y, (m, mz, mx, my) => pushDraw(m, mz, mx, my, coord.wrap))) {
        this.stats.fallbackDraws++;
      }
    }
    if (loadedTiles > 0 && loadedWithoutBytes === loadedTiles) {
      if (++this.noRawFrames > 30) {
        setTimeout(() => this.absent("MapLibre's tiles expose no raw bytes (tile.latestRawTileData)"));
        return;
      }
    } else this.noRawFrames = 0;
    this.stats.maxFrameUploadMs = Math.max(this.stats.maxFrameUploadMs, performance.now() - t0);

    const chosen = this.dedupe ? D.selectTiles(candidates) : candidates;
    this.stats.overlapSkipped = candidates.length - chosen.length;
    this.lastDrawn = chosen;

    gl.disable(gl.CULL_FACE);
    gl.useProgram(this.program);
    gl.uniform1f(this.loc["u_fx_time"]!, this.gate ? this.gate.time() : 0);
    const sun = this.sun.read(map);
    gl.uniform3f(this.loc["u_fx_sun"]!, sun[0], sun[1], sun[2]);
    gl.uniform1f(this.loc["u_fx_block"]!, D.sceneBlock(map));
    D.setUniforms(gl, this.loc, this.uniforms);
    this.textures.forEach((t, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t.tex);
      const l = this.loc[t.name];
      if (l) gl.uniform1i(l, unit);
    });
    for (const c of chosen) {
      const p = D.placeTile(main, c, c.mesh.extent, 1, this.anchor, this.T, this.M);
      gl.uniformMatrix4fv(this.loc["u_fx_matrix"]!, false, p.matrix);
      gl.uniform1f(this.loc["u_fx_unit"]!, c.mesh.unit);
      gl.uniform1f(this.loc["u_fx_mpu"]!, p.mpu);
      gl.uniform2f(this.loc["u_fx_origin"]!, p.origin[0], p.origin[1]);
      gl.bindVertexArray(c.mesh.vao);
      gl.drawElements(gl.TRIANGLES, c.mesh.count, gl.UNSIGNED_INT, 0);
    }
    this.stats.tilesDrawn = chosen.length;
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0);

    this.pendingWork = pending + this.building.size + this.ready.size;
    if (pending > 0 || this.ready.size > 0 || this.gate?.running) map.triggerRepaint();

    // Evict meshes unused for ~10 s of frames once the cache grows past its
    // count, and the least recently used past its byte budget (ml-9jwu, as
    // the extrusions backend's) — never one drawn this frame.
    for (const k of D.meshEvictions(this.meshes, this.frame)) {
      const m = this.meshes.get(k);
      this.free(m);
      this.meshes.delete(k);
      this.meshGen.delete(k);
      if (m) {
        const c = k.split("/").slice(1).join("/");
        if (this.byCanonical.get(c) === m) this.byCanonical.delete(c);
      }
    }
    this.stats.meshes = this.meshes.size;
    this.stats.meshBytes = D.cachedBytes(this.meshes);
  }

  // ------------------------------------------------------------------ handle

  drawnTiles() {
    return this.lastDrawn.map(({ z, x, y, wrap, overscaledZ }) => ({ z, x, y, wrap, overscaledZ }));
  }

  sunVector() {
    return this.sun.current;
  }

  animation() {
    return this.gate?.snapshot() ?? null;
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
          (this.stats.builds > 0 || !this.slot.visible || zoom < this.minzoom || zoom >= this.maxzoom);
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
    this.slot.uninstall();
    if (this.pool) D.releasePool(this.pool);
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
 * Attach one fill effect (called by the `backends.fills` stub once this
 * chunk loads). `deps` defaults to the shared modules (tests pass them).
 */
export function attachFill<P>(ctx: BackendContext<P>, deps: FillDeps = fillDeps): BackendHandle {
  D = deps;
  const fx = new FillEffect(ctx as BackendContext<unknown>);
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
      drawnTiles: () => fx.drawnTiles(),
      sun: () => [...fx.sunVector()],
      animation: () => fx.animation(),
    },
    ready: () => fx.readyPromise(),
    detach: () => fx.detach(),
  } as BackendHandle;
}
