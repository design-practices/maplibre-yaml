/**
 * @file Map options whose shape depends on the running maplibre-gl (ml-vwz)
 * @module @maplibre-yaml/core/renderer
 *
 * @description
 * MapLibre 6.14–6.16 gave three `Map` options a shape the library mirrors
 * verbatim (`config:` is MapLibre's own vocabulary). Each has a floor; below
 * it the value is shaped so the map still does the nearest right thing, and
 * a notice says what was declared and what the runtime does instead (the
 * declared-absence posture, as `scene-3d.ts` does for terrain and sky):
 *
 * - `dragRotate: { around, movement }` (6.15, `DragRotateOptions`): below the
 *   floor the handler is enabled plainly (`true`) — the map still rotates.
 * - `maxBounds: [-Infinity, south, Infinity, north]` (6.16, `setMaxBounds`:
 *   "Use `-Infinity` and `Infinity` for an unconstrained longitude range,
 *   with finite latitude limits"): below the floor an infinite longitude
 *   breaks the constrain maths, so the longitude closes just inside ±180
 *   (see {@link ALMOST_180}) and the latitude limit — the author's point —
 *   holds. A finite span that is a multiple of 360° (`[-180, s, 180, n]`)
 *   closes the same way, silently, below 6.19, where MapLibre cannot take it.
 * - `state:` defaults as the constructor's `globalState` (6.14): below the
 *   floor there is no such option; `setGlobalStateProperty` applies them on
 *   load (and does on every runtime for live updates and after a `setStyle`).
 *
 * An unknown version is not a claim the floor is met (`CapabilityPolicy`):
 * each falls back. Pure over data, so the renderer and the live-update path
 * shape a value the same way, and both are tested without MapLibre.
 *
 * One more has no `MapOptions` key at all: `verticalFieldOfView` (ml-7w4k),
 * applied with `setVerticalFieldOfView()` (5.0). The renderer decides by the
 * method, not the version — a runtime that has it uses it — and below the
 * floor the map keeps MapLibre's default ({@link verticalFieldOfViewNotice}).
 */

import {
  DRAG_ROTATE_OPTIONS_RUNTIME_FLOOR,
  GLOBAL_STATE_OPTION_RUNTIME_FLOOR,
  MAX_BOUNDS_OPEN_LONGITUDE_RUNTIME_FLOOR,
  VERTICAL_FIELD_OF_VIEW_RUNTIME_FLOOR,
  meetsVersion,
} from "../capabilities";
import { toFlatBounds } from "../utils/bounds";

/**
 * A `state:` entry's default: `{ default }` per the spec, a bare value for
 * programmatic callers, `undefined` when it declares nothing. One reading
 * for the renderer (what it applies) and the panel (what it seeds from).
 */
export function stateDefault(entry: unknown): unknown {
  return typeof entry === "object" && entry !== null ? (entry as { default?: unknown }).default : entry;
}

/** A value as the runtime takes it, and the notice to print when it was reshaped. */
export interface RuntimeShaped<T> {
  value: T;
  notice?: string;
}

/** "`key: value` needs maplibre-gl X or later (running Y); <what happens instead>." */
const notice = (key: string, written: string, floor: string, version: string | undefined, instead: string) =>
  `this document declares \`${key}: ${written}\`, but that needs maplibre-gl ${floor} or later ` +
  `(${version ? `running ${version}` : "version unknown"}); ${instead}.`;

/**
 * `dragRotate` as the running maplibre-gl takes it: a boolean on any runtime;
 * the options object from 6.15, `true` with a notice before that.
 */
export function dragRotateForRuntime(value: unknown, version: string | undefined): RuntimeShaped<unknown> {
  if (value === null || typeof value !== "object") return { value };
  if (meetsVersion(version, DRAG_ROTATE_OPTIONS_RUNTIME_FLOOR)) return { value };
  return {
    value: true,
    notice: notice("dragRotate", JSON.stringify(value), DRAG_ROTATE_OPTIONS_RUNTIME_FLOOR, version, "the map rotates as `dragRotate: true`"),
  };
}

/**
 * The longitude a `maxBounds` closes at where MapLibre cannot take its span:
 * MapLibre's own "almost 180" (`180 - 1e-10`, what its constrain uses for
 * one world copy without `maxBounds`), not ±180 itself. Before 6.19
 * MapLibre wraps both longitude limits into `[0, worldSize)`, so a span
 * that is a multiple of 360° collapses to zero width: the constrain zooms
 * by `width / 0` and the map's constructor (or `setMaxBounds`) throws
 * "Cannot read properties of null (reading '0')" on 5.x and 6.x (an
 * infinite zoom makes the view matrix singular), or lands at the maximum
 * zoom on 4.x (maplibre/maplibre-gl-js#9018; ml-a91w). 1e-10° is about a
 * hundredth of a millimetre.
 */
export const ALMOST_180 = 180 - 1e-10;

/**
 * The maplibre-gl release that takes a longitude span that is a multiple of
 * 360° (maplibre/maplibre-gl-js#9022, the fix for #9018): it reads such a
 * span as no longitude limit. Below it the renderer closes the span just
 * inside ±180 ({@link ALMOST_180}): the same whole-world map, in a shape
 * that runtime can construct. Not a capability a document opts into, so not
 * one of capabilities.ts's floors.
 */
export const MAX_BOUNDS_WHOLE_WORLD_RUNTIME_FLOOR = "6.19.0";

/**
 * `maxBounds` as the running maplibre-gl takes it. Where that runtime cannot
 * take the author's longitude span it becomes the flat
 * `[-ALMOST_180, south, ALMOST_180, north]`, whatever form the author wrote
 * (MapLibre takes either):
 *
 * - an open longitude (`-Infinity` west with `Infinity` east, either bounds
 *   form) passes through from 6.16; before that it closes just inside ±180,
 *   with a notice, since the map then stops at the antimeridian;
 * - a finite span that is a multiple of 360° (`[-180, s, 180, n]`) passes
 *   through from 6.19; before that it closes just inside ±180 silently,
 *   since the author asked for the whole world and gets it;
 * - anything else passes through on any runtime.
 */
export function maxBoundsForRuntime(value: unknown, version: string | undefined): RuntimeShaped<unknown> {
  const flat = toFlatBounds(value, { openLongitude: true });
  if (flat === null) return { value };
  const [west, south, east, north] = flat;
  if (west === -Infinity && east === Infinity) {
    if (meetsVersion(version, MAX_BOUNDS_OPEN_LONGITUDE_RUNTIME_FLOOR)) return { value };
    return {
      value: [-ALMOST_180, south, ALMOST_180, north],
      notice: notice("maxBounds", `[-.inf, ${south}, .inf, ${north}]`, MAX_BOUNDS_OPEN_LONGITUDE_RUNTIME_FLOOR, version, "the latitude limits hold with longitude closed at ±180"),
    };
  }
  // MapLibre 6.19's own test for a span it reads as no longitude limit (#9022).
  if ((east - west) % 360 === 0 && !meetsVersion(version, MAX_BOUNDS_WHOLE_WORLD_RUNTIME_FLOOR)) {
    return { value: [-ALMOST_180, south, ALMOST_180, north] };
  }
  return { value };
}

/**
 * The document's `state:` defaults as the constructor's `globalState`
 * option, on a runtime that has one (6.14+); `undefined` otherwise, or when
 * no key declares a default — the setter path then does the work on load.
 */
export function globalStateForRuntime(
  state: Record<string, unknown> | undefined,
  version: string | undefined
): Record<string, unknown> | undefined {
  if (!state || !meetsVersion(version, GLOBAL_STATE_OPTION_RUNTIME_FLOOR)) return undefined;
  const defaults: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(state)) {
    const value = stateDefault(entry);
    if (value !== undefined) defaults[key] = value;
  }
  return Object.keys(defaults).length > 0 ? defaults : undefined;
}

/**
 * The notice for a `verticalFieldOfView` on a maplibre-gl without
 * `setVerticalFieldOfView()` (below 5.0; maplibre-gl 4 keeps the field of
 * view private, ml-7w4k): the map keeps MapLibre's default.
 */
export function verticalFieldOfViewNotice(value: unknown, version: string | undefined): string {
  return notice(
    "verticalFieldOfView",
    String(value),
    VERTICAL_FIELD_OF_VIEW_RUNTIME_FLOOR,
    version,
    "the map keeps MapLibre's default field of view"
  );
}
