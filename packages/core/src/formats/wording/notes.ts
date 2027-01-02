/**
 * @file What the readers tell an author while they read, in words (reader U5, ml-0vdf.9)
 * @module @maplibre-yaml/core/formats/wording/notes
 *
 * @description
 * A reader chunk that notices something worth saying — a file too large to
 * read whole, read by view instead; a view too dense to read; a file
 * reprojected in the browser — raises a {@link ReaderNote}: a code and the
 * facts (RFC 2026-12-28-003 §4b). It ships no words. This module words each
 * note, as formats/wording/large-data.ts words the failures: the chunk asks
 * its host (`describe`), the host asks formats/describe-failure.ts, where
 * this module is registered (by the seam, from the `reader-words` chunk, as
 * a reader chunk loads; by the npm root entry at import).
 *
 * Every sentence is the one the chunks wrote before U5, byte for byte
 * (tests/formats/reader-words-consumers.test.ts).
 */

import type { ReaderNote } from "../errors";
import { BRAND_NAME } from "../../brand";
import { roundedRaise, SAFE_VIEW_FEATURES } from "../large-data";
import { VIEWPORT_DEFAULT_MAX_FEATURES } from "../detect";
import {
  commandStem,
  formatCount,
  indexedFlatGeobufCommand,
  largeDataLinks,
  overviewsCommand,
  pmtilesCommand,
  raiseCost,
  sortedParquetCommand,
  wholeFileCause,
} from "./large-data";
import { MLT_TILES_DOCS } from "./mlt-docs";

/** "180 MB" (whole megabytes: the size notes round so). */
function mb(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

/** The URL as a reader sees it: a same-origin path, else the full URL. */
function displayUrl(url: string): string {
  try {
    const here = typeof location !== "undefined" ? location : undefined;
    const target = new URL(url, here?.href);
    return here && target.origin === here.origin ? target.pathname + target.search : url;
  } catch {
    return url;
  }
}

/**
 * The routes to drawing a file at every zoom, as hints end with them (the
 * Large data guide's table, 0.10 U5): PMTiles — a FlatGeobuf through
 * GeoParquet, in the command itself — and, for a GeoParquet file that isn't
 * an overview file already, an overview file.
 */
function everyZoom(format: string, url: string, overviews: boolean): string {
  return (
    `To draw it at every zoom (a citywide view too), convert it to PMTiles: ${pmtilesCommand(url, format)}. ` +
    (format !== "geoparquet" || overviews
      ? ""
      : "Or, for points and lines, or to keep one GeoParquet file, write an overview file (experimental), read at " +
        `the level that fits the zoom: ${overviewsCommand(url)}. `)
  );
}

/**
 * The file an overview file was built from, for a rebuild command: the name
 * without the `-ov` the guide's command adds (`lots-ov.parquet` →
 * `lots.parquet`), else a placeholder.
 */
function rebuildInput(url: string): string {
  const stem = commandStem(url, "parquet");
  const base = stem.replace(/[-_]ov(erviews?)?$/, "");
  return base && base !== stem ? `${base}.parquet` : "source.parquet";
}

/** A reader's note in plain language: the hint or console line it gives (without the console prefix). */
export function describeReaderNote(note: ReaderNote): string {
  switch (note.code) {
    case "no-range":
      return (
        `${note.url}: this server doesn't support range requests, so ` +
        `${note.then === "viewport" ? "`load: viewport` reads the whole file instead" : "the whole file was downloaded, not just the columns this map reads"}. ` +
        "Hosts like GitHub Pages, Netlify, S3 and R2 support them (`python -m http.server` " +
        "doesn't; `npx serve` does)."
      );
    case "reprojecting":
      return `\`${note.url}\` is in ${note.crs}; reprojecting it in the browser. For a large file, writing it in EPSG:4326 loads faster.`;
    case "dropped": {
      const one = note.count === 1;
      return (
        `\`${note.url}\`: ${note.count} ${one ? "feature has" : "features have"} coordinates outside where ${note.crs} ` +
        `is defined, so ${one ? "it was" : "they were"} left out.`
      );
    }
    case "read-by-view": {
      const cause = wholeFileCause(note.cost);
      return (
        `\`${note.url}\` ${cause.text}, so only the part in view is read, ` +
        // An overview file is read from zoom 0 because its coarsest level
        // serves the widest views: say that, not "from zoom 0" (U5).
        (note.levels ? "at the overview level that fits the zoom. " : `from zoom ${note.minzoom}. `) +
        "Add `load: viewport` to the source to say so (this note then goes). " +
        (cause.raise !== undefined
          ? `To load it whole anyway, raise \`load: { maxFeatures: ${cause.raise} }\` (${raiseCost(cause.raise, false)}). `
          : "") +
        everyZoom(note.format, note.url, note.overviews) +
        largeDataLinks(note.format)
      );
    }
    case "below-minzoom":
      return (
        `${note.url} is read by view from zoom ${note.minzoom}, so nothing of it is drawn further ` +
        "out and the reader is asked to zoom in. " +
        (note.helps
          ? `To read it from here, lower \`minzoom\` to ${note.lower} under \`load:\`; to draw it at every zoom, convert it to PMTiles. `
          : `Further out its views hold more than \`maxFeatures\`, so a lower \`minzoom\` wouldn't draw it; to draw it at every zoom, convert it to PMTiles: ${pmtilesCommand(note.url, note.format)}. `) +
        largeDataLinks(note.format)
      );
    case "too-dense": {
      // A raise only while the view stays usable (formats/large-data):
      // 800,000 parcels by view ran at 6 fps on 5.1 GB.
      const raise = roundedRaise(note.estimate);
      return (
        `\`${note.url}\` has about ${formatCount(note.estimate)} features in view, more than one read ` +
        `takes (\`maxFeatures\`: ${formatCount(note.max)}), so nothing of it is drawn until the map is ` +
        "zoomed in. " +
        (raise <= SAFE_VIEW_FEATURES
          ? `To draw this view, raise \`maxFeatures\` to ${raise} under \`load:\` (${raiseCost(raise, true)}). `
          : "That is too many to draw at once in a browser. ") +
        everyZoom(note.format, note.url, note.overviews) +
        largeDataLinks(note.format)
      );
    }
    case "slow-whole": {
      // Whether the file has an index decides what to suggest (ml-cnv.35).
      const byView = note.indexed
        ? `To read only the part in view, add \`load: viewport\` (it has a spatial index${note.ranges ? "" : "; it needs a host with HTTP range requests"})`
        : `To read only the part in view, give it a spatial index (${indexedFlatGeobufCommand(note.url)}) and add \`load: viewport\``;
      return (
        `${note.url} is ${mb(note.size)}; loading it whole may take a few seconds. ${byView}; to draw it at ` +
        `every zoom, convert it to PMTiles. ${largeDataLinks("flatgeobuf")}`
      );
    }
    case "slow-columns": {
      // What reading by view would take, from the footer (ml-cnv.35): nothing
      // when the file is ready for it, the sort when it isn't, and nothing at
      // all from a host without range requests (its own note follows).
      const byView =
        note.blocker === "no-range"
          ? ""
          : note.blocker
            ? `To read only the part in view, sort it (${sortedParquetCommand(note.url)}) and add \`load: viewport\`; or `
            : "To read only the part in view, add `load: viewport` (it has a `bbox` column and sorted row groups); or ";
      return (
        `${note.url}: the columns this map reads are ${mb(note.size)}; loading them whole may take a few seconds. ` +
        `${byView}list fewer \`columns:\`; or, to draw it at every zoom, convert it to PMTiles. ` +
        largeDataLinks("geoparquet")
      );
    }
    case "unsorted":
      return (
        `${note.url} isn't spatially sorted (each row group spans most of the file), so reading by view ` +
        `would read almost all of it: reading it whole instead. Sort it to make \`load: viewport\` pay ` +
        `off: ${sortedParquetCommand(note.url)}.`
      );
    case "overviews-newer": {
      const input = rebuildInput(note.url);
      return (
        `\`${note.url}\` has overviews in a newer format (geo:overviews ${note.version || "?"}) than this ` +
        `version of ${BRAND_NAME} reads: ${note.canonical ? "drawing its full-detail level only" : "reading every row"}. ` +
        `Update ${BRAND_NAME}, or rebuild the overviews with tylertoo 0.8.0 from the data they were made from ` +
        `(\`${input}\` here): ${overviewsCommand(input)}. To read it at full detail ` +
        `without this note, add \`overviews: false\` under \`load:\`. ${largeDataLinks("geoparquet", "overviews")}`
      );
    }
    case "overviews-no-zoom":
      return (
        `\`${note.url}\` has overviews, but its level ${note.level} declares neither \`zoom\` nor \`gsd\`, so the ` +
        `level for a zoom can't be chosen: drawing it at full detail only, from zoom ${note.minzoom}. Rebuild the ` +
        "overviews with a zoom on every level (tylertoo writes one), or add `overviews: false` under `load:` to say so."
      );
    case "dense-level": {
      // No coarser level is drawn instead (KTD6): what the coarsest one holds
      // here, and how to rebuild the file.
      const n = formatCount;
      const input = rebuildInput(note.url);
      const raise = roundedRaise(note.estimate);
      return (
        `\`${note.url}\` is an overview file, and its zoom-${note.zoom} level` +
        (note.coarsest ? ", its coarsest," : "") +
        ` still has about ${n(note.estimate)} features in view, more than one read takes ` +
        `(\`maxFeatures\`: ${n(note.max)}), so nothing of it is drawn until the map is zoomed in` +
        (note.coarsest
          ? ". "
          : `; a coarser level isn't drawn instead (its coarsest, zoom ${note.lowest}, has about ${n(note.coarsestInView)} here). `) +
        `To draw this view, rebuild the overviews from the data they were made from (\`${input}\` here) with fewer ` +
        "features per level — a higher `drop_rate` (tylertoo's default is 1.65)" +
        (note.from < note.lowest ? `, and levels from zoom 0 (its own start at zoom ${note.lowest})` : "") +
        `: ${overviewsCommand(input, "geoparquet", "drop_rate=2.5")}. ` +
        (raise <= SAFE_VIEW_FEATURES ? `Or raise \`maxFeatures\` to ${raise} under \`load:\` (${raiseCost(raise, true)}). ` : "") +
        // A dense polygon fabric seen citywide: the guide's PMTiles route.
        `To draw it at every zoom, convert it to PMTiles: ${pmtilesCommand(input, "geoparquet")}. ` +
        largeDataLinks("geoparquet", "overviews")
      );
    }
    case "decode-cost": {
      const n = formatCount;
      // A raise only when the author lowered maxFeatures below the default:
      // the default's decode limit is already the most a view should decode.
      const raise = roundedRaise(note.rows / note.factor);
      const offer = note.rows <= VIEWPORT_DEFAULT_MAX_FEATURES * note.factor;
      // What to rewrite, if anything (PR #206 verification): large row groups
      // → 10,000-row groups; small ones loosely packed (GDAL's SORT_BY_BBOX
      // packs 1.5–2 × looser than a Hilbert sort) → a Hilbert sort; a file
      // already Hilbert-sorted by the hint's own command → nothing to rewrite.
      const rewrite = !note.smallGroups
        ? `To fix it, rewrite the file with about 10,000-row groups, sorted along a Hilbert curve: ${sortedParquetCommand(note.url)}. `
        : /-hilbert$/.test(commandStem(note.url, "parquet"))
          ? ""
          : "Its row groups are already small, but loosely packed (each spans a wide area): sort it along a Hilbert " +
            `curve, which packs nearby rows tightly: ${sortedParquetCommand(note.url)}. `;
      return (
        `\`${note.url}\` has row groups of up to ${n(note.largest)} rows, and each row group a view touches ` +
        `is decoded whole: this view holds about ${n(note.estimate)} features but touches ${note.groups} row group${note.groups === 1 ? "" : "s"}, ` +
        `${n(note.rows)} rows, over this map's decode limit of ${n(note.budget)} rows (${note.factor} × \`maxFeatures\`), ` +
        "so nothing is read until the map is zoomed in. " +
        rewrite +
        everyZoom("geoparquet", note.url, note.overviews) +
        (offer ? `Or raise \`maxFeatures\` to ${raise} under \`load:\` (${raiseCost(raise, true)}). ` : "") +
        largeDataLinks("geoparquet")
      );
    }
    case "decoded-on-page":
      return (
        `${note.format} files are decoded on the page, not in a background worker, ` +
        `so a large one can freeze the page while it loads: ${note.why}.`
      );
    case "mlt": {
      // With `runtime`, the running maplibre-gl draws no MLT (KTD11, an author
      // hint); without, the tiles failed on 64-bit integer columns, which
      // MapLibre's worker can't pass on before 6.21 (KTD10, the source's
      // notice; MLT_INT64_RUNTIME_FLOOR in ../../capabilities).
      const file = `\`${displayUrl(note.url.replace(/^pmtiles:\/\//i, ""))}\``;
      return (
        (note.runtime
          ? `${file} holds MLT tiles, which maplibre-gl draws from version 6; this page runs ${note.runtime}. ` +
            "Use maplibre-gl 6 or later, or build the archive with MVT tiles."
          : `${file} holds MLT tiles with 64-bit integer columns, which this MapLibre version can't draw. ` +
            "Use maplibre-gl 6.21 or later, write those columns as doubles or strings, or build MVT tiles.") +
        // The Large data guide's MLT section (LARGE_DATA_DOCS.mlt).
        ` More: ${MLT_TILES_DOCS}`
      );
    }
  }
}
