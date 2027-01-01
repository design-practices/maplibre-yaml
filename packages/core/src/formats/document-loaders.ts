/**
 * @file The document side's seam: the on-demand code a document is read, checked or converted with (ADR-002 decoders split, steps 3 and 4)
 * @module @maplibre-yaml/core/formats/document-loaders
 *
 * @description
 * A second seam file (the list `SEAMS` in tsup.config.ts): the lazy chunks
 * the document side reaches on its own, so the parser and the converter no
 * longer import the runtime's table (formats/decoders.ts). Same form as that
 * table — one `key: () => import("…")` per line, read by tsup.config.ts,
 * tests/lazy-chunks.test.ts and tests/build/strip-describe.test.ts — built
 * with the shared machinery (formats/seam.ts), which gives it the same
 * chunk-failure and retry behaviour. The chunk names and files are unchanged:
 * `chunks/toml.js` and `chunks/convert.js` on the CDN, `formats/toml.js` and
 * `formats/convert.js` for bundlers.
 *
 * Its {@link CORE_LOADERS} (step 4) are the document side's extension slots
 * (extension-slots.ts): `classify`, `source-checks` and `sun`, core-code
 * chunks the parser loads (parser/extension-needs.ts) for a document that
 * needs them. They keep the host link (the CDN build reads a
 * `CORE_LOADERS` block in every seam file) and their chunk names. The
 * runtime's slots, `extras` and `messages`, stay in formats/decoders.ts and
 * load through runtime-extensions.ts.
 *
 * This file lives in `src/formats/` because the build resolves a spec
 * relative to that directory, whichever seam file writes it (`entryFor` in
 * tsup.config.ts); the package map classifies it document-side by a file
 * rule (scripts/lib/adr-002-package-map.mjs).
 *
 * For one release formats/decoders.ts still answers every name of this
 * file's by delegating here, so runtime callers need no change
 * (components/document-ingest.ts prefetches the reader for a `.toml` URL;
 * renderer/map-renderer.ts and `<ml-map>` load `sun` and `source-checks`
 * through parser/extension-needs.ts, which imports this file).
 */

import { createSeam, type SeamModules } from "./seam";

/**
 * The document side's core-code chunks (formats/decoders.ts, "Core-code
 * chunks"): the library's own code, built as `chunks/<key>.js` linked to the
 * CDN entry, each filling the extension slot of its name (extension-slots.ts).
 * Same form as {@link DOCUMENT_LOADERS}, one `key: () => import("…")` per
 * line: tsup.config.ts reads this table by its name.
 */
const CORE_LOADERS = {
  // `classify:` (ml-7qa.5 U2): its schema, checks, compiler, palettes,
  // legend lines and live runtime. The parser loads it for the first
  // document with a `classify:` (or a COG `colorRamp:`, which reads the
  // palettes) and fills the `classify` slot.
  classify: () => import("../classify/extension"),
  // The cloud-native, COG, grid and STAC source checks and the STAC
  // resolver (ml-7qa.5 U2): loaded by the parser for the first document
  // whose sources need them, into the `source-checks` slot.
  "source-checks": () => import("../parser/source-checks"),
  // `light.sun` (ml-3mwb U3): NOAA's solar position, local time to UTC and
  // the sun's checks. The parser loads it for a document with `light.sun`
  // into the `sun` slot; the renderer then resolves the light synchronously.
  sun: () => import("../sun/extension"),
} satisfies Record<string, () => Promise<unknown>>;

/**
 * The document side's on-demand code, one literal `import()` each. The key
 * is the chunk's name (`dist/chunks/<key>.js`) and the name {@link getDecoder}
 * takes. Keep one `key: () => import("…")` per line: tsup.config.ts reads
 * these lines. A name here must not appear in formats/decoders.ts too (the
 * build refuses a name declared twice).
 */
const DOCUMENT_LOADERS = {
  // The TOML reader (parser/toml, 0.10): toml-eslint-parser plus the walk
  // that builds the value, its positions and the TOML hints, awaited by
  // `parseDocumentText` for the first TOML document a page reads.
  toml: () => import("../parser/toml/index"),
  // The converter's printers and loss rules (convert/, 0.10), awaited by
  // `convertDocument` (`mlym convert`, the playground's language toggle).
  // No element imports `convertDocument`, so a page never asks for it.
  convert: () => import("../convert/chunk"),
  ...CORE_LOADERS,
} satisfies Record<string, () => Promise<unknown>>;

/** The module behind each of the document side's on-demand names. */
export type DocumentDecoders = SeamModules<typeof DOCUMENT_LOADERS>;

/** The names {@link getDecoder} can load. */
export type DocumentDecoderName = keyof DocumentDecoders;

/**
 * This table's seam (formats/seam.ts, where each function is documented), over
 * this table and its own cache. formats/decoders.ts answers for these names
 * through this object; the document side imports the functions below.
 */
export const documentSeam = createSeam(DOCUMENT_LOADERS);

/** The same four as formats/decoders.ts exports, for this table. */
export const { getDecoder, chunkFailure, foreignChunk, prefetchDecoder } = documentSeam;

/** Whether `name` is one of this table's: what formats/decoders.ts routes here. */
export function isDocumentDecoder(name: string): name is DocumentDecoderName {
  return Object.prototype.hasOwnProperty.call(DOCUMENT_LOADERS, name);
}
