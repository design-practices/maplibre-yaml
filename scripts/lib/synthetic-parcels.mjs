/**
 * Synthetic parcels (large GeoJSON, ml-37r.18): N parcel-like polygons laid
 * out as a city of 32 × 32 blocks around Brooklyn — 5–8 jittered vertices,
 * six properties named like MapPLUTO's slim columns, about 400 bytes a
 * feature, as the large-vector bench's generator writes them
 * (docs/plans/2026-12-24-002-perf-large-vector-plan.md, U0). Deterministic:
 * a seeded PRNG, so a size is always the same bytes.
 *
 * `nested`: every third feature also carries an object property (`Zoning`,
 * an object with an array) and a float (`Ratio`), and every feature a
 * top-level `id` — what the tiled path must hand `queryRenderedFeatures` as
 * MapLibre's own geojson source does.
 *
 * Used by e2e/server.mjs (`/synthetic/parcels.geojson`) for the large
 * GeoJSON browser check and its demo page.
 */

/** Centre of the synthetic city. */
export const CENTER = [-73.95, 40.7];
/** Cell size in degrees: ~21 m × 28 m, a NYC lot. */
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

function cellOf(k, side) {
  const blocksPerRow = Math.ceil(side / BLOCK);
  const b = Math.floor(k / (BLOCK * BLOCK));
  const r = k % (BLOCK * BLOCK);
  const bi = b % blocksPerRow;
  const bj = Math.floor(b / blocksPerRow);
  return [bi * BLOCK + (r % BLOCK), bj * BLOCK + Math.floor(r / BLOCK)];
}

/** The parcels, one feature at a time. */
export function* parcels(n, { nested = false } = {}) {
  const rand = mulberry32(n);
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
    const properties = {
      LandUse: String(1 + Math.floor(rand() * 11)).padStart(2, "0"),
      NumFloors: Math.floor(rand() * 12) + 1,
      YearBuilt: 1850 + Math.floor(rand() * 175),
      AssessTot: Math.floor(rand() * 5_000_000),
      BBL: 3000000000 + k,
      Address: `${1 + Math.floor(rand() * 2000)} ${STREETS[k % STREETS.length]}`,
    };
    if (nested && k % 3 === 0) {
      properties.Zoning = { district: `R${1 + (k % 9)}`, overlays: [k % 5, "C1-3"], landmark: k % 2 === 0 };
      properties.Ratio = Math.round(rand() * 1e6) / 1e6;
    }
    const feature = { type: "Feature", properties, geometry: { type: "Polygon", coordinates: [ring] } };
    yield nested ? { type: "Feature", id: k + 1, properties, geometry: feature.geometry } : feature;
  }
}

/** `[west, south, east, north]` of `parcels(n)`, near enough to frame a view. */
export function parcelsBbox(n) {
  const side = Math.ceil(Math.sqrt(n) / BLOCK) * BLOCK;
  const x0 = CENTER[0] - (side * CELL) / 2;
  const y0 = CENTER[1] - (side * CELL * 1.3) / 2;
  const blockRows = Math.ceil(Math.ceil(n / (BLOCK * BLOCK)) / (side / BLOCK));
  return [x0, y0, x0 + side * CELL, y0 + Math.min(side, blockRows * BLOCK) * CELL * 1.3];
}

/** The whole FeatureCollection as UTF-8 bytes, a feature a line. */
export function parcelsGeoJSON(n, options) {
  const parts = ['{"type":"FeatureCollection","features":[\n'];
  let first = true;
  for (const f of parcels(n, options)) {
    parts.push((first ? "" : ",\n") + JSON.stringify(f));
    first = false;
  }
  parts.push("\n]}\n");
  return Buffer.from(parts.join(""), "utf8");
}
