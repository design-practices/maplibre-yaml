/**
 * The odd-keys checks (tests/fixtures/odd-keys.ts), registered by
 * `tests/parser/value-documents.test.ts` (npm build's yaml) and
 * `tests/parser/yaml-stringify-stub.cdn.test.ts` (CDN build's, writer
 * stubbed): the same expectations in both, so the builds agree (ml-7qa.5 U5).
 */
import { describe, it, expect } from "vitest";
import { YAMLParser, materializeYamlValue } from "../../src/parser/yaml-parser";
import { parseDocumentText } from "../../src/parser/document-text";
import { ODD_KEYS_MAP, ODD_KEYS_MAP_WARNINGS, ODD_KEYS_VALUES } from "../fixtures/odd-keys";

export function describeOddKeys(): void {
  describe("a key whose value is not a string reads as the text it is written with", () => {
    it.each(ODD_KEYS_VALUES.map((c) => [c.name, c] as const))("%s", (_name, c) => {
      const read = materializeYamlValue(c.text);
      expect(read, JSON.stringify(read)).toEqual({ value: c.value });
    });

    it("an unknown key names it on one line, at the key", async () => {
      const result = YAMLParser.safeParseMapBlock(ODD_KEYS_MAP);
      expect(result.success, JSON.stringify(result.errors)).toBe(true);
      for (const expected of ODD_KEYS_MAP_WARNINGS) {
        const warning = result.warnings.find((w) => w.path === expected.path);
        expect(warning, `${expected.path} in ${JSON.stringify(result.warnings)}`).toMatchObject(expected);
        expect(warning!.message).not.toContain("\n");
      }
      const keys = ODD_KEYS_MAP_WARNINGS.map((w) => w.path.slice("config.".length));
      // The throwing entry point and the document reader read the same keys.
      expect(Object.keys(YAMLParser.parseMapBlock(ODD_KEYS_MAP).config)).toEqual(expect.arrayContaining(keys));
      const read = await parseDocumentText(ODD_KEYS_MAP, { kind: "map" });
      expect(read.success).toBe(true);
      expect(read.warnings.map((w) => w.path)).toEqual(expect.arrayContaining(ODD_KEYS_MAP_WARNINGS.map((w) => w.path)));
    });
  });
}
