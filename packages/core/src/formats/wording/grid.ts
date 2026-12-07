/**
 * @file What the grid chunk says about a grid it can't decode (ml-7qa.5 U4)
 * @module @maplibre-yaml/core/formats/wording/grid
 *
 * @description
 * A grid source's own failures — too many cells, a file in another
 * coordinate system, a PNG it doesn't decode, an image of another size than
 * `grid:` declares — worded in the `grid` chunk that raises them
 * (formats/wording/reader.ts).
 */

import type { FormatFailure } from "../errors";
import { describeCrs, describeReaderFailure, fileNameOf, megabytes, vectorCrsCommands } from "./reader";

/** A count as "856,687" (English grouping: author hints are English). */
function count(n: number): string {
  return new Intl.NumberFormat("en").format(Math.round(n));
}

/**
 * A grid over the cell cap or the whole-file byte cap. A grid is fetched
 * and decoded whole, so none of the cloud readers' advice (reading by view,
 * `load:`, converting to tiles) applies: the ways out are the grid itself.
 */
function describeGridTooLarge(failure: FormatFailure): string {
  const file = `\`${failure.url}\``;
  if (failure.cells !== undefined) {
    const cap = failure.limits?.cells;
    return (
      `${file} has ${count(failure.cells)} grid cells (nx × ny)` +
      (cap !== undefined ? `, more than a page decodes (${count(cap)})` : ", too many to decode in a browser") +
      ". Use a coarser grid or a smaller extent."
    );
  }
  const cap = failure.limits?.bytes;
  return (
    `${file} is ${failure.size !== undefined ? megabytes(failure.size) : "very large"}` +
    (cap !== undefined ? `, more than a page loads whole (${megabytes(cap)})` : ", too large to load whole in a browser") +
    ". Use a coarser grid, a smaller extent, or an 8-bit PNG (one byte per channel per cell)."
  );
}

/** A GeoTIFF grid that isn't in longitude/latitude, or has no coordinates at all. */
function describeGridProjection(failure: FormatFailure): string {
  const file = `\`${failure.url}\``;
  const name = fileNameOf(failure.url);
  if (failure.crs === undefined) {
    return (
      `${file} has no map coordinates (a plain TIFF image, not a GeoTIFF), so its cells can't be placed. ` +
      `Georeference it in longitude/latitude: \`gdal_translate -a_srs EPSG:4326 -a_ullr west north east south ${name} out.tif\`.`
    );
  }
  // A label that isn't an EPSG code ("user-defined"): the file may already be
  // in longitude/latitude and only lack the code, so don't tell it to reproject.
  if (!failure.crs.startsWith("EPSG:")) {
    return (
      `${file} is in a coordinate system it doesn't name (${failure.crs}); a grid must be in longitude/latitude (EPSG:4326). ` +
      `If it already is, label it: \`gdal_translate -a_srs EPSG:4326 ${name} out.tif\`; else reproject it with gdalwarp.`
    );
  }
  return `${file} is in ${failure.crs}; a grid must be in longitude/latitude (EPSG:4326). Reproject it: \`gdalwarp -t_srs EPSG:4326 ${name} out.tif\`.`;
}

/** A grid PNG this reader doesn't decode: not 8-bit, interlaced, a palette — or too few channels for the encoding. */
function describeGridImage(failure: FormatFailure): string {
  const file = `\`${failure.url}\``;
  const image = failure.image ?? {};
  if (image.channels !== undefined) {
    const count = `${image.channels} channel${image.channels === 1 ? "" : "s"}`;
    // A `nodata:` rule on a channel the layout lacks (the detail is the rule).
    if (failure.detail?.startsWith("nodata:")) {
      return (
        `${file} has ${count}, so \`${failure.detail}\` names one it doesn't have (grayscale has r; grayscale with alpha ` +
        "r and a; RGB r, g and b). Name a channel the image has, or write the image as RGBA."
      );
    }
    return (
      `${file} has ${count}; \`encoding: ${failure.encoding ?? "rg-uv"}\` reads u from red and v from green, so it needs ` +
      "an RGB or RGBA image. Use `encoding: scalar-r` for a one-channel image, or write the components into the red and green channels."
    );
  }
  const shape = `${image.interlaced ? "an interlaced " : "a "}${image.bitDepth !== undefined ? `${image.bitDepth}-bit ` : ""}${image.colorType ?? ""} PNG`;
  return (
    `${file} is ${shape}; a grid image must be an 8-bit PNG (grayscale, RGB or RGBA, not interlaced), so ` +
    "that each byte is one value. Write it that way (a palette image as RGB; a 16-bit image scaled to 8 bits, with `range:` to match)."
  );
}

/** A grid's own failures in plain language; `undefined` for any other format or code. */
export function describeGridFailure(failure: FormatFailure): string | undefined {
  if (failure.format !== "grid") return undefined;
  switch (failure.code) {
    // A grid is fetched and decoded whole: no by-view read, no conversion
    // to tiles — the ways out are a coarser grid or a smaller extent.
    case "too-large":
      return describeGridTooLarge(failure);
    case "crs":
      return failure.mislabelled ? describeCrs(failure, ...vectorCrsCommands(failure, "fgb")) : describeGridProjection(failure);
    case "encoding":
      return describeGridImage(failure);
    case "dimensions": {
      const declared = failure.gridSize?.declared;
      const actual = failure.gridSize?.actual;
      return (
        `\`${failure.url}\` is ${actual ? `${actual[0]} × ${actual[1]}` : "another size in"} pixels, but \`grid:\` declares ` +
        `${declared ? `nx: ${declared[0]}, ny: ${declared[1]}` : "other counts"}. The declared grid must match the ` +
        "image: check `nx` and `ny`, or use `bounds: [west, south, east, north]`, which takes the counts from the image."
      );
    }
    default:
      return undefined;
  }
}

/** The grid chunk's wording (its `describeFailure`, registered by the seam). */
export function describeGridReaderFailure(failure: FormatFailure): string | undefined {
  return describeGridFailure(failure) ?? describeReaderFailure(failure);
}
