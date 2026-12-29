/**
 * @file WGS84, east/north/up and MapLibre-frame math for the 3D Tiles layer
 * @module @maplibre-yaml/3d-tiles/geo
 *
 * @description
 * No dependencies: plain arrays, so the register entry can carry it without
 * three.js. Matrices are column-major `Float64Array(16)` (gl-matrix's and
 * three's `fromArray` layout). From the spike (ml-u5np), proven against
 * `map.project()` within 1 px at the anchor on Mercator and the globe.
 */

/** WGS84 semi-major axis (m). */
export const WGS84_A = 6378137;
/** WGS84 first eccentricity squared. */
export const WGS84_E2 = 6.69437999014e-3;
/** MapLibre's globe radius (`earthRadius` in maplibre-gl's geo code). */
export const MAPLIBRE_EARTH_RADIUS = 6371008.8;
const RAD = Math.PI / 180;

/** Geodetic lng/lat (degrees) and ellipsoidal height (m) to ECEF metres. */
export function ecefFromLngLat(lng: number, lat: number, h = 0): [number, number, number] {
  const l = lng * RAD;
  const p = lat * RAD;
  const sp = Math.sin(p);
  const cp = Math.cos(p);
  const n = WGS84_A / Math.sqrt(1 - WGS84_E2 * sp * sp);
  return [(n + h) * cp * Math.cos(l), (n + h) * cp * Math.sin(l), (n * (1 - WGS84_E2) + h) * sp];
}

/** ECEF metres to geodetic `{ lng, lat, h }` (Bowring; one step is plenty here). */
export function lngLatFromEcef(p3: readonly [number, number, number]): { lng: number; lat: number; h: number } {
  const [x, y, z] = p3;
  const a = WGS84_A;
  const e2 = WGS84_E2;
  const b = a * Math.sqrt(1 - e2);
  const ep2 = (a * a - b * b) / (b * b);
  const p = Math.hypot(x, y);
  const th = Math.atan2(z * a, p * b);
  const lat = Math.atan2(z + ep2 * b * Math.sin(th) ** 3, p - e2 * a * Math.cos(th) ** 3);
  const n = a / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
  return { lng: Math.atan2(y, x) / RAD, lat: lat / RAD, h: p / Math.cos(lat) - n };
}

/** East, north and up unit vectors (ECEF) at a geodetic lng/lat. */
export function enuAxes(lng: number, lat: number): { east: number[]; north: number[]; up: number[] } {
  const l = lng * RAD;
  const p = lat * RAD;
  const sl = Math.sin(l);
  const cl = Math.cos(l);
  const sp = Math.sin(p);
  const cp = Math.cos(p);
  return { east: [-sl, cl, 0], north: [-sp * cl, -sp * sl, cp], up: [cp * cl, cp * sl, sp] };
}

/**
 * ECEF to local metres at an anchor: x east, y north, z up, the origin at
 * the anchor's lng/lat at ellipsoidal height `h0` (the effect contract's
 * `world` frame).
 */
export function ecefToEnu(lng: number, lat: number, h0: number): Float64Array {
  const o = ecefFromLngLat(lng, lat, h0);
  const { east: e, north: n, up: u } = enuAxes(lng, lat);
  const dot = (a: number[], b: number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  // rows e, n, u; column-major storage
  return Float64Array.from([
    e[0]!, n[0]!, u[0]!, 0,
    e[1]!, n[1]!, u[1]!, 0,
    e[2]!, n[2]!, u[2]!, 0,
    -dot(e, o), -dot(n, o), -dot(u, o), 1,
  ]);
}

/** What {@link enuToMercator} needs of maplibre-gl's `MercatorCoordinate` (read off the map, never imported). */
export interface MercatorAt {
  x: number;
  y: number;
  /** Mercator units per metre at the coordinate. */
  scale: number;
}

/**
 * MapLibre's Mercator coordinate of a lng/lat, as `MercatorCoordinate.fromLngLat`
 * computes it (x east and y south in 0..1), and its units per metre
 * (`meterInMercatorCoordinateUnits`). Computed here so the package needs no
 * runtime import of maplibre-gl.
 */
export function mercatorAt(lng: number, lat: number): MercatorAt {
  const x = (180 + lng) / 360;
  const y = (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))) / 360;
  // maplibre-gl: 1 / earthCircumference / cos(lat), with earthRadius 6371008.8.
  const scale = 1 / (2 * Math.PI * MAPLIBRE_EARTH_RADIUS) / Math.cos(lat * RAD);
  return { x, y, scale };
}

/**
 * Local east/north/up metres at the anchor to MapLibre's Mercator world (x
 * east and y south in 0..1, z up in Mercator units): what
 * `defaultProjectionData.mainMatrix` takes on the `mercator` variant. One
 * metre scale at the anchor; the anchor follows the map centre, so the
 * scale error stays under a metre across a city tileset.
 */
export function enuToMercator(lng: number, lat: number): Float64Array {
  const { x, y, scale: s } = mercatorAt(lng, lat);
  return Float64Array.from([s, 0, 0, 0, 0, -s, 0, 0, 0, 0, s, 0, x, y, 0, 1]);
}

/**
 * Local east/north/up metres at the anchor to MapLibre's unit-sphere globe
 * space (x = sin(lng)cos(lat), y = sin(lat), z = cos(lng)cos(lat): what the
 * globe variant's `mainMatrix` takes). Spherical, as MapLibre's globe is:
 * sub-pixel near the anchor, a few pixels 100 km out.
 */
export function enuToGlobe(lng: number, lat: number): Float64Array {
  const l = lng * RAD;
  const p = lat * RAD;
  const R = MAPLIBRE_EARTH_RADIUS;
  const sl = Math.sin(l);
  const cl = Math.cos(l);
  const sp = Math.sin(p);
  const cp = Math.cos(p);
  const up = [sl * cp, sp, cl * cp] as const;
  const east = [cl, 0, -sl] as const;
  const north = [-sl * sp, cp, -cl * sp] as const;
  return Float64Array.from([
    east[0] / R, east[1] / R, east[2] / R, 0,
    north[0] / R, north[1] / R, north[2] / R, 0,
    up[0] / R, up[1] / R, up[2] / R, 0,
    up[0], up[1], up[2], 1,
  ]);
}

/** A MapLibre light, as `map.getLight()` returns it. */
export interface LightLike {
  anchor?: unknown;
  position?: unknown;
}

/**
 * The sun's direction (east, north, up; unit) from a MapLibre light: the
 * same reading as `@maplibre-yaml/effects`' `sunFromLight`, so one sun
 * lights the mesh and every effect.
 */
export function sunFromLight(light: LightLike | undefined, bearing: number): [number, number, number] {
  const pos = light?.position ?? [1.15, 210, 30];
  if (!Array.isArray(pos) || pos.length !== 3 || !pos.every((v) => typeof v === "number")) return [0, 0, 1];
  const [, azimuth, polar] = pos as [number, number, number];
  const a = ((light?.anchor ?? "viewport") === "viewport" ? azimuth + bearing : azimuth) * RAD;
  const p = polar * RAD;
  return [Math.sin(p) * Math.sin(a), Math.sin(p) * Math.cos(a), Math.cos(p)];
}

/** Great-circle distance in metres (spherical; for "has the centre moved far"). */
export function distanceMetres(a: { lng: number; lat: number }, b: { lng: number; lat: number }): number {
  const dLat = (b.lat - a.lat) * RAD;
  const dLng = (b.lng - a.lng) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLng / 2) ** 2;
  return 2 * MAPLIBRE_EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)));
}
