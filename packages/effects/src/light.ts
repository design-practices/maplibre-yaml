/**
 * @file `i.sun` from the map's live light (ml-3mwb U4, R3)
 * @module @maplibre-yaml/effects/light
 *
 * @description
 * Effects need no sun API: every backend reads `map.getLight()` in `render`
 * (MapLibre's `setLight` repaints, so a light change always reaches a
 * frame) and inverts MapLibre's own `light.position` — so any `light:`
 * lights the effects, `light.sun` or an authored position alike (KTD5).
 *
 * The convention is core's, verified by pixel probe on every matrix leg
 * (KTD3a, S6; `packages/core/src/sun/light.ts`): the azimuth is the compass
 * bearing the light comes from, the polar angle is measured from straight
 * up. It is mirrored here, not imported — core isn't a runtime dependency of
 * this package — and tests/light.test.ts pins the two copies together.
 *
 * Under `anchor: viewport` (MapLibre's default anchor) the light turns with
 * the camera, as MapLibre turns it (`fill_extrusion_program.ts` rotates the
 * light by the bearing): a viewport light at azimuth A comes from compass
 * A + bearing. A map with no `light` is lit by MapLibre's default,
 * `anchor: viewport`, `position: [1.15, 210, 30]`.
 *
 * MapLibre eases `light.position` over the style's transition; effects read
 * the target, so during the ease (300 ms by default) the static layer and
 * the effect can briefly disagree.
 */

import { warnOnce } from "./log";

/** A unit vector toward the light: x east, y north, z up. */
export type SunVector = readonly [number, number, number];

/** MapLibre's default `light.position` (style spec): [radial, azimuthal°, polar°]. */
export const DEFAULT_LIGHT_POSITION: readonly [number, number, number] = [1.15, 210, 30];
/** MapLibre's default `light.anchor`. */
export const DEFAULT_LIGHT_ANCHOR = "viewport";

const RAD = Math.PI / 180;

/**
 * The unit vector toward the light (east, north, up) for a `light.position`
 * read with `anchor: map` — core's `lightToSunVector`, mirrored.
 */
export function lightToSunVector([, azimuth, polar]: readonly [number, number, number]): [number, number, number] {
  const a = azimuth * RAD;
  const p = polar * RAD;
  return [Math.sin(p) * Math.sin(a), Math.sin(p) * Math.cos(a), Math.cos(p)];
}

/**
 * `i.sun` for a style-spec `light` (as `map.getLight()` returns it: only
 * the properties that were set) seen at `bearing`. Null when the position
 * isn't three finite numbers — an expression, say — which the backend can't
 * evaluate: the caller keeps what it had.
 */
export function sunFromLight(light: unknown, bearing: number): [number, number, number] | null {
  const spec = (light && typeof light === "object" ? light : {}) as { anchor?: unknown; position?: unknown };
  const position = spec.position ?? DEFAULT_LIGHT_POSITION;
  if (!Array.isArray(position) || position.length !== 3 || !position.every((v) => typeof v === "number" && Number.isFinite(v))) {
    return null;
  }
  const [r, a, p] = position as [number, number, number];
  const anchor = spec.anchor ?? DEFAULT_LIGHT_ANCHOR;
  return lightToSunVector([r, anchor === "viewport" ? a + bearing : a, p]);
}

/** What the tracker reads from the map. */
export interface LightSource {
  getLight?: () => unknown;
  getBearing: () => number;
}

/**
 * The backend's `i.sun`: re-derived only when the light (or, for a viewport
 * light, the bearing) changed since the last frame, compared by JSON.
 */
export class SunTracker {
  private key: string | null = null;
  private value: SunVector = sunFromLight(undefined, 0)!;

  /** The current `i.sun`. */
  get current(): SunVector {
    return this.value;
  }

  /** `i.sun` for this frame. */
  read(map: LightSource): SunVector {
    const light = typeof map.getLight === "function" ? map.getLight() : undefined;
    const spec = (light && typeof light === "object" ? light : {}) as { anchor?: unknown };
    const viewport = (spec.anchor ?? DEFAULT_LIGHT_ANCHOR) === "viewport";
    const bearing = viewport ? map.getBearing() : 0;
    const key = `${JSON.stringify(light ?? null)}@${bearing}`;
    if (key === this.key) return this.value;
    this.key = key;
    const next = sunFromLight(light, bearing);
    if (next) this.value = next;
    else {
      warnOnce(
        `[effects] the map's light.position ${JSON.stringify((light as { position?: unknown }).position)} ` +
          "isn't three numbers, so effects can't read it; i.sun keeps the previous light."
      );
    }
    return this.value;
  }
}
