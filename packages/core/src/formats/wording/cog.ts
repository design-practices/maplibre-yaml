/**
 * @file What the COG chunk says about a GeoTIFF it can't draw (ml-7qa.5 U4)
 * @module @maplibre-yaml/core/formats/wording/cog
 *
 * @description
 * A COG's own failures — no map coordinates, a CRS this build can't warp,
 * a file that isn't cloud-optimized — with the GDAL command that fixes each,
 * worded in the `cog` chunk that raises them (formats/wording/reader.ts).
 */

import type { FormatFailure } from "../errors";
import { describeCrs, describeReaderFailure, fileNameOf } from "./reader";

/** The GDAL command that writes a COG in Web Mercator, which every reader draws. */
function cogWarpCommand(url: string): string {
  return `\`gdalwarp -t_srs EPSG:3857 -of COG -co COMPRESS=DEFLATE ${fileNameOf(url)} out.tif\` (GDAL 3.1 or later).`;
}

/** A COG's own failures in plain language; `undefined` for any other format or code. */
export function describeCogFailure(failure: FormatFailure): string | undefined {
  if (failure.format !== "cog") return undefined;
  const file = `\`${failure.url}\``;
  switch (failure.code) {
    case "crs":
      if (!failure.mislabelled && failure.crs === undefined) {
        // No coordinates at all (a plain TIFF), with the GDAL command that fixes it.
        return (
          `${file} has no map coordinates (a plain TIFF image, not a GeoTIFF), so it can't be ` +
          `placed on the map. Georeference it, then make a Web Mercator COG: ${cogWarpCommand(failure.url)}`
        );
      }
      return describeCrs(failure, `\`gdal_edit.py -a_srs EPSG:xxxx ${fileNameOf(failure.url)}\`.`, cogWarpCommand(failure.url));
    case "not-cloud-optimized":
      return (
        `${file} is a GeoTIFF but not a Cloud Optimized one (it has no internal tiles or no ` +
        "overviews), so the browser may download most of the file to draw it. Convert it: " +
        `\`gdal_translate -of COG -co COMPRESS=DEFLATE ${fileNameOf(failure.url)} out.tif\`.`
      );
    default:
      return undefined;
  }
}

/** The COG chunk's wording (its `describeFailure`, registered by the seam). */
export function describeCogReaderFailure(failure: FormatFailure): string | undefined {
  return describeCogFailure(failure) ?? describeReaderFailure(failure);
}
