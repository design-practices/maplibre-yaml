/**
 * @file `backends.tiles`, the implementation (lazy entry `backends/tiles.js`)
 * @module @maplibre-yaml/effects/backends/tiles
 *
 * @description
 * ml-3mwb.7.17 (the 3D Tiles plan's U6, DECISIONS 4 and 5): an effect on a
 * document's `3d-tiles` layer shades the mesh @maplibre-yaml/3d-tiles
 * draws. The mesh is three.js's: its materials are three's own (PBR,
 * textures, the un-effected look), so this backend draws nothing itself.
 * It assembles the effect's GLSL against the contract — every `i.*` the mesh
 * supplies written from it, every other at the `tiles` kind's neutral value
 * (contract-inputs.ts) — and hands the result to the layer's renderer
 * through {@link TilesEffectTarget.setEffect}, the protocol below, which
 * the renderer applies to its materials in `onBeforeCompile`. This package
 * never imports three.js; the renderer never imports this package.
 *
 * What the mesh supplies (the renderer's varyings, in the effect's anchor
 * frame: metres east, north and up from the tileset's centre):
 *
 * - `world` (`fx_v_world`), `height` (its z, above the map's ground plane);
 * - `normal` (`fx_v_normal`, turned to face the camera on a back face), or,
 *   on a mesh without normals (`FX_HAS_NORMAL` undefined: Google's
 *   photorealistic tiles), each triangle's faceted normal from the screen
 *   derivatives of `world`; `diffuse` the two fixed lights on it, `isRoof`
 *   `normal.z > 0.7`, `lit` the map's light on it;
 * - `feature` (`fx_v_feature`): the hash {@link TilesEffect.feature} gives
 *   each feature, which the renderer writes per vertex — the feature's
 *   properties hashed when the tileset carries them (stable across tiles and
 *   levels of detail, as `promoteId` makes vector features), else its
 *   per-tile ID's, else 0;
 * - `camera` (`u_fx_camera`), in the same frame.
 *
 * This backend supplies the frame's inputs (`sun` from the map's light,
 * `time` under the animation policy, `block`, `screen`) as uniforms it
 * updates in {@link TilesEffect.frame}. `uv`, `faceSize`, `edge`, `along`,
 * `across` and `width` read neutral (uv: DECISION 4, a triplanar uv is
 * ml-fug8); `attr` and `has` read their members' neutral values (a
 * tileset's features are not bound by style expressions).
 *
 * Absence, one warning, the mesh drawn unshaded: the guard's reasons (the
 * shared floor, no WebGL2, terrain: the pending cell), a renderer that takes
 * no effects, a renderer that cannot draw the mesh, a texture that never
 * arrives. Under terrain switched on later the effect suspends (the mesh
 * draws unshaded) and resumes when it goes.
 */

import type { Map as MapLibreMap } from "maplibre-gl";
import type { BackendContext, BackendHandle, BlendMode, TextureSource } from "../../contract";
import { assembleFragment, resolveUniform, checkUniformName, type FragmentKind, type ResolvedUniform } from "../../glsl";
import { attributeLayout, type AttributeLayout } from "../shared/feature-table";
import { SunTracker } from "../../light";
import { AnimationGate } from "../../animation";
import { effectsUnsupported, notDrawnWarning, runtimeFloor } from "../shared/guard";
import { probeMainMatrix } from "../shared/adapter";
import { isMercatorVariant } from "../shared/projection";
import { resolveTexture } from "../shared/gl";
import { sceneBlock } from "../shared/block";
import { warnOnce } from "../../log";

/** A uniform as three.js reads one: the renderer hands these objects to its programs as they are. */
export interface TilesUniform {
  value: number | number[] | boolean;
}

/**
 * The effect, assembled for a 3D Tiles mesh: what the backend hands the
 * layer's renderer (`setEffect`). A plain-data protocol — mirrored, not
 * imported, by @maplibre-yaml/3d-tiles.
 *
 * @internal
 */
export interface TilesEffect {
  /** The program's identity: when it changes, the renderer recompiles its materials. */
  key: string;
  /**
   * GLSL ES 3.00 for the start of the fragment shader (before three's own
   * code): the frame's and the effect's uniforms and samplers, the
   * `EffectInput` struct and the `fx_*` helpers, the effect's source and
   * `vec4 fx_tiles_color()`, which builds `i` and returns
   * `effect_color(i)`. It reads the renderer's varyings `fx_v_world`,
   * `fx_v_normal`, `fx_v_feature` and its uniform `u_fx_camera`; the
   * renderer defines `FX_HAS_NORMAL` for a mesh with normals.
   */
  fragment: string;
  /** The value uniforms (the frame's and the effect's), updated in place by {@link frame}. */
  uniforms: Record<string, TilesUniform>;
  /** The samplers: decoded pixels, uploaded unflipped and not premultiplied, mipmapped, repeating. */
  textures: Record<string, Exclude<TextureSource, string>>;
  /** How the effect's premultiplied colour combines with the frame. */
  blend: BlendMode;
  /**
   * When the effect reads `i.feature` (else absent: the renderer writes 0):
   * the hash in [0, 1) of a feature from its properties when the tileset
   * has them, else from its ID.
   */
  feature?: (properties: Record<string, unknown> | null | undefined, id: number) => number;
  /**
   * Before each frame, with MapLibre's render arguments: refreshes the
   * frame's uniforms; false while the effect is suspended (draw the mesh
   * unshaded).
   */
  frame(renderArgs?: unknown): boolean;
}

/**
 * What a 3D Tiles renderer's custom layer offers the backend
 * (`map.getLayer(id).implementation`).
 *
 * @internal
 */
export interface TilesEffectTarget {
  layerType?: string;
  /** Shade the mesh with `effect`, or (null) draw it unshaded again. */
  setEffect?(effect: TilesEffect | null): void;
  /** The effect as last set. */
  currentEffect?(): TilesEffect | null;
  /** Settles once the mesh has drawn its visible tiles, shaded when an effect is set. */
  whenDrawn?(): Promise<void>;
  /** Why the mesh is not drawn (the renderer's notice), once known. */
  unavailable?: string | null;
}

/**
 * The 3D Tiles mesh's descriptor for the shared assembly (glsl.ts
 * `assembleFragment`, KTD2): the renderer's varyings, the normal (the
 * mesh's, or each triangle's faceted one), and an expression for each input
 * the mesh supplies; every other input reads the `tiles` kind's neutral
 * value. The renderer splices it into three.js's own fragment shader and
 * calls `fx_tiles_color()` there, so {@link assembleTilesFragment} takes
 * the assembly's `main()` form to a function (the main entries carry no
 * second form).
 *
 * An effect with `attributes` gets its `attr` / `has` struct, every member
 * at its neutral value (a tileset's features are not bound by style
 * expressions): the assembly reads them from feature-table texels, which
 * here are constant zeros — zeroed channels and a clear presence bit, the
 * table's own "no value" (contract-inputs.ts CONTRACT_STRUCT_NEUTRALS).
 *
 * @internal
 */
export function tilesFragmentKind(layout: AttributeLayout | null): FragmentKind {
  const texels = layout && layout.slots.length ? layout.texels : 0;
  return {
    kinds: ["tiles"],
    varyings: "in vec3 fx_v_world;\nin vec3 fx_v_normal;\nflat in float fx_v_feature;",
    prelude: Array.from({ length: texels }, (_, k) => `const vec4 fx_v_t${k} = vec4(0.0);\n`).join(""),
    preamble:
      "#ifdef FX_HAS_NORMAL\n" +
      "  vec3 fx_n = normalize(fx_v_normal) * (gl_FrontFacing ? 1.0 : -1.0);\n" +
      "#else\n" +
      "  vec3 fx_n = normalize(cross(dFdx(fx_v_world), dFdy(fx_v_world)));\n" +
      "#endif\n",
    inputs: {
      normal: "fx_n",
      // Tangram's two fixed lights (glsl.ts buildVertexShader) on the mesh's normal
      diffuse: "max(0.0, dot(fx_n, vec3(-0.2264554, -0.7925939, 0.5661385))) + 0.5 * max(0.0, dot(fx_n, vec3(0.0, -0.7071068, 0.7071068)))",
      height: "fx_v_world.z",
      isRoof: "fx_n.z > 0.7",
      world: "fx_v_world",
      lit: "max(dot(fx_n, u_fx_sun), 0.0)",
      feature: "fx_v_feature",
    },
  };
}

/**
 * The effect's fragment code for a 3D Tiles mesh (see {@link TilesEffect.fragment}).
 *
 * @internal
 */
export function assembleTilesFragment(
  fragment: string,
  uniforms: ResolvedUniform[],
  samplers: string[],
  layout: AttributeLayout | null
): string {
  const src = assembleFragment(tilesFragmentKind(layout), fragment, uniforms, samplers, layout, 0);
  // main() form → function form: three's shader has its own version, precision, output and main()
  const fn = src
    .replace("#version 300 es\nprecision highp float;\nprecision highp int;\n", "")
    .replace("out vec4 fx_fragColor;\n", "")
    .replace("void main() {\n", "vec4 fx_tiles_color() {\n")
    .replace("  fx_fragColor = effect_color(i);\n", "  return effect_color(i);\n");
  if (fn.includes("fx_fragColor") || !fn.includes("vec4 fx_tiles_color() {")) throw new Error("[effects] the 3D Tiles assembly does not match the shared assembly's form");
  return fn;
}

/** 32-bit FNV-1a over a string's UTF-16 code units (shared/feature-hash.ts `fnv1a`). */
function fnv(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}

/** 24 bits in [0, 1), exact in float32 (shared/feature-hash.ts `toUnit`). */
const unit = (h: number): number => (h >>> 8) / 16777216;

/**
 * The hash of a feature: its properties' (stable across tiles and levels of
 * detail), else its ID's (per tile), in [0, 1). With properties it is
 * exactly the fills' and lines' `propertyHash` (shared/feature-hash.ts,
 * the sorted properties' JSON; tests/tiles-backend.test.ts keeps the two
 * equal — written out here so this lazy entry shares no chunk with the
 * vector backends' hashing). The IDs of one tile are small consecutive
 * integers, which FNV-1a alone maps to nearly equal values: they are mixed
 * (murmur3's finalizer) first.
 */
export function tilesFeatureHash(properties: Record<string, unknown> | null | undefined, id: number): number {
  if (properties && Object.keys(properties).length > 0) {
    const keys = Object.keys(properties).sort();
    return unit(fnv(JSON.stringify(keys.map((k) => [k, properties[k]]))));
  }
  let h = fnv(String(id));
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return unit((h ^ (h >>> 16)) >>> 0);
}

/**
 * Why an effect on a 3D Tiles mesh is not drawn when the layer's renderer
 * takes no effects (an @maplibre-yaml/3d-tiles older than the tiles kind),
 * or could not draw the mesh (`why`: the renderer's own notice). The
 * guard's other reasons (shared/guard.ts) are every kind's.
 *
 * @internal
 */
export function tilesUnshadeable(why?: string): string {
  return why ? `the 3D Tiles mesh is not drawn: ${why}` : "this 3D Tiles renderer takes no effects (load @maplibre-yaml/3d-tiles 0.1 or later)";
}

/** The custom layer under the effect's layer id, if it speaks the protocol's layer type. */
function targetOf(map: MapLibreMap, layerId: string): TilesEffectTarget | undefined {
  const layer = map.getLayer(layerId) as { implementation?: TilesEffectTarget } | undefined;
  const impl = layer?.implementation;
  return impl?.layerType === "3d-tiles" ? impl : undefined;
}

/** One effect on one 3D Tiles layer. */
class TilesEffectRun {
  reason: string | undefined;
  private detached = false;
  private target: TilesEffectTarget | undefined;
  private gate: AnimationGate | null = null;
  private readonly sun = new SunTracker();
  private effect: TilesEffect | null = null;
  private suspended = false;
  readonly ready: Promise<void>;

  constructor(private readonly ctx: BackendContext<unknown>) {
    this.ready = this.start();
  }

  private absent(why: string): void {
    this.reason = why;
    warnOnce(notDrawnWarning(this.ctx.definition.type, this.ctx.layerId, why));
  }

  private async start(): Promise<void> {
    const { map, layerId, definition, params, options } = this.ctx;
    const unsupported = effectsUnsupported(map, "tiles");
    if (unsupported) return this.absent(unsupported);
    const target = targetOf(map, layerId);
    if (!target?.setEffect) return this.absent(tilesUnshadeable());
    if (target.unavailable) return this.absent(tilesUnshadeable(target.unavailable));
    this.target = target;

    let resolved: ResolvedUniform[];
    const textures: Record<string, Exclude<TextureSource, string>> = {};
    try {
      resolved = Object.entries(definition.uniforms?.(params) ?? {}).map(([name, value]) => resolveUniform(definition.type, name, value));
      const sources = definition.textures?.(params) ?? {};
      for (const name of Object.keys(sources)) checkUniformName(definition.type, name);
      await Promise.all(
        Object.entries(sources).map(async ([name, src]) => {
          textures[name] = await resolveTexture(map, name, src, options.refuseUrl);
        })
      );
    } catch (error) {
      return this.absent(error instanceof Error ? error.message : String(error));
    }
    if (this.detached) return;

    const layout = definition.attributes ? attributeLayout(definition.attributes) : null;
    const uniforms: Record<string, TilesUniform> = {
      u_fx_time: { value: 0 },
      u_fx_sun: { value: [...this.sun.read(map)] },
      u_fx_block: { value: 1 },
    };
    for (const u of resolved) uniforms[u.name] = { value: u.type === "float" || u.type === "bool" ? u.value[0]! : u.value };
    if (definition.animated) this.gate = new AnimationGate(map.getContainer?.() ?? null, () => map.triggerRepaint());
    const fragment = assembleTilesFragment(definition.fragment, resolved, Object.keys(textures), layout);
    const readsFeature = /\.feature\b/.test(definition.fragment);
    this.effect = {
      key: `${definition.type}:${hashText(fragment)}`,
      fragment,
      uniforms,
      textures,
      blend: definition.blend ?? "opaque",
      ...(readsFeature ? { feature: tilesFeatureHash } : {}),
      frame: (args) => this.frame(args),
    };
    target.setEffect(this.effect);
    await target.whenDrawn?.();
    if (target.unavailable) this.absent(tilesUnshadeable(target.unavailable));
  }

  /** The variant MapLibre drew the last frame in (`mercator`, or the sphere's), for tests and the HUD. */
  private variant: string | null = null;

  /**
   * The frame's uniforms; false while suspended: terrain switched on (the
   * pending cell), or render arguments without a projection matrix
   * (maplibre-gl 4's, on a map that did not say its version).
   */
  private frame(args?: unknown): boolean {
    const { map } = this.ctx;
    const effect = this.effect;
    if (!effect || this.detached) return false;
    if (args !== undefined) this.variant = isMercatorVariant(args) ? "mercator" : "sphere";
    const why = args !== undefined && !probeMainMatrix(args) ? runtimeFloor() : effectsUnsupported(map, "tiles");
    if (why !== undefined) {
      if (!this.suspended) warnOnce(notDrawnWarning(this.ctx.definition.type, this.ctx.layerId, why));
      this.suspended = true;
      return false;
    }
    this.suspended = false;
    effect.uniforms["u_fx_sun"]!.value = [...this.sun.read(map)];
    effect.uniforms["u_fx_block"]!.value = sceneBlock(map);
    if (this.gate) {
      effect.uniforms["u_fx_time"]!.value = this.gate.time();
      if (this.gate.running) map.triggerRepaint();
    }
    return true;
  }

  get active(): boolean {
    return !this.detached && this.reason === undefined && !this.suspended;
  }

  /** The assembled program, the last sun and the animation clock (tests, the demo HUD). */
  debug() {
    return {
      program: () =>
        this.effect
          ? { key: this.effect.key, fragment: this.effect.fragment, sun: [...this.sun.current], variant: this.variant, animation: this.gate?.snapshot() ?? null }
          : null,
    };
  }

  detach(): void {
    if (this.detached) return;
    this.detached = true;
    this.gate?.dispose();
    this.gate = null;
    // the layer that took it, and the one in its place now (a lost WebGL context rebuilds it with the effect)
    for (const t of new Set([this.target, targetOf(this.ctx.map, this.ctx.layerId)])) {
      if (t && this.effect && t.currentEffect?.() === this.effect) t.setEffect?.(null);
    }
    this.effect = null;
  }
}

/** A short stable hash of a string (FNV-1a, hex): the program key. */
function hashText(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16);
}

/** Attach one effect to a `3d-tiles` layer's mesh (the stub's `attach`). */
export function attachTiles(ctx: BackendContext<unknown>): BackendHandle {
  const run = new TilesEffectRun(ctx);
  return {
    get active() {
      return run.active;
    },
    get reason() {
      return run.reason;
    },
    // the effect draws inside the layer's own custom layer
    get customLayerId() {
      return ctx.layerId;
    },
    debug: run.debug(),
    ready: () => run.ready,
    detach: () => run.detach(),
  };
}
