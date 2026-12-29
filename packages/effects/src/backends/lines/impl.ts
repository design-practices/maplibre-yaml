/**
 * @file `backends.lines`, the implementation (lazy entry `backends/lines.js`)
 * @module @maplibre-yaml/effects/backends/lines
 *
 * @description
 * ml-3mwb U9 (R16, KTD13): shader effects on `line` layers — datastreams,
 * traffic streaks, glowing roads. Loaded by the `backends.lines` stub
 * (index.ts) on the first attach, so a page without a line effect never
 * fetches it (KTD14).
 *
 * The shared tile pipeline (backends/shared/), as the fills backend draws
 * with it: one MapLibre `CustomLayerInterface` per effect layer —
 * `renderingMode: "2d"`, given the static layer's depth slot — inserted
 * directly above the static layer, which is hidden with `line-opacity: 0`
 * and restored on detach (**replace mode**: S3 measured the effect's
 * strokes against the static line's, so the effect draws the stroke itself;
 * see e2e/effects-lines.spec.ts). Geometry is MapLibre's own tile selection
 * and raw tile bytes, meshed in the shared worker (`kind: "line"`,
 * mesh-build.ts) with the static layer's own `filter`, `line-width`,
 * `line-blur`, `line-join`, `line-cap` and miter/round limits; each area
 * draws from one tile level (tile-select.ts); a tile still building draws
 * its nearest cached ancestor or children.
 *
 * What the effect's `EffectInput` holds on a line: `along` (metres along
 * the line, continuous across tile seams once both tiles have loaded —
 * seams.ts), `across` (−1 on the right of the line's direction, +1 on its
 * left), `width` (the stroke, CSS px), `world`, `screen`, `feature` (the
 * feature's `promoteId` value hashed, else its properties), `attr`/`has`,
 * `sun`, `lit` and `time` under the shared animation policy (animation.ts,
 * R19), `camera` from the public camera state (shared/pipeline.ts, as on
 * extrusions and fills). `uv` is (along the segment, across the stroke) in 0..1, `faceSize`
 * (segment length, stroke width) in metres; a line is flat: `isRoof` true,
 * `normal` (0, 0, 1), `height` 0. The library multiplies the effect's
 * premultiplied colour by the stroke's antialiased coverage.
 *
 * Blending: `opaque` and `alpha` blend premultiplied (`ONE,
 * ONE_MINUS_SRC_ALPHA`), `additive` adds (`ONE, ONE`). A joint is drawn by
 * exactly one of its segments, so neither doubles at a bend; two features
 * that overlap (OSM ways meeting at a junction, crossing roads) add twice,
 * as MapLibre's translucent lines do.
 *
 * Absence, one warning each, static layer visible: maplibre-gl below 5, no
 * WebGL2, 3D terrain, a missing internal, a worker that cannot load,
 * a shader that does not compile, a texture that never arrives (or whose
 * URL `refuseUrl` refuses), and a static layer the backend does not draw
 * exactly: `line-dasharray`, `line-pattern`, `line-gradient`,
 * `line-gap-width`, `line-offset` or `line-translate`.
 *
 * On a globe map (ml-chh.20): the projection variant MapLibre draws each
 * frame decides. On `mercator` (a globe map from about z12 up too) today's
 * program and meshes draw, unchanged. On the sphere (U4) the lazy globe
 * chunk draws (shared/globe.ts: `GlobePrograms`, the stages edited by
 * `lineStages`), the static layer showing until it arrives, with segments
 * cut on MapLibre's line grid (`granularity`, 512 / 2^z; none from z9),
 * cached apart (`…~g`); `drawFallback` fills the gap while one builds.
 */

import type { Map as MapLibreMap, CustomLayerInterface } from "maplibre-gl";
import type { BackendContext, BackendHandle, EffectDefinition, TextureSource } from "../../contract";
import type { ResolvedUniform } from "../../glsl";
import type { AnimationGate } from "../../animation";
import type { TileView, TileCoord } from "../shared/adapter";
import type { StaticLayer, Status } from "../shared/static-layer";
import type { VariantGate } from "../shared/projection";
import type { GlobePrograms } from "../shared/globe";
import type { MeshWorkerPool } from "../shared/workers";
import type { WorldAnchor } from "../shared/pipeline";
import type { AttributeLayout } from "../shared/feature-table";
import { lineDeps, type LineDeps } from "./deps";
import { LB, type LineBuildInput, type LineMeshData } from "./mesh-build";
import { lineVertexShader, buildLineFragmentShader } from "./shader";
import { LineSeams, MAX_TOL } from "./seams";

let D: LineDeps;

/** Paint properties the backend cannot draw: the static layer keeps them (absence). */
const UNDRAWN: Array<[prop: string, isSet: (v: unknown) => boolean, shows: string]> = [
  ["line-dasharray", (v) => v !== undefined && v !== null, "the static dash shows"],
  ["line-pattern", (v) => v !== undefined && v !== null && v !== "", "the static pattern shows"],
  ["line-gradient", (v) => v !== undefined && v !== null, "the static gradient shows"],
  ["line-gap-width", (v) => v !== undefined && v !== null && v !== 0, "the static casing shows"],
  ["line-offset", (v) => v !== undefined && v !== null && v !== 0, "the static offset line shows"],
  ["line-translate", (v) => Array.isArray(v) && (v[0] !== 0 || v[1] !== 0), "the static translated line shows"],
];

interface GpuMesh {
  key: string;
  vao: WebGLVertexArrayObject;
  vbo: WebGLBuffer;
  off: WebGLBuffer;
  count: number;
  extent: number;
  zoom: number;
  rawLen: number;
  lastUsed: number;
  /** GPU bytes it holds: instances and their along offsets (the cache's byte budget, shared/mesh-cache.ts). */
  bytes: number;
  pieces: Uint32Array;
  interp: LineMeshData["interp"];
}

interface Texture {
  name: string;
  source: Exclude<TextureSource, string>;
  tex: WebGLTexture | null;
}

class LineEffect {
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
    /** GPU bytes the mesh cache holds (instances, along offsets). */
    meshBytes: 0,
    segments: 0,
    lines: 0,
    fallbackDraws: 0,
    maxFrameUploadMs: 0,
    placementOk: 0,
    overlapSkipped: 0,
    seamMatches: 0,
    seamPatches: 0,
  };

  private readonly map: MapLibreMap;
  private readonly layerId: string;
  private readonly def: EffectDefinition<unknown>;
  private readonly params: unknown;
  private readonly bindings: Readonly<Record<string, unknown>>;
  private readonly budget: number;
  private readonly workerUrl: string | URL | undefined;
  private readonly dedupe: boolean;
  private readonly refuseUrl: ((url: string) => Error | undefined) | undefined;
  private readonly blend: "opaque" | "alpha" | "additive";

  private sourceId = "";
  private tiles!: TileView;
  private sourceLayer = "";
  private promoteId: string | undefined;
  private layout: AttributeLayout | null = null;
  private texels = 1;
  /** The static layer's geometry-defining values, as the worker evaluates them. */
  private exprs: Omit<LineBuildInput, "kind" | "raw" | "sourceLayer" | "z" | "x" | "y" | "zoom"> = {};
  private exprsKey = "";
  private miterLimit = 2;
  /** Bumped when the static layer's geometry values change: meshes of an older generation rebuild. */
  private gen = 0;
  private minzoom = 0;
  private maxzoom = 24;
  private uniforms: ResolvedUniform[] = [];
  private textures: Texture[] = [];
  private pool: MeshWorkerPool<LineBuildInput, LineMeshData> | null = null;
  private readonly slot: StaticLayer;
  private readonly variant: VariantGate = new D.VariantGate("line", (reason) => this.onVariant(reason));
  private anchor: WorldAnchor = { merc: [0, 0], metresPerMerc: 1 };
  private camera: [number, number, number] = [0, 0, 0];
  /** The map's CSS height, read on attach and on each resize (not every frame). */
  private viewHeight = 0;
  private gate: AnimationGate | null = null;
  private readonly sun = new D.SunTracker();
  private readonly seams: LineSeams;

  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private loc: Record<string, WebGLUniformLocation | null> = {};
  private globe?: GlobePrograms | 0;
  private fs = "";
  private readonly meshes = new Map<string, GpuMesh | null>();
  private readonly byCanonical = new Map<string, GpuMesh>();
  private readonly building = new Map<string, number>();
  private readonly meshGen = new Map<string, number>();
  private readonly ready = new Map<
    string,
    { data: LineMeshData | null; rawLen: number; ms: number; coord: TileCoord; gen: number; reencoded: boolean }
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
    this.bindings = ctx.bindings ?? {};
    this.budget = ctx.options.buildBudgetMs ?? 12;
    this.workerUrl = ctx.options.workerUrl;
    this.dedupe = ctx.options.dedupeTiles ?? true;
    this.refuseUrl = ctx.options.refuseUrl;
    this.blend = ctx.definition.blend ?? "opaque";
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
      "line-opacity",
      `${this.def.type} on "${this.layerId}"`,
      (ok) => (this.stats.placementOk = ok ? 1 : 0)
    );
    this.seams = new LineSeams((meshKey, piece, offset) => this.patchOffset(meshKey, piece, offset));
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
    if (layer.type !== "line") {
      return `the line backend enhances line layers; "${this.layerId}" is ${layer.type}`;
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
    this.sourceId = sourceId!;
    this.sourceLayer = layer.sourceLayer ?? (source.type === "geojson" ? "_geojsonTileLayer" : "");
    if (!this.sourceLayer) return `"${this.layerId}" has no source-layer`;
    const promote = source.promoteId;
    this.promoteId = typeof promote === "string" ? promote : promote?.[this.sourceLayer];
    const undrawn = this.undrawn();
    if (undrawn) return undrawn;
    const unsupported = D.effectsUnsupported(map, "line");
    if (unsupported) return unsupported;
    const probe = D.probeTiles(map, this.sourceId);
    if (!probe.ok) return probe.reason;
    this.tiles = probe.value;
    this.minzoom = layer.minzoom ?? 0;
    this.maxzoom = layer.maxzoom ?? 24;
    this.layout = this.def.attributes ? D.attributeLayout(this.def.attributes) : null;
    this.texels = Math.max(1, this.layout?.texels ?? 1);
    this.readLayer();
    try {
      const values = this.def.uniforms?.(this.params) ?? {};
      this.uniforms = Object.entries(values).map(([name, value]) => D.resolveUniform(this.def.type, name, value));
      for (const name of Object.keys(this.def.textures?.(this.params) ?? {})) D.checkUniformName(this.def.type, name);
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
    return undefined;
  }

  /** A paint property the backend does not draw, as a reason; undefined when it draws the layer exactly. */
  private undrawn(): string | undefined {
    for (const [prop, isSet, shows] of UNDRAWN) {
      let v: unknown;
      try {
        v = this.map.getPaintProperty(this.layerId, prop as never);
      } catch {
        continue;
      }
      if (isSet(v)) return `${prop} is not drawn by the line backend; ${shows}`;
    }
    return undefined;
  }

  /** The static layer's filter and stroke values; true when they changed since the last read. */
  private readLayer(): boolean {
    const map = this.map;
    if (!map.getLayer(this.layerId)) return false;
    const paint = (p: string) => map.getPaintProperty(this.layerId, p as never) ?? undefined;
    const layout = (p: string) => map.getLayoutProperty(this.layerId, p as never) ?? undefined;
    const exprs = {
      filter: map.getFilter(this.layerId) ?? undefined,
      width: paint("line-width"),
      blur: paint("line-blur"),
      join: layout("line-join"),
      cap: layout("line-cap"),
      miterLimit: layout("line-miter-limit"),
      roundLimit: layout("line-round-limit"),
    };
    const key = JSON.stringify(exprs);
    if (key === this.exprsKey) return false;
    this.exprs = exprs;
    this.exprsKey = key;
    // The quad's extension past a miter joint: the authored limit (an
    // expression: a generous bound — the fragment stage clips exactly).
    const ml = exprs.miterLimit;
    this.miterLimit = ml === undefined ? 2 : typeof ml === "number" ? ml : 10;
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
    this.pool = D.acquirePool<LineBuildInput, LineMeshData>(this.workerUrl);
    this.anchor = D.worldAnchor(map);
    this.viewHeight = D.viewHeight(map);
    this.on("resize", () => (this.viewHeight = D.viewHeight(map)));
    if (this.def.animated) {
      this.gate = new D.AnimationGate(map.getContainer(), () => {
        if (this.status === "active") map.triggerRepaint();
      });
    }
    this.on("webglcontextlost", () => this.onContextLost());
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

  private install(): void {
    this.variant.reset();
    this.reason = undefined;
    this.slot.install();
  }

  private onVariant(reason: string | undefined): void {
    if (this.status !== "active") return;
    this.reason = reason;
    if (reason) {
      D.warnOnce(D.notDrawnWarning(this.def.type, this.layerId, reason));
      this.slot.show();
    } else this.slot.hide();
    this.map.triggerRepaint();
  }

  private on(event: string, fn: (...args: unknown[]) => void): void {
    this.map.on(event as never, fn as never);
    this.listeners.push([event, fn]);
  }

  absent(reason: string): void {
    if (this.status === "absent" || this.status === "detached") return;
    this.reason = reason;
    D.warnOnce(D.notDrawnWarning(this.def.type, this.layerId, reason));
    this.status = "absent";
    this.teardown();
  }

  private onEnvironmentChange(): void {
    const unsupported = D.effectsUnsupported(this.map, "line") !== undefined;
    if (unsupported && this.status === "active") {
      this.status = "suspended";
      this.slot.uninstall();
    } else if (!unsupported && this.status === "suspended") {
      this.status = "active";
      this.install();
    }
  }

  /**
   * The page edited the style: follow the static layer's visibility and
   * opacity (StaticLayer.sync); a dash, pattern… set on it now means
   * absence; a new filter, width, join or cap rebuilds every tile.
   */
  private onStyleData(): void {
    if (this.status !== "active" && this.status !== "suspended") return;
    if (!this.map.getLayer(this.layerId)) return;
    const undrawn = this.undrawn();
    if (undrawn) {
      this.absent(undrawn);
      return;
    }
    const shown = this.slot.sync();
    if (this.readLayer()) {
      this.gen++;
      this.ready.clear();
      this.map.triggerRepaint();
    } else if (shown) this.map.triggerRepaint();
  }

  private onContextLost(): void {
    this.program = null;
    if (this.globe) this.globe.dispose();
    for (const t of this.textures) t.tex = null;
    this.meshes.clear();
    this.meshGen.clear();
    this.byCanonical.clear();
    this.ready.clear();
    this.seams.clear();
    this.noRawFrames = 0;
  }

  private reprobe(): string | undefined {
    const probe = D.probeTiles(this.map, this.sourceId);
    if (!probe.ok) return probe.reason;
    this.tiles = probe.value;
    return undefined;
  }

  // ------------------------------------------------------------------ GL

  private initGl(gl: WebGL2RenderingContext): void {
    const fs = (this.fs = buildLineFragmentShader(
      this.def.fragment,
      this.uniforms,
      this.textures.map((t) => t.name),
      this.layout,
      this.texels,
      D.assembleFragment
    ));
    this.program = D.link(gl, lineVertexShader(this.texels), fs, `effect "${this.def.type}"`);
    this.loc = {};
    for (const n of [
      "u_fx_matrix", "u_fx_mpu", "u_fx_origin", "u_fx_tpp", "u_fx_dpr", "u_fx_zt", "u_fx_miter",
      "u_fx_extent", "u_fx_time", "u_fx_sun", "u_fx_viewport", "u_fx_block", "u_fx_camera",
    ]) {
      this.loc[n] = gl.getUniformLocation(this.program, n);
    }
    for (const u of this.uniforms) this.loc[u.name] = gl.getUniformLocation(this.program, u.name);
    for (const t of this.textures) {
      this.loc[t.name] = gl.getUniformLocation(this.program, t.name);
      t.tex = D.uploadTexture(gl, t.source);
    }
  }

  private upload(gl: WebGL2RenderingContext, key: string, m: LineMeshData, rawLen: number, coord: TileCoord, reencoded: boolean): GpuMesh {
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, m.instances, gl.STATIC_DRAW);
    const S = m.stride;
    const inst = (loc: number) => {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribDivisor(loc, 1);
    };
    inst(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, S, LB.seg);
    inst(1);
    gl.vertexAttribPointer(1, 4, gl.SHORT, true, S, LB.join);
    inst(2);
    gl.vertexAttribIPointer(2, 2, gl.UNSIGNED_BYTE, S, LB.kind);
    inst(3);
    gl.vertexAttribPointer(3, 4, gl.FLOAT, false, S, LB.w);
    inst(4);
    gl.vertexAttribPointer(4, 1, gl.FLOAT, false, S, LB.along);
    for (let k = 0; k < m.texels; k++) {
      inst(6 + k);
      gl.vertexAttribPointer(6 + k, 4, gl.FLOAT, false, S, LB.t0 + 16 * k);
    }
    if (m.sub) {
      inst(15);
      gl.vertexAttribPointer(15, 2, gl.FLOAT, false, S, S - 8);
    }
    const off = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, off);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(m.count), gl.DYNAMIC_DRAW);
    inst(5);
    gl.vertexAttribPointer(5, 1, gl.FLOAT, false, 4, 0);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    this.stats.segments += m.count;
    this.stats.lines += m.lines;
    for (const w of m.warnings) D.warnOnce(`[effects] ${this.def.type} on "${this.layerId}": ${w}`);
    const mesh: GpuMesh = {
      key, vao, vbo, off, count: m.count, extent: m.extent, zoom: coord.overscaledZ, rawLen,
      lastUsed: this.frame, pieces: m.pieces, interp: m.interp,
      bytes: m.instances.byteLength + m.count * 4,
    };
    // the along stitch: each piece's hash (its first instance's) breaks ties between coincident lines
    const dv = new DataView(m.instances);
    const hashes = new Float32Array(m.pieces.length / 2);
    for (let p = 0; p < hashes.length; p++) hashes[p] = dv.getFloat32(m.pieces[2 * p]! * S + LB.t0, true);
    const { z, x, y } = coord.canonical;
    const g = key.split("~")[1];
    this.seams.add(key, { z, x, y, level: `${coord.overscaledZ}/${z}${g ? `~${g}` : ""}` }, m.extent, hashes.length, m.crossings, hashes, reencoded ? MAX_TOL : 2);
    return mesh;
  }

  /** The along stitch moved a piece: write its offset into its instances. */
  private patchOffset(meshKey: string, piece: number, offset: number): void {
    const gl = this.gl;
    const m = this.meshes.get(meshKey);
    if (!gl || !m) return;
    const first = m.pieces[2 * piece]!, count = m.pieces[2 * piece + 1]!;
    gl.bindBuffer(gl.ARRAY_BUFFER, m.off);
    gl.bufferSubData(gl.ARRAY_BUFFER, first * 4, new Float32Array(count).fill(offset));
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    this.stats.seamPatches++;
  }

  private free(m: GpuMesh | null | undefined, key?: string): void {
    if (key) this.seams.remove(key);
    const gl = this.gl;
    if (!m || !gl) return;
    gl.deleteVertexArray(m.vao);
    gl.deleteBuffer(m.vbo);
    gl.deleteBuffer(m.off);
  }

  private freeGl(): void {
    const gl = this.gl;
    if (gl) {
      for (const m of this.meshes.values()) this.free(m);
      if (this.program) gl.deleteProgram(this.program);
      if (this.globe) this.globe.dispose(gl);
      for (const t of this.textures) if (t.tex) gl.deleteTexture(t.tex);
    }
    for (const t of this.textures) t.tex = null;
    this.meshes.clear();
    this.meshGen.clear();
    this.byCanonical.clear();
    this.seams.clear();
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
      setTimeout(() => this.absent(D.runtimeFloor())); // maplibre-gl 4's bare matrix, on a map that did not say its version
      return;
    }
    if (!this.variant.draws(args)) return;
    const zoom = map.getZoom();
    if (zoom < this.minzoom || zoom >= this.maxzoom) return;
    this.gl = gl;
    const sphere = !D.isMercatorVariant(args);
    if (sphere && !this.globe) {
      if (this.globe === undefined) {
        this.globe = 0;
        setTimeout(() => this.globe || this.slot.show());
        D.loadGlobe().then(
          (m) => {
            this.globe = new m.GlobePrograms(D, (message) => this.absent(message));
            this.onVariant(undefined);
          },
          (err: unknown) => this.absent(`the globe projection could not load (${String(err)})`)
        );
      }
      return;
    }
    if (!this.program) {
      try {
        this.initGl(gl);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setTimeout(() => this.absent(message));
        return;
      }
    }
    const v = sphere && (this.globe as GlobePrograms).frame(gl, args, lineVertexShader(this.texels), this.fs, this.loc, false, this.def.type, true);
    if (v === null) return;
    const loc = v ? v.loc : this.loc;

    const t0 = performance.now();
    let pending = 0;
    for (const [key, r] of this.ready) {
      if (performance.now() - t0 > this.budget) {
        pending++;
        break;
      }
      this.free(this.meshes.get(key), key);
      const { z, x, y } = r.coord.canonical;
      const mesh = r.data ? this.upload(gl, key, r.data, r.rawLen, r.coord, r.reencoded) : null;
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
      // MapLibre's line granularity on the globe (none below 2)
      let g = sphere ? (512 / 2 ** z) | 0 : 0;
      if (g < 2) g = 0;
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
      const gen = this.gen;
      if (raw && (mesh === undefined || stale) && this.building.get(key) !== gen && !this.ready.has(key) && this.pool) {
        this.building.set(key, gen);
        const rawLen = raw.byteLength;
        const reencoded = this.tiles.reencoded(coord);
        this.pool
          .build({
            kind: "line",
            // a copy: the bytes are MapLibre's and must not be transferred away
            raw: raw.slice(0),
            sourceLayer: this.sourceLayer,
            ...this.exprs,
            rootKey: `layers.${this.layerId}`,
            ...(this.promoteId ? { promoteId: this.promoteId } : {}),
            ...(this.layout?.slots.length ? { attributes: this.def.attributes, bindings: this.bindings } : {}),
            z, x, y,
            zoom: coord.overscaledZ,
            granularity: g,
          })
          .then((r) => {
            if (gen === this.gen) this.ready.set(key, { data: r.mesh, rawLen, ms: r.ms, coord, gen, reencoded });
          })
          .catch((err: unknown) => {
            const message = err instanceof Error ? err.message : String(err);
            if (err instanceof D.WorkerUnavailableError) this.absent(message);
            else this.absent(`the static layer's expressions could not be evaluated: ${message}`);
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

    // Evict before the stitch, so it never chains through an evicted mesh:
    // meshes unused for ~10 s of frames once the cache grows past its count,
    // and the least recently used past its byte budget (ml-9jwu, as the
    // extrusions backend's) — never one drawn this frame.
    for (const k of D.meshEvictions(this.meshes, this.frame)) {
      const m = this.meshes.get(k);
      this.free(m, k);
      this.meshes.delete(k);
      this.meshGen.delete(k);
      if (m) {
        const c = k.split(/[/~]/).slice(1, 4).join("/");
        if (this.byCanonical.get(c) === m) this.byCanonical.delete(c);
      }
    }
    this.seams.stitch();
    this.stats.seamMatches = this.seams.matched;
    this.stats.maxFrameUploadMs = Math.max(this.stats.maxFrameUploadMs, performance.now() - t0);

    const chosen = this.dedupe ? D.selectTiles(candidates) : candidates;
    this.stats.overlapSkipped = candidates.length - chosen.length;
    this.lastDrawn = chosen;

    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, this.blend === "additive" ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(v ? v.program : this.program);
    gl.uniform1f(loc["u_fx_time"]!, this.gate ? this.gate.time() : 0);
    const sun = this.sun.read(map);
    gl.uniform3f(loc["u_fx_sun"]!, sun[0], sun[1], sun[2]);
    gl.uniform1f(loc["u_fx_block"]!, D.sceneBlock(map));
    // i.camera: only for a shader that reads it (the compiler drops the uniform otherwise)
    if (loc["u_fx_camera"]) {
      this.camera = D.cameraMetres(map, this.anchor, this.viewHeight || (this.viewHeight = D.viewHeight(map))) ?? this.camera;
      gl.uniform3f(loc["u_fx_camera"], this.camera[0], this.camera[1], this.camera[2]);
    }
    const dpr = (map as unknown as { getPixelRatio?: () => number }).getPixelRatio?.() ?? globalThis.devicePixelRatio ?? 1;
    gl.uniform1f(loc["u_fx_dpr"]!, dpr);
    gl.uniform1f(loc["u_fx_miter"]!, this.miterLimit);
    gl.uniform2f(loc["u_fx_viewport"]!, gl.drawingBufferWidth, gl.drawingBufferHeight);
    D.setUniforms(gl, loc, this.uniforms);
    this.textures.forEach((t, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t.tex);
      const l = loc[t.name];
      if (l) gl.uniform1i(l, unit);
    });
    const scale = v ? v.pixelScale(map.getCenter().lat) : 1;
    for (const c of chosen) {
      const p = D.placeTile(main, c, c.mesh.extent, 1, this.anchor, this.T, this.M);
      gl.uniformMatrix4fv(loc["u_fx_matrix"]!, false, p.matrix);
      gl.uniform1f(loc["u_fx_mpu"]!, p.mpu);
      gl.uniform2f(loc["u_fx_origin"]!, p.origin[0], p.origin[1]);
      // MapLibre's pixelsToTileUnits: a CSS px is 1 / (512 · 2^zoom) of the world (on the sphere ÷ its pixel scale)
      gl.uniform1f(loc["u_fx_tpp"]!, (c.mesh.extent * 2 ** c.z) / (512 * 2 ** zoom) / scale);
      gl.uniform1f(loc["u_fx_extent"]!, c.mesh.extent);
      gl.uniform2f(
        loc["u_fx_zt"]!,
        D.zoomFactor(c.mesh.interp.width, zoom, c.mesh.zoom),
        D.zoomFactor(c.mesh.interp.blur, zoom, c.mesh.zoom)
      );
      if (v) v.place(c, c.mesh.extent, 1);
      gl.bindVertexArray(c.mesh.vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, c.mesh.count);
    }
    this.stats.tilesDrawn = chosen.length;
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    this.pendingWork = pending + this.building.size + this.ready.size;
    if (pending > 0 || this.ready.size > 0 || this.gate?.running) map.triggerRepaint();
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

  /** The `i.camera` uploaded with the last frame (zero for a shader that doesn't read it). */
  cameraVector() {
    return this.camera;
  }

  animation() {
    return this.gate?.snapshot() ?? null;
  }

  seamState() {
    return {
      matched: this.seams.matched,
      patchedPieces: this.seams.patchedPieces,
      stitchRuns: this.seams.stitchRuns,
      offsets: Object.keys(this.seams.offsets()).length,
    };
  }

  readyPromise(): Promise<void> {
    return new Promise<void>((resolve) => {
      const poll = () => {
        if (this.status === "absent" || this.status === "detached" || this.status === "suspended" || this.variant.reason) return resolve();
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
 * Attach one line effect (called by the `backends.lines` stub once this
 * chunk loads). `deps` defaults to the shared modules (tests pass them).
 */
export function attachLine<P>(ctx: BackendContext<P>, deps: LineDeps = lineDeps): BackendHandle {
  D = deps;
  const fx = new LineEffect(ctx as BackendContext<unknown>);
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
      drawnTiles: () => fx.drawnTiles(),
      sun: () => [...fx.sunVector()],
      camera: () => [...fx.cameraVector()],
      animation: () => fx.animation(),
      seams: () => fx.seamState(),
    },
    ready: () => fx.readyPromise(),
    detach: () => fx.detach(),
  } as BackendHandle;
}
