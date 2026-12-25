/**
 * The tiler worker's streaming FeatureCollection reader (ml-37r.18 U10):
 * whatever chunks the network delivers, it reads the features the main
 * thread's `JSON.parse` + GeoJSON check read, and fails where they fail,
 * with the same kind of failure.
 */
import { describe, it, expect } from "vitest";
import { FeatureCollectionSplitter, SplitError } from "../../src/formats/lib/geojson-split";

const enc = new TextEncoder();

/** What the main thread makes of the text (data/data-fetcher.ts): the features, or why not. */
function mainThread(text: string): unknown[] | "invalid-json" | "not-geojson" {
  let value: unknown;
  try {
    value = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    return "invalid-json";
  }
  const v = value as Record<string, unknown> | null;
  if (v && typeof v === "object" && v["type"] === "Feature") return [v];
  if (v && typeof v === "object" && typeof v["type"] === "string" && /^(Multi)?(Point|LineString|Polygon)$|^GeometryCollection$/.test(v["type"])) {
    return [{ type: "Feature", properties: {}, geometry: v }];
  }
  if (v && typeof v === "object" && v["type"] === "FeatureCollection" && Array.isArray(v["features"])) return v["features"] as unknown[];
  return "not-geojson";
}

/** The splitter over `bytes` cut into chunks at `cuts`. */
function split(bytes: Uint8Array, cuts: number[]): unknown[] | "invalid-json" | "not-geojson" {
  const out: unknown[] = [];
  const s = new FeatureCollectionSplitter((batch) => out.push(...batch));
  try {
    let at = 0;
    for (const cut of [...cuts, bytes.length]) {
      // A copy: the worker's chunks are their own buffers.
      s.push(bytes.slice(at, cut));
      at = cut;
    }
    s.end();
  } catch (error) {
    if (error instanceof SplitError) return error.code;
    throw error;
  }
  return out;
}

const f = (id: number, props: Record<string, unknown>, coords: unknown = [id, id / 2]) => ({
  type: "Feature",
  id,
  properties: props,
  geometry: { type: "Point", coordinates: coords },
});

/** Documents worth reading at every chunking. */
const TRICKY = JSON.stringify({
  type: "FeatureCollection",
  name: "tricky {]",
  bbox: [-1, -2, 3, 4],
  features: [
    f(1, { name: "Zürich 🗺 ünïcödé", quote: 'say "hi" }]{[', slash: "a\\", features: [1, 2], nested: { features: { type: "x" } } }),
    f(2, { empty: "", esc: "\u0000\t\n\\u0041\"\\", deep: [[[{ a: [] }]]] }),
    { type: "Feature", properties: null, geometry: null },
    f(3, { n: -1.5e-7, t: true, z: null }, [[1, 2], [3, 4]]),
  ],
  crs: { type: "name", properties: { name: "urn:ogc:def:crs:OGC:1.3:CRS84" } },
});

describe("FeatureCollectionSplitter", () => {
  it("reads the features JSON.parse reads", () => {
    const bytes = enc.encode(TRICKY);
    expect(split(bytes, [])).toEqual(mainThread(TRICKY));
  });

  it("reads the same whatever byte a chunk ends at (strings, escapes, multi-byte characters, keys)", () => {
    const bytes = enc.encode(TRICKY);
    const want = mainThread(TRICKY);
    for (let cut = 1; cut < bytes.length; cut++) expect(split(bytes, [cut]), `cut at ${cut}`).toEqual(want);
  });

  it("reads a file delivered a byte at a time, and in uneven chunks", () => {
    const bytes = enc.encode(TRICKY);
    const want = mainThread(TRICKY);
    expect(split(bytes, Array.from({ length: bytes.length - 1 }, (_, i) => i + 1))).toEqual(want);
    expect(split(bytes, [3, 4, 17, 18, 19, 100, 101, 250])).toEqual(want);
  });

  it("delivers features in batches as chunks complete them, in file order", () => {
    const features = Array.from({ length: 50 }, (_, i) => f(i, { i }));
    const bytes = enc.encode(JSON.stringify({ type: "FeatureCollection", features }));
    const batches: unknown[][] = [];
    const s = new FeatureCollectionSplitter((batch) => batches.push(batch));
    for (let at = 0; at < bytes.length; at += 256) s.push(bytes.slice(at, at + 256));
    s.end();
    expect(batches.length).toBeGreaterThan(5);
    expect(batches.flat()).toEqual(features);
  });

  it("skips a byte-order mark, even one split across chunks", () => {
    const text = "﻿" + JSON.stringify({ type: "FeatureCollection", features: [f(1, {})] });
    const bytes = enc.encode(text);
    expect(split(bytes, [])).toEqual([f(1, {})]);
    expect(split(bytes, [1, 2])).toEqual([f(1, {})]);
  });

  it("takes `type` after `features`, and keys spelled with escapes", () => {
    const text = '{"features":[{"type":"Feature","properties":{},"geometry":null}],"t\\u0079pe":"FeatureCollection"}';
    expect(split(enc.encode(text), [])).toEqual(mainThread(text));
    const escapedKey = '{"type":"FeatureCollection","feat\\u0075res":[{"type":"Feature","properties":{"a":1},"geometry":null}]}';
    expect(split(enc.encode(escapedKey), [9])).toEqual(mainThread(escapedKey));
  });

  it("reads a single Feature, or a bare geometry, as a one-feature collection", () => {
    for (const doc of [f(7, { a: [1, { features: [] }] }), { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] }]) {
      const text = JSON.stringify(doc);
      const bytes = enc.encode(text);
      for (let cut = 1; cut < bytes.length; cut += 3) expect(split(bytes, [cut])).toEqual(mainThread(text));
    }
  });

  const CASES: [string, string][] = [
    ["truncated", '{"type":"FeatureCollection","features":[{"type":"Feature","properties":{},"geometry":null}'],
    ["truncated mid-feature", '{"type":"FeatureCollection","features":[{"type":"Feature","prop'],
    ["features with no comma between", '{"type":"FeatureCollection","features":[{"type":"Feature","properties":{},"geometry":null} {"type":"Feature","properties":{},"geometry":null}]}'],
    ["a trailing comma in features", '{"type":"FeatureCollection","features":[{"type":"Feature","properties":{},"geometry":null},]}'],
    ["a double comma", '{"type":"FeatureCollection","features":[{"type":"Feature","properties":{},"geometry":null},,{"type":"Feature","properties":{},"geometry":null}]}'],
    ["a broken feature", '{"type":"FeatureCollection","features":[{"type":"Feature","properties":{"a":},"geometry":null}]}'],
    ["a broken member", '{"type":"FeatureCollection","bbox":[1,2,],"features":[]}'],
    ["a broken scalar member", '{"type":"FeatureCollection","n":tru,"features":[]}'],
    ["a missing colon", '{"type" "FeatureCollection","features":[]}'],
    ["a trailing comma in the object", '{"type":"FeatureCollection","features":[],}'],
    ["data after the end", '{"type":"FeatureCollection","features":[]} x'],
    ["no type", '{"features":[{"type":"Feature","properties":{},"geometry":null}]}'],
    ["another type", '{"type":"Topology","features":[{"type":"Feature","properties":{},"geometry":null}]}'],
    ["another type after features", '{"features":[{"type":"Feature","properties":{},"geometry":null}],"type":"Topology"}'],
    ["features not an array", '{"type":"FeatureCollection","features":{"a":1}}'],
    ["an empty collection", '{"type":"FeatureCollection","features":[]}'],
    ["whitespace everywhere", ' \n{ "type" : "FeatureCollection" ,\r\n "features" : [ {"type":"Feature","properties":{},"geometry":null} , {"type":"Feature","properties":{},"geometry":null} ] } \n'],
  ];

  it.each(CASES)("fails or reads as the main thread does: %s", (_name, text) => {
    const bytes = enc.encode(text);
    const want = mainThread(text);
    expect(split(bytes, [])).toEqual(want);
    for (let cut = 1; cut < bytes.length; cut++) expect(split(bytes, [cut]), `cut at ${cut}`).toEqual(want);
  });

  it("refuses an element of features that is not an object as not GeoJSON", () => {
    expect(split(enc.encode('{"type":"FeatureCollection","features":[null]}'), [])).toBe("not-geojson");
  });
});
