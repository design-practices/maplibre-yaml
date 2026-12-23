/**
 * @file What the flow chunk receives from core, and the custom layers it hands back (flow and field layers U2)
 * @module @maplibre-yaml/core/formats/lib/flow/host
 *
 * @description
 * The `flow` and `field` layer types draw a `type: grid` source as MapLibre
 * custom layers (KTD2) built in the `flow` on-demand chunk
 * (`chunks/flow.js`, formats/lib/flow/index.ts). The chunk imports core as
 * types only and never imports maplibre-gl, not even its types (KTD1): what
 * it needs — the decoded field, a way to warn, the map's repaint and event
 * hooks — comes in as one {@link FlowHost}, and the shapes it reads from
 * MapLibre's custom-layer contract are declared here structurally.
 *
 * Types only: importing this module never brings code with it.
 */

import type { GridField } from "../../../renderer/grid-host";
import type { FieldLayer, FlowLayer } from "../../../schemas/layer.schema";

export type { GridField };

/** The parts of a MapLibre map the layers use: repaint, the context-loss events, the world-copy setting, and (flow) projecting points. */
export interface FlowMap {
  /** Ask for another frame (the animation loop, a pending program link, a swapped field). */
  triggerRepaint(): void;
  /** `webglcontextlost` / `webglcontextrestored`, which MapLibre fires as map events. */
  on(type: "webglcontextlost" | "webglcontextrestored", listener: () => void): unknown;
  off(type: "webglcontextlost" | "webglcontextrestored", listener: () => void): unknown;
  /**
   * MapLibre's `renderWorldCopies` setting: a field layer draws world 0
   * alone when it answers false. Optional, for a host map without it.
   */
  getRenderWorldCopies?(): boolean;
  /**
   * MapLibre's `project` / `unproject` (CSS pixels): a flow layer builds its
   * spawn table and its metres per pixel with them, so whatever the
   * projection it does no projection math of its own. Optional for the
   * type; a flow layer on a map without them is declared absent.
   */
  project?(lngLat: { lng: number; lat: number } | [number, number]): { x: number; y: number };
  unproject?(point: [number, number]): { lng: number; lat: number };
  /** The canvas, for its CSS size (a flow layer scales its particle count by it). */
  getCanvas?(): { clientWidth: number; clientHeight: number };
}

/** Everything the flow chunk uses from core. */
export interface FlowHost {
  /** The map the layer is added to. */
  map: FlowMap;
  /**
   * The field the layer's source holds now, or undefined while it loads. Read
   * once, on add; a later field arrives through {@link GridGlCustomLayer.setField}.
   */
  getField(): GridField | undefined;
  /**
   * Say something to the author (the console and the map's notice): the
   * layer's absence (no WebGL2, maplibre-gl below 5, a shader that didn't
   * link) or a paint value it couldn't use. Worded by the chunk, complete;
   * each layer says each thing once.
   */
  warn(message: string): void;
}

/** The `paint:` a field layer reads. */
export type FieldPaint = NonNullable<FieldLayer["paint"]>;
/** The `paint:` a flow layer reads. */
export type FlowPaint = NonNullable<FlowLayer["paint"]>;

/** What the factories take: the document layer's id (the custom layer's too, KTD2) and its paint. */
export interface GridLayerSpec<P> {
  id: string;
  paint?: P | undefined;
}

// ---------------------------------------------------------------------------
// MapLibre's custom-layer contract (5.x / 6.x), structurally
// ---------------------------------------------------------------------------

/**
 * `args.shaderData`: the current projection's prelude. `variantName` changes
 * whenever the rest does, so programs are cached by it (KTD3).
 */
export interface ShaderData {
  variantName: string;
  /** Declares `projectTile()` and its uniforms (Mercator: only `u_projection_matrix`). */
  vertexShaderPrelude: string;
  /** `#define PROJECTION_MERCATOR` or `#define GLOBE`. */
  define: string;
}

/** `args.defaultProjectionData`. Matrices are float64 on 6.x (`Mat4f64`), float32 on 5.x. */
export interface ProjectionData {
  mainMatrix: ArrayLike<number>;
  fallbackMatrix: ArrayLike<number>;
  tileMercatorCoords: ArrayLike<number>;
  clippingPlane: ArrayLike<number>;
  projectionTransition: number;
}

/** The custom-layer `render` / `prerender` arguments the layers read (maplibre-gl 5 and later). */
export interface RenderArgs {
  shaderData: ShaderData;
  defaultProjectionData: ProjectionData;
}

/**
 * What both factories return: a MapLibre custom layer, plus the two calls
 * the renderer forwards (MapLibre rejects `setPaintProperty` on a custom
 * layer, KTD2).
 */
export interface GridGlCustomLayer<P = Record<string, unknown>> {
  readonly id: string;
  readonly type: "custom";
  readonly renderingMode: "2d";
  onAdd(map: unknown, gl: WebGLRenderingContext | WebGL2RenderingContext): void;
  /** On maplibre-gl 4 the second argument is a matrix, not {@link RenderArgs}: the layer warns and draws nothing. */
  render(gl: WebGLRenderingContext | WebGL2RenderingContext, args: RenderArgs): void;
  prerender?(gl: WebGLRenderingContext | WebGL2RenderingContext, args: RenderArgs): void;
  onRemove(map: unknown, gl: WebGLRenderingContext | WebGL2RenderingContext): void;
  /**
   * Draw another field for the same source (a URL change, a time step):
   * replaced in place on the next frame, the layer staying in the map (R11).
   * `undefined` stops drawing until a field comes.
   */
  setField(field: GridField | undefined): void;
  /** The document's new `paint:` for this layer (a live update). */
  setPaint(paint: P | undefined): void;
}
