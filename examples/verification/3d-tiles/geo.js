// WGS84 / ENU / MapLibre-frame math for the 3D Tiles spike (ml-u5np), no
// dependencies: the lazy chunk would carry this, so it is plain arrays.
// Matrices are column-major Float64Array(16) (gl-matrix / three's fromArray).

export const WGS84_A = 6378137;
export const WGS84_E2 = 6.69437999014e-3;
/** MapLibre's globe radius (earthRadius in maplibre-gl's geo code). */
export const MAPLIBRE_EARTH_RADIUS = 6371008.8;
const RAD = Math.PI / 180;

/** Geodetic lng/lat (degrees) and ellipsoidal height (m) to ECEF metres. */
export function ecefFromLngLat(lng, lat, h = 0) {
  const l = lng * RAD, p = lat * RAD;
  const sp = Math.sin(p), cp = Math.cos(p);
  const n = WGS84_A / Math.sqrt(1 - WGS84_E2 * sp * sp);
  return [(n + h) * cp * Math.cos(l), (n + h) * cp * Math.sin(l), (n * (1 - WGS84_E2) + h) * sp];
}

/** ECEF metres to { lng, lat, h } (Bowring, one iteration is plenty here). */
export function lngLatFromEcef([x, y, z]) {
  const a = WGS84_A, e2 = WGS84_E2, b = a * Math.sqrt(1 - e2), ep2 = (a * a - b * b) / (b * b);
  const p = Math.hypot(x, y), th = Math.atan2(z * a, p * b);
  const lat = Math.atan2(z + ep2 * b * Math.sin(th) ** 3, p - e2 * a * Math.cos(th) ** 3);
  const n = a / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
  return { lng: Math.atan2(y, x) / RAD, lat: lat / RAD, h: p / Math.cos(lat) - n };
}

/** East, north, up unit vectors (ECEF) at a geodetic lng/lat. */
export function enuAxes(lng, lat) {
  const l = lng * RAD, p = lat * RAD;
  const sl = Math.sin(l), cl = Math.cos(l), sp = Math.sin(p), cp = Math.cos(p);
  return { east: [-sl, cl, 0], north: [-sp * cl, -sp * sl, cp], up: [cp * cl, cp * sl, sp] };
}

/**
 * ECEF -> local metres at an anchor: x east, y north, z up, origin at the
 * anchor's lng/lat at ellipsoidal height h0 (the effect contract's `world`
 * frame, R6: "metres from the effect's anchor: x east, y north, z up").
 */
export function ecefToEnu(lng, lat, h0) {
  const o = ecefFromLngLat(lng, lat, h0);
  const { east: e, north: n, up: u } = enuAxes(lng, lat);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  // rows e, n, u; column-major storage
  return Float64Array.from([
    e[0], n[0], u[0], 0,
    e[1], n[1], u[1], 0,
    e[2], n[2], u[2], 0,
    -dot(e, o), -dot(n, o), -dot(u, o), 1,
  ]);
}

/**
 * Local ENU metres at the anchor -> MapLibre's Mercator world (x east and y
 * south in 0..1, z up in Mercator units): what `defaultProjectionData.mainMatrix`
 * takes on the `mercator` variant. One metre scale at the anchor (the
 * MapLibre three.js examples' model transform); the anchor follows the map
 * centre, so the scale error stays under a metre across a city tileset.
 */
export function enuToMercator(lng, lat, MercatorCoordinate) {
  const mc = MercatorCoordinate.fromLngLat([lng, lat], 0);
  const s = mc.meterInMercatorCoordinateUnits();
  return Float64Array.from([s, 0, 0, 0, 0, -s, 0, 0, 0, 0, s, 0, mc.x, mc.y, 0, 1]);
}

/**
 * Local ENU metres at the anchor -> MapLibre's unit-sphere globe space
 * (x = sin(lng)cos(lat), y = sin(lat), z = cos(lng)cos(lat); the globe
 * variant's `mainMatrix` takes these). Spherical, as MapLibre's globe is.
 */
export function enuToGlobe(lng, lat) {
  const l = lng * RAD, p = lat * RAD, R = MAPLIBRE_EARTH_RADIUS;
  const sl = Math.sin(l), cl = Math.cos(l), sp = Math.sin(p), cp = Math.cos(p);
  const up = [sl * cp, sp, cl * cp];
  const east = [cl, 0, -sl];
  const north = [-sl * sp, cp, -cl * sp];
  return Float64Array.from([
    east[0] / R, east[1] / R, east[2] / R, 0,
    north[0] / R, north[1] / R, north[2] / R, 0,
    up[0] / R, up[1] / R, up[2] / R, 0,
    up[0], up[1], up[2], 1,
  ]);
}

/** `i.sun` from a MapLibre light, mirroring @maplibre-yaml/effects light.ts (sunFromLight). */
export function sunFromLight(light, bearing) {
  const pos = light?.position ?? [1.15, 210, 30];
  if (!Array.isArray(pos) || pos.length !== 3) return [0, 0, 1];
  const a = ((light?.anchor ?? "viewport") === "viewport" ? pos[1] + bearing : pos[1]) * RAD;
  const p = pos[2] * RAD;
  return [Math.sin(p) * Math.sin(a), Math.sin(p) * Math.cos(a), Math.cos(p)];
}
