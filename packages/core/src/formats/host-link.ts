/**
 * @file The host link's names, shared by the build and the seam (ml-7qa.5 U0, ml-7qa.8)
 * @module @maplibre-yaml/core/formats/host-link
 *
 * @description
 * A **core-code chunk** (the `CORE_LOADERS` table in formats/decoders.ts) is
 * the library's own code moved out of the CDN entry. It imports core modules
 * as ordinary source does; the CDN build (scripts/host-link.ts) turns each
 * value import of a module the entry already carries into a read from a
 * registry the entry publishes at startup, under
 * `globalThis[Symbol.for(hostLinkKey(version))]`. The chunk then runs on the
 * entry's own module instances (one `MLMap` class, one decoder cache), and
 * the key names the version, so a chunk from another version finds no
 * registry and throws an error named {@link HOST_LINK_ERROR}, which the seam
 * reports as the "copy the whole dist/" notice.
 *
 * A leaf: no imports, so the build script can load it.
 */

/** The `Symbol.for` key the CDN entry publishes its modules under. */
export function hostLinkKey(version: string): string {
  return `maplibre-yaml/core@${version}`;
}

/** The `name` of the error a chunk throws when no entry of its own version is on the page. */
export const HOST_LINK_ERROR = "HostLinkError";

/**
 * The `detail` of the seam's {@link import("./decoders").foreignChunk} error:
 * how a card recognises "a chunk from another version" (rather than by its
 * wording).
 */
export const FOREIGN_CHUNK_DETAIL = "this chunks/ folder is from another maplibre-yaml version; copy the whole dist/";

/**
 * The contract a reader chunk (`pmtiles`, `flatgeobuf`, `geoparquet`, `cog`,
 * `grid`, `stac`) declares by exporting `chunkProtocol`, which the seam
 * checks as the chunk loads (reader U5, ml-0vdf.9): chunk names carry no
 * version, so a cached or half-copied `chunks/` folder from another
 * maplibre-yaml version is told apart by this, and rejects with the
 * foreign-chunk notice ({@link FOREIGN_CHUNK_DETAIL}).
 *
 * - 1: the chunks that worded their own failures (ml-7qa.5 U4 to reader U4),
 *   recognised then by their `describeFailure` export; never written as a number.
 * - 2: the chunks that ship no words (reader U5): codes and notes, worded by
 *   the document side's `reader-words` chunk.
 *
 * The formats side carries its own copy (formats/lib/chunk-protocol.ts),
 * pinned equal by tests/formats/chunk-protocol.test.ts: the reader plugin
 * imports nothing from the document side.
 */
export const READER_CHUNK_PROTOCOL = 2;
