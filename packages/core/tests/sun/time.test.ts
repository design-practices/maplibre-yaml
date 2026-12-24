/**
 * @file `light.sun`'s date, time and zone: the formats, and local time to UTC through Intl (ml-3mwb U3)
 */
import { describe, it, expect } from "vitest";
import { isTimeZone, parseSunDate, parseSunTime, sunInstant } from "../../src/sun/time";

const at = (iso: string) => Date.parse(iso);

describe("formats", () => {
  it("dates: YYYY-MM-DD, real calendar days only", () => {
    expect(parseSunDate("2026-06-21")).toEqual([2026, 6, 21]);
    expect(parseSunDate("2024-02-29")).toEqual([2024, 2, 29]);
    for (const bad of ["2026-13-01", "2026-02-30", "2025-02-29", "2026-6-21", "21/06/2026", "2026-00-10", ""]) {
      expect(parseSunDate(bad), bad).toBeUndefined();
    }
  });

  it("times: HH:MM[:SS], or a full local date-time, with an optional Z or ±HH:MM", () => {
    expect(parseSunTime("15:00")).toEqual({ hour: 15, minute: 0, second: 0 });
    expect(parseSunTime("06:30:15")).toEqual({ hour: 6, minute: 30, second: 15 });
    expect(parseSunTime("2026-06-21T15:00")).toEqual({ date: [2026, 6, 21], hour: 15, minute: 0, second: 0 });
    expect(parseSunTime("15:00Z")).toEqual({ hour: 15, minute: 0, second: 0, offset: 0 });
    expect(parseSunTime("15:00+05:30")).toEqual({ hour: 15, minute: 0, second: 0, offset: 330 });
    expect(parseSunTime("2026-06-21T15:00:00-04:00")).toEqual({ date: [2026, 6, 21], hour: 15, minute: 0, second: 0, offset: -240 });
    for (const bad of ["3pm", "25:00", "15:60", "15", "15:00:61", "2026-02-30T10:00", "f000", "15:00+25:00"]) {
      expect(parseSunTime(bad), bad).toBeUndefined();
    }
  });

  it("zones: IANA names, UTC and ±HH:MM; an unknown name is not one", () => {
    for (const ok of ["America/New_York", "Europe/London", "UTC", "+05:30", "-03:00", "Pacific/Kiritimati"]) expect(isTimeZone(ok), ok).toBe(true);
    for (const bad of ["Mars/Olympus_Mons", "America/Gotham", "+5", "", "+24:00"]) expect(isTimeZone(bad), bad).toBe(false);
  });
});

describe("sunInstant: local time to UTC", () => {
  it("an IANA zone, in summer and in winter", () => {
    expect(sunInstant({ date: "2026-06-21", time: "15:00", timezone: "America/New_York" })).toBe(at("2026-06-21T19:00:00Z"));
    expect(sunInstant({ date: "2026-12-21", time: "15:00", timezone: "America/New_York" })).toBe(at("2026-12-21T20:00:00Z"));
    expect(sunInstant({ date: "2026-06-21", time: "12:00", timezone: "Asia/Kolkata" })).toBe(at("2026-06-21T06:30:00Z"));
  });

  it("UTC and fixed offsets", () => {
    expect(sunInstant({ date: "2026-06-21", time: "15:00", timezone: "UTC" })).toBe(at("2026-06-21T15:00:00Z"));
    expect(sunInstant({ date: "2026-06-21", time: "15:00", timezone: "+05:30" })).toBe(at("2026-06-21T09:30:00Z"));
    expect(sunInstant({ date: "2026-06-21", time: "15:00", timezone: "-03:00" })).toBe(at("2026-06-21T18:00:00Z"));
  });

  it("a time carrying its own offset needs no timezone (D2); a full date-time needs no date", () => {
    expect(sunInstant({ date: "2026-06-21", time: "15:00Z" })).toBe(at("2026-06-21T15:00:00Z"));
    expect(sunInstant({ time: "2026-06-21T15:00", timezone: "Europe/London" })).toBe(at("2026-06-21T14:00:00Z"));
    expect(sunInstant({ time: "2026-06-21T15:00:30+02:00" })).toBe(at("2026-06-21T13:00:30Z"));
  });

  it("date-line zones: Kiritimati (UTC+14) and Pago Pago (UTC−11)", () => {
    expect(sunInstant({ date: "2026-01-01", time: "00:00", timezone: "Pacific/Kiritimati" })).toBe(at("2025-12-31T10:00:00Z"));
    expect(sunInstant({ date: "2026-01-01", time: "00:00", timezone: "Pacific/Pago_Pago" })).toBe(at("2026-01-01T11:00:00Z"));
  });

  it("the DST gap: 02:30 on spring-forward day is the instant after the gap (03:30 EDT)", () => {
    expect(sunInstant({ date: "2026-03-08", time: "02:30", timezone: "America/New_York" })).toBe(at("2026-03-08T07:30:00Z"));
    expect(sunInstant({ date: "2026-03-29", time: "01:30", timezone: "Europe/London" })).toBe(at("2026-03-29T01:30:00Z"));
  });

  it("the DST overlap: 01:30 on fall-back day is the first of the two (EDT)", () => {
    expect(sunInstant({ date: "2026-11-01", time: "01:30", timezone: "America/New_York" })).toBe(at("2026-11-01T05:30:00Z"));
  });

  it("throws, worded, on a value the parser would refuse", () => {
    expect(() => sunInstant({ date: "2026-06-21", time: "3pm", timezone: "UTC" })).toThrow(/isn't a time/);
    expect(() => sunInstant({ date: "2026-06-21", time: "15:00", timezone: "Mars/Olympus_Mons" })).toThrow(/isn't a time zone/);
    expect(() => sunInstant({ date: "2026-06-21", time: "15:00" })).toThrow(/timezone/);
  });
});
