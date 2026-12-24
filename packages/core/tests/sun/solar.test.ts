/**
 * @file NOAA's solar position, against NOAA's own calculator (ml-3mwb U3, AE1)
 *
 * The fixture records 48 reference positions (four cities × the 2026
 * solstices and equinoxes × three local times) and AE1's Lower Manhattan
 * case, each as NOAA's calculator computes and displays it; its `source`
 * says where they came from. Every one must agree within 0.5° (AE1), both
 * from the UTC instant and through the document's local time and zone.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { solarPosition } from "../../src/sun/solar";
import { sunInstant } from "../../src/sun/time";

interface Reference {
  city: string;
  at: [number, number];
  timezone: string;
  utcOffsetHours: number;
  date: string;
  time: string;
  azimuth: number;
  altitude: number;
}

const fixture = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../fixtures/sun/noaa-reference.json"), "utf8")
) as { source: string; ae1: Reference; cases: Reference[] };

/** The UTC instant of a reference's local date and time, from its recorded offset. */
function utcOf(ref: Reference): number {
  const [y, m, d] = ref.date.split("-").map(Number) as [number, number, number];
  const [hh, mm] = ref.time.split(":").map(Number) as [number, number];
  return Date.UTC(y, m - 1, d, hh, mm) - ref.utcOffsetHours * 3_600_000;
}

/** The smallest angle between two azimuths. */
const azimuthError = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

describe("solarPosition (NOAA)", () => {
  it("the fixture names its source and covers four cities in both hemispheres", () => {
    expect(fixture.source).toMatch(/gml\.noaa\.gov\/grad\/solcalc/);
    expect(new Set(fixture.cases.map((c) => c.city)).size).toBe(4);
    expect(fixture.cases).toHaveLength(48);
    expect(fixture.cases.some((c) => c.at[1] < 0)).toBe(true);
  });

  it("agrees with NOAA within 0.5° on every reference case (and far closer)", () => {
    let worst = 0;
    for (const ref of [fixture.ae1, ...fixture.cases]) {
      const { azimuth, altitude } = solarPosition(utcOf(ref), ref.at[0], ref.at[1]);
      const what = `${ref.city} ${ref.date} ${ref.time}: got ${azimuth.toFixed(2)}/${altitude.toFixed(2)}, NOAA ${ref.azimuth}/${ref.altitude}`;
      expect(azimuthError(azimuth, ref.azimuth), what).toBeLessThanOrEqual(0.5);
      expect(Math.abs(altitude - ref.altitude), what).toBeLessThanOrEqual(0.5);
      worst = Math.max(worst, azimuthError(azimuth, ref.azimuth), Math.abs(altitude - ref.altitude));
    }
    // The same equations: only NOAA's display rounding (0.005°) separates them.
    expect(worst).toBeLessThan(0.01);
  });

  it("AE1: 21 June 2026, 15:00 New York time, Lower Manhattan — through the document's local time and zone", () => {
    const ref = fixture.ae1;
    const utc = sunInstant({ date: ref.date, time: ref.time, timezone: ref.timezone });
    expect(utc).toBe(Date.UTC(2026, 5, 21, 19, 0));
    const { azimuth, altitude } = solarPosition(utc, ref.at[0], ref.at[1]);
    expect(azimuthError(azimuth, 245.33)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(altitude - 59.17)).toBeLessThanOrEqual(0.5);
  });

  it("every reference case through its IANA zone gives the recorded instant", () => {
    for (const ref of fixture.cases) {
      expect(sunInstant({ date: ref.date, time: ref.time, timezone: ref.timezone }), `${ref.city} ${ref.date} ${ref.time}`).toBe(utcOf(ref));
    }
  });

  it("is below the horizon at night, and azimuths stay in [0, 360)", () => {
    // Midnight in London in December: far below.
    const night = solarPosition(Date.UTC(2026, 11, 21, 0, 0), -0.1278, 51.5074);
    expect(night.altitude).toBeLessThan(-50);
    for (let h = 0; h < 24; h++) {
      const { azimuth } = solarPosition(Date.UTC(2026, 2, 20, h), 139.65, 35.68);
      expect(azimuth).toBeGreaterThanOrEqual(0);
      expect(azimuth).toBeLessThan(360);
    }
  });
});
