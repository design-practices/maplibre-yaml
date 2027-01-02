/**
 * @file What core says about a file any reader couldn't read (ml-7qa.5 U4; reader U5)
 * @module @maplibre-yaml/core/formats/wording/reader
 *
 * @description
 * The failures only a reader raises — a server without range requests, a
 * compressed range reply, bytes that aren't the format, an HTTP status, a
 * file in a coordinate system it can't draw. The reader chunks raise them as
 * codes; these words reach a page in the `reader-words` chunk
 * (formats/wording/reader-words.ts), registered by the seam as a reader
 * chunk loads (formats/describe-failure.ts). The entry words only the
 * failures it raises itself (a chunk that didn't download, a reader that
 * couldn't be set up, CORS on a read it started).
 */

import type { FormatFailure } from "../errors";
import { BRAND_NAME } from "../../brand";
import { FORMAT_LABELS } from "./labels";
import { RANGE_REFUSED_HINT, STATUS_TEXT } from "./http";

export { RANGE_REFUSED_HINT, STATUS_TEXT };

/** The file name at the end of a URL, for command examples. */
export function fileNameOf(url: string): string {
  const path = url.replace(/[?#].*$/, "");
  return path.slice(path.lastIndexOf("/") + 1) || path;
}

/** Bytes as "180 MB" (one decimal below 10 MB). */
export function megabytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/**
 * Hosts that serve range requests, and the local preview that doesn't — the
 * advice every range failure ends with.
 */
export const RANGE_REQUEST_HINT =
  "PMTiles, FlatGeobuf, GeoParquet and COG files need a web server that supports HTTP range requests: " +
  "GitHub Pages, Netlify, Cloudflare, S3 and R2 do; `python -m http.server` does not — " +
  "preview locally with `npx serve` instead.";

/**
 * The failures any reader raises, in plain language; `undefined` for the
 * rest (the format's own wording, then the entry's).
 */
export function describeReaderFailure(failure: FormatFailure): string | undefined {
  const label = FORMAT_LABELS[failure.format] ?? failure.format;
  const file = `\`${failure.url}\``;
  switch (failure.code) {
    case "no-range":
      return (
        `${file} was served without range-request support (the server sent the whole ` +
        `file instead of the part asked for). ${RANGE_REQUEST_HINT}`
      );
    case "encoded-range":
      return (
        `${file} comes from a server that compresses the parts of files it sends, so the ${label} reader ` +
        "can't read the file a part at a time. Put the file on your own site (GitHub Pages, Netlify and " +
        "`npx serve` work); a file mirrored from GitHub works from fastly.jsdelivr.net, not cdn.jsdelivr.net."
      );
    case "not-format":
      return (
        `${file} isn't a ${failure.expected ?? label} file. A wrong path often returns a web page instead — ` +
        "check the file name and folder."
      );
    case "http": {
      const text = failure.statusText?.trim() || STATUS_TEXT[failure.status ?? 0] || "";
      const line = `${file} didn't load (${failure.status ?? "HTTP error"}${text ? ` ${text}` : ""}).`;
      return failure.status === 416 ? `${line} ${RANGE_REFUSED_HINT}` : line;
    }
    default:
      return undefined;
  }
}

/**
 * A `crs` failure (reprojection, ml-cnv.8): a file that declares
 * longitude/latitude but runs past it (`setSrs`, the command that labels it
 * with its real CRS), or one in a CRS this build can't project (`reproject`,
 * the command that rewrites it in one every reader draws).
 */
export function describeCrs(failure: FormatFailure, setSrs: string, reproject: string): string {
  const file = `\`${failure.url}\``;
  if (failure.mislabelled) {
    return `${file} declares ${failure.crs ?? "longitude/latitude"}, but its coordinates run past ±180/±90; set its real CRS: ${setSrs}`;
  }
  return (
    `${file} is in ${failure.crs ?? "a CRS"}, ` +
    (failure.method
      ? `which uses a projection method ${BRAND_NAME} doesn't include (${failure.method}). `
      : `and ${BRAND_NAME} has no definition for it. `) +
    `Reproject it: ${reproject}`
  );
}

/** The `ogr2ogr` commands a vector file's `crs` failure names (`ext`: the file's extension). */
export function vectorCrsCommands(failure: FormatFailure, ext: string): [setSrs: string, reproject: string] {
  const name = fileNameOf(failure.url);
  return [`\`ogr2ogr -a_srs EPSG:xxxx out.${ext} ${name}\`.`, `\`ogr2ogr -t_srs EPSG:4326 out.${ext} ${name}\`.`];
}
