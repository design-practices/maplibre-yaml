/**
 * @file On-demand readers and the update engine (ml-7qa.5, 0.9; ml-4ug, 0.10): what the builds emit
 *
 * @description
 * The format libraries behind the seam files (`SEAM_FILES` below: the runtime's
 * src/formats/decoders.ts and the document side's src/formats/document-loaders.ts),
 * and the live-documents update engine that rides the same seam (KTD10), must not
 * be in the main bundle of either build:
 *
 * - CDN: `register.browser.js` statically imports nothing but `maplibre-gl`
 *   (a page with no cloud-native source makes no extra request) and reaches
 *   each library only through `import("./chunks/<name>.js")`; every chunk is
 *   self-contained (it imports nothing back from the bundle, so a renamed or
 *   re-hosted bundle still finds it).
 * - npm: the libraries live in `dist/formats/<name>.js`, reached by
 *   `import()`, never by a static import of an entry.
 *
 * The dist checks skip when dist/ is absent outside CI (presubmit builds
 * first), as in install-footprint.test.ts.
 */

import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { YAML_STRINGIFY_STUB_ERROR } from "../scripts/yaml-stringify-stub";

const PKG_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(PKG_ROOT, "dist");
const read = (f: string) => readFileSync(join(DIST, f), "utf8");

/**
 * The brand leaf (src/brand.ts, ml-0vdf.8): the framework's name wherever a
 * consumer can observe it — constants only, no imports. Every chunk may carry
 * a copy, and a leaf may import it and stay a leaf.
 */
const BRAND_LEAF = "brand.ts";
const isBrandImport = (spec: string) => /(?:^|\/)brand(?:\.js)?$/.test(spec);
const built = existsSync(join(DIST, "register.browser.js")) && existsSync(join(DIST, "index.js"));

if (process.env.CI && !built) {
  throw new Error("dist/ missing under CI — the build step must run before tests");
}

/**
 * The seam files, relative to `src/`: the list `SEAMS` in tsup.config.ts
 * (ADR-002 decoders split, steps 1 and 3). Their `import()`s are the chunks, so they
 * are the one place the main bundle may reach chunk code.
 */
const SEAM_FILES = ["formats/decoders.ts", "formats/document-loaders.ts"];

/** A seam file's text with its comments removed, as tsup.config.ts reads it. */
const seamSource = (file: string) =>
  readFileSync(join(PKG_ROOT, "src", file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/** The seam's on-demand names across every seam file, read the way tsup.config.ts reads them. */
const SEAM_NAMES = SEAM_FILES.flatMap((file) =>
  [...seamSource(file).matchAll(/["']?([a-z0-9][\w-]*)["']?\s*:\s*\(\)\s*=>\s*import\(/g)].map((m) => m[1]!)
);

/**
 * The core-code chunks (`CORE_LOADERS` in each seam file, ml-7qa.5 U0): the
 * library's own code, which in the CDN build reaches core through the host
 * link (scripts/host-link.ts) instead of a hand-written host.
 */
const CORE_NAMES = SEAM_FILES.flatMap((file) =>
  [
    ...(/const CORE_LOADERS = \{([\s\S]*?)\n?\} satisfies/.exec(seamSource(file))?.[1] ?? "").matchAll(
      /["']?([a-z0-9][\w-]*)["']?\s*:\s*\(\)\s*=>\s*import\(/g
    ),
  ].map((m) => m[1]!)
);

/** The registry key the CDN entry publishes its modules under, for this version. */
const HOST_LINK_KEY = `maplibre-yaml/core@${(JSON.parse(readFileSync(join(PKG_ROOT, "package.json"), "utf8")) as { version: string }).version}`;

/** Strings only the libraries contain (their own error messages). */
const LIBRARY_MARKERS: Record<string, string[]> = {
  // `3d-tiles` layers (ml-3mwb.7.17): the host hand-off's notices and the
  // Google attribution block — a document without one downloads none of it.
  "3d-tiles": [
    "on the page to draw it",
    "ml-map-google-attribution-credits",
    "https://tile.googleapis.com/v1/3dtiles/root.json",
  ],
  // The library's own errors, and (bundle headroom U5) the failure path: its
  // classification and the one detail it knows (the words are reader-words').
  pmtiles: [
    "Wrong magic number for PMTiles archive",
    "Server returned no content-length header",
    "missing content-length on 416",
    "didn't let this page read the file size",
  ],
  // The library's own errors, and (bundle headroom U5) the adapter's and its
  // data provider's one detail (the words are reader-words', reader U5).
  flatgeobuf: [
    "Not a FlatGeobuf file",
    "Invalid header size",
    "FlatBuffers: ",
    "its spatial index is malformed",
  ],
  // @protomaps/basemaps (ml-cnv.7): its error and one of its layer ids; and
  // (ml-7qa.5 U3) the style code that moved in with it: the file checks,
  // the right-to-left plugin and the attribution — a map without a
  // Protomaps basemap downloads none of it, one with it no more requests.
  "protomaps-basemap": [
    "Flavor not found",
    "roads_tunnels_highway_casing",
    "doesn't look like a Protomaps basemap",
    "is a Protomaps basemap built with an older tile schema",
    "right-to-left text plugin",
    "https://openstreetmap.org/copyright",
  ],
  // hyparquet, plus fzstd (zstd) — the main bundle names none of these (the
  // adapter's words are reader-words', reader U5).
  geoparquet: [
    'parquet filter requires rowFormat: "object"',
    "parquet requires metadata",
    "invalid zstd data",
    " read for breaks",
  ],
  "geoparquet-brotli": ["copyUncompressedBlockToOutput: not enough bytes", "Invalid size nibble"],
  // The plugin's and geotiff.js's own, and (bundle headroom U5) the
  // adapter's: the CSP worker check and its wording.
  cog: [
    "Invalid COG protocol URL",
    "Server responded with full file",
    "GDAL_NODATA",
    "doesn't allow the background workers COG images are",
    "postMessage(1)",
  ],
  // The update engine (renderer/update): its own wording, which the entry —
  // which decides fallback and runs the queue — never carries.
  update: ["so the document's layer is skipped", "names a layer that comes earlier in the document"],
  // toml-eslint-parser's own errors, and the TOML hints the chunk words
  // (the entry carries neither: YAML and JSON pages download no TOML code).
  toml: ["Trailing comma is not permitted in an inline table", "Unspecified values are invalid", "TOML reads the dots in"],
  // The converter's loss rules and printers (convert/): only `convertDocument`
  // loads them, and no element imports it.
  convert: ["and leaving this value out would change the document", "is written out in full", "# yaml-language-server: $schema="],
  // Live data (data/live): the stream connections' and the poll's and the
  // merge's own errors (and the stream outage lines, ml-7qa.12) — a static
  // page downloads none of them.
  live: ["Failed to connect to SSE stream", "keeps it closed", "Interval must be at least 1000ms", "updateKey is required for merge strategy"],
  // The grid source's decoders (formats/lib/grid, lib/png; grid source U2):
  // the PNG reader's own wording and the nullschool header's key — the
  // entry words the notices, so it carries none of these.
  grid: [
    "no IDAT chunk",
    "is shorter than its scanlines need",
    "parameterNumber",
    "has no header with lo1, la1, dx, dy, nx and ny",
  ],
  // The flow and field layers' GL core (formats/lib/flow; flow and field
  // layers U2): the shared field sampler's GLSL, the ramp's named-colour
  // table and the layers' absence wording — the entry carries none of it.
  flow: ["flow_field_fetch(", "lightgoldenrodyellow:", "the rest of the map renders"],
  // Reprojection (formats/lib/proj, ml-cnv.8): proj4's projection names and
  // its own error, wkt-parser's, and a datum shift from the bundled table.
  proj: [
    "Extended_Transverse_Mercator",
    "Lambert_Azimuthal_Equal_Area",
    "coordinates must be finite numbers",
    "446.448,-125.157,542.06",
  ],
  // The STAC resolver (formats/lib/stac; STAC sources U2): the media-type
  // table and the link extension it reads — the entry words the notices and
  // detects formats by URL, so it carries none of these.
  // Large GeoJSON (ml-37r.18): the protocol its tiles are served under, the
  // worker's name, and geojson-vt itself (inlined into the worker's script).
  "geojson-tiler": ["mlym-geojson", "maplibre-yaml geojson tiler", "indexMaxPoints"],
  stac: [
    "application/vnd.apache.parquet",
    "application/vnd.flatgeobuf",
    "profile=cloud-optimized",
    "pmtiles:layers",
  ],
  // The readers' words (reader U5; in each reader chunk from ml-7qa.5 U4):
  // every reader's failures and notes, the document side's. The seam loads
  // this chunk beside the first reader chunk a page asks for; no reader chunk
  // and no entry carries them, but the npm root entry registers them at import
  // (as it registers `classify:`), so the modules only it reaches carry them too.
  "reader-words": [
    // What any reader raises.
    "A wrong path often returns a web page instead",
    "(the server sent the whole file instead of the part asked for)",
    // FlatGeobuf and GeoParquet: their failures and notes.
    "is compressed (Zstandard)",
    "can't be read by view: ",
    "is a Parquet file but not GeoParquet",
    "stores its geometry as GeoArrow",
    "give it a spatial index",
    "has overviews in a newer format",
    "is decoded whole: this view holds about",
    "the columns this map reads are",
    "decoded on the page, not in a background worker",
    // COG: a TIFF with no coordinates, a file that isn't cloud-optimized.
    "but not a Cloud Optimized one",
    "Georeference it, then make a Web Mercator COG",
    // Grid sources.
    "a grid image must be an 8-bit PNG",
    "The declared grid must match the",
    // STAC sources.
    "couldn't be read as a STAC catalog",
    "which browsers cannot fetch; publish it over https",
    // The MLT notices (0.10, U4): shown by the main bundle, worded here.
    "holds MLT tiles with 64-bit integer columns",
    "which maplibre-gl draws from version 6",
  ],
  // The story element's implementation (ml-7qa.5 U1): the minified story
  // stylesheet's selectors, the engine's wording, the element's own.
  story: [
    "ml-scrollytelling>.scrolly-map-container>ml-map{",
    "ml-scrollytelling .chapter-marker:focus-visible",
    "but the map has no layer by that name",
    "the story's map failed to load",
  ],
  // `classify:` (ml-7qa.5 U2): a palette name, the layer checks' wording and
  // the live runtime's author hints. A map whose layers aren't classified
  // downloads none of it.
  classify: ["okabe-ito", "computes breaks from the whole dataset", "holds no numbers", "is not a property of any feature"],
  // The map's extras (ml-7qa.5 U3): the legend's, the markers', the
  // controls' and the images' own wording, and the params panel's class.
  extras: [
    "legend: has no entries",
    "Dropping marker icon with unsafe URL scheme",
    "`controls.terrain` toggles the document's",
    "ml-map-params",
    "the document stops waiting for it.",
  ],
  // The message catalogue, the error card's markup and the notice (ml-7qa.5
  // U4): what a src that didn't load, a basemap, a layer, a data file or a
  // refused update says, the card's "How to configure" box, the notice's
  // layout. A page with no problem downloads none of it.
  messages: [
    "points at an HTML page, not a YAML file",
    "relative paths start from the page, not from the YAML file",
    "If this site is published under",
    "keyed styles (MapTiler, Stadia",
    "The map kept its last document",
    "How to configure:",
    "parse color from value",
  ],
  // `light.sun` (ml-3mwb U3): NOAA's refraction constants and the sun's
  // checks' wording. A map without `light.sun` downloads none of it.
  // U6: the template rule over a time parameter's values (sun/checks.ts).
  sun: ["-20.774", "isn't a time zone", "already has its offset", "is filled from time parameter"],
  // The source checks and the STAC resolver (ml-7qa.5 U2): the COG ramp,
  // grid, STAC and cloud-format checks' own wording.
  "source-checks": [
    "isn't a palette name",
    "describe their pixel packing",
    "stac: applies to geojson",
    "load: only applies to FlatGeobuf",
    "has an inline grid source",
    "is relative and no baseUrl was given",
  ],
};

/**
 * The npm build's DOM-free scrollytelling entry (`/scrollytelling`, Astro
 * frontmatter) and the public API index carry the engine on purpose: the
 * story's markers may be there, never in `register.js` or `components/`.
 * (The minified selectors are CDN-only.)
 */
const STORY_ENTRIES = ["scrollytelling/index.js", "index.js"];

/** geotiff's codecs, in chunks/cog-<codec>.js (ml-cnv.11): never in a main bundle either. */
const CODEC_MARKERS = ["LercDecode", "JPEGTables"];

/** Static import specifiers (`import … from "x"`, `import "x"`), minified or not. */
function staticImports(code: string): string[] {
  const found = new Set<string>();
  for (const m of code.matchAll(/(?:^|[;\n])import\s*(?:[\w$*{][^'"]*?from\s*)?['"]([^'"]+)['"]/g)) found.add(m[1]!);
  for (const m of code.matchAll(/(?:^|[;\n])export\s*(?:\*|\{[^}]*\})\s*from\s*['"]([^'"]+)['"]/g)) found.add(m[1]!);
  return [...found];
}

/** Dynamic `import("x")` specifiers. */
function dynamicImports(code: string): string[] {
  return [...code.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]!);
}

/** `files` and every dist module they import statically, transitively (dist-relative). */
function staticClosure(files: string[]): string[] {
  const seen = new Set<string>();
  const queue = [...files];
  while (queue.length > 0) {
    const file = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const spec of staticImports(read(file))) {
      if (!spec.startsWith(".")) continue;
      queue.push(relative(DIST, resolve(DIST, dirname(file), spec)).split(sep).join("/"));
    }
  }
  return [...seen];
}

describe("the seam", () => {
  it("names the readers this version loads on demand", () => {
    expect([...SEAM_NAMES].sort()).toEqual(
      [
        "3d-tiles",
        "classify",
        "cog",
        "convert",
        "extras",
        "flatgeobuf",
        "flow",
        "geojson-tiler",
        "geoparquet",
        "geoparquet-brotli",
        "grid",
        "live",
        "messages",
        "pmtiles",
        "proj",
        "protomaps-basemap",
        "reader-words",
        "source-checks",
        "stac",
        "story",
        "sun",
        "toml",
        "update",
      ]
    );
    // Every on-demand library has markers, so the "not in the main bundle"
    // checks below cover all of them.
    expect(Object.keys(LIBRARY_MARKERS).sort()).toEqual([...SEAM_NAMES].sort());
    // A name is declared in one seam file only (tsup.config.ts refuses a second declaration;
    // this list, read the same way, must agree with it).
    expect(new Set(SEAM_NAMES).size).toBe(SEAM_NAMES.length);
  });

  it("the update engine's sources import core modules as types only, and never emitter/ or export/ (KTD10)", () => {
    const dir = join(PKG_ROOT, "src/renderer/update");
    const files = readdirSync(dir).filter((f) => f.endsWith(".ts"));
    expect(files.length).toBeGreaterThanOrEqual(4); // types, diff, apply, resync, index
    for (const file of files) {
      const code = readFileSync(join(dir, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      const values = [...code.matchAll(/^import\s+(?!type\b)[^;]*?from\s*["']([^"']+)["']/gm)].map((m) => m[1]!);
      // Value imports stay inside the engine (./diff, ./apply, ./resync): nothing from the main bundle.
      expect(values.filter((s) => !s.startsWith("./")), file).toEqual([]);
      expect(/["'][^"']*\/(emitter|export)\//.test(code), `${file} reaches emitter/ or export/`).toBe(false);
    }
  });

  it("the TOML reader's sources import core modules as types only (KTD4)", () => {
    const dir = join(PKG_ROOT, "src/parser/toml");
    const files = readdirSync(dir).filter((f) => f.endsWith(".ts"));
    expect(files.sort()).toEqual(["hints.ts", "index-positions.ts", "index.ts", "reader.ts"]);
    for (const file of files) {
      const code = readFileSync(join(dir, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      const values = [...code.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s*["']([^"']+)["']/gm)].map((m) => m[1]!);
      // Value imports stay inside the reader (./…) or are the parser itself.
      expect(values.filter((s) => !s.startsWith("./") && s !== "toml-eslint-parser"), file).toEqual([]);
    }
  });

  it("the converter chunk's sources import core modules as types only (KTD9)", () => {
    const dir = join(PKG_ROOT, "src/convert");
    // The entry half (index.ts reads the text, tree.ts builds the authored
    // tree) may import core; everything chunk.ts reaches may not.
    const chunkFiles = ["chunk.ts", "losses.ts", "print-json.ts", "print-toml.ts", "print-yaml.ts", "types.ts", "wrap.ts"];
    expect(readdirSync(dir).filter((f) => f.endsWith(".ts")).sort()).toEqual([...chunkFiles, "index.ts", "tree.ts"].sort());
    for (const file of chunkFiles) {
      const code = readFileSync(join(dir, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      const values = [...code.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s*["']([^"']+)["']/gm)].map((m) => m[1]!);
      // Value imports stay among the chunk's own files.
      expect(values.filter((s) => !chunkFiles.includes(`${s.replace(/^\.\//, "")}.ts`)), file).toEqual([]);
    }
    // No element reaches convertDocument: only the package index exports it.
    const importers = (dir: string): string[] =>
      readdirSync(join(PKG_ROOT, dir), { withFileTypes: true }).flatMap((d) =>
        d.isDirectory()
          ? importers(join(dir, d.name))
          : d.name.endsWith(".ts") && /from\s*["'][^"']*convert(?:\/index)?["']/.test(readFileSync(join(PKG_ROOT, dir, d.name), "utf8"))
            ? [join(dir, d.name)]
            : []
      );
    expect(importers("src").sort()).toEqual(["src/index.ts"]);
  });

  it("the live-data chunk's sources import nothing of core but retry-manager and the event emitter (KTD6)", () => {
    // Everything data/live/index.ts reaches, by path from src/.
    const chunkFiles = [
      "data/live/index.ts",
      "data/polling-manager.ts",
      "data/streaming/stream-manager.ts",
      "data/streaming/sse-connection.ts",
      "data/streaming/websocket-connection.ts",
      "data/streaming/base-connection.ts",
      "data/merge/data-merger.ts",
    ];
    // Leaf modules the CDN chunk carries a copy of (about 1.1 KB raw).
    const allowed = new Set(["data/retry-manager.ts", "utils/event-emitter.ts"]);
    for (const file of chunkFiles) {
      const code = readFileSync(join(PKG_ROOT, "src", file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      const values = [...code.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s*["']([^"']+)["']/gm)].map((m) => m[1]!);
      const reached = values.map((spec) => relative(join(PKG_ROOT, "src"), resolve(PKG_ROOT, "src", dirname(file), spec)).split(sep).join("/") + ".ts");
      expect(reached.filter((f) => !chunkFiles.includes(f) && !allowed.has(f)), file).toEqual([]);
    }
    // The renderer reaches the managers only through the seam (types otherwise).
    const manager = readFileSync(join(PKG_ROOT, "src/renderer/layer-manager.ts"), "utf8");
    const values = [...manager.matchAll(/^import\s+(?!type\b)[^;]*?from\s*["']([^"']+)["']/gm)].map((m) => m[1]!);
    expect(values.filter((s) => /polling-manager|streaming|merge|loading-manager/.test(s))).toEqual([]);
  });

  it("the FlatGeobuf and GeoParquet chunks' sources import core as types only (bundle headroom U5, KTD5)", () => {
    // Everything formats/lib/flatgeobuf.ts and lib/geoparquet.ts reach, by path from src/.
    const chunkFiles = [
      "formats/lib/flatgeobuf.ts",
      "formats/lib/geoparquet.ts",
      "formats/lib/cloud-reader.ts",
      // The decode worker's two halves (ml-37r.18 U4): the worker is the chunk itself.
      "formats/lib/decode-worker.ts",
      // The contract the seam checks (reader U5). No wording and no brand: the
      // readers' words are the reader-words chunk's (formats/wording/).
      "formats/lib/chunk-protocol.ts",
    ];
    // Leaf modules each CDN chunk carries a copy of (checked below: they import nothing).
    const leaves = ["formats/crs.ts", "formats/detect.ts", "formats/geoparquet.ts"];
    // The libraries themselves.
    const libraries = [
      "flatgeobuf/geojson",
      "fzstd",
      "hyparquet-compressors/src/gzip.js",
      "hyparquet-compressors/src/lz4.js",
      "hyparquet/src/index.js",
    ];
    const valueImports = (file: string): string[] => {
      const code = readFileSync(join(PKG_ROOT, "src", file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      return [...code.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s*["']([^"']+)["']/gm)].map((m) => m[1]!);
    };
    for (const file of chunkFiles) {
      const reached = valueImports(file)
        .filter((spec) => !libraries.includes(spec))
        .map((spec) => relative(join(PKG_ROOT, "src"), resolve(PKG_ROOT, "src", dirname(file), spec)).split(sep).join("/") + ".ts");
      expect(reached.filter((f) => !chunkFiles.includes(f) && !leaves.includes(f)), file).toEqual([]);
    }
    for (const leaf of leaves) expect(valueImports(leaf).filter((s) => !isBrandImport(s)), `${leaf} is no longer a leaf`).toEqual([]);
    // The main bundle reaches formats/lib/ only through the seam (types otherwise).
    const importers = (dir: string): string[] =>
      readdirSync(join(PKG_ROOT, "src", dir), { withFileTypes: true }).flatMap((d) => {
        const path = dir ? `${dir}/${d.name}` : d.name;
        if (d.isDirectory()) return path === "formats/lib" ? [] : importers(path);
        if (!d.name.endsWith(".ts") || SEAM_FILES.includes(path)) return [];
        return valueImports(path).some((spec) => /(?:^|\/)lib\/[\w-]+$/.test(spec) && resolve(PKG_ROOT, "src", dirname(path), spec).includes(`${sep}formats${sep}lib${sep}`))
          ? [path]
          : [];
      });
    expect(importers("")).toEqual([]);
  });

  it("the COG and PMTiles chunks' sources import core as types only (bundle headroom U5, KTD5)", () => {
    // Everything formats/lib/cog.ts and lib/pmtiles.ts reach, by path from src/.
    const chunkFiles = [
      "formats/lib/cog.ts",
      "formats/lib/cog-reader.ts",
      "formats/lib/cog-first-block.ts",
      "formats/lib/cog-warp.ts",
      "formats/lib/cog-render.ts",
      "formats/lib/geotiff-bands.ts",
      "formats/lib/pmtiles.ts",
      // It reads the lon/lat rule (formats/crs, a leaf) for a COG's CRS.
      "formats/cog-header.ts",
      // The contract the seam checks (reader U5); no wording, no brand.
      "formats/lib/chunk-protocol.ts",
    ];
    // Leaf modules the CDN chunk carries a copy of (checked below: they import nothing).
    const leaves = ["formats/cog.ts", "formats/crs.ts"];
    // geotiff: the plugin's own reader, which the grid source's band reader
    // (lib/geotiff-bands, grid source U2) shares — one copy in the chunk.
    const libraries = ["@geomatico/maplibre-cog-protocol", "geotiff", "pmtiles"];
    const valueImports = (file: string): string[] => {
      const code = readFileSync(join(PKG_ROOT, "src", file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      return [...code.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s*["']([^"']+)["']/gm)].map((m) => m[1]!);
    };
    for (const file of chunkFiles) {
      const reached = valueImports(file)
        .filter((spec) => !libraries.includes(spec))
        .map((spec) => relative(join(PKG_ROOT, "src"), resolve(PKG_ROOT, "src", dirname(file), spec)).split(sep).join("/") + ".ts");
      expect(reached.filter((f) => !chunkFiles.includes(f) && !leaves.includes(f)), file).toEqual([]);
    }
    for (const leaf of leaves) expect(valueImports(leaf).filter((s) => !isBrandImport(s)), `${leaf} is no longer a leaf`).toEqual([]);
    // Projected COGs (reprojection U7) reach the projection chunk only through
    // the host (`getDecoder("proj")`): ./proj as types only, no import() of it.
    for (const file of ["formats/lib/cog-reader.ts", "formats/lib/cog-warp.ts"]) {
      const code = readFileSync(join(PKG_ROOT, "src", file), "utf8");
      expect(code, file).toMatch(/^import type \{[^}]*\} from "\.\/proj";$/m);
      expect(valueImports(file).filter((s) => /(?:^|\/)proj$/.test(s)), file).toEqual([]);
      expect(dynamicImports(code), file).toEqual([]);
    }
  });

  it("the grid chunk's sources import core as types only, and reach the COG chunk only through the host (grid source U2)", () => {
    // Everything formats/lib/grid.ts reaches, by path from src/: no wording
    // and no brand (reader U5), the contract the seam checks.
    const chunkFiles = ["formats/lib/grid.ts", "formats/lib/png.ts", "formats/lib/chunk-protocol.ts"];
    const libraries = ["fflate"];
    const valueImports = (file: string): string[] => {
      const code = readFileSync(join(PKG_ROOT, "src", file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      return [...code.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s*["']([^"']+)["']/gm)].map((m) => m[1]!);
    };
    for (const file of chunkFiles) {
      const reached = valueImports(file)
        .filter((spec) => !libraries.includes(spec))
        .map((spec) => relative(join(PKG_ROOT, "src"), resolve(PKG_ROOT, "src", dirname(file), spec)).split(sep).join("/") + ".ts");
      expect(reached.filter((f) => !chunkFiles.includes(f)), file).toEqual([]);
    }
    // No `import()` of its own: the GeoTIFF band reader comes through host.getDecoder("cog").
    for (const file of chunkFiles) expect(dynamicImports(readFileSync(join(PKG_ROOT, "src", file), "utf8")), file).toEqual([]);
    // The host's module is types only.
    expect(valueImports("renderer/grid-host.ts")).toEqual([]);
    // The package entry's `decodeGrid` (formats/grid.ts, U4) reaches the chunk through the seam only: no static or dynamic import of lib/grid.
    expect(valueImports("formats/grid.ts")).not.toContain("./lib/grid");
    expect(dynamicImports(readFileSync(join(PKG_ROOT, "src", "formats/grid.ts"), "utf8"))).toEqual([]);
  });

  it("the flow chunk's sources import core as types only, and never maplibre-gl (flow and field layers U2, KTD1)", () => {
    const dir = join(PKG_ROOT, "src/formats/lib/flow");
    const files = readdirSync(dir).filter((f) => f.endsWith(".ts"));
    expect(files.sort()).toEqual(expect.arrayContaining(["host.ts", "index.ts", "programs.ts", "ramp.ts", "textures.ts"]));
    for (const file of files) {
      const source = readFileSync(join(dir, file), "utf8");
      const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      const values = [...code.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s*["']([^"']+)["']/gm)].map((m) => m[1]!);
      // Value imports stay among the chunk's own files.
      expect(values.filter((s) => !(s.startsWith("./") && files.includes(`${s.slice(2)}.ts`))), file).toEqual([]);
      // Not even a type import of maplibre-gl: the chunk's types are its own (KTD1).
      expect(/from\s*["']maplibre-gl["']/.test(code), `${file} imports maplibre-gl`).toBe(false);
      expect(dynamicImports(source), file).toEqual([]);
    }
    // The host's module is types only.
    expect([...readFileSync(join(dir, "host.ts"), "utf8").matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s*["']([^"']+)["']/gm)]).toEqual([]);
  });

  it("the geojson-tiler chunk's sources import nothing of core, and its worker only its own files and the tiling libraries (ml-37r.18)", () => {
    const dir = join(PKG_ROOT, "src/formats/lib");
    const files = ["geojson-tiler.ts", "geojson-tiler-worker.ts", "geojson-tiler-core.ts", "geojson-split.ts", "geojson-tiler-layers.ts"];
    for (const file of files) {
      const code = readFileSync(join(dir, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      const values = [...code.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s*["']([^"']+)["']/gm)].map((m) => m[1]!);
      const own = (s: string) => s.startsWith("./") && files.includes(`${s.slice(2).replace(/\?worker-source$/, "")}.ts`);
      expect(values.filter((s) => !own(s) && s !== "@maplibre/geojson-vt" && s !== "@maplibre/vt-pbf"), file).toEqual([]);
      expect(/from\s*["']maplibre-gl["']/.test(code), `${file} imports maplibre-gl`).toBe(false);
    }
  });

  it("the proj chunk's sources import core as types only, and only the proj4 files it registers (ml-cnv.8)", () => {
    const chunkFiles = ["formats/lib/proj.ts", "formats/lib/epsg-table.ts"];
    // The pure lon/lat rule, a leaf the chunk carries a copy of.
    const leaves = ["formats/crs.ts"];
    const valueImports = (file: string): string[] => {
      const code = readFileSync(join(PKG_ROOT, "src", file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      return [...code.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s*["']([^"']+)["']/gm)].map((m) => m[1]!);
    };
    for (const file of chunkFiles) {
      const imports = valueImports(file);
      // proj4 file by file (no `proj4` index: it registers every projection and MGRS);
      // parseCode is what Proj itself reads definitions with (no new code).
      expect(imports.filter((s) => !s.startsWith(".") && !/^proj4\/lib\/(core|Proj|parseCode|projections\/\w+)\.js$/.test(s)), file).toEqual([]);
      const reached = imports
        .filter((spec) => spec.startsWith("."))
        .map((spec) => relative(join(PKG_ROOT, "src"), resolve(PKG_ROOT, "src", dirname(file), spec)).split(sep).join("/") + ".ts");
      expect(reached.filter((f) => !chunkFiles.includes(f) && !leaves.includes(f)), file).toEqual([]);
    }
    for (const leaf of leaves) expect(valueImports(leaf).filter((s) => !isBrandImport(s)), `${leaf} is no longer a leaf`).toEqual([]);
    // The host's module (what reader chunks reach `getDecoder("proj")` through) is types only.
    expect(valueImports("renderer/cloud-host.ts")).toEqual([]);
  });

  it("the STAC chunk's sources import core as types only, plus their leaves (STAC sources U2)", () => {
    // No wording (reader U5: the readers' words are the reader-words chunk's); the contract the seam checks.
    const chunkFiles = ["formats/lib/stac.ts", "formats/lib/chunk-protocol.ts"];
    // Leaf modules the CDN chunk carries a copy of (checked below: they import nothing).
    const leaves = ["formats/detect.ts", "utils/suggest.ts"];
    const valueImports = (file: string): string[] => {
      const code = readFileSync(join(PKG_ROOT, "src", file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      return [...code.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s*["']([^"']+)["']/gm)].map((m) => m[1]!);
    };
    for (const file of chunkFiles) {
      const reached = valueImports(file).map((spec) => relative(join(PKG_ROOT, "src"), resolve(PKG_ROOT, "src", dirname(file), spec)).split(sep).join("/") + ".ts");
      expect(reached.filter((f) => !chunkFiles.includes(f) && !leaves.includes(f)), file).toEqual([]);
      // No `import()` of its own: everything runtime comes through the host.
      expect(dynamicImports(readFileSync(join(PKG_ROOT, "src", file), "utf8")), file).toEqual([]);
    }
    for (const leaf of leaves) expect(valueImports(leaf).filter((s) => !isBrandImport(s)), `${leaf} is no longer a leaf`).toEqual([]);
    // The host's module is types only.
    expect(valueImports("renderer/stac-host.ts")).toEqual([]);
  });

  it("states the host-link rule: format chunks keep hosts, core-code chunks import core only through the link (ml-7qa.5 U0)", () => {
    const header = readFileSync(join(PKG_ROOT, "src/formats/decoders.ts"), "utf8").split("*/")[0]!;
    expect(header).toMatch(/A format chunk never imports core modules/);
    expect(header).toMatch(/## Core-code chunks \(the host link/);
    expect(header).toMatch(/only through the \*\*host link\*\*/);
    // Every core-code chunk is a seam name too (one table read by tsup.config.ts).
    for (const name of CORE_NAMES) expect(SEAM_NAMES).toContain(name);
    // Across both seam files: the document slots are formats/document-loaders.ts's (decoders split step 4).
    expect([...CORE_NAMES].sort()).toEqual(["story", "classify", "source-checks", "extras", "messages", "sun", "protomaps-basemap", "3d-tiles", "reader-words"].sort());
  });

  it("the story element's shell imports none of the story code: the engine, renderers, stylesheet and legend are the chunk's (ml-7qa.5 U1)", () => {
    const code = readFileSync(join(PKG_ROOT, "src/components/ml-scrollytelling.ts"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    const values = [...code.matchAll(/^import\s+(?!type\b)[^;]*?from\s*["']([^"']+)["']/gm)].map((m) => m[1]!);
    expect(values.filter((s) => /scrollytelling\/|story-element|serialize-document/.test(s))).toEqual([]);
    expect(dynamicImports(code)).toEqual([]);
    // Nothing else in the entry's graph reaches the implementation but the seam.
    const importers = (dir: string): string[] =>
      readdirSync(join(PKG_ROOT, "src", dir), { withFileTypes: true }).flatMap((d) => {
        const path = dir ? `${dir}/${d.name}` : d.name;
        if (d.isDirectory()) return importers(path);
        if (!d.name.endsWith(".ts") || SEAM_FILES.includes(path)) return [];
        const source = readFileSync(join(PKG_ROOT, "src", path), "utf8");
        return [...source.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s*["']([^"']+)["']/gm)].some((m) => /story-element/.test(m[1]!)) ? [path] : [];
      });
    expect(importers("")).toEqual([]);
  });

  it("describes where each build puts the readers as tsup.config.ts does (ml-cnv.19)", () => {
    const header = readFileSync(join(PKG_ROOT, "src/formats/decoders.ts"), "utf8").split("*/")[0]!;
    const config = readFileSync(join(PKG_ROOT, "tsup.config.ts"), "utf8");
    // The CDN build: chunks/<name>.js; the npm build: formats/<name>.js.
    expect(config).toContain("`dist/chunks/<name>.js`");
    expect(config).toContain("`dist/formats/<name>.js`");
    expect(header).toMatch(/CDN[\s\S]*`dist\/chunks\/<name>\.js`/);
    expect(header).toMatch(/npm \/ bundlers[\s\S]*`dist\/formats\/<name>\.js`/);
    expect(header).not.toMatch(/npm \/ bundlers[^*]*\n \*   `dist\/chunks/);
  });
});

describe.skipIf(!built)("CDN build: register.browser.js + chunks/", () => {
  const main = built ? read("register.browser.js") : "";

  it("statically imports nothing but maplibre-gl (no shared chunk on every page)", () => {
    expect(staticImports(main)).toEqual(["maplibre-gl"]);
  });

  it("reaches each reader through import('./chunks/<name>.js'), and only those", () => {
    expect(dynamicImports(main).sort()).toEqual(SEAM_NAMES.map((n) => `./chunks/${n}.js`).sort());
  });

  it("does not contain the readers themselves", () => {
    for (const [name, markers] of Object.entries(LIBRARY_MARKERS)) {
      for (const marker of markers) expect(main.includes(marker), `${name}: ${marker}`).toBe(false);
    }
    for (const marker of CODEC_MARKERS) expect(main.includes(marker), `cog codec: ${marker}`).toBe(false);
  });

  it("emits every chunk, self-contained, holding its library", () => {
    for (const name of SEAM_NAMES) {
      const file = `chunks/${name}.js`;
      expect(existsSync(join(DIST, file)), file).toBe(true);
      const code = read(file);
      // Nothing relative (no import back into the bundle), at most maplibre-gl.
      expect(staticImports(code).filter((s) => s !== "maplibre-gl"), file).toEqual([]);
      for (const marker of LIBRARY_MARKERS[name] ?? []) expect(code.includes(marker), `${file}: ${marker}`).toBe(true);
    }
  });

  it("no chunk asks for another through ./chunks/ (it would resolve to chunks/chunks/, bundle headroom U5)", () => {
    const files = readdirSync(join(DIST, "chunks")).filter((f) => f.endsWith(".js"));
    expect(files).toContain("geoparquet.js");
    for (const file of files) {
      const code = read(`chunks/${file}`);
      expect(dynamicImports(code).filter((s) => s.includes("chunks/")), file).toEqual([]);
      expect(code.includes("./chunks/"), file).toBe(false);
    }
  });

  it("the cloud reader chunks carry no main-bundle wording: core reaches them through the host (KTD5)", () => {
    for (const name of ["flatgeobuf", "geoparquet", "cog", "pmtiles", "grid"]) {
      const code = read(`chunks/${name}.js`);
      // The entry's own wording (the seam's chunk notice, a parse-time hint) stays in the entry.
      for (const marker of ["couldn't be downloaded", "The document is empty. Add a map or a story to it."]) {
        expect(main.includes(marker), `register.browser.js lacks ${marker}`).toBe(true);
        expect(code.includes(marker), `chunks/${name}.js has entry wording: ${marker}`).toBe(false);
      }
    }
  });

  it("no reader chunk carries the readers' words, nor the entry: the reader-words chunk does (reader U5)", () => {
    const words = read("chunks/reader-words.js");
    for (const name of ["flatgeobuf", "geoparquet", "cog", "pmtiles", "grid", "stac"]) {
      const code = read(`chunks/${name}.js`);
      for (const marker of LIBRARY_MARKERS["reader-words"]!) expect(code.includes(marker), `chunks/${name}.js has ${marker}`).toBe(false);
      // No wording of its own to register: it declares the contract the seam checks instead.
      expect(code, `chunks/${name}.js`).not.toMatch(/\bdescribeFailure\b/);
      expect(code, `chunks/${name}.js`).toMatch(/\bchunkProtocol\b/);
    }
    // The large-data commands are the words', not the entry's nor the readers'.
    for (const marker of ["gpio sort hilbert", "tylertoo==0.8.0"]) {
      expect(words.includes(marker), `chunks/reader-words.js lacks ${marker}`).toBe(true);
      expect(main.includes(marker), `register.browser.js has ${marker}`).toBe(false);
      for (const name of ["flatgeobuf", "geoparquet"]) expect(read(`chunks/${name}.js`).includes(marker), `chunks/${name}.js has ${marker}`).toBe(false);
    }
    // What the entry raises itself reads with no chunk at all: a chunk that didn't download, a reader that couldn't start, CORS.
    for (const marker of ["file-format readers on demand from the folder its script came from", "reader couldn't be set up", "which this version of maplibre-yaml can't read", "and to allow the "]) {
      expect(main.includes(marker), `register.browser.js lacks ${marker}`).toBe(true);
      expect(words.includes(marker), `chunks/reader-words.js has the entry's ${marker}`).toBe(false);
    }
  });

  it("the update engine chunk imports nothing at all and carries no main-bundle wording (KTD10)", () => {
    const code = read("chunks/update.js");
    expect(staticImports(code)).toEqual([]);
    expect(dynamicImports(code)).toEqual([]);
    // Wording only the entry has: the fallback decision and the queue live there, not in the chunk.
    for (const marker of ["layers that read it aren't drawn", "overrides `attributionControl: true`", "Failed to create map"]) {
      expect(code.includes(marker), `chunks/update.js has entry wording: ${marker}`).toBe(false);
    }
    expect(main.includes("so the document's layer is skipped")).toBe(false);
  });

  it("the TOML reader chunk imports nothing at all (KTD4)", () => {
    const code = read("chunks/toml.js");
    expect(staticImports(code)).toEqual([]);
    expect(dynamicImports(code)).toEqual([]);
    // The entry's own wording stays in the entry.
    for (const marker of ["The document is empty. Add a map or a story to it.", "JSON syntax error:"]) {
      expect(code.includes(marker), `chunks/toml.js has entry wording: ${marker}`).toBe(false);
    }
  });

  it("the converter chunk imports nothing at all, and the entry carries none of the converter (KTD9)", () => {
    const code = read("chunks/convert.js");
    expect(staticImports(code)).toEqual([]);
    expect(dynamicImports(code)).toEqual([]);
    // convertDocument's own wording is in neither: no element imports it.
    for (const marker of ["The document could not be converted", "choose yaml, json or toml"]) {
      expect(main.includes(marker), `register.browser.js has ${marker}`).toBe(false);
      expect(code.includes(marker), `chunks/convert.js has ${marker}`).toBe(false);
    }
  });

  it("the YAML/JSON big-integer walk is tooling only: the entry has TOML's warning, not the walk (ml-4cn.12)", () => {
    // The walk's integer-literal pattern (bigIntegerWarnings, pastSafeInteger) is in the tooling bundle only.
    const walk = "0o[0-7][0-7_]*";
    expect(read("index.js").includes(walk)).toBe(true);
    expect(main.includes(walk), `register.browser.js has ${walk}`).toBe(false);
    // TOML's reader finds lost integers in the browser too: the wording stays in the entry.
    expect(main.includes("is beyond the integers a number keeps exactly (2^53)")).toBe(true);
  });

  it("leaves yaml's writer out of the entry and the chunks: stubs that throw plainly; index.browser.js keeps it (ml-7qa.5 U5)", () => {
    // stringifyString's escapes and stringifyPair's own error, words only the writer has.
    const writer = ['"001b"', '"0085"', "With simple keys, collection cannot be used as a key value"];
    const chunks = readdirSync(join(DIST, "chunks")).filter((f) => f.endsWith(".js"));
    for (const marker of writer) {
      expect(main.includes(marker), `register.browser.js has ${marker}`).toBe(false);
      for (const file of chunks) expect(read(`chunks/${file}`).includes(marker), `chunks/${file} has ${marker}`).toBe(false);
      expect(read("index.browser.js").includes(marker), `index.browser.js lacks ${marker}`).toBe(true);
    }
    // What is left in its place says what happened (scripts/yaml-stringify-stub.ts).
    expect(main).toContain(YAML_STRINGIFY_STUB_ERROR);
  });

  it("the COG chunk keeps its heavy codecs in their own files next to it (ml-cnv.11)", () => {
    const cog = read("chunks/cog.js");
    const codecs = ["deflate", "jpeg", "lerc", "zstd"];
    expect(dynamicImports(cog).sort()).toEqual(codecs.map((c) => `./cog-${c}.js`));
    for (const codec of codecs) {
      const code = read(`chunks/cog-${codec}.js`);
      expect(staticImports(code), codec).toEqual([]);
      expect(dynamicImports(code), codec).toEqual([]);
    }
    // The codec libraries are in their files, not in chunks/cog.js.
    expect(read("chunks/cog-lerc.js")).toContain("LercDecode");
    expect(cog.includes("LercDecode")).toBe(false);
    expect(read("chunks/cog-jpeg.js")).toContain("JPEGTables");
  });

  it("the grid chunk is self-contained and asks for no other chunk: a GeoTIFF's reader comes through the host (grid source U2)", () => {
    const code = read("chunks/grid.js");
    expect(staticImports(code)).toEqual([]);
    expect(dynamicImports(code)).toEqual([]);
    // fflate's inflater travels with it; geotiff.js does not (it is in chunks/cog.js).
    expect(code.includes("GDAL_NODATA")).toBe(false);
    expect(read("chunks/cog.js").includes("GDAL_NODATA")).toBe(true);
  });

  it("the flow chunk is self-contained: no import at all, maplibre-gl included (flow and field layers U2, KTD1)", () => {
    const code = read("chunks/flow.js");
    expect(staticImports(code)).toEqual([]);
    expect(dynamicImports(code)).toEqual([]);
    expect(code).not.toMatch(/from\s*["']maplibre-gl["']|import\(\s*["']maplibre-gl["']\s*\)/);
  });

  it("the geojson-tiler chunk is self-contained, its worker inlined: no import at all (ml-37r.18)", () => {
    const code = read("chunks/geojson-tiler.js");
    expect(staticImports(code)).toEqual([]);
    expect(dynamicImports(code)).toEqual([]);
    // The worker is a string in it, started from a blob: URL — no file of its own.
    expect(code).toContain("createObjectURL");
    expect(existsSync(join(DIST, "chunks/geojson-tiler-worker.js"))).toBe(false);
  });

  it("the proj chunk is self-contained, asks for no other chunk, and leaves MGRS and the other projections out (ml-cnv.8)", () => {
    const code = read("chunks/proj.js");
    expect(staticImports(code)).toEqual([]);
    expect(dynamicImports(code)).toEqual([]);
    // MGRS (mgrs's own error) and the projection families the build doesn't register (robin.js, eqearth.js) stay out.
    expect(code.includes("MGRSPoint")).toBe(false);
    expect(code.includes("Robinson")).toBe(false);
    expect(code.includes("Equal Earth")).toBe(false);
    // And no proj4 in the main bundle, nor in the COG chunk (which asks its host for this one).
    expect(main.includes("+towgs84=")).toBe(false);
    for (const marker of LIBRARY_MARKERS.proj!) expect(read("chunks/cog.js").includes(marker), `chunks/cog.js: ${marker}`).toBe(false);
  });

  it("core-code chunks reach core only through the host link, under this version's key; format chunks never (ml-7qa.5 U0, ml-7qa.8)", () => {
    const key = JSON.stringify(HOST_LINK_KEY);
    // The entry publishes the registry exactly when there is a chunk to read it.
    expect(main.includes(key)).toBe(CORE_NAMES.length > 0);
    for (const name of SEAM_NAMES) {
      const code = read(`chunks/${name}.js`);
      const linked = CORE_NAMES.includes(name);
      expect(code.includes(key), `chunks/${name}.js reads the registry: ${linked}`).toBe(linked);
      if (!linked) expect(code.includes("maplibre-yaml/core@"), `chunks/${name}.js`).toBe(false);
    }
  });

  it("the story chunk carries no core module code: the parser, the map element and the messages come through the host link (ml-7qa.5 U1)", () => {
    const code = read("chunks/story.js");
    expect(staticImports(code)).toEqual([]);
    expect(dynamicImports(code)).toEqual([]);
    // Wording of modules the entry owns, which the story code uses (the
    // parser, the TOML card, <ml-map>, the i18n strings): in the entry, not here.
    for (const marker of [
      "The document is empty. Add a map or a story to it.",
      "and the TOML reader (",
      "Failed to create map",
      "YAML syntax error",
    ]) {
      expect(main.includes(marker), `register.browser.js lacks ${marker}`).toBe(true);
      expect(code.includes(marker), `chunks/story.js has a copy of entry code: ${marker}`).toBe(false);
    }
    // The shell's own: the chunk card and the pending rule stay in the entry.
    expect(main.includes("Couldn't show the story")).toBe(true);
    expect(main.includes("ml-scrollytelling-pending")).toBe(true);
  });

  it("the classify and source-checks chunks carry no core module code, and none of each other's (ml-7qa.5 U2)", () => {
    const classify = read("chunks/classify.js");
    const checks = read("chunks/source-checks.js");
    for (const code of [classify, checks]) {
      expect(staticImports(code)).toEqual([]);
      expect(dynamicImports(code)).toEqual([]);
      // Wording of modules the entry owns (the parser, the messages): in the entry, not here.
      for (const marker of ["The document is empty. Add a map or a story to it.", "YAML syntax error", "file-format readers on demand from the folder its script came from"]) {
        expect(main.includes(marker), `register.browser.js lacks ${marker}`).toBe(true);
        expect(code.includes(marker), `a parse-extension chunk has a copy of entry code: ${marker}`).toBe(false);
      }
    }
    // The palettes are classify's alone: the COG ramp checks read them through its slot.
    for (const file of ["chunks/source-checks.js", "chunks/story.js"]) {
      for (const marker of LIBRARY_MARKERS.classify!) expect(read(file).includes(marker), `${file}: ${marker}`).toBe(false);
    }
    for (const marker of LIBRARY_MARKERS["source-checks"]!) expect(classify.includes(marker), `chunks/classify.js: ${marker}`).toBe(false);
    // The card for a document whose chunk didn't load stays in the entry.
    expect(main.includes("Couldn't read the document")).toBe(true);
  });

  it("light.sun's code is chunks/sun.js alone: no core module code in it, none of it in the entry (ml-3mwb U3)", () => {
    const code = read("chunks/sun.js");
    expect(staticImports(code)).toEqual([]);
    expect(dynamicImports(code)).toEqual([]);
    for (const marker of LIBRARY_MARKERS.sun!) {
      expect(code.includes(marker), `chunks/sun.js lacks ${marker}`).toBe(true);
      expect(main.includes(marker), `register.browser.js has ${marker}`).toBe(false);
    }
    // The parser's own wording stays in the entry; the chunk reads the positions through the host link.
    expect(code.includes("YAML syntax error")).toBe(false);
    expect(main.includes("./chunks/sun.js")).toBe(true);
  });

  it("the extras chunk carries no core module code; the protomaps-basemap chunk no core code but its own (ml-7qa.5 U3)", () => {
    for (const name of ["extras", "protomaps-basemap"]) {
      const code = read(`chunks/${name}.js`);
      expect(staticImports(code), name).toEqual([]);
      expect(dynamicImports(code), name).toEqual([]);
      // Wording of modules the entry owns (the parser, the messages, the renderer's own notices): in the entry, not here.
      for (const marker of [
        "The document is empty. Add a map or a story to it.",
        "file-format readers on demand from the folder its script came from",
        "overrides `attributionControl: true`",
        "layers that read it aren't drawn",
      ]) {
        expect(main.includes(marker), `register.browser.js lacks ${marker}`).toBe(true);
        expect(code.includes(marker), `chunks/${name}.js has a copy of entry code: ${marker}`).toBe(false);
      }
    }
    // What never waits for the extras stays in the entry (review P1, P2-a): the
    // 3D setters: a globe applies at style load.
    for (const marker of ["projection could not be applied"]) {
      expect(main.includes(marker), `register.browser.js lacks ${marker}`).toBe(true);
      expect(read("chunks/extras.js").includes(marker), `chunks/extras.js has ${marker}`).toBe(false);
    }
    // What a failed download needs stays in the entry: the extras notice, the basemap's stand-in style.
    expect(main.includes("and maplibre-yaml's code for that (")).toBe(true);
    expect(main.includes("#eeeeee")).toBe(true);
  });

  it("no core-code chunk carries another chunk's code: the story legend reads the legend's builder through the extras slot (ml-7qa.5 U3)", () => {
    for (const owner of CORE_NAMES) {
      for (const other of SEAM_NAMES.filter((n) => n !== owner)) {
        const code = read(`chunks/${other}.js`);
        for (const marker of LIBRARY_MARKERS[owner]!) expect(code.includes(marker), `chunks/${other}.js has ${owner}'s ${marker}`).toBe(false);
      }
    }
  });

  it("the messages chunk carries no core module code; the first-line set stays in the entry (ml-7qa.5 U4)", () => {
    const code = read("chunks/messages.js");
    expect(staticImports(code)).toEqual([]);
    expect(dynamicImports(code)).toEqual([]);
    // Wording of modules the entry owns (the parser, the chunk cards, the reader notices): in the entry, not here.
    for (const marker of [
      "The document is empty. Add a map or a story to it.",
      "YAML syntax error",
      "Couldn't read the document",
      "file-format readers on demand from the folder its script came from",
    ]) {
      expect(main.includes(marker), `register.browser.js lacks ${marker}`).toBe(true);
      expect(code.includes(marker), `chunks/messages.js has a copy of entry code: ${marker}`).toBe(false);
    }
    // What must read when no chunk can load (offline, file://, a self-hosted
    // copy without chunks/): the file:// hint, a src the network refused,
    // the chunk cards and the reader and live-update chunk notices, and the
    // bare card and notice to show them with.
    for (const marker of [
      "browsers block it from loading",
      "The request didn't complete. Check the address",
      "Couldn't load the map file",
      "Couldn't show the story",
      "and the TOML reader (",
      "but its live updates stopped: their code",
      "and maplibre-yaml's code for that (",
      "ml-map-error",
      "ml-map-notice",
    ]) {
      expect(main.includes(marker), `register.browser.js lacks ${marker}`).toBe(true);
    }
  });

  it("keeps index.browser.js one file (tooling pages), readers inlined", () => {
    const code = read("index.browser.js");
    expect(staticImports(code)).toEqual(["maplibre-gl"]);
    expect(dynamicImports(code).filter((s) => s.startsWith("."))).toEqual([]);
  });

  it("ships chunks/ in the package (`files` includes dist)", () => {
    const pkg = JSON.parse(readFileSync(join(PKG_ROOT, "package.json"), "utf8")) as { files: string[] };
    expect(pkg.files).toContain("dist");
  });
});

describe.skipIf(!built)("npm build: readers in dist/formats/, reached by import()", () => {
  const formatFiles = new Set(SEAM_NAMES.map((n) => `formats/${n}.js`));
  const entries = [
    "index.js",
    "register.js",
    "components/index.js",
    "schemas/index.js",
    "scrollytelling/index.js",
    "maplibre.js",
  ];
  /**
   * The entries and every shared module they load statically — what a page
   * using core downloads. Shared modules only a reader reaches (geotiff.js's
   * codec sub-chunks share code with formats/cog.js) load on demand too.
   */
  const npmFiles = built ? staticClosure(entries) : entries;
  /**
   * What only `index.js` reaches: the public API still exports the live
   * managers (data/index, ui/index; KTD6), so their code is reachable from
   * it statically. Every other entry — `register.js`, `components/index.js`
   * — must not reach them.
   */
  const indexOnly = built ? new Set(staticClosure(["index.js"]).filter((f) => !staticClosure(entries.filter((e) => e !== "index.js")).includes(f))) : new Set<string>();

  /**
   * What only the public index and `schemas/index.js` reach: they register
   * `classify:` and the source checks at import (ml-7qa.5 U2), so their
   * synchronous APIs read every document. `register.js`, `components/` and
   * `/scrollytelling` load them through `formats/<name>.js`.
   */
  const EAGER_ENTRIES = ["index.js", "schemas/index.js"];
  const eagerOnly = built
    ? new Set(staticClosure(EAGER_ENTRIES).filter((f) => !staticClosure(entries.filter((e) => !EAGER_ENTRIES.includes(e))).includes(f)))
    : new Set<string>();

  /** What only the DOM-free scrollytelling entry and the public index reach (the engine, on purpose). */
  const storyOnly = built
    ? new Set(staticClosure(STORY_ENTRIES).filter((f) => !staticClosure(entries.filter((e) => !STORY_ENTRIES.includes(e))).includes(f)))
    : new Set<string>();

  it("the FlatGeobuf and GeoParquet readers name the CDN chunk their decode worker imports, in the form bundlers emit (ml-xe2c)", () => {
    // A reader rebundled into an app's lazy chunk imports the app's chunks,
    // which a worker can't run: the worker imports the self-contained CDN
    // chunk instead, by a literal `new URL(…, import.meta.url)` that Vite,
    // Rollup, webpack 5 and Parcel emit as an asset. `../chunks/` resolves
    // from dist/formats/ and dist/shared/ alike.
    for (const reader of ["flatgeobuf", "geoparquet"]) {
      const npm = [`formats/${reader}.js`, ...readdirSync(join(DIST, "shared")).map((f) => `shared/${f}`)]
        .filter((f) => f.endsWith(".js"))
        .filter((f) => readFileSync(join(DIST, f), "utf8").includes(`new URL("../chunks/${reader}.js", import.meta.url)`));
      expect(npm, reader).toHaveLength(1);
      expect(existsSync(join(DIST, "chunks", `${reader}.js`))).toBe(true);
      // The CDN chunk itself has no such reference (its worker imports it).
      expect(readFileSync(join(DIST, "chunks", `${reader}.js`), "utf8")).not.toContain("../chunks/");
    }
  });

  it("the story code reaches the element only through formats/story.js; /scrollytelling carries the engine on purpose (ml-7qa.5 U1)", () => {
    expect(existsSync(join(DIST, "formats/story.js"))).toBe(true);
    const register = staticClosure(["register.js"]);
    // The engine's wording: never in what register.js loads, in /scrollytelling's closure.
    for (const file of register) expect(read(file).includes("but the map has no layer by that name"), file).toBe(false);
    expect(staticClosure(["scrollytelling/index.js"]).some((f) => read(f).includes("but the map has no layer by that name"))).toBe(true);
  });

  it("emits each reader as its own module", () => {
    for (const file of formatFiles) expect(existsSync(join(DIST, file)), file).toBe(true);
  });

  it("no entry or shared module contains a reader, or imports one statically", () => {
    // Not vacuous: the entries do share code through dist/shared/.
    expect(npmFiles.some((f) => f.startsWith("shared/"))).toBe(true);
    for (const file of npmFiles) {
      const code = read(file);
      for (const [name, markers] of Object.entries(LIBRARY_MARKERS)) {
        if (name === "live" && indexOnly.has(file)) continue;
        if (name === "story" && storyOnly.has(file)) continue;
        if (
          (name === "classify" || name === "source-checks" || name === "extras" || name === "messages" || name === "sun" || name === "reader-words") &&
          eagerOnly.has(file)
        )
          continue;
        for (const marker of markers) expect(code.includes(marker), `${file} has ${name}: ${marker}`).toBe(false);
      }
      for (const marker of CODEC_MARKERS) expect(code.includes(marker), `${file} has a cog codec: ${marker}`).toBe(false);
      const statics = staticImports(code).filter((s) => /\/formats\//.test(s));
      expect(statics, file).toEqual([]);
    }
    const dynamic = npmFiles.flatMap((f) => dynamicImports(read(f)));
    for (const name of SEAM_NAMES) expect(dynamic).toContain(`../formats/${name}.js`);
  });

  it("classify and the source checks reach register.js only through formats/<name>.js; index.js registers them at import (ml-7qa.5 U2)", () => {
    const register = staticClosure(["register.js", "components/index.js", "scrollytelling/index.js"]);
    for (const file of register) {
      for (const name of ["classify", "source-checks"]) {
        for (const marker of LIBRARY_MARKERS[name]!) expect(read(file).includes(marker), `${file} has ${name}: ${marker}`).toBe(false);
      }
    }
    // Not vacuous: the public index carries both, statically.
    const index = staticClosure(["index.js"]);
    for (const name of ["classify", "source-checks"]) {
      for (const marker of LIBRARY_MARKERS[name]!) expect(index.some((f) => read(f).includes(marker)), `index.js lacks ${name}: ${marker}`).toBe(true);
    }
  });

  it("the message catalogue reaches register.js only through formats/messages.js; index.js carries it statically (ml-7qa.5 U4)", () => {
    expect(existsSync(join(DIST, "formats/messages.js"))).toBe(true);
    const register = staticClosure(["register.js", "components/index.js", "scrollytelling/index.js"]);
    expect(register.flatMap((f) => dynamicImports(read(f)))).toContain("../formats/messages.js");
    for (const file of register) {
      for (const marker of LIBRARY_MARKERS.messages!) expect(read(file).includes(marker), `${file} has messages: ${marker}`).toBe(false);
    }
    // Not vacuous: the public index carries it (registered at import: every card and notice in the same turn).
    const index = staticClosure(["index.js"]);
    for (const marker of LIBRARY_MARKERS.messages!) expect(index.some((f) => read(f).includes(marker)), `index.js lacks messages: ${marker}`).toBe(true);
  });

  it("the readers' words reach register.js only through formats/reader-words.js; index.js carries them statically (reader U5)", () => {
    expect(existsSync(join(DIST, "formats/reader-words.js"))).toBe(true);
    const register = staticClosure(["register.js", "components/index.js", "scrollytelling/index.js"]);
    expect(register.flatMap((f) => dynamicImports(read(f)))).toContain("../formats/reader-words.js");
    for (const file of register) {
      for (const marker of LIBRARY_MARKERS["reader-words"]!) expect(read(file).includes(marker), `${file} has reader-words: ${marker}`).toBe(false);
    }
    // Not vacuous: the public index carries them (registered at import: a FormatError built by a script reads as a reader's).
    const index = staticClosure(["index.js"]);
    for (const marker of LIBRARY_MARKERS["reader-words"]!) expect(index.some((f) => read(f).includes(marker)), `index.js lacks reader-words: ${marker}`).toBe(true);
  });

  it("the map's extras reach register.js only through formats/extras.js; index.js carries them statically (ml-7qa.5 U3)", () => {
    const register = staticClosure(["register.js", "components/index.js", "scrollytelling/index.js"]);
    for (const file of register) {
      for (const marker of LIBRARY_MARKERS.extras!) expect(read(file).includes(marker), `${file} has extras: ${marker}`).toBe(false);
    }
    // Not vacuous: the public index carries them (its exports, and they are registered at import).
    const index = staticClosure(["index.js"]);
    for (const marker of LIBRARY_MARKERS.extras!) expect(index.some((f) => read(f).includes(marker)), `index.js lacks extras: ${marker}`).toBe(true);
  });

  it("the live managers reach index.js only, as the public API's exports (KTD6)", () => {
    // Not vacuous: index.js does carry them, through a module no other entry loads.
    const carriers = [...indexOnly].filter((f) => LIBRARY_MARKERS.live!.some((m) => read(f).includes(m)));
    // (The check above holds every other entry's closure to all the markers.)
    expect(carriers.length).toBeGreaterThan(0);
  });
});
