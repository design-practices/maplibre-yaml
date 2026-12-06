/**
 * @file The docs pages large-data hints link (ml-7qa.5 U4)
 * @module @maplibre-yaml/core/formats/wording/docs
 *
 * @description
 * A leaf: the readers' large-data wording (formats/wording/large-data.ts),
 * `classify:`'s `mlym breaks` hint and the entry's MLT notice all link these.
 */

/** The docs site's guides. */
const GUIDES = "https://docs.maplibre-yaml.org/guides/";
/** The Large data guide: which format for how many features, one command per route (0.10 U5, KTD14). */
const LARGE_DATA = `${GUIDES}large-data/`;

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
  mlt: `${LARGE_DATA}#mlt-tiles`,
  geoparquet: `${GUIDES}geoparquet/#large-files`,
  flatgeobuf: `${GUIDES}flatgeobuf/#large-files`,
} as const;
