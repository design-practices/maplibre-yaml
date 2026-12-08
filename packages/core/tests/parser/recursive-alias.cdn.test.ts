/**
 * @file A recursive alias under the CDN build's yaml (ml-e4i)
 *
 * recursive-alias.test.ts's documents, read with `yaml`'s browser build and
 * its writer stubbed, as the CDN build reads them (vitest.config.cdn-yaml.ts):
 * the same error at the alias, quickly, and a value that contains itself
 * refused before it becomes a YAML document.
 */
import { describe, it, expect } from "vitest";
import { YAMLParser } from "../../src/parser/yaml-parser";
import { parseDocumentText } from "../../src/parser/document-text";
import { RECURSIVE_ALIAS_CASES, ALIAS_BOMB } from "../fixtures/recursive-alias";

const QUICK_MS = 1000;

describe("a recursive alias under the CDN build's yaml (ml-e4i)", () => {
  for (const c of RECURSIVE_ALIAS_CASES) {
    it(`${c.name}: refused at the alias`, async () => {
      const started = performance.now();
      const direct = YAMLParser.safeParseAny(c.text);
      const front = await parseDocumentText(c.text);
      expect(performance.now() - started).toBeLessThan(QUICK_MS);
      for (const result of [direct.result, front.result]) {
        expect(result.success).toBe(false);
        expect(result.errors[0]).toMatchObject({ path: c.path, code: "yaml-expansion", line: c.line, column: c.column });
        expect(result.errors[0]!.message).toContain(`\`*${c.alias}\` points back into the value it's part of`);
      }
    });
  }

  it("billion laughs stays under yaml's alias budget", () => {
    const started = performance.now();
    const { result } = YAMLParser.safeParseAny(ALIAS_BOMB);
    expect(performance.now() - started).toBeLessThan(QUICK_MS);
    expect(result.errors[0]).toMatchObject({ code: "yaml-expansion" });
  });

  it("a config value that contains itself is refused", () => {
    const style: Record<string, unknown> = { version: 8, sources: {}, layers: [] };
    style.extra = style;
    const config = { center: [0, 0], zoom: 2, mapStyle: style };
    const result = YAMLParser.safeParseMapBlockValue({ type: "map", id: "m", config, layers: [] });
    expect(result.success).toBe(false);
    expect(result.errors[0]).toMatchObject({ path: "config.mapStyle.extra" });
  });
});
