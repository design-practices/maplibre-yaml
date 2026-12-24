/**
 * Protomaps' hosted basemap (ml-wvt): `mapStyle: { key, flavor?, lang?,
 * glyphs?, sprite? }` is the alternative to `pmtiles:`. Exactly one of
 * key:/pmtiles: — both is an error; neither is valid but warned, since a
 * page may supply the key (`protomaps-key` on <ml-map>, `protomapsKey` on
 * the Astro components). The key itself is never written into a message.
 */
import { describe, it, expect } from "vitest";
import { YAMLParser } from "../../src/parser";
import { MapStyleSchema, isProtomapsKeyWarning } from "../../src/schemas/basemap.schema";

const KEY = "pk_secret_0123456789abcdef";

const v1 = (mapStyle: string) => `
type: map
id: pm
config:
  center: [-73.99, 40.70]
  zoom: 14
  mapStyle:
${mapStyle
  .trim()
  .split("\n")
  .map((l) => `    ${l}`)
  .join("\n")}
layers: []
`;

const parse = (yaml: string) => {
  const result = YAMLParser.safeParseMapBlock(yaml);
  return {
    ok: result.success,
    data: result.data as any,
    errors: result.errors.map((e) => `${e.path}: ${e.message}`),
    warnings: result.warnings,
  };
};

describe("schema: key: as the alternative to pmtiles: (ml-wvt.1)", () => {
  it("accepts key: in v1 mapStyle, v2 basemap and a story's config", () => {
    const one = parse(v1(`key: ${KEY}\nflavor: Dark\nlang: es`));
    expect(one.errors).toEqual([]);
    expect(one.data.config.mapStyle).toEqual({ key: KEY, flavor: "dark", lang: "es" });
    // No neither-warning when the key is there.
    expect(one.warnings.filter(isProtomapsKeyWarning)).toEqual([]);
    const v2 = YAMLParser.safeParseMapBlock(`
version: 2
type: map
id: pm2
style:
  basemap: { key: ${KEY}, flavor: white }
  center: [-73.99, 40.70]
  zoom: 14
  layers: []
`);
    expect(v2.errors).toEqual([]);
    const story = YAMLParser.safeParseScrollytellingBlock(`
type: scrollytelling
id: s
config:
  center: [-73.99, 40.70]
  zoom: 14
  mapStyle: { key: ${KEY}, flavor: grayscale }
chapters:
  - id: one
    title: One
    center: [-73.99, 40.70]
    zoom: 14
`);
    expect(story.errors).toEqual([]);
  });

  it("both key: and pmtiles: is an error that says to pick one, without the key in it", () => {
    const both = parse(v1(`key: ${KEY}\npmtiles: data/nyc.pmtiles`));
    expect(both.ok).toBe(false);
    const text = both.errors.join("\n");
    expect(text).toMatch(/both key: and pmtiles:/);
    expect(text).toMatch(/key: for Protomaps' hosted tiles/);
    expect(text).toMatch(/pmtiles: for a \.pmtiles file/);
    expect(text).not.toContain(KEY);
  });

  it("neither key: nor pmtiles: is valid, with a warning naming key:, pmtiles: and the page-level key", () => {
    const neither = parse(v1("flavor: dark"));
    expect(neither.errors).toEqual([]);
    expect(neither.ok).toBe(true);
    const warning = neither.warnings.find(isProtomapsKeyWarning)!;
    expect(warning).toBeDefined();
    expect(warning.path).toBe("config.mapStyle");
    // A note: a deliberate pattern, never promoted under --strict.
    expect(warning.kind).toBe("note");
    expect(warning.message).toContain("neither key: nor pmtiles:");
    expect(warning.message).toContain("protomaps-key");
    expect(warning.message).toContain("protomapsKey");
    expect(warning.message).toContain("add key:");
    expect(warning.message).toContain("pmtiles:");
    expect(warning.line).toBeGreaterThan(0);
    // v2: the same, at style.basemap.
    const v2 = YAMLParser.safeParseMapBlock(`
version: 2
type: map
id: pm2
style:
  basemap: { flavor: dark }
  center: [-73.99, 40.70]
  zoom: 14
  layers: []
`);
    expect(v2.errors).toEqual([]);
    expect(v2.warnings.find(isProtomapsKeyWarning)?.path).toBe("style.basemap");
    // A story too.
    const story = YAMLParser.safeParseScrollytellingBlock(`
type: scrollytelling
id: s
config:
  center: [-73.99, 40.70]
  zoom: 14
  mapStyle: { flavor: dark }
chapters:
  - id: one
    title: One
    center: [-73.99, 40.70]
    zoom: 14
`);
    expect(story.errors).toEqual([]);
    expect(story.warnings.some(isProtomapsKeyWarning)).toBe(true);
  });

  it("an empty shorthand ({}, or only x- keys) is an error naming key:, pmtiles: and the page key — not the note", () => {
    for (const value of ["{}", "{ x-note: hi }"]) {
      const empty = parse(v1(value));
      expect(empty.ok, value).toBe(false);
      expect(empty.errors.join("\n"), value).toMatch(/is empty.*key:.*pmtiles:.*protomaps-key/);
      expect(empty.warnings.filter(isProtomapsKeyWarning), value).toEqual([]);
    }
  });

  it("a misspelt key: or pmtiles: is one did-you-mean error, not also the neither-warning", () => {
    const keyTypo = parse(v1(`kye: ${KEY}`));
    expect(keyTypo.ok).toBe(false);
    expect(keyTypo.errors).toHaveLength(1);
    expect(keyTypo.errors[0]).toMatch(/kye.*did you mean "key"/);
    expect(keyTypo.errors[0]).not.toContain(KEY);
    expect(keyTypo.warnings.some(isProtomapsKeyWarning)).toBe(false);
    const pmTypo = parse(v1("pmtile: data/nyc.pmtiles"));
    expect(pmTypo.ok).toBe(false);
    expect(pmTypo.errors).toHaveLength(1);
    expect(pmTypo.errors[0]).toMatch(/pmtile.*did you mean "pmtiles"/);
  });

  it("key: must be the key itself: a non-empty string, not a URL — the value never echoed", () => {
    const number = parse(v1("key: 12345"));
    expect(number.ok).toBe(false);
    expect(number.errors.join("\n")).toMatch(/key: .*Protomaps API key/);
    const empty = parse(v1('key: ""'));
    expect(empty.ok).toBe(false);
    expect(empty.errors.join("\n")).toMatch(/not empty/);
    const url = `https://api.protomaps.com/tiles/v4.json?key=${KEY}`;
    const asUrl = parse(v1(`key: "${url}"`));
    expect(asUrl.ok).toBe(false);
    const text = asUrl.errors.join("\n");
    expect(text).toMatch(/key alone.*not a URL/);
    expect(text).not.toContain(KEY);
  });

  it("style keys AND key: is refused rather than guessed at", () => {
    const r = MapStyleSchema.safeParse({ version: 8, sources: {}, layers: [], key: KEY });
    expect(r.success).toBe(false);
    expect(r.error!.issues[0]!.message).toMatch(/both MapLibre style keys .* key: or pmtiles:/);
    expect(r.error!.issues[0]!.message).not.toContain(KEY);
  });

  it("an inline style object is still not read as the shorthand: no unknown-key warnings for version:/sources:/layers:", () => {
    const r = parse(v1("version: 8\nsources: {}\nlayers: []"));
    expect(r.errors).toEqual([]);
    expect(r.warnings.filter((w) => /Unknown key/.test(w.message))).toEqual([]);
    expect(r.warnings.some(isProtomapsKeyWarning)).toBe(false);
  });

  it("an unknown key lists key: among the shorthand's keys", () => {
    const r = parse(v1(`key: ${KEY}\nflavour: dark`));
    expect(r.ok).toBe(false);
    expect(r.errors.join("\n")).toMatch(/It takes key:, pmtiles:, flavor:, lang:, glyphs:, sprite:/);
  });

  it("defaultMapStyle (Astro site-wide defaults) takes key: too", async () => {
    const { GlobalConfigSchema } = await import("../../src/schemas/global-config.schema");
    expect(GlobalConfigSchema.safeParse({ defaultMapStyle: { key: KEY, flavor: "dark" } }).success).toBe(true);
    expect(GlobalConfigSchema.safeParse({ defaultMapStyle: { key: KEY, pmtiles: "x.pmtiles" } }).success).toBe(false);
  });
});

describe("style builder: the hosted TileJSON source for key: (ml-wvt.2)", () => {
  it("one vector source on api.protomaps.com's v4 TileJSON with the key, the same style otherwise", async () => {
    const { protomapsStyle, PROTOMAPS_GLYPHS } = await import("../../src/formats/protomaps-style");
    const { PROTOMAPS_ATTRIBUTION } = await import("../../src/formats/protomaps-basemap");
    const hosted = await protomapsStyle({ key: KEY, flavor: "dark", lang: "es" });
    expect(hosted["sources"]).toEqual({
      protomaps: {
        type: "vector",
        url: `https://api.protomaps.com/tiles/v4.json?key=${KEY}`,
        attribution: PROTOMAPS_ATTRIBUTION,
      },
    });
    expect(hosted["glyphs"]).toBe(PROTOMAPS_GLYPHS);
    expect(hosted["sprite"]).toBe("https://protomaps.github.io/basemaps-assets/sprites/v4/dark");
    const file = await protomapsStyle({ pmtiles: "https://example.org/nyc.pmtiles", flavor: "dark", lang: "es" });
    expect(hosted["layers"]).toEqual(file["layers"]);
    // A key with URL-significant characters is encoded; a page URL changes nothing.
    const odd = await protomapsStyle({ key: "a+b c" }, { pageUrl: "https://u.github.io/my-repo/" });
    expect((odd["sources"] as any).protomaps.url).toBe("https://api.protomaps.com/tiles/v4.json?key=a%2Bb%20c");
  });

  it("a shorthand with neither key: nor pmtiles: is refused plainly, naming the page-level key", async () => {
    const { protomapsStyle } = await import("../../src/formats/protomaps-style");
    await expect(protomapsStyle({ flavor: "dark" })).rejects.toThrow(/neither key: nor pmtiles:.*protomaps-key/);
  });

  it("the page's key wins over the document's, fills a keyless shorthand, and leaves a pmtiles: one alone", async () => {
    const { withPageProtomapsKey } = await import("../../src/schemas/basemap.schema");
    expect(withPageProtomapsKey({ key: KEY, flavor: "dark" }, "page")).toEqual({ key: "page", flavor: "dark" });
    expect(withPageProtomapsKey({ flavor: "dark" }, " page ")).toEqual({ key: "page", flavor: "dark" });
    expect(withPageProtomapsKey({ pmtiles: "x.pmtiles" }, "page")).toEqual({ pmtiles: "x.pmtiles" });
    expect(withPageProtomapsKey({ key: KEY }, "")).toEqual({ key: KEY });
    expect(withPageProtomapsKey({ key: KEY }, null)).toEqual({ key: KEY });
  });

  it("redaction: a hosted URL's key= and the key itself never reach a message", async () => {
    const { redactProtomapsKey } = await import("../../src/formats/protomaps-basemap");
    const message = `AJAXError: Forbidden (403): https://api.protomaps.com/tiles/v4.json?key=${KEY}`;
    expect(redactProtomapsKey(message)).toBe("AJAXError: Forbidden (403): https://api.protomaps.com/tiles/v4.json?key=…");
    expect(redactProtomapsKey(`https://api.protomaps.com/tiles/v4/1/2/3.mvt?key=${KEY}&x=1`)).toBe(
      "https://api.protomaps.com/tiles/v4/1/2/3.mvt?key=…&x=1"
    );
    expect(redactProtomapsKey(`key ${KEY} quoted`, KEY)).toBe("key … quoted");
  });
});
