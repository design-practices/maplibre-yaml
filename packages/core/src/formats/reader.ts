/**
 * @file The reader interface: what a host supplies, what the formats plugin implements (RFC 2026-12-28-003 §3d, §4; ml-0vdf.9 U1)
 * @module @maplibre-yaml/core/formats/reader
 *
 * @description
 * **Experimental** (0.13; provisional until the maintainer answers the
 * implementation plan's §7, `docs/plans/2027-01-01-001-reader-interface-plan.md`).
 *
 * ADR-002 makes the formats readers a plugin that imports nothing from this
 * repo, and the document package one that owns no network code. Two
 * contracts hold that apart, both declared here, on the document side:
 *
 * - A {@link Transport} is the host's: the runtime builds one from `fetch`
 *   and the capabilities policy, the CLI one from Node's `fetch` and file
 *   handles. Ranged reads come back as an {@link AsyncBuffer}, the shape
 *   core's facts readers already take and the CLI already implements
 *   (`packages/cli/src/lib/file-buffer.ts`): the plan's correction to the
 *   RFC's `fetchRange`/`fetchTail`, following the no-unnecessary-divergence
 *   rule (it is hyparquet's own shape).
 * - A {@link Reader} is the plugin's, built on a transport by the
 *   {@link ReaderPlugin} factory registered under the `reader` kind of the
 *   plugin slot (plugins.ts, `READER_PROTOCOL`). The runtime and the
 *   CLI call the factory with their transport; the document package never
 *   does — it only receives a reader, for the checked phase of validation
 *   (`checkRemote(document, reader)`, U4).
 *
 * Failures cross the boundary as codes (RFC §4b): a reader throws a
 * `FormatError` carrying a {@link FormatFailure}, whose `code` is one of
 * {@link FORMAT_FAILURE_CODES}. Nothing here is new wording or a new code:
 * the list is the {@link FormatFailureCode} union `formats/errors.ts` has
 * carried since 0.9, pinned by `satisfies` and a type test.
 *
 * Several result and option types the formats side declares today
 * (`GridField`, `StacResolution`, the limits) appear here a second time, on
 * purpose: the plugin will keep its own copy after the split (as
 * `@maplibre-yaml/effects` keeps a copy of `Registered`), and until then a
 * type test (`tests/formats/reader-types.test.ts`) pins the two declarations
 * equal. Importing them from the formats side instead would be a document →
 * formats edge the boundary lint forbids.
 *
 * Types only, plus one constant: importing this module costs a page
 * nothing. The runtime's transport is renderer/transport.ts (U2), core's
 * reader and its registration formats/reader-plugin.ts (U3); index.ts
 * exports the interface and {@link FORMAT_FAILURE_CODES} from U3.
 */

import type { FeatureCollection } from "geojson";
import type { CloudFormat, LoadMode } from "./detect";
import type { FormatFailureCode, ReaderNoteCode } from "./errors";
import type { GridSource } from "../schemas/sources/grid";
import type { VectorSource } from "../schemas/sources/vector";

export type { FailureFormat, FormatFailure, FormatFailureCode } from "./errors";

// ---------------------------------------------------------------------------
// Failure codes (RFC §4b)
// ---------------------------------------------------------------------------

/**
 * Every code a reader may raise — the {@link FormatFailureCode} union as a
 * value, for tooling that lists or checks codes at runtime (the CLI's
 * messages, an editor integration). `satisfies` keeps it from naming a code
 * the union lacks; the type test keeps it from missing one.
 *
 * @experimental
 */
export const FORMAT_FAILURE_CODES = [
  "no-range",
  "encoded-range",
  "cors",
  "not-format",
  "compressed",
  "http",
  "too-large",
  "no-index",
  "crs",
  "not-geoparquet",
  "encoding",
  "not-cloud-optimized",
  "unsupported",
  "decoder",
  "chunk",
  "dimensions",
  "stac-fetch",
  "stac-collection",
  "stac-item",
  "stac-asset",
  "stac-version",
  "stac-scheme",
  "stac-unreachable",
  "read",
] as const satisfies readonly FormatFailureCode[];

/**
 * Every note a reader may give while it reads (reader U5: hints and console
 * lines cross as codes too, worded by the document side's
 * formats/wording/notes.ts) — the `ReaderNoteCode` union as a value, pinned
 * by `satisfies` and by tests/formats/reader-codes.test.ts against the
 * wording's branches. Not on the package entry: the notes are between core's
 * reader and its host until the formats plugin is extracted.
 *
 * @internal
 */
export const READER_NOTE_CODES = [
  "no-range",
  "reprojecting",
  "dropped",
  "read-by-view",
  "below-minzoom",
  "too-dense",
  "slow-whole",
  "slow-columns",
  "unsorted",
  "overviews-newer",
  "overviews-no-zoom",
  "dense-level",
  "decode-cost",
  "decoded-on-page",
  "mlt",
] as const satisfies readonly ReaderNoteCode[];

// ---------------------------------------------------------------------------
// Transport: the host's layer (RFC §4a, amended)
// ---------------------------------------------------------------------------

/**
 * A file's bytes, read a range at a time: hyparquet's `AsyncBuffer`, the
 * shape core's facts readers take (`readGeoParquetFacts`,
 * `readFlatGeobufFacts`) and the CLI's file and URL buffers implement. The
 * same declaration as `formats/lib/cloud-reader.ts`'s; the type test pins
 * them equal.
 *
 * @experimental
 */
export interface AsyncBuffer {
  /** The file's size in bytes. */
  byteLength: number;
  /** The bytes `[start, end)` (`end` defaults to the file's end). */
  slice(start: number, end?: number): ArrayBuffer | Promise<ArrayBuffer>;
}

/**
 * What every transport call takes: the caller's cancel.
 *
 * @experimental
 */
export interface TransportOptions {
  signal?: AbortSignal | undefined;
}

/**
 * A whole-body read's options: the cap the host enforces (the body is not
 * read past it; the reader classifies the refusal as `too-large`).
 *
 * @experimental
 */
export interface BoundedTransportOptions extends TransportOptions {
  /** Bytes above which the body isn't read. */
  maxBytes: number;
}

/**
 * The network, as the host supplies it. Declared by the document package;
 * implemented by the runtime (`fetch` plus the capabilities policy) and by
 * the CLI (Node's `fetch`, `file:` URLs and local paths). A transport knows
 * no format: it moves bytes and applies the host's policy, caps and
 * timeouts. It throws what its platform throws (an `HTTP <status>` shape,
 * a `BodyTooLarge`, an abort); the reader classifies that into a
 * {@link FormatFailure} code.
 *
 * The static-host workarounds (Fastly's 416 on an oversized suffix range,
 * GitHub Pages hiding `Content-Range`) live inside {@link Transport.open},
 * where `formats/http.ts`'s `fetchTail` and the CLI's `openUrlBuffer`
 * already handle them.
 *
 * @experimental
 */
export interface Transport {
  /**
   * Ranged reads of `url`: an {@link AsyncBuffer} whose `slice` is one
   * `Range:` request (or one positional read of a local file). Rejects when
   * the size can't be learned or the server ignores ranges, so a reader
   * can fall back to a whole read.
   */
  open(url: string, options?: TransportOptions): Promise<AsyncBuffer>;
  /** One `GET`, the body read up to `maxBytes`. */
  fetchWhole(url: string, options: BoundedTransportOptions): Promise<ArrayBuffer>;
  /** One `GET` of a JSON document, parsed (a `SyntaxError` for a body that isn't JSON). */
  fetchJson(url: string, options: BoundedTransportOptions): Promise<unknown>;
  /**
   * `href` made absolute: against `base` (the URL of the document that
   * contains it) when given, else against the page (or, in Node, the
   * document's own base). The memo key and the URL a source is given.
   */
  absoluteUrl(href: string, base?: string): string;
  /**
   * The capabilities policy, where it meets the network (today
   * `renderer.refuseUrl`): `undefined` when the host may fetch `url`, else
   * the error to report instead of fetching.
   */
  allowsUrl(url: string): Error | undefined;
  /**
   * Whether `url`'s host answers range requests from a compressed copy of
   * the file, with or without a `Content-Encoding` that says so (jsDelivr's
   * Cloudflare leg): its parts are then not the file's bytes. Asked only by
   * a reader whose ranged read came back as the wrong bytes, before it
   * retries with one whole read (which the platform decodes). `false` when
   * it can't tell. Optional (added in reader U3): a transport without it
   * gets no retry, and the reader reports the bytes as not the format.
   */
  rangesUnreadable?(url: string): Promise<boolean>;
}

// ---------------------------------------------------------------------------
// Reader: the plugin's layer (RFC §4a)
// ---------------------------------------------------------------------------

/**
 * What the document already says about a file, for {@link Reader.probe}:
 * its declared or detected format, and the source `type:` it sits under.
 *
 * @experimental
 */
export interface ProbeHint extends TransportOptions {
  format?: CloudFormat | undefined;
  type?: string | undefined;
  // `signal` (TransportOptions, added in reader U4): the caller's cancel, passed to every read.
}

/**
 * What a reader learns from a file's header alone (one or two range
 * requests): the facts the checked phase of validation and `mlym prepare`
 * compare against the document. Public API, experimental until the formats
 * plugin's first release (RFC §8.2).
 *
 * @experimental
 */
export interface Probe {
  format: CloudFormat;
  /**
   * The format's own header as the plugin read it (a `CogHeader`, a
   * `FlatGeobufHeader`, the PMTiles `Header`, hyparquet's `FileMetaData`).
   * Typed by the plugin, which knows the format libraries; the document
   * package names none of them, so here it is `unknown` and a caller
   * narrows by {@link Probe.format}.
   */
  header: unknown;
  /** The CRS the file declares, as `EPSG:<code>` where it has one. */
  crs?: string | undefined;
  /** The file's own column names (GeoParquet, FlatGeobuf). */
  columns?: readonly string[] | undefined;
  /** The file's size in bytes, when the header or the transport says. */
  size?: number | undefined;
  /** A PMTiles archive's tile encoding (the vector source's `encoding:` values). */
  encoding?: NonNullable<VectorSource["encoding"]> | undefined;
  /**
   * A COG's layout, judged as the map's preflight judges it: `false` when
   * the file has no internal tiles, or no overviews for an image larger
   * than a couple of its tiles, so a reader would download most of it.
   * Absent for the other formats. (Added in reader U4, for `checkRemote`.)
   */
  cloudOptimized?: boolean | undefined;
}

/**
 * The GeoParquet columns to read: a list (projection) or every column.
 * The same declaration as `formats/cloud-host.ts`'s.
 *
 * @experimental
 */
export type ColumnChoice = readonly string[] | "all";

/**
 * The whole-file size guards (tests pass smaller ones). The same
 * declaration as `formats/cloud-host.ts`'s.
 *
 * @experimental
 */
export interface SizeLimits {
  /** Bytes transferred above which a console note advises. */
  warn: number;
  /** Bytes transferred above which a whole read isn't attempted. */
  max: number;
  /** Features above which a whole read isn't attempted (`WHOLE_FILE_MAX_FEATURES`). */
  maxFeatures?: number;
  /** GeoParquet decoded bytes above which a whole read isn't attempted (`WHOLE_FILE_MAX_DECODED_BYTES`). */
  maxDecoded?: number;
}

/**
 * What a read reports besides its features — the author hints and view
 * states of `FlatGeobufCallbacks`, without `onData` and `onError`, which a
 * promise carries. The runtime wires these to the map; the CLI and the
 * checked phase leave them out.
 *
 * @experimental
 */
export interface ReadCallbacks {
  /** An author hint: the map works, but the document could say what it means. `once` keys a hint said once per source. */
  onHint?: ((message: string, once?: string) => void) | undefined;
  /** Nothing of the source is drawn until the reader zooms in (`true`), or no longer (`false`). */
  onTooDense?: ((dense: boolean) => void) | undefined;
  /** A GeoParquet overview file read by view moved to another level. */
  onLevelChange?: (() => void) | undefined;
}

/**
 * What today's `CloudHost` reads from the document on the reader's behalf
 * (RFC §4a): the column selection (`columns.ts`), the size guards, the
 * `load:` mode, and the view to read when reading by view. The reader
 * receives options; it never sees a document.
 *
 * @experimental
 */
export interface ReadOptions extends TransportOptions {
  /** The format the document declares or the URL names; absent, the reader probes. */
  format?: CloudFormat | undefined;
  columns?: ColumnChoice | undefined;
  limits?: Partial<SizeLimits> | undefined;
  /** The source's `load:`, normalized (`loadModeOf`). */
  load?: LoadMode | undefined;
  /** The view to read, `[west, south, east, north]`, when reading by view. */
  byView?: readonly [number, number, number, number] | undefined;
  callbacks?: ReadCallbacks | undefined;
}

/**
 * The normalized `stac:` of a source: a string `stac:` is `{ href }`. The
 * same declaration as `formats/lib/stac.ts`'s `StacSpec`.
 *
 * @experimental
 */
export interface StacRef {
  /** The URL of a STAC catalog, collection or item JSON. */
  href: string;
  /** A collection id, when `href` is a catalog (or to check a collection's own). */
  collection?: string | undefined;
  /** An item id among the collection's `item` links. */
  item?: string | undefined;
  /** An asset key, else a role. */
  asset?: string | undefined;
  /** The suffix of a `version-<version>` asset key (Portolan's archive assets). */
  version?: string | undefined;
}

/** The source types a `stac:` may sit on. @experimental */
export type StacSourceType = "geojson" | "vector" | "raster" | "raster-dem";

/** A format a STAC media type names: a cloud-native one, or plain GeoJSON. @experimental */
export type StacFormat = CloudFormat | "geojson";

/**
 * The caps a STAC resolution runs under (tests pass smaller ones). The same
 * declaration as `formats/stac-host.ts`'s.
 *
 * @experimental
 */
export interface StacLimits {
  /** JSON documents fetched in one collection walk (`child` links, breadth-first). */
  maxDocuments: number;
  /** Item documents fetched while looking for an `item:` by id. */
  maxItemFetches: number;
  /** Bytes above which a JSON document isn't read. */
  maxBytes: number;
  /** Bytes of JSON one resolution may read in all (default 32 MiB). */
  maxTotalBytes?: number | undefined;
  /**
   * Milliseconds after which a resolution gives up (the same per-source
   * notice as an unreachable host). Absent, the caller's signal alone ends
   * it.
   */
  timeoutMs?: number | undefined;
}

/**
 * What {@link Reader.resolveStac} takes beside the reference: the source
 * `type:` the asset is chosen for, the base the href resolves against, and
 * the caps.
 *
 * @experimental
 */
export interface StacOptions extends TransportOptions {
  /** The source `type:` an asset is chosen to fit (absent `asset:`). */
  sourceType?: StacSourceType | undefined;
  /** What a relative `href` resolves against; absent, the transport's own base. */
  base?: string | undefined;
  limits?: Partial<StacLimits> | undefined;
}

/**
 * What a `stac:` resolves to. The same declaration as
 * `formats/lib/stac.ts`'s.
 *
 * @experimental
 */
export interface StacResolution {
  /** The asset's absolute URL (`http:` or `https:`). */
  url: string;
  /** The format the asset's media type names; absent, the host reads the URL as today. */
  format?: StacFormat | undefined;
  /** Providers and license, when the documents carry any (the host applies it unless the source has one). */
  attribution?: string | undefined;
  /** The item `bbox`, else the collection extent, `[west, south, east, north]`. */
  bbox?: [number, number, number, number] | undefined;
  /** A `rel: pmtiles` link's `pmtiles:layers`: the layer names its tiles hold. */
  pmtilesLayers?: string[] | undefined;
  /** The URL of the document the asset was taken from (an item's or a collection's). */
  documentUrl: string;
  /** The asset's key; absent for a `rel: pmtiles` link. */
  assetKey?: string | undefined;
}

/**
 * The keys of a `type: grid` source that say how to decode its file:
 * the encoding, the geometry in either form, the value range, the unit
 * label, the missing-value rule and the GeoTIFF bands. From the schema, so
 * the document and the reader cannot disagree on a key.
 *
 * @experimental
 */
export type GridDecodeSpec = Pick<GridSource, "encoding" | "bounds" | "grid" | "range" | "units" | "nodata" | "bands">;

/**
 * The size guards a grid is loaded under (tests pass smaller ones). The
 * same declaration as `formats/grid-host.ts`'s.
 *
 * @experimental
 */
export interface GridLimits {
  /** Cells (`nx * ny`) above which a grid isn't decoded (`GRID_MAX_CELLS`). */
  cells: number;
  /**
   * Bytes above which a grid file isn't downloaded (the whole-file cap the
   * cloud readers apply, `WHOLE_FILE_MAX_BYTES`); absent, no cap.
   */
  bytes: number;
}

/**
 * What {@link Reader.decodeGrid} takes beside the URL: the document's
 * decode keys and the caps.
 *
 * @experimental
 */
export interface GridOptions extends TransportOptions {
  spec: GridDecodeSpec;
  limits?: Partial<GridLimits> | undefined;
}

// The grid field, as page code samples it. The same declarations as
// formats/grid-host.ts's, member for member (the type test pins them).

/** A position to sample: `{ lng, lat }` (MapLibre's LngLat shape) or `[lng, lat]`. @experimental */
export type GridPosition = { lng: number; lat: number } | readonly [number, number];

/**
 * A grid's node geometry. `lo1`/`la1` is the centre of node (0, 0), the
 * north-west node; `dx` counts eastward and `dy` southward, both positive;
 * `nx` columns, `ny` rows.
 *
 * @experimental
 */
export interface GridGeometry {
  nx: number;
  ny: number;
  lo1: number;
  la1: number;
  dx: number;
  dy: number;
}

/** A vector field's value at a position. @experimental */
export interface VectorSample {
  u: number;
  v: number;
  /** `Math.hypot(u, v)`. */
  speed: number;
}

/**
 * What every decoded field exposes, scalar or vector. A field is immutable
 * once built: a live update never changes a field page code already holds —
 * it hands out a new one.
 *
 * @experimental
 */
export interface GridFieldBase {
  readonly kind: "scalar" | "vector";
  /** The unit label the document gave (`units:`), if any. */
  readonly units: string | undefined;
  /** The field's cell edges, `[west, south, east, north]`. */
  readonly bounds: readonly [number, number, number, number];
  /** The node geometry (both authored forms normalize to it). */
  readonly grid: GridGeometry;
  /** Whether the grid spans the globe in longitude, so sampling wraps at the date line. */
  readonly wraps: boolean;
  /** Columns and rows (`grid.nx`, `grid.ny`). */
  readonly nx: number;
  readonly ny: number;
  /** The values bytes 0 and 255 stand for (byte encodings only). */
  readonly range: readonly [number, number] | undefined;
  /** Whether node (`col`, `row`) carries no value. */
  isMissing(col: number, row: number): boolean;
  /** Whether `position` lies on the grid (a missing node does not make it false). */
  contains(position: GridPosition): boolean;
  /** The same field with another `range:` — a new field from the retained bytes, no decode. Byte encodings only. */
  rescale(range: readonly [number, number]): GridField;
}

/** A scalar field: one value per node. @experimental */
export interface ScalarGridField extends GridFieldBase {
  readonly kind: "scalar";
  /** The value at a position, interpolated bilinearly; `null` outside a non-wrapping grid or when a node is missing. */
  sample(position: GridPosition): number | null;
  /** Every node's value, row-major from the north-west node, and the missing mask (1 = missing). */
  values(): { value: Float32Array; missing: Uint8Array };
}

/** A vector field: two components per node. @experimental */
export interface VectorGridField extends GridFieldBase {
  readonly kind: "vector";
  /** As {@link ScalarGridField.sample}, with `u`, `v` and `speed`. */
  sample(position: GridPosition): VectorSample | null;
  /** Every node's components, row-major from the north-west node, and the missing mask (1 = missing). */
  values(): { u: Float32Array; v: Float32Array; missing: Uint8Array };
}

/** A decoded grid, ready to sample. @experimental */
export type GridField = ScalarGridField | VectorGridField;

/**
 * Format knowledge, as the plugin implements it on top of a
 * {@link Transport}. Every method rejects with a `FormatError` (a
 * {@link FormatFailure} inside) or the caller's abort.
 *
 * @experimental
 */
export interface Reader {
  /** A file's header facts, from one or two range requests. */
  probe(url: string, hint?: ProbeHint): Promise<Probe>;
  /** The file's features: whole, or the view in `options.byView`. */
  readFeatures(url: string, options?: ReadOptions): Promise<FeatureCollection>;
  /** The asset a `stac:` names, by walking the catalog. */
  resolveStac(ref: StacRef, options?: StacOptions): Promise<StacResolution>;
  /** A `type: grid` file, decoded and ready to sample. */
  decodeGrid(url: string, options: GridOptions): Promise<GridField>;
}

/**
 * What a host passes the factory beside its transport: the caps each kind
 * of read runs under unless a call says otherwise (today the hosts'
 * `sizeLimits`, `GridHost.limits`, `StacHost.limits`).
 *
 * @experimental
 */
export interface ReaderOptions {
  limits?:
    | {
        read?: Partial<SizeLimits> | undefined;
        grid?: Partial<GridLimits> | undefined;
        stac?: Partial<StacLimits> | undefined;
      }
    | undefined;
}

/**
 * The `impl` of a `reader` registration at `READER_PROTOCOL` (plugins.ts):
 * a factory, not a reader (RFC §3d). The formats plugin registers it; the
 * runtime and the CLI call it with their own transport.
 *
 * @experimental
 */
export interface ReaderPlugin {
  createReader(transport: Transport, options?: ReaderOptions): Reader;
}
