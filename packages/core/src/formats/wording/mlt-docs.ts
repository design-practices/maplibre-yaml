/**
 * @file The Large data guide's address and its MLT section (ml-7qa.5 U4)
 * @module @maplibre-yaml/core/formats/wording/mlt-docs
 *
 * @description
 * A leaf of its own: the MLT notices (formats/wording/notes.ts, and the
 * checked phase's int64 note, parser/check-remote.ts) link the one section,
 * and the readers' words that link the rest (formats/wording/docs.ts) read it
 * from here. Its one import is the brand leaf (`DOCS_BASE_URL`), which every
 * chunk carries a copy of too.
 */

import { DOCS_BASE_URL } from "../../brand";

/** The docs site's guides. */
export const GUIDES = `${DOCS_BASE_URL}/guides/`;
/** The Large data guide: which format for how many features, one command per route (0.10 U5, KTD14). */
export const LARGE_DATA = `${GUIDES}large-data/`;
/** The guide's MLT section, which the entry's MLT notices link. */
export const MLT_TILES_DOCS = `${LARGE_DATA}#mlt-tiles`;
