/**
 * @file Decoding FlatGeobuf and GeoParquet off the page: the decode worker's two halves (ml-37r.18 U4)
 * @module @maplibre-yaml/core/formats/lib/decode-worker
 *
 * @description
 * Turning a FlatGeobuf or GeoParquet file into features is the expensive
 * part of reading one: on the PLUTO parcels read by view it was 8.9 s of
 * long tasks in a 7 s pan, at 26 fps. This module moves that decode into a
 * dedicated module worker, with the reader chunk's own code, so the page
 * keeps drawing while a view is read (the U0 bench: −91% long tasks in the
 * pan, 55 fps).
 *
 * **What runs where** (the plan's KTD6–KTD10):
 *
 * - **The worker is the reader chunk itself** (KTD6): a two-line module,
 *   from a `blob:` URL, imports the chunk the page already downloaded (by
 *   its own `import.meta.url`, so the browser's cache answers) and calls its
 *   `serveDecodeWorker`. No new file ships, nothing reaches the entry.
 *   That is the CDN build, whose chunks are self-contained. **The npm
 *   build** (ml-xe2c) can't do that: a bundler rebundles the reader into a
 *   lazy chunk of the app that imports the app's own chunks — under Vite,
 *   the entry with its modulepreload polyfill, which throws on `document`
 *   in a worker (and webpack 5 rewrites `import.meta.url` to a `file:`
 *   URL). There the worker imports the CDN build's copy of the reader
 *   instead (`dist/chunks/<reader>.js`, which the package ships anyway),
 *   named by `new URL("../chunks/<reader>.js", import.meta.url)` — the
 *   form Vite, Rollup, webpack 5 and Parcel emit as an asset and rewrite.
 *   (Not `new Worker(new URL(…))`: bundled that way the reader's own
 *   dynamic imports break Vite's default `iife` worker format.) When that
 *   copy doesn't load (Vite's dev server, whose pre-bundled dependencies the
 *   asset URL misses) the worker tries the chunk itself, as on the CDN. A
 *   build-time switch, `__MAPLIBRE_YAML_NPM__`, adds the copy; see
 *   {@link WorkerStart}.
 * - **Requests stay on the page** (KTD7): every byte is fetched by the main
 *   thread, as before — a GeoParquet read asks for its ranges through the
 *   page's range reader (an `AsyncBuffer` whose `slice` is a message), a
 *   FlatGeobuf read by view through a `fetch` the worker forwards, and a
 *   whole FlatGeobuf file is handed over as its response stream (or, where
 *   a stream can't be transferred, as one buffer). Bodies are transferred,
 *   not copied. The worker posts back the FeatureCollection.
 * - **Only the plain case moves** (KTD8): a file in longitude/latitude, read
 *   with ranges, with no brotli. A projected file, a host without ranges, a
 *   brotli file — and anything the worker finds unusual — is read on the
 *   page exactly as before.
 * - **A newer view supersedes an older one** (KTD9): the reader's
 *   `isCurrent()` is asked whenever the worker needs something from the
 *   page; a read no longer current is cancelled in the worker and resolves
 *   `null`, as on the page.
 * - **One worker per reader chunk** (KTD10), shared by every map on the
 *   page, started on the first read that can use it.
 *
 * **When there is no worker** the read happens on the page, as before, with
 * no notice on the map. With no `Worker` at all (Node, `mlym emit`, the
 * unit tests) that is quiet; otherwise one console warning per reader says
 * why — a reader not loaded from http(s) (a bundler that rewrote
 * `import.meta.url`, or did not emit the npm build's `new URL` asset), a
 * Content Security Policy without `blob:` in `worker-src`, a worker that
 * fails to load the reader, or no answer within {@link HANDSHAKE_MS} — so
 * a bundler or a deployment never takes the worker away silently.
 *
 * Errors read the same either way: the worker posts what the library threw
 * (its name and message, an HTTP status), or the page's own error when a
 * request failed, and the reader classifies it as it always has.
 *
 * A test hook, `globalThis.__MAPLIBRE_YAML_DECODE_WORKER__` (not an
 * authoring option): `false` reads on the page; `"channel"` runs the worker
 * half on the page's thread over a `MessageChannel` (the unit tests'
 * parity runs).
 */

// The host the page half writes its one console warning through (reader U5: no words, no brand here).
import { host } from "./cloud-reader";

/** Something messages go through: a `Worker`, the worker's own scope, or a `MessagePort`. */
export interface PortLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent) => void) | null;
}

/** What a job's handler, in the worker, can ask of the page. */
export interface JobContext {
  /** False once the page cancelled the job (a newer view, a destroyed map). */
  isCurrent(): boolean;
  /** Ask the page for something (`slice`: a GeoParquet range); rejects with the page's error. */
  io<T>(op: string, args: unknown[]): Promise<T>;
  /** Tell the page something mid-job (`header`: a FlatGeobuf header). */
  emit(name: string, data: unknown): void;
}

/** A job, in the worker: its arguments to the features (or `null` once cancelled). */
export type JobHandler = (args: never, context: JobContext) => Promise<unknown>;

/** How long a new worker may take to say it loaded the chunk before the page reads on its own. */
export const HANDSHAKE_MS = 3000;

/** The name every decode worker carries (DevTools' threads; the browser checks look for it). */
export const DECODE_WORKER_NAME = "maplibre-yaml decode";

/** The name a handler throws when the job is better done on the page (a projected header). */
const NEEDS_INLINE = "MaplibreYamlNeedsInline";

/** A handler's "do this one on the page" (the page's read then says what is wrong, or reads it). */
export function needsInline(): Error {
  return Object.assign(new Error("read on the page"), { name: NEEDS_INLINE });
}

/** An error as it crosses: its name, message and the HTTP shape's status and URL. */
interface WireError {
  name: string;
  message: string;
  status?: number;
  url?: string;
}

function toWire(error: unknown): WireError {
  const e = error as { name?: unknown; message?: unknown; status?: unknown; url?: unknown } | null;
  return {
    name: typeof e?.name === "string" ? e.name : "Error",
    message: String(e?.message ?? error),
    ...(typeof e?.status === "number" ? { status: e.status } : {}),
    ...(typeof e?.url === "string" ? { url: e.url } : {}),
  };
}

function fromWire(wire: WireError): Error {
  const error = new Error(wire.message);
  error.name = wire.name;
  if (wire.status !== undefined) Object.assign(error, { status: wire.status, url: wire.url });
  return error;
}

/** An abort, as the readers recognize one (`isAbortError`). */
function aborted(): Error {
  return Object.assign(new Error("The read was superseded (aborted)"), { name: "AbortError" });
}

/** The messages, both ways. */
type Message =
  | { t: "ready" }
  | { t: "job"; id: number; kind: string; args: unknown }
  | { t: "cancel"; id: number }
  | { t: "io"; job?: number; req: number; op: string; args: unknown[] }
  | { t: "io-res"; req: number; value?: unknown; error?: WireError }
  | { t: "event"; id: number; name: string; data: unknown }
  | { t: "part"; id: number; features: unknown[] }
  | { t: "done"; id: number; value: unknown }
  | { t: "fail"; id: number; error: WireError };

// ---------------------------------------------------------------------------
// The worker's half
// ---------------------------------------------------------------------------

/**
 * Features per message when a job's result goes back to the page: the page
 * copies each message's features in a task of its own (the structured
 * clone), so one large view isn't one long task. About 20–30 ms each for
 * parcel polygons on a desktop.
 */
export const FEATURES_PER_PART = 4000;

/**
 * Post a job's result: a FeatureCollection's features in parts of
 * {@link FEATURES_PER_PART}, then the collection with the rest.
 */
function postResult(port: PortLike, id: number, value: unknown): void {
  const features = (value as { features?: unknown } | null)?.features;
  if (!Array.isArray(features) || features.length <= FEATURES_PER_PART) {
    port.postMessage({ t: "done", id, value } satisfies Message);
    return;
  }
  let at = 0;
  for (; at + FEATURES_PER_PART < features.length; at += FEATURES_PER_PART) {
    port.postMessage({ t: "part", id, features: features.slice(at, at + FEATURES_PER_PART) } satisfies Message);
  }
  port.postMessage({ t: "done", id, value: { ...(value as object), features: features.slice(at) } } satisfies Message);
}

/** Statuses a `Response` can't carry a body with. */
const NULL_BODY = new Set([101, 204, 205, 304]);

/**
 * Serve jobs on `port`: in the worker, `port` is the worker's own scope.
 *
 * @param handlers - The jobs this chunk does, by kind.
 * @param scope - Where to install the forwarding `fetch` (the worker's own
 *   scope, so a library's requests go out from the page); omitted on the
 *   page's own thread (the `"channel"` hook), where `fetch` already is the
 *   page's.
 */
export function serve(
  port: PortLike,
  handlers: Readonly<Record<string, JobHandler>>,
  scope?: { fetch: typeof fetch }
): void {
  const cancelled = new Map<number, boolean>();
  const waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  let nextReq = 0;
  const io = <T>(job: number | undefined, op: string, args: unknown[]) =>
    new Promise<T>((resolve, reject) => {
      const req = ++nextReq;
      waiting.set(req, { resolve: resolve as (value: unknown) => void, reject });
      port.postMessage({ t: "io", ...(job !== undefined ? { job } : {}), req, op, args } satisfies Message);
    });

  if (scope) {
    // A library's own request (FlatGeobuf's range reads) goes out from the
    // page: the same origin, cookies, service worker and request log.
    scope.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const headers = [...new Headers(init?.headers ?? (typeof input === "object" && "headers" in input ? input.headers : undefined))];
      const reply = await io<{ status: number; statusText: string; headers: [string, string][]; body: ArrayBuffer }>(
        undefined,
        "fetch",
        [url, headers]
      );
      return new Response(NULL_BODY.has(reply.status) ? null : reply.body, {
        status: reply.status,
        statusText: reply.statusText,
        headers: reply.headers,
      });
    };
  }

  port.onmessage = (event: MessageEvent) => {
    const message = event.data as Message;
    if (message.t === "io-res") {
      const pending = waiting.get(message.req);
      waiting.delete(message.req);
      if (message.error) pending?.reject(fromWire(message.error));
      else pending?.resolve(message.value);
    } else if (message.t === "cancel") {
      if (cancelled.has(message.id)) cancelled.set(message.id, true);
    } else if (message.t === "job") {
      const { id } = message;
      cancelled.set(id, false);
      const context: JobContext = {
        isCurrent: () => cancelled.get(id) === false,
        io: (op, args) => io(id, op, args),
        emit: (name, data) => port.postMessage({ t: "event", id, name, data } satisfies Message),
      };
      const handler = handlers[message.kind];
      Promise.resolve()
        .then(() => {
          if (!handler) throw new Error(`no decode job "${message.kind}"`);
          return handler(message.args as never, context);
        })
        .then(
          (value) => postResult(port, id, context.isCurrent() ? value : null),
          (error: unknown) => port.postMessage({ t: "fail", id, error: toWire(error) } satisfies Message)
        )
        .finally(() => cancelled.delete(id));
    }
  };
  port.postMessage({ t: "ready" } satisfies Message);
}

// ---------------------------------------------------------------------------
// The page's half
// ---------------------------------------------------------------------------

/** How a job ended: its value, superseded (`null` to the reader), or "read it on the page". */
export type Outcome<T> = { kind: "done"; value: T } | { kind: "superseded" } | { kind: "inline" };

/** What the page does for a job while it runs. */
export interface JobHooks {
  /** Whether the read is still wanted (asked whenever the worker needs the page). */
  isCurrent(): boolean;
  /** Answer the worker's `io` (a GeoParquet range): the value, and what of it to transfer. */
  io?(op: string, args: unknown[]): Promise<{ value: unknown; transfer?: Transferable[] }>;
  /** The worker's mid-job news (a FlatGeobuf header); a throw fails the job with it. */
  onEvent?(name: string, data: unknown): void;
}

/** A job in flight, on the page. */
export interface RunningJob<T> {
  outcome: Promise<Outcome<T>>;
  /** End the job now with `error` (the page's own guard tripped). */
  fail(error: unknown): void;
  /** End the job now as superseded. */
  supersede(): void;
}

interface Job {
  hooks: JobHooks;
  /** The result's features that came ahead of it ({@link postResult}). */
  parts: unknown[][];
  settle(outcome: Outcome<unknown> | { kind: "error"; error: unknown }): void;
  /** The page's error from answering an `io`: the cause, whatever the worker made of it. */
  ioError?: unknown;
}

/** The page's end of one decode worker. */
export class DecodeClient {
  private readonly jobs = new Map<number, Job>();
  private nextId = 0;

  /**
   * A task of its own for handing over a result: receiving the features
   * (the structured clone's copy) is one task, the reader's `setData` with
   * them (MapLibre's own copy to its worker) the next, rather than both in
   * one long task. A `MessageChannel`, not a timer: no clamping, and test
   * suites' fake timers don't hold it.
   */
  private readonly next = new MessageChannel();
  private readonly queued: (() => void)[] = [];

  constructor(private readonly port: PortLike) {
    port.onmessage = (event: MessageEvent) => this.receive(event.data as Message);
    (this.next.port1 as { unref?: () => void }).unref?.();
    (this.next.port2 as { unref?: () => void }).unref?.();
    this.next.port1.onmessage = () => this.queued.shift()?.();
  }

  /** Run `task` in a task of its own, after this one. */
  private later(task: () => void): void {
    this.queued.push(task);
    this.next.port2.postMessage(null);
  }

  /**
   * Start a job. Throws synchronously when `transfer` can't be transferred
   * (a `ReadableStream` in a browser that can't): nothing was started.
   */
  run<T>(kind: string, args: unknown, transfer: Transferable[], hooks: JobHooks): RunningJob<T> {
    const id = ++this.nextId;
    let settle!: Job["settle"];
    const outcome = new Promise<Outcome<T>>((resolve, reject) => {
      settle = (result) => {
        if (!this.jobs.has(id)) return;
        this.jobs.delete(id);
        if (result.kind === "error") reject(result.error);
        else resolve(result as Outcome<T>);
      };
    });
    const job: Job = { hooks, settle, parts: [] };
    this.jobs.set(id, job);
    try {
      this.port.postMessage({ t: "job", id, kind, args } satisfies Message, transfer);
    } catch (error) {
      this.jobs.delete(id);
      throw error;
    }
    decodeWorkerStats.jobs++;
    return {
      outcome,
      fail: (error) => {
        if (!this.jobs.has(id)) return;
        this.cancel(id);
        settle({ kind: "error", error });
      },
      supersede: () => {
        if (!this.jobs.has(id)) return;
        this.cancel(id);
        settle({ kind: "superseded" });
      },
    };
  }

  /** The worker died (or never really started): every job in flight is the page's again. */
  die(): void {
    for (const job of [...this.jobs.values()]) job.settle({ kind: "inline" });
  }

  private cancel(id: number): void {
    this.port.postMessage({ t: "cancel", id } satisfies Message);
  }

  /** Whether a job is still wanted; a job that isn't is cancelled and resolved as superseded. */
  private current(id: number, job: Job): boolean {
    let current: boolean;
    try {
      current = job.hooks.isCurrent();
    } catch {
      current = false;
    }
    if (!current) {
      this.cancel(id);
      job.settle({ kind: "superseded" });
    }
    return current;
  }

  private receive(message: Message): void {
    if (message.t === "io") {
      void this.answer(message);
      return;
    }
    if (message.t !== "event" && message.t !== "part" && message.t !== "done" && message.t !== "fail") return;
    const job = this.jobs.get(message.id);
    if (!job) return;
    if (message.t === "part") {
      job.parts.push(message.features);
      return;
    }
    if (message.t === "event") {
      if (!this.current(message.id, job)) return;
      try {
        job.hooks.onEvent?.(message.name, message.data);
      } catch (error) {
        this.cancel(message.id);
        job.settle({ kind: "error", error });
      }
    } else if (message.t === "done") {
      const { id, value } = message;
      this.later(() => {
        if (value === null || !this.current(id, job)) job.settle({ kind: "superseded" });
        else if (job.parts.length === 0) job.settle({ kind: "done", value });
        else {
          const rest = (value as { features: unknown[] }).features;
          job.settle({ kind: "done", value: { ...(value as object), features: job.parts.flat().concat(rest) } });
        }
      });
    } else if (job.ioError !== undefined) {
      job.settle({ kind: "error", error: job.ioError });
    } else if (message.error.name === NEEDS_INLINE) {
      job.settle({ kind: "inline" });
    } else if (!this.current(message.id, job)) {
      // Superseded mid-read: whatever the worker made of the cancel.
    } else {
      job.settle({ kind: "error", error: fromWire(message.error) });
    }
  }

  private async answer(message: Extract<Message, { t: "io" }>): Promise<void> {
    const reply = (value: unknown, transfer: Transferable[] = []) =>
      this.port.postMessage({ t: "io-res", req: message.req, value } satisfies Message, transfer);
    const refuse = (error: unknown) =>
      this.port.postMessage({ t: "io-res", req: message.req, error: toWire(error) } satisfies Message);
    if (message.op === "fetch") {
      // A library's own request, not tied to a job: a good moment to notice
      // superseded reads (a pan's earlier views) and cancel them.
      for (const [id, job] of [...this.jobs]) this.current(id, job);
      try {
        const [url, headers] = message.args as [string, [string, string][]];
        const response = await fetch(url, { headers });
        const body = await response.arrayBuffer();
        reply({ status: response.status, statusText: response.statusText, headers: [...response.headers], body }, [body]);
      } catch (error) {
        refuse(error);
      }
      return;
    }
    const job = message.job === undefined ? undefined : this.jobs.get(message.job);
    if (!job || !this.current(message.job!, job) || !job.hooks.io) {
      refuse(aborted());
      return;
    }
    try {
      const { value, transfer } = await job.hooks.io(message.op, message.args);
      reply(value, transfer);
    } catch (error) {
      job.ioError ??= error;
      refuse(error);
    }
  }
}

/** How many jobs went to a decode worker on this page (browser checks and the parity tests read it). */
export const decodeWorkerStats = { jobs: 0 };

/** The test hook (see the module's description). */
function hook(): unknown {
  return (globalThis as { __MAPLIBRE_YAML_DECODE_WORKER__?: unknown }).__MAPLIBRE_YAML_DECODE_WORKER__;
}

/** One worker per reader chunk (KTD10), by the chunk's URL; `undefined` when it couldn't start. */
const clients = new Map<string, Promise<DecodeClient | undefined>>();

/** The chunks that can't start one here at all (their warning given). */
const cannotStart = new Set<string>();


/** How a reader chunk's worker gets the reader, and what a console warning calls it. */
export interface WorkerStart {
  /** The format, as the warning names it (`"FlatGeobuf"`). */
  format: string;
  /**
   * The npm build's reader for the worker: the URL of the CDN build's
   * self-contained chunk, `new URL("../chunks/<reader>.js", import.meta.url)`
   * — the form a bundler (Vite, Rollup, webpack 5, Parcel) emits as an asset
   * and rewrites to its URL. Tried first; the chunk itself (`chunkUrl`) is
   * the second try (Vite's dev server, whose pre-bundled dependencies the
   * asset URL misses, serves a chunk a worker can import). Absent in the
   * CDN build: there the worker imports the chunk the page loaded (KTD6).
   */
  chunk?: () => string;
}

/**
 * The decode worker for the reader chunk at `chunkUrl` — started on first
 * use — or `undefined`, synchronously, when this page reads on its own
 * thread (no workers here, the hook says so, or one failed before).
 *
 * @param chunkUrl - The chunk's own `import.meta.url`.
 * @param serveHere - The chunk's `serveDecodeWorker`, for the `"channel"` hook.
 * @param how - The reader's name (for the warning) and, in the npm build, the chunk the worker imports.
 */
export function decodeWorker(
  chunkUrl: string,
  serveHere: (port: PortLike) => void,
  how: WorkerStart = { format: "These" }
): Promise<DecodeClient | undefined> | undefined {
  const mode = hook();
  if (mode === false) return undefined;
  const key = mode === "channel" ? `channel:${chunkUrl}` : chunkUrl;
  let client = clients.get(key);
  if (!client) {
    if (mode === "channel") {
      const channel = new MessageChannel();
      for (const port of [channel.port1, channel.port2]) (port as { unref?: () => void }).unref?.();
      serveHere(channel.port2 as unknown as PortLike);
      client = Promise.resolve(new DecodeClient(channel.port1 as unknown as PortLike));
    } else {
      // No workers at all (Node, `mlym emit`, the unit tests): quietly the page's.
      if (typeof Worker !== "function") return undefined;
      const { readers, cannot } = readersFor(chunkUrl, how);
      if (readers.length === 0) {
        if (!cannotStart.has(key)) readsOnThePage(how.format, cannot);
        cannotStart.add(key);
        return undefined;
      }
      client = startWorker(key, readers, how.format);
    }
    clients.set(key, client);
  }
  return client;
}

function messageOf(error: unknown): string {
  return String((error as { message?: unknown } | null)?.message ?? error);
}

/**
 * The URLs a `blob:` module here could import the reader from, in the order
 * to try them — the npm build's copy, then the chunk itself — and, when
 * there are none, why.
 */
function readersFor(chunkUrl: string, how: WorkerStart): { readers: string[]; cannot: string } {
  if (typeof Blob !== "function" || typeof URL?.createObjectURL !== "function") {
    return { readers: [], cannot: "this browser has no blob: URLs" };
  }
  let copy: string | undefined;
  try {
    copy = how.chunk?.();
  } catch {
    // No URL for the copy here: the chunk itself is the only try.
  }
  const readers = [...new Set([copy, chunkUrl])].filter((url): url is string => !!url && /^https?:/i.test(url));
  return {
    readers,
    cannot:
      `its code runs from ${JSON.stringify(chunkUrl.slice(0, 100))}, not an http(s) URL a worker can import ` +
      "(a bundler rewrote import.meta.url)",
  };
}

/**
 * The one console warning a reader chunk gives when its files are decoded
 * on the page after all: what that costs and why — so a bundler, a policy
 * or a broken deployment never takes the worker away silently.
 */
function readsOnThePage(format: string, why: string): void {
  host().log("warn", host().describe({ code: "decoded-on-page", format, why }));
}

/**
 * Start the worker and wait for it to say it loaded the reader: a `blob:`
 * module that imports the reader's chunk by URL — the chunk the page loaded
 * (the browser's cache answers), or in the npm build first the CDN build's
 * copy — and serves. Each of `readers` is tried in turn; resolves
 * `undefined` — the page reads on its own, after one console warning —
 * when the page refuses `blob:` workers (an exception, an `error` event or
 * a CSP violation report), or no reader loads in one (an `error` event, or
 * no answer within {@link HANDSHAKE_MS}).
 */
function startWorker(key: string, readers: string[], format: string): Promise<DecodeClient | undefined> {
  return new Promise((resolve) => {
    let href: string | undefined;
    let worker: Worker | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let client: DecodeClient | undefined;
    let next = 0;
    let warned = false;
    const misses: string[] = [];
    const onViolation = (event: Event) => {
      const e = event as SecurityPolicyViolationEvent;
      if (/^worker-src|^script-src/.test(e.effectiveDirective ?? "") && /^blob/.test(e.blockedURI ?? "")) {
        failed(`the page's Content-Security-Policy refuses blob: workers (${e.effectiveDirective})`);
      }
    };
    const cleanUp = () => {
      clearTimeout(timer);
      if (href) URL.revokeObjectURL(href);
      href = undefined;
      worker?.terminate();
    };
    const failed = (why: string) => {
      cleanUp();
      if (typeof document !== "undefined") document.removeEventListener("securitypolicyviolation", onViolation);
      if (!warned) readsOnThePage(format, why);
      warned = true;
      if (client) client.die();
      else resolve(undefined);
    };
    /** This try didn't load its reader: the next one, or the warning. */
    const missed = (reader: string, why: string) => {
      misses.push(`${reader} (${why})`);
      if (next < readers.length) attempt();
      else failed(`the worker could not load the reader from ${misses.join(", nor from ")}`);
    };
    const attempt = () => {
      cleanUp();
      const reader = readers[next++]!;
      try {
        const source = `import { serveDecodeWorker } from ${JSON.stringify(reader)};\n` + "serveDecodeWorker(self, self);\n";
        href = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
        worker = new Worker(href, { type: "module", name: DECODE_WORKER_NAME });
      } catch (error) {
        failed(`the browser would not start it (${messageOf(error)})`);
        return;
      }
      const started = worker;
      timer = setTimeout(() => missed(reader, `no answer within ${HANDSHAKE_MS / 1000} s`), HANDSHAKE_MS);
      started.onerror = (event) => {
        event.preventDefault?.();
        missed(reader, "it failed to load or threw");
      };
      started.onmessageerror = () => failed("a message from the worker could not be read");
      started.onmessage = (event) => {
        if ((event.data as Message | null)?.t !== "ready") return;
        clearTimeout(timer);
        if (href) URL.revokeObjectURL(href);
        href = undefined;
        if (typeof document !== "undefined") document.removeEventListener("securitypolicyviolation", onViolation);
        client = new DecodeClient(started as unknown as PortLike);
        // A later failure (the worker ran out of memory): the reads in
        // flight, and every later one, are the page's.
        started.onerror = (e) => {
          e.preventDefault?.();
          failed("the worker stopped (out of memory?)");
          clients.set(key, Promise.resolve(undefined));
        };
        resolve(client);
      };
    };
    if (typeof document !== "undefined") document.addEventListener("securitypolicyviolation", onViolation);
    attempt();
  });
}
