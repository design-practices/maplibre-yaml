/**
 * @file An alias that points back into the value it is part of (ml-e4i)
 *
 * `style: &s { extra: *s }` materializes as a cyclic object. A walker over
 * it ran ~13 s and threw `RangeError: Invalid array length` (an object
 * cycle), or never ended (a list cycle, `layers: &l [*l]`). Every entry
 * point now refuses such a document at the alias, in a few milliseconds,
 * as an error (or a throw, from the throwing ones); a value built by a
 * program that contains itself is refused at the inner reference.
 */
import { describe, it, expect } from "vitest";
import { YAMLParser, type ValueSource } from "../../src/parser/yaml-parser";
import { parseDocumentText } from "../../src/parser/document-text";
import { readDocumentValue } from "../../src/parser/document-value";
import { classifyNeededBy } from "../../src/parser/extension-needs";
import { RECURSIVE_ALIAS_CASES, ALIAS_BOMB, type RecursiveAliasCase } from "../fixtures/recursive-alias";

/** Well under the ~13 s (or forever) a cycle took, with room for a loaded box. */
const QUICK_MS = 1000;

const timed = async <T>(run: () => T | Promise<T>): Promise<T> => {
  const started = performance.now();
  const out = await run();
  expect(performance.now() - started).toBeLessThan(QUICK_MS);
  return out;
};

const isStory = (c: RecursiveAliasCase) => c.text.startsWith("type: scrollytelling");

function expectAtAlias(errors: Array<{ path: string; code?: string; message: string; line?: number; column?: number }>, c: RecursiveAliasCase) {
  expect(errors).toHaveLength(1);
  expect(errors[0]).toMatchObject({ path: c.path, code: "yaml-expansion", line: c.line, column: c.column });
  expect(errors[0]!.message).toBe(
    `\`*${c.alias}\` points back into the value it's part of; YAML aliases can't repeat a value ` +
      "inside itself. Write the repeated part out, or anchor a smaller piece."
  );
}

describe("a recursive alias (ml-e4i)", () => {
  for (const c of RECURSIVE_ALIAS_CASES) {
    describe(c.name, () => {
      it("safeParseAny refuses it at the alias", async () => {
        const { blockType, result } = await timed(() => YAMLParser.safeParseAny(c.text));
        expect(blockType).toBe("unknown");
        expect(result.success).toBe(false);
        expectAtAlias(result.errors, c);
      });

      it("the block's safeParse refuses it at the alias", async () => {
        const result = await timed(() =>
          isStory(c) ? YAMLParser.safeParseScrollytellingBlock(c.text) : YAMLParser.safeParseMapBlock(c.text)
        );
        expect(result.success).toBe(false);
        expectAtAlias(result.errors, c);
      });

      it("the block's throwing parse throws the same words, with the line", async () => {
        const run = () => (isStory(c) ? YAMLParser.parseScrollytellingBlock(c.text) : YAMLParser.parseMapBlock(c.text));
        // Not "YAML syntax error: …": the YAML reads; it can't be expanded (review P3-d).
        const message = await timed(() => {
          try {
            run();
          } catch (error) {
            return (error as Error).message;
          }
          return "(did not throw)";
        });
        expect(message).toBe(
          `\`*${c.alias}\` points back into the value it's part of; YAML aliases can't repeat a value ` +
            `inside itself. Write the repeated part out, or anchor a smaller piece. (line ${c.line}, column ${c.column})`
        );
      });

      it("parseDocumentText refuses it at the alias", async () => {
        const out = await timed(() => parseDocumentText(c.text));
        expect(out.format).toBe("yaml");
        expect(out.result.success).toBe(false);
        expectAtAlias(out.result.errors, c);
      });

      it("readDocumentValue refuses it rather than returning a cyclic value", async () => {
        const out = await timed(() => readDocumentValue(c.text));
        expect(out.success).toBe(false);
        if (!out.success) expectAtAlias(out.errors, c);
      });
    });
  }

  it("JSON text with YAML anchors in it is refused too", async () => {
    const text =
      '{"type": "map", "id": "m", "config": &s {"center": [0, 0], "zoom": 2, ' +
      '"mapStyle": "https://example.com/style.json", "extra": *s}, "layers": []}';
    for (const signals of [{ fileName: "map.json" }, {}]) {
      const out = await timed(() => parseDocumentText(text, { signals }));
      expect(out.result.success).toBe(false);
      expect(out.result.errors[0]).toMatchObject({ path: "config.extra", code: "yaml-expansion", line: 1 });
    }
  });

  it("an alias to a sibling (no cycle) still reads", async () => {
    const text = [
      "type: map",
      "id: m",
      'config: { center: [0, 0], zoom: 2, mapStyle: "https://example.com/style.json" }',
      "sources:",
      "  a: &a { type: geojson, data: { type: FeatureCollection, features: [] } }",
      "  b: *a",
      "layers:",
      "  - &l { id: one, type: circle, source: a }",
      "  - { <<: *l, id: two, source: b }",
      "",
    ].join("\n");
    const { result } = YAMLParser.safeParseAny(text);
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
  });

  it("an alias used as a key inside its own anchor stays a key, its text (as before)", async () => {
    const out = await readDocumentValue("m: &a\n  ? *a\n  : x\n");
    expect(out).toMatchObject({ success: true, value: { m: { "*a": "x" } } });
  });
});

describe("exponential but finite aliases (billion laughs)", () => {
  it("every entry point refuses them under yaml's alias budget, quickly", async () => {
    const expected = {
      code: "yaml-expansion",
      message: "YAML could not be expanded: Excessive alias count indicates a resource exhaustion attack",
    };
    expect((await timed(() => YAMLParser.safeParseAny(ALIAS_BOMB))).result.errors[0]).toMatchObject(expected);
    expect((await timed(() => YAMLParser.safeParseMapBlock(ALIAS_BOMB))).errors[0]).toMatchObject(expected);
    expect((await timed(() => parseDocumentText(ALIAS_BOMB))).result.errors[0]).toMatchObject(expected);
    const read = await timed(() => readDocumentValue(ALIAS_BOMB));
    expect(read.success).toBe(false);
    await timed(() => expect(() => YAMLParser.parseMapBlock(ALIAS_BOMB)).toThrow(/Excessive alias count/));
  });
});

describe("a value that contains itself (ml-e4i)", () => {
  const CONFIG = { center: [0, 0], zoom: 2, mapStyle: "https://example.com/style.json" };

  it("safeParseMapBlockValue refuses a style that contains itself, at the inner reference", async () => {
    const style: Record<string, unknown> = { version: 8, sources: {}, layers: [] };
    style.extra = style;
    const result = await timed(() =>
      YAMLParser.safeParseMapBlockValue({ type: "map", id: "m", config: { ...CONFIG, mapStyle: style }, layers: [] })
    );
    expect(result.success).toBe(false);
    expect(result.errors).toEqual([
      {
        path: "config.mapStyle.extra",
        message:
          "Config could not be validated: this is `config.mapStyle` again, a value it is inside, so it never ends. " +
          "Give it a copy instead of the same object.",
      },
    ]);
  });

  it("safeParseMapBlockValue refuses a layer list that contains itself", async () => {
    const layers: unknown[] = [];
    layers.push(layers);
    const result = await timed(() => YAMLParser.safeParseMapBlockValue({ type: "map", id: "m", config: CONFIG, layers }));
    expect(result.success).toBe(false);
    expect(result.errors[0]).toMatchObject({ path: "layers.0" });
    expect(result.errors[0]!.message).toContain("this is `layers` again");
  });

  it("safeParseMapBlockValue refuses a document that contains itself", async () => {
    const doc: Record<string, unknown> = { type: "map", id: "m", config: CONFIG, layers: [] };
    doc.self = doc;
    const result = await timed(() => YAMLParser.safeParseMapBlockValue(doc));
    expect(result.errors[0]).toMatchObject({ path: "self" });
    expect(result.errors[0]!.message).toContain("this is the whole value again");
  });

  it("safeParseScrollytellingBlockValue refuses a chapter that contains itself", async () => {
    const chapter: Record<string, unknown> = { id: "intro", title: "Intro", center: [0, 0], zoom: 2 };
    chapter.next = chapter;
    const result = await timed(() =>
      YAMLParser.safeParseScrollytellingBlockValue({ type: "scrollytelling", id: "s", config: CONFIG, chapters: [chapter] })
    );
    expect(result.success).toBe(false);
    expect(result.errors[0]).toMatchObject({ path: "chapters.0.next" });
    expect(result.errors[0]!.message).toMatch(/^Story could not be validated: this is `chapters\.0` again/);
  });

  it("a value too deep to walk still returns a result, as before (the check never throws)", () => {
    let deep: unknown = 1;
    for (let i = 0; i < 100_000; i++) deep = { d: deep };
    let result: ReturnType<typeof YAMLParser.safeParseMapBlockValue> | undefined;
    expect(() => {
      result = YAMLParser.safeParseMapBlockValue({ type: "map", id: "m", config: CONFIG, layers: [], metadata: deep });
    }).not.toThrow();
    expect(result!.success).toBe(false);
  });

  it("the same object used twice, with no cycle, still validates", () => {
    const source = { type: "geojson", data: { type: "FeatureCollection", features: [] } };
    const paint = { "circle-color": "#f00" };
    const result = YAMLParser.safeParseMapBlockValue({
      type: "map",
      id: "m",
      config: CONFIG,
      sources: { a: source, b: source },
      layers: [
        { id: "x", type: "circle", source: "a", paint },
        { id: "y", type: "circle", source: "b", paint },
      ],
    });
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
  });

  it("one object shared by 150 layers validates: a program's sharing is not an alias budget (ml-poh)", () => {
    const paint = { "circle-color": "#f00", "circle-radius": 4 };
    const source = { type: "geojson", data: { type: "FeatureCollection", features: [] } };
    const layers = Array.from({ length: 150 }, (_, i) => ({ id: `l${i}`, type: "circle", source: "a", paint }));
    const map = YAMLParser.safeParseMapBlockValue({ type: "map", id: "m", config: CONFIG, sources: { a: source }, layers });
    expect(map.errors).toEqual([]);
    expect(map.success).toBe(true);
    const chapters = Array.from({ length: 150 }, (_, i) => ({ id: `c${i}`, title: "C", center: [0, 0], zoom: 2, layers: { show: [] }, style: paint }));
    const story = YAMLParser.safeParseScrollytellingBlockValue({ type: "scrollytelling", id: "s", config: CONFIG, chapters });
    expect(story.errors.filter((e) => /alias|expanded/i.test(e.message))).toEqual([]);
    // Text keeps yaml's budget and the recursive-alias refusal (ml-e4i).
    expect(YAMLParser.safeParseMapBlock(ALIAS_BOMB).errors[0]).toMatchObject({
      code: "yaml-expansion",
      message: "YAML could not be expanded: Excessive alias count indicates a resource exhaustion attack",
    });
    const recursive = RECURSIVE_ALIAS_CASES[0]!;
    expect(YAMLParser.safeParseMapBlock(recursive.text).errors[0]).toMatchObject({ code: "yaml-expansion", path: recursive.path });
  });

  it("an object shared down a 25-level diamond is refused at once, on every value entry point (ml-poh review)", () => {
    // o = { a: o', b: o' } 25 times: 26 objects, 2^26 values written out.
    // Written out in full it ran out of memory building the document.
    let diamond: unknown = { "circle-radius": 1 };
    for (let i = 0; i < 25; i++) diamond = { a: diamond, b: diamond };
    const source: ValueSource = { positions: { valueAt: () => undefined, keyAt: () => undefined } };
    const quick = <T>(run: () => T): T => {
      const started = performance.now();
      const out = run();
      expect(performance.now() - started).toBeLessThan(100);
      return out;
    };
    const expected = (what: string) => ({
      path: "",
      code: "yaml-expansion",
      message:
        `${what} could not be expanded: the objects it shares more than once come to over 1,000,000 values ` +
        "written out in full, which indicates a resource exhaustion attack. Give it fewer shared objects inside shared objects.",
    });
    const map = quick(() =>
      YAMLParser.safeParseMapBlockValue({ type: "map", id: "m", config: CONFIG, layers: [], metadata: diamond })
    );
    expect(map).toEqual({ success: false, errors: [expected("Config")], warnings: [] });
    const story = quick(() =>
      YAMLParser.safeParseScrollytellingBlockValue({
        type: "scrollytelling",
        id: "s",
        config: CONFIG,
        chapters: [{ id: "c", title: "C", center: [0, 0], zoom: 2, metadata: diamond }],
      })
    );
    expect(story).toEqual({ success: false, errors: [expected("Story")], warnings: [] });
    const any = quick(() =>
      YAMLParser.safeParseAnyValue({ type: "map", id: "m", config: CONFIG, layers: [], metadata: diamond }, source)
    );
    expect(any).toEqual({ blockType: "unknown", result: { success: false, errors: [expected("Document")], warnings: [] } });
  });

  it("a Map or a Set that holds itself gets the value's wording, not an anchor the author never wrote (review P3-b)", () => {
    const map = new Map<string, unknown>([["zoom", 3]]);
    map.set("self", map);
    const set = new Set<unknown>(["a"]);
    set.add(set);
    for (const [metadata, path] of [
      [map, "metadata.self"],
      [set, "metadata.1"],
    ] as const) {
      const result = YAMLParser.safeParseMapBlockValue({ type: "map", id: "m", config: CONFIG, layers: [], metadata });
      expect(result.success).toBe(false);
      expect(result.errors).toEqual([
        {
          path,
          message:
            "Config could not be validated: this is `metadata` again, a value it is inside, so it never ends. " +
            "Give it a copy instead of the same object.",
        },
      ]);
    }
  });

  it("an object that writes itself out as text (toJSON) may refer to itself: it is that text (review P3-c)", () => {
    const titled: Record<string, unknown> = { toJSON: () => "A title" };
    titled.self = titled;
    const result = YAMLParser.safeParseMapBlockValue({ type: "map", id: "m", title: titled, config: CONFIG, layers: [] });
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    expect((result.data as { title?: unknown }).title).toBe("A title");
  });

  it("a valid value is read no more than validation needs: the cycle check runs only to word an error (review P3-a)", () => {
    // Each read of `config` is one walk over the value: the expansion guard
    // (once per object however often it is shared), dates (normalizeDates),
    // then the YAML document built from it. An up-front cycle check was a fourth.
    let reads = 0;
    const value = { type: "map", id: "m", layers: [] } as Record<string, unknown>;
    Object.defineProperty(value, "config", { enumerable: true, get: () => (reads++, CONFIG) });
    expect(YAMLParser.safeParseMapBlockValue(value).success).toBe(true);
    expect(reads).toBe(3);
    reads = 0;
    const story = { type: "scrollytelling", id: "s", chapters: [{ id: "c", title: "C", center: [0, 0], zoom: 2 }] } as Record<string, unknown>;
    Object.defineProperty(story, "config", { enumerable: true, get: () => (reads++, CONFIG) });
    expect(YAMLParser.safeParseScrollytellingBlockValue(story).success).toBe(true);
    expect(reads).toBe(3);
  });

  it("classifyNeededBy ends on a value that contains itself (a layer built by a program)", async () => {
    const layer: Record<string, unknown> = { id: "l", type: "circle", source: "a" };
    layer.metadata = { back: layer, list: [] as unknown[] };
    (layer.metadata as { list: unknown[] }).list.push((layer.metadata as { list: unknown[] }).list);
    expect(await timed(() => classifyNeededBy(layer))).toBeUndefined();
    layer.classify = { method: "quantile" };
    expect(classifyNeededBy(layer)).toBe("classify:");
  });
});
