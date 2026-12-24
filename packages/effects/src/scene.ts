/**
 * @file Scene blocks — `runtime.lighting` (ground shadows) on a live map
 * @module @maplibre-yaml/effects
 *
 * @description
 * ml-3mwb U7 (R9, KTD15). A document's scene blocks are map-wide, not
 * per-layer: `runtime.lighting.shadows` (v1 root `lighting:`) turns on
 * ground shadows from every `fill-extrusion` layer with an extrusion effect
 * plus each plain `fill-extrusion` layer `shadows.layers` names (which
 * casts only: its static layer stays as drawn). Presence turns them on; an
 * `opacity: 0` keeps the shadow layer installed, drawing nothing visible.
 *
 * `<ml-map>` calls {@link attachScene} through the effects host after
 * attaching the layer effects; a vanilla map over an exported style can
 * call it by hand.
 *
 * @experimental
 */

import type { Map as MapLibreMap } from "maplibre-gl";
import { z } from "zod/v3";
import type { AttachOptions } from "./contract";
import { parseHexColor } from "./glsl";
import { warnOnce } from "./log";
import { getAttachedEffects, type EffectIssue } from "./attach";
import { attachShadowCaster } from "./backends/extrusions/backend";
import {
  ShadowLayer,
  DEFAULT_SHADOW_COLOR,
  DEFAULT_SHADOW_OPACITY,
  type ShadowDebug,
  type ShadowStats,
  type ShadowStyle,
} from "./backends/extrusions/shadows";

/** The scene blocks of a document. @experimental */
export interface Scene {
  /** `runtime.lighting` (v1 root `lighting:`). */
  lighting?: {
    shadows?: { color?: string; opacity?: number; layers?: string[] };
  };
}

/** Options for {@link attachScene}. @experimental */
export interface SceneOptions {
  /** Passed to the shadow-only casters (`workerUrl`, …). */
  attach?: AttachOptions;
  /** Test diagnostics (not API). @internal */
  debug?: ShadowDebug;
}

/** The ground shadows of an attached scene. @experimental */
export interface ShadowsHandle {
  /** False when the shadows declared absence (one warning said why). */
  readonly active: boolean;
  readonly reason?: string;
  readonly stats: ShadowStats;
  /** Change colour or opacity live (a hex colour, 0–1). @internal diagnostics too */
  set(style: { color?: string; opacity?: number }, debug?: ShadowDebug): void;
}

/** What {@link attachScene} returns. @experimental */
export interface SceneHandle {
  /** Null when the scene asks for no shadows. */
  readonly shadows: ShadowsHandle | null;
  /** Resolves when every shadow-only caster has built its visible tiles. */
  ready(): Promise<void>;
  /** Remove the shadows (and the shadow-only casters). Idempotent. */
  detach(): void;
}

const Hex = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, "expected a hex colour, #rgb or #rrggbb");
const SceneSchema = z
  .object({
    lighting: z
      .object({
        shadows: z
          .object({ color: Hex.optional(), opacity: z.number().min(0).max(1).optional(), layers: z.array(z.string()).optional() })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
  })
  .passthrough();

/**
 * Validate a document's scene blocks. An empty array means valid.
 *
 * @experimental
 */
export function validateScene(scene: Scene): EffectIssue[] {
  const result = SceneSchema.safeParse(scene);
  return result.success ? [] : result.error.issues.map((i) => ({ path: i.path, message: i.message }));
}

const scenes = new WeakMap<MapLibreMap, SceneHandle>();

function style(s: { color?: string; opacity?: number }, base?: ShadowStyle): ShadowStyle {
  return {
    color: s.color !== undefined ? parseHexColor(s.color)! : base?.color ?? parseHexColor(DEFAULT_SHADOW_COLOR)!,
    opacity: s.opacity ?? base?.opacity ?? DEFAULT_SHADOW_OPACITY,
  };
}

/**
 * Attach a document's scene blocks to a live map whose style holds its
 * layers. One scene per map: attaching again replaces the last. Never
 * throws for an unsupported environment: the shadows declare absence (one
 * warning) and the map draws without them.
 *
 * @experimental
 *
 * @example
 * ```ts
 * attachEffects(map, [{ layerId: "buildings", effect: { type: "tonal-hatch" } }]);
 * const scene = attachScene(map, { lighting: { shadows: { opacity: 0.4 } } });
 * ```
 */
export function attachScene(map: MapLibreMap, scene: Scene, options: SceneOptions = {}): SceneHandle {
  scenes.get(map)?.detach();
  const issues = validateScene(scene);
  const shadows = scene.lighting?.shadows;
  if (issues.length || !shadows) {
    if (issues.length) {
      const why = issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
      warnOnce(`[effects] runtime.lighting is not drawn (${why}).`);
    }
    return { shadows: null, ready: () => Promise.resolve(), detach() {} };
  }

  const layer = new ShadowLayer(map, style(shadows));
  if (options.debug) layer.debug = { ...options.debug };
  const withEffect = new Set(getAttachedEffects(map).map((e) => e.layerId));
  const casters = (shadows.layers ?? []).flatMap((id) => {
    if (withEffect.has(id)) return []; // its effect already casts
    const type = (map.getLayer(id) as { type?: string } | undefined)?.type;
    if (type !== "fill-extrusion") {
      warnOnce(
        `[effects] shadows.layers: "${id}" ${type ? `is a ${type} layer, not a fill-extrusion` : "is not in the map"}; it casts no shadow.`
      );
      return [];
    }
    return [attachShadowCaster(map, id, options.attach)];
  });
  layer.start();

  let detached = false;
  const handle: SceneHandle = {
    shadows: {
      get active() {
        return layer.status === "active" || layer.status === "waiting";
      },
      get reason() {
        return layer.reason;
      },
      stats: layer.stats,
      set: (s, debug) => layer.set(style(s, layer.style), debug),
    },
    ready: () => Promise.all(casters.map((c) => c.ready())).then(() => undefined),
    detach() {
      if (detached) return;
      detached = true;
      layer.detach();
      for (const c of casters) c.detach();
      if (scenes.get(map) === handle) scenes.delete(map);
    },
  };
  scenes.set(map, handle);
  return handle;
}

/**
 * The scene attached to a map (by `<ml-map>` or by hand), for inspection
 * and tests.
 *
 * @experimental
 */
export function getAttachedScene(map: MapLibreMap): SceneHandle | undefined {
  return scenes.get(map);
}
