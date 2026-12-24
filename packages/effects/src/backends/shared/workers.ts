/**
 * @file A small, shared, ref-counted pool of mesh workers
 * @module @maplibre-yaml/effects/backends/shared
 *
 * @description
 * Every effect attachment on a page — extrusions and fills alike — shares
 * one pool (two module workers) running one script, `mesh-worker.js`
 * (`extrusions-worker.js` is the same file under its pre-U10 name), which
 * dispatches on each request's `kind` (KTD14: the style-spec evaluator
 * dominates the worker's size, so one worker, not one per backend). The
 * last detach terminates it. Builds are fire-and-forget promises — the
 * render loop only ever reads finished results — so a terminated pool
 * resolves its pending builds as "nothing" rather than leaving them
 * dangling.
 *
 * Every reply echoes its request's `kind` (absent for an extrusion). A
 * reply that doesn't — a self-hosted worker file from before U10, which
 * builds every request as an extrusion — rejects that build with a
 * {@link WorkerUnavailableError} naming the file, so a fill effect declares
 * absence instead of drawing an extrusion mesh as a fill.
 */

/** What every build request carries: the tile's bytes (transferred), and which builder runs. */
export interface MeshRequest {
  raw: ArrayBuffer | Uint8Array;
  /** The builder: absent = an extrusion mesh (the pre-U10 protocol), `"fill"` = a fill mesh. */
  kind?: "fill" | "line";
}

export interface BuildResult<Out = unknown> {
  mesh: Out | null;
  ms: number;
}

/** Thrown into pending builds when the worker script itself failed to load. */
export class WorkerUnavailableError extends Error {}

type Waiter = { resolve: (r: BuildResult<unknown>) => void; reject: (e: Error) => void; kind: string | undefined };

/** `In`/`Out` only type a caller's builds; at runtime there is one pool for every backend. */
export class MeshWorkerPool<In extends MeshRequest = MeshRequest, Out = unknown> {
  private readonly workers: Worker[] = [];
  private next = 0;
  private seq = 0;
  private readonly waiting = new Map<number, Waiter>();
  /** Set once a worker failed to start (bad URL, CSP, no module workers). */
  failure: Error | null = null;

  constructor(url: string | URL | undefined, size = 2) {
    for (let i = 0; i < size; i++) {
      // The literal `new Worker(new URL(..., import.meta.url))` form is what
      // bundlers (Vite, webpack 5) recognise and emit the worker for.
      const w =
        url === undefined
          ? new Worker(new URL("./mesh-worker.js", import.meta.url), { type: "module" })
          : new Worker(url, { type: "module" });
      w.onmessage = (e: MessageEvent<{ id: number; kind?: string; mesh?: unknown; ms?: number; error?: string }>) => {
        const p = this.waiting.get(e.data.id);
        this.waiting.delete(e.data.id);
        if (!p) return;
        if ((e.data.kind ?? undefined) !== p.kind) {
          p.reject(
            new WorkerUnavailableError(
              `the mesh worker (${String(url ?? "mesh-worker.js beside the effects bundle")}) does not build ${p.kind} meshes — ` +
                "a copy from an older @maplibre-yaml/effects; serve this version's mesh-worker.js"
            )
          );
        } else if (e.data.error !== undefined) p.reject(new Error(e.data.error));
        else p.resolve({ mesh: e.data.mesh ?? null, ms: e.data.ms ?? 0 });
      };
      w.onerror = (e) => {
        e.preventDefault?.();
        this.failure = new WorkerUnavailableError(
          `the mesh worker failed to load (${e.message || "script error"}) from ${String(url ?? "mesh-worker.js beside the effects bundle")}`
        );
        for (const p of this.waiting.values()) p.reject(this.failure);
        this.waiting.clear();
      };
      this.workers.push(w);
    }
  }

  build(input: In): Promise<BuildResult<Out>> {
    if (this.failure) return Promise.reject(this.failure);
    const id = ++this.seq;
    const w = this.workers[this.next++ % this.workers.length]!;
    return new Promise<BuildResult<Out>>((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as Waiter["resolve"], reject, kind: input.kind });
      const transfer = input.raw instanceof ArrayBuffer ? [input.raw] : [];
      w.postMessage({ id, ...input }, transfer);
    });
  }

  terminate(): void {
    for (const w of this.workers) w.terminate();
    for (const p of this.waiting.values()) p.resolve({ mesh: null, ms: 0 });
    this.waiting.clear();
  }
}

type AnyPool = MeshWorkerPool<MeshRequest, unknown>;

let shared: { pool: AnyPool; url: string; refs: number } | null = null;

/** Acquire the shared pool (created on first use), typed for the caller's builds. */
export function acquirePool<In extends MeshRequest = MeshRequest, Out = unknown>(
  url: string | URL | undefined
): MeshWorkerPool<In, Out> {
  const key = String(url ?? "default");
  if (shared && shared.url === key && !shared.pool.failure) {
    shared.refs++;
    return shared.pool as unknown as MeshWorkerPool<In, Out>;
  }
  const pool: AnyPool = new MeshWorkerPool(url);
  if (!shared || shared.refs === 0) shared = { pool, url: key, refs: 1 };
  return pool as unknown as MeshWorkerPool<In, Out>;
}

/** Release a pool; the last release terminates it. */
export function releasePool<In extends MeshRequest, Out>(pool: MeshWorkerPool<In, Out>): void {
  const p = pool as unknown as AnyPool;
  if (shared && shared.pool === p) {
    shared.refs--;
    if (shared.refs <= 0) {
      p.terminate();
      shared = null;
    }
    return;
  }
  p.terminate();
}
