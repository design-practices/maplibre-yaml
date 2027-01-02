/**
 * @file The formats' everyday names, for messages (ml-7qa.5 U4)
 * @module @maplibre-yaml/core/formats/wording/labels
 *
 * @description
 * A leaf: the entry's first-line failure wording (formats/describe-failure.ts)
 * and the readers' wording (formats/wording/, the `reader-words` chunk) both name the
 * format, so each carries a copy of this table.
 */

/** The format's everyday name, for messages. */
export const FORMAT_LABELS: Record<string, string> = {
  pmtiles: "PMTiles",
  flatgeobuf: "FlatGeobuf",
  geoparquet: "GeoParquet",
  cog: "Cloud Optimized GeoTIFF (COG)",
  "protomaps-basemap": "Protomaps basemap",
  // A grid source (any encoding): the `expected` fact names the file kind
  // where it matters (`not-format`), the label stands in elsewhere.
  grid: "grid",
  // A `stac:` source's catalog, collection or item JSON (STAC sources U2).
  stac: "STAC",
};
