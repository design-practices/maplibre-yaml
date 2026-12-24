/**
 * @file Export lowering for `light:` — `light.sun` erases to `light.position` (ml-3mwb U3, R2)
 * @module @maplibre-yaml/core/emitter
 *
 * @description
 * `light` is a style-spec root property and compiles through unchanged.
 * `light.sun` is sugar over it (KTD2): emit resolves the sun with the same
 * code the live map uses (sun/light.ts `resolveLight`) and writes
 * `light: { anchor: map, position: [1.15, A, P], color?, intensity? }`, so
 * the exported style and the live map are lit identically. It is exact, so
 * it warns nothing and `--strict` accepts it.
 *
 * MapLibre's `light` shades only `fill-extrusion` layers: a document whose
 * effects read the sun on fills or lines exports without that lighting,
 * which their own lowering reports.
 *
 * Node imports the `sun` code as an ordinary module; the CDN entry, which
 * carries no emitter, never reaches it.
 */

import type { LightConfig } from "../schemas/map.schema";
import { resolveLight } from "../sun/light";

/**
 * The emitted style's `light` for the document's `light`, at the map's
 * initial `center` (where a sun without `at` stands).
 *
 * @throws Error, worded, for a sun the parser would refuse (a model that bypassed it).
 */
export function lowerLight(light: LightConfig, center: readonly number[] | undefined): Record<string, unknown> {
  return resolveLight(light, center) as Record<string, unknown>;
}
