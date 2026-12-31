/**
 * @file Large FlatGeobuf and GeoParquet files: the ways to make them draw (0.9.2; ml-7qa.5 U4)
 * @module @maplibre-yaml/core/formats/wording/large-data
 *
 * @description
 * Every size notice and author hint names its cause, then the pathways that
 * apply, each with a command to run — written once here so they agree. The
 * FlatGeobuf and GeoParquet chunks word their own failures and hints with
 * it (a copy each: no core code), `mlym prepare` prints the same commands
 * (the npm root re-exports them), and `classify:` names `mlym breaks`.
 */

import type { FormatFailure } from "../errors";
import { BRAND_NAME } from "../../brand";
import { memoryEstimateGB, roundedRaise, SAFE_WHOLE_FILE_FEATURES } from "../large-data";
import { describeCrs, describeReaderFailure, fileNameOf, megabytes, vectorCrsCommands } from "./reader";
import { FORMAT_LABELS } from "./labels";
import { LARGE_DATA_DOCS } from "./docs";

export { LARGE_DATA_DOCS };

/** A count as "856,687" (English grouping: author hints are English). */
export function formatCount(count: number): string {
  return new Intl.NumberFormat("en").format(Math.round(count));
}

/**
 * The file name a command reads: the URL's last segment, or `data.<ext>`
 * for a `blob:` or `data:` URL (the Python preview path), whose name is a
 * UUID or the data itself.
 */
function commandFileName(url: string, ext: string): string {
  return /^(blob|data):/i.test(url) ? `data.${ext}` : fileNameOf(url);
}

/** The file name without its extension: "pluto" for `/data/pluto.parquet`; "data" for a blob. */
export function commandStem(url: string, ext: string): string {
  const name = commandFileName(url, ext);
  const dot = name.lastIndexOf(".");
  return (dot > 0 ? name.slice(0, dot) : name).replace(/[^A-Za-z0-9_-]/g, "_") || "data";
}

/**
 * Rewrite a GeoParquet file to read well by view: rows sorted along a
 * Hilbert curve, about 10,000 rows per row group, a `bbox` covering column
 * (added when missing). geoparquet-io (`gpio`) needs nothing installed but
 * `uv`, and packs row groups 1.5–2 × tighter than GDAL's `SORT_BY_BBOX`
 * (measured on NYC PLUTO; see VIEW_DECODE_FACTOR in renderer/cloud-sources).
 * Its row-group size snaps to 10,240.
 */
export function sortedParquetCommand(url: string): string {
  return (
    `\`uvx --from geoparquet-io==1.7.0 gpio sort hilbert ${commandFileName(url, "parquet")} ` +
    `${commandStem(url, "parquet")}-hilbert.parquet --row-group-size 10000 --add-bbox\``
  );
}

/**
 * The `mlym breaks` command for a computed `classify:` the browser can't
 * compute (a source read by view, vector tiles): it prints a `breaks:` line
 * to paste (0.10 U3, U8). `url`: the source's file (`<file>` when unknown).
 */
export function breaksCommand(
  url: unknown,
  c: { field?: unknown; method?: unknown; classes?: unknown; normalize?: unknown; multiply?: unknown }
): string {
  const arg = (v: unknown) => (/^[\w.-]+$/.test(String(v)) ? String(v) : JSON.stringify(String(v)));
  const flag = (name: string, v: unknown) => (v === undefined ? "" : ` --${name} ${arg(v)}`);
  const file = typeof url === "string" && url ? arg(commandFileName(url, "parquet")) : "<file>";
  return (
    `\`mlym breaks ${file}${flag("field", c.field)}${flag("method", String(c.method).trim().toLowerCase())}` +
    `${flag("classes", c.classes)}${flag("normalize", c.normalize)}${flag("multiply", c.multiply)}\``
  );
}

/** Re-create a FlatGeobuf file with a spatial index. */
export function indexedFlatGeobufCommand(url: string): string {
  return `\`ogr2ogr -f FlatGeobuf -lco SPATIAL_INDEX=YES ${commandStem(url, "fgb")}-indexed.fgb ${commandFileName(url, "fgb")}\``;
}

/**
 * Convert a file to PMTiles with tylertoo 0.8.0 (nothing to install but
 * `uv`): the parcel recipe from the PLUTO benchmark (PR #205) and the
 * large-data spike (PR #207) — `collapse_square=True` keeps small polygons
 * visible at coarse zooms, `tile_size_limit=None` stops 0.8.0 dropping
 * features from dense tiles — from zoom 0, so the map draws at every zoom
 * (on PLUTO, zooms 0–9 cost 1.3 s, 0.1 GB and 3.5 MB more than starting at
 * 10: 26 s, 2.1 GB, a 115 MB archive). tylertoo reads GeoParquet, so a
 * FlatGeobuf file is converted first, with geoparquet-io (no GDAL needed).
 */
export function pmtilesCommand(url: string, format: string): string {
  const stem = commandStem(url, format === "geoparquet" ? "parquet" : "fgb");
  return (
    tylertoo(url, format, "", `; t.export_pmtiles('${stem}-ov.parquet', '${stem}.pmtiles', layer_name='${stem}', tile_size_limit=None)`) +
    " (the parcel recipe; MapLibre draws zoom 14's tiles further in)"
  );
}

/**
 * Write an overview GeoParquet file with tylertoo 0.8.0 (the Large data
 * guide's `#overview-geoparquet` route): simplified copies of the data for
 * coarser zooms as extra row groups of one file (`geo:overviews`), from zoom
 * 0, `collapse_square=True` as in the PMTiles recipe, which starts with the
 * same call. Any other `format` (FlatGeobuf, GeoJSON) is converted to
 * GeoParquet first.
 *
 * @param tune - More `overview()` keyword arguments (`"drop_rate=2.5"`).
 */
export function overviewsCommand(url: string, format = "geoparquet", tune = ""): string {
  return tylertoo(url, format, tune ? `, ${tune}` : "", "");
}

/** tylertoo's `overview()` on a file (converted to GeoParquet first unless it is one), then `after`. */
function tylertoo(url: string, format: string, tune: string, after: string): string {
  const gp = format === "geoparquet";
  const stem = commandStem(url, gp ? "parquet" : "fgb");
  return (
    (gp ? "" : `\`uvx --from geoparquet-io==1.7.0 gpio convert geoparquet ${commandFileName(url, "fgb")} ${stem}.parquet\`, then `) +
    `\`uv run --with tylertoo==0.8.0 python -c "import tylertoo as t; t.overview('${gp ? commandFileName(url, "parquet") : `${stem}.parquet`}', ` +
    `'${stem}-ov.parquet', min_zoom=0, max_zoom=14, collapse_square=True${tune})${after}"\``
  );
}

/**
 * The docs links for a large file of `format`: its own "Large files" section
 * and the Large data guide's section for the hint's route.
 */
export function largeDataLinks(format: string, route: "whichFormat" | "overviews" = "whichFormat"): string {
  return `More: ${LARGE_DATA_DOCS[format === "flatgeobuf" ? "flatgeobuf" : "geoparquet"]} and ${LARGE_DATA_DOCS[route]}`;
}

/** What a whole-file read of a file would cost, and the limits it was measured against. */
export interface WholeFileCost {
  format: string;
  /** Features (a FlatGeobuf header's count, a GeoParquet footer's rows). */
  features?: number | undefined;
  /** Bytes transferred (GeoParquet: the columns a map reads, unless `sizeIsFile`). */
  size?: number | undefined;
  /** GeoParquet: the read columns' decoded bytes. */
  decoded?: number | undefined;
  limits?: { features?: number; bytes?: number; decoded?: number } | undefined;
  sizeIsFile?: boolean | undefined;
}

/**
 * The cost of a suggested `maxFeatures`, as a hint words it: "about 3.5 GB of
 * browser memory for parcel-like polygons, less for points".
 */
export function raiseCost(features: number, byView: boolean): string {
  return `about ${memoryEstimateGB(features, byView)} GB of browser memory for parcel-like polygons, less for points`;
}

/**
 * Why a file is too large to load whole, in words — "has 856,687 features,
 * more than a page loads whole (400,000 features)" — and the `maxFeatures` that
 * would load it whole anyway: only when the feature count is all that stands
 * in the way (not the bytes, nor the decoded size), and only up to
 * {@link SAFE_WHOLE_FILE_FEATURES} — a raise that loads the whole of a
 * citywide file froze the page for seconds (formats/large-data).
 */
export function wholeFileCause(cost: WholeFileCost): { text: string; raise?: number } {
  const { features, size, decoded } = cost;
  const limits = cost.limits ?? {};
  const overFeatures = features !== undefined && limits.features !== undefined && features > limits.features;
  const overDecoded = decoded !== undefined && limits.decoded !== undefined && decoded > limits.decoded;
  const overBytes = size !== undefined && limits.bytes !== undefined && size > limits.bytes;
  const columns = cost.format === "geoparquet" && !cost.sizeIsFile ? " (the columns this map reads)" : "";
  const what: string[] = [];
  const over: string[] = [];
  if (overFeatures) {
    what.push(`has ${formatCount(features!)} features`);
    over.push(`${formatCount(limits.features!)} features`);
  }
  if (overDecoded) {
    what.push(`reads columns that decode to ${megabytes(decoded!)}`);
    over.push(`${megabytes(limits.decoded!)} decoded`);
  }
  if (overBytes) {
    what.push(`is ${megabytes(size!)}${columns}`);
    over.push(`${megabytes(limits.bytes!)} transferred`);
  }
  const parts = over.length
    ? [`${what.join(" and ")}, more than a page loads whole (${over.join(", ")})`]
    : [
        // No limits recorded: the count when known, else the size.
        (features !== undefined
          ? `has ${formatCount(features)} features`
          : `is ${size !== undefined ? megabytes(size) : "very large"}${columns}`) + ", too large to load whole in a browser",
      ];
  const text = parts.join(" and ");
  if (!overFeatures || overDecoded || overBytes) return { text };
  const raise = roundedRaise(features!);
  return raise <= SAFE_WHOLE_FILE_FEATURES ? { text, raise } : { text };
}

/** Why a file can't be read by view, and how to change that. */
export function blockerAdvice(blocker: FormatFailure["blocker"], url: string, format: string): { why: string; fix: string } | undefined {
  switch (blocker) {
    case "no-bbox":
      return {
        why: "it has no `bbox` covering column",
        fix: `Rewrite it with one, sorted: ${sortedParquetCommand(url)}`,
      };
    case "unsorted":
      return {
        why: "its rows aren't in spatially sorted row groups (each row group spans most of the file, so every view would read most of it)",
        fix: `Sort it: ${sortedParquetCommand(url)}`,
      };
    case "no-index":
      return { why: "it has no spatial index", fix: `Re-create it with one: ${indexedFlatGeobufCommand(url)}` };
    case "no-range":
      return {
        why: "this server doesn't support HTTP range requests",
        fix: "Host it where they work (GitHub Pages, Netlify, Cloudflare, S3, R2; preview locally with `npx serve`, not `python -m http.server`)",
      };
    case "no-size":
      return {
        why: "the server doesn't let this page read the file's size",
        fix: "Have it send `Access-Control-Expose-Headers: Content-Range` (or answer `HEAD` with `Content-Length`)",
      };
    default:
      return format === "geoparquet"
        ? {
            why: "",
            fix: `Reading it by view needs a \`bbox\` column, sorted row groups and a server with range requests: ${sortedParquetCommand(url)}`,
          }
        : { why: "", fix: `Reading it by view needs a spatial index: ${indexedFlatGeobufCommand(url)}` };
  }
}

/**
 * A FlatGeobuf or GeoParquet file's own failures (too large to load whole,
 * no spatial index, a CRS, GeoArrow geometry, Zstandard), in plain
 * language; `undefined` for any other format or code.
 */
export function describeCloudFailure(failure: FormatFailure): string | undefined {
  if (failure.format !== "flatgeobuf" && failure.format !== "geoparquet") return undefined;
  const gp = failure.format === "geoparquet";
  const label = FORMAT_LABELS[failure.format]!;
  const file = `\`${failure.url}\``;
  switch (failure.code) {
    case "too-large": {
      // The cause first (a count when that is what decided, ml-37r.16: the
      // bytes on the wire say little about the decoded size), then why it
      // can't be read by view, then every way to make it draw — each with
      // a command to run (0.9.2 review round).
      const cause = wholeFileCause({ ...failure, format: failure.format });
      const blocked = blockerAdvice(failure.blocker, failure.url, failure.format);
      // Over the limit, a file that can be read by view is (the default):
      // fixing the blocker is enough, `load: viewport` or not.
      const then = "; it is then read by view.";
      const ways = [
        blocked ? `${blocked.fix}${then}` : "",
        cause.raise !== undefined
          ? `Or load it whole anyway with \`load: { maxFeatures: ${cause.raise} }\` (${raiseCost(cause.raise, false)}).`
          : "",
        gp && failure.decoded !== undefined && failure.limits?.decoded !== undefined && failure.decoded > failure.limits.decoded
          ? "Or list fewer `columns:`."
          : "",
        `To draw it at every zoom (a citywide view too), convert it to PMTiles: ${pmtilesCommand(failure.url, failure.format)}.`,
        largeDataLinks(failure.format),
      ].filter(Boolean);
      return (
        `${file} ${cause.text}` +
        (blocked?.why ? `, and it can't be read by view: ${blocked.why}. ` : ". ") +
        ways.join(" ")
      );
    }
    case "no-index":
      if (gp) {
        return (
          `${file} has no \`bbox\` covering column, so it can't be read one part at a time ` +
          "(`load: viewport`). Write it with one, sorted — " +
          `${sortedParquetCommand(failure.url)}, or GeoPandas \`to_parquet(..., write_covering_bbox=True)\` ` +
          "after sorting by `geometry.hilbert_distance()` — or use `load: all`."
        );
      }
      return (
        `${file} has no spatial index, so it can't be read one part at a time ` +
        "(`load: viewport`). Re-create it with an index — `ogr2ogr -f FlatGeobuf -lco " +
        `SPATIAL_INDEX=YES out.fgb ${fileNameOf(failure.url)}\` — or use \`load: all\`.`
      );
    case "crs":
      return describeCrs(failure, ...vectorCrsCommands(failure, gp ? "parquet" : "fgb"));
    case "not-geoparquet":
      return (
        `${file} is a Parquet file but not GeoParquet (it has no geometry metadata). Write it ` +
        "with GeoPandas `to_parquet`, `ogr2ogr -f Parquet`, or DuckDB's spatial extension."
      );
    case "encoding":
      return (
        `${file} stores its geometry as GeoArrow${failure.encoding ? ` (\`${failure.encoding}\`)` : ""}, ` +
        `which ${BRAND_NAME} doesn't read yet: it reads GeoParquet with WKB geometry. Rewrite ` +
        `it with WKB: \`ogr2ogr -f Parquet -lco GEOMETRY_ENCODING=WKB out.parquet ` +
        `${fileNameOf(failure.url)}\`, or GeoPandas \`to_parquet(..., geometry_encoding="WKB")\`.`
      );
    case "compressed":
      return (
        `${file} is compressed (Zstandard), and this version of ${BRAND_NAME} reads only ` +
        `uncompressed ${label} files. Decompress it (\`zstd -d ${fileNameOf(failure.url)}\`) or ` +
        "write it without compression (`ogr2ogr -f FlatGeobuf` writes an uncompressed file)."
      );
    default:
      return undefined;
  }
}

/** The FlatGeobuf and GeoParquet chunks' wording (their `describeFailure`, registered by the seam). */
export function describeCloudReaderFailure(failure: FormatFailure): string | undefined {
  return describeCloudFailure(failure) ?? describeReaderFailure(failure);
}
