/**
 * @file The docs pages large-data hints link (ml-7qa.5 U4)
 * @module @maplibre-yaml/core/formats/wording/docs
 *
 * @description
 * The readers' large-data wording (formats/wording/large-data.ts) and
 * `classify:`'s `mlym breaks` hint link these; the entry's MLT notice links
 * only the one in mlt-docs.ts.
 */

import { GUIDES, LARGE_DATA, MLT_TILES_DOCS } from "./mlt-docs";

export { MLT_TILES_DOCS };

/**
 * The docs pages large-data hints link: the Large data guide and the
 * sections they point at (anchors pinned in docs/scripts/check-stable-urls),
 * and each by-view format's own "Large files" section (its limits).
 */
export const LARGE_DATA_DOCS = {
  guide: LARGE_DATA,
  whichFormat: `${LARGE_DATA}#which-format`,
  prepare: `${LARGE_DATA}#mlym-prepare`,
  pmtiles: `${LARGE_DATA}#parcel-fabrics-pmtiles`,
  overviews: `${LARGE_DATA}#overview-geoparquet`,
  classBreaks: `${LARGE_DATA}#class-breaks`,
  mlt: MLT_TILES_DOCS,
  geoparquet: `${GUIDES}geoparquet/#large-files`,
  flatgeobuf: `${GUIDES}flatgeobuf/#large-files`,
} as const;
