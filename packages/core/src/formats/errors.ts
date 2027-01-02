/**
 * @file Plain-language failures for cloud-native sources (0.9, ml-cnv)
 * @module @maplibre-yaml/core/formats/errors
 *
 * @description
 * The decoders surface raw library strings ("Wrong magic number for PMTiles
 * archive", "Failed to fetch", "Server returned no content-length header…").
 * None of those tell a student what to do. Every failure is classified here
 * into a {@link FormatFailure} — a code plus the facts — and worded as the
 * error is built ({@link describeFormatFailure}: by the reader chunk that
 * raised it, else by the entry, ml-7qa.5 U4), so the notice, the console and
 * `ml-map:layer-data-error` all carry the same sentence, and the notice-split
 * work (ml-aot.57) can route these the way it routes every other message.
 */

import { describeFormatFailure } from "./describe-failure.js";
import type { CloudFormat } from "./detect";
import type { WholeFileCost } from "./wording/large-data";

/** Why a cloud-native source didn't load. */
export type FormatFailureCode =
  /** The server ignored `Range:` and sent the whole file (python -m http.server). */
  | "no-range"
  /**
   * The server compresses the parts of a file it sends (a range response
   * with `Content-Encoding`, as jsDelivr's Cloudflare leg does), so a part
   * can't be decoded on its own.
   */
  | "encoded-range"
  /** The request never completed: CORS refusal or an unreachable host. */
  | "cors"
  /** The bytes aren't this format (a wrong path that returned a web page). */
  | "not-format"
  /** A Zstandard-compressed file (a compressed FlatGeobuf), which this version doesn't read. */
  | "compressed"
  /** An HTTP error status. */
  | "http"
  /** Too large to load whole (and no index to read part of it). */
  | "too-large"
  /** `load: viewport` (or an oversized file) needs a spatial index it lacks. */
  | "no-index"
  /** Not longitude/latitude (FlatGeobuf), or not Web Mercator (COG). */
  | "crs"
  /** A Parquet file without GeoParquet metadata (no `geo` key). */
  | "not-geoparquet"
  /** GeoParquet geometry in an encoding this version doesn't decode (GeoArrow). */
  | "encoding"
  /** A GeoTIFF that draws but isn't cloud-optimized (an author hint, not a failure). */
  | "not-cloud-optimized"
  /** A recognized format this version doesn't read (none in 0.9; kept for the next one). */
  | "unsupported"
  /** The reader itself couldn't be set up (e.g. maplibre-gl too old). */
  | "decoder"
  /**
   * The reader's file (`dist/chunks/<name>.js`, loaded on demand) couldn't be
   * downloaded: offline, a content blocker or CSP, or a self-hosted copy of
   * maplibre-yaml without its `chunks/` folder. `url` is that file.
   */
  | "chunk"
  /**
   * A grid image whose size differs from the `grid:` the document declares
   * (`gridSize` carries both).
   */
  | "dimensions"
  /**
   * STAC (`stac:` sources): the fetched body isn't a STAC catalog, collection
   * or item (`detail` says why: not JSON, no `type`, a timeout). Transport
   * failures reuse `http`, `cors` and `too-large` with format `"stac"`.
   */
  | "stac-fetch"
  /**
   * STAC: no collection fits — the href is a catalog and `collection:` was
   * not given, no collection with that id was reached through `child` links,
   * or the document is another collection (`children` lists the ids found).
   */
  | "stac-collection"
  /** STAC: the collection has no item with that id (`items` lists the first ones). */
  | "stac-item"
  /**
   * STAC: no asset fits the source type or the `asset:` key or role, or a
   * role names several (`assets` lists what the document has).
   */
  | "stac-asset"
  /** STAC: no `version-<version>` asset (`versions` lists the ones the document has). */
  | "stac-version"
  /** STAC: the asset's href isn't `http:` or `https:` (`href` is it). */
  | "stac-scheme"
  /**
   * STAC: the host couldn't be reached, where that is known for sure — in
   * Node (no `document`), or when the fetch error says why (`cause.code`,
   * such as `ECONNREFUSED`, carried as `detail`). In a browser the same
   * rejection can't be told from a CORS refusal and stays `cors`.
   */
  | "stac-unreachable"
  /** Anything else the reader reported while decoding. */
  | "read";

/**
 * What a failure is about: a cloud-native format, a grid source (any
 * encoding — the `expected` and `image` facts say which file kind), a
 * `stac:` source's catalog resolution (`url` is then the STAC document), or
 * the `flow` chunk that draws flow and field layers (a `chunk` failure only).
 */
export type FailureFormat = CloudFormat | "grid" | "stac" | "flow";

/** One asset of a STAC document, as a `stac-asset` listing names it. */
export interface StacAssetFact {
  key: string;
  /** The format its media type or extension names, else the media type itself, when either is known. */
  format?: string | undefined;
  roles: readonly string[];
}

/** The facts behind one failure; the message is built from these. */
export interface FormatFailure {
  code: FormatFailureCode;
  format: FailureFormat;
  /** The file as the page requested it (base already applied). */
  url: string;
  status?: number;
  statusText?: string;
  /** File size in bytes, when known (`too-large`). */
  size?: number | undefined;
  /** Number of features, when that is what made it too large (`too-large`; wins over `size`). */
  features?: number | undefined;
  /**
   * `too-large`: the GeoParquet columns' decoded bytes, the limits the file
   * was measured against (so the notice can say which it is over), and
   * whether `size` is the whole file rather than the columns a map reads.
   */
  decoded?: number | undefined;
  limits?: { features?: number; bytes?: number; decoded?: number; cells?: number } | undefined;
  sizeIsFile?: boolean | undefined;
  /** `too-large`: a grid's cells (`nx * ny`), when that is what made it too large (wins over `size`). */
  cells?: number | undefined;
  /** `not-format`: what the bytes should have been, when the format alone doesn't say ("PNG", "GeoTIFF", "JSON"). */
  expected?: string | undefined;
  /**
   * `encoding` on a grid image: the image's shape, when it isn't one the
   * reader decodes (8-bit, not interlaced, 1 to 4 channels) or has too few
   * channels for the encoding. `colorType` is the PNG color type's name
   * ("palette"); `channels` the image's, when the encoding needs more.
   */
  image?: { bitDepth?: number; colorType?: string; interlaced?: boolean; channels?: number } | undefined;
  /** `dimensions`: the grid the document declares and the image's own, each `[nx, ny]`. */
  gridSize?: { declared: readonly [number, number]; actual: readonly [number, number] } | undefined;
  /**
   * `too-large`: why the file can't be read by view instead — no `bbox`
   * column, unsorted row groups, no spatial index, a server without range
   * requests, or one that hides the file's size from the page.
   */
  blocker?: "no-bbox" | "unsorted" | "no-index" | "no-range" | "no-size" | undefined;
  /** The CRS the file declares (`crs`), e.g. "EPSG:3857". */
  crs?: string;
  /** `crs`: the file declares longitude/latitude, but its coordinates run past ±180/±90 (its CRS is wrong). */
  mislabelled?: boolean;
  /** `crs`: the definition was read, but uses a projection method this build doesn't include ("Cassini Soldner"). */
  method?: string;
  /** The geometry encoding a GeoParquet file uses (`encoding`), e.g. "point". */
  encoding?: string;
  /** The underlying library message (`read`, `decoder`, `chunk`, `stac-fetch`). */
  detail?: string;
  /**
   * STAC: the document the failure is about — its kind and `id` — so the
   * message can say "collection `boundaries/districts`" rather than its URL.
   */
  document?: { kind: "catalog" | "collection" | "item"; id?: string | undefined } | undefined;
  /** STAC: what the source asked for — the collection id, item id, asset key or role, or version. */
  wanted?: string | undefined;
  /** STAC: the source `type:` the asset was chosen for (`stac-asset` without `asset:`). */
  sourceType?: string | undefined;
  /** `stac-asset`: the assets the document has. */
  assets?: readonly StacAssetFact[] | undefined;
  /** `stac-asset`: how many items the collection links when none was named (`item:` names one). */
  itemCount?: number | undefined;
  /** `stac-item`: the first item ids (or hrefs) the collection links. */
  items?: readonly string[] | undefined;
  /** `stac-version`: the versions the document's `version-*` assets carry. */
  versions?: readonly string[] | undefined;
  /** `stac-collection`: the collection ids found in the walk. */
  children?: readonly string[] | undefined;
  /** `stac-asset`, `stac-collection`: the nearest known key or id to `wanted`. */
  suggestion?: string | undefined;
  /** `stac-asset`: `wanted` is a role several assets carry (`assets` lists them), so none was chosen. */
  ambiguous?: boolean | undefined;
  /** `stac-scheme`: the asset href as resolved. */
  href?: string | undefined;
}

/** The formats a data provider can read by view (FlatGeobuf, GeoParquet). */
export type ByViewFormat = "flatgeobuf" | "geoparquet";

/**
 * An author note a reader gives while it reads — not a failure: the map
 * draws, but the document or the file could do better (a file too large to
 * read whole, read by view instead; a view too dense to read; a file
 * reprojected in the browser). Like a {@link FormatFailure}, it crosses from
 * the reader to core as a code plus the facts (RFC 2026-12-28-003 §4b;
 * ml-0vdf.9 U5): the reader chunks ship no words, and the document side
 * words each note (formats/wording/notes.ts), through the host's `describe`.
 */
export type ReaderNote =
  /**
   * A server that ignores `Range:` sent the whole file: `load: viewport`
   * reads it whole instead (`then: "viewport"`), or every column came down,
   * not just the ones the map reads (`"columns"`).
   */
  | { code: "no-range"; url: string; then: "viewport" | "columns" }
  /** A file in a projected CRS, reprojected in the browser (console, once per file). */
  | { code: "reprojecting"; url: string; crs: string }
  /** `count` features of a reprojected file fell outside where its CRS is defined, and were left out. */
  | { code: "dropped"; url: string; crs: string; count: number }
  /**
   * A file too large to read whole, read by view instead (`cost`: what the
   * whole read would have cost). `levels`: an overview file, read at the level
   * that fits the zoom; `overviews`: the file is an overview file.
   */
  | {
      code: "read-by-view";
      format: ByViewFormat;
      url: string;
      cost: WholeFileCost;
      levels: boolean;
      minzoom: number;
      overviews: boolean;
    }
  /** Read by view from `minzoom`, and the map is further out; `helps`: this view would be read from zoom `lower`. */
  | { code: "below-minzoom"; format: ByViewFormat; url: string; minzoom: number; lower: number; helps: boolean }
  /** About `estimate` features in view, more than `max` (`maxFeatures`) a read takes. */
  | { code: "too-dense"; format: ByViewFormat; url: string; estimate: number; max: number; overviews: boolean }
  /** A FlatGeobuf file of `size` bytes, loading whole; `indexed`: it has a spatial index; `ranges`: its host serves ranges. */
  | { code: "slow-whole"; url: string; size: number; indexed: boolean; ranges: boolean }
  /** A GeoParquet file whose read columns are `size` bytes, loading whole; `blocker`: what stops a by-view read. */
  | { code: "slow-columns"; url: string; size: number; blocker: "no-bbox" | "unsorted" | "no-range" | undefined }
  /** A GeoParquet file whose row groups aren't spatially sorted, read whole instead of by view. */
  | { code: "unsorted"; url: string }
  /** An overview file in a newer `geo:overviews` major `version`; `canonical`: its full-detail level is drawn. */
  | { code: "overviews-newer"; url: string; version: string; canonical: boolean }
  /** An overview file whose level `level` declares no zoom, drawn at full detail from `minzoom`. */
  | { code: "overviews-no-zoom"; url: string; level: number; minzoom: number }
  /**
   * An overview file whose zoom-`zoom` level still holds about `estimate`
   * features in view, over `max`; `coarsest`: it is the coarsest level, at
   * zoom `lowest`, which holds about `coarsestInView` here; `from`: the zoom
   * its levels would have to start at.
   */
  | {
      code: "dense-level";
      url: string;
      estimate: number;
      max: number;
      zoom: number;
      coarsest: boolean;
      lowest: number;
      coarsestInView: number;
      from: number;
    }
  /**
   * A GeoParquet view whose row groups (up to `largest` rows; `groups` of
   * them, `rows` in all) decode to more than the map's limit, `budget` rows
   * (`factor` × `maxFeatures`), for about `estimate` features in view;
   * `smallGroups`: its row groups are already small; `overviews`: the file is
   * an overview file.
   */
  | {
      code: "decode-cost";
      url: string;
      largest: number;
      estimate: number;
      groups: number;
      rows: number;
      budget: number;
      factor: number;
      smallGroups: boolean;
      overviews: boolean;
    }
  /** A reader decodes `format` files on the page, not in a background worker (`why`: what stopped the worker). */
  | { code: "decoded-on-page"; format: string; why: string }
  /**
   * A PMTiles archive of MLT tiles: with `runtime`, the running maplibre-gl
   * draws no MLT; without, its tiles failed on 64-bit integer columns.
   */
  | { code: "mlt"; url: string; runtime?: string | undefined };

/** A {@link ReaderNote}'s code. */
export type ReaderNoteCode = ReaderNote["code"];

/**
 * A classified cloud-native failure. `message` is the plain-language
 * sentence; `failure` keeps the facts for callers that add page context
 * (the resolved URL, a `base` hint).
 */
export class FormatError extends Error {
  readonly failure: FormatFailure;
  /** Same as `failure.url`; the shape `describeDataProblem` already reads. */
  readonly url: string;

  constructor(failure: FormatFailure) {
    super(describeFormatFailure(failure));
    this.name = "FormatError";
    this.failure = failure;
    this.url = failure.url;
  }
}

/**
 * A {@link FormatError} for `failure`: the factory the reader chunks' hosts
 * hand over (a chunk can't construct the class — see renderer/cloud-host).
 */
export function formatError(failure: FormatFailure): FormatError {
  return new FormatError(failure);
}

/**
 * Whether `error` is a {@link FormatError}. Duck-typed, not `instanceof`:
 * the error may cross a bundle boundary (two copies of core on a page).
 */
export function isFormatError(error: unknown): error is FormatError {
  const failure = (error as { failure?: { code?: unknown; format?: unknown } } | null)?.failure;
  return typeof failure?.code === "string" && typeof failure?.format === "string";
}

/** Whether an error is an abort (a superseded request), never worth reporting. */
export function isAbortError(error: unknown): boolean {
  const e = error as { name?: unknown; message?: unknown } | null;
  return e?.name === "AbortError" || /\baborted?\b/i.test(String(e?.message ?? ""));
}
