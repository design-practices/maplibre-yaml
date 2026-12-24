/**
 * `classify:` and the source checks on first use (ml-7qa.5 U2): every
 * document the parser's corpora and the repository's example documents
 * hold reads the same with the extension slots empty (the CDN entry's
 * start) as with both registered (Node, the npm root entry).
 *
 * - With the slots empty, the synchronous parse either gives the very
 *   result the registered parse gives, or throws `ExtensionPending` naming
 *   exactly the slots `extensionsNeededBy` says the document needs. A rule
 *   too narrow (a document the checks have something to say about, read
 *   without them) fails the first case.
 * - Through the async front door (`parseDocumentText`), which loads what
 *   the document needs, every document reads as the registered parse reads it.
 */

import { describe, it, expect, afterEach } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYAML } from "yaml";
import { YAMLParser, YAML_PARSE_OPTIONS } from "../../src/parser/yaml-parser";
import { parseDocumentText, readDocumentTextNow, type DocumentKind } from "../../src/parser/document-text";
import { emptyExtensionSlotsForTests, isExtensionPending, extensionSlot } from "../../src/extension-slots";
import { extensionsNeededBy, extensionsNamedIn } from "../../src/parser/extension-needs";
import { PARITY_DOCUMENTS } from "../fixtures/parity";

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = join(HERE, "../..");
const REPO = join(PKG_ROOT, "../..");

interface CorpusDocument {
  id: string;
  kind: DocumentKind;
  text: string;
  fileName?: string;
}

/** Document files under `dir` (YAML, TOML, and JSON in the document-format folders). */
function documentFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      if (name === "node_modules" || name === "dist" || name.startsWith(".")) continue;
      const path = join(d, name);
      if (statSync(path).isDirectory()) walk(path);
      else if ([".yaml", ".yml", ".toml"].includes(extname(name)) || (extname(name) === ".json" && /formats|configs/.test(d) && !/\.geo\.json$|geojson/i.test(name))) out.push(path);
    }
  };
  walk(dir);
  return out.sort();
}

const fromFiles = (root: string): CorpusDocument[] =>
  documentFiles(root).map((file) => ({
    id: relative(REPO, file),
    kind: "any" as const,
    text: readFileSync(file, "utf8"),
    fileName: file,
  }));

const HEAD = `type: map
id: m
config:
  center: [10, 42]
  zoom: 4
  mapStyle: https://example.com/style.json
`;

/** Documents the checks have something to say about, beyond the files: each rule's edge. */
const EDGES: CorpusDocument[] = [
  ["grid-both", `sources:\n  w:\n    type: grid\n    url: w.png\n    encoding: rg-uv\n    bounds: [-180, -90, 180, 90]\n    grid: { nx: 2, ny: 2, lo1: 0, la1: 90, dx: 1, dy: 1 }\n    range: [-20, 20]\nlayers: []\n`],
  ["grid-format", `sources:\n  w:\n    type: grid\n    url: w.json\n    encoding: nullschool-json\n    format: geotiff\n    nodata: 0\nlayers:\n  - id: l\n    type: raster\n    source: w\n`],
  ["grid-bands", `sources:\n  w:\n    type: grid\n    url: w.png\n    encoding: scalar-r\n    bounds: [10, -90, -10, 90]\n    bands: [0]\nlayers:\n  - id: l\n    type: circle\n    source: { type: grid, url: x.json, encoding: nullschool-json }\n`],
  ["stac-image", `sources:\n  i:\n    type: image\n    stac: catalog.json\n    coordinates: [[0, 1], [1, 1], [1, 0], [0, 0]]\nlayers: []\n`],
  ["stac-raster-ramp", `sources:\n  r:\n    type: raster\n    stac: { href: c.json, item: a }\n    colorRamp: { palette: viridis, min: 0, max: 1 }\n    load: viewport\n    columns: [a]\nlayers: []\n`],
  ["cog-ramp", `sources:\n  c:\n    type: raster\n    url: dem.tif#color:x\n    tileSize: 512\n    colorRamp: { palette: Set1, min: 5, max: 1, classes: 40 }\n  d:\n    type: raster-dem\n    url: dem.tif\n    encoding: terrarium\n    colorRamp: { palette: virdis, min: 0, max: 1 }\n  e:\n    type: raster\n    url: tiles.png\n    colorRamp: { colors: ["#ff0000", red], min: 0, max: 1 }\nlayers: []\n`],
  ["time-parameter", `state:\n  t: { default: c }\nparameters:\n  t: { type: time, values: [a, 2], labels: [A] }\n  z: { type: time, values: [a] }\nsources:\n  r:\n    type: raster\n    tiles: ["https://x/{t}/{foo}/{z}/{x}/{y}.png"]\nlayers: []\n`],
  ["cloud-mismatch", `sources:\n  f:\n    type: vector\n    url: parcels.fgb\n    refresh: { refreshInterval: 5000 }\n  g:\n    type: geojson\n    url: tiles.pmtiles\n  h:\n    type: geojson\n    url: data.geojson\n    format: geoparquet\n    stream: { url: wss://x }\n  q:\n    type: geojson\n    url: d.parquet\n    columns: [a]\nlayers:\n  - id: l\n    type: circle\n    source: q\n    filter: [">", ["get", "b"], 1]\n`],
  ["classify-method-vector", `sources:\n  v:\n    type: vector\n    url: https://x/tiles.json\nlayers:\n  - id: l\n    type: fill\n    source: v\n    source-layer: s\n    classify: { field: pop, method: jenks, palette: Bluez }\n    filter: ["==", "kind", "park"]\n`],
  ["classify-categories-order", `sources:\n  a:\n    type: geojson\n    data: { type: FeatureCollection, features: [] }\nlegend:\n  items: [{ label: x, color: red }]\nlayers:\n  - id: l\n    type: fill\n    source: a\n    classify:\n      field: code\n      categories:\n        "3": "#ff0000"\n        "1": "#00ff00"\n        "2": "#0000ff"\n      other: hide\n`],
  ["metadata-categories", `sources:\n  a:\n    type: geojson\n    data: { type: FeatureCollection, features: [] }\nlayers:\n  - id: l\n    type: circle\n    source: a\n    metadata: { field: code, categories: { "2": a, "1": b } }\n`],
  ["light-sun", `light:\n  sun: { date: 2026-06-21, time: "15:00", timezone: America/New_York }\n  intensity: 0.4\nlayers: []\n`],
  ["light-sun-errors", `light:\n  anchor: viewport\n  position: [1.15, 210, 30]\n  sun: { date: 2026-02-30, time: "3pm", timezone: Mars/Olympus_Mons, at: [0, 100] }\nlayers: []\n`],
  ["classify-wrong-type", `sources:\n  a:\n    type: geojson\n    data: { type: FeatureCollection, features: [] }\nlayers:\n  - id: l\n    type: raster\n    source: a\n    classify: { field: x, breaks: [1], colors: [red] }\n`],
].map(([name, body]) => ({ id: `edges/${name}`, kind: "map" as const, text: HEAD + body }));

const CORPUS: CorpusDocument[] = [
  ...EDGES,
  ...PARITY_DOCUMENTS.map((d) => ({ id: d.id, kind: d.kind, text: d.text })),
  ...fromFiles(join(PKG_ROOT, "tests/fixtures/error-corpus")),
  ...fromFiles(join(PKG_ROOT, "tests/fixtures/toml")),
  ...fromFiles(join(REPO, "docs/public/configs")),
  ...fromFiles(join(REPO, "examples")),
  ...fromFiles(join(REPO, "packages/cli/test/fixtures")),
  ...fromFiles(join(REPO, "packages/astro/tests/fixtures/documents")),
];

/** The synchronous parse a document's kind takes. */
function parseNow(doc: CorpusDocument): unknown {
  if (doc.kind === "map") return YAMLParser.safeParseMapBlock(doc.text);
  if (doc.kind === "story") return YAMLParser.safeParseScrollytellingBlock(doc.text);
  return YAMLParser.safeParseAny(doc.text);
}

const options = (doc: CorpusDocument) => ({ kind: doc.kind as "any", signals: doc.fileName ? { fileName: doc.fileName } : {} });

/**
 * The value the parser validates, and the version its source checks read
 * it with (2 for a `version: 2` map, else 1): the YAML text materialized
 * as the parser does. Sugar expansion only adds `data:` payloads, which
 * the rules skip.
 */
function valueOf(doc: CorpusDocument): [unknown, 1 | 2] {
  const value = parseYAML(doc.text, YAML_PARSE_OPTIONS) as { version?: unknown } | null;
  return [value, value && typeof value === "object" && value.version === 2 ? 2 : 1];
}

let slots: { restore(): void } | null = null;
afterEach(() => {
  slots?.restore();
  slots = null;
});

describe("the parse-extension corpus", () => {
  it("is big enough to mean something, and uses both extensions", () => {
    expect(CORPUS.length).toBeGreaterThan(300);
    expect(CORPUS.filter((d) => /classify:/.test(d.text)).length).toBeGreaterThan(10);
    expect(CORPUS.filter((d) => /type:\s*grid/.test(d.text)).length).toBeGreaterThan(3);
    expect(CORPUS.filter((d) => /\bstac:/.test(d.text)).length).toBeGreaterThan(3);
    expect(CORPUS.filter((d) => /colorRamp:/.test(d.text)).length).toBeGreaterThan(3);
    expect(CORPUS.filter((d) => /\.(pmtiles|fgb|parquet|tif)\b/.test(d.text)).length).toBeGreaterThan(10);
  });
});

describe("with the slots empty, the synchronous parse is the registered one, or waits", () => {
  it("every corpus document: the same result, or ExtensionPending naming what it needs", () => {
    let waited = 0;
    let same = 0;
    for (const doc of CORPUS) {
      const eager = parseNow(doc);
      const lazy = emptyExtensionSlotsForTests();
      let result: unknown;
      let pending: string[] | undefined;
      try {
        result = parseNow(doc);
      } catch (error) {
        if (!isExtensionPending(error)) throw error;
        pending = error.names;
      } finally {
        lazy.restore();
      }
      if (pending) {
        waited++;
        // Exactly the slots the document's value needs (every slot is empty here).
        expect(pending, doc.id).toEqual(extensionsNeededBy(...valueOf(doc)));
        continue;
      }
      same++;
      expect(result, `${doc.id} read without the extensions differs`).toEqual(eager);
    }
    // Not vacuous either way.
    expect(waited).toBeGreaterThan(50);
    expect(same).toBeGreaterThan(100);
  });

  it("the prefetch scan finds what a waiting document needs, and rarely more", () => {
    let waiting = 0;
    let missed = 0;
    let plain = 0;
    let extra = 0;
    const report: string[] = [];
    for (const doc of CORPUS) {
      const lazy = emptyExtensionSlotsForTests();
      let pending: string[] = [];
      try {
        parseNow(doc);
      } catch (error) {
        if (isExtensionPending(error)) pending = error.names;
        else throw error;
      } finally {
        lazy.restore();
      }
      const scanned = extensionsNamedIn(doc.text);
      if (pending.length > 0) {
        waiting++;
        if (!pending.every((name) => scanned.includes(name as never))) {
          missed++;
          report.push(`missed ${doc.id}: ${pending} vs ${scanned}`);
        }
      } else {
        plain++;
        if (scanned.length > 0) {
          extra++;
          report.push(`extra ${doc.id}: ${scanned}`);
        }
      }
    }
    // A miss costs a round trip (the parse finds it); an extra costs a download.
    expect(missed / waiting, report.join("\n")).toBeLessThan(0.1);
    expect(extra / plain, report.join("\n")).toBeLessThan(0.1);
  });
});

describe("through the async front door, every document reads as the registered parse reads it", () => {
  it("parseDocumentText with the slots empty equals parseDocumentText with them registered", async () => {
    let loaded = 0;
    for (const doc of CORPUS) {
      const eager = await parseDocumentText(doc.text, options(doc));
      slots = emptyExtensionSlotsForTests();
      const now = readDocumentTextNow(doc.text, options(doc));
      const lazy = await parseDocumentText(doc.text, options(doc));
      if (extensionSlot("classify") || extensionSlot("source-checks")) loaded++;
      slots.restore();
      slots = null;
      expect(lazy, doc.id).toEqual(eager);
      // The synchronous read gives the same result whenever it gives one.
      if (now !== undefined) expect(now, `${doc.id} (synchronous read)`).toEqual(eager);
    }
    expect(loaded).toBeGreaterThan(50);
  });
});

describe("extensionsNeededBy agrees with the parse", () => {
  it("a plain document needs nothing; one with classify:, a grid, a stac: or a cloud-native file needs its slot", () => {
    const plain = { type: "map", sources: { a: { type: "geojson", url: "a.geojson" } }, layers: [{ id: "l", type: "circle", source: "a" }] };
    expect(extensionsNeededBy(plain, 1)).toEqual([]);
    expect(extensionsNeededBy({ ...plain, layers: [{ id: "l", type: "circle", source: "a", classify: { field: "x" } }] }, 1)).toEqual(["classify"]);
    expect(extensionsNeededBy({ sources: { g: { type: "grid", url: "w.json", encoding: "nullschool-json" } } }, 1)).toEqual(["source-checks"]);
    expect(extensionsNeededBy({ sources: { s: { type: "geojson", stac: "c.json" } } }, 1)).toEqual(["source-checks"]);
    expect(extensionsNeededBy({ sources: { p: { type: "vector", url: "a.pmtiles" } } }, 1)).toEqual(["source-checks"]);
    expect(extensionsNeededBy({ sources: { c: { type: "raster", url: "a.tif", colorRamp: { min: 0, max: 1 } } } }, 1)).toEqual(["classify", "source-checks"]);
    // v2: the runtime half, under style:.
    expect(extensionsNeededBy({ version: 2, style: { sources: { a: { type: "geojson", data: "a.geojson", runtime: { stream: { url: "wss://x" } } } } } }, 2)).toEqual(["source-checks"]);
    // A data payload is never a document.
    expect(extensionsNeededBy({ sources: { a: { type: "geojson", data: { type: "FeatureCollection", features: [{ properties: { classify: 1, categories: {} } }] } } } }, 1)).toEqual([]);
  });
});
