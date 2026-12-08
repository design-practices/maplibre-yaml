/**
 * @file Documents the reader can't take apart: too deep to read, and the merge fan-out on the throwing path
 *
 * - A document nested a few thousand levels deep (`[[[…]]]`, or indentation
 *   that keeps growing) overflows the stack inside `yaml`'s composer. The
 *   synchronous safe entry points promise never to throw; they threw the
 *   RangeError. They now answer `success: false` with one worded error.
 * - The throwing `parseMapBlock`/`parseScrollytellingBlock` never ran the
 *   merge fan-out guard, so the bomb it refuses on every other path
 *   expanded there unguarded.
 */
import { describe, it, expect } from "vitest";
import { YAMLParser } from "../../src/parser/yaml-parser";
import { parseDocumentText } from "../../src/parser/document-text";
import { readDocumentValue } from "../../src/parser/document-value";

/** Generous on a loaded box; the overflow itself is a few tens of ms. */
const BOUND_MS = 3000;

const HEAD = 'id: m\nconfig: { center: [0, 0], zoom: 2, mapStyle: "https://example.com/style.json" }\n';
const DEPTH = 10_000;

const DOCUMENTS = {
  "a flow list nested past what the reader can take": (type: string) =>
    `type: ${type}\n${HEAD}extra: ${"[".repeat(DEPTH)}${"]".repeat(DEPTH)}\n`,
  "a flow mapping nested past what the reader can take": (type: string) =>
    `type: ${type}\n${HEAD}extra: ${"{a: ".repeat(DEPTH)}1${"}".repeat(DEPTH)}\n`,
  "block indentation that keeps growing": (type: string) => {
    let s = `type: ${type}\n${HEAD}extra:\n`;
    for (let i = 1; i <= 5000; i++) s += `${" ".repeat(i)}k:\n`;
    return s;
  },
};

const TOO_DEEP = {
  path: "",
  code: "yaml-syntax",
  line: 1,
  column: 1,
  message:
    "The document nests lists or mappings too deeply to read. A map document needs only a few levels: " +
    "look for a [ or { that never closes, or indentation that keeps growing.",
};

const timed = async <T>(run: () => T | Promise<T>): Promise<T> => {
  const started = performance.now();
  const out = await run();
  expect(performance.now() - started).toBeLessThan(BOUND_MS);
  return out;
};

describe("a document nested too deeply to read (review E1)", () => {
  for (const [name, make] of Object.entries(DOCUMENTS)) {
    describe(name, () => {
      const map = make("map");
      const story = make("scrollytelling");

      it("safeParseAny, safeParseMapBlock and safeParseScrollytellingBlock answer, rather than throw", async () => {
        const any = await timed(() => YAMLParser.safeParseAny(map));
        expect(any.blockType).toBe("unknown");
        expect(any.result).toEqual({ success: false, errors: [TOO_DEEP], warnings: [] });
        expect(await timed(() => YAMLParser.safeParseMapBlock(map))).toEqual({ success: false, errors: [TOO_DEEP], warnings: [] });
        expect(await timed(() => YAMLParser.safeParseScrollytellingBlock(story))).toEqual({
          success: false,
          errors: [TOO_DEEP],
          warnings: [],
        });
      });

      it("parseDocumentText and readDocumentValue say the same", async () => {
        const out = await timed(() => parseDocumentText(map));
        expect(out.result.errors).toEqual([{ ...TOO_DEEP, format: "yaml" }]);
        const read = await timed(() => readDocumentValue(map));
        expect(read).toEqual({ success: false, errors: [{ ...TOO_DEEP, format: "yaml" }], format: "yaml" });
      });
    });
  }
});

describe("the merge fan-out on the throwing entry points (review E2)", () => {
  const bomb = (type: string) => {
    let s = `type: ${type}\nid: bomb\na0: &a0 { k: v }\n`;
    for (let i = 1; i <= 6; i++) s += `a${i}: &a${i}\n  <<: [${Array.from({ length: 9 }, () => `*a${i - 1}`).join(",")}]\n`;
    return `${s}layers: []\n`;
  };

  it("parseMapBlock and parseScrollytellingBlock refuse it before expanding it, in the same words", async () => {
    for (const run of [() => YAMLParser.parseMapBlock(bomb("map")), () => YAMLParser.parseScrollytellingBlock(bomb("scrollytelling"))]) {
      const message = await timed(() => {
        try {
          run();
        } catch (error) {
          return (error as Error).message;
        }
        return "(did not throw)";
      });
      expect(message).toBe(
        "Unsupported YAML: a merge key with a sequence of aliases (`<<: [*a, *b]`). Merge one map at a time " +
          "(`<<: *base`); chain merges to combine several."
      );
    }
  });
});
