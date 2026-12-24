/**
 * Worker-tiling prototype, main-thread side (ml-37r.18 U0; NOT product code).
 *
 * fetch -> stream the response bytes to a dedicated worker (transferred, never
 * decoded here) -> the worker parses and tiles (worker.mjs) -> MapLibre reads
 * MVT tiles through addProtocol as a plain `vector` source. The main thread
 * keeps only the bbox and the feature count.
 */

let nextId = 0;

/**
 * @param {typeof import("maplibre-gl")} maplibregl
 * @param {string} url  absolute data URL
 * @param {{ workerUrl: string, protocol?: string, onTile?: (t: {z: number, ms: number, workerMs: number}) => void }} opts
 * @returns {Promise<{ tilesUrl: string, count: number, bbox: number[], stats: object, worker: Worker }>}
 */
export async function loadWorkerTiled(maplibregl, url, opts) {
  const protocol = opts.protocol ?? "lvt";
  const worker = new Worker(opts.workerUrl, { type: "module", name: "lvt-tiler" });
  const pending = new Map();
  let resolveReady, rejectReady;
  const ready = new Promise((res, rej) => ((resolveReady = res), (rejectReady = rej)));
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.type === "ready") resolveReady(m);
    else if (m.type === "tile") {
      const p = pending.get(m.id);
      pending.delete(m.id);
      p?.resolve(m);
    } else if (m.type === "error") {
      const p = m.id != null ? pending.get(m.id) : null;
      if (p) {
        pending.delete(m.id);
        p.reject(new Error(m.message));
      } else rejectReady(new Error(m.message));
    }
  };
  worker.onerror = (e) => rejectReady(new Error(e.message));

  const t0 = performance.now();
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  const reader = response.body.getReader();
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    const buf =
      value.byteOffset === 0 && value.byteLength === value.buffer.byteLength ? value.buffer : value.slice().buffer;
    worker.postMessage({ type: "chunk", buf }, [buf]);
  }
  const fetchMs = performance.now() - t0;
  worker.postMessage({ type: "end" });
  const stats = await ready;

  maplibregl.addProtocol(protocol, async (params) => {
    const m = /^\w+:\/\/(\d+)\/(\d+)\/(\d+)/.exec(params.url);
    const [z, x, y] = [+m[1], +m[2], +m[3]];
    const id = nextId++;
    const t = performance.now();
    const res = await new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      worker.postMessage({ type: "tile", id, z, x, y });
    });
    opts.onTile?.({ z, ms: performance.now() - t, workerMs: res.ms });
    return { data: res.buf ?? new ArrayBuffer(0) };
  });

  return {
    tilesUrl: `${protocol}://{z}/{x}/{y}`,
    count: stats.count,
    bbox: stats.bbox,
    stats: { ...stats, fetchMs, bytes },
    worker,
  };
}
