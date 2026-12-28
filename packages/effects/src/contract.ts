/**
 * @file The effect contract — what `registerEffect()` takes
 * @module @maplibre-yaml/effects
 *
 * @description
 * **Experimental** (0.7, D-A3): this contract may change in minor releases.
 *
 * An effect is a named, parameterized shader that *enhances* an ordinary
 * static layer. The document references it by name (`effect: { type, ...params }`)
 * and never carries GLSL; page JavaScript registers the shader. The static
 * layer the effect sits on is its fallback, by construction: without the
 * effects package, under an unsupported projection, or on export, that layer
 * renders as authored.
 */

import type { ZodType, ZodTypeDef } from "zod/v3";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { EffectInputName } from "./contract-inputs";

/**
 * A uniform value an effect hands its fragment shader.
 *
 * - `number` → `float`
 * - `boolean` → `bool`
 * - a hex color string (`"#rgb"`, `"#rrggbb"`) → `vec3` (0–1 RGB)
 * - a 2/3/4-element number array → `vec2`/`vec3`/`vec4`
 * - a list of hex color strings → a `vec3` array (`uniform vec3 name[n]`)
 *
 * @experimental
 */
export type UniformValue = number | boolean | string | readonly number[] | readonly string[];

/**
 * A texture an effect samples. A string names an image in the map — the
 * document's `images:` entries are registered under their names — or, when
 * it contains a `/`, a URL fetched directly, unless the host's
 * {@link AttachOptions.refuseUrl} refuses it (the page's `allowedOrigins`).
 * Programmatic callers may pass decoded pixels.
 *
 * @experimental
 */
export type TextureSource =
  | string
  | ImageBitmap
  | HTMLImageElement
  | HTMLCanvasElement
  | ImageData
  | { width: number; height: number; data: Uint8Array | Uint8ClampedArray };

/**
 * A per-feature attribute an effect declares (R5). The document binds it to
 * a style-spec expression beside the params (`effect: { type, material:
 * ["get", "facade_material"] }`); the mesh worker evaluates the binding per
 * feature with MapLibre's evaluator.
 *
 * - `number` → `float i.attr.<name>`
 * - `color` → `vec4 i.attr.<name>` (straight RGBA, 0–1; any style-spec colour)
 * - `category` → `float i.attr.<name>`, the index of the value in `values`
 *   (0, 1, …); a value not in `values` reads as absent
 *
 * `i.has.<name>` is false when the feature has no value: no binding in the
 * document, the expression yields null, a value of the wrong kind or outside
 * `values`, or a binding that does not compile (which warns once).
 *
 * @experimental
 */
export type AttributeSpec =
  | { type: "number" }
  | { type: "color" }
  | { type: "category"; values: ReadonlyArray<string | number | boolean> };

/**
 * How an effect's fragments combine with what is already drawn (R7).
 *
 * - `opaque` (the default): a depth prepass, depth writes on, the effect's
 *   front-most surface only.
 * - `alpha`: premultiplied alpha blending (`ONE, ONE_MINUS_SRC_ALPHA`).
 * - `additive`: `ONE, ONE`, glow that brightens whatever is behind.
 *
 * With `alpha` or `additive` the depth prepass is skipped and depth writes
 * are off, while the depth test stays on: the effect's own surfaces all
 * draw (a building behind another shows through), and MapLibre's other 3D
 * layers still hide it.
 *
 * @experimental
 */
export type BlendMode = "opaque" | "alpha" | "additive";

/** A style-spec layer object, as the fallback hook sees it. @experimental */
export type LayerSpec = Record<string, unknown>;

/**
 * What the library supplies to `effect_color(EffectInput i)`.
 *
 * Documented here for TypeScript readers; the GLSL struct (emitted from
 * contract-inputs.ts, which this copy is pinned to) is:
 *
 * ```glsl
 * struct EffectInput {
 *   vec2  uv;        // walls: (along the whole wall, up) in 0..1; roofs: (0.5, 0.5)
 *   vec2  faceSize;  // walls: (length, height) in metres as drawn; roofs: (0, 0)
 *   vec3  normal;    // outward unit normal, x east, y north, z up
 *   float diffuse;   // library lighting: two fixed lights (Tangram's), ~0–1.2
 *   float height;    // metres above the ground, as drawn
 *   bool  isRoof;
 *   vec2  screen;    // gl_FragCoord.xy, device pixels, y up
 *   float time;      // seconds of animation since attach (only when `animated`; see below)
 *   vec3  world;     // metres from the effect's anchor: x east, y north, z up
 *   vec3  sun;       // unit vector toward the map's light: x east, y north, z up
 *   float lit;       // max(dot(normal, sun), 0)
 *   float feature;   // a per-feature hash in [0, 1), identical across tile seams
 *   vec3  camera;    // the camera position, in the same metre frame as world
 *   float edge;      // roofs: metres to the nearest true roof edge; walls: 0
 *   float along;     // lines: metres along the line (continuous across tile seams); else 0
 *   float across;    // lines: -1 on the right of the line's direction .. +1 on its left; else 0
 *   float width;     // lines: the stroke's width, CSS px; else 0
 *   float block;     // drawing-buffer pixels per picture pixel: the scene's pixelate block, else 1
 *   EffectAttributes attr;  // the declared attributes (only when the effect declares some)
 *   EffectPresence   has;   // per attribute: does this feature have a value?
 * };
 * ```
 *
 * `feature` hashes the source's `promoteId` property when the source
 * declares one (then it is also stable across zoom levels), else the
 * building's geometry — each polygon's footprint corner, height and base,
 * the same at every tile level cut from one source zoom (on fills and lines,
 * the feature's properties); either way every piece of a feature split by
 * tile seams gets the same value. `edge` never counts the tile square a roof was
 * clipped to. `attr`/`has` exist only for an effect with `attributes`
 * (see {@link AttributeSpec}).
 *
 * `block` is the size, in drawing-buffer pixels, of the blocks a screen pass
 * that declares {@link ScreenEffectDefinition.block} (the built-in
 * `pixelate`) leaves the frame in, at this frame's zoom; 1 without one. An
 * effect drawn under such a pass draws its "one-pixel" lines and pixel-pitch
 * patterns `block` pixels wide, so each lands on exactly one block. It is
 * whole on the passes' grid, which past DPR 2 is a DPR 2 grid, so it can be
 * fractional in device pixels there.
 *
 * `sun` is read from the map's live light (`map.getLight()`), so it follows
 * whatever `light:` the document sets — `light.sun` or an authored
 * `position` — and `map.setLight`; with no `light:` it is MapLibre's default
 * light. Under `anchor: viewport` it turns with the bearing, as MapLibre's
 * own light does. `sun.z < 0` is a sun below the horizon. `diffuse` is
 * unchanged: two fixed lights, whatever the map's light.
 *
 * `time` follows the flow layer's repaint rules: it advances only while the
 * map is visible (not in a hidden tab, not scrolled off screen), and under
 * `prefers-reduced-motion: reduce` it freezes and the effect draws still
 * frames. After a pause it resumes where it stopped.
 *
 * @experimental
 */
export interface EffectInputDoc {
  uv: [number, number];
  faceSize: [number, number];
  normal: [number, number, number];
  diffuse: number;
  height: number;
  isRoof: boolean;
  screen: [number, number];
  time: number;
  world: [number, number, number];
  sun: [number, number, number];
  lit: number;
  feature: number;
  camera: [number, number, number];
  edge: number;
  along: number;
  across: number;
  width: number;
  block: number;
  attr: Record<string, number | [number, number, number, number]>;
  has: Record<string, boolean>;
}

/** `true` when `A` and `B` are the same union of keys, else `false`. */
type SameKeys<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
/** Compiles only for `true`. */
type Holds<T extends true> = T;

/**
 * Compile-time pin (ml-3mwb.7 U1): {@link EffectInputDoc}'s keys are exactly
 * the contract's inputs (contract-inputs.ts, from which the GLSL struct is
 * emitted). Adding, removing or renaming an input on one side and not the
 * other fails `pnpm typecheck` here.
 *
 * @internal
 */
export type EffectInputDocPinned = Holds<SameKeys<keyof EffectInputDoc, EffectInputName>>;

/** Options a host passes when attaching (all optional). @experimental */
export interface AttachOptions {
  /**
   * Where the mesh worker lives — one worker for every backend (extrusions
   * and fills). Defaults to `mesh-worker.js` beside the effects bundle;
   * `extrusions-worker.js` (its pre-U10 name) is the same file.
   */
  workerUrl?: string | URL;
  /** Back-face culling (default true). */
  cull?: boolean;
  /**
   * Depth-only prepass so the effect shades each pixel once (default true;
   * the prepass fetches a single 8-byte attribute, so on a GPU it costs far
   * less than the occluded shading it saves — on SwiftShader it is roughly
   * neutral).
   */
  prepass?: boolean;
  /** Per-frame main-thread budget for uploading built tiles, ms (default 12). */
  buildBudgetMs?: number;
  /**
   * The tile-seam registry (default true): it stitches walls the tile
   * generator cut at tile edges so their texture coordinates run over the
   * whole wall, AND unifies `i.feature` for buildings split across tiles
   * without `promoteId`. `false` turns off both — each tile piece then keeps
   * its own geometric hash. Diagnostic switch.
   */
  seams?: boolean;
  /**
   * Draw each area from one tile level while MapLibre briefly shows a parent
   * tile beside its children during a zoom (default true). `false` draws
   * both, overlapping. Diagnostic switch.
   */
  dedupeTiles?: boolean;
  /**
   * The host's URL check, asked before the backend requests a URL the
   * document named — today an effect's texture URL. Return an Error to
   * refuse (the URL is never requested; the effect declares absence with
   * the error's message and the static layer renders, its fallback), or
   * `undefined` to allow. A check that throws refuses.
   *
   * `<ml-map>` passes its renderer's `allowedOrigins` check; a host
   * attaching effects itself passes `(url) => renderer.refuseUrl(url)` (or
   * `originRefusal(policy, [url])` from `@maplibre-yaml/core`), so the
   * refusal reads as it does everywhere else. Absent: every URL is
   * requested.
   */
  refuseUrl?: (url: string) => Error | undefined;
}

/** What a backend needs to draw one effect on one layer. @experimental */
export interface BackendContext<P = unknown> {
  map: MapLibreMap;
  /** The static layer the effect enhances. */
  layerId: string;
  definition: EffectDefinition<P>;
  /** Params after zod parsing (defaults applied). */
  params: P;
  options: AttachOptions;
  /**
   * The document's attribute bindings: attribute name → style-spec
   * expression, for the attributes the definition declares and the block
   * binds (R5).
   */
  bindings?: Readonly<Record<string, unknown>>;
}

/** A backend's live attachment for one layer. @experimental */
export interface BackendHandle {
  /** False when the backend declared absence (the static layer is showing). */
  readonly active: boolean;
  /** Why it is inactive, when it is. */
  readonly reason?: string;
  /** Resolves once the visible tiles are built (or immediately when inactive). */
  ready(): Promise<void>;
  /** Remove the effect and restore the static layer. Idempotent. */
  detach(): void;
  /** Backend-specific counters, for tests and the demo HUD. */
  readonly stats?: Record<string, number>;
  /** The id of the layer the backend added to the map, when it adds one. */
  readonly customLayerId?: string;
  /** The layer the effect was inserted before (the static layer's upper neighbour). */
  readonly beforeId?: string;
  /** Backend diagnostics for tests (shape may change freely). */
  readonly debug?: Record<string, () => unknown>;
}

/**
 * A rendering backend: what draws effects on one kind of layer. Documents
 * never name it (R17), and an effect need not either: the layer's type
 * picks the backend whose {@link Backend.layerTypes} include it.
 *
 * @experimental
 */
export interface Backend {
  readonly name: string;
  /**
   * The MapLibre layer types this backend draws, e.g. `["fill-extrusion"]`.
   * An effect without `backend:` attaches to each layer through the backend
   * that lists the layer's type.
   */
  readonly layerTypes: readonly string[];
  attach<P>(ctx: BackendContext<P>): BackendHandle;
}

/**
 * An effect definition — the argument to `registerEffect()`.
 *
 * @experimental
 */
export interface EffectDefinition<P = unknown> {
  /** The name documents use: `effect: { type: <this> }`. Kebab-case. */
  type: string;
  /**
   * Pins the effect to one backend (e.g. `backends.extrusions`).
   *
   * @deprecated Omit it. An effect without `backend:` applies to every kind
   * of layer a backend draws (fill-extrusion, fill and line today): at
   * attach, the layer's type picks the backend. A pinned effect works as
   * before and draws only on the layer types its backend lists. On any
   * other layer it is not drawn (the static layer renders, with one
   * warning), and a document applying it there gets one parse warning.
   */
  backend?: Backend;
  /**
   * The params schema. Documents carry params flat beside `type` (KTD6);
   * with the package loaded, core validates them against this schema at
   * parse time, with line numbers. Use `.default()` for every optional param.
   */
  params: ZodType<P, ZodTypeDef, unknown>;
  /**
   * Sampler uniforms: GLSL name → texture. Strings name the document's
   * `images:` entries.
   */
  textures?: (params: P) => Record<string, TextureSource>;
  /** Value uniforms: GLSL name → value (types inferred, see {@link UniformValue}). */
  uniforms?: (params: P) => Record<string, UniformValue>;
  /**
   * GLSL ES 3.00 source defining `vec4 effect_color(EffectInput i)`; may
   * declare its own helper functions. The library declares the uniforms and
   * samplers above, the `EffectInput` struct and the `fx_*` helpers. Return
   * premultiplied RGBA (alpha 1 for opaque).
   */
  fragment: string;
  /**
   * The export lowering: the layer the emitted style should carry instead of
   * the effect — usually the layer unchanged (`(p, layer) => layer`), or
   * `null` when the layer doesn't export. Mandatory: an effect without a fallback is a
   * silent hole in every exported map.
   */
  fallback: (params: P, layer: LayerSpec) => LayerSpec | null;
  /**
   * True when the shader reads `i.time`: the backend then repaints every
   * frame while attached and the map is visible — never in a hidden tab or
   * while the map is off screen, and under `prefers-reduced-motion: reduce`
   * `i.time` freezes and only still frames are drawn (the flow layer's
   * rules). False (the default) means the effect never calls
   * `triggerRepaint` on its own — an idle map stays idle (KTD7).
   */
  animated?: boolean;
  /**
   * A height multiplier the backend applies on top of the layer's own
   * `fill-extrusion-height`/`-base` (e.g. Tangram's zoom-dependent
   * exaggeration). Default: 1.
   */
  heightScale?: (zoom: number, params: P) => number;
  /**
   * Per-feature attributes the shader reads as `i.attr.<name>` and
   * `i.has.<name>` (R5). Names are GLSL identifiers and may not repeat a
   * param name: the document writes bindings and params side by side. At
   * most 8 channels (a colour takes 4).
   */
  attributes?: Readonly<Record<string, AttributeSpec>>;
  /** How fragments combine with the frame (default `opaque`); see {@link BlendMode}. */
  blend?: BlendMode;
  /** One line for docs and error messages. */
  description?: string;
}

// ------------------------------------------------------------------ screen

/**
 * What the library supplies to `screen_color(ScreenInput s)` (ml-3mwb U8).
 *
 * Documented here for TypeScript readers; the GLSL struct is:
 *
 * ```glsl
 * struct ScreenInput {
 *   vec4  color;   // the frame MapLibre has drawn so far, at uv (premultiplied, as drawn)
 *   vec2  uv;      // 0..1 across the drawing buffer, y up
 *   vec2  pixel;   // gl_FragCoord.xy: device pixels (or blocks, see below), y up
 *   vec2  texel;   // 1 / size: one pixel (or block) in uv
 *   vec2  size;    // the drawing buffer, device pixels (or blocks)
 *   float time;    // seconds of animation (only when `animated`; frozen under reduced motion)
 * };
 * vec4 fx_frame(vec2 uv);  // the frame at any uv (neighbours, blurs)
 * vec3 fx_glow(vec2 uv);   // with `glow`: the blurred bright parts of the frame
 * ```
 *
 * **Blocks** (ml-5ya9): from a pass that declares {@link
 * ScreenEffectDefinition.block} to the end of its placement, passes run on
 * a grid of blocks that many pixels wide. `color` is the frame at the
 * block's centre pixel and `uv` that pixel's uv (one value per block), and
 * `pixel`, `texel` and `size` count blocks: a dither or a grain written per
 * pixel follows the blocks unchanged.
 *
 * @experimental
 */
export interface ScreenInputDoc {
  color: [number, number, number, number];
  uv: [number, number];
  pixel: [number, number];
  texel: [number, number];
  size: [number, number];
  time: number;
}

/**
 * The screen backend: one full-frame custom layer per placement, which
 * reads the frame MapLibre has drawn (`copyTexSubImage2D`) and runs the
 * document's `screen:` passes over it. Its GL code is a lazy chunk
 * (`backends/screen.js`), fetched only by a map that has screen passes.
 *
 * @experimental
 */
export interface ScreenBackend {
  readonly name: "screen";
  readonly kind: "screen";
}

/**
 * A full-frame screen effect: the argument to `registerEffect()` with
 * `backend: backends.screen`. A document lists it under `runtime.screen`
 * (v1 `screen:`) as `{ type, before?, ...params }`.
 *
 * Screen passes have no style.json form: `mlym emit` drops them with a
 * lossy warning, so there is no `fallback`.
 *
 * @experimental
 */
export interface ScreenEffectDefinition<P = unknown> {
  /** The name documents use: `screen: [{ type: <this> }]`. Kebab-case. */
  type: string;
  backend: ScreenBackend;
  /**
   * The params schema (flat beside `type` and `before`); validated at parse
   * time. In a `z.object`, a document may write any `z.number()` param as a
   * MapLibre zoom expression (`["interpolate", ["linear"], ["zoom"], …]` or
   * `["step", ["zoom"], …]`; ml-5ya9): every output is checked against the
   * number's schema, and the hooks below are called again whenever the
   * map's zoom changes the params.
   */
  params: ZodType<P, ZodTypeDef, unknown>;
  /** Value uniforms: GLSL name → value (types inferred, see {@link UniformValue}). */
  uniforms?: (params: P) => Record<string, UniformValue>;
  /**
   * GLSL ES 3.00 source defining `vec4 screen_color(ScreenInput s)`; may
   * declare its own helpers. Return premultiplied RGBA: what the frame
   * holds at this pixel after the pass.
   */
  fragment: string;
  /**
   * Ask the library for the blurred bright parts of the frame, read with
   * `fx_glow(uv)`: a bright pass (luminance above `threshold`, 0 to 1) and
   * a separable blur `radius` texels wide, both at quarter resolution. It is
   * the input of bloom, halation and glow looks. Omit it (or return null)
   * for none.
   */
  glow?: (params: P) => { threshold: number; radius: number } | null | undefined;
  /**
   * True when the shader reads `s.time` (or a function of the params): the
   * pass then follows the animation policy of every animated effect, with
   * frames only while the map is visible and `s.time` frozen under
   * `prefers-reduced-motion: reduce`.
   */
  animated?: boolean | ((params: P) => boolean);
  /**
   * The size, in CSS pixels, of the square blocks this pass leaves the frame
   * in (the built-in `pixelate`'s `size`). The library rounds it to whole
   * frame pixels (at least 1); this pass and the ones after it in its
   * placement then run once per block (see {@link ScreenInputDoc}), and layer
   * effects under it read the block as `i.block`. Omit it for a pass that
   * keeps the frame's pixels.
   */
  block?: (params: P) => number;
  /** One line for docs and error messages. */
  description?: string;
}
