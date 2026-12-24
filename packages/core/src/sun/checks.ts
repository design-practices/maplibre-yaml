/**
 * @file What the parser says about `light.sun`, and where (ml-3mwb U3, R1; U6, R4)
 * @module @maplibre-yaml/core/sun/checks
 *
 * @description
 * The entry's zod shape (`LightSchema.sun`) holds the keys, the types and
 * the date and time patterns; these are the rules that need the `sun`
 * chunk's code, each an error at its own line:
 *
 * | Authored | Error at |
 * | --- | --- |
 * | `position` beside `sun` (the sun sets it) | `position` |
 * | an `anchor` other than `map` beside `sun` (the sun is fixed to the world) | `anchor` |
 * | `azimuth`/`altitude` beside `date`/`time`/`timezone` | `azimuth` (or `altitude`) |
 * | one of `azimuth`, `altitude` without the other; neither form | `sun` |
 * | an `altitude` outside −90…90 | `altitude` |
 * | a `time` that isn't one; a `date` that isn't a calendar day | the key |
 * | a `date` beside a full date-time; no date at all; no time | `date` / `sun` |
 * | no `timezone` and no offset in `time` (D2); both | `sun` / `timezone` |
 * | a `timezone` Intl doesn't know | `timezone` |
 * | an `at` outside [−180…180, −90…90]; no `at` and no map centre | `at` / `sun` |
 * | a `{word}` in `date` / `time` that is no `type: time` parameter's key (U6) | the key |
 * | a time parameter's value (or `state:` default) that, filled in, isn't a date / time (U6, AE8) | the first such value |
 *
 * Its errors replace the schema's at the same path (a `time: "3pm"` fails
 * the pattern too), so each mistake reads once, in these words.
 */

import type { Document, LineCounter } from "yaml";
import { positionForKey, positionForPath } from "../parser/validation-utils";
import { SUN_TEMPLATED, SUN_WORD } from "./light";
import { BAD_TIME, isTimeZone, parseSunDate, parseSunTime } from "./time";

/** An error this check found (the parser's ParseError shape). */
export interface SunCheckError {
  path: string;
  message: string;
  line?: number;
  column?: number;
}

type Obj = Record<string, unknown>;
type Path = (string | number)[];
const isObject = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const show = (v: unknown): string => JSON.stringify(v) ?? String(v);

const ZONE_HELP = "an IANA name such as America/New_York, UTC, or an offset such as -04:00";

/**
 * The problems of one `light` block with a `sun`, as `[key, message]`: the
 * key under `light` (`"position"`, `"sun"`, `"sun.time"` …).
 *
 * @param center - the map's initial centre, where a sun without `at` stands
 */
export function sunProblems(light: Obj, center: unknown): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const sun = light["sun"];
  if (!isObject(sun)) return out;
  if (light["position"] !== undefined) {
    out.push(["position", "light.sun sets the light's position from the sun: remove position, or remove sun and keep position."]);
  }
  if (light["anchor"] !== undefined && light["anchor"] !== "map") {
    out.push([
      "anchor",
      "With light.sun the light is fixed to the map, as the sun is fixed to the world (it doesn't turn with the screen): remove anchor, or write anchor: map.",
    ]);
  }
  const { date, time, timezone, at, azimuth, altitude } = sun;
  const direct = azimuth !== undefined || altitude !== undefined;
  const timed = date !== undefined || time !== undefined || timezone !== undefined;
  if (direct) {
    if (timed) {
      out.push([
        azimuth !== undefined ? "sun.azimuth" : "sun.altitude",
        "light.sun takes either date, time and timezone (the sun computed for that moment) or azimuth and altitude (the sun placed directly), not both.",
      ]);
    } else if (azimuth === undefined || altitude === undefined) {
      out.push(["sun", "light.sun's azimuth and altitude go together: give both (degrees clockwise from north, and degrees above the horizon)."]);
    }
    if (typeof altitude === "number" && (altitude < -90 || altitude > 90)) {
      out.push(["sun.altitude", `light.sun.altitude is degrees above the horizon, between −90 and 90 (got ${altitude}).`]);
    }
  } else if (!timed) {
    out.push(["sun", 'light.sun needs a date and time with a timezone (date: 2026-06-21, time: "15:00", timezone: America/New_York), or azimuth and altitude.']);
  } else {
    const t = typeof time === "string" ? parseSunTime(time) : undefined;
    if (time === undefined) out.push(["sun", 'light.sun needs a time (time: "15:00") beside its date.']);
    else if (typeof time === "string" && !t) out.push(["sun.time", BAD_TIME(time)]);
    if (typeof date === "string" && !parseSunDate(date)) {
      out.push(["sun.date", `light.sun.date: ${show(date)} isn't a date (write YYYY-MM-DD, e.g. "2026-06-21").`]);
    } else if (t?.date && date !== undefined) {
      out.push(["sun.date", `light.sun.time ${show(time)} already has its date: remove date.`]);
    } else if (t && !t.date && date === undefined) {
      out.push(["sun", 'light.sun needs a date (date: 2026-06-21), or a full local date-time in time ("2026-06-21T15:00").']);
    }
    if (t?.offset !== undefined && timezone !== undefined) {
      out.push(["sun.timezone", `light.sun.time ${show(time)} already has its offset: remove timezone, or the offset.`]);
    } else if (typeof timezone === "string" && !isTimeZone(timezone)) {
      out.push(["sun.timezone", `light.sun.timezone: ${show(timezone)} isn't a time zone (write ${ZONE_HELP}).`]);
    } else if (t && t.offset === undefined && timezone === undefined) {
      out.push([
        "sun",
        `light.sun needs a timezone (${ZONE_HELP}), or an offset in time ("15:00-04:00"): ` +
          "the zone isn't inferred from the place.",
      ]);
    }
    if (at === undefined && !Array.isArray(center)) {
      out.push(["sun", "light.sun needs a place: write at: [lng, lat] (the map has no center to default to)."]);
    }
  }
  if (Array.isArray(at) && at.length === 2) {
    const [lng, lat] = at as [unknown, unknown];
    if (typeof lng === "number" && typeof lat === "number" && (Math.abs(lng) > 180 || Math.abs(lat) > 90)) {
      out.push(["sun.at", `light.sun.at is [lng, lat], longitude −180…180 then latitude −90…90 (got ${show(at)}).`]);
    }
  }
  return out;
}

/** What each templated field must parse as, worded for the author. */
const FORMATS = {
  date: { ok: (s: string) => parseSunDate(s) !== undefined, is: 'a date (write YYYY-MM-DD, e.g. "2026-06-21")' },
  time: { ok: (s: string) => parseSunTime(s) !== undefined, is: 'a time (write HH:MM, e.g. "15:00")' },
};

/**
 * The `light.sun` errors of a document: v1 at the root (`light`, centre
 * `config.center`), v2 in the style half (`style.light`, `style.center`).
 * `version` as the source checks take it (1 for a story too).
 *
 * `date` and `time` may name a `type: time` parameter's key as `{key}`
 * (ml-3mwb U6, R4): the declared-key fill rule of source `url`/`tiles`,
 * widened to exactly these two fields. A word that is no time key is an
 * error at the field; otherwise every value of the parameter, and its
 * `state:` default, filled in (the other keys at their defaults) must parse
 * in the field's format, and the first that doesn't is the error, at its
 * own line. The sun's other rules then read the field filled with the
 * defaults, as the first frame is lit.
 */
export function checkSun(value: unknown, version: 1 | 2, positions?: { doc: Document; lineCounter: LineCounter }): SunCheckError[] {
  if (!isObject(value)) return [];
  const holder = version === 2 ? value["style"] : value;
  if (!isObject(holder) || !isObject(holder["light"])) return [];
  const base: Path = version === 2 ? ["style", "light"] : ["light"];
  const config = version === 2 ? holder : value["config"];
  const center = isObject(config) ? config["center"] : undefined;
  const out: SunCheckError[] = [];
  const push = (path: Path, message: string) => {
    const last = path[path.length - 1]!;
    const p = !positions
      ? undefined
      : typeof last === "number"
        ? positionForPath(positions.doc, positions.lineCounter, path)
        : positionForKey(positions.doc, positions.lineCounter, path.slice(0, -1), last);
    out.push({ path: path.join("."), message, ...(p ? { line: p.line, column: p.column } : {}) });
  };

  // The time parameters (v2: `runtime.parameters`, `style.state`), as the time checks read them.
  const light = holder["light"];
  const sun = light["sun"];
  const runtime = version === 2 && isObject(value["runtime"]) ? value["runtime"] : value;
  const paramsPath: Path = version === 2 ? ["runtime", "parameters"] : ["parameters"];
  const statePath: Path = version === 2 ? ["style", "state"] : ["state"];
  const params = isObject(runtime["parameters"]) ? runtime["parameters"] : {};
  const state = isObject(holder["state"]) ? holder["state"] : {};
  const times = new Map<string, unknown[]>();
  for (const [key, meta] of Object.entries(params)) {
    if (isObject(meta) && meta["type"] === "time" && Array.isArray(meta["values"]) && meta["values"].length) times.set(key, meta["values"]);
  }
  const fallback = (key: string) => {
    const entry = state[key];
    return isObject(entry) && entry["default"] !== undefined ? entry["default"] : undefined;
  };
  const frame = (key: string) => {
    const values = times.get(key);
    if (!values) return undefined;
    const d = fallback(key);
    return String(values.includes(d) ? d : values[0]);
  };

  const said = new Set<string>();
  let filled: unknown = sun;
  if (isObject(sun)) {
    const copy: Obj = (filled = { ...sun });
    for (const field of SUN_TEMPLATED) {
      const text = sun[field];
      const keys = typeof text === "string" ? [...text.matchAll(SUN_WORD)].map((m) => m[1]!) : [];
      if (!keys.length) continue;
      const fieldPath = [...base, "sun", field];
      const loose = keys.find((key) => !times.has(key));
      if (loose !== undefined) {
        said.add(`sun.${field}`);
        const named = [...times.keys()].map((k) => `{${k}}`).join(", ");
        push(
          fieldPath,
          `light.sun.${field} names {${loose}}, which is not a type: time parameter's key, so nothing fills it: ` +
            (named ? `use ${named}.` : `declare one under parameters: (type: time, values: […]) with its state: default.`)
        );
        continue;
      }
      const { ok, is } = FORMATS[field];
      const fill = (key: string, v: unknown) => (text as string).replace(SUN_WORD, (_, k: string) => (k === key ? String(v) : frame(k)!));
      const bad = (key: string, v: unknown, path: Path) => {
        said.add(`sun.${field}`);
        const whole = fill(key, v);
        const shown = whole === String(v) ? show(String(v)) : `${show(String(v))} (making it ${show(whole)})`;
        push(path, `light.sun.${field} is filled from time parameter \`${key}\`, but ${shown} isn't ${is}.`);
      };
      for (const key of keys) {
        const values = times.get(key)!;
        const i = values.findIndex((v) => !ok(fill(key, v)));
        if (i >= 0) bad(key, values[i], [...paramsPath, key, "values", i]);
        const d = fallback(key);
        if (d !== undefined && !values.includes(d) && !ok(fill(key, d))) bad(key, d, [...statePath, key, "default"]);
      }
      copy[field] = (text as string).replace(SUN_WORD, (_, k: string) => frame(k)!);
    }
  }
  for (const [key, message] of sunProblems({ ...light, sun: filled }, center)) {
    if (!said.has(key)) push([...base, ...key.split(".")], message);
  }
  return out;
}
