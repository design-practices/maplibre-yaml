/**
 * Bench page driver (ml-37r.18 U0). See bench.html for the variants.
 *
 * Publishes on window.__bench:
 *   marks.dataLoaded   performance.now() when the data reached the map
 *                      (A: ml-map:layer-data-loaded; C: setData called;
 *                       D: the worker's index is ready; B: n/a)
 *   marks.firstRender  the first map `idle` after the data reached the map
 *                      with the lots source loaded (B: the first idle)
 *   map                the maplibre Map, for the runner's pan and probes
 *   info               variant-specific facts (counts, worker stats)
 */
const q = new URLSearchParams(location.search);
const VARIANT = q.get("variant") ?? "B";
const DATA = q.get("data");
const B = window.__bench;
const STYLE = "/examples/verification/configs/local-style.json";
const dataUrl = new URL(`/data/${DATA}`, location.href).href;
const metaUrl = new URL(`/data/${DATA.replace(/\.(geojson|fgb)$/, "")}.json`, location.href).href;

const PALETTE = ["#f2c84b", "#f08a24", "#e8463a", "#c43d8a", "#7f3fbf", "#3f6fd8", "#36a3d9", "#2bb39b", "#6abf4b", "#bfbf3f", "#8a5a2b"];
const FILL_COLOR = [
  "match",
  ["get", "LandUse"],
  ...PALETTE.flatMap((c, i) => [String(i + 1).padStart(2, "0"), c]),
  "#cccccc",
];
const PAINT = { "fill-color": FILL_COLOR, "fill-opacity": 0.9 };

/** Centre and zoom that frame bbox in a 1280x800 viewport (512 px tiles), at 90%. */
function frame(bbox, w = innerWidth, h = innerHeight) {
  const [w0, s0, e0, n0] = bbox;
  const merc = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  const zx = Math.log2((w * 0.9 * 360) / (512 * (e0 - w0)));
  const zy = Math.log2((h * 0.9 * 2 * Math.PI) / (512 * (merc(n0) - merc(s0))));
  return { center: [(w0 + e0) / 2, (s0 + n0) / 2], zoom: Math.min(zx, zy) };
}

const meta = await (await fetch(metaUrl)).json();
const view = q.get("zoom")
  ? { center: q.get("center") ? q.get("center").split(",").map(Number) : frame(meta.bbox).center, zoom: Number(q.get("zoom")) }
  : frame(meta.bbox);
B.view = view;
B.meta = meta;

/**
 * Every map's `idle`, recorded from the moment maplibre-gl loads (the
 * prototype's fire, patched): core builds its map inside <ml-map>, and a
 * small file can be drawn and idle before mapReady() resolves.
 * firstRender = the first idle after marks.dataLoaded with the lots source
 * loaded (B: dataLoaded is 0, any such idle).
 */
let firstRenderResolve;
const firstRendered = new Promise((r) => (firstRenderResolve = r));
async function instrument() {
  const maplibregl = (await import("maplibre-gl")).default;
  B.version = maplibregl.getVersion?.() ?? maplibregl.version;
  const proto = maplibregl.Map.prototype;
  const fire = proto.fire;
  proto.fire = function (event, ...rest) {
    const type = typeof event === "string" ? event : event?.type;
    if (type === "idle") {
      const t = performance.now();
      if (
        B.marks.firstRender === undefined &&
        B.marks.dataLoaded !== undefined &&
        t >= B.marks.dataLoaded &&
        this.getSource("lots") &&
        this.isSourceLoaded("lots")
      ) {
        B.marks.firstRender = t;
        firstRenderResolve();
      }
    }
    return fire.call(this, event, ...rest);
  };
  return maplibregl;
}
await instrument();

async function firstRenderAfter() {
  await firstRendered;
}

async function plainMap() {
  const maplibregl = (await import("maplibre-gl")).default;
  const map = new maplibregl.Map({ container: "map", style: STYLE, ...view, attributionControl: false, fadeDuration: 0 });
  B.map = map;
  map.on("error", (e) => B.errors.push(String(e.error?.message ?? e.error)));
  await new Promise((r) => map.once("load", r));
  B.marks.styleLoaded = performance.now();
  return { maplibregl, map };
}

function addLots(map, source, extra = {}) {
  map.addSource("lots", source);
  map.addLayer({ id: "lots", type: "fill", source: "lots", paint: PAINT, ...extra });
}

const variants = {
  async A() {
    await import("/packages/core/register.js");
    const el = document.createElement("ml-map");
    el.id = "map";
    document.getElementById("map").replaceWith(el);
    const fgb = VARIANT === "A-fgb";
    el.addEventListener("ml-map:layer-data-loaded", () => (B.marks.dataLoaded ??= performance.now()));
    el.addEventListener("ml-map:layer-data-error", (e) => B.errors.push("data error " + JSON.stringify(e.detail?.error?.message ?? e.detail)));
    el.config = {
      type: "map",
      id: "bench",
      config: { center: view.center, zoom: view.zoom, mapStyle: STYLE },
      sources: {
        lots: {
          type: "geojson",
          url: dataUrl,
          ...(fgb ? { load: "viewport" } : {}),
        },
      },
      layers: [{ id: "lots", type: "fill", source: "lots", paint: PAINT }],
    };
    const map = await el.mapReady();
    B.map = map;
    map.on("error", (e) => B.errors.push(String(e.error?.message ?? e.error)));
    await firstRenderAfter();
  },
  async B() {
    const { map } = await plainMap();
    B.marks.dataLoaded = 0;
    addLots(map, { type: "geojson", data: dataUrl });
    await firstRenderAfter();
  },
  async C() {
    const { map } = await plainMap();
    addLots(map, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    const data = await (await fetch(dataUrl)).json();
    map.getSource("lots").setData(data);
    B.marks.dataLoaded = performance.now();
    B.info = { count: data.features.length };
    await firstRenderAfter();
  },
  async D() {
    const { maplibregl, map } = await plainMap();
    const { loadWorkerTiled } = await import("../proto/main.mjs");
    const res = await loadWorkerTiled(maplibregl, dataUrl, {
      // D2: whole-text parse; ?wq=<query> passes worker options through (e.g. imz=8).
      workerUrl: `/bench-build/proto-worker.js?${[VARIANT === "D2" ? "parse=whole" : "", q.get("wq") ?? ""].filter(Boolean).join("&")}`,
      onTile: (t) => B.tiles.push(t),
    });
    B.info = { count: res.count, bbox: res.bbox, stats: res.stats };
    B.marks.dataLoaded = performance.now();
    addLots(
      map,
      { type: "vector", tiles: [res.tilesUrl], tileSize: 512, maxzoom: 18, bounds: res.bbox },
      { "source-layer": "_geojsonTileLayer" }
    );
    await firstRenderAfter();
  },
  async E() {
    const { map } = await plainMap();
    addLots(map, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    const worker = new Worker("/bench-build/fgb-worker.js", { type: "module", name: "fgb-reader" });
    let id = 0;
    let first = true;
    B.info = { reads: [] };
    const read = () => {
      const b = map.getBounds();
      worker.postMessage({ type: "read", id: ++id, url: dataUrl, rect: { minX: b.getWest(), minY: b.getSouth(), maxX: b.getEast(), maxY: b.getNorth() } });
    };
    const loaded = new Promise((resolve) => {
      worker.onmessage = (e) => {
        const m = e.data;
        if (m.type === "error") B.errors.push(m.message);
        if (m.type !== "features" || m.id !== id) return;
        const t = performance.now();
        map.getSource("lots").setData({ type: "FeatureCollection", features: m.features });
        B.info.reads.push({ n: m.features.length, workerMs: m.ms, setDataMs: performance.now() - t });
        if (first) {
          first = false;
          B.marks.dataLoaded = performance.now();
          resolve();
        }
      };
    });
    map.on("moveend", read);
    read();
    await loaded;
    await firstRenderAfter();
  },
};
variants["A-fgb"] = variants.A;
variants.D2 = variants.D;

try {
  await variants[VARIANT]();
  B.done = true;
} catch (err) {
  B.errors.push(String(err?.stack ?? err));
  B.failed = true;
}
