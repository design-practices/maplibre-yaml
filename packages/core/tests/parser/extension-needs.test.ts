/**
 * The extension slots from a CDN page's side (ml-7qa.5 U2): nothing
 * registered until a document needs it, the chunks asked for side by side,
 * a failed download the one rejection, and the schema slot refusing a
 * `classify:` block rather than passing it while empty.
 */

import { describe, it, expect, afterEach, vi } from "vitest";

// The vitest setup fills the slots (tests/helpers/register-extensions.ts):
// start from fresh modules, so these slots start empty and the seam
// mock below reaches every import. The slots these tests load are the
// document side's, from the document seam (ADR-002 decoders split, step 4).
vi.hoisted(() => vi.resetModules());

vi.mock("../../src/formats/document-loaders", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/formats/document-loaders")>();
  return { ...actual, getDecoder: vi.fn(actual.getDecoder) };
});

import { getDecoder } from "../../src/formats/document-loaders";
import { FormatError, isFormatError } from "../../src/formats/errors";
import { parseDocumentText, readDocumentTextNow } from "../../src/parser/document-text";
import { extensionSlot, emptyExtensionSlotsForTests, ExtensionPending, registerClassifySchema } from "../../src/extension-slots";
import { extensionsNamedIn, withExtensions } from "../../src/parser/extension-needs";
import { LayerSchema } from "../../src/schemas/layer.schema";
import { ClassifySchema } from "../../src/schemas/classify.schema";
import { YAMLParser } from "../../src/parser/yaml-parser";

const realGetDecoder = vi.mocked(getDecoder).getMockImplementation()!;

const HEAD = `type: map
id: m
config: { center: [0, 0], zoom: 2, mapStyle: https://example.com/style.json }
`;
const PLAIN = `${HEAD}sources:\n  a: { type: geojson, url: a.geojson }\nlayers:\n  - { id: l, type: circle, source: a }\n`;
const CLASSIFIED = `${HEAD}sources:\n  a: { type: geojson, url: a.geojson }\nlayers:\n  - { id: l, type: circle, source: a, classify: { field: pop, breaks: [1, 2] } }\n`;
const BOTH = `${HEAD}sources:\n  a: { type: geojson, url: a.fgb }\nlayers:\n  - { id: l, type: circle, source: a, classify: { field: pop, breaks: [1, 2] } }\n`;

const asked = () => vi.mocked(getDecoder).mock.calls.map(([name]) => name);

afterEach(() => {
  emptyExtensionSlotsForTests();
  vi.mocked(getDecoder).mockReset();
  vi.mocked(getDecoder).mockImplementation(realGetDecoder);
});

describe("a page that registered nothing", () => {
  it("starts with empty slots", () => {
    expect(extensionSlot("classify")).toBeUndefined();
    expect(extensionSlot("source-checks")).toBeUndefined();
  });

  it("reads a plain document in the same turn, asking for no chunk", () => {
    const now = readDocumentTextNow(PLAIN, { kind: "map" });
    expect(now).toMatchObject({ success: true, format: "yaml" });
    expect(asked()).toEqual([]);
  });

  it("a classify: document: the synchronous read says not yet and starts the download; the async read loads it and reads", async () => {
    expect(readDocumentTextNow(CLASSIFIED, { kind: "map" })).toBeUndefined();
    expect(asked()).toEqual(["classify"]);
    const read = await parseDocumentText(CLASSIFIED, { kind: "map" });
    expect(read).toMatchObject({ success: true, format: "yaml" });
    expect(extensionSlot("classify")).toBeDefined();
    expect(extensionSlot("source-checks")).toBeUndefined();
  });

  it("asks for every chunk a document needs at once, not one after the other", async () => {
    const held: Array<() => void> = [];
    vi.mocked(getDecoder).mockImplementation(((name: string) =>
      new Promise((resolve) => held.push(() => resolve(realGetDecoder(name as never))))) as never);
    const read = parseDocumentText(BOTH, { kind: "map" });
    await new Promise((r) => setTimeout(r, 10));
    expect(asked().sort()).toEqual(["classify", "source-checks"]);
    for (const release of held) release();
    await expect(read).resolves.toMatchObject({ success: true });
  });

  it("a chunk that can't be downloaded is the one rejection: the chunk's FormatError; the next read asks again", async () => {
    vi.mocked(getDecoder).mockImplementation(((name: string) =>
      Promise.reject(new FormatError({ code: "chunk", format: name as never, url: `chunks/${name}.js`, detail: "offline" }))) as never);
    const error = await parseDocumentText(CLASSIFIED, { kind: "map" }).catch((e: unknown) => e);
    expect(isFormatError(error)).toBe(true);
    expect((error as FormatError).failure).toMatchObject({ code: "chunk", format: "classify", url: "chunks/classify.js" });
    vi.mocked(getDecoder).mockImplementation(realGetDecoder);
    await expect(parseDocumentText(CLASSIFIED, { kind: "map" })).resolves.toMatchObject({ success: true });
  });

  it("withExtensions: at once without a need, a promise with one", async () => {
    expect(withExtensions(() => YAMLParser.safeParseMapBlock(PLAIN))).toMatchObject({ success: true });
    const later = withExtensions(() => YAMLParser.safeParseMapBlock(CLASSIFIED));
    expect(later).toBeInstanceOf(Promise);
    await expect(later).resolves.toMatchObject({ success: true });
  });

  it("the synchronous YAMLParser throws ExtensionPending naming what the document needs", () => {
    expect(() => YAMLParser.safeParseMapBlock(BOTH)).toThrow(ExtensionPending);
    try {
      YAMLParser.safeParseAny(BOTH);
    } catch (error) {
      expect((error as ExtensionPending).names).toEqual(["classify", "source-checks"]);
      expect((error as Error).message).toMatch(/parseDocumentText/);
    }
  });

  it("LayerSchema refuses a classify: block while the slot is empty, and validates it once the schema is registered", () => {
    const layer = { id: "l", type: "circle", source: "a", classify: { field: "pop", breaks: [1] } };
    expect(() => LayerSchema.safeParse(layer)).toThrow(ExtensionPending);
    expect(LayerSchema.safeParse({ id: "l", type: "circle", source: "a" }).success).toBe(true);
    registerClassifySchema(ClassifySchema);
    expect(LayerSchema.safeParse(layer).success).toBe(true);
    expect(LayerSchema.safeParse({ ...layer, classify: { field: "" } }).success).toBe(false);
  });
});

describe("the document card for a chunk the document needed (review P3)", () => {
  it("a download that failed names what the document uses: the key that needed the chunk", async () => {
    const { documentChunkCard } = await import("../../src/components/error-card");
    vi.mocked(getDecoder).mockImplementation(((name: string) =>
      Promise.reject(new FormatError({ code: "chunk", format: name as never, url: `chunks/${name}.js`, detail: "offline" }))) as never);
    const grid = `${HEAD}sources:\n  w: { type: grid, url: w.json, encoding: nullschool-json }\nlayers: []\n`;
    const card = documentChunkCard(await parseDocumentText(grid, { kind: "map" }).catch((e: unknown) => e));
    expect(card.title).toBe("Couldn't read the document");
    expect(card.errors[0]!.message).toContain('source "w" (type: grid)');
    expect(card.errors[0]!.message).toContain("chunks/source-checks.js");
    const classified = documentChunkCard(await parseDocumentText(CLASSIFIED, { kind: "map" }).catch((e: unknown) => e));
    expect(classified.errors[0]!.message).toContain("classify:");
    expect(classified.errors[0]!.message).toContain("chunks/classify.js");
  });

  it("a chunk that loaded but never filled its slot has its own words, not the TOML reader's", async () => {
    const { documentChunkCard } = await import("../../src/components/error-card");
    const card = documentChunkCard(new ExtensionPending(["classify"]));
    expect(card.title).toBe("Couldn't read the document");
    expect(card.errors[0]!.message).not.toMatch(/TOML/);
    expect(card.errors[0]!.message).toContain("chunks/classify.js");
  });
});

describe("JSON Schema emission", () => {
  it("fills the classify slot before converting: the emitted layer schema has the classify: block", async () => {
    expect(extensionSlot("classify")).toBeUndefined();
    const { buildSchemas } = await import("../../scripts/emit-json-schema");
    const map = JSON.stringify(buildSchemas().map);
    expect(extensionSlot("classify")).toBeDefined();
    expect(map).toContain("ColorBrewer (Blues, YlGnBu, RdBu, Set2");
  });
});

describe("the prefetch scan (a hint, never the decision)", () => {
  it("finds classify: and colorRamp: in YAML, JSON and TOML spellings", () => {
    expect(extensionsNamedIn("layers:\n  - classify:\n      field: x")).toEqual(["classify"]);
    expect(extensionsNamedIn('{"layers":[{"classify":{"field":"x"}}]}')).toEqual(["classify"]);
    expect(extensionsNamedIn("[layers.classify]\nfield = 'x'")).toEqual(["classify"]);
    expect(extensionsNamedIn("classify.field = 'x'")).toEqual(["classify"]);
  });

  it("finds a grid, a stac: source, a cloud-native format: or file", () => {
    for (const text of [
      "sources:\n  w: { type: grid }",
      'sources:\n  w:\n    type: "grid"',
      "sources:\n  s:\n    stac: c.json",
      "sources:\n  s:\n    format: geoparquet",
      "sources:\n  s:\n    url: https://x.org/a.pmtiles",
      "sources:\n  s:\n    url: pmtiles://https://x.org/a",
      'sources = { s = { url = "d/parcels.fgb?v=2" } }',
      '{"sources":{"s":{"data":"d.parquet"}}}',
      "sources:\n  s: { type: raster, url: 'dem.TIF' }",
    ]) {
      expect(extensionsNamedIn(text), text).toEqual(["source-checks"]);
    }
  });

  it("finds nothing in a plain document, a Protomaps basemap or a classify-free legend", () => {
    expect(extensionsNamedIn(PLAIN)).toEqual([]);
    expect(extensionsNamedIn(`${HEAD.replace("https://example.com/style.json", "{ pmtiles: basemap.pmtiles }")}layers: []`)).toEqual([]);
    expect(extensionsNamedIn(`${HEAD}legend:\n  title: Key\n  items: [{ label: a, color: red }]\nlayers: []`)).toEqual([]);
  });
});
