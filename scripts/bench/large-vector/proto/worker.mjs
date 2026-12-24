/**
 * Worker-tiling prototype, worker side (ml-37r.18 U0; NOT product code).
 *
 * Receives the GeoJSON's bytes in chunks from the main thread, splits the
 * FeatureCollection into features as they arrive (split.mjs), JSON-parses
 * each, then builds a @maplibre/geojson-vt index with MapLibre's own options
 * for a geojson source (geojson_source.ts: tileSize 512, EXTENT 8192, so
 * pixel options x16; maxZoom 18) and serves MVT tiles encoded with
 * @maplibre/vt-pbf under MapLibre's layer name `_geojsonTileLayer`.
 *
 * `updateable: false` (MapLibre 6.x itself passes true, which makes the
 * index keep the source features: the memory track wants the opposite).
 *
 * Messages in:  {type: "chunk", buf}  {type: "end"}  {type: "tile", id, z, x, y}
 * Messages out: {type: "ready", count, bbox, parseMs, indexMs, splitMs}
 *               {type: "tile", id, buf | null, ms}  {type: "error", message}
 */
import { GeoJSONVT } from "@maplibre/geojson-vt";
import { fromGeojsonVt } from "@maplibre/vt-pbf";
import { FeatureSplitter } from "./split.mjs";

const EXTENT = 8192;
const TILE_SIZE = 512;
const SCALE = EXTENT / TILE_SIZE;
const OPTIONS = {
  buffer: 128 * SCALE,
  tolerance: 0.375 * SCALE,
  extent: EXTENT,
  maxZoom: 18,
  lineMetrics: false,
  generateId: false,
  updateable: false,
  // `?imz=<z>` (bench only): pre-index to a deeper zoom than geojson-vt's default 5,
  // trading build time and worker memory for faster first tiles at high zoom.
  ...(new URLSearchParams(self.location.search).get("imz") ? { indexMaxZoom: Number(new URLSearchParams(self.location.search).get("imz")) } : {}),
};

let features = [];
let index = null;
const bbox = [Infinity, Infinity, -Infinity, -Infinity];
const decoder = new TextDecoder();
let parseMs = 0;
const t0 = performance.now();

function grow(coords) {
  if (!coords || !coords.length) return; // empty rings and parts (PLUTO has some)
  if (typeof coords[0] === "number") {
    if (coords[0] < bbox[0]) bbox[0] = coords[0];
    if (coords[1] < bbox[1]) bbox[1] = coords[1];
    if (coords[0] > bbox[2]) bbox[2] = coords[0];
    if (coords[1] > bbox[3]) bbox[3] = coords[1];
    return;
  }
  for (const c of coords) grow(c);
}

const splitter = new FeatureSplitter((bytes) => {
  const t = performance.now();
  const f = JSON.parse(decoder.decode(bytes));
  parseMs += performance.now() - t;
  if (f.geometry) grow(f.geometry.coordinates);
  features.push(f);
});

/**
 * `?parse=whole` (bench variant D2): keep the chunks and JSON.parse the whole
 * text at the end instead of splitting as bytes arrive. Faster on a local
 * disk (one parse call, no scan), but the worker then holds the bytes, the
 * string and the objects at once, and the parse cannot overlap the download.
 */
const WHOLE = new URLSearchParams(self.location.search).get("parse") === "whole";
const chunks = [];

self.onmessage = (e) => {
  const msg = e.data;
  try {
    if (msg.type === "chunk") {
      if (WHOLE) chunks.push(new Uint8Array(msg.buf));
      else splitter.push(new Uint8Array(msg.buf));
    } else if (msg.type === "end") {
      if (WHOLE) {
        const t = performance.now();
        const decoder = new TextDecoder();
        let text = "";
        // Decode in pieces (stream: true keeps multi-byte characters whole).
        for (const c of chunks) text += decoder.decode(c, { stream: true });
        text += decoder.decode();
        chunks.length = 0;
        const fc = JSON.parse(text);
        text = null;
        features = fc.features;
        for (const f of features) if (f.geometry) grow(f.geometry.coordinates);
        parseMs = performance.now() - t;
      }
      const splitMs = performance.now() - t0;
      const t = performance.now();
      index = new GeoJSONVT({ type: "FeatureCollection", features }, OPTIONS);
      const indexMs = performance.now() - t;
      const count = features.length;
      // geojson-vt keeps its own converted copy; drop the parsed features.
      features = null;
      self.postMessage({ type: "ready", count, bbox, parseMs, indexMs, splitMs });
    } else if (msg.type === "tile") {
      const t = performance.now();
      const tile = index?.getTile(msg.z, msg.x, msg.y);
      if (!tile) {
        self.postMessage({ type: "tile", id: msg.id, buf: null, ms: performance.now() - t });
        return;
      }
      const bytes = fromGeojsonVt({ _geojsonTileLayer: tile }, { version: 2, extent: EXTENT });
      const buf = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer;
      self.postMessage({ type: "tile", id: msg.id, buf, ms: performance.now() - t }, [buf]);
    }
  } catch (err) {
    self.postMessage({ type: "error", message: String(err?.stack ?? err), id: msg.id });
  }
};
