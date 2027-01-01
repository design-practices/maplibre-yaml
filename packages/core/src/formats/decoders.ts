/**
 * @file The one seam every on-demand library is reached through
 * @module @maplibre-yaml/core/formats/decoders
 *
 * @description
 * The third-party readers behind the cloud-native formats (pmtiles,
 * flatgeobuf, and those still to come) and the library's own on-demand code
 * (the update engine for live documents, and the live-data polling and
 * streaming) are **not** part of the main bundle. Each is one literal
 * `import()` in {@link LOADERS}, and the build turns each into a file of its
 * own that a page downloads only when a document uses that format — or, for
 * the engine, when a running map is first given a changed document. (The
 * TOML reader and the converter are the document side's own seam,
 * formats/document-loaders.ts, in the same form; ADR-002 decoders split,
 * step 3.)
 *
 * - **CDN / plain HTML** (`register.js` → `dist/register.browser.js`): the
 *   library becomes `dist/chunks/<name>.js`, fetched relative to the bundle's
 *   own URL — so it works from unpkg/jsDelivr, a copied `dist/` folder, or a
 *   GitHub Pages subpath. Self-hosting means copying the whole `dist/`.
 * - **npm / bundlers** (`dist/register.js`, `dist/index.js`):
 *   `dist/formats/<name>.js` (code they share in `dist/shared/`), which Vite,
 *   Astro and webpack turn into a lazy chunk of the consumer's build; Node
 *   (`mlym emit`, SSR) imports it the same way.
 * - **`index.browser.js`** (one-file tooling build): inlined, as before.
 *
 * `tsup.config.ts` reads this table: every `name: () => import("spec")` line
 * becomes `chunks/<name>.js` in the CDN build and `formats/<name>.js` in the
 * npm build (`tests/lazy-chunks` asserts both). A chunk shares no code with
 * the main bundle, so esbuild emits no shared chunk and a page with no
 * cloud-native source makes zero extra requests. The cloud-format chunks hold the library *and* its adapter (bundle headroom
 * U5): FlatGeobuf and GeoParquet their data providers
 * (formats/lib/flatgeobuf.ts, formats/lib/geoparquet.ts), COG the `cog://`
 * preflight and handler (formats/lib/cog-reader.ts), PMTiles the failure
 * path (formats/lib/pmtiles.ts). Each is handed what it uses of core as a
 * host (renderer/cloud-host.ts), and the protocol registrations stay in the
 * main bundle (formats/pmtiles.ts, formats/cog-protocol.ts) — so a page
 * still makes one request per format.
 *
 * ## Adding a format (geoparquet, cog, …)
 *
 * 1. Add **one line** to {@link LOADERS}: `geoparquet: () => import("hyparquet"),`
 *    — a literal specifier (bare package or a path), nothing computed. The
 *    library may be a devDependency (bundled into the chunk, like pmtiles)
 *    or a dependency (the CDN chunk bundles it; the npm build keeps the bare
 *    `import()` for the consumer's bundler).
 * 2. In your own module (e.g. `formats/pmtiles.ts`), get the library with
 *    `const { Protocol } = await getDecoder("pmtiles");`. Import only
 *    **types** from the library statically (`import type …`): a value
 *    import would pull the library back into the main bundle. (Or, as
 *    FlatGeobuf and GeoParquet do, put the adapter in the chunk beside the
 *    library and hand it core through a host.)
 * 3. A format chunk never imports core modules from the library side, and
 *    never imports maplibre-gl: what a reader needs from core or
 *    maplibre-gl is handed to it (a host, renderer/cloud-host.ts). (A
 *    non-type import of core code from inside a self-contained chunk is a
 *    second copy of that code, and in the npm build esbuild moves the
 *    shared code into a third file every page then downloads;
 *    `tests/lazy-chunks.test.ts` fails on that.) The update and live chunks
 *    (and the document seam's TOML and convert chunks) follow the same
 *    rule: core code, reached through `getDecoder`, importing core modules
 *    as types only — the renderer hands the update engine everything it
 *    touches (`UpdateHost`).
 *
 * ## Core-code chunks (the host link, ml-7qa.5 U0)
 *
 * Code of the library's own that only some pages use — and that uses much of
 * core — goes in {@link CORE_LOADERS} instead. It imports core as ordinary
 * source does, and only through the **host link**: the CDN build
 * (scripts/host-link.ts) turns each value import of a module the entry
 * already carries into a read from a registry the entry publishes at startup
 * under `Symbol.for("maplibre-yaml/core@<version>")` (formats/host-link.ts).
 * The chunk runs on the entry's own module instances, and carries none of
 * their code. A chunk from another version finds no registry, and
 * {@link getDecoder} rejects with the {@link foreignChunk} notice. The npm
 * build needs no link: esbuild's code splitting shares the modules.
 * 4. A failure to download the chunk rejects {@link getDecoder} with a
 *    `FormatError` of code `"chunk"` whose message names the file and
 *    says to copy the whole `dist/` folder or use the CDN. Report it on the
 *    affected source only (the notice path), as pmtiles/flatgeobuf do.
 *
 * Anything that must happen synchronously (registering a URL protocol before
 * `new Map()`) registers a thin handler at once and awaits the library inside
 * it — see formats/pmtiles.ts.
 */

import type { CloudFormat } from "./detect";
import type { FormatError } from "./errors";
// The loading machinery (cache, retry, the chunk and foreign-chunk notices) is the
// document side's (formats/seam.ts, ADR-002 decoders split step 2); this file keeps the tables.
import { createSeam, reimport, type SeamModules } from "./seam";
// The document side's own table (step 3): `toml` and `convert` live there, and
// this file's loader still answers for them (see below).
import {
  chunkFailure as documentChunkFailure,
  foreignChunk as documentForeignChunk,
  getDecoder as getDocumentDecoder,
  isDocumentDecoder,
  type DocumentDecoders,
} from "./document-loaders";

/**
 * What core calls in the `cog` chunk (formats/lib/cog.ts), named
 * here: `@geomatico/maplibre-cog-protocol`'s own declaration types can't be
 * named from core's emitted declarations (TS2742).
 */
interface CogLibrary {
  cogProtocol: (params: { url: string; type?: string }) => Promise<{ data: unknown }>;
  readCogHeader: typeof import("./cog-header").readCogHeader;
  readCogHeaderParts: typeof import("./cog-header").readCogHeaderParts;
  isCloudOptimized: typeof import("./cog-header").isCloudOptimized;
  shareFirstBlock: typeof import("./lib/cog-first-block").shareFirstBlock;
  dropFirstBlock: typeof import("./lib/cog-first-block").dropFirstBlock;
  // The adapter (bundle headroom U5), handed core by formats/cog-protocol.ts.
  useHost: typeof import("./lib/cog-reader").useHost;
  handle: typeof import("./lib/cog-reader").handle;
  preflight: typeof import("./lib/cog-reader").preflight;
  classifyCogError: typeof import("./lib/cog-reader").classifyCogError;
  // The GeoTIFF band reader (grid source, U2): what `encoding: geotiff` on a
  // grid reads with, so one copy of geotiff.js serves the COG protocol and
  // the grid chunk (which reaches it through its host's `getDecoder`).
  readBands: typeof import("./lib/geotiff-bands").readBands;
  // Its failures' wording (ml-7qa.5 U4), registered by the seam as it loads.
  describeFailure: typeof import("./wording/cog").describeCogReaderFailure;
}

/**
 * The core-code chunks (see "Core-code chunks" above): the library's own
 * code, built as `chunks/<key>.js` linked to the entry. Same form as
 * {@link LOADERS}, one `key: () => import("…")` per line: tsup.config.ts
 * reads this table by its name.
 */
const CORE_LOADERS = {
  // `<ml-scrollytelling>`'s implementation (ml-7qa.5 U1): the story engine,
  // its renderers and stylesheet, the story legend. The element itself is a
  // small shell in the entry (components/ml-scrollytelling.ts) that loads
  // this on connect, alongside the story's `src`.
  story: () => import("../components/story-element"),
  // `classify:` (ml-7qa.5 U2): its schema, checks, compiler, palettes,
  // legend lines and live runtime. The parser loads it for the first
  // document with a `classify:` (or a COG `colorRamp:`, which reads the
  // palettes) and fills the `classify` slot (extension-slots.ts).
  classify: () => import("../classify/extension"),
  // The cloud-native, COG, grid and STAC source checks and the STAC
  // resolver (ml-7qa.5 U2): loaded by the parser for the first document
  // whose sources need them, into the `source-checks` slot.
  "source-checks": () => import("../parser/source-checks"),
  // The map's extras (ml-7qa.5 U3): the legend, the params panel, the
  // `images:` loader, `markers:` and the controls but the attribution. The
  // renderer starts it when a document uses one (renderer/extras-needs.ts)
  // and applies its chrome when it is in, into the `extras` slot (extension-slots.ts).
  extras: () => import("../renderer/extras"),
  // The message catalogue, the error card and the notice (ml-7qa.5 U4):
  // `<ml-map>` loads it on its first problem (components/messages-slot.ts)
  // into the `messages` slot; the first-line set stays in the entry.
  messages: () => import("../components/messages"),
  // `light.sun` (ml-3mwb U3): NOAA's solar position, local time to UTC and
  // the sun's checks. The parser loads it for a document with `light.sun`
  // into the `sun` slot; the renderer then resolves the light synchronously.
  sun: () => import("../sun/extension"),
  // A Protomaps basemap (`mapStyle: { pmtiles: … }`, ml-cnv.7): the
  // @protomaps/basemaps generator with the style it builds, the file checks
  // and the renderer's loader (ml-7qa.5 U3). The renderer and the emitter
  // reach it through formats/protomaps-style.ts; `<ml-map>` starts it at parse.
  "protomaps-basemap": () => import("./protomaps-basemap"),
  // `3d-tiles` layers (ml-3mwb.7.17): the hand-off to a registered 3D Tiles
  // host, the fallback and its notice, the Google attribution block. The
  // layer manager loads it for the first `3d-tiles` layer on a page.
  "3d-tiles": () => import("../renderer/tiles-layers"),
} satisfies Record<string, () => Promise<unknown>>;

/**
 * The on-demand libraries, one literal `import()` each. The key is the
 * chunk's name (`dist/chunks/<key>.js`) and the name {@link getDecoder}
 * takes. Keep one `key: () => import("…")` per line: tsup.config.ts reads
 * these lines.
 */
const LOADERS = {
  pmtiles: () => import("./lib/pmtiles"),
  flatgeobuf: () => import("./lib/flatgeobuf"),
  geoparquet: () => import("./lib/geoparquet"),
  // Brotli's decoder is mostly a dictionary (~68 KB gzip): its own chunk,
  // fetched only for a GeoParquet file whose footer says brotli.
  "geoparquet-brotli": () => import("./lib/geoparquet-brotli"),
  cog: () => import("./lib/cog") as Promise<CogLibrary>,
  // The live-documents update engine (renderer/update, 0.10): the differ,
  // the apply step and the runtime re-sync, awaited by `MapRenderer.update`
  // on a running map's first changed document.
  update: () => import("../renderer/update/index"),
  // Live data (data/live, bundle headroom): polling, streaming and the merge
  // strategies, awaited by `LayerManager` once a source with `refresh:` has
  // its first data on the map. A static document never asks for it.
  live: () => import("../data/live/index"),
  // The grid source's decoders and sampler (formats/lib/grid, U2): PNG,
  // nullschool JSON, and GeoTIFF through the `cog` chunk's band reader,
  // awaited by the renderer for the first `type: grid` source on a page.
  grid: () => import("./lib/grid"),
  // The `flow` and `field` layers (formats/lib/flow, flow and field layers
  // U2): both custom layers, their shaders, the ramp and field textures,
  // awaited by the renderer for the first such layer on a page.
  flow: () => import("./lib/flow/index"),
  // Reprojection (formats/lib/proj, ml-cnv.8): a custom proj4 build and the
  // bundled EPSG table. The reader chunks ask for it through their host's
  // `getDecoder("proj")` (renderer/cloud-host) for a file in a projected CRS.
  proj: () => import("./lib/proj"),
  // The STAC resolver (formats/lib/stac, STAC sources U2): the catalog walk,
  // item lookup, asset rules and media-type map, awaited by a host for the
  // `stac:` sources of a document before its renderer is built.
  stac: () => import("./lib/stac"),
  // Large GeoJSON (ml-37r.18): the tiler worker (geojson-vt and vt-pbf,
  // inlined as a string) and the URL protocol its tiles are served under, awaited
  // by the layer manager for the first GeoJSON `url:` whose body passes the
  // size threshold (renderer/large-geojson.ts).
  "geojson-tiler": () => import("./lib/geojson-tiler"),
  ...CORE_LOADERS,
} satisfies Record<string, () => Promise<unknown>>;

/** The names this table loads itself. */
type RuntimeDecoderName = keyof typeof LOADERS;

/**
 * The library module behind each on-demand name: this table's, and the
 * document side's (`toml`, `convert`) that {@link getDecoder} still answers for.
 */
export type Decoders = SeamModules<typeof LOADERS> & DocumentDecoders;

/** The names {@link getDecoder} can load. */
export type DecodedFormat = keyof Decoders;

/** The reader chunks that word their own failures (`describeFailure`, ml-7qa.5 U4): one without it is another version's. */
const WORDED_READERS: ReadonlySet<DecodedFormat> = new Set(["flatgeobuf", "geoparquet", "cog", "pmtiles", "grid", "stac"]);

/** This table's loader (formats/seam.ts, where each function is documented). */
const seam = createSeam(LOADERS, WORDED_READERS);

/**
 * The on-demand library for `name`, downloaded on first use and shared by
 * every map on the page; rejects with a `chunk` `FormatError` when its file
 * can't be downloaded, and the next call downloads it again (under a
 * `?retry=` URL where the browser named it). A document-side name (`toml`,
 * `convert`) is answered by its own seam (formats/document-loaders.ts): for
 * one release this entry point serves both tables, so runtime callers of
 * the two need no change (ADR-002 decoders split, step 3).
 */
export function getDecoder<F extends DecodedFormat>(name: F): Promise<Decoders[F]> {
  const pending = isDocumentDecoder(name) ? getDocumentDecoder(name) : seam.getDecoder(name as RuntimeDecoderName);
  return pending as Promise<Decoders[F]>;
}

/**
 * What {@link getDecoder} rejects with when `name`'s file failed to load:
 * the `chunk` `FormatError` naming `file`, or the foreign-chunk one for a
 * chunk that found no entry of its own version.
 *
 * @internal
 */
export function chunkFailure(name: DecodedFormat, error: unknown, file?: string): FormatError {
  return isDocumentDecoder(name) ? documentChunkFailure(name, error, file) : seam.chunkFailure(name, error, file);
}

/** The `chunk` `FormatError` for `name`'s file when it is from another maplibre-yaml version. */
export function foreignChunk(name: DecodedFormat): FormatError {
  return isDocumentDecoder(name) ? documentForeignChunk(name) : seam.foreignChunk(name);
}

/** Start downloading `name`'s module without waiting; never rejects. */
export function prefetchDecoder(name: DecodedFormat): void {
  getDecoder(name).catch(() => undefined);
}

/**
 * Ask again for a reader file that failed: the seam's retry hook
 * (formats/seam.ts), shared by every seam on the page. A test seam, hence an
 * object.
 *
 * @internal
 */
export { reimport };

/** Whether this version has a reader for `format`. */
export function hasDecoder(format: CloudFormat): format is CloudFormat & DecodedFormat {
  return Object.prototype.hasOwnProperty.call(LOADERS, format);
}
