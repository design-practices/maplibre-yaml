/**
 * The early start of `chunks/extras.js` for a classified map element
 * (ml-7qa.5 U3): its automatic legend needs the extras, so they download
 * beside `classify` — unless the text turns the legend off (`legend: false`).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const prefetched = vi.hoisted(() => [] as string[][]);
vi.mock("../../src/parser/extension-needs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/parser/extension-needs")>();
  return { ...actual, prefetchExtensions: (names: Iterable<string>) => void prefetched.push([...names]) };
});
// The extras are the runtime's slot (ADR-002 decoders split, step 4): their prefetch goes through its own loader.
vi.mock("../../src/runtime-extensions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/runtime-extensions")>();
  return { ...actual, prefetchRuntimeExtensions: (names: Iterable<string>) => void prefetched.push([...names]) };
});

import { readDocument } from "../../src/components/document-ingest";

const doc = (legend: string) => `type: map
id: m
config: { center: [0, 0], zoom: 2, mapStyle: https://example.com/style.json }
${legend}
layers:
  - { id: l, type: circle, source: { type: geojson, data: { type: FeatureCollection, features: [] } }, classify: { field: pop, breaks: [1, 2] } }
`;

beforeEach(() => void (prefetched.length = 0));

describe("readDocument's prefetch of the extras for a classified map", () => {
  it("starts chunks/extras.js beside classify for the automatic legend", () => {
    readDocument({ text: doc(""), signals: {} }, "map");
    expect(prefetched.flat()).toContain("extras");
  });

  it("not when the text says `legend: false` (review P3.5), nor for a story's text", () => {
    readDocument({ text: doc("legend: false"), signals: {} }, "map");
    expect(prefetched.flat()).not.toContain("extras");
    readDocument({ text: doc(""), signals: {} }, "story");
    expect(prefetched.flat()).not.toContain("extras");
  });
});
