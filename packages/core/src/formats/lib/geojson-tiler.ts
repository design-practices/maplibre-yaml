/**
 * @file Large GeoJSON drawn from vector tiles cut in a worker (ml-37r.18 U10, U11)
 * @module @maplibre-yaml/core/formats/lib/geojson-tiler
 *
 * @description
 * The `geojson-tiler` chunk (formats/decoders.ts), loaded for the first
 * GeoJSON `url:` on a page whose body passes the size threshold
 * (renderer/large-geojson.ts). It starts the tiler worker — bundled into
 * this file as a string by the build and started from a `blob:` URL
 * (geojson-tiler-worker.ts) — hands it the body as the network delivers it
 * (each chunk transferred, never decoded here), and serves the worker's
 * tiles to MapLibre through one URL protocol, `mlym-geojson://`, registered
 * on the renderer's maplibre-gl module in its promise form (maplibre-gl 4
 * and later). A file's tiles are `mlym-geojson://<file>/{z}/{x}/{y}`.
 *
 * The main thread keeps a file's feature count and bounds, nothing else.
 *
 * A tile MapLibre cancels (the map moved on) is dropped from the worker's
 * queue unbuilt. A tile of a file that failed to read, or that is gone,
 * is empty: the failure was reported once, on the source. A worker that
 * stops after it started (out of memory on a huge file, a fault in its
 * code) settles {@link TiledFile.crashed}, whenever it happens: the layer
 * manager reads the file on the main thread instead (ml-yor8).
 *
 * Self-contained: no import of core, none of maplibre-gl (the protocol
 * registration is handed in).
 */

import WORKER_SOURCE from "./geojson-tiler-worker?worker-source";
import type { TilerFacts, TilerOptions } from "./geojson-tiler-core";
import { readHints, reseat, type ReadHint, type StyleLayer } from "./geojson-tiler-layers";

export type { TilerFacts, TilerOptions, ReadHint, StyleLayer };

/** The URL protocol the tiles are served under. */
export const PROTOCOL = "mlym-geojson";

/** Why a file could not be read in the worker: a body that isn't JSON / GeoJSON, or the worker itself failed. */
export class TilerError extends Error {
  constructor(
    readonly code: "invalid-json" | "not-geojson" | "internal" | "worker",
    message: string
  ) {
    super(message);
    this.name = "TilerError";
  }
}

/** What the tiler reads: a large response's body (data/data-fetcher.ts `LargeResponse`). */
export interface LargeBody {
  readonly url: string;
  readonly head: Uint8Array[];
  readonly reader: ReadableStreamDefaultReader<Uint8Array>;
  /** The body was read to its end (or abandoned): the request's timeout ends. */
  done(): void;
}

/** A GeoJSON source as the document wrote it: what its tiles are cut with. */
interface SourceConfig {
  buffer?: unknown;
  tolerance?: unknown;
  maxzoom?: unknown;
  attribution?: unknown;
}

/** The feature ids the source gets (the layer manager's `withFeatureIds`). */
interface FeatureIds {
  generateId?: unknown;
  promoteId?: unknown;
}

/** The renderer's maplibre-gl: its version decides how nested values and ids are written (see geojson-tiler-core). */
interface Runtime {
  version: string;
}

/** The bounds `fitTo` frames, `[[west, south], [east, north]]`. */
type Bounds = [[number, number], [number, number]];

/** The main thread's words for a body that isn't JSON, or isn't GeoJSON (data/data-fetcher.ts), with its `url`. */
function worded(error: unknown, url: string): unknown {
  const code = (error as { code?: unknown } | null)?.code;
  const out =
    code === "invalid-json"
      ? new Error(`Invalid JSON response from ${url}`)
      : code === "not-geojson"
        ? new Error(`Response from ${url} is not valid GeoJSON`)
        : error;
  if (out && typeof out === "object" && (out as { url?: unknown }).url === undefined) {
    try {
      (out as { url?: string }).url = url;
    } catch {
      // A frozen error: its message still says what failed.
    }
  }
  return out;
}

type AddProtocol = (
  name: string,
  handler: (params: { url: string }, abortController: AbortController) => Promise<{ data: ArrayBuffer }>
) => void;

/** How long a started worker may take to answer before this page counts as refusing `blob:` workers. */
const HELLO_MS = 5000;

const EMPTY = () => ({ data: new ArrayBuffer(0) });

/** The files serving tiles, by the id in their URL. */
const files = new Map<string, TiledFile>();
/** The maplibre-gl modules (their `addProtocol`) the protocol is registered on. */
const registered = new WeakSet<object>();
let nextFile = 0;

/** A large GeoJSON file read in its worker: its tiles, its facts. */
export class TiledFile {
  /** `mlym-geojson://<id>/{z}/{x}/{y}`. */
  readonly tiles: string;
  private readonly id = `f${++nextFile}`;
  private nextRequest = 0;
  private readonly waiting = new Map<number, (value: unknown) => void>();
  private failure: unknown = null;
  private readonly ready: Promise<TilerFacts>;
  private settleReady!: { resolve: (facts: TilerFacts) => void; reject: (error: unknown) => void };
  private cancelled = false;
  /** The bytes handed to the worker so far: the whole file's size once read. */
  bytes = 0;
  /** Move a source's layers onto tiles, or off them (geojson-tiler-layers): the chunk carries it, not the entry. */
  readonly reseat = reseat;
  /**
   * Settles with the worker's failure when it stops after it started — an
   * error it threw, or the worker itself erroring — not with the file's own
   * failure (not JSON, not GeoJSON), nor when the file is disposed.
   */
  readonly crashed: Promise<TilerError>;
  private settleCrashed!: (error: TilerError) => void;
  /** The failure {@link crashed} settled with, once it has: the worker stopped, not the file failed. */
  crash: TilerError | null = null;

  constructor(private readonly worker: Worker) {
    this.tiles = `${PROTOCOL}://${this.id}/{z}/{x}/{y}`;
    this.ready = new Promise<TilerFacts>((resolve, reject) => (this.settleReady = { resolve, reject }));
    // Nobody may wait on it (a file disposed early): a failure is reported by `read`.
    this.ready.catch(() => undefined);
    this.crashed = new Promise<TilerError>((resolve) => (this.settleCrashed = resolve));
    worker.onmessage = ({ data }: MessageEvent) => {
      const message = data as { t: string; id?: number; code?: TilerError["code"]; message?: string } & Record<string, unknown>;
      if (message.t === "ready") this.settleReady.resolve({ count: message["count"] as number, bbox: message["bbox"] as TilerFacts["bbox"] });
      else if (message.t === "error") this.fail(new TilerError(message.code ?? "internal", message.message ?? ""));
      else if (message.t === "tile") this.answer(message.id!, message["buf"]);
      else if (message.t === "columns") this.answer(message.id!, message["columns"]);
      else if (message.t === "kinds") this.answer(message.id!, message["kinds"]);
    };
    worker.onerror = (event) => {
      event.preventDefault?.();
      this.fail(new TilerError("worker", String((event as ErrorEvent).message ?? "the tiler worker stopped")));
    };
    files.set(this.id, this);
  }

  /**
   * The `vector` source MapLibre draws the file from: these tiles, 512 px
   * and to the source's `maxzoom` like its `geojson` source, `promoteId`
   * (MapLibre reads it from the tiles' properties) and attribution as written.
   */
  source(config: SourceConfig, ids: FeatureIds): Record<string, unknown> {
    const spec: Record<string, unknown> = { type: "vector", tiles: [this.tiles], tileSize: 512, maxzoom: config.maxzoom ?? 18 };
    if (ids.promoteId !== undefined) spec["promoteId"] = ids.promoteId;
    if (config.attribution !== undefined) spec["attribution"] = config.attribution;
    return spec;
  }

  /**
   * Read a large body into the worker, cut as the source asks (`generateId`
   * from `ids`: geojson-vt numbers the features as MapLibre's own source
   * does). Resolves with the feature count and bounds once tiles can be
   * cut; rejects as the main thread's read would — a body that isn't JSON
   * or GeoJSON in its words, a network failure as the network threw it.
   */
  async read(body: LargeBody, config: SourceConfig, ids: FeatureIds, runtime: Runtime): Promise<{ count: number; bbox?: Bounds }> {
    const major = Number(runtime.version.split(".")[0]);
    try {
      const facts = await this.readBytes(body.head, body.reader, {
        buffer: config.buffer as number | undefined,
        tolerance: config.tolerance as number | undefined,
        maxzoom: config.maxzoom as number | undefined,
        generateId: ids.generateId === true,
        // maplibre-gl 6 parses values written with its prefix back into objects; before, they were JSON strings.
        jsonPrefix: major >= 6 ? "__$json__:" : "",
        legacyIds: major < 5,
      });
      const b = facts.bbox;
      return b ? { count: facts.count, bbox: [[b[0], b[1]], [b[2], b[3]]] } : { count: facts.count };
    } catch (error) {
      throw worded(error, body.url);
    } finally {
      body.done();
    }
  }

  /**
   * The bytes already read (`head`), then the rest from `reader`, each
   * chunk transferred to the worker as it arrives. Resolves with the
   * file's facts once its tiles can be cut; rejects with a
   * {@link TilerError}, or with what the network read threw.
   */
  private async readBytes(head: Uint8Array[], reader: ReadableStreamDefaultReader<Uint8Array>, options: TilerOptions): Promise<TilerFacts> {
    this.worker.postMessage({ t: "init", options });
    for (let i = 0; i < head.length; i++) {
      this.send(head[i]!);
      // Transferred: the main thread holds none of it now.
      head[i] = new Uint8Array(0);
    }
    head.length = 0;
    for (;;) {
      if (this.failure || this.cancelled) {
        await reader.cancel().catch(() => undefined);
        break;
      }
      const { done, value } = await reader.read();
      if (done) break;
      this.send(value);
    }
    this.worker.postMessage({ t: "end" });
    return this.ready;
  }

  /** A tile's MVT bytes (empty when no feature reaches it, or the file failed). */
  async tile(z: number, x: number, y: number, signal?: AbortSignal): Promise<{ data: ArrayBuffer }> {
    try {
      await this.ready;
    } catch {
      return EMPTY();
    }
    if (this.failure || signal?.aborted) return EMPTY();
    const id = this.nextRequest++;
    const onAbort = () => {
      this.worker.postMessage({ t: "cancel", id });
      this.answer(id, null);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    const buf = (await new Promise((resolve) => {
      this.waiting.set(id, resolve as (value: unknown) => void);
      this.worker.postMessage({ t: "tile", id, z, x, y });
    })) as ArrayBuffer | null;
    signal?.removeEventListener("abort", onAbort);
    return { data: buf ?? new ArrayBuffer(0) };
  }

  /**
   * The rows computed `classify` breaks read: one feature per feature of
   * the file, in its order, holding only the named properties. Never
   * settles once the worker has stopped ({@link crash}, ml-yor8): the file
   * is read on the main thread instead, and classify computes from that.
   */
  rows(fields: readonly string[]): Promise<{ type: "FeatureCollection"; features: unknown[] }> {
    return this.readRows(fields).catch((error: unknown) => (this.crash ? new Promise<never>(() => undefined) : Promise.reject(error)));
  }

  private async readRows(fields: readonly string[]): Promise<{ type: "FeatureCollection"; features: unknown[] }> {
    await this.ready;
    if (this.failure) throw this.failure;
    const id = this.nextRequest++;
    const columns = (await new Promise((resolve) => {
      this.waiting.set(id, resolve as (value: unknown) => void);
      this.worker.postMessage({ t: "columns", id, fields: [...fields] });
    })) as Record<string, unknown[]> | null;
    if (!columns) throw this.failure;
    const length = columns[fields[0]!]?.length ?? 0;
    const features = new Array(length);
    for (let i = 0; i < length; i++) {
      const properties: Record<string, unknown> = {};
      for (const field of fields) properties[field] = columns[field]?.[i];
      features[i] = { type: "Feature", properties, geometry: null };
    }
    return { type: "FeatureCollection", features };
  }

  /**
   * Which of the named properties hold, in some feature, an object or an
   * array (`nested`) or null (`nulls`): what a vector tile can't hold as a
   * `geojson` source does (see geojson-tiler-core). Empty when the file
   * failed.
   */
  async kinds(fields: readonly string[]): Promise<Record<string, { nested: boolean; nulls: boolean }>> {
    try {
      await this.ready;
    } catch {
      return {};
    }
    if (this.failure) return {};
    const id = this.nextRequest++;
    const kinds = await new Promise((resolve) => {
      this.waiting.set(id, resolve as (value: unknown) => void);
      this.worker.postMessage({ t: "kinds", id, fields: [...fields] });
    });
    return (kinds as Record<string, { nested: boolean; nulls: boolean }> | null) ?? {};
  }

  /**
   * The author hints for `layers` over this file (see geojson-tiler-layers):
   * where one reads a property the file holds nested values or nulls in.
   */
  hints(sourceId: string, layers: readonly StyleLayer[]): Promise<ReadHint[]> {
    return readHints(sourceId, layers, (fields) => this.kinds(fields));
  }

  /**
   * The words for {@link crash} (ml-yor8): the console's notice that the
   * file is read on the page instead, and the data error for a file too
   * large to be (500 MB or more).
   */
  stopped(sourceId: string, url: string): { notice: string; tooLarge: Error } {
    const why = this.crash?.message || "the tiler worker stopped";
    return {
      notice: `[maplibre-yaml] Source "${sourceId}": the worker tiling ${url} stopped (${why}), so the file is read on the page instead, as a small one is.`,
      tooLarge: new Error(`GeoJSON from ${url} is too large to read on the page (500 MB or more), and the worker that was tiling it stopped: ${why}`),
    };
  }

  /** Stop: the worker ends, its tiles are empty from now on. */
  dispose(): void {
    this.cancelled = true;
    files.delete(this.id);
    this.worker.terminate();
    this.fail(new TilerError("worker", "disposed"));
  }

  private send(chunk: Uint8Array): void {
    this.bytes += chunk.byteLength;
    const buf =
      chunk.byteOffset === 0 && chunk.byteLength === chunk.buffer.byteLength ? chunk.buffer : chunk.slice().buffer;
    this.worker.postMessage({ t: "chunk", buf }, [buf as ArrayBuffer]);
  }

  private answer(id: number, value: unknown): void {
    const resolve = this.waiting.get(id);
    this.waiting.delete(id);
    resolve?.(value);
  }

  private fail(error: unknown): void {
    if (this.failure) return;
    this.failure = error;
    if (!this.cancelled && error instanceof TilerError && (error.code === "worker" || error.code === "internal")) this.settleCrashed((this.crash = error));
    this.settleReady.reject(error);
    for (const id of [...this.waiting.keys()]) this.answer(id, null);
  }
}

/**
 * Start a tiler worker, its tiles served on `addProtocol`'s module
 * ({@link serveTiles}); `null` when this page doesn't run `blob:` workers
 * (a Content Security Policy without `blob:` in `worker-src` refuses them,
 * often silently: the worker must answer within {@link HELLO_MS}).
 */
export function openTiler(addProtocol: AddProtocol): Promise<TiledFile | null> {
  serveTiles(addProtocol);
  return new Promise((resolve) => {
    let href: string | undefined;
    let worker: Worker | undefined;
    const done = (ok: boolean) => {
      clearTimeout(timer);
      if (href) URL.revokeObjectURL(href);
      if (!ok) worker?.terminate();
      resolve(ok && worker ? new TiledFile(worker) : null);
    };
    const timer = setTimeout(() => done(false), HELLO_MS);
    try {
      href = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: "text/javascript" }));
      worker = new Worker(href, { name: "maplibre-yaml geojson tiler" });
      worker.onmessage = ({ data }: MessageEvent) => {
        if ((data as { t?: unknown })?.t === "hello") done(true);
      };
      worker.onerror = (event) => {
        event.preventDefault?.();
        done(false);
      };
    } catch {
      done(false);
    }
  });
}

/**
 * Register `mlym-geojson://` on a maplibre-gl module, once: each request is
 * answered by the file its URL names, an unknown file with an empty tile.
 */
export function serveTiles(addProtocol: AddProtocol): void {
  if (registered.has(addProtocol)) return;
  registered.add(addProtocol);
  addProtocol(PROTOCOL, (params, abortController) => {
    const m = /^mlym-geojson:\/\/([^/]+)\/(\d+)\/(\d+)\/(\d+)/.exec(params.url);
    const file = m ? files.get(m[1]!) : undefined;
    if (!file) return Promise.resolve(EMPTY());
    return file.tile(Number(m![2]), Number(m![3]), Number(m![4]), abortController?.signal);
  });
}
