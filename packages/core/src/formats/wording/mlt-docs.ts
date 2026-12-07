/**
 * @file The Large data guide's address and its MLT section (ml-7qa.5 U4)
 * @module @maplibre-yaml/core/formats/wording/mlt-docs
 *
 * @description
 * A leaf of its own: the entry's MLT notice links the one section, and the
 * chunks that link the rest (formats/wording/docs.ts) read it from here, so
 * the entry carries no other docs link.
 */

/** The docs site's guides. */
export const GUIDES = "https://docs.maplibre-yaml.org/guides/";
/** The Large data guide: which format for how many features, one command per route (0.10 U5, KTD14). */
export const LARGE_DATA = `${GUIDES}large-data/`;
/** The guide's MLT section, which the entry's MLT notices link. */
export const MLT_TILES_DOCS = `${LARGE_DATA}#mlt-tiles`;
