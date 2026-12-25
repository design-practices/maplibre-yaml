/**
 * @file `light.sun.date` / `light.sun.time` filled from a time parameter, at parse (ml-3mwb U6, R4, AE8)
 *
 * A `type: time` parameter's values are opaque strings when they fill a
 * source URL. When one fills `light.sun.date` or `.time` (the declared-key
 * fill rule widened to exactly those two fields), every value, and the
 * `state:` default, must parse in the field's format, and a mistake names
 * the line of the first value that doesn't.
 */
import { describe, it, expect } from "vitest";
import { YAMLParser } from "../../src/parser";

const map = (sun: string, parameters: string, state: string) => `type: map
id: sun
config:
  center: [-74.011, 40.7069]
  zoom: 15
  mapStyle: https://example.com/style.json
state:
${state}parameters:
${parameters}light:
  sun:
${sun}layers: []
`;

const HOURS = `  hour:
    type: time
    values: ["06:00", "12:00", "18:00"]
`;
const HOUR_STATE = `  hour: { default: "06:00" }\n`;
const HOURLY = `    date: 2026-06-21
    time: "{hour}"
    timezone: America/New_York
`;

const parse = (text: string) => YAMLParser.safeParseMapBlock(text);
const lineOf = (text: string, needle: string) => text.split("\n").findIndex((l) => l.includes(needle)) + 1;

describe("light.sun templates from a time parameter", () => {
  it("an hourly parameter fills time: the document parses, the template kept", () => {
    const result = parse(map(HOURLY, HOURS, HOUR_STATE));
    expect(result.errors).toEqual([]);
    expect((result.data as any).light.sun.time).toBe("{hour}");
  });

  it("values that are full local date-times fill time without a date", () => {
    const params = `  t:
    type: time
    values: ["2026-06-21T06:00", "2026-12-21T06:00"]
`;
    const sun = `    time: "{t}"\n    timezone: Europe/Rome\n`;
    expect(parse(map(sun, params, `  t: { default: "2026-06-21T06:00" }\n`)).errors).toEqual([]);
  });

  it("a date parameter fills date, a template may sit inside a longer string", () => {
    const params = `  day:
    type: time
    values: ["2026-03-20", "2026-06-21"]
  hh:
    type: time
    values: ["06", "18"]
`;
    const sun = `    date: "{day}"\n    time: "{hh}:30"\n    timezone: UTC\n`;
    const state = `  day: { default: "2026-06-21" }\n  hh: { default: "06" }\n`;
    expect(parse(map(sun, params, state)).errors).toEqual([]);
  });

  it("AE8: a value that isn't a time is an error at the first bad value's line", () => {
    const params = `  run:
    type: time
    values:
      - f000
      - f003
`;
    const text = map(`    date: 2026-06-21\n    time: "{run}"\n    timezone: UTC\n`, params, `  run: { default: f000 }\n`);
    const result = parse(text);
    expect(result.success).toBe(false);
    const errors = result.errors.filter((e) => e.message.includes("is filled from"));
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toContain(
      'light.sun.time is filled from time parameter `run`, but "f000" isn\'t a time (write HH:MM, e.g. "15:00")'
    );
    expect(errors[0]!.path).toBe("parameters.run.values.0");
    expect(errors[0]!.line).toBe(lineOf(text, "- f000"));
    // Said once: not again as a malformed light.sun.time.
    expect(result.errors.filter((e) => e.path === "light.sun.time")).toEqual([]);
  });

  it("a date parameter whose value isn't a date names that value", () => {
    const params = `  day:\n    type: time\n    values: ["2026-06-21", "June 22"]\n`;
    const text = map(`    date: "{day}"\n    time: "12:00"\n    timezone: UTC\n`, params, `  day: { default: "2026-06-21" }\n`);
    const error = parse(text).errors.find((e) => e.path === "parameters.day.values.1");
    expect(error?.message).toContain('light.sun.date is filled from time parameter `day`, but "June 22" isn\'t a date (write YYYY-MM-DD');
    expect(error?.line).toBe(lineOf(text, "June 22"));
  });

  it("{nope}, not a time parameter's key, is an error at time", () => {
    const text = map(`    date: 2026-06-21\n    time: "{nope}"\n    timezone: UTC\n`, HOURS, HOUR_STATE);
    const result = parse(text);
    expect(result.success).toBe(false);
    const errors = result.errors.filter((e) => e.path === "light.sun.time");
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toMatch(/\{nope\}.*not a type: time parameter's key/);
    expect(errors[0]!.message).toContain("hour");
    expect(errors[0]!.line).toBe(lineOf(text, '"{nope}"'));
  });

  it("a state key that is not a time parameter doesn't fill the sun", () => {
    const params = `  year:\n    type: range\n    min: 2000\n    max: 2030\n`;
    const text = map(`    date: 2026-06-21\n    time: "{year}"\n    timezone: UTC\n`, params, `  year: { default: 2010 }\n`);
    const error = parse(text).errors.find((e) => e.path === "light.sun.time");
    expect(error?.message).toMatch(/\{year\}.*not a type: time parameter's key/);
  });

  it("the filled value still obeys the sun's own rules: full date-times beside a date", () => {
    const params = `  t:\n    type: time\n    values: ["2026-06-21T06:00"]\n`;
    const text = map(`    date: 2026-06-21\n    time: "{t}"\n    timezone: UTC\n`, params, `  t: { default: "2026-06-21T06:00" }\n`);
    const error = parse(text).errors.find((e) => e.path === "light.sun.date");
    expect(error?.message).toContain("already has its date");
  });

  it("v2: runtime.parameters and style.state fill style.light.sun", () => {
    const text = `version: 2
type: map
id: sun
style:
  basemap: https://example.com/style.json
  center: [-74.011, 40.7069]
  zoom: 15
  state:
    hour: { default: "06:00" }
  light:
    sun:
      date: 2026-06-21
      time: "{hour}"
      timezone: America/New_York
runtime:
  parameters:
    hour:
      type: time
      values: ["06:00", "7pm"]
`;
    const result = parse(text);
    const error = result.errors.find((e) => e.path === "runtime.parameters.hour.values.1");
    expect(error?.message).toContain('"7pm" isn\'t a time');
    expect(error?.line).toBe(lineOf(text, '"7pm"'));
  });
});
