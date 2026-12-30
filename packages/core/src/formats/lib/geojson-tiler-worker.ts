/**
 * @file The tiler worker's messages (ml-37r.18 U10)
 * @module @maplibre-yaml/core/formats/lib/geojson-tiler-worker
 *
 * @description
 * The entry of the worker the `geojson-tiler` chunk starts. The build
 * bundles it (with geojson-vt, vt-pbf and pbf) into one script and inlines
 * it in the chunk as a string, started from a `blob:` URL — no file of its
 * own, as the COG reader's decoders are started — so a page that serves
 * `dist/` serves it. The work itself is {@link TilerCore}.
 *
 * In:  `{ t: "init", options }`, then `{ t: "chunk", buf }`… (transferred),
 *      `{ t: "end" }`; then `{ t: "tile", id, z, x, y }`, `{ t: "cancel", id }`,
 *      `{ t: "columns", id, fields }`, `{ t: "kinds", id, fields }`.
 * Out: `{ t: "hello" }` once started; `{ t: "ready", count, bbox }` or
 *      `{ t: "error", code, message }`; `{ t: "tile", id, buf }` (`buf` null:
 *      an empty tile), `{ t: "columns", id, columns }`, `{ t: "kinds", id, kinds }`.
 *
 * Tiles are cut one per task, so a `cancel` (MapLibre aborted the request:
 * the map moved on) that arrives while tiles queue drops its tile unbuilt.
 */

import { TilerCore, type TilerOptions } from "./geojson-tiler-core";

interface Scope {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((event: { data: Message }) => void) | null;
}

type Message =
  | { t: "init"; options: TilerOptions }
  | { t: "chunk"; buf: ArrayBuffer }
  | { t: "end" }
  | { t: "tile"; id: number; z: number; x: number; y: number }
  | { t: "cancel"; id: number }
  | { t: "columns"; id: number; fields: string[] }
  | { t: "kinds"; id: number; fields: string[] };

const scope = self as unknown as Scope;
let core: TilerCore | null = null;
let failed = false;
const queue = new Map<number, { z: number; x: number; y: number }>();
const channel = new MessageChannel();
let scheduled = false;

/** Cut the next queued tile, then yield (a `cancel` may be waiting). */
channel.port1.onmessage = () => {
  scheduled = false;
  const next = queue.entries().next();
  if (next.done) return;
  const [id, { z, x, y }] = next.value;
  queue.delete(id);
  let buf: ArrayBuffer | null = null;
  try {
    const bytes = core?.tile(z, x, y);
    if (bytes) buf = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? (bytes.buffer as ArrayBuffer) : (bytes.slice().buffer as ArrayBuffer);
  } catch {
    // A tile that can't be cut draws empty; the next may not.
  }
  scope.postMessage({ t: "tile", id, buf }, buf ? [buf] : []);
  schedule();
};

function schedule(): void {
  if (scheduled || queue.size === 0) return;
  scheduled = true;
  channel.port2.postMessage(0);
}

function fail(error: unknown): void {
  failed = true;
  core = null;
  const code = (error as { code?: unknown } | null)?.code;
  scope.postMessage({
    t: "error",
    code: code === "invalid-json" || code === "not-geojson" ? code : "internal",
    message: String((error as { message?: unknown } | null)?.message ?? error),
  });
}

scope.onmessage = ({ data }) => {
  switch (data.t) {
    case "init":
      core = new TilerCore(data.options);
      return;
    case "chunk":
      if (failed || !core) return;
      try {
        core.push(new Uint8Array(data.buf));
      } catch (error) {
        fail(error);
      }
      return;
    case "end":
      if (failed || !core) return;
      try {
        const facts = core.end();
        scope.postMessage({ t: "ready", ...facts });
      } catch (error) {
        fail(error);
      }
      return;
    case "tile":
      queue.set(data.id, data);
      schedule();
      return;
    case "cancel":
      queue.delete(data.id);
      return;
    case "columns":
      scope.postMessage({ t: "columns", id: data.id, columns: core ? core.columns(data.fields) : {} });
      return;
    case "kinds":
      scope.postMessage({ t: "kinds", id: data.id, kinds: core ? core.kinds(data.fields) : {} });
      return;
  }
};

scope.postMessage({ t: "hello" });
