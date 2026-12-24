/**
 * @file `light.sun`'s date, time and zone, and local time to UTC (ml-3mwb U3)
 * @module @maplibre-yaml/core/sun/time
 *
 * @description
 * No timezone database: a named zone converts through the platform's own,
 * by asking `Intl.DateTimeFormat` what the wall clock reads at an instant
 * and correcting for the difference. Ambiguous local times resolve as
 * Temporal's `"compatible"` disambiguation does: a time inside a
 * spring-forward gap (02:30 on the day New York skips from 02:00 to 03:00)
 * is the instant after the gap (03:30 EDT, the wall time read with the
 * offset in force before the change); a time that happens twice on
 * fall-back day is the first of the two.
 *
 * The zone is required (D2): inferring one from `at` would need a timezone
 * database the library doesn't ship. A `time` may instead carry its own
 * offset (`15:00Z`, `15:00-04:00`).
 */

/** A calendar date: year, month (1–12), day. */
export type SunDate = [number, number, number];

/** A parsed `time`: wall-clock fields, the date of a full date-time, and its offset in minutes when it carries one. */
export interface SunTime {
  date?: SunDate;
  hour: number;
  minute: number;
  second: number;
  offset?: number;
}

/** The `light.sun` fields that fix an instant. */
export interface SunInstantFields {
  date?: string;
  time?: string;
  timezone?: string;
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^(?:(\d{4}-\d{2}-\d{2})T)?(\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:\d{2})?$/;
const OFFSET = /^([+-])(\d{2}):(\d{2})$/;

/** `YYYY-MM-DD` as a real calendar day, or undefined. */
export function parseSunDate(text: string): SunDate | undefined {
  const m = DATE.exec(text);
  if (!m) return undefined;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const probe = new Date(Date.UTC(y, mo - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === mo - 1 && probe.getUTCDate() === d ? [y, mo, d] : undefined;
}

/** `Z`, `UTC` or `±HH:MM` as minutes east of UTC, or undefined. */
function parseOffset(text: string): number | undefined {
  if (text === "Z" || text === "UTC") return 0;
  const m = OFFSET.exec(text);
  if (!m || Number(m[2]) > 23 || Number(m[3]) > 59) return undefined;
  return (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
}

/** `HH:MM[:SS]` or `YYYY-MM-DDTHH:MM[:SS]`, each with an optional `Z` / `±HH:MM`, or undefined. */
export function parseSunTime(text: string): SunTime | undefined {
  const m = TIME.exec(text);
  if (!m) return undefined;
  const date = m[1] === undefined ? undefined : parseSunDate(m[1]);
  const [hour, minute, second] = [Number(m[2]), Number(m[3]), Number(m[4] ?? 0)];
  const offset = m[5] === undefined ? undefined : parseOffset(m[5]);
  if ((m[1] !== undefined && !date) || (m[5] !== undefined && offset === undefined) || hour > 23 || minute > 59 || second > 59) return undefined;
  return { ...(date ? { date } : {}), hour, minute, second, ...(offset !== undefined ? { offset } : {}) };
}

const formats = new Map<string, Intl.DateTimeFormat>();

/** The formatter that reads wall-clock time in `zone` (cached), or undefined for a zone Intl doesn't know. */
function wallClock(zone: string): Intl.DateTimeFormat | undefined {
  let format = formats.get(zone);
  if (!format) {
    try {
      format = new Intl.DateTimeFormat("en-US", {
        timeZone: zone,
        hourCycle: "h23",
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "numeric",
        minute: "numeric",
        second: "numeric",
      });
    } catch {
      return undefined;
    }
    formats.set(zone, format);
  }
  return format;
}

/** Whether `zone` is an IANA name Intl knows, `UTC`, or `±HH:MM`. */
export function isTimeZone(zone: string): boolean {
  return parseOffset(zone) !== undefined || (/^[A-Za-z][\w+-]*(?:\/[\w+-]+)*$/.test(zone) && wallClock(zone) !== undefined);
}

/** `zone`'s offset from UTC at the instant `utc`, in milliseconds. */
function offsetAt(format: Intl.DateTimeFormat, utc: number): number {
  const p: Record<string, number> = {};
  for (const { type, value } of format.formatToParts(utc)) p[type] = Number(value);
  return Date.UTC(p["year"]!, p["month"]! - 1, p["day"]!, p["hour"]!, p["minute"]!, p["second"]!) - Math.floor(utc / 1000) * 1000;
}

/**
 * The UTC instant (ms) of a wall-clock reading `wall` (its fields as if
 * UTC, `Date.UTC(...)`) in `format`'s zone, disambiguated as Temporal's
 * `"compatible"` does (the module header).
 */
function wallToUtc(format: Intl.DateTimeFormat, wall: number): number {
  // The offsets either side of any transition near the wall time (transitions are never a day apart).
  const before = offsetAt(format, wall - 86_400_000);
  const after = offsetAt(format, wall + 86_400_000);
  const valid = [wall - before, wall - after].filter((t) => wall - offsetAt(format, t) === t);
  // Both valid: an overlap (or no change), the earlier. Neither: a gap, the wall time at the offset before it.
  return valid.length > 0 ? Math.min(...valid) : wall - before;
}

/** Why `time` can't be read, worded for the author (the parser's checks and the renderer share it). */
export const BAD_TIME = (time: string) =>
  `light.sun.time: "${time}" isn't a time (write HH:MM, e.g. "15:00", or a full local date-time, e.g. "2026-06-21T15:00").`;

/**
 * The UTC instant (ms) `light.sun`'s `date`, `time` and `timezone` name.
 *
 * @throws Error, worded, when they don't name one (the parser refuses such
 *   a document; only a value that bypassed it gets here).
 */
export function sunInstant({ date, time, timezone }: SunInstantFields): number {
  const t = time === undefined ? undefined : parseSunTime(time);
  if (!t) throw new Error(time === undefined ? "light.sun needs a time." : BAD_TIME(time));
  const day = t.date ?? (date === undefined ? undefined : parseSunDate(date));
  if (!day) throw new Error(`light.sun.date: "${String(date)}" isn't a date (write YYYY-MM-DD, e.g. "2026-06-21").`);
  const wall = Date.UTC(day[0], day[1] - 1, day[2], t.hour, t.minute, t.second);
  const offset = t.offset ?? (timezone === undefined ? undefined : parseOffset(timezone));
  if (offset !== undefined) return wall - offset * 60_000;
  const format = timezone === undefined ? undefined : wallClock(timezone);
  if (!format) {
    throw new Error(
      timezone === undefined
        ? "light.sun needs a timezone (an IANA name such as America/New_York, UTC, or an offset such as -04:00)."
        : `light.sun.timezone: "${timezone}" isn't a time zone.`
    );
  }
  return wallToUtc(format, wall);
}
