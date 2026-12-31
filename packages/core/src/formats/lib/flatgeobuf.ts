/**
 * @file FlatGeobuf, as the `flatgeobuf` on-demand chunk sees it: the library, the adapter and the data provider (0.9, ml-cnv.3; bundle headroom U5)
 * @module @maplibre-yaml/core/formats/lib/flatgeobuf
 *
 * @description
 * FlatGeobuf is a binary feature file with an optional spatial index. Core
 * reads it into an ordinary MapLibre GeoJSON source, so layers, popups,
 * legend, `fitTo` and clustering behave exactly as for a `.geojson` file.
 *
 * Two reads, matching the source's `load:`:
 *
 * - **whole file** (`openWhole` in formats/flatgeobuf + {@link decodeStream}):
 *   one streamed `GET`. Needs no range support — works on any static host.
 * - **part of it** ({@link probe} + {@link readBbox}): only the features in a
 *   bounding box, through the file's packed R-tree, with HTTP range requests.
 *
 * And its facts ({@link headerFacts}, large data round 2 U6): what
 * `mlym prepare` reports, from the header alone, through any `AsyncBuffer` —
 * naming a projected CRS instead of refusing it. Node-safe.
 *
 * **A projected file is reprojected** (ml-cnv.8 U3): its features are
 * transformed to longitude/latitude after decoding ({@link collect}, the one
 * point every feature passes), and a view is transformed into the file's CRS
 * for its R-tree and estimates. The transformation comes from the `proj`
 * chunk, through the host (`getDecoder("proj")`), requested only once a
 * header says the file isn't longitude/latitude: a lon/lat file never loads
 * it.
 *
 * Every failure becomes a `FormatError` with a plain-language message,
 * except an HTTP error status, which is thrown in the shape the GeoJSON
 * fetcher uses (`HTTP 404: Not Found for <url>`) so the on-page notice words
 * a missing `.fgb` exactly like a missing `.geojson` (with the same `base`
 * advice).
 *
 * **All of it is downloaded on demand** (`chunks/flatgeobuf.js`, through the
 * seam, formats/decoders): a page with no FlatGeobuf source never loads it.
 * The main bundle keeps only the whole-file `GET` (formats/flatgeobuf), which
 * it starts while this chunk downloads, and hands over. What this module
 * needs from core comes through the host ({@link useHost}, see
 * ./cloud-reader); it imports core as types only.
 *
 * Only what the adapter uses of the library: re-exporting the whole
 * `flatgeobuf/geojson` module would ship its writer (`serialize`) in the
 * chunk too. Its `dist/esm` build carries no `console.debug` range chatter
 * (the `lib/mjs` build does), which is why this imports the
 * `flatgeobuf/geojson` export.
 */

import type { Map as MapLibreMap } from "maplibre-gl";
import type { Feature, FeatureCollection } from "geojson";
import { deserialize } from "flatgeobuf/geojson";
import type { FormatError } from "../errors";
import type { LoadMode } from "../detect";
import type { OpenedFile } from "../flatgeobuf";
import type { FlatGeobufCallbacks, SizeLimits, StartedOpen } from "../../renderer/cloud-host";
import type { WholeFileTooLarge } from "../../renderer/cloud-sources";
import type { Projection, resolveDefinition, projectionFor, missingMethod } from "./proj";
import { isLonLatCrs } from "../crs";
// The large-data wording, a copy in each reader chunk (ml-7qa.5 U4).
import * as messages from "../wording/large-data";
import {
  costLimits,
  droppedNote,
  host,
  isAbortError,
  isFormatError,
  mb,
  noRangeNote,
  reprojectNote,
  shareInView,
  ViewLoader,
  type AsyncBuffer,
  type BBox,
} from "./cloud-reader";
import { decodeWorker, needsInline, serve, type DecodeClient, type JobContext, type PortLike } from "./decode-worker";
import { consoleWarn } from "../../brand";

export { deserialize };
export { useHost, viewAround, VIEWPORT_DEBOUNCE_MS } from "./cloud-reader";
// This chunk words the failures it raises (ml-7qa.5 U4): the seam registers it as the chunk loads.
export { describeCloudReaderFailure as describeFailure } from "../wording/large-data";

// ---------------------------------------------------------------------------
// The spatial index, one level of it
// ---------------------------------------------------------------------------

/** About how many features of the file a view holds: what {@link readIndexLevel} returns. */
export type FeaturesInView = (view: BBox) => number;

/** The bytes `[start, start + length)` of `url`, by range request (a 206, or it throws). */
async function range(url: string, start: number, length: number): Promise<ArrayBuffer> {
  const response = await fetch(url, { headers: { Range: `bytes=${start}-${start + length - 1}` } });
  if (response.status !== 206) throw new Error(`range request: ${response.status}`);
  return response.arrayBuffer();
}

/**
 * Estimate how many features a view holds before reading any of them
 * (ml-37r.17), from the highest level of a FlatGeobuf file's spatial index
 * that still has at most 4,096 nodes — at most 160 KB, read once, after the
 * 4-byte header length. Each node covers a known run of features (the last
 * may cover fewer); a view counts each node's features by the share of the
 * node's box it covers, which a Hilbert-packed tree keeps compact. The
 * layout is the packed R-tree the library reads: levels stored root first,
 * 40 bytes per node (four doubles, then an offset).
 *
 * @param count - The header's `featuresCount`.
 * @param nodeSize - The header's `indexNodeSize`.
 */
async function indexLevel(url: string, count: number, nodeSize: number): Promise<FeaturesInView> {
  // No features, nothing in any view (and no tree to read). The node size is
  // clamped as the library's calcTreeSize does: 1 would loop forever (each
  // level as large as the last), past 65,535 isn't what the library reads
  // (ml-cnv.31). The loop is capped too: a valid tree has at most
  // log2(2^53) levels.
  if (!Number.isFinite(count) || count < 1) return () => 0;
  nodeSize = Math.min(Math.max(Math.floor(nodeSize) || 0, 2), 65535);
  const treeStart = 12 + new DataView(await range(url, 8, 4)).getUint32(0, true);
  // Nodes per level, leaves first (as the library's generateLevelBounds).
  const sizes = [count];
  let n = count;
  do {
    n = Math.ceil(n / nodeSize);
    sizes.push(n);
  } while (n > 1 && sizes.length < 64);
  let level = 0;
  while (sizes[level]! > 4096) level++;
  let before = 0;
  for (let i = level + 1; i < sizes.length; i++) before += sizes[i]!;
  const nodes = sizes[level]!;
  const span = nodeSize ** level;
  const bytes = new DataView(await range(url, treeStart + before * 40, nodes * 40));
  const box = (i: number, k: number) => bytes.getFloat64(i * 40 + k * 8, true);
  return (view) => {
    let features = 0;
    for (let i = 0; i < nodes; i++) {
      const w = Math.min(box(i, 2), view[2]) - Math.max(box(i, 0), view[0]);
      const h = Math.min(box(i, 3), view[3]) - Math.max(box(i, 1), view[1]);
      if (w < 0 || h < 0) continue;
      const area = (box(i, 2) - box(i, 0)) * (box(i, 3) - box(i, 1));
      features += (area > 0 ? (w * h) / area : 1) * Math.min(span, count - i * span);
    }
    return features;
  };
}

// ---------------------------------------------------------------------------
// The adapter: reading a file
// ---------------------------------------------------------------------------

/** What the file's header says, in the shape callers need. */
export interface FlatGeobufHeader {
  featuresCount: number;
  /** Whether the file carries a spatial index (needed to read part of it). */
  indexed: boolean;
  /** The index's node size (0 without one). */
  nodeSize: number;
  /** `[west, south, east, north]`, when the header records an extent. */
  envelope?: [number, number, number, number];
  /** The declared CRS, e.g. "EPSG:4326", when the header records one. */
  crs?: string;
  /**
   * A projected file's transformation to longitude/latitude, once known
   * (set on the header the read hands `onHeader`, possibly just after:
   * when the `proj` chunk was still downloading). Absent for lon/lat data.
   */
  projection?: Projection;
}

/** The raw header object the library hands `headerMetaFn`. */
interface RawHeader {
  featuresCount?: number | bigint;
  indexNodeSize?: number;
  envelope?: ArrayLike<number> | null;
  crs?: {
    org?: string | null;
    code?: number;
    name?: string | null;
    description?: string | null;
    wkt?: string | null;
    code_string?: string | null;
  } | null;
}

/** Whether an index node size is one FlatGeobuf readers accept (the library's 2–65,535). */
export function validNodeSize(nodeSize: number): boolean {
  return Number.isInteger(nodeSize) && nodeSize >= 2 && nodeSize <= 65535;
}

/** Normalize the library's header. */
function toHeader(raw: RawHeader): FlatGeobufHeader {
  const env = raw.envelope;
  const envelope =
    env && env.length >= 4 && [0, 1, 2, 3].every((i) => Number.isFinite(env[i]!))
      ? ([env[0]!, env[1]!, env[2]!, env[3]!] as [number, number, number, number])
      : undefined;
  const crs = raw.crs;
  let crsName: string | undefined;
  if (crs && (crs.code || crs.code_string)) {
    crsName = crs.code ? `${crs.org || "EPSG"}:${crs.code}` : String(crs.code_string);
  }
  return {
    featuresCount: Number(raw.featuresCount ?? 0),
    indexed: (raw.indexNodeSize ?? 0) > 0,
    nodeSize: raw.indexNodeSize ?? 0,
    ...(envelope ? { envelope } : {}),
    ...(crsName ? { crs: crsName } : {}),
  };
}

/**
 * Whether a header describes longitude/latitude data (the shared rule in
 * ./crs: a known code, else the extent decides).
 */
export function isLonLat(header: FlatGeobufHeader, raw?: RawHeader): boolean {
  // A projected WKT says so itself, whatever its code (or none) and with no
  // envelope to judge by: never drawn as degrees.
  if (/^\s*(PROJCS|PROJCRS|PROJECTEDCRS)\s*\[/i.test(raw?.crs?.wkt ?? "")) return false;
  return isLonLatCrs({
    org: raw?.crs?.org,
    code: raw?.crs?.code,
    ...(header.envelope ? { envelope: header.envelope } : {}),
  });
}

/** Whether bytes start with a Zstandard frame (`28 B5 2F FD`) or skippable frame. */
export function isZstd(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  if (bytes[0] === 0x28 && bytes[1] === 0xb5 && bytes[2] === 0x2f && bytes[3] === 0xfd) return true;
  // Skippable frames (a seekable file may begin with one): 0x184D2A5? little-endian.
  return (bytes[0]! & 0xf0) === 0x50 && bytes[1] === 0x2a && bytes[2] === 0x4d && bytes[3] === 0x18;
}

/**
 * A compressed FlatGeobuf (ml-aot.109). This version reads uncompressed files
 * only: the reader's seekable-Zstandard mode needs a WebAssembly codec served
 * next to the script, which no CDN build can promise. Recognized by its
 * first bytes, so the notice says what the file is instead of "not a
 * FlatGeobuf file".
 */
function compressedFailure(url: string): FormatError {
  return host().formatError({ code: "compressed", format: "flatgeobuf", url });
}

/** The plain-language error for what `fetch` threw. */
function fetchFailure(error: unknown, url: string): unknown {
  if (isAbortError(error)) return error;
  return host().formatError({ code: "cors", format: "flatgeobuf", url });
}

/** Map what the library threw while reading to a classified error. */
function readFailure(error: unknown, url: string): unknown {
  if (isAbortError(error) || isFormatError(error)) return error;
  const message = String((error as { message?: unknown } | null)?.message ?? error);
  if (/not a flatgeobuf file|invalid header size|unexpected end|offset is outside/i.test(message)) {
    return host().formatError({ code: "not-format", format: "flatgeobuf", url });
  }
  if (/no index found/i.test(message)) {
    return host().formatError({ code: "no-index", format: "flatgeobuf", url });
  }
  const http = /HTTP request failed:\s*(\d+)\s*(.*)$/i.exec(message);
  if (http) {
    return Object.assign(new Error(`HTTP ${http[1]}: ${http[2] ?? ""} for ${url}`), {
      url,
      status: Number(http[1]),
    });
  }
  if (/failed to fetch|networkerror|load failed/i.test(message)) {
    return host().formatError({ code: "cors", format: "flatgeobuf", url });
  }
  return host().formatError({ code: "read", format: "flatgeobuf", url, detail: message });
}

// ---------------------------------------------------------------------------
// Reprojection (ml-cnv.8 U3)
// ---------------------------------------------------------------------------

/** What this chunk uses of the `proj` chunk. */
interface ProjLib {
  resolveDefinition: typeof resolveDefinition;
  projectionFor: typeof projectionFor;
  missingMethod: typeof missingMethod;
}

/** The `proj` chunk, per host: requested once, and kept for synchronous use once it has arrived. */
const projLibs = new WeakMap<object, { lib?: ProjLib; loading: Promise<ProjLib> }>();

/**
 * The `proj` chunk through the host — downloaded on first use (a failed
 * download is forgotten, so the next read retries it). `lib` is set once it
 * has arrived: the header hook is synchronous, and uses it directly then.
 */
function projChunk(): { lib?: ProjLib; loading: Promise<ProjLib> } {
  const h = host();
  let entry = projLibs.get(h);
  if (!entry) {
    const created: { lib?: ProjLib; loading: Promise<ProjLib> } = {
      loading: h.getDecoder("proj").then(
        (lib) => (created.lib = lib),
        (error: unknown) => {
          // The seam's "chunk" failure names the `proj` reader: it is the
          // FlatGeobuf reader's part that didn't download (as GeoParquet says it).
          const failure = isFormatError(error) ? error.failure : undefined;
          throw h.formatError({
            code: "chunk",
            format: "flatgeobuf",
            url: failure?.url ?? "chunks/proj.js",
            ...(failure?.detail ? { detail: failure.detail } : {}),
          });
        }
      ),
    };
    created.loading.catch(() => projLibs.delete(h));
    projLibs.set(h, (entry = created));
  }
  return entry;
}

/**
 * A projected header's transformation (R1): the header's WKT, else its
 * `ORG:code` / code string looked up in the bundled table.
 *
 * @throws The `crs` {@link FormatError} — naming the code — when neither
 *   gives a definition (R3), or one in a projection method this build
 *   doesn't include (`method`), or the definition is longitude/latitude
 *   while the extent says otherwise (`mislabelled`: drawing it as lon/lat
 *   would misplace it).
 */
function projectionOf(lib: ProjLib, url: string, header: FlatGeobufHeader, raw: RawHeader): Projection {
  let crs = header.crs;
  let method: string | undefined;
  let mislabelled = false;
  for (const input of [raw.crs?.wkt, header.crs]) {
    const def = input?.trim() ? lib.resolveDefinition(input) : undefined;
    const projection = def && lib.projectionFor(def);
    if (projection) {
      if (!projection.isIdentity) return projection;
      mislabelled = true;
      crs ??= projection.name;
      break;
    }
    if (def) {
      crs ??= def.name;
      method ??= lib.missingMethod(def);
    }
  }
  throw host().formatError({
    code: "crs",
    format: "flatgeobuf",
    url,
    ...(crs ? { crs } : {}),
    ...(mislabelled ? { mislabelled } : method ? { method } : {}),
  });
}

/**
 * One read's reprojection: what the header hook learned, for {@link collect}
 * (and a viewport read's rectangle). Empty for lon/lat data.
 */
interface Reprojection {
  /** The file's transformation, once known. */
  projection?: Projection;
  /** The `proj` chunk was still downloading when the header arrived: resolves (or refuses) once it has. */
  pending?: Promise<Projection>;
  /** No console note (R9 is the browser's: `mlym emit` decodes in memory, quietly). */
  quiet?: boolean;
  /** The file, for the note on features left out (set by the header hook). */
  url?: string;
}

/** A rectangle no node intersects, whatever the CRS: just the header and the index root are read. */
const NOTHING = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
/**
 * The "view" that reads no feature, whatever the file's CRS: reading it
 * fetches just the header and index root (a projected file's, too — it is
 * never transformed).
 */
export const HEADER_ONLY: BBox = Object.freeze([Infinity, Infinity, -Infinity, -Infinity]) as unknown as BBox;

/** No spatial filter: every node intersects it. */
const EVERYTHING: BBox = [-Infinity, -Infinity, Infinity, Infinity];

/** A lon/lat view in a file's CRS (R6); without a finite image, no filter. */
function viewInFile(view: BBox, projection: Projection | undefined): BBox {
  if (!projection) return view;
  return projection.transformBounds(view, { direction: "fromLonLat" }) ?? EVERYTHING;
}

/** A header hook: rejects what can't be read, and picks a projected file's transformation, before any feature is decoded. */
function headerCheck(
  url: string,
  onHeader?: (header: FlatGeobufHeader) => void,
  reprojection: Reprojection = {},
  /** A viewport read: the view (lon/lat) and the rectangle the index is searched with, set here in the file's CRS. */
  viewport?: { view: BBox; rect: { minX: number; minY: number; maxX: number; maxY: number } }
) {
  return (raw: RawHeader) => {
    const header = toHeader(raw);
    // A spatial index with a node size no reader accepts (ml-cnv.31): the
    // library computes the index's size with 2 instead and reads the wrong
    // bytes, or throws "Node size must be at least 2".
    if (header.indexed && !validNodeSize(header.nodeSize)) {
      throw host().formatError({
        code: "read",
        format: "flatgeobuf",
        url,
        detail:
          `its spatial index is malformed (node size ${header.nodeSize}; readers accept 2 to 65,535). ` +
          `Re-create it: \`ogr2ogr -f FlatGeobuf -lco SPATIAL_INDEX=YES indexed.fgb ${url.replace(/[?#].*$/, "").split("/").pop()}\``,
      });
    }
    const projected = !isLonLat(header, raw);
    reprojection.url = url;
    if (projected) {
      const chunk = projChunk();
      const found = (projection: Projection) => {
        header.projection = reprojection.projection = projection;
        if (!reprojection.quiet) reprojectNote(url, header.crs ?? projection.name);
        return projection;
      };
      if (chunk.lib) {
        found(projectionOf(chunk.lib, url, header, raw));
      } else {
        reprojection.pending = chunk.loading.then((lib) => found(projectionOf(lib, url, header, raw)));
        // Awaited by collect(); a read abandoned before then is not unhandled.
        reprojection.pending.catch(() => undefined);
      }
    }
    if (viewport && viewport.view !== HEADER_ONLY && (!projected || reprojection.projection)) {
      // Lon/lat data, or a projection known now: the view in the file's CRS.
      // (With the chunk still downloading the rectangle stays empty, and
      // readBbox reads again once it has arrived.)
      const [minX, minY, maxX, maxY] = viewInFile(viewport.view, reprojection.projection);
      Object.assign(viewport.rect, { minX, minY, maxX, maxY });
    }
    onHeader?.(header);
  };
}

/**
 * Collect a feature iterator, stopping early when the read is superseded —
 * and, for a projected file, transform each feature to longitude/latitude
 * (KTD2: every read, whole or by view, passes here).
 */
async function collect(
  iterator: AsyncIterable<unknown>,
  isCurrent: () => boolean,
  reprojection: Reprojection = {}
): Promise<FeatureCollection | null> {
  const features: Feature[] = [];
  let dropped = 0;
  for await (const feature of iterator) {
    if (!isCurrent()) return null;
    if (reprojection.pending && !reprojection.projection) {
      await reprojection.pending;
      if (!isCurrent()) return null;
    }
    const projection = reprojection.projection;
    // A feature with a position that has no place in lon/lat is left out (said once, below).
    if (projection && (feature as Feature).geometry && projection.transformCoords((feature as Feature).geometry) === null) {
      dropped++;
      continue;
    }
    features.push(feature as Feature);
  }
  // A projected file with no features (or a header-only read) still
  // learns its transformation — or is refused.
  if (reprojection.pending) await reprojection.pending;
  if (dropped > 0 && !reprojection.quiet && reprojection.url && reprojection.projection) {
    droppedNote(reprojection.url, reprojection.projection.name, dropped);
  }
  return { type: "FeatureCollection", features };
}

/**
 * Decode a whole-file response into a FeatureCollection.
 *
 * @returns `null` when `isCurrent()` turned false mid-read (superseded).
 */
export async function decodeStream(
  opened: OpenedFile,
  url: string,
  options: {
    isCurrent?: () => boolean;
    onHeader?: (header: FlatGeobufHeader) => void;
    /**
     * Stop (with `BodyTooLarge`) once this many bytes have streamed —
     * the size guard for a response that didn't say its size
     * (`Content-Length` missing on a chunked or compressed response).
     */
    maxBytes?: number;
  } = {}
): Promise<FeatureCollection | null> {
  let body = opened.response.body;
  // The file's first bytes, kept to name a compressed file if decoding fails.
  let head: Uint8Array | undefined;
  try {
    // Decoded in the worker when there is one (ml-37r.18 U4): the header is
    // read here first, and a file the worker shouldn't read (projected, a
    // malformed index, not FlatGeobuf at all) is read here, as before.
    const worker = body ? await workerClient() : undefined;
    if (worker && body) {
      const peeked = await peekHeader(body);
      head = peeked.head;
      if (peeked.raw && workerReads(peeked.raw)) return await decodeStreamInWorker(worker, peeked, url, options);
      body = peeked.replay() as typeof body;
      head = undefined;
    }
    let input: ReadableStream<Uint8Array> | Uint8Array;
    if (body) {
      let streamed = 0;
      const max = options.maxBytes;
      input = body.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            head ??= chunk.slice(0, 4);
            streamed += chunk.byteLength;
            if (max !== undefined && streamed > max) {
              controller.error(new (host().BodyTooLarge)(streamed));
              return;
            }
            controller.enqueue(chunk);
          },
        })
      );
    } else {
      input = new Uint8Array(await opened.response.arrayBuffer());
      head = input.slice(0, 4);
      if (options.maxBytes !== undefined && input.byteLength > options.maxBytes) {
        throw new (host().BodyTooLarge)(input.byteLength);
      }
    }
    const reprojection: Reprojection = {};
    return await collect(
      deserialize(input as never, { headerMetaFn: headerCheck(url, options.onHeader, reprojection) as never }),
      options.isCurrent ?? (() => true),
      reprojection
    );
  } catch (error) {
    if (error instanceof host().BodyTooLarge) throw error;
    if (head && isZstd(head) && !isFormatError(error) && !isAbortError(error)) throw compressedFailure(url);
    throw readFailure(error, url);
  }
}

/**
 * Decode a whole FlatGeobuf file already in memory (`mlym emit` reads the
 * file from disk or the network, then converts it here). Node-safe.
 *
 * @param bytes - The file.
 * @param url - Its name, for messages.
 */
export async function decodeBytes(bytes: Uint8Array, url: string): Promise<FeatureCollection> {
  if (isZstd(bytes)) throw compressedFailure(url);
  try {
    const reprojection: Reprojection = { quiet: true };
    const data = await collect(
      deserialize(bytes, { headerMetaFn: headerCheck(url, undefined, reprojection) as never }),
      () => true,
      reprojection
    );
    return data!;
  } catch (error) {
    throw readFailure(error, url);
  }
}

/** What {@link probe} learned from one small range request. */
export interface ProbeResult {
  /** Whether the server honoured `Range:` (206). */
  ranges: boolean;
  /** Total file size, from `Content-Range` (or `Content-Length` on a 200). */
  size?: number;
}

/**
 * One 8-byte range request: does the server support ranges, is this a
 * FlatGeobuf file at all, and how big is it.
 *
 * @throws The `HTTP <status>` shape for an error status; a {@link FormatError}
 *   for CORS/unreachable (`cors`) or wrong bytes (`not-format`).
 */
export async function probe(url: string, signal?: AbortSignal): Promise<ProbeResult> {
  let response: Response;
  try {
    response = await fetch(url, { headers: { Range: "bytes=0-7" }, ...(signal ? { signal } : {}) });
  } catch (error) {
    const failure = fetchFailure(error, url);
    // A reply that wouldn't decode: a host that compresses the parts of files
    // it sends (jsDelivr's Cloudflare leg)?
    if (isFormatError(failure) && failure.failure.code === "cors" && (await host().http.rangeRepliesUnreadable(url))) {
      throw host().formatError({ code: "encoded-range", format: "flatgeobuf", url });
    }
    throw failure;
  }
  if (!response.ok) throw host().http.httpError(response, url);
  if (response.status !== 206) {
    const length = Number(response.headers.get("content-length"));
    void response.body?.cancel().catch(() => undefined);
    return { ranges: false, ...(Number.isFinite(length) && length > 0 ? { size: length } : {}) };
  }
  if (host().http.isEncodedRange(response)) {
    // Parts of a compressed copy (jsDelivr's Cloudflare leg): the index
    // can't be read a part at a time from this host.
    void response.body?.cancel().catch(() => undefined);
    throw host().formatError({ code: "encoded-range", format: "flatgeobuf", url });
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  const magic = bytes[0] === 0x66 && bytes[1] === 0x67 && bytes[2] === 0x62;
  if (!magic && isZstd(bytes)) throw compressedFailure(url);
  if (!magic && (await host().http.rangeRepliesUnreadable(url))) {
    throw host().formatError({ code: "encoded-range", format: "flatgeobuf", url });
  }
  if (!magic) throw host().formatError({ code: "not-format", format: "flatgeobuf", url });
  const total = /\/(\d+)\s*$/.exec(response.headers.get("content-range") ?? "")?.[1];
  return { ranges: true, ...(total ? { size: Number(total) } : {}) };
}

// ---------------------------------------------------------------------------
// Facts: what `mlym prepare` reports (large data round 2, U6; KTD12)
// ---------------------------------------------------------------------------

/** A FlatGeobuf file's facts, from its header alone ({@link headerFacts}). */
export interface FlatGeobufFacts {
  format: "flatgeobuf";
  /** The file's size in bytes (the buffer's `byteLength`). */
  byteLength: number;
  /** The header's feature count (0 when the writer didn't record it). */
  features: number;
  /** Whether the file carries a spatial index (index node size > 0): what reading by view needs. */
  indexed: boolean;
  /** The index's node size (0 without one; readers accept 2 to 65,535). */
  nodeSize: number;
  /** The header's geometry type (`Point`, `Polygon`, …; `Unknown` for mixed). */
  geometryType: string;
  /** The declared CRS, e.g. "EPSG:4326" or "EPSG:3857", when the header records one. */
  crs?: string;
  /** Whether the data is longitude/latitude (drawn as it is). */
  lonLat: boolean;
  /**
   * Whether a file not in longitude/latitude has a CRS definition this
   * version reprojects it with in the browser (ml-cnv.8); false for a
   * lon/lat file, and for a CRS with no definition (refused, naming it).
   */
  reprojectable: boolean;
  /** `[west, south, east, north]`, when the header records an extent. */
  envelope?: [number, number, number, number];
  /** The attribute columns the header declares. */
  columns: string[];
}

/** FlatGeobuf's geometry types, by their header code. */
const GEOMETRY_TYPES = [
  "Unknown", "Point", "LineString", "Polygon", "MultiPoint", "MultiLineString", "MultiPolygon",
  "GeometryCollection", "CircularString", "CompoundCurve", "CurvePolygon", "MultiCurve",
  "MultiSurface", "Curve", "Surface", "PolyhedralSurface", "TIN", "Triangle",
];

/** The largest header the library reads (its `HEADER_MAX_BUFFER_SIZE`). */
const HEADER_MAX_BYTES = 10 * 1024 * 1024;

/**
 * Read a FlatGeobuf file's facts through any `AsyncBuffer` — a file handle
 * in the CLI, a range reader over HTTP — touching only its first 12 bytes
 * and its header. A projected CRS is reported, not refused; Node-safe.
 *
 * @param name - The file's name or URL, for messages.
 * @throws A {@link FormatError}: `not-format` (not FlatGeobuf, or a header
 *   cut short), `compressed` (a Zstandard-compressed file), `read`.
 */
export async function headerFacts(buffer: AsyncBuffer, name: string): Promise<FlatGeobufFacts> {
  const notFormat = () => host().formatError({ code: "not-format", format: "flatgeobuf", url: name });
  let raw: (RawHeader & { geometryType?: number; columns?: { name: string }[] | null }) | undefined;
  try {
    if (!(buffer.byteLength >= 12)) throw notFormat();
    const head = new Uint8Array(await buffer.slice(0, 12));
    if (isZstd(head)) throw compressedFailure(name);
    if (!(head[0] === 0x66 && head[1] === 0x67 && head[2] === 0x62)) throw notFormat();
    const length = new DataView(head.buffer, head.byteOffset, 12).getUint32(8, true);
    if (length < 8 || length > HEADER_MAX_BYTES || 12 + length > buffer.byteLength) throw notFormat();
    const bytes = new Uint8Array(12 + length);
    bytes.set(head);
    bytes.set(new Uint8Array(await buffer.slice(12, 12 + length)), 12);
    // The library parses the header and hands it over before any feature:
    // stop there (the bytes end with the header).
    const stop = new Error("header read");
    try {
      const features = deserialize(bytes, {
        headerMetaFn: ((header: typeof raw) => {
          raw = header;
          throw stop;
        }) as never,
      });
      await features.next();
    } catch (error) {
      if (error !== stop) throw error;
    }
  } catch (error) {
    throw readFailure(error, name);
  }
  if (!raw) throw notFormat();
  const header = toHeader(raw);
  const lonLat = isLonLat(header, raw);
  let reprojectable = false;
  let crs = header.crs;
  if (!lonLat) {
    try {
      const projection = projectionOf(await projChunk().loading, name, header, raw);
      reprojectable = true;
      crs ??= projection.name;
    } catch (error) {
      if (!isFormatError(error)) throw error;
    }
  }
  return {
    format: "flatgeobuf",
    byteLength: buffer.byteLength,
    features: header.featuresCount,
    indexed: header.indexed,
    nodeSize: header.nodeSize,
    geometryType: GEOMETRY_TYPES[raw.geometryType ?? 0] ?? "Unknown",
    ...(crs ? { crs } : {}),
    lonLat,
    reprojectable,
    ...(header.envelope ? { envelope: header.envelope } : {}),
    columns: (raw.columns ?? []).map((column) => column.name),
  };
}

/**
 * How many features of an indexed file a view holds, estimated from its
 * spatial index before reading any (see `indexLevel`, above).
 */
export function readIndexLevel(url: string, header: FlatGeobufHeader): Promise<FeaturesInView> {
  return indexLevel(url, header.featuresCount, header.nodeSize);
}

/**
 * Read only the features intersecting `bbox`, through the spatial index.
 * For a projected file the index is searched with the view transformed into
 * the file's CRS (R6) — the whole file when it has no finite image there.
 *
 * @param bbox - `[west, south, east, north]` in longitude/latitude, or
 *   {@link HEADER_ONLY} (just the header and the index root, in any CRS).
 * @returns `null` when `isCurrent()` turned false mid-read (superseded).
 */
export async function readBbox(
  url: string,
  bbox: BBox,
  options: {
    isCurrent?: () => boolean;
    onHeader?: (header: FlatGeobufHeader) => void;
    /** false: read here, not in the decode worker (the reader knows the file is projected). */
    worker?: boolean;
  } = {}
): Promise<FeatureCollection | null> {
  // Read in the worker when there is one (ml-37r.18 U4), unless the caller
  // knows the file is projected; the worker hands back a header it
  // shouldn't read (projected, a malformed index) and it is read here.
  const worker = bbox !== HEADER_ONLY && options.worker !== false ? await workerClient() : undefined;
  if (worker) {
    const data = await readBboxInWorker(worker, url, bbox, options);
    if (data !== INLINE) return data;
  }
  // Searched with nothing until the header has been read: the hook sets
  // it, in the file's CRS (the library reads the rectangle only after).
  const rect = { ...NOTHING };
  const reprojection: Reprojection = {};
  let data: FeatureCollection | null;
  try {
    data = await collect(
      deserialize(url, {
        rect,
        headerMetaFn: headerCheck(url, options.onHeader, reprojection, { view: bbox, rect }) as never,
      }),
      options.isCurrent ?? (() => true),
      reprojection
    );
  } catch (error) {
    throw readFailure(error, url);
  }
  // The `proj` chunk arrived only after the header: the rectangle was still
  // empty. Read again, now with the view in the file's CRS (synchronously).
  if (data && reprojection.pending && bbox !== HEADER_ONLY) return readBbox(url, bbox, options);
  return data;
}

// ---------------------------------------------------------------------------
// The decode worker (ml-37r.18 U4, ./decode-worker)
// ---------------------------------------------------------------------------

/** This chunk's decode worker, or `undefined` when reads happen here. */
function workerClient(): Promise<DecodeClient | undefined> | undefined {
  return decodeWorker(import.meta.url, serveDecodeWorker, {
    format: "FlatGeobuf",
    // The npm build (ml-xe2c): the worker imports the CDN build's
    // self-contained chunk, which bundlers emit for this `new URL` (it
    // resolves from dist/formats/ and dist/shared/ alike). The CDN build
    // imports this chunk itself.
    ...(typeof __MAPLIBRE_YAML_NPM__ !== "undefined" && __MAPLIBRE_YAML_NPM__
      ? { chunk: () => new URL("../chunks/flatgeobuf.js", import.meta.url).href }
      : {}),
  });
}

/** A job's "read it here instead". */
const INLINE = Symbol("inline");

/** Whether the worker reads a file with this header: longitude/latitude, and an index readers accept (KTD8). */
function workerReads(raw: RawHeader): boolean {
  const header = toHeader(raw);
  return !(header.indexed && !validNodeSize(header.nodeSize)) && isLonLat(header, raw);
}

/** What the header hook reads of the library's header: what crosses to the page. */
function wireHeader(raw: RawHeader): RawHeader {
  return {
    ...(raw.featuresCount !== undefined ? { featuresCount: raw.featuresCount } : {}),
    ...(raw.indexNodeSize !== undefined ? { indexNodeSize: raw.indexNodeSize } : {}),
    envelope: raw.envelope ? Array.from(raw.envelope) : null,
    crs: raw.crs
      ? {
          org: raw.crs.org ?? null,
          ...(raw.crs.code !== undefined ? { code: raw.crs.code } : {}),
          name: raw.crs.name ?? null,
          description: raw.crs.description ?? null,
          wkt: raw.crs.wkt ?? null,
          code_string: raw.crs.code_string ?? null,
        }
      : null,
  };
}

/** A response's first bytes, read until its header is complete, and the response again from its start. */
interface Peeked {
  /** The library's header, when the bytes are a FlatGeobuf header it parses. */
  raw?: RawHeader;
  /** The first four bytes (what names a compressed file). */
  head?: Uint8Array;
  /** The whole body again — the bytes already read, then the rest — through `onChunk`, which may throw to stop it. */
  replay(onChunk?: (chunk: Uint8Array) => void): ReadableStream<Uint8Array>;
}

/**
 * Read the start of a whole-file response until its header is complete (or
 * it is clearly no FlatGeobuf header: then whoever reads the replay says
 * so), and parse the header with the library — what decides where the
 * features are decoded.
 */
async function peekHeader(body: ReadableStream<Uint8Array>): Promise<Peeked> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let have = 0;
  const upTo = async (n: number) => {
    while (have < n) {
      const { done, value } = await reader.read();
      if (done) return false;
      chunks.push(value);
      have += value.byteLength;
    }
    return true;
  };
  const bytes = () => {
    const all = new Uint8Array(have);
    let at = 0;
    for (const chunk of chunks) {
      all.set(chunk, at);
      at += chunk.byteLength;
    }
    return all;
  };
  let raw: RawHeader | undefined;
  let head: Uint8Array | undefined;
  if (await upTo(12)) {
    const start = bytes();
    head = start.slice(0, 4);
    const length = new DataView(start.buffer, 0, 12).getUint32(8, true);
    const magic = start[0] === 0x66 && start[1] === 0x67 && start[2] === 0x62;
    if (magic && length >= 8 && length <= HEADER_MAX_BYTES && (await upTo(12 + length))) {
      const stop = new Error("header read");
      try {
        const features = deserialize(bytes().subarray(0, 12 + length), {
          headerMetaFn: ((header: RawHeader) => {
            raw = header;
            throw stop;
          }) as never,
        });
        await features.next();
      } catch {
        // Parsed (stopped), or not parseable: the replay's reader says what.
      }
    }
  } else if (have > 0) {
    head = bytes().slice(0, 4);
  }
  return {
    ...(raw ? { raw } : {}),
    ...(head ? { head } : {}),
    replay(onChunk) {
      let next = 0;
      return new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            let chunk: Uint8Array;
            if (next < chunks.length) chunk = chunks[next++]!;
            else {
              const { done, value } = await reader.read();
              if (done) {
                controller.close();
                return;
              }
              chunk = value;
            }
            onChunk?.(chunk);
            controller.enqueue(chunk);
          } catch (error) {
            controller.error(error);
            void reader.cancel().catch(() => undefined);
          }
        },
        cancel(reason) {
          return reader.cancel(reason);
        },
      });
    },
  };
}

/** An abort, as the readers recognize one. */
function superseded(): Error {
  return Object.assign(new Error("The read was superseded (aborted)"), { name: "AbortError" });
}

/**
 * A whole file, decoded in the worker: the header (already read here) goes
 * to the reader's hook here, as on the page; then the response, from its
 * first byte, is transferred as a stream — or, where a stream can't be
 * transferred, read here into one buffer that is. The size guard counts
 * the bytes here as they go.
 */
async function decodeStreamInWorker(
  worker: DecodeClient,
  peeked: Peeked,
  url: string,
  options: { isCurrent?: () => boolean; onHeader?: (header: FlatGeobufHeader) => void; maxBytes?: number }
): Promise<FeatureCollection | null> {
  const isCurrent = options.isCurrent ?? (() => true);
  // The reader's own checks (the feature limit), before any feature is decoded.
  try {
    headerCheck(url, options.onHeader, {})(peeked.raw!);
  } catch (error) {
    void peeked.replay().cancel().catch(() => undefined);
    throw error;
  }
  // The job, once started: the guard ends it when it trips.
  const started: { job?: { fail(error: unknown): void; supersede(): void } } = {};
  let streamed = 0;
  let stop: unknown;
  const guard = (chunk: Uint8Array) => {
    streamed += chunk.byteLength;
    if (options.maxBytes !== undefined && streamed > options.maxBytes) stop = new (host().BodyTooLarge)(streamed);
    else if (!isCurrent()) stop = superseded();
    if (stop === undefined) return;
    if (stop instanceof host().BodyTooLarge) started.job?.fail(stop);
    else started.job?.supersede();
    throw stop;
  };
  const hooks = { isCurrent };
  const stream = peeked.replay(guard);
  let running;
  try {
    running = worker.run<FeatureCollection | null>("fgb-stream", { input: stream }, [stream as unknown as Transferable], hooks);
  } catch {
    // This browser can't transfer a stream: the bytes, read here, in one buffer.
    const reader = stream.getReader();
    const parts: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      let next: ReadableStreamReadResult<Uint8Array>;
      try {
        next = await reader.read();
      } catch (error) {
        if (isAbortError(error)) return null;
        throw error;
      }
      if (next.done) break;
      parts.push(next.value);
      total += next.value.byteLength;
    }
    const buffer = new Uint8Array(total);
    let at = 0;
    for (const part of parts) {
      buffer.set(part, at);
      at += part.byteLength;
    }
    running = worker.run<FeatureCollection | null>("fgb-stream", { input: buffer.buffer }, [buffer.buffer], hooks);
  }
  started.job = running;
  const outcome = await running.outcome;
  if (outcome.kind === "done") return outcome.value;
  if (outcome.kind === "superseded") return null;
  // The worker stopped mid-read (the stream went with it): a read failure.
  throw new Error("the background decoder stopped before the file was read");
}

/** A view, read in the worker; {@link INLINE} when it hands the read back. */
async function readBboxInWorker(
  worker: DecodeClient,
  url: string,
  bbox: BBox,
  options: { isCurrent?: () => boolean; onHeader?: (header: FlatGeobufHeader) => void }
): Promise<FeatureCollection | null | typeof INLINE> {
  try {
    const job = worker.run<FeatureCollection>("fgb-bbox", { url, view: bbox }, [], {
      isCurrent: options.isCurrent ?? (() => true),
      onEvent: (name, data) => {
        if (name === "header") headerCheck(url, options.onHeader, {}, { view: bbox, rect: { ...NOTHING } })(data as RawHeader);
      },
    });
    const outcome = await job.outcome;
    if (outcome.kind === "done") return outcome.value;
    return outcome.kind === "superseded" ? null : INLINE;
  } catch (error) {
    throw readFailure(error, url);
  }
}

/** The jobs this chunk's worker does. */
const JOBS = {
  /** A whole file, from a stream (or one buffer) of its bytes. */
  "fgb-stream": async ({ input }: { input: ReadableStream<Uint8Array> | ArrayBuffer }, context: JobContext) =>
    collect(deserialize((input instanceof ArrayBuffer ? new Uint8Array(input) : input) as never, {}), context.isCurrent),
  /**
   * The features in a view, through the file's index: the library's range
   * reads go out from the page (the worker's `fetch`). A header this worker
   * shouldn't read goes back to the page.
   */
  "fgb-bbox": async ({ url, view }: { url: string; view: BBox }, context: JobContext) => {
    const rect = { ...NOTHING };
    return collect(
      deserialize(url, {
        rect,
        headerMetaFn: ((raw: RawHeader) => {
          if (!workerReads(raw)) throw needsInline();
          Object.assign(rect, { minX: view[0], minY: view[1], maxX: view[2], maxY: view[3] });
          context.emit("header", wireHeader(raw));
        }) as never,
      }),
      context.isCurrent
    );
  },
};

/**
 * Serve this chunk's decode jobs (./decode-worker): the worker's module
 * calls it with its own scope, where `fetch` then goes out from the page.
 *
 * @internal
 */
export function serveDecodeWorker(port: PortLike, scope?: { fetch: typeof fetch }): void {
  serve(port, JOBS, scope);
}

// ---------------------------------------------------------------------------
// The data provider
// ---------------------------------------------------------------------------

/**
 * Read a whole FlatGeobuf file, with the size guards: over
 * {@link WHOLE_FILE_WARN_BYTES} a console note; over
 * {@link WHOLE_FILE_MAX_BYTES}, or a header counting more than
 * {@link WHOLE_FILE_MAX_FEATURES} features, nothing is decoded and it rejects
 * with {@link WholeFileTooLarge} (the loader then reads by view).
 *
 * @returns `null` when `isCurrent()` turned false mid-read (superseded).
 */
export async function loadFlatGeobufWhole(
  url: string,
  options: {
    isCurrent?: () => boolean;
    onHeader?: (header: FlatGeobufHeader) => void;
    /** The size guards (tests pass smaller ones). */
    limits?: SizeLimits;
    /**
     * The file's `GET`, already started — by the main bundle, while this
     * chunk downloaded (the two overlap, as before the reader moved here).
     */
    started?: StartedOpen;
  } = {}
): Promise<FeatureCollection | null> {
  const limits = host().sizeLimits(options.limits);
  const abort = options.started?.abort ?? new AbortController();
  const opened = await (options.started?.opened ?? host().openWhole(url, abort.signal));
  const cost = (size: number | undefined, features?: number) => ({ size, features, limits: costLimits(limits) });
  if (opened.size !== undefined && opened.size > limits.max) {
    host().discard(opened);
    throw new (host().WholeFileTooLarge)(opened.size, undefined, undefined, cost(opened.size));
  }
  // Over the note's size, the note waits for the header: whether the file
  // has an index decides what to suggest (ml-cnv.35).
  const noteSize = opened.size !== undefined && opened.size > limits.warn ? opened.size : undefined;
  const ranges = /bytes/i.test(opened.response.headers.get("accept-ranges") ?? "");
  // The header's feature count arrives before any feature: what decoding
  // will cost, whatever the bytes (ml-37r.16).
  let features: number | undefined;
  // Without Content-Length (a chunked or compressed response) the guard
  // counts the bytes as they stream.
  try {
    return await decodeStream(opened, url, {
      ...(options.isCurrent ? { isCurrent: options.isCurrent } : {}),
      onHeader: (header) => {
        if (header.featuresCount > limits.maxFeatures) {
          features = header.featuresCount;
          abort.abort();
          throw Error();
        }
        if (noteSize !== undefined) {
          const byView = header.indexed
            ? `To read only the part in view, add \`load: viewport\` (it has a spatial index${ranges ? "" : "; it needs a host with HTTP range requests"})`
            : `To read only the part in view, give it a spatial index (${messages.indexedFlatGeobufCommand(url)}) and add \`load: viewport\``;
          consoleWarn(
            `` +
              host().consoleText(
              `${url} is ${mb(noteSize)}; loading it whole may take a few seconds. ${byView}; to draw it at ` +
                `every zoom, convert it to PMTiles. ${messages.largeDataLinks("flatgeobuf")}`
            )
          );
        }
        options.onHeader?.(header);
      },
      ...(opened.size === undefined ? { maxBytes: limits.max } : {}),
    });
  } catch (error) {
    const { BodyTooLarge, WholeFileTooLarge } = host();
    if (features !== undefined) throw new WholeFileTooLarge(opened.size, undefined, features, cost(opened.size, features));
    if (error instanceof BodyTooLarge) throw new WholeFileTooLarge(error.size, undefined, undefined, cost(error.size));
    throw error;
  }
}

/**
 * Reads one FlatGeobuf source into its GeoJSON data — the data provider
 * the GeoJSON `url:` pipeline calls instead of its JSON fetch.
 *
 * @remarks
 * `load: all` (default): one streamed `GET`, decoded once; works on any
 * static host. Size guards: up to {@link WHOLE_FILE_WARN_BYTES} silently,
 * up to {@link WHOLE_FILE_MAX_BYTES} (and {@link WHOLE_FILE_MAX_FEATURES})
 * with console advice, beyond that an indexed file switches to the viewport
 * read and an unindexed one is refused with a notice.
 *
 * `load: viewport`: only the features in view, through the spatial index
 * (see {@link ViewLoader}); a view's features are estimated before reading
 * from one level of that index. Needs range requests — on a server without
 * them a file that fits the size guard is read whole instead (with a console
 * note), a larger one is refused.
 */
export class FlatGeobufLoader extends ViewLoader<StartedOpen> {
  protected readonly format = "flatgeobuf" as const;
  private header: FlatGeobufHeader | undefined;
  private inView: FeaturesInView | undefined;

  constructor(
    map: MapLibreMap,
    url: string,
    load: LoadMode,
    callbacks: FlatGeobufCallbacks,
    limits?: SizeLimits
  ) {
    super(map, url, load, callbacks, host().sizeLimits(limits, load));
  }

  /**
   * The file's extent from its header, `[[w, s], [e, n]]` — what `fitTo`
   * frames for a source read by view, whose data is only the part in view.
   */
  get extent(): [[number, number], [number, number]] | undefined {
    let env: readonly number[] | undefined = this.header?.envelope;
    // A projected file's extent, in longitude/latitude (R7).
    const projection = this.header?.projection;
    if (env && projection) env = projection.transformBounds(env, { direction: "toLonLat" });
    return env ? [[env[0]!, env[1]!], [env[2]!, env[3]!]] : undefined;
  }

  /**
   * The whole-file read — or, when the host already started it (the `fitTo`
   * prefetch, ml-aot.75, through {@link loadFlatGeobufWhole}), its result.
   */
  protected async readWhole(started?: Promise<FeatureCollection>): Promise<void> {
    const generation = ++this.generation;
    let data: FeatureCollection | null;
    try {
      const opening = started ? undefined : this.takeOpening();
      data = started
        ? await started
        : await loadFlatGeobufWhole(this.url, {
            isCurrent: () => generation === this.generation && !this.destroyed,
            onHeader: (header) => (this.header = header),
            limits: this.limits,
            ...(opening ? { started: opening } : {}),
          });
    } catch (error) {
      if (!(error instanceof host().WholeFileTooLarge)) throw error;
      // The "reading by view instead" note is logged once the header shows
      // an index (startViewport): an unindexed file is refused instead, and
      // a note promising the by-view read would contradict that (ml-aot.103).
      await this.startViewport(true, error);
      return;
    }
    this.deliver(data);
  }

  /**
   * Switch to reading by view: check range support, read the header (and
   * whether there is an index), then follow the map.
   *
   * @param auto - true when a too-large whole-file read switched here; a
   *   missing index then means "too large", not "add an index for viewport".
   */
  protected async startViewport(auto: boolean, tooLarge?: WholeFileTooLarge): Promise<void> {
    const probed = await probe(this.url);
    const total = probed.size ?? tooLarge?.size;
    if (!probed.ranges) {
      if (!auto && (total === undefined || total <= this.limits.max)) {
        console.warn(noRangeNote(this.url, "`load: viewport` reads the whole file instead"));
        await this.readWhole();
        return;
      }
      // Too large to read whole, and this host can't serve it by view: the
      // hosting is what to change (not `load: viewport`, which needs it).
      throw this.tooLarge(tooLarge, total, "no-range");
    }

    // Header first: fitTo frames the whole file, and a missing index fails
    // before the map starts following the view.
    try {
      await readBbox(this.url, HEADER_ONLY, { onHeader: (h) => (this.header = h) });
    } catch (error) {
      if (auto && isFormatError(error) && error.failure.code === "no-index") {
        throw this.tooLarge(tooLarge, total, "no-index");
      }
      throw error;
    }
    if (this.destroyed) return;
    if (auto) this.autoNote(tooLarge, total);
    // One level of the index (at most 160 KB, once): each view's features
    // are estimated from it before anything is read (ml-37r.17). Without
    // it, the header's count and extent estimate them.
    try {
      if (this.header) this.inView = await readIndexLevel(this.url, this.header);
    } catch {
      /* the header's estimate */
    }
    await this.follow();
  }

  /** The refusal of a file too large to read whole that can't be read by view either. */
  private tooLarge(
    tooLarge: WholeFileTooLarge | undefined,
    size: number | undefined,
    blocker: "no-range" | "no-index"
  ): FormatError {
    return host().formatError({
      code: "too-large",
      format: "flatgeobuf",
      url: this.url,
      size: tooLarge?.size ?? size,
      features: tooLarge?.features ?? this.header?.featuresCount,
      limits: costLimits(this.limits),
      blocker,
    });
  }

  /** From the index (or the header's count and extent, without it). */
  protected estimate(view: BBox): number {
    const header = this.header;
    // The index and the header's extent are in the file's CRS: so is the view.
    const inFile = viewInFile(view, header?.projection);
    if (this.inView) return this.inView(inFile);
    return header?.envelope ? header.featuresCount * shareInView(header.envelope, inFile) : 0;
  }

  protected readView(view: BBox, isCurrent: () => boolean): Promise<FeatureCollection | null> {
    return readBbox(this.url, view, {
      isCurrent,
      onHeader: (h) => (this.header = h),
      // A projected file is transformed here, as it is read (KTD8).
      ...(this.header?.projection ? { worker: false } : {}),
    });
  }
}
