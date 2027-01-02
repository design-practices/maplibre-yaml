/**
 * @file The contract every reader chunk declares to the seam (reader U5, ml-0vdf.9)
 * @module @maplibre-yaml/core/formats/lib/chunk-protocol
 *
 * @description
 * Each reader chunk (`pmtiles`, `flatgeobuf`, `geoparquet`, `cog`, `grid`,
 * `stac`) re-exports {@link chunkProtocol}; the seam that loads it
 * (formats/seam.ts) refuses a chunk whose value is not the one it expects
 * (`READER_CHUNK_PROTOCOL`, formats/host-link.ts): a chunk from another
 * maplibre-yaml version. This is the formats side's copy of that number,
 * pinned equal by tests/formats/chunk-protocol.test.ts, so a chunk imports
 * nothing from the document side. A leaf.
 */

/** This version's reader-chunk contract: 2, codes and notes, no words (see formats/host-link.ts). */
export const chunkProtocol = 2;
