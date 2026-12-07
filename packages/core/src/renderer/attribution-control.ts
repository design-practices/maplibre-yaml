/**
 * @file The configured attribution control (`controls.attribution`), in the entry (ml-7qa.5 U3 review)
 * @module @maplibre-yaml/core/renderer/attribution-control
 *
 * @description
 * The credit a map's data and basemap require is never left to an
 * on-demand file: when `controls.attribution` is configured the renderer
 * turns MapLibre's built-in attribution off, so this control is the only
 * one, and the renderer adds it at style load whether or not the map's
 * extras (the other controls) have downloaded. `ControlsManager` (in the
 * extras) adds it through the same function.
 */

import type { IControl } from "maplibre-gl";
import { AttributionControl } from "./maplibre-interop";
import { sanitizeCustomAttribution } from "../utils/attribution";

/**
 * The attribution control `controls.attribution` asks for, and its corner;
 * `undefined` when it asks for none (absent or `false`).
 */
export function configuredAttributionControl(attribution: unknown): { control: IControl; position: string } | undefined {
  if (!attribution) return undefined;
  const options = (typeof attribution === "object" ? attribution : {}) as {
    position?: string;
    compact?: boolean;
    customAttribution?: unknown;
  };
  // MapLibre renders customAttribution through a sanitizer that can be
  // bypassed (GHSA-jrc7-96c5-q579); ours runs first, whatever the trust
  // context — see utils/attribution.ts.
  const control = new AttributionControl({
    compact: options.compact,
    customAttribution: sanitizeCustomAttribution(options.customAttribution).value,
  } as never) as unknown as IControl;
  return { control, position: options.position || "bottom-right" };
}
