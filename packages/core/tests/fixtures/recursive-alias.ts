/**
 * Documents whose aliases point back into the value they are part of
 * (ml-e4i), and one whose aliases expand exponentially without a cycle.
 * Shared by tests/parser/recursive-alias.test.ts and its CDN-build twin
 * (recursive-alias.cdn.test.ts); the first is also in the error corpus.
 */

const CONFIG = 'config: { center: [0, 0], zoom: 2, mapStyle: "https://example.com/style.json" }';

export interface RecursiveAliasCase {
  name: string;
  text: string;
  /** The alias that points back: its name, path, line and column. */
  alias: string;
  path: string;
  line: number;
  column: number;
}

export const RECURSIVE_ALIAS_CASES: RecursiveAliasCase[] = [
  {
    name: "a style that contains itself (the report)",
    text: [
      "type: map",
      "config:",
      "  mapStyle: &s",
      "    version: 8",
      "    sources: {}",
      "    layers: []",
      "    extra: *s",
      "layers: []",
      "",
    ].join("\n"),
    alias: "s",
    path: "config.mapStyle.extra",
    line: 7,
    column: 12,
  },
  {
    name: "a layer list that contains itself",
    text: ["type: map", "id: m", CONFIG, "layers: &l [ *l ]", ""].join("\n"),
    alias: "l",
    path: "layers.0",
    line: 4,
    column: 14,
  },
  {
    name: "a source whose data is the source",
    text: ["type: map", "id: m", CONFIG, "sources:", "  quakes: &q", "    type: geojson", "    data: *q", "layers: []", ""].join("\n"),
    alias: "q",
    path: "sources.quakes.data",
    line: 7,
    column: 11,
  },
  {
    name: "a chapter that contains itself",
    text: [
      "type: scrollytelling",
      "id: story",
      CONFIG,
      "chapters:",
      "  - &c",
      "    id: intro",
      "    title: Intro",
      "    center: [0, 0]",
      "    zoom: 2",
      "    next: *c",
      "",
    ].join("\n"),
    alias: "c",
    path: "chapters.0.next",
    line: 10,
    column: 11,
  },
  {
    name: "a merge key that merges the map it is in",
    text: ["type: map", "id: m", CONFIG, "base: &b", "  k: v", "  <<: *b", "layers: []", ""].join("\n"),
    alias: "b",
    path: "base.<<",
    line: 6,
    column: 7,
  },
  {
    name: "a sequence nested inside itself",
    text: ["type: map", "id: m", CONFIG, "extra: &q [1, [2, *q]]", "layers: []", ""].join("\n"),
    alias: "q",
    path: "extra.1.1",
    line: 4,
    column: 19,
  },
  {
    name: "an alias to an outer anchor through an inner one",
    text: ["type: map", "id: m", CONFIG, "outer: &a", "  inner: &b", "    back: *a", "  again: *b", "layers: []", ""].join("\n"),
    alias: "a",
    path: "outer.inner.back",
    line: 6,
    column: 11,
  },
];

/** "Billion laughs": no cycle, but every level repeats the one before nine times. */
export const ALIAS_BOMB = [
  "type: map",
  "id: m",
  CONFIG,
  "a: &a [lol, lol, lol, lol, lol, lol, lol, lol, lol]",
  "b: &b [*a, *a, *a, *a, *a, *a, *a, *a, *a]",
  "c: &c [*b, *b, *b, *b, *b, *b, *b, *b, *b]",
  "d: &d [*c, *c, *c, *c, *c, *c, *c, *c, *c]",
  "e: &e [*d, *d, *d, *d, *d, *d, *d, *d, *d]",
  "f: &f [*e, *e, *e, *e, *e, *e, *e, *e, *e]",
  "g: &g [*f, *f, *f, *f, *f, *f, *f, *f, *f]",
  "h: &h [*g, *g, *g, *g, *g, *g, *g, *g, *g]",
  "i: [*h, *h, *h, *h, *h, *h, *h, *h, *h]",
  "layers: []",
  "",
].join("\n");
