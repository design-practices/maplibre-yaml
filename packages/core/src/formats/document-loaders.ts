/**
 * @file The document side's seam: the on-demand code a document is read or converted with (ADR-002 decoders split, step 3)
 * @module @maplibre-yaml/core/formats/document-loaders
 *
 * @description
 * A second seam file (the list `SEAMS` in tsup.config.ts): the lazy chunks
 * the document side reaches on its own, so the parser and the converter no
 * longer import the runtime's table (formats/decoders.ts). Same form as that
 * table — one `key: () => import("…")` per line, read by tsup.config.ts,
 * tests/lazy-chunks.test.ts and tests/build/strip-describe.test.ts — built
 * with the shared machinery (formats/seam.ts), so a chunk that can't be
 * downloaded rejects with the same `chunk` `FormatError`, under the same
 * file name, with the same retry. The chunk names and files are unchanged:
 * `chunks/toml.js` and `chunks/convert.js` on the CDN, `formats/toml.js` and
 * `formats/convert.js` for bundlers.
 *
 * This file lives in `src/formats/` because the build resolves a spec
 * relative to that directory, whichever seam file writes it (`entryFor` in
 * tsup.config.ts); the package map classifies it document-side by a file
 * rule (scripts/lib/adr-002-package-map.mjs).
 *
 * For one release formats/decoders.ts still answers `getDecoder("toml")` and
 * `getDecoder("convert")` by delegating here, so runtime callers
 * (components/document-ingest.ts prefetches the reader for a `.toml` URL)
 * need no change.
 */

import { createSeam, type SeamModules } from "./seam";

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
