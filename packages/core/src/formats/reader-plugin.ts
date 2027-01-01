/**
 * @file The formats reader: core's `reader` plugin, a {@link Reader} on top of any {@link Transport} (ml-0vdf.9 U3)
 * @module @maplibre-yaml/core/formats/reader-plugin
 *
 * @description
 * **Experimental** (RFC 2026-12-28-003 §3d, §4). The formats side's half of
 * the reader interface: a {@link ReaderPlugin} whose `createReader(transport)`
 * gives a {@link Reader} that knows the formats and reaches the network only
 * through the transport it was given. This module registers it in the
 * plugin slot under the `reader` kind at `READER_PROTOCOL`, and the runtime
 * and `resolveStacSources` build their reader with {@link hostReader}:
 *
 * - `resolveStac` is the `stac` chunk's walk over a host built from the
 *   transport (its `fetchJson`, `absoluteUrl` and `allowsUrl`), which is
 *   what `data/resolve-stac.ts` wired by hand before;
 * - `decodeGrid` is the `grid` chunk's `loadGrid` (fetch, cache, decode)
 *   over a host whose whole read is the transport's, which is what
 *   `renderer/grid-sources.ts`'s `gridHost` wired before;
 * - `probe` reads a file's header through `Transport.open` (FlatGeobuf and
 *   GeoParquet through their facts readers, a COG's TIFF header, a PMTiles
 *   header), keeping today's readers' rule for a host whose range replies
 *   are a compressed copy: a wrong magic number, then the transport's
 *   `rangesUnreadable`, then one whole read;
 * - `readFeatures` reads a FlatGeobuf or GeoParquet file whole, under the
 *   byte cap. Reading by view stays the map's (the layer manager's data
 *   providers, formats/cloud-readers.ts), which the `Transport` cannot yet
 *   serve without changing the requests a page makes.
 *
 * The chunks still load through the runtime's seam (formats/decoders.ts):
 * the one import here that crosses to the runtime side, until the formats
 * plugin bundles its own chunks.
 */

import type { FeatureCollection } from "geojson";
import { getDecoder, type Decoders } from "./decoders";
import { formatOfSource, type CloudFormat } from "./detect";
import { FormatError, formatError, isAbortError, type FormatFailure } from "./errors";
import { cloudReaders, sizeLimits } from "./cloud-readers";
import { safeUrl } from "../utils/html";
import { plugin, registerPlugin, READER_PROTOCOL } from "../plugins";
import type { SizeLimits } from "./cloud-host";
import type { GridHost, GridLoadHost } from "./grid-host";
import type { StacHost } from "./stac-host";
import type { StacSourceType } from "./lib/stac";
import type { GridSource } from "../schemas/source.schema";
import type {
  AsyncBuffer,
  GridLimits,
  GridOptions,
  Probe,
  ProbeHint,
  ReadOptions,
  Reader,
  ReaderOptions,
  ReaderPlugin,
  StacLimits,
  StacOptions,
  StacRef,
  Transport,
} from "./reader";

/** The name core's own reader registers under. */
export const CORE_READER = "@maplibre-yaml/core";

// ---------------------------------------------------------------------------
// Hosts from a transport: what the stac and grid chunks take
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
    safeUrl,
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

// ---------------------------------------------------------------------------
// Failures: what a transport throws, as a format failure (RFC §4b)
// ---------------------------------------------------------------------------

/**
 * A transport's rejection as the {@link FormatError} a reader throws. A
 * `FormatError`, the caller's abort and the policy's refusal pass through as
 * they are (as the stac chunk passes a refusal through).
 */
function classify(error: unknown, format: CloudFormat, url: string, limits?: { bytes: number }): unknown {
  const e = error as { name?: unknown; code?: unknown; status?: unknown; statusText?: unknown; size?: unknown; message?: unknown } | null;
  if (error instanceof FormatError || isAbortError(error) || e?.name === "OriginRefused") return error;
  const at = { format, url };
  if (typeof e?.status === "number") {
    return formatError({ ...at, code: "http", status: e.status, ...(typeof e.statusText === "string" ? { statusText: e.statusText } : {}) });
  }
  if (e?.name === "BodyTooLarge") return formatError({ ...at, code: "too-large", size: Number(e.size), sizeIsFile: true, ...(limits ? { limits } : {}) });
  if (e?.code === "no-range") return formatError({ ...at, code: "no-range" });
  if (e?.code === "short-read") return formatError({ ...at, code: "read", detail: String(e.message) });
  return formatError({ ...at, code: "cors", detail: String(e?.message ?? error) });
}

/** Run `read`, classifying a transport's rejection. */
async function classified<T>(read: () => Promise<T>, format: CloudFormat, url: string, limits?: { bytes: number }): Promise<T> {
  try {
    return await read();
  } catch (error) {
    throw classify(error, format, url, limits);
  }
}

/** Whether `error` says the bytes are not the format (the compressed-copy retry's cue). */
const wrongBytes = (error: unknown) => {
  const code = (error as { failure?: FormatFailure } | null)?.failure?.code;
  return code === "not-format" || code === "compressed";
};

/** `buffer` with its reads' failures classified, so a header reader sees a format failure or its own. */
const classifiedBuffer = (buffer: AsyncBuffer, format: CloudFormat, url: string): AsyncBuffer => ({
  byteLength: buffer.byteLength,
  slice: (start, end) => classified(async () => buffer.slice(start, end), format, url),
});

/** A buffer over bytes already in memory. */
const inMemory = (bytes: ArrayBuffer): AsyncBuffer => ({ byteLength: bytes.byteLength, slice: (start, end) => bytes.slice(start, end) });

// ---------------------------------------------------------------------------
// probe: a file's header facts through Transport.open
// ---------------------------------------------------------------------------

/** The first read of a TIFF header: a GDAL COG's whole header fits (the CLI reads the same). */
const TIFF_HEAD_BYTES = 64 * 1024;

/** A PMTiles archive's tile types that name a vector encoding (its spec's `TileType`). */
const PMTILES_ENCODING: Record<number, Probe["encoding"]> = { 1: "mvt", 6: "mlt" };

/** What each format's header reader makes of a buffer. */
const HEADERS: Record<CloudFormat, (buffer: AsyncBuffer, url: string) => Promise<Omit<Probe, "format" | "size">>> = {
  async flatgeobuf(buffer, url) {
    const facts = await (await cloudReaders("flatgeobuf")).headerFacts(buffer, url);
    return { header: facts, ...(facts.crs ? { crs: facts.crs } : {}), columns: facts.columns };
  },
  async geoparquet(buffer, url) {
    const facts = await (await cloudReaders("geoparquet")).parquetFacts(buffer, url);
    return { header: facts, ...(facts.crs ? { crs: facts.crs } : {}), columns: facts.columns };
  },
  async cog(buffer, url) {
    const { readCogHeaderParts } = await getDecoder("cog");
    const read = async (offset: number, length: number) => ({
      start: offset,
      bytes: new Uint8Array(await buffer.slice(offset, Math.min(offset + length, buffer.byteLength))),
    });
    const parts = [await read(0, TIFF_HEAD_BYTES)];
    // An "IFD last" GeoTIFF keeps its directory at the end: a few more reads at most.
    for (let reads = 0; reads < 4; reads++) {
      const header = readCogHeaderParts(parts);
      if (header === "not-tiff") break;
      if (!("missing" in header)) return { header, ...(header.crs ? { crs: header.crs } : {}) };
      parts.push(await read(header.missing.offset, header.missing.length));
    }
    throw formatError({ code: "not-format", format: "cog", url });
  },
  async pmtiles(buffer, url) {
    const { PMTiles } = await getDecoder("pmtiles");
    const archive = new PMTiles({ getKey: () => url, getBytes: async (offset, length) => ({ data: await buffer.slice(offset, offset + length) }) });
    let header;
    try {
      header = await archive.getHeader();
    } catch (error) {
      // The buffer's own failures are classified already; the rest are the library's.
      if (error instanceof FormatError || isAbortError(error)) throw error;
      const detail = String((error as Error | null)?.message ?? error);
      throw formatError(/magic number/i.test(detail) ? { code: "not-format", format: "pmtiles", url } : { code: "read", format: "pmtiles", url, detail });
    }
    const encoding = PMTILES_ENCODING[header.tileType];
    return { header, ...(encoding ? { encoding } : {}) };
  },
};

// ---------------------------------------------------------------------------
// The reader
// ---------------------------------------------------------------------------

/** The `grid` chunk once this module has it: a later load calls it without waiting a turn. */
let gridChunk: Decoders["grid"] | undefined;

function createFormatsReader(transport: Transport, options: ReaderOptions = {}): Reader {
  const defaults = options.limits ?? {};
  /** The read limits in force for a call: the host's, the call's, over the defaults. */
  const readLimits = (given?: Partial<SizeLimits>) => sizeLimits({ ...defaults.read, ...given } as SizeLimits);

  /** `url`'s format: the hint's, else the URL's. */
  const formatOf = (url: string, hint?: ProbeHint | ReadOptions): CloudFormat => {
    const format = hint?.format ?? formatOfSource({ url, ...(hint && "type" in hint && hint.type ? { type: hint.type } : {}) });
    if (!format) throw new Error(`${url}: no format this reader knows is named by the URL; pass the format`);
    return format;
  };

  /** The whole file, under the byte cap, classified. */
  const whole = (url: string, format: CloudFormat, maxBytes: number, signal?: AbortSignal) =>
    classified(() => transport.fetchWhole(url, { maxBytes, ...(signal ? { signal } : {}) }), format, url, { bytes: maxBytes });

  return {
    async probe(url, hint) {
      const format = formatOf(url, hint);
      const buffer = classifiedBuffer(await classified(() => transport.open(url), format, url), format, url);
      try {
        return { format, size: buffer.byteLength, ...(await HEADERS[format](buffer, url)) };
      } catch (error) {
        // A host that serves ranges from a compressed copy: one whole read, which the platform decodes.
        if (!wrongBytes(error) || !(await transport.rangesUnreadable?.(url))) throw error;
        const bytes = await whole(url, format, readLimits().max);
        return { format, size: bytes.byteLength, ...(await HEADERS[format](inMemory(bytes), url)) };
      }
    },

    async readFeatures(url, o = {}): Promise<FeatureCollection> {
      const format = formatOf(url, o);
      if (o.byView) throw formatError({ code: "read", format, url, detail: "a Reader reads a file whole; reading by view is the map's" });
      if (format !== "flatgeobuf" && format !== "geoparquet") throw formatError({ code: "unsupported", format, url });
      const bytes = new Uint8Array(await whole(url, format, readLimits(o.limits).max, o.signal));
      return format === "flatgeobuf"
        ? (await cloudReaders("flatgeobuf")).decodeBytes(bytes, url)
        : (await cloudReaders("geoparquet")).decodeBytes(bytes, url, o.columns ? { columns: o.columns } : {});
    },

    async resolveStac(ref: StacRef, o: StacOptions = {}) {
      const { resolveStac } = await getDecoder("stac");
      const limits = { ...defaults.stac, ...o.limits };
      // Without a `sourceType` the walk needs `asset:` to choose; otherwise it reports that no asset fits.
      return resolveStac(ref, o.sourceType as StacSourceType, stacHostFrom(transport, limits), o.signal);
    },

    decodeGrid(url: string, o: GridOptions) {
      const host = gridHostFrom(transport, { ...defaults.grid, ...o.limits });
      // The runtime passes the whole source (its `cache:` too); the chunk reads `url` from it.
      const source = ((o.spec as Partial<GridSource>).url === url ? o.spec : { ...o.spec, url }) as GridSource;
      if (gridChunk) return gridChunk.loadGrid(source, host, o.signal);
      return getDecoder("grid").then((chunk) => (gridChunk = chunk).loadGrid(source, host, o.signal));
    },
  };
}

/**
 * Core's reader plugin: the `impl` of its `reader` registration.
 *
 * @experimental
 */
export const formatsReader: ReaderPlugin = { createReader: createFormatsReader };

/**
 * A reader on `transport`: the one the slot holds for the `reader` kind
 * when a plugin other than core registered it first, else core's own. A
 * registration by another core bundle on the page counts as core's: each
 * bundle reads through its own copy, whose errors are its own classes.
 *
 * @internal
 */
export function hostReader(transport: Transport, options?: ReaderOptions): Reader {
  return readerInUse().createReader(transport, options);
}

/** The reader plugin {@link hostReader} builds with. */
function readerInUse(): ReaderPlugin {
  const registered = plugin<ReaderPlugin>("reader");
  return registered && registered.name !== CORE_READER ? registered.impl : formatsReader;
}

/**
 * Load the `stac` chunk now, when core's reader is the one in use: what lets
 * `resolveStacSources` report a chunk that can't load once, for every
 * source, before it reads anything (the next call downloads it again).
 *
 * @internal
 */
export async function prepareStac(): Promise<void> {
  if (readerInUse() === formatsReader) await getDecoder("stac");
}

// Register once per page: a second core bundle finds a core reader there
// and adds none (a second registration would be reported as a conflict).
if (!plugin("reader")) {
  registerPlugin({
    kind: "reader",
    protocol: READER_PROTOCOL,
    name: CORE_READER,
    version: "built-in",
    documentVersions: { min: 1 },
    impl: formatsReader,
  });
}
