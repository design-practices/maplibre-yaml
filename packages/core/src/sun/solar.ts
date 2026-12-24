/**
 * @file Where the sun is, for an instant and a place: NOAA's algorithm (ml-3mwb U3)
 * @module @maplibre-yaml/core/sun/solar
 *
 * @description
 * The equations of NOAA's solar calculator (Global Monitoring Laboratory,
 * https://gml.noaa.gov/grad/solcalc/, after Jean Meeus, *Astronomical
 * Algorithms*): the sun's apparent longitude, declination and the equation of
 * time from the Julian century, then the hour angle at the place, the
 * azimuth and the elevation, with NOAA's atmospheric refraction correction.
 * Good to about 0.01° for dates between 1800 and 2100, far finer than a
 * map's light needs. No dependency and no table: `chunks/sun.js` carries it,
 * loaded only for a document with `light.sun`.
 */

const RAD = Math.PI / 180;
const sin = (deg: number) => Math.sin(deg * RAD);
const cos = (deg: number) => Math.cos(deg * RAD);

/** The sun's direction: degrees clockwise from north, and degrees above the horizon (refraction-corrected). */
export interface SunAngles {
  azimuth: number;
  altitude: number;
}

/** NOAA's refraction correction (degrees) for an elevation above the horizon without atmosphere. */
function refraction(elevation: number): number {
  if (elevation > 85) return 0;
  const te = Math.tan(elevation * RAD);
  const arcsec =
    elevation > 5
      ? 58.1 / te - 0.07 / te ** 3 + 0.000086 / te ** 5
      : elevation > -0.575
        ? 1735 + elevation * (-518.2 + elevation * (103.4 + elevation * (-12.79 + elevation * 0.711)))
        : -20.774 / te;
  return arcsec / 3600;
}

/**
 * The sun's azimuth and altitude seen from `[lng, lat]` at the instant
 * `utc` (milliseconds since the Unix epoch).
 */
export function solarPosition(utc: number, lng: number, lat: number): SunAngles {
  // Julian century from J2000.0.
  const t = (utc / 86_400_000 + 2_440_587.5 - 2_451_545) / 36_525;
  const l0 = (((280.46646 + t * (36000.76983 + t * 0.0003032)) % 360) + 360) % 360;
  const m = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const center = sin(m) * (1.914602 - t * (0.004817 + 0.000014 * t)) + sin(2 * m) * (0.019993 - 0.000101 * t) + sin(3 * m) * 0.000289;
  const omega = 125.04 - 1934.136 * t;
  const lambda = l0 + center - 0.00569 - 0.00478 * sin(omega);
  const seconds = 21.448 - t * (46.815 + t * (0.00059 - t * 0.001813));
  const epsilon = 23 + (26 + seconds / 60) / 60 + 0.00256 * cos(omega);
  const declination = Math.asin(sin(epsilon) * sin(lambda)) / RAD;
  // The equation of time, in minutes.
  const y = Math.tan((epsilon / 2) * RAD) ** 2;
  const eqTime =
    (4 / RAD) *
    (y * sin(2 * l0) - 2 * e * sin(m) + 4 * e * y * sin(m) * cos(2 * l0) - 0.5 * y * y * sin(4 * l0) - 1.25 * e * e * sin(2 * m));
  // True solar time (minutes) at the place, and the hour angle.
  const minutes = (((utc / 60_000) % 1440) + 1440) % 1440;
  const solarTime = (((minutes + eqTime + 4 * lng) % 1440) + 1440) % 1440;
  const hourAngle = solarTime / 4 - 180;
  const cosZenith = Math.min(1, Math.max(-1, sin(lat) * sin(declination) + cos(lat) * cos(declination) * cos(hourAngle)));
  const elevation = 90 - Math.acos(cosZenith) / RAD;
  const azimuth = Math.atan2(sin(hourAngle), cos(hourAngle) * sin(lat) - Math.tan(declination * RAD) * cos(lat)) / RAD + 180;
  return { azimuth: azimuth % 360, altitude: elevation + refraction(elevation) };
}
