#!/usr/bin/env node
/**
 * Synthetic parcel data for the large-vector bench (ml-37r.18 U0).
 *
 * Writes N parcel-like polygons (5-8 jittered vertices, ~6 properties named
 * like MapPLUTO's slim columns, coordinates at 6 decimals, about 400 bytes a
 * feature like the PLUTO slim GeoJSON) as:
 *
 *   parcels-<N>.geojson      the FeatureCollection, written streaming
 *   parcels-<N>.geojson.gz   precompressed, served with Content-Encoding: gzip
 *   parcels-<N>.fgb          FlatGeobuf (flatgeobuf's serialize: NO spatial index)
 *   parcels-<N>.idx.fgb      with --fgb-index: the same rewritten by GDAL's
 *                            ogr2ogr (SPATIAL_INDEX=YES) in the
 *                            ghcr.io/osgeo/gdal docker image: what a by-view
 *                            (`load: viewport`) read needs
 *   parcels-<N>.json         { n, bbox, bytes, gzBytes, fgbBytes } (and .idx.json)
 *
 * The features are laid out in row-major blocks of 32x32 cells so file order
 * has spatial locality (as PLUTO's Hilbert sort does). Deterministic: a seeded
 * PRNG, so every run produces byte-identical files.
 *
 * Usage:
 *   node scripts/bench/large-vector/generate.mjs --out <dir> [--sizes 10000,50000,...] [--no-fgb] [--fgb-index] [--force]
 *
 * Data never goes into the repo: --out defaults to $BENCH_DATA_DIR and is
 * required otherwise.
 */
import { createWriteStream, writeFileSync, statSync, createReadStream, existsSync, mkdirSync } from "node:fs";
import { createGzip } from "node:zlib";
import { pipeline } from "node:stream/promises";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

/** flatgeobuf is a dependency of packages/core, not of the repo root. */
const CORE = join(dirname(fileURLToPath(import.meta.url)), "../../../packages/core");

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => {
    if (a.startsWith("--")) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : true]);
    return acc;
  }, [])
);
const OUT = args.out ?? process.env.BENCH_DATA_DIR;
if (!OUT || OUT === true) {
  console.error("--out <dir> (or BENCH_DATA_DIR) is required; never write bench data into the repo");
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });
const SIZES = String(args.sizes ?? "10000,50000,100000,250000,500000,1000000")
  .split(",")
  .map(Number);
const WANT_FGB = !args["no-fgb"];

/** Centre of the synthetic city (Brooklyn-ish, as the PLUTO views). */
const CENTER = [-73.95, 40.7];
/** Cell size in degrees: ~21 m x 28 m, a NYC lot. */
const CELL = 0.00025;
const BLOCK = 32;

function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STREETS = ["ATLANTIC AVENUE", "FLATBUSH AVENUE", "EASTERN PARKWAY", "BEDFORD AVENUE", "OCEAN PARKWAY", "NOSTRAND AVENUE", "PROSPECT PLACE", "BERGEN STREET"];

/** Cell (i, j) of feature k: blocks of BLOCKxBLOCK, row-major inside and across blocks. */
function cellOf(k, side) {
  const blocksPerRow = Math.ceil(side / BLOCK);
  const b = Math.floor(k / (BLOCK * BLOCK));
  const r = k % (BLOCK * BLOCK);
  const bi = b % blocksPerRow;
  const bj = Math.floor(b / blocksPerRow);
  return [bi * BLOCK + (r % BLOCK), bj * BLOCK + Math.floor(r / BLOCK)];
}

function* features(n) {
  const rand = mulberry32(n);
  // Square-ish extent: side cells per row, rounded up to whole blocks.
  const side = Math.ceil(Math.sqrt(n) / BLOCK) * BLOCK;
  const x0 = CENTER[0] - (side * CELL) / 2;
  const y0 = CENTER[1] - (side * CELL * 1.3) / 2;
  for (let k = 0; k < n; k++) {
    const [i, j] = cellOf(k, side);
    const cx = x0 + (i + 0.5) * CELL;
    const cy = y0 + (j + 0.5) * CELL * 1.3;
    const nv = 5 + Math.floor(rand() * 4);
    const ring = [];
    for (let v = 0; v < nv; v++) {
      const a = (v / nv) * Math.PI * 2 + rand() * 0.3;
      const rx = CELL * (0.38 + rand() * 0.08);
      const ry = CELL * 1.3 * (0.38 + rand() * 0.08);
      ring.push([+(cx + Math.cos(a) * rx).toFixed(6), +(cy + Math.sin(a) * ry).toFixed(6)]);
    }
    ring.push(ring[0]);
    // RFC 7946 exterior rings are counter-clockwise: angles increase, so they are.
    const landUse = String(1 + Math.floor(rand() * 11)).padStart(2, "0");
    yield {
      type: "Feature",
      properties: {
        LandUse: landUse,
        NumFloors: Math.floor(rand() * 12) + 1,
        YearBuilt: 1850 + Math.floor(rand() * 175),
        AssessTot: Math.floor(rand() * 5_000_000),
        BBL: 3000000000 + k,
        Address: `${1 + Math.floor(rand() * 2000)} ${STREETS[k % STREETS.length]}`,
      },
      geometry: { type: "Polygon", coordinates: [ring] },
    };
  }
}

function bboxOf(n) {
  const side = Math.ceil(Math.sqrt(n) / BLOCK) * BLOCK;
  const x0 = CENTER[0] - (side * CELL) / 2;
  const y0 = CENTER[1] - (side * CELL * 1.3) / 2;
  // Rows of blocks actually used (the last may be partial).
  const blockRows = Math.ceil(Math.ceil(n / (BLOCK * BLOCK)) / (side / BLOCK));
  return [x0, y0, x0 + side * CELL, y0 + Math.min(side, blockRows * BLOCK) * CELL * 1.3];
}

async function writeGeoJSON(n, file) {
  const out = createWriteStream(file);
  const write = (s) => (out.write(s) ? null : new Promise((r) => out.once("drain", r)));
  await write('{"type":"FeatureCollection","features":[\n');
  let first = true;
  let buf = "";
  for (const f of features(n)) {
    buf += (first ? "" : ",\n") + JSON.stringify(f);
    first = false;
    if (buf.length > 1 << 20) {
      const p = write(buf);
      buf = "";
      if (p) await p;
    }
  }
  buf += "\n]}\n";
  await write(buf);
  await new Promise((r) => out.end(r));
}

async function writeFgb(n, file) {
  const entry = createRequire(join(CORE, "package.json")).resolve("flatgeobuf/geojson");
  const geojson = await import(pathToFileURL(entry).href);
  const fc = { type: "FeatureCollection", features: Array.from(features(n)) };
  const bytes = geojson.serialize(fc, 4326);
  writeFileSync(file, bytes);
}

for (const n of SIZES) {
  const base = join(OUT, `parcels-${n}`);
  const t0 = Date.now();
  if (!existsSync(`${base}.geojson`) || args.force) {
    await writeGeoJSON(n, `${base}.geojson`);
    await pipeline(createReadStream(`${base}.geojson`), createGzip({ level: 6 }), createWriteStream(`${base}.geojson.gz`));
  }
  if (WANT_FGB && (!existsSync(`${base}.fgb`) || args.force)) await writeFgb(n, `${base}.fgb`);
  if (WANT_FGB && args["fgb-index"] && (!existsSync(`${base}.idx.fgb`) || args.force)) {
    execFileSync(
      "docker",
      [
        "run", "--rm", "--user", `${process.getuid()}:${process.getgid()}`, "-v", `${OUT}:/d`,
        args["gdal-image"] ?? "ghcr.io/osgeo/gdal:alpine-normal-latest",
        "ogr2ogr", "-f", "FlatGeobuf", "-lco", "SPATIAL_INDEX=YES", "-overwrite",
        `/d/parcels-${n}.idx.fgb`, `/d/parcels-${n}.fgb`,
      ],
      { stdio: "inherit" }
    );
  }
  const meta = {
    n,
    bbox: bboxOf(n),
    bytes: statSync(`${base}.geojson`).size,
    gzBytes: statSync(`${base}.geojson.gz`).size,
    fgbBytes: existsSync(`${base}.fgb`) ? statSync(`${base}.fgb`).size : null,
  };
  writeFileSync(`${base}.json`, JSON.stringify(meta));
  // bench.mjs reads <data minus its extension>.json for the view.
  if (existsSync(`${base}.idx.fgb`)) writeFileSync(`${base}.idx.json`, JSON.stringify({ ...meta, fgbBytes: statSync(`${base}.idx.fgb`).size }));
  console.log(`${n}: ${(meta.bytes / 1e6).toFixed(1)} MB raw, ${(meta.gzBytes / 1e6).toFixed(1)} MB gz, fgb ${meta.fgbBytes ? (meta.fgbBytes / 1e6).toFixed(1) + " MB" : "-"} (${Date.now() - t0} ms)`);
}
