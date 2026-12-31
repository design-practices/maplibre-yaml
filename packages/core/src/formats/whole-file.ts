/**
 * @file A whole-file read refused for size (ADR-002: moved from renderer/cloud-sources.ts, ml-0vdf.14)
 * @module @maplibre-yaml/core/formats/whole-file
 *
 * @description
 * The FlatGeobuf and GeoParquet readers throw it when a whole read would be
 * over the size guards, and the loader then reads by view. The class lives
 * with the readers that throw it, next to `BodyTooLarge` (formats/http.ts),
 * so the formats side no longer reaches into the renderer for its type. The
 * reader chunks still construct it only through their host
 * (`CloudHost.WholeFileTooLarge`, formats/cloud-host.ts): one class on the
 * page, so `instanceof` holds on both sides. renderer/cloud-sources.ts
 * re-exports it unchanged.
 */

import type { WholeFileCost } from "./wording/large-data";

/** A whole-file read refused for size: the caller reads by view instead. */
export class WholeFileTooLarge extends Error {
  /**
   * @param size - The bytes a whole read would transfer, when known.
   * @param opened - The file already opened (GeoParquet: its footer), reused
   *   by the by-view read instead of a second open.
   * @param features - The feature count, when that is what decided (ml-37r.16).
   * @param cost - What the read would cost against which limits (the notes
   *   and notices name the one it is over).
   */
  constructor(
    readonly size?: number,
    readonly opened?: unknown,
    readonly features?: number,
    readonly cost?: Omit<WholeFileCost, "format">
  ) {
    super("too large to load whole");
    this.name = "WholeFileTooLarge";
  }
}
