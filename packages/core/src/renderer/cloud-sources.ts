/**
 * @file Cloud-native sources at render time: protocols, URLs, and the hand-off to the readers (0.9, ml-cnv; bundle headroom U5)
 * @module @maplibre-yaml/core/renderer/cloud-sources
 *
 * @description
 * What the renderer does with a source whose URL names a cloud-native file
 * (see `formats/detect.ts` for the authoring rule):
 *
 * - **PMTiles** (`vector` / `raster` / `raster-dem`): the `pmtiles://`
 *   protocol is registered once on the renderer's maplibre-gl module
 *   (`prepareProtocols` in ./cloud-protocols, host wins), and the source URL is rewritten to
 *   the canonical `pmtiles://<absolute URL>` ({@link toMapLibreTileSpec}) —
 *   absolute so the protocol's per-archive cache has one key per file and the
 *   request works wherever MapLibre issues it.
 * - **FlatGeobuf** and **GeoParquet** (`geojson`): decoded into the
 *   source's GeoJSON by a data provider (`FlatGeobufLoader`,
 *   `GeoParquetLoader`) the GeoJSON `url:` pipeline calls instead of its JSON
 *   fetch — so `fitTo`, data events, popups and the legend see ordinary
 *   GeoJSON. The providers, the adapters and the libraries are the
 *   `flatgeobuf` and `geoparquet` on-demand chunks (formats/lib/); this
 *   module loads them ({@link cloudReaders}), hands them the {@link CloudHost}
 *   they use core through, and starts each file's first request while its
 *   chunk downloads, so the two overlap ({@link startFlatGeobufOpen},
 *   {@link startGeoParquetTail}).
 * - **COG** (`raster` / `raster-dem`): like PMTiles, a `cog://` protocol
 *   (registered by `prepareProtocols`, its reader fetched on demand); the
 *   URL becomes `cog://<absolute URL>` plus `#dem` or the `colorRamp:`
 *   colours, with `tileSize: 256` (`formats/cog-spec`).
 */

import type { FeatureCollection } from "geojson";
import {
  formatOfSource,
  loadModeOf,
  stripScheme,
  typeReadsFormat,
  type CloudFormat,
} from "../formats/detect";
import { cogSourceSpec } from "../formats/cog-spec";
import { FormatError } from "../formats/errors";
import { documentSideValues } from "../formats/document-side-values";
import {
  WHOLE_FILE_WARN_BYTES,
  WHOLE_FILE_MAX_BYTES,
  WHOLE_FILE_MAX_FEATURES,
  WHOLE_FILE_MAX_DECODED_BYTES,
  WholeFileTooLarge,
  abandonStarted,
  useDocumentSide,
  cloudHost,
  cloudReaders,
  loadedCloudReaders,
  sizeLimits,
  startFlatGeobufOpen,
  startGeoParquetTail,
  type ReaderFormat,
} from "../formats/cloud-readers";
import { registerSourceDataLoader, type SourceDataLoader } from "../data/source-data";
import type { ColumnChoice, FlatGeobufCallbacks, FormatLoader, SizeLimits, StartedOpen, StartedTail } from "../formats/cloud-host";
import type { AsyncBuffer } from "../formats/lib/cloud-reader";
import type { FlatGeobufFacts } from "../formats/lib/flatgeobuf";
import type { GeoParquetFacts, GeoParquetLevelFacts } from "../formats/lib/geoparquet";
// No maplibre-gl here: the layer manager imports this module, and it loads
// without maplibre-gl (types only). Protocol registration, which needs the
// module, lives in ./cloud-protocols (MapRenderer only).

export type { ColumnChoice, FlatGeobufCallbacks, FormatLoader, SizeLimits, StartedOpen, StartedTail };
export type { AsyncBuffer, FlatGeobufFacts, GeoParquetFacts, GeoParquetLevelFacts };

// The formats side's hosts reach the document side through a hand-over
// (formats/document-side; reader U3): the runtime gives it as it loads.
useDocumentSide(documentSideValues);

// The size guards, the reader chunks' host and loader, and the first requests
// a read starts while its chunk downloads are the formats side's
// (formats/cloud-readers.ts, reader U3); re-exported so no importer's path changes.
export {
  WHOLE_FILE_WARN_BYTES,
  WHOLE_FILE_MAX_BYTES,
  WHOLE_FILE_MAX_FEATURES,
  WHOLE_FILE_MAX_DECODED_BYTES,
  WholeFileTooLarge,
  sizeLimits,
  cloudHost,
  cloudReaders,
  loadedCloudReaders,
  startFlatGeobufOpen,
  startGeoParquetTail,
  abandonStarted,
  type ReaderFormat,
};

// `load:` is read by `loadModeOf` in formats/detect (side-effect free, so the
// parser's classify check can use it too); re-exported here for the renderer.
export {
  VIEWPORT_DEFAULT_MINZOOM,
  VIEWPORT_DEFAULT_MAX_FEATURES,
  loadModeOf,
  type LoadMode,
} from "../formats/detect";

/**
 * Keys that are ours, never MapLibre's: stripped before a source reaches it.
 * `stac` (ml-37r.10) is resolved to a `url` by the host before the renderer
 * is built; an unresolved one must not reach MapLibre as an unknown key.
 */
export const FORMAT_SOURCE_KEYS = ["format", "load", "columns", "colorRamp", "stac"] as const;

type Obj = Record<string, unknown>;

/** `spec` without our format keys (unchanged when it has none). */
export function withoutFormatKeys<T extends Obj>(spec: T): T {
  if (!FORMAT_SOURCE_KEYS.some((k) => k in spec)) return spec;
  const copy: Obj = { ...spec };
  for (const key of FORMAT_SOURCE_KEYS) delete copy[key];
  return copy as T;
}

// ---------------------------------------------------------------------------
// Tile sources (PMTiles, COG)
// ---------------------------------------------------------------------------

/** `url` resolved against the page (absolute), or as given outside a browser. */
export function absoluteUrl(url: string): string {
  const base = typeof document !== "undefined" ? document.baseURI : undefined;
  if (!base) return url;
  try {
    return new URL(url, base).href;
  } catch {
    return url;
  }
}

/** The "can't read" error for a format recognized ahead of its reader (none in 0.9). */
export function unsupportedFormatError(format: CloudFormat, url: string): FormatError {
  return new FormatError({ code: "unsupported", format, url: stripScheme(url) });
}

/**
 * The MapLibre spec for a tile source (`vector`, `raster`, `raster-dem`)
 * that may name a cloud-native file.
 *
 * @returns `spec` — the input without our keys, with a PMTiles URL rewritten
 *   to `pmtiles://<absolute>` and a COG's to `cog://<absolute>` (see
 *   `formats/cog-spec`) — and `problem` when the source can't be read in
 *   this version; the spec is then an empty placeholder of the same type, so
 *   layers over it are added and draw nothing instead of each failing on a
 *   missing source.
 * @param _isRegistered - Whether the page registered a URL protocol itself
 *   (unused since COG is read YAML-only; kept for callers).
 */
export function toMapLibreTileSpec(
  spec: Obj,
  _isRegistered: (scheme: string) => boolean = () => false
): { spec: Obj; problem?: FormatError } {
  const clean = withoutFormatKeys(spec);
  const format = formatOfSource(spec);
  const url = spec["url"];
  if (!format || typeof url !== "string" || !typeReadsFormat(spec["type"], format)) {
    return { spec: clean };
  }
  if (format === "pmtiles") {
    return { spec: { ...clean, url: `pmtiles://${absoluteUrl(stripScheme(url))}` } };
  }
  if (format === "cog") {
    // `cog://<absolute>`, `#dem` / `#color:` and tileSize 256 (ml-cnv.2).
    return { spec: cogSourceSpec({ ...clean, colorRamp: spec["colorRamp"] }, absoluteUrl) };
  }
  return { spec: placeholderTileSpec(spec["type"]), problem: unsupportedFormatError(format, url) };
}

/** An empty vector tile: zero bytes is a valid MVT. */
const EMPTY_MVT = "data:application/x-protobuf;base64,";

/** A 1×1 transparent PNG. */
const TRANSPARENT_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=";

/**
 * A tile source of `type` that draws nothing and requests nothing: its
 * bounds are a sliver at the edge of the world, and the one tile it names
 * is a transparent pixel (MapLibre needs a non-empty `tiles` list). Also
 * what stands in for a `stac:` source nobody resolved (ml-37r.10 R17).
 * A vector one names an empty tile instead (zero bytes is a valid MVT):
 * MapLibre refuses a vector source whose tileSize is not 512 (ml-11b).
 */
export function placeholderTileSpec(type: unknown): Obj {
  if (type === "vector") return { type, tiles: [EMPTY_MVT], maxzoom: 0 };
  return {
    type,
    tiles: [TRANSPARENT_PNG],
    tileSize: 256,
    bounds: [-180, -85, -179.9999, -84.9999],
    maxzoom: 0,
  };
}

/**
 * A source's resolved `columns` (the explicit list or `all` an author or
 * {@link geoParquetColumns} put there); every column when absent.
 */
export function columnChoiceOf(source: Readonly<Record<string, unknown>>): ColumnChoice {
  const columns = source["columns"];
  if (Array.isArray(columns)) return columns.filter((c): c is string => typeof c === "string");
  return "all";
}

const emptyCollection = (): FeatureCollection => ({ type: "FeatureCollection", features: [] });

/**
 * The FlatGeobuf and GeoParquet entry on the shared source-data seam
 * (`data/source-data.ts`, ml-aot.75): a `fitTo` on a source read whole is
 * loaded — and decoded — ahead of the map, like a GeoJSON one, so the map is
 * built already framed on it. The layer manager then reuses that load (one
 * request). The file's first request starts here, alongside its reader
 * chunk's download; the chunk reads it. A source read by view, or a format
 * this version doesn't read, is not loaded ahead: the loader declines with a
 * rejection the prefetch settles on at once, and the layer manager reads the
 * source itself.
 */
export const cloudSourceDataLoader: SourceDataLoader = (source) => {
  const format = formatOfSource(source);
  if (!format || !typeReadsFormat(source["type"], format)) return undefined;
  const load = loadModeOf(source as Obj);
  if (format === "flatgeobuf" && load.mode === "all") {
    const url = String(source["url"]);
    const limits = sizeLimits(undefined, load);
    const started = startFlatGeobufOpen(url);
    return cloudReaders("flatgeobuf")
      .then(
        (readers) => readers.loadFlatGeobufWhole(url, { limits, started }),
        (error: unknown) => {
          abandonStarted(started);
          throw error;
        }
      )
      .then((data) => data ?? emptyCollection());
  }
  if (format === "geoparquet" && load.mode === "all") {
    const url = String(source["url"]);
    const limits = sizeLimits(undefined, load);
    const started = startGeoParquetTail(url, limits.max);
    return cloudReaders("geoparquet")
      .then(
        (readers) => readers.loadGeoParquetWhole(url, columnChoiceOf(source), { limits, started }),
        (error: unknown) => {
          abandonStarted(started);
          throw error;
        }
      )
      .then((read) => read.data ?? emptyCollection());
  }
  if (format === "flatgeobuf" || format === "geoparquet") {
    return Promise.reject(new Error(`${format}: not loaded ahead of the map`));
  }
  return undefined;
};

registerSourceDataLoader(cloudSourceDataLoader);

/**
 * Decode a whole FlatGeobuf file already in memory (`mlym emit` reads the
 * file from disk or the network, then converts it here). Node-safe. The
 * reader is downloaded on first use (the `flatgeobuf` on-demand module).
 *
 * @param bytes - The file.
 * @param url - Its name, for messages.
 */
export async function decodeFlatGeobuf(bytes: Uint8Array, url: string): Promise<FeatureCollection> {
  return (await cloudReaders("flatgeobuf")).decodeBytes(bytes, url);
}

/**
 * Decode a whole GeoParquet file already in memory (`mlym emit`, classify
 * breaks at export). Node-safe. The reader is downloaded on first use (the
 * `geoparquet` on-demand module).
 *
 * @param bytes - The file.
 * @param url - Its name, for messages.
 */
export async function decodeGeoParquet(
  bytes: Uint8Array,
  url: string,
  options: { columns?: ColumnChoice } = {}
): Promise<FeatureCollection> {
  return (await cloudReaders("geoparquet")).decodeBytes(bytes, url, options);
}

/**
 * A GeoParquet file's facts — rows, row groups, rows per group, bbox
 * column, spatial order, geometry, CRS, overview levels — from its footer
 * alone, through any {@link AsyncBuffer} (`mlym prepare` passes a file
 * handle or a range reader; large data round 2 U6, KTD12). A projected CRS
 * or a GeoArrow encoding is reported (`lonLat`, `encoding`), not refused.
 * Node-safe; the reader is downloaded on first use (the `geoparquet`
 * on-demand module).
 *
 * @param buffer - The file's bytes, read a range at a time.
 * @param name - Its name or URL, for messages.
 * @throws A {@link FormatError}: `not-format`, `not-geoparquet`, `read`.
 */
export async function readGeoParquetFacts(buffer: AsyncBuffer, name: string): Promise<GeoParquetFacts> {
  return (await cloudReaders("geoparquet")).parquetFacts(buffer, name);
}

/**
 * A FlatGeobuf file's facts — feature count, spatial index, geometry type,
 * CRS, extent, columns — from its first bytes and header alone, through any
 * {@link AsyncBuffer} (large data round 2 U6, KTD12). A projected CRS is
 * reported (`lonLat`), not refused. Node-safe; the reader is downloaded on
 * first use (the `flatgeobuf` on-demand module).
 *
 * @param buffer - The file's bytes, read a range at a time.
 * @param name - Its name or URL, for messages.
 * @throws A {@link FormatError}: `not-format`, `compressed`, `read`.
 */
export async function readFlatGeobufFacts(buffer: AsyncBuffer, name: string): Promise<FlatGeobufFacts> {
  return (await cloudReaders("flatgeobuf")).headerFacts(buffer, name);
}
