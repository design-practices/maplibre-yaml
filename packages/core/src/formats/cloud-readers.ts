/**
 * @file The cloud reader chunks' main-bundle half: their host, their loader, their size guards and their first requests (ml-0vdf.9 U3)
 * @module @maplibre-yaml/core/formats/cloud-readers
 *
 * @description
 * The FlatGeobuf and GeoParquet readers are on-demand chunks
 * (`chunks/flatgeobuf.js`, `chunks/geoparquet.js`) that import core as types
 * only and are handed one {@link CloudHost} as they load. Until reader U3
 * that host, the loader that hands it over and the requests a read starts
 * while its chunk downloads were built in `renderer/cloud-sources.ts`; they
 * are the formats side's, so they live here and the runtime imports them
 * (cloud-sources re-exports every name, so no importer's path changes).
 *
 * One host per bundle, on purpose: each chunk keeps the host it was given in
 * a module variable, so a reader built on another transport (the CLI's)
 * must never hand the chunk a host of its own. The host's network
 * primitives are `formats/http`'s, as before: the footer read
 * (`fetchTail` with the chunk's 512 KiB), the streamed whole-file `GET`
 * (`openWhole`) and the compressed-copy probe are reads the `Transport`
 * interface does not express, so building them from a transport would
 * change the requests a page makes (see the RFC's U3 amendment).
 */

import type { LoadMode } from "./detect";
import { foreignChunk, getDecoder, type Decoders } from "./decoders";
import { documentSide, useDocumentSide } from "./document-side";
import { discard, openWhole } from "./flatgeobuf";
import { TAIL_BYTES } from "./geoparquet";
import { BodyTooLarge, fetchTail, fetchWhole, httpError, isEncodedRange, rangeRepliesUnreadable } from "./http";
import { WholeFileTooLarge } from "./whole-file";
import type { CloudHost, SizeLimits, StartedOpen, StartedTail } from "./cloud-host";
import type { FormatFailure } from "./errors";
import type { GridHost, GridLoadHost } from "./grid-host";
import type { StacHost } from "./stac-host";
import type { GridLimits, StacLimits, Transport } from "./reader";
import type { GridSource } from "../schemas/source.schema";

/** The document side's failure factory (see ./document-side). */
export const formatError = (failure: FormatFailure) => documentSide().formatError(failure);

// One class on the page (see ./whole-file); cloud-sources re-exports it from here.
export { WholeFileTooLarge };

// The hand-over the runtime makes as it loads (renderer/cloud-sources): these hosts reach the document side through it.
export { useDocumentSide };

// ---------------------------------------------------------------------------
// Size guards and viewport defaults (design §4.4; maintainer-accepted)
// ---------------------------------------------------------------------------

/** Above this a whole-file FlatGeobuf read still loads, with console advice. */
export const WHOLE_FILE_WARN_BYTES = 10 * 1024 * 1024;
/**
 * Above this a whole-file read is not attempted: an indexed file switches to
 * reading the part in view; an unindexed one is refused with a notice.
 */
export const WHOLE_FILE_MAX_BYTES = 50 * 1024 * 1024;
/**
 * Above this many features (a FlatGeobuf header's count, a GeoParquet
 * footer's rows) a whole-file read is not attempted either, whatever the
 * bytes (ml-37r.16): the cost of a whole read is the features it decodes on
 * the page, and compressed bytes hide it. An author's `load: { maxFeatures }`
 * above it raises it for that source.
 *
 * @remarks
 * Measured on NYC PLUTO parcels (Chromium, desktop with a GPU, 2026-10-23/24):
 * Brooklyn's 275,628 parcels read whole draw in 13–17 s at 2.1–2.3 GB of
 * renderer memory and pan at 42–50 fps, as GeoJSON or GeoParquet — usable,
 * and what 0.9.1 did, so a file that size still loads whole. The citywide
 * 856,687 parcels, whose read columns were 47 MB on the wire (under
 * {@link WHOLE_FILE_MAX_BYTES}), decode to 142 MB and took 3.9–4.3 GB.
 * 400,000 sits between the two; {@link WHOLE_FILE_MAX_DECODED_BYTES} is the
 * safety net for fewer, heavier features — and for an author who raised the
 * feature limit (the citywide file trips both).
 */
export const WHOLE_FILE_MAX_FEATURES = 400_000;
/**
 * Above this many decoded bytes of the columns a map reads (a GeoParquet
 * footer's uncompressed sizes) a whole-file read is not attempted: few
 * features with heavy geometry cost as much as many light ones, and an
 * author's `maxFeatures` doesn't lift it.
 *
 * @remarks
 * Measured on NYC PLUTO (zstd GeoParquet): the citywide map's 7 read
 * columns decode to 142 MB (the geometry alone to 111 MB) and drawing them
 * took 4.3 GB; Brooklyn's decode to 44 MB (2.3–2.5 GB). 100 MB catches the
 * citywide file whatever its columns, passes the borough, and matches the
 * 600,000 parcels a hint may suggest loading whole (formats/large-data).
 * It was 150 MB, which the real citywide file passed.
 */
export const WHOLE_FILE_MAX_DECODED_BYTES = 100 * 1024 * 1024;

const DEFAULT_LIMITS: Required<SizeLimits> = {
  warn: WHOLE_FILE_WARN_BYTES,
  max: WHOLE_FILE_MAX_BYTES,
  maxFeatures: WHOLE_FILE_MAX_FEATURES,
  maxDecoded: WHOLE_FILE_MAX_DECODED_BYTES,
};

/**
 * The size guards in force: the defaults, then any a browser test set on
 * `globalThis.__MAPLIBRE_YAML_LIMITS__` (a test hook, so a small fixture can
 * stand in for a large file — not an authoring option), then `given`; then
 * the author's `load: { maxFeatures }`, which raises the feature limit (never
 * lowers it).
 */
export function sizeLimits(given?: SizeLimits, load?: Pick<LoadMode, "authorMaxFeatures">): Required<SizeLimits> {
  const hook = (globalThis as { __MAPLIBRE_YAML_LIMITS__?: Partial<SizeLimits> }).__MAPLIBRE_YAML_LIMITS__;
  const limits = { ...DEFAULT_LIMITS, ...hook, ...given } as Required<SizeLimits>;
  if (load?.authorMaxFeatures !== undefined && load.authorMaxFeatures > limits.maxFeatures) {
    limits.maxFeatures = load.authorMaxFeatures;
  }
  return limits;
}

// ---------------------------------------------------------------------------
// FlatGeobuf and GeoParquet: the reader chunks (bundle headroom, U5)
// ---------------------------------------------------------------------------

/** The formats whose data provider is in its reader's chunk. */
export type ReaderFormat = "flatgeobuf" | "geoparquet";

/**
 * Everything the reader chunks use from core, built once: they import core
 * as types only (see ./cloud-host).
 *
 * @internal
 */
export const cloudHost: CloudHost = {
  // The document side's, handed in by formats/register-reader.ts (see ./document-side).
  formatError,
  getDecoder,
  BodyTooLarge,
  WholeFileTooLarge,
  sizeLimits,
  openWhole,
  discard,
  http: { fetchTail, fetchWhole, httpError, isEncodedRange, rangeRepliesUnreadable },
  consoleText: (message) => documentSide().consoleText(message),
  recordPropertyNames: (data, names) => documentSide().recordPropertyNames(data, names),
  // The chunks ship no words (reader U5): their notes, worded by the document side.
  describe: (note) => documentSide().describeNote(note),
  log: (level, message) => documentSide().consoleLog(level, message),
};

/** The reader chunks already loaded and given the host, by format. */
const ready = new Map<ReaderFormat, Decoders[ReaderFormat]>();

/**
 * A format's reader chunk — its library, adapter and data provider —
 * downloaded on first use (through the seam, so a failed download is the
 * seam's `chunk` {@link FormatError} and the next call retries it) and
 * given the {@link cloudHost} before anything in it runs.
 */
export function cloudReaders<F extends ReaderFormat>(format: F): Promise<Decoders[F]> {
  return getDecoder(format).then((readers) => {
    if (ready.get(format) !== readers) {
      // A chunk from another version (no adapter): the chunk notice, not kept.
      if (typeof readers.useHost !== "function") throw foreignChunk(format);
      readers.useHost(cloudHost);
      ready.set(format, readers);
    }
    return readers;
  });
}

/**
 * A format's reader chunk when it has already loaded ({@link cloudReaders}),
 * else undefined: what lets the layer manager start a reader without waiting
 * a turn when there is nothing to wait for.
 */
export function loadedCloudReaders<F extends ReaderFormat>(format: F): Decoders[F] | undefined {
  return ready.get(format) as Decoders[F] | undefined;
}

/**
 * Start a FlatGeobuf file's whole-file `GET` now, while its reader chunk
 * downloads; the reader takes the response when it arrives
 * (`loadFlatGeobufWhole`'s `started`).
 */
export function startFlatGeobufOpen(url: string): StartedOpen {
  const abort = new AbortController();
  const opened = openWhole(url, abort.signal);
  // Awaited by the reader; a failure before it does is not unhandled.
  opened.catch(() => undefined);
  return { opened, abort };
}

/**
 * Start a GeoParquet file's footer read now (the request `open` starts
 * with), while its reader chunk downloads.
 *
 * @param maxWholeBytes - The source's whole-file limit (`sizeLimits().max`),
 *   as the reader would pass it.
 */
export function startGeoParquetTail(url: string, maxWholeBytes: number): StartedTail {
  const abort = new AbortController();
  const tail = fetchTail(url, TAIL_BYTES, { signal: abort.signal, maxWholeBytes });
  tail.catch(() => undefined);
  return { tail, abort };
}

/** Cancel a first request no reader will take (its chunk failed, or its source went away). */
export function abandonStarted(started: StartedOpen | StartedTail): void {
  started.abort.abort();
  if ("opened" in started) void started.opened.then(discard, () => undefined);
}

// ---------------------------------------------------------------------------
// Hosts from a transport: what the stac and grid chunks take (reader U3)
// ---------------------------------------------------------------------------

/**
 * The `stac` chunk's host on `transport`: every document the walk fetches is
 * asked of the policy first, and a refusal passes through the chunk as it is
 * (ml-k8l).
 */
export function stacHostFrom(transport: Transport, limits?: Partial<StacLimits>): StacHost {
  return {
    fetchJson: (url, o) => {
      const refused = transport.allowsUrl(url);
      return refused ? Promise.reject(refused) : transport.fetchJson(url, { ...o, maxBytes: o.maxBytes ?? Infinity });
    },
    absoluteUrl: (href, base) => transport.absoluteUrl(href, base),
    formatError,
    ...(limits ? { limits } : {}),
  };
}

/** What a grid is decoded with when its bytes are already in hand: no network. */
const gridDecodeHost: GridHost = { formatError, getDecoder };

/**
 * The `grid` chunk's loading host on `transport`: the whole read is the
 * transport's (uncapped without `limits.bytes`), and a URL resolves against
 * the page, or stays as written when it can't (the chunk's cache key).
 */
export function gridHostFrom(transport: Transport, limits?: Partial<GridLimits>): GridLoadHost {
  return {
    ...gridDecodeHost,
    fetchWhole: async (url, { maxWholeBytes, signal }) => ({
      bytes: await transport.fetchWhole(url, { maxBytes: maxWholeBytes ?? Infinity, ...(signal ? { signal } : {}) }),
    }),
    absoluteUrl: (url) => {
      try {
        return transport.absoluteUrl(url);
      } catch {
        return url;
      }
    },
    safeUrl: (url) => documentSide().safeUrl(url),
    ...(limits ? { limits } : {}),
  };
}

/**
 * Decode a grid file already in memory (the package entry's `decodeGrid`,
 * formats/grid.ts): the chunk's decoder with no transport at all.
 */
export async function decodeGridBytes(bytes: ArrayBuffer | ArrayBufferView, spec: GridSource) {
  return (await getDecoder("grid")).decodeGrid(bytes, spec, gridDecodeHost);
}
