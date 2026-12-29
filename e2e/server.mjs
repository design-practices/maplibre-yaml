/**
 * Hermetic static server for the browser verification fixtures.
 *
 * @remarks
 * The fixtures originally pulled maplibre-gl from esm.sh, its CSS from unpkg,
 * a basemap from demotiles, and terrain tiles from S3. That is fine for a
 * human opening a page, but as a required CI check it means four external
 * services can turn the build red for reasons unrelated to the code — and a
 * flaky required check is worse than no check, because people learn to re-run
 * reds without reading them.
 *
 * So everything is served locally:
 *  - `/vendor/maplibre-gl.esm.js`  the ES-module entry every import map
 *                                  points at. v4/v5: a generated wrapper over
 *                                  the UMD bundle (they ship no ESM build, the
 *                                  very reason the fixtures used esm.sh). v6
 *                                  (ESM-only): a re-export of `maplibre-gl.mjs`
 *  - `/vendor/maplibre-gl.js`      v4/v5: the UMD bundle from node_modules.
 *                                  v6 has none; a module that sets
 *                                  `globalThis.maplibregl` stands in, so
 *                                  `import "/vendor/maplibre-gl.js"` fixtures
 *                                  keep working on every major
 *  - `/vendor/<name>.mjs`          v6 only: the dist's ES modules as-is
 *                                  (`maplibre-gl.mjs`, its shared chunk, and
 *                                  the worker, which v6 locates relative to
 *                                  its own `import.meta.url`)
 *  - `/vendor/maplibre-gl.css`     resolved from node_modules
 *  - `/vendor/three/*`, `/vendor/3d-tiles-renderer/*`  the 3D Tiles
 *                                  package's peers, from its devDependencies
 *                                  (packages/3d-tiles), for the 3D Tiles
 *                                  pages' import maps
 *  - `/dem/{z}/{x}/{y}.png`        a synthesised elevation tile, so the
 *                                  hillshade fixture loads without S3
 *  - `/relief/{z}/{x}/{y}.png`     seamless synthetic mountains (terrarium),
 *                                  so 3D terrain twins have relief to show
 *  - `/landcover/{z}/{x}/{y}.png`  a raster coloured by the same relief,
 *                                  standing in for satellite imagery
 *  - `/dem-hills/{z}/{x}/{y}.png`  synthesised rolling terrain (0-3500 m),
 *                                  so the color-relief twin shows its ramp
 *  - `/_astro/*`, `/classics/*`, `/examples/classics/`, `/looks/*`,
 *    `/examples/effects-gallery/`, `/effects-examples/*`,
 *    `/examples/effects-in-practice/`, `/guides/3d-tiles/`, `/fonts/*`  the built docs site (docs/dist): the
 *                                  classics launch page, mounted where the
 *                                  site serves it; likewise `/playground/`
 *                                  with the `/configs/`, `/schema/` and
 *                                  `/data/classify/` files it loads
 *  - `/sse/points?n=&dropAfter=&event=&every=`  a Server-Sent Events feed of
 *                                  GeoJSON updates for the streaming fixture
 *                                  (examples/verification/stream-sse.html);
 *                                  see `streamPoints`
 *  - `/synthetic/parcels.geojson?n=&nested&encoding=gzip&broken`  synthetic
 *                                  parcels (scripts/lib/synthetic-parcels.mjs),
 *                                  generated once per size: the large GeoJSON
 *                                  check (e2e/large-geojson.spec.ts). Identity
 *                                  with a Content-Length, or gzip without one
 *                                  (chunked, as a CDN sends it); `broken` cuts
 *                                  the file at 70% (invalid JSON)
 *  - `/grid-fixtures/16bit.png`    a generated 4x4 16-bit grayscale PNG, and
 *    `/grid-fixtures/huge-header.png`  a PNG that is only its header (IHDR says
 *                                  5000x4000, 20 M cells, no image data): the
 *                                  `type: grid` source's bit-depth and
 *                                  cell-cap notices (grid source U6,
 *                                  e2e/grid-sources.spec.ts), without
 *                                  committing a bad binary; see `gridFixture`
 *  - `/unpkg/<pkg>@<version>/<file>`  unpkg as the docs' CDN snippets name it
 *                                  (ml-7qa.7): a range (`@0.11`, `@6`)
 *                                  302-redirects to the exact version, which
 *                                  serves the file gzipped; see `UNPKG`
 *  - `/my-repo/*`                  examples/verification/base-path/site, as
 *                                  GitHub Pages serves a project site
 *                                  (ml-aot.30); `/my-repo/cloud-native/*`
 *                                  and `/my-repo/protomaps/*` are the
 *                                  docs' fixture folders of those names
 *  - everything else               static from the repo root, with HTTP
 *                                  range requests (ml-cnv) — and the
 *                                  `/norange/`, `/nocors/`, `/oversize/<MB>/`,
 *                                  `/suffix416/`, `/noexpose/`, `/fastly/`
 *                                  hosting variants described at
 *                                  HOSTING_SEGMENT
 *  - `/synthetic/parcels.fgb?n=<N>[&index]`  N parcel-like polygons (5–8
 *                                  vertices, six properties) as a FlatGeobuf,
 *                                  with `&index` a spatial index too (what
 *                                  `load: viewport` reads by), generated on
 *                                  first request (the decode worker's perf
 *                                  tripwire, ml-37r.18 U7)
 */
import { createServer } from "node:http";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { extname, join, normalize, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { buildPng } from "../scripts/lib/png-bytes.mjs";
import { parcelsGeoJSON } from "../scripts/lib/synthetic-parcels.mjs";

const require = createRequire(import.meta.url);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.VERIFY_PORT ?? 4174);

// VERIFY_MAPLIBRE_DIR serves another maplibre-gl install (a package
// directory) from /vendor, to run specs against another major locally
// without the CI matrix's pnpm override:
//   VERIFY_MAPLIBRE_DIR=/tmp/ml4/node_modules/maplibre-gl VERIFY_PORT=4591 pnpm verify:browser e2e/x.spec.ts
const MAPLIBRE_DIR =
  process.env.VERIFY_MAPLIBRE_DIR ?? dirname(require.resolve("maplibre-gl/package.json"));

/**
 * The 3D Tiles package's peers, served under `/vendor/three/` and
 * `/vendor/3d-tiles-renderer/` (ml-3mwb.7.17 U7): resolved from
 * packages/3d-tiles, whose devDependencies pin the versions it is tested
 * with, so every CI leg runs the 3D Tiles specs with no CDN.
 */
const tilesPeer = (name) => {
  const dir = join(ROOT, "packages/3d-tiles/node_modules", name);
  return existsSync(dir) ? realpathSync(dir) : dir;
};
const TILES_PEERS = { three: tilesPeer("three"), "3d-tiles-renderer": tilesPeer("3d-tiles-renderer") };

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".yaml": "text/yaml; charset=utf-8",
  ".yml": "text/yaml; charset=utf-8",
  ".toml": "application/toml; charset=utf-8",
  ".png": "image/png",
  // U16 hatch twins: an <img> only decodes SVG served as image/svg+xml;
  // GIF radar frames, TTF font faces and GeoJSON round out the assets.
  ".svg": "image/svg+xml",
  ".gif": "image/gif",
  ".ttf": "font/ttf",
  ".geojson": "application/geo+json",
  ".md": "text/markdown; charset=utf-8",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  // Cloud-native fixtures (ml-cnv).
  ".pmtiles": "application/vnd.pmtiles",
  // STAC fixture assets (ml-37r.10): the media types a catalog declares.
  ".parquet": "application/vnd.apache.parquet",
  ".tif": "image/tiff",
  ".fgb": "application/octet-stream",
  // 3D Tiles fixtures and the 3D Tiles package's decoders (ml-3mwb.7.17).
  ".glb": "model/gltf-binary",
  ".wasm": "application/wasm",
};

/**
 * maplibre-gl v6 dropped the UMD/CJS bundle and ships ES modules only
 * (`dist/maplibre-gl.mjs`). Detected from the installed dist, so a pnpm
 * override (the CI matrix) switches the vendor path with it.
 */
const MAPLIBRE_ESM_ONLY = !existsSync(join(MAPLIBRE_DIR, "dist/maplibre-gl.js"));

/**
 * The v6 entry: the real ESM build, re-exported whole. A `default` export is
 * added (v6 has none) so fixtures and the docs-snippet tracker that
 * `import gl from` the vendor URL keep one contract across majors, and the
 * global is set for the `import "/vendor/maplibre-gl.js"` fixtures.
 */
const V6_ESM_SHIM = `import * as gl from "./maplibre-gl.mjs";
export * from "./maplibre-gl.mjs";
globalThis.maplibregl ??= gl;
export default gl;
`;

/** `/vendor/maplibre-gl.js` on v6: no UMD bundle exists, so set the global. */
const V6_GLOBAL_SHIM = `import * as gl from "./maplibre-gl.mjs";
globalThis.maplibregl ??= gl;
`;

/**
 * ES-module wrapper over the UMD bundle (v4/v5).
 *
 * @remarks
 * Loaded as a module, the UMD factory finds neither `module` nor `define` and
 * falls through to its global branch, so `globalThis.maplibregl` is populated
 * and can be re-exported. The named exports mirror what `maplibre-interop`
 * and the fixtures actually reach for.
 */
const UMD_ESM_SHIM = `import "./maplibre-gl.js";
const gl = globalThis.maplibregl;
export default gl;
export const Map = gl.Map;
export const Popup = gl.Popup;
export const Marker = gl.Marker;
export const LngLat = gl.LngLat;
export const LngLatBounds = gl.LngLatBounds;
// Custom-layer code (a page's own addLayer of a custom layer) imports it.
export const MercatorCoordinate = gl.MercatorCoordinate;
export const NavigationControl = gl.NavigationControl;
export const GeolocateControl = gl.GeolocateControl;
export const ScaleControl = gl.ScaleControl;
export const FullscreenControl = gl.FullscreenControl;
export const AttributionControl = gl.AttributionControl;
export const addProtocol = gl.addProtocol;
export const removeProtocol = gl.removeProtocol;
export const getVersion = gl.getVersion;
`;

const ESM_SHIM = MAPLIBRE_ESM_ONLY ? V6_ESM_SHIM : UMD_ESM_SHIM;

/**
 * A 256x256 terrarium-encoded PNG at a constant elevation.
 *
 * @remarks
 * Hand-built rather than pulled from a fixture file: hillshade only needs
 * decodable pixels, and generating them keeps the repo free of binary blobs.
 * Terrarium decodes as (R * 256 + G + B / 256) - 32768, so R=128,G=0,B=0 is
 * elevation 0 — flat, valid, and enough to prove the source is consumed.
 */
function terrariumTile() {
  return encodeRgbTile(() => [128, 0, 0]);
}

/**
 * Synthetic mountains, as a pure function of world position (U15).
 *
 * @remarks
 * The flat tile above proves a raster-dem source is consumed; 3D terrain
 * needs relief to prove anything — a pitched camera over flat ground looks
 * identical with terrain on or off. Elevation is computed from normalized
 * Web-Mercator coordinates (0..1 across the world), never from tile-local
 * pixels, so neighbouring tiles and zoom levels agree and the surface has
 * no seams. Ridges repeat every ~20 km: at the gallery's zoom-12 alpine
 * cameras that reads as a mountain range.
 */
function elevationAt(mx, my) {
  const t = 2 * Math.PI;
  return (
    1400 +
    900 * Math.sin(mx * t * 1900) * Math.cos(my * t * 1700) +
    450 * Math.sin(mx * t * 5300 + my * t * 3100) +
    200 * Math.cos(mx * t * 11900 - my * t * 9700)
  );
}

/** Iterate a tile's pixels as normalized Web-Mercator coordinates. */
function worldTile(z, x, y, pixel) {
  const n = 2 ** z;
  return encodeRgbTile((px, py) =>
    pixel((x + (px + 0.5) / 256) / n, (y + (py + 0.5) / 256) / n)
  );
}

/** A terrarium-encoded relief tile (decodes to {@link elevationAt}). */
function reliefTile(z, x, y) {
  return worldTile(z, x, y, (mx, my) => {
    const v = elevationAt(mx, my) + 32768;
    const r = Math.floor(v / 256);
    const g = Math.floor(v) % 256;
    const b = Math.floor((v - Math.floor(v)) * 256);
    return [r, g, b];
  });
}

/**
 * A stand-in for satellite imagery over the same relief: valley green, rock
 * brown, snow white by elevation. It gives the 3D twins something to drape
 * over the terrain that visibly follows it.
 */
function landcoverTile(z, x, y) {
  return worldTile(z, x, y, (mx, my) => {
    // Low-frequency "continents", so a whole-world (globe) view reads as
    // land and sea rather than aliased ridge noise.
    const t = 2 * Math.PI;
    const land =
      Math.sin(mx * t * 3 + 1.2) * Math.cos(my * t * 2 - 0.4) +
        0.35 * Math.sin(mx * t * 7 + my * t * 5) >
      -0.25;
    if (!land) return [62, 104, 150];
    if (z < 6) return [112, 146, 88];
    const e = elevationAt(mx, my);
    if (e > 2400) return [244, 246, 248];
    if (e > 1800) return [150, 128, 104];
    if (e > 1100) return [92, 128, 70];
    return [128, 160, 92];
  });
}

/** Encode a 256x256 opaque RGBA PNG from a per-pixel colour function. */
function encodeRgbTile(color) {
  const size = 256;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  let o = 0;
  for (let y = 0; y < size; y++) {
    raw[o++] = 0; // PNG filter: none
    for (let x = 0; x < size; x++) {
      const [r, g, b] = color(x, y);
      raw[o++] = r;
      raw[o++] = g;
      raw[o++] = b;
      raw[o++] = 255; // A
    }
  }

  return pngFile({ width: size, height: size, bitDepth: 8, colorType: 6 }, raw);
}

/**
 * A PNG file from its header fields and filtered scanlines (`raw`: one
 * filter byte then the row's bytes, per row); `raw` null writes a file that
 * is only its signature, IHDR and IEND — a header with nothing behind it.
 * The bytes come from the shared builder (scripts/lib/png-bytes.mjs, the
 * one the core tests use too), as a `Buffer` so `send` serves them as a
 * static file (ranges, hosting variants).
 */
function pngFile({ width, height, bitDepth, colorType }, raw) {
  const png = buildPng({ width, height, bitDepth, colorType, ...(raw ? { scanlines: [raw] } : {}) });
  return Buffer.from(png.buffer, png.byteOffset, png.byteLength);
}

/**
 * The grid source's bad-image fixtures (grid source U6), generated so no
 * bad binary is committed:
 *  - `16bit.png`        a valid 4x4 16-bit grayscale PNG (a ramp): the reader
 *                       refuses it by bit depth, naming "16-bit grayscale";
 *  - `huge-header.png`  signature, an IHDR claiming 5000x4000 RGB, IEND — no
 *                       image data at all, so only the header's cell count
 *                       (20 M, over the 16 M cap) can be what the notice
 *                       reports: the guard reads the header before inflating.
 */
function gridFixture(name) {
  if (name === "16bit.png") {
    const size = 4;
    const raw = Buffer.alloc((size * 2 + 1) * size);
    let o = 0;
    for (let y = 0; y < size; y++) {
      raw[o++] = 0; // filter: none
      for (let x = 0; x < size; x++) {
        raw.writeUInt16BE(((y * size + x) * 65535) / (size * size - 1), o);
        o += 2;
      }
    }
    return pngFile({ width: size, height: size, bitDepth: 16, colorType: 0 }, raw);
  }
  if (name === "huge-header.png") return pngFile({ width: 5000, height: 4000, bitDepth: 8, colorType: 2 }, null);
  return null;
}

const DEM_TILE = terrariumTile();
const SYNTHETIC_TILES = new Map();

/**
 * Synthetic parcels as FlatGeobuf (the decode worker's perf tripwire,
 * ml-37r.18 U7): `n` polygons of 5–8 jittered vertices in 32×32 blocks of
 * lot-sized cells around Brooklyn, six PLUTO-named properties — the shape
 * of the large-vector bench's `generate.mjs`, deterministic (seeded).
 * flatgeobuf's own writer writes no spatial index; with `indexed` one is
 * added (see {@link withIndex}). Kept per `n` for the server's life.
 */
const SYNTHETIC_FGB = new Map();
async function syntheticParcels(n, indexed) {
  const key = `${n}:${indexed}`;
  let file = SYNTHETIC_FGB.get(key);
  if (file) return file;
  // flatgeobuf is a dependency of packages/core, not of the repo root.
  const fgb = createRequire(join(ROOT, "packages", "core", "package.json")).resolve("flatgeobuf/geojson");
  const { serialize } = await import(pathToFileURL(fgb).href);
  let seed = n;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const CELL = 0.00025;
  const BLOCK = 32;
  const side = Math.ceil(Math.sqrt(n) / BLOCK) * BLOCK;
  const x0 = -73.95 - (side * CELL) / 2;
  const y0 = 40.7 - (side * CELL * 1.3) / 2;
  const features = [];
  for (let k = 0; k < n; k++) {
    const b = Math.floor(k / (BLOCK * BLOCK));
    const r = k % (BLOCK * BLOCK);
    const i = (b % (side / BLOCK)) * BLOCK + (r % BLOCK);
    const j = Math.floor(b / (side / BLOCK)) * BLOCK + Math.floor(r / BLOCK);
    const cx = x0 + (i + 0.5) * CELL;
    const cy = y0 + (j + 0.5) * CELL * 1.3;
    const ring = [];
    for (let v = 0, nv = 5 + Math.floor(rand() * 4); v < nv; v++) {
      const a = (v / nv) * Math.PI * 2 + rand() * 0.3;
      ring.push([cx + Math.cos(a) * CELL * (0.38 + rand() * 0.08), cy + Math.sin(a) * CELL * 1.3 * (0.38 + rand() * 0.08)]);
    }
    ring.push(ring[0]);
    features.push({
      type: "Feature",
      properties: {
        LandUse: String(1 + Math.floor(rand() * 11)).padStart(2, "0"),
        NumFloors: Math.floor(rand() * 12) + 1,
        YearBuilt: 1850 + Math.floor(rand() * 175),
        AssessTot: Math.floor(rand() * 5_000_000),
        BBL: 3000000000 + k,
        Address: `${1 + Math.floor(rand() * 2000)} ATLANTIC AVENUE`,
      },
      geometry: { type: "Polygon", coordinates: [ring] },
    });
  }
  file = Buffer.from(serialize({ type: "FeatureCollection", features }, 4326));
  if (indexed) file = withIndex(file, features);
  SYNTHETIC_FGB.set(key, file);
  return file;
}

/**
 * A FlatGeobuf written without a spatial index, with one: the header's
 * `index_node_size` (written as 0) set to 16 in place, and a packed R-tree
 * (FlatGeobuf's layout: levels root first, nodes of four float64s —
 * minX, minY, maxX, maxY — and a uint64: a leaf's feature byte offset, an
 * inner node's first child) between the header and the features, which
 * keep their order (the generator's blocks are compact enough for it).
 */
function withIndex(file, features) {
  const NODE = 16;
  const headerEnd = 12 + file.readUInt32LE(8);
  const table = 12 + file.readUInt32LE(12);
  const vtable = table - file.readInt32LE(table);
  const field = vtable + 4 + 2 * 9; // index_node_size is the header's 10th field
  if (field + 2 > vtable + file.readUInt16LE(vtable) || file.readUInt16LE(field) === 0) {
    throw new Error("synthetic FlatGeobuf: no index_node_size field to set");
  }
  file.writeUInt16LE(NODE, table + file.readUInt16LE(field));
  // Leaves: each feature's box and its byte offset in the features section.
  const n = features.length;
  const levels = [n];
  for (let k = n; k > 1; ) levels.push((k = Math.ceil(k / NODE)));
  const total = levels.reduce((a, b) => a + b, 0);
  const tree = Buffer.alloc(total * 40);
  const node = (i, box, offset) => {
    tree.writeDoubleLE(box[0], i * 40);
    tree.writeDoubleLE(box[1], i * 40 + 8);
    tree.writeDoubleLE(box[2], i * 40 + 16);
    tree.writeDoubleLE(box[3], i * 40 + 24);
    tree.writeBigUInt64LE(BigInt(offset), i * 40 + 32);
  };
  // Level starts, root first: the leaves are the last `n` nodes.
  const starts = [];
  for (let l = levels.length - 1, at = 0; l >= 0; at += levels[l--]) starts[l] = at;
  const boxes = new Array(n);
  let offset = 0;
  for (let i = 0, at = headerEnd; i < n; i++) {
    const ring = features[i].geometry.coordinates[0];
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of ring) {
      box[0] = Math.min(box[0], x);
      box[1] = Math.min(box[1], y);
      box[2] = Math.max(box[2], x);
      box[3] = Math.max(box[3], y);
    }
    boxes[i] = box;
    node(starts[0] + i, box, offset);
    const size = 4 + file.readUInt32LE(at);
    offset += size;
    at += size;
  }
  let below = boxes;
  for (let l = 1; l < levels.length; l++) {
    const above = [];
    for (let j = 0; j < levels[l]; j++) {
      const box = [Infinity, Infinity, -Infinity, -Infinity];
      for (const b of below.slice(j * NODE, (j + 1) * NODE)) {
        box[0] = Math.min(box[0], b[0]);
        box[1] = Math.min(box[1], b[1]);
        box[2] = Math.max(box[2], b[2]);
        box[3] = Math.max(box[3], b[3]);
      }
      above.push(box);
      node(starts[l] + j, box, starts[l - 1] + j * NODE);
    }
    below = above;
  }
  return Buffer.concat([file.subarray(0, headerEnd), tree, file.subarray(headerEnd)]);
}

/**
 * Rolling synthetic hills for the color-relief twin (U14): elevation is a
 * smooth function of the WORLD position (not the tile pixel), so neighbouring
 * tiles agree at their seams and every zoom shows the same landscape. Spans
 * 0-3500 m so the full upstream color ramp appears on screen. Terrarium:
 * elevation + 32768 = R * 256 + G + B / 256.
 */
const HILL_PERIOD = 1 / 1600; // world units per hill (several per zoom-10 view)
const HILLS_CACHE = new Map();
function hillsTile(z, x, y) {
  const key = `${z}/${x}/${y}`;
  if (!HILLS_CACHE.has(key)) {
    const scale = 2 ** z;
    const k = (2 * Math.PI) / HILL_PERIOD;
    HILLS_CACHE.set(
      key,
      encodeRgbTile((px, py) => {
        const u = (x + px / 256) / scale;
        const v = (y + py / 256) / scale;
        const e = 1750 + 1750 * Math.sin(u * k) * Math.cos(v * k);
        const t = Math.max(0, Math.min(65535.99, e + 32768));
        return [Math.floor(t / 256), Math.floor(t) % 256, Math.floor((t % 1) * 256)];
      })
    );
  }
  return HILLS_CACHE.get(key);
}

/**
 * Cloud-native hosting conditions (ml-cnv), as path prefixes in front of any
 * static path:
 *
 *  - (none)               HTTP range requests honoured (206 / 416, suffix
 *                         ranges), CORS open, `Range` allowed on preflight
 *                         and `Content-Range` exposed — what GitHub Pages,
 *                         Netlify, S3 or R2 (with CORS set) do
 *  - `/norange/…`         `Range` ignored: 200 with the whole file, which is
 *                         what `python -m http.server` does
 *  - `/nocors/…`          no `Access-Control-Allow-Origin`: fetched from a
 *                         page on another origin (127.0.0.1 vs localhost),
 *                         the browser refuses to read it
 *  - `/oversize/<MB>/…`   the file padded with zeros to <MB> megabytes, so a
 *                         size guard can be exercised without committing a
 *                         big file (ranges still honoured; the padding is
 *                         generated on demand, never held in memory)
 *  - `/norange/oversize/<MB>/…`  both: a big file on a host without ranges
 *                         (ml-cnv.4: GeoParquet must refuse it before
 *                         downloading it, since its footer is at the end)
 *  - `/suffix416/…`       a suffix range longer than the file (`bytes=-524288`
 *                         on a 28 KB file) answers 416 with
 *                         `Content-Range: bytes *\/<size>` instead of the
 *                         whole file — what Fastly does (GitHub Pages,
 *                         raw.githubusercontent.com, jsDelivr's Fastly leg);
 *                         explicit ranges past the end are still clamped
 *  - `/noexpose/…`        CORS open (`Access-Control-Allow-Origin: *`) but no
 *                         `Access-Control-Expose-Headers`: a page on another
 *                         origin can't read `Content-Range` (`Content-Length`
 *                         is always readable), and a preflight is refused —
 *                         what GitHub Pages and raw.githubusercontent.com send
 *  - `/fastly/…`          both of the above: GitHub Pages as a page on
 *                         another site sees it
 *  - `/brotlirange/…`     the file served brotli-compressed (`Content-Encoding:
 *                         br` on a whole reply), and ranges cut from that
 *                         compressed copy, without saying so, with a
 *                         `Content-Range` over the compressed size — what a
 *                         browser sees from jsDelivr's Cloudflare leg
 *                         (cdn.jsdelivr.net); headers exposed
 *
 * Prefixes combine in any order (`/norange/oversize/60/…`).
 */
const HOSTING_SEGMENT = /^\/(norange|nocors|oversize\/(\d+)|suffix416|noexpose|fastly|brotlirange)(?=\/)/;

/**
 * unpkg's URL shape, `/unpkg/<package>@<version>/<file>`, for the two
 * packages the snippets load: maplibre-yaml's core (packages/core, its built
 * dist/ included) and the installed maplibre-gl. A range (`@0.11`, `@6`) that
 * the installed version satisfies 302-redirects to that exact version, as
 * unpkg does; the exact version serves the file, gzipped when asked, so a
 * throttled page downloads what it would from the CDN (ml-7qa.7).
 */
const UNPKG = /^\/unpkg\/(@maplibre-yaml\/core|maplibre-gl)@([^/]+)(\/.*)$/;

/** Strip the hosting prefixes off `path`; what they ask for. */
function hostingOf(path) {
  const hosting = { path, cors: true, expose: true, ranges: true, suffix416: false, padMb: 0, brotli: false };
  for (let m = HOSTING_SEGMENT.exec(hosting.path); m; m = HOSTING_SEGMENT.exec(hosting.path)) {
    const [whole, name, mb] = m;
    if (name === "norange") hosting.ranges = false;
    else if (name === "nocors") hosting.cors = false;
    else if (name === "suffix416") hosting.suffix416 = true;
    else if (name === "noexpose") hosting.expose = false;
    else if (name === "brotlirange") hosting.brotli = true;
    else if (name === "fastly") {
      hosting.suffix416 = true;
      hosting.expose = false;
    } else hosting.padMb = Number(mb);
    hosting.path = hosting.path.slice(whole.length);
  }
  return hosting;
}

/**
 * Parse a single `Range: bytes=a-b` / `bytes=a-` / `bytes=-n` against `size`.
 * `suffix416`: a suffix longer than the file is unsatisfiable (Fastly).
 */
function parseRange(header, size, suffix416 = false) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  if (!m || (m[1] === "" && m[2] === "")) return null;
  let start;
  let end;
  if (m[1] === "") {
    const suffix = Number(m[2]);
    if (suffix416 && suffix > size) return { unsatisfiable: true };
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || start > end) return { unsatisfiable: true };
  return { start, end };
}

/** Bytes [start, end] of `file` followed by zero padding up to `size`. */
function virtualSlice(file, size, start, end) {
  const out = Buffer.alloc(end - start + 1);
  if (start < file.length) file.copy(out, 0, start, Math.min(file.length, end + 1));
  return out;
}

/**
 * A Server-Sent Events feed of GeoJSON updates (bundle-headroom U3), the
 * shape `stream: { type: sse }` reads: each event's `data:` is one
 * FeatureCollection, as JSON text, and carries an `id:` so a reconnecting
 * EventSource resumes with `Last-Event-ID`.
 *
 * Event k (1..n) holds `p<k>` (seq k, a new point) and `p0` (seq k, the
 * seed point the fixture loads from its `url:`, updated in place), so a
 * `merge` on `id` grows by one feature per event and moves p0's seq along.
 * Every feature says which connection sent it (`conn`: `first`, or
 * `resumed` after a reconnect).
 *
 * Query: `n` events (default 3); `every` ms between them and before the
 * first (default 200); `event` names the SSE event type (default: none, so
 * `message`); `dropAfter=k` ends the FIRST connection after event k, once:
 * the browser reconnects (after the `retry:` it is sent) with
 * `Last-Event-ID: k` and the feed resumes at k+1. Stateless: the header
 * alone says where to resume, so parallel runs and reused servers can't
 * interfere. After the last event the connection stays open (a comment
 * every 15 s) until the client goes, as a live feed does.
 */
function streamPoints(req, res, url) {
  const int = (name, fallback) => {
    const v = Number.parseInt(url.searchParams.get(name) ?? "", 10);
    return Number.isFinite(v) && v >= 0 ? v : fallback;
  };
  const n = int("n", 3);
  const every = int("every", 200);
  const dropAfter = int("dropAfter", 0);
  const eventName = url.searchParams.get("event");
  const lastId = Number.parseInt(String(req.headers["last-event-id"] ?? ""), 10);
  const resumed = Number.isFinite(lastId);
  let next = resumed ? lastId + 1 : 1;

  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-store",
    connection: "keep-alive",
  });
  // A short reconnect delay keeps the reconnect case quick (browsers default
  // to about 3 s).
  res.write("retry: 300\n\n");

  const point = (id, seq) => ({
    type: "Feature",
    id,
    geometry: { type: "Point", coordinates: [-73.99 + 0.01 * Number(id.slice(1)), 40.75] },
    properties: { id, seq, conn: resumed ? "resumed" : "first" },
  });

  let timer = null;
  let ping = null;
  const stop = () => {
    clearTimeout(timer);
    clearInterval(ping);
  };
  req.on("close", stop);

  const tick = () => {
    if (next > n) {
      ping = setInterval(() => res.write(": ping\n\n"), 15_000);
      return;
    }
    const k = next++;
    const features = [point(`p${k}`, k), point("p0", k)];
    res.write(
      `${eventName ? `event: ${eventName}\n` : ""}id: ${k}\ndata: ${JSON.stringify({ type: "FeatureCollection", features })}\n\n`
    );
    if (!resumed && dropAfter > 0 && k === dropAfter) {
      stop();
      res.end();
      return;
    }
    timer = setTimeout(tick, every);
  };
  timer = setTimeout(tick, every);
}

/** Synthetic parcels as GeoJSON, by `n` and variant (see the file comment), generated once each. */
const parcelFiles = new Map();

function syntheticParcelsGeoJSON(req, res, url, corsHeaders) {
  const n = Math.max(1, Math.min(1_000_000, Number(url.searchParams.get("n") ?? 1000) || 1000));
  const nested = url.searchParams.has("nested");
  const gzip = url.searchParams.get("encoding") === "gzip";
  const broken = url.searchParams.has("broken");
  const key = `${n}:${nested}:${gzip}:${broken}`;
  let body = parcelFiles.get(key);
  if (!body) {
    let raw = parcelsGeoJSON(n, { nested });
    if (broken) raw = raw.subarray(0, Math.floor(raw.length * 0.7));
    body = gzip ? gzipSync(raw, { level: 6 }) : raw;
    parcelFiles.set(key, body);
  }
  const headers = { "content-type": "application/geo+json", "cache-control": "no-store", ...corsHeaders };
  if (!gzip) {
    res.writeHead(200, { ...headers, "content-length": body.length });
    return res.end(req.method === "HEAD" ? undefined : body);
  }
  // Chunked, no length: what a CDN's on-the-fly compression sends.
  res.writeHead(200, { ...headers, "content-encoding": "gzip" });
  if (req.method === "HEAD") return res.end();
  for (let at = 0; at < body.length; at += 256 * 1024) res.write(body.subarray(at, at + 256 * 1024));
  res.end();
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  let path = decodeURIComponent(url.pathname);

  const hosting = hostingOf(path);
  const { cors, ranges, padMb, suffix416, expose, brotli } = hosting;
  path = hosting.path;

  const corsHeaders = cors
    ? {
        "access-control-allow-origin": "*",
        ...(expose
          ? { "access-control-expose-headers": "Content-Range, Content-Length, Content-Encoding, Accept-Ranges, ETag" }
          : {}),
      }
    : {};

  if (req.method === "OPTIONS" && !expose) {
    // GitHub Pages refuses a preflight (403/405): a reader must manage
    // with what a simple request may send (one `Range:` is safelisted).
    res.writeHead(405, corsHeaders);
    return res.end();
  }
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      ...corsHeaders,
      ...(cors
        ? { "access-control-allow-methods": "GET, HEAD", "access-control-allow-headers": "Range" }
        : {}),
    });
    return res.end();
  }

  const send = (status, body, type) => {
    // Static files honour ranges (and the hosting conditions above); a
    // generated response is sent whole.
    if (status === 200 && Buffer.isBuffer(body)) return sendFile(body, type);
    res.writeHead(status, {
      "content-type": type,
      ...corsHeaders,
      "cache-control": "no-store",
    });
    res.end(body);
  };

  const sendFile = (original, type) => {
    // jsDelivr's Cloudflare leg: every response is cut from a brotli copy.
    const file = brotli ? brotliCompressSync(original) : original;
    const size = Math.max(file.length, padMb * 1024 * 1024);
    const headers = {
      "content-type": type,
      ...corsHeaders,
      "cache-control": "no-store",
      ...(ranges ? { "accept-ranges": "bytes" } : {}),
    };
    const range = ranges && req.headers.range ? parseRange(req.headers.range, size, suffix416) : null;
    if (range && range.unsatisfiable) {
      res.writeHead(416, { ...headers, "content-range": `bytes */${size}` });
      return res.end();
    }
    if (range) {
      const body = virtualSlice(file, size, range.start, range.end);
      res.writeHead(206, {
        ...headers,
        "content-range": `bytes ${range.start}-${range.end}/${size}`,
        "content-length": body.length,
      });
      return res.end(req.method === "HEAD" ? undefined : body);
    }
    res.writeHead(200, { ...headers, ...(brotli ? { "content-encoding": "br" } : {}), "content-length": size });
    if (req.method === "HEAD") return res.end();
    if (size === file.length) return res.end(file);
    // Padded: stream the file, then zeros, until done or the client hangs up.
    res.write(file);
    let left = size - file.length;
    const zeros = Buffer.alloc(1024 * 1024);
    const pump = () => {
      while (left > 0) {
        const n = Math.min(left, zeros.length);
        left -= n;
        if (!res.write(n === zeros.length ? zeros : zeros.subarray(0, n))) {
          res.once("drain", pump);
          return;
        }
      }
      res.end();
    };
    res.on("close", () => (left = 0));
    pump();
  };

  try {
    if (path === "/sse/points") return streamPoints(req, res, url);
    if (path === "/synthetic/parcels.geojson") return syntheticParcelsGeoJSON(req, res, url, corsHeaders);
    if (path === "/vendor/maplibre-gl.esm.js") {
      return send(200, ESM_SHIM, TYPES[".js"]);
    }
    if (path === "/vendor/maplibre-gl.js") {
      if (MAPLIBRE_ESM_ONLY) return send(200, V6_GLOBAL_SHIM, TYPES[".js"]);
      return send(200, await readFile(join(MAPLIBRE_DIR, "dist/maplibre-gl.js")), TYPES[".js"]);
    }
    // v6's ES modules (entry, shared chunk, worker) and their source maps,
    // straight from the dist; the name is confined to one path segment.
    const esm = /^\/vendor\/(maplibre-gl[\w-]*\.mjs(?:\.map)?)$/.exec(path);
    if (esm && MAPLIBRE_ESM_ONLY) {
      const type = esm[1].endsWith(".map") ? TYPES[".json"] : TYPES[".mjs"];
      return send(200, await readFile(join(MAPLIBRE_DIR, "dist", esm[1])), type);
    }
    // ml-aot.2: maplibre-gl as a bundler serves it — the entry module from a
    // directory WITHOUT its worker beside it (v6 then needs setWorkerUrl()).
    // v4/v5 carry their worker inline, so there it is just the vendor shim.
    if (path === "/bundled/maplibre-gl.mjs") {
      if (!MAPLIBRE_ESM_ONLY) {
        return send(200, ESM_SHIM.replace('"./maplibre-gl.js"', '"/vendor/maplibre-gl.js"'), TYPES[".js"]);
      }
      return send(200, await readFile(join(MAPLIBRE_DIR, "dist/maplibre-gl.mjs")), TYPES[".mjs"]);
    }
    if (path === "/bundled/maplibre-gl-shared.mjs" && MAPLIBRE_ESM_ONLY) {
      return send(200, await readFile(join(MAPLIBRE_DIR, "dist/maplibre-gl-shared.mjs")), TYPES[".mjs"]);
    }
    // The 3D Tiles package's peers (ml-3mwb.7.17 U7): three and
    // 3d-tiles-renderer at the versions packages/3d-tiles pins as
    // devDependencies, so the 3D Tiles pages' import maps resolve locally.
    const peer = /^\/vendor\/(three|3d-tiles-renderer)\/(.+)$/.exec(path);
    if (peer) {
      const dir = TILES_PEERS[peer[1]];
      const file = normalize(join(dir, peer[2]));
      if (!file.startsWith(dir + "/") || !existsSync(file)) return send(404, "not found", "text/plain");
      return send(200, await readFile(file), TYPES[extname(file)] ?? "application/octet-stream");
    }
    if (path === "/vendor/maplibre-gl.css") {
      return send(200, await readFile(join(MAPLIBRE_DIR, "dist/maplibre-gl.css")), TYPES[".css"]);
    }
    const gridFix = /^\/grid-fixtures\/([\w-]+\.png)$/.exec(path);
    if (gridFix) {
      const png = gridFixture(gridFix[1]);
      return png ? send(200, png, TYPES[".png"]) : send(404, "not found", "text/plain");
    }
    if (path.startsWith("/dem/") && path.endsWith(".png")) {
      return send(200, DEM_TILE, TYPES[".png"]);
    }
    // U15 3D twins: seamless synthetic relief (terrarium) and a landcover
    // raster coloured by the same elevation. Memoized — terrain re-requests
    // tiles as the camera settles.
    const synthetic = /^\/(relief|landcover)\/(\d+)\/(\d+)\/(\d+)\.png$/.exec(path);
    if (synthetic) {
      const [, kind, z, x, y] = synthetic;
      const key = `${kind}/${z}/${x}/${y}`;
      let tile = SYNTHETIC_TILES.get(key);
      if (!tile) {
        tile = (kind === "relief" ? reliefTile : landcoverTile)(+z, +x, +y);
        if (SYNTHETIC_TILES.size > 2000) SYNTHETIC_TILES.clear();
        SYNTHETIC_TILES.set(key, tile);
      }
      return send(200, tile, TYPES[".png"]);
    }
    if (path === "/synthetic/parcels.fgb") {
      const n = Math.min(Math.max(Number.parseInt(url.searchParams.get("n") ?? "", 10) || 1000, 1), 300_000);
      return send(200, await syntheticParcels(n, url.searchParams.has("index")), TYPES[".fgb"]);
    }
    const hills = path.match(/^\/dem-hills\/(\d+)\/(\d+)\/(\d+)\.png$/);
    if (hills) {
      const [z, x, y] = hills.slice(1).map(Number);
      return send(200, hillsTile(z, x, y), TYPES[".png"]);
    }
    if (path.startsWith("/glyphs/") && path.endsWith(".pbf")) {
      // An empty buffer is a valid (empty) glyphs protobuf message: symbol
      // layers with text load without a network dependency or a console
      // error. No visible glyphs render — the gallery label twins assert
      // layer presence and error-freeness, not typography.
      return send(200, Buffer.alloc(0), "application/x-protobuf");
    }

    // The BUILT docs site's classics launch page (U11), at the paths the
    // site serves it from: Astro emits root-absolute URLs (/_astro/…), so
    // the page only works mounted at its own paths. Requires the docs build
    // (`pnpm build`); e2e/classics.spec.ts says so when it is missing.
    // U18: the built scrollytelling gallery page (an Astro component, so only
    // the docs build can render it), the story document it fetches from
    // /configs/gallery/, and the favicon its Starlight <head> links.
    if (
      path.startsWith("/_astro/") ||
      path === "/classics" ||
      path.startsWith("/classics/") ||
      path.startsWith("/examples/classics/") ||
      // The effects gallery (ml-3mwb U1): its page, and the looks' documents
      // and effect.js files it loads.
      path.startsWith("/looks/") ||
      path.startsWith("/examples/effects-gallery/") ||
      // Effects in practice (ml-z0h7): its page and its documents and effect.
      path.startsWith("/effects-examples/") ||
      path.startsWith("/examples/effects-in-practice/") ||
      path.startsWith("/examples/gallery/fly-to-a-location-based-on-scroll-position/") ||
      // The 0.12 docs examples (ml-z0h7), driven as built pages by
      // e2e/docs-core-examples.spec.ts: the large GeoJSON, embedder-trust
      // and story-state gallery pages, and the basemap guide's page-key map.
      path.startsWith("/examples/gallery/draw-a-large-geojson-file/") ||
      path.startsWith("/examples/gallery/trust-a-map-document/") ||
      path.startsWith("/examples/gallery/set-state-from-a-story/") ||
      path.startsWith("/guides/host-your-own-basemap/") ||
      // The 3D Tiles docs (ml-3mwb.7.17 U8), driven as built pages by
      // e2e/docs-3d-tiles.spec.ts: the guide, its Google page and the
      // gallery page (the docs build bundles @maplibre-yaml/3d-tiles).
      path.startsWith("/guides/3d-tiles/") ||
      path.startsWith("/guides/google-photorealistic-3d-tiles/") ||
      path.startsWith("/examples/gallery/add-3d-tiles-using-threejs/") ||
      path.startsWith("/configs/") ||
      // The playground (ml-vjs.17): its page, the schemas its completion
      // reads, and the site data its classify starters load. Only
      // /data/classify/: base-path.spec.ts needs /data/cities.geojson to
      // 404 at the domain root, as on a GitHub Pages project site.
      path.startsWith("/playground/") ||
      path.startsWith("/schema/") ||
      path.startsWith("/data/classify/") ||
      path === "/favicon.svg" ||
      path.startsWith("/fonts/")
    ) {
      const DIST = join(ROOT, "docs", "dist");
      const rel = normalize(path.endsWith("/") ? `${path}index.html` : path).replace(/^(\.\.[/\\])+/, "");
      const file = join(DIST, rel);
      if (!file.startsWith(DIST)) return send(403, "forbidden", "text/plain");
      return send(200, await readFile(file), TYPES[extname(file)] ?? "application/octet-stream");
    }

    // ml-aot.30: a site published under a subpath, the way GitHub Pages
    // serves a project site — examples/verification/base-path/site/ at
    // /my-repo/. Only this folder is under the base: a path the page forgets
    // to put under it (/data/…) falls through to the repo root and 404s,
    // exactly as on <user>.github.io.
    if (path === "/my-repo") {
      res.writeHead(301, { location: "/my-repo/" });
      return res.end();
    }
    if (path.startsWith("/my-repo/")) {
      // The cloud-native fixtures (ml-cnv) and the Protomaps basemap
      // extract (ml-cnv.7) appear inside the project site too, so a
      // document can name them by a site path under `base`.
      const SITE = /^\/my-repo\/(cloud-native|protomaps)\//.test(path)
        ? join(ROOT, "docs", "public", "gallery-assets")
        : join(ROOT, "examples", "verification", "base-path", "site");
      const sub = path.slice("/my-repo".length);
      const rel = normalize(sub.endsWith("/") ? `${sub}index.html` : sub).replace(/^(\.\.[/\\])+/, "");
      const file = join(SITE, rel);
      if (!file.startsWith(SITE)) return send(403, "forbidden", "text/plain");
      return send(200, await readFile(file), TYPES[extname(file)] ?? "application/octet-stream");
    }

    // unpkg as the snippets name it (ml-7qa.7). The redirect is the point:
    // a module's imports resolve against its RESPONSE URL (the exact
    // version) while the module map is keyed by the URL it was asked for,
    // so only a preload naming a URL the page itself names is ever used.
    const unpkg = UNPKG.exec(path);
    if (unpkg) {
      const [, name, version, sub] = unpkg;
      const dir = name === "maplibre-gl" ? MAPLIBRE_DIR : join(ROOT, "packages", "core");
      const exact = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version;
      if (version !== exact) {
        if (!exact.startsWith(`${version}.`)) return send(404, `no ${name}@${version} here`, "text/plain");
        res.writeHead(302, { location: `/unpkg/${name}@${exact}${sub}`, ...corsHeaders, "cache-control": "no-store" });
        return res.end();
      }
      const rel = normalize(sub).replace(/^(\.\.[/\\])+/, "");
      const file = join(dir, rel);
      if (!file.startsWith(dir)) return send(403, "forbidden", "text/plain");
      const body = await readFile(file);
      const gz = /\bgzip\b/.test(String(req.headers["accept-encoding"] ?? "")) ? gzipSync(body) : null;
      res.writeHead(200, {
        "content-type": TYPES[extname(file)] ?? "application/octet-stream",
        ...corsHeaders,
        // Never from the HTTP cache: a second download is a second request.
        "cache-control": "no-store",
        ...(gz ? { "content-encoding": "gzip" } : {}),
        "content-length": (gz ?? body).length,
      });
      return res.end(req.method === "HEAD" ? undefined : (gz ?? body));
    }

    // The package as a CDN serves it (ml-cnv.5): unpkg/jsDelivr serve the
    // published package folder under a versioned path, so a plain page loads
    // `…/@maplibre-yaml/core@<version>/register.js` with only maplibre-gl in
    // its import map. Served from packages/core (its built dist/ included).
    const cdn = /^\/cdn\/@maplibre-yaml\/core@[^/]+(\/.*)$/.exec(path);
    if (cdn) {
      const PKG = join(ROOT, "packages", "core");
      const rel = normalize(cdn[1]).replace(/^(\.\.[/\\])+/, "");
      const file = join(PKG, rel);
      if (!file.startsWith(PKG)) return send(403, "forbidden", "text/plain");
      return send(200, await readFile(file), TYPES[extname(file)] ?? "application/octet-stream");
    }

    // Docs-site root paths (U16): gallery pages reference their assets the
    // way the docs site serves them (`/gallery-assets/…`, `/gallery-js/…`).
    // Mapping those two prefixes onto docs/public lets the hermetic twins
    // and the live-config sweep load the very same URLs.
    const docsPublic = /^\/(gallery-assets|gallery-js)\//.test(path) ? "/docs/public" : "";

    // Static, confined to the repo root.
    const rel = normalize(docsPublic + path).replace(/^(\.\.[/\\])+/, "");
    const file = join(ROOT, rel);
    if (!file.startsWith(ROOT)) return send(403, "forbidden", "text/plain");

    return send(200, await readFile(file), TYPES[extname(file)] ?? "application/octet-stream");
  } catch {
    return send(404, "not found", "text/plain");
  }
});

server.listen(PORT, () => {
  console.log(`verification server on http://localhost:${PORT}`);
});
