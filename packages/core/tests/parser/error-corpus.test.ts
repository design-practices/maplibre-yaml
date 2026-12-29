/**
 * Error-quality regression corpus.
 *
 * Each fixture under tests/fixtures/error-corpus is a deliberately-broken YAML
 * document. This suite locks in the *quality* of the first surfaced error —
 * its `{ line, column, message }` — so error ergonomics cannot silently regress.
 * When these expectations change, that is a reviewable product-surface change.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { YAMLParser } from "../../src/parser/yaml-parser";
import { parseDocumentText } from "../../src/parser/document-text";

const fixturesDir = join(
  dirname(fileURLToPath(import.meta.url)),
  "../fixtures/error-corpus"
);

interface Expectation {
  file: string;
  blockType: "map" | "scrollytelling" | "unknown";
  path: string;
  line?: number;
  column?: number;
  messageContains: string;
}

const CORPUS: Expectation[] = [
  {
    file: "invalid-longitude.yaml",
    blockType: "map",
    path: "config.center.0",
    line: 4,
    column: 12,
    messageContains: "Value must be <= 180",
  },
  {
    file: "bad-zoom.yaml",
    blockType: "map",
    path: "config.zoom",
    line: 5,
    column: 9,
    messageContains: "Value must be <= 24",
  },
  {
    file: "title-wrong-type.yaml",
    blockType: "map",
    path: "title",
    line: 3,
    column: 8,
    messageContains: "Expected string, got number",
  },
  {
    file: "unknown-layer-type.yaml",
    blockType: "map",
    path: "layers.0",
    line: 8,
    column: 5,
    messageContains:
      'Unknown layer type "circl". Valid types: circle, line, fill, symbol, raster, fill-extrusion, heatmap, hillshade, color-relief, background, flow, field, 3d-tiles. Did you mean "circle"?',
  },
  {
    file: "unknown-source-type.yaml",
    blockType: "map",
    path: "sources.quakes",
    line: 9,
    column: 5,
    messageContains:
      'Unknown source type "geojsn". Valid types: geojson, vector, raster, raster-dem, image, video, grid, 3d-tiles. Did you mean "geojson"?',
  },
  {
    file: "missing-map-config.yaml",
    blockType: "map",
    path: "config",
    line: 1,
    column: 1,
    messageContains: "The document is missing config: — add a config: block with center:, zoom: and mapStyle:.",
  },
  {
    file: "syntax-unterminated-string.yaml",
    blockType: "unknown",
    path: "",
    line: 5,
    column: 1,
    messageContains: "YAML syntax error",
  },
  {
    // Multi-page documents were removed in 0.11 (ml-cxo): one error, at the key.
    file: "pages-document.yaml",
    blockType: "unknown",
    path: "pages",
    line: 1,
    column: 1,
    messageContains:
      "Multi-page documents (pages:) are not supported: write one document per page (type: map or type: scrollytelling); Astro and the web component compose pages.",
  },
  {
    // An alias inside its own anchor (ml-e4i): refused at the alias, not
    // walked for ~13 s into a RangeError.
    file: "recursive-alias.yaml",
    blockType: "unknown",
    path: "config.mapStyle.extra",
    line: 7,
    column: 12,
    messageContains: "`*s` points back into the value it's part of; YAML aliases can't repeat a value inside itself.",
  },
  {
    // The list form never ended at all.
    file: "recursive-alias-list.yaml",
    blockType: "unknown",
    path: "layers.0",
    line: 4,
    column: 14,
    messageContains: "`*l` points back into the value it's part of",
  },
];

describe("error-corpus (regression suite for error quality)", () => {
  for (const expected of CORPUS) {
    it(`${expected.file} → ${expected.messageContains.slice(0, 40)}`, () => {
      const content = readFileSync(join(fixturesDir, expected.file), "utf-8");
      const { blockType, result } = YAMLParser.safeParseAny(content);

      expect(blockType).toBe(expected.blockType);
      expect(result.success).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);

      const first = result.errors[0];
      expect(first.path).toBe(expected.path);
      expect(first.message).toContain(expected.messageContains);
      expect(first.line).toBe(expected.line);
      expect(first.column).toBe(expected.column);
    });
  }
});

describe("error-corpus through the document-text front door (ml-4cn U1)", () => {
  // The front door must not change a YAML diagnostic: same errors, same
  // positions, same text, whether the file is named or the text is sniffed.
  for (const expected of CORPUS) {
    it(`${expected.file} is byte-identical`, async () => {
      const content = readFileSync(join(fixturesDir, expected.file), "utf-8");
      const direct = YAMLParser.safeParseAny(content);
      for (const signals of [{ fileName: expected.file }, {}]) {
        const out = await parseDocumentText(content, { signals });
        expect(out.format).toBe("yaml");
        expect(out.blockType).toBe(direct.blockType);
        expect(out.result.errors).toEqual(direct.result.errors.map((e) => ({ ...e, format: "yaml" })));
        expect(out.result.warnings).toEqual(direct.result.warnings);
      }
    });
  }
});
