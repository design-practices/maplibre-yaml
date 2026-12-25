/**
 * @file The sun as MapLibre's light (ml-3mwb U3, KTD3a)
 * @module @maplibre-yaml/core/sun/light
 *
 * @description
 * `light.sun` is sugar (KTD2): it resolves, at compile time and on the live
 * map alike, to the style spec's own `light` — `anchor: map` and
 * `position: [1.15, A, P]`, MapLibre's default radial, with color and
 * intensity as authored. `mlym emit` writes that light; the renderer hands
 * the same one to `map.setLight`, so the exported style and the live map
 * are lit identically (R2).
 *
 * **The azimuth convention (S6, verified, not assumed).** Reading MapLibre's
 * source, `sphericalToCartesian` adds 90° to the azimuth and the result is
 * dotted with tile-frame normals whose y axis points south, which suggested
 * the light might come from `A + 180°`. A pixel probe settles it
 * (e2e/light-sun.spec.ts, examples/verification/light-azimuth.html): a
 * 40 m block lit by `light: { anchor: map, position: [1.15, A, 60] }`
 * is brightest on its north face for A = 0, east for 90, south for 180 and
 * west for 270, identically on maplibre-gl 4.7.1, 5.24.1, 6.12.0 and
 * 6.23.1. MapLibre's azimuth is the compass bearing the light comes from,
 * as the style spec says, so the sun's azimuth maps to it unchanged:
 * `A = azimuth`, and `P = 90 − altitude` (spec range 0–180, so a sun below
 * the horizon keeps its true polar angle, D3, and the exported night map is
 * as dim as the live one).
 *
 * {@link lightToSunVector} is the inverse, for any `light` (sun or not):
 * the effects package derives `i.sun` from the map's live light with it.
 */

import type { LightConfig } from "../schemas/map.schema";
import { solarPosition, type SunAngles } from "./solar";
import { sunInstant } from "./time";

/** MapLibre's default radial coordinate for `light.position`. */
const RADIAL = 1.15;

/** A style-spec `light.position`: [radial, azimuthal°, polar°]. */
export type LightPosition = [number, number, number];

/** The authored `light.sun` block. */
export type SunConfig = NonNullable<LightConfig["sun"]>;

/** A spec `light`: what `light.sun` resolves to. */
export type ResolvedLight = Omit<LightConfig, "sun">;

/**
 * The style-spec `light.position` for a sun at `azimuth` (degrees clockwise
 * from north) and `altitude` (degrees above the horizon), by the S6
 * convention: the azimuth unchanged (wrapped into [0, 360)), the polar
 * angle 90 − altitude (clamped to the spec's 0–180).
 */
export function sunToLightPosition(azimuth: number, altitude: number): LightPosition {
  return [RADIAL, ((azimuth % 360) + 360) % 360, Math.min(180, Math.max(0, 90 - altitude))];
}

/**
 * The unit vector toward the light (east, north, up) for a `light.position`
 * read with `anchor: map` — the inverse of {@link sunToLightPosition}.
 */
export function lightToSunVector([, azimuth, polar]: LightPosition): [number, number, number] {
  const a = (azimuth * Math.PI) / 180;
  const p = (polar * Math.PI) / 180;
  return [Math.sin(p) * Math.sin(a), Math.sin(p) * Math.cos(a), Math.cos(p)];
}

/**
 * Where `sun` puts the sun: its own `azimuth`/`altitude`, or NOAA's position
 * for its instant over `at` (else `center`).
 *
 * @throws Error, worded, for a sun the parser would refuse.
 */
export function sunAngles(sun: SunConfig, center: readonly number[] | undefined): SunAngles {
  if (sun.azimuth !== undefined && sun.altitude !== undefined) return { azimuth: sun.azimuth, altitude: sun.altitude };
  const at = sun.at ?? center;
  if (!at) throw new Error("light.sun needs a place: write at: [lng, lat] (the map has no center to default to).");
  return solarPosition(sunInstant(sun), at[0]!, at[1]!);
}

/** Two decimals (NOAA's calculator shows 0.01°), never −0. */
const round = (v: number) => Math.round(v * 100) / 100 || 0;

/** A `{word}` in `light.sun.date` / `.time`: a `type: time` parameter's key (ml-3mwb U6, R4). */
export const SUN_WORD = /\{([^{}]+)\}/g;

/** The `light.sun` fields a time parameter may fill: exactly these two (R4). */
export const SUN_TEMPLATED = ["date", "time"] as const;

/**
 * `sun` with each `{key}` of its `date` and `time` that `value` answers
 * replaced by the answer (a time parameter's current value); a word it
 * doesn't answer stays as written.
 */
export function fillSun(sun: SunConfig, value: (key: string) => string | undefined): SunConfig {
  const out = { ...sun };
  for (const field of SUN_TEMPLATED) {
    const text = sun[field];
    if (typeof text === "string") out[field] = text.replace(SUN_WORD, (word, key: string) => value(key) ?? word);
  }
  return out;
}

/**
 * The spec light `light` stands for: as it is without a `sun`; with one,
 * `anchor: map` and the sun's `position` beside the authored color and
 * intensity. `center` is the map's initial centre (v1 `config.center`, v2
 * `style.center`), where a sun without `at` stands. `value` answers a time
 * parameter's current value, for a `{key}` in the sun's `date` or `time`
 * (ml-3mwb U6).
 *
 * @throws Error, worded, for a sun the parser would refuse (a document that bypassed it).
 */
export function resolveLight<L extends LightConfig>(
  light: L,
  center: readonly number[] | undefined,
  value?: (key: string) => string | undefined
): L | ResolvedLight {
  if (light.sun === undefined) return light;
  const { sun: authored, position: _position, anchor: _anchor, ...rest } = light;
  const sun = value ? fillSun(authored, value) : authored;
  const { azimuth, altitude } = sunAngles(sun, center);
  const [r, a, p] = sunToLightPosition(azimuth, altitude);
  return { anchor: "map", position: [r, round(a) % 360, round(p)], ...rest };
}
