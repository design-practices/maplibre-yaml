/**
 * FlatGeobuf by-view decode in a worker (prototype, ml-37r.18 U0; NOT product code).
 *
 * The same read core's `load: viewport` FlatGeobuf path does on the main
 * thread (flatgeobuf's `deserialize(url, { rect })`: HTTP range reads of the
 * index, then of the features in the rectangle), done here; the features go
 * back to the main thread as one structured-clone message.
 *
 * In:  {type: "read", id, url, rect: {minX, minY, maxX, maxY}}
 * Out: {type: "features", id, features, ms} | {type: "error", id, message}
 */
import { deserialize } from "flatgeobuf/geojson";

let current = 0;

self.onmessage = async (e) => {
  const { id, url, rect } = e.data;
  current = id;
  const t = performance.now();
  try {
    const features = [];
    for await (const f of deserialize(url, { rect })) {
      if (current !== id) return; // superseded by a newer view
      features.push(f);
    }
    self.postMessage({ type: "features", id, features, ms: performance.now() - t });
  } catch (err) {
    self.postMessage({ type: "error", id, message: String(err?.stack ?? err) });
  }
};
