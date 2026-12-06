/**
 * @file Whether maplibre-yaml's own runtime draws a COG, from its header (reprojection U7)
 * @module @maplibre-yaml/core/formats/cog-runtime
 *
 * @description
 * `mlym emit` warns about a `cog://` source the stock COG plugin can't draw
 * (anything not in Web Mercator), and words the warning by whether
 * maplibre-yaml's runtime draws the file: longitude/latitude, or a projected
 * CRS whose definition the projection module builds. Node-safe; a thin async
 * wrapper — the projection module is reached through the seam
 * (`getDecoder("proj")`), so the package entry never imports it.
 */

import type { CogHeader } from "./cog-header";
import { getDecoder } from "./decoders";

/**
 * Whether maplibre-yaml's runtime draws a COG with this header (as the COG
 * reader decides it): Web Mercator, longitude/latitude, or a projected CRS
 * one of whose definitions builds — not one it refuses (a code with no
 * definition, a method the build doesn't include, a rotated grid).
 */
export async function cogRuntimeDraws(header: CogHeader): Promise<boolean> {
  if (header.webMercator || (header.geographic && header.bounds)) return true;
  if (!header.definitions || header.rotated) return false;
  return "projection" in (await getDecoder("proj")).firstProjection(header.definitions);
}
