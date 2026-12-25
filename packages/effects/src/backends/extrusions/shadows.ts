/**
 * @file Ground shadows — the shadow vector, the defaults and the handle types
 * @module @maplibre-yaml/effects/backends/extrusions
 *
 * @description
 * ml-3mwb U7 (R9–R12, KTD4). What a page can read without the shadow pass
 * itself: the sun → shadow-vector maths (with its low-sun clamp and fade),
 * the defaults and the stats a handle exposes. The pass — the custom layer,
 * its GLSL and its GL state — is `shadow-layer.ts`, loaded on demand by
 * `attachScene` only when a document asks for shadows (its own lazy entry,
 * `dist/backends/extrusions-shadows*.js`), so a page with effects but no
 * shadows never fetches it.
 */

/** The longest shadow, in multiples of the caster's height (R12). */
export const SHADOW_MAX_LENGTH = 8;
/** Shadows longer than this (× height) fade: coverage = smoothstep(FADE_FROM / length). */
export const SHADOW_FADE_FROM = 4;
/** @experimental */
export const DEFAULT_SHADOW_COLOR = "#1a1f2e";
/** @experimental */
export const DEFAULT_SHADOW_OPACITY = 0.45;
/** The shadow layer's id in the map. */
export const SHADOW_LAYER_ID = "::fx-shadows";

/**
 * The shadow vector for a sun (a unit vector toward it: east, north, up):
 * `k = −sun.xy / sun.z`, east-north metres of shadow per metre of height,
 * clamped to {@link SHADOW_MAX_LENGTH}; `length` is the unclamped |k|
 * (cot altitude). `coverage` is 1 up to {@link SHADOW_FADE_FROM} and then
 * `smoothstep(4 / length)`: 0.5 at the clamp, falling continuously to 0 at
 * the horizon, so the shadows fade out at sunset instead of popping. Null
 * at or below the horizon: no shadow, no draws.
 */
export function shadowVector(sun: readonly [number, number, number]): { k: [number, number]; length: number; coverage: number } | null {
  const [x, y, z] = sun;
  if (!(z > 1e-6)) return null;
  let kx = -x / z, ky = -y / z;
  const length = Math.hypot(kx, ky);
  if (length > SHADOW_MAX_LENGTH) {
    kx *= SHADOW_MAX_LENGTH / length;
    ky *= SHADOW_MAX_LENGTH / length;
  }
  const t = Math.min(1, SHADOW_FADE_FROM / length);
  return { k: [kx, ky], length, coverage: t * t * (3 - 2 * t) };
}

/** What the shadow pass draws with. */
export interface ShadowStyle {
  color: [number, number, number];
  opacity: number;
}

/** Diagnostics a test page may switch (not API). @internal */
export interface ShadowDebug {
  /** "add" is the AE3 negative control: coverage adds, so overlaps darken twice. */
  blend?: "max" | "add";
  /** 1-px readPixels fences around both passes, to time them (`stats.fencedMs`). */
  fence?: boolean;
  /** Force the mask framebuffer incomplete (the absence path). */
  failFramebuffer?: boolean;
}

/** Counters for tests and the perf harness. */
export interface ShadowStats {
  /** Frames the layer rendered. */
  frames: number;
  /** Tile draws into the mask, all frames. */
  maskDraws: number;
  /** Tile draws into the mask, last frame. */
  lastMaskDraws: number;
  /** Composite draws, all frames. */
  composites: number;
  maskW: number;
  maskH: number;
  k: [number, number];
  coverage: number;
  /** Fenced mask + composite time, summed over `fencedFrames` (debug.fence). */
  fencedMs: number;
  fencedFrames: number;
}
