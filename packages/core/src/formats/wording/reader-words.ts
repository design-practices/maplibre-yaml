/**
 * @file The readers' words, as the `reader-words` on-demand chunk (reader U5, ml-0vdf.9)
 * @module @maplibre-yaml/core/formats/wording/reader-words
 *
 * @description
 * The reader chunks (`pmtiles`, `flatgeobuf`, `geoparquet`, `cog`, `grid`,
 * `stac`) raise codes and facts and ship no words (RFC 2026-12-28-003 §4b).
 * The words are the document side's, and reach a page in this chunk, which
 * the runtime's seam (formats/decoders.ts) loads beside the first reader
 * chunk a page asks for and registers before that reader can raise
 * anything (formats/seam.ts): so a `FormatError`'s message is still whole
 * and synchronous, a page with no cloud-native source downloads none of it,
 * and the CDN entry carries none of it (ml-7qa.5 U4). The npm root entry
 * registers the same words at import (extensions-eager.ts).
 */

import type { FormatFailure } from "../errors";
import { describeCloudFailure } from "./large-data";
import { describeCogFailure } from "./cog";
import { describeGridFailure } from "./grid";
import { describeStacSourceFailure } from "./stac";
import { describeReaderFailure } from "./reader";

export { describeReaderNote as describeNote } from "./notes";

/**
 * Every reader's failures in plain language — FlatGeobuf and GeoParquet,
 * COG, grid and STAC sources, then what any reader raises — `undefined` for
 * what only the entry words (formats/describe-failure.ts). The format
 * wordings are disjoint (each answers for its own format, STAC for its
 * `stac-*` codes), so their order changes no sentence.
 */
export function describeFailure(failure: FormatFailure): string | undefined {
  return (
    describeCloudFailure(failure) ??
    describeCogFailure(failure) ??
    describeGridFailure(failure) ??
    describeStacSourceFailure(failure) ??
    describeReaderFailure(failure)
  );
}
