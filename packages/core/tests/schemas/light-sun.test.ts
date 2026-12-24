/**
 * @file `light.sun` at parse (ml-3mwb U3, R1): the shape, and what the parser says, where
 *
 * The zod shape (`LightSchema.sun`) is in the entry, with the date and time
 * patterns; the rules — a real calendar day, a time zone Intl knows, the
 * forms that don't mix, `position` and `anchor: viewport` beside a sun —
 * are the `sun` chunk's checks (sun/checks.ts), loaded by the parser for a
 * document with `light.sun`, and each error names its line.
 */
import { describe, it, expect } from "vitest";
import { parse as parseYAML } from "yaml";
import { YAMLParser } from "../../src/parser";
import { LightSchema } from "../../src/schemas/map.schema";
import { toModel } from "../../src/model/to-model";
import { extensionsNamedIn, extensionsNeededBy } from "../../src/parser/extension-needs";

const v1 = (light: string, center = "  center: [-74.011, 40.7069]\n") => `type: map
id: sun
config:
${center}  zoom: 15
  mapStyle: https://example.com/style.json
light:
${light}layers: []
`;

const v2 = (light: string, center = "  center: [-74.011, 40.7069]\n") => `version: 2
type: map
id: sun
style:
  basemap: https://example.com/style.json
${center}  zoom: 15
  light:
${light
  .split("\n")
  .map((l) => (l ? `  ${l}` : l))
  .join("\n")}`;

const SUN = `  sun:
    date: 2026-06-21
    time: "15:00"
    timezone: America/New_York
`;

const parse = (text: string) => YAMLParser.safeParseMapBlock(text);
const lineOf = (text: string, needle: string) => text.split("\n").findIndex((l) => l.includes(needle)) + 1;

/** The one error at `path`, with its line checked against `needle`'s line. */
function errorAt(text: string, path: string, needle: string) {
  const result = parse(text);
  expect(result.success, JSON.stringify(result.warnings)).toBe(false);
  const errors = result.errors.filter((e) => e.path === path);
  expect(errors, JSON.stringify(result.errors)).toHaveLength(1);
  expect(errors[0]!.line, `${path} line`).toBe(lineOf(text, needle));
  return errors[0]!.message;
}

describe("LightSchema.sun", () => {
  it("accepts the time form and the direct form", () => {
    expect(LightSchema.safeParse({ sun: { date: "2026-06-21", time: "15:00", timezone: "UTC" } }).success).toBe(true);
    expect(LightSchema.safeParse({ sun: { time: "2026-06-21T15:00:30+02:00" } }).success).toBe(true);
    expect(LightSchema.safeParse({ sun: { azimuth: 225, altitude: 30, at: [0, 0] }, color: "#fff", intensity: 0.4 }).success).toBe(true);
  });

  it("refuses an unknown key, a misshapen date or time, and a non-number angle", () => {
    expect(LightSchema.safeParse({ sun: { azimut: 10 } }).success).toBe(false);
    expect(LightSchema.safeParse({ sun: { date: "21/06/2026" } }).success).toBe(false);
    expect(LightSchema.safeParse({ sun: { time: "3pm" } }).success).toBe(false);
    expect(LightSchema.safeParse({ sun: { azimuth: "south" } }).success).toBe(false);
    expect(LightSchema.safeParse({ sun: { at: [0] } }).success).toBe(false);
  });
});

describe("a document with light.sun", () => {
  it("parses, v1 and v2, unquoted YAML dates included, and the model keeps the sun as authored", () => {
    const a = parse(v1(SUN));
    expect(a.errors).toEqual([]);
    const b = parse(v2(SUN));
    expect(b.errors).toEqual([]);
    const model = toModel(a.data as never);
    expect(model.style.light).toEqual({ sun: { date: "2026-06-21", time: "15:00", timezone: "America/New_York" } });
    expect(toModel(b.data as never).style.light).toEqual(model.style.light);
    // An unquoted 15:00 is a string in YAML 1.2 too.
    expect(parse(v1(SUN.replace('"15:00"', "15:00"))).errors).toEqual([]);
  });

  it("the direct form, an offset in the time (no timezone), and a full date-time parse", () => {
    for (const sun of [
      "  sun: { azimuth: 225, altitude: 30 }\n",
      '  sun: { date: 2026-06-21, time: "15:00-04:00" }\n',
      '  sun: { time: "2026-06-21T15:00", timezone: "+05:30" }\n',
      "  sun: { azimuth: 10, altitude: -20, at: [151.2, -33.9] }\n  intensity: 0.4\n  anchor: map\n",
    ]) {
      expect(parse(v1(sun)).errors, sun).toEqual([]);
    }
  });

  it("needs the sun chunk, and the prefetch scan sees it", () => {
    const text = v1(SUN);
    expect(extensionsNeededBy(parseYAML(text), 1)).toEqual(["sun"]);
    expect(extensionsNeededBy(parseYAML(v2(SUN)), 2)).toEqual(["sun"]);
    expect(extensionsNeededBy(parseYAML(v1("  intensity: 0.4\n")), 1)).toEqual([]);
    expect(extensionsNamedIn(text)).toContain("sun");
  });
});

describe("what the parser says, and where", () => {
  it("position beside sun: an error at position", () => {
    const text = v1(`${SUN}  position: [1.15, 210, 30]\n`);
    expect(errorAt(text, "light.position", "position:")).toMatch(/light\.sun sets the light's position/);
  });

  it("anchor: viewport beside sun: an error at anchor (the sun is fixed to the world)", () => {
    const text = v1(`  anchor: viewport\n${SUN}`);
    expect(errorAt(text, "light.anchor", "anchor:")).toMatch(/fixed to the map/);
  });

  it("an unknown IANA zone", () => {
    const text = v1(SUN.replace("America/New_York", "America/Gotham"));
    expect(errorAt(text, "light.sun.timezone", "timezone:")).toMatch(/"America\/Gotham" isn't a time zone/);
  });

  it('time: "3pm" is worded as AE8 words a time', () => {
    const text = v1(SUN.replace('"15:00"', '"3pm"'));
    expect(errorAt(text, "light.sun.time", "time:")).toBe(
      'light.sun.time: "3pm" isn\'t a time (write HH:MM, e.g. "15:00", or a full local date-time, e.g. "2026-06-21T15:00").'
    );
  });

  it("date: 2026-13-01 and 2026-02-30", () => {
    for (const date of ["2026-13-01", "2026-02-30"]) {
      const text = v1(SUN.replace("2026-06-21", date));
      expect(errorAt(text, "light.sun.date", "date:")).toMatch(new RegExp(`"${date}" isn't a date`));
    }
  });

  it("no timezone and no offset in the time (D2)", () => {
    const text = v1(SUN.replace("    timezone: America/New_York\n", ""));
    expect(errorAt(text, "light.sun", "sun:")).toMatch(/needs a timezone/);
  });

  it("a date beside a full date-time, a date without a time, a timezone beside an offset", () => {
    expect(errorAt(v1(SUN.replace('"15:00"', '"2026-06-21T15:00"')), "light.sun.date", "date:")).toMatch(/already has its date/);
    expect(errorAt(v1(SUN.replace('    time: "15:00"\n', "")), "light.sun", "sun:")).toMatch(/needs a time/);
    expect(errorAt(v1(SUN.replace('"15:00"', '"15:00Z"')), "light.sun.timezone", "timezone:")).toMatch(/already has its offset/);
  });

  it("azimuth without altitude, and the two forms mixed", () => {
    expect(errorAt(v1("  sun: { azimuth: 225 }\n"), "light.sun", "sun:")).toMatch(/azimuth and altitude go together/);
    expect(errorAt(v1(`${SUN}    azimuth: 225\n    altitude: 30\n`), "light.sun.azimuth", "azimuth:")).toMatch(/either/);
    expect(errorAt(v1("  sun: {}\n"), "light.sun", "sun:")).toMatch(/date and time|azimuth and altitude/);
  });

  it("an altitude outside ±90, and an `at` that isn't a place", () => {
    expect(errorAt(v1("  sun:\n    azimuth: 10\n    altitude: 120\n"), "light.sun.altitude", "altitude:")).toMatch(/−90 and 90/);
    expect(errorAt(v1(`${SUN}    at: [40.7, -200]\n`), "light.sun.at", "at:")).toMatch(/\[lng, lat\]/);
  });

  it("v2 without a style.center and without at: an error at sun", () => {
    const text = v2(SUN, "");
    expect(errorAt(text, "style.light.sun", "sun:")).toMatch(/at: \[lng, lat\]/);
    // The direct form needs no place.
    expect(parse(v2("  sun: { azimuth: 10, altitude: 20 }\n", "")).errors).toEqual([]);
  });

  it("v2 paths name the style half", () => {
    const text = v2(`${SUN}  position: [1.15, 210, 30]\n`);
    expect(errorAt(text, "style.light.position", "position:")).toMatch(/light\.sun sets/);
  });
});
