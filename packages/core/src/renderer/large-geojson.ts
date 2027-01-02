/**
 * @file Which GeoJSON `url:` sources may be drawn from tiles cut in a worker (ml-37r.18 U9, U13)
 * @module @maplibre-yaml/core/renderer/large-geojson
 *
 * @description
 * A GeoJSON file whose body reaches {@link LARGE_GEOJSON_BYTES} (decoded)
 * is not parsed on the main thread: the layer manager streams it to the
 * tiler worker (the `geojson-tiler` chunk) and draws it as a `vector`
 * source of the tiles it serves (its own URL protocol), its layers on source-layer
 * `_geojsonTileLayer` — the main thread keeps only the feature count and
 * the bounds. Smaller files load exactly as before.
 *
 * There is no document key: the switch is the size. What keeps a source on
 * today's path whatever its size ({@link keepsGeoJSON}) is what a vector
 * source can't do (clustering, `line-gradient`), what replaces or merges
 * its data (`refresh:`, `stream:`, `updateStrategy:`, inline `data:`), a
 * FlatGeobuf or GeoParquet file (their own readers), and a URL that follows
 * a time parameter. A page (the host, not the document) can turn tiling
 * off: `largeGeoJSON: "main"` as a renderer option, or `MLMap.largeGeoJSON`
 * for every map on the page. maplibre-gl 3 has no promise-form
 * `addProtocol` and never tiles; neither does a page whose Content Security
 * Policy refuses `blob:` workers (the chunk finds out, and the file is read
 * on the main thread). A worker that stops after it started is replaced by
 * the main-thread path once, below {@link MAIN_THREAD_GEOJSON_BYTES}; a
 * live `url:` edit is sized anew either way (ml-yor8).
 *
 * Side-effect free and maplibre-gl free: the layer manager and `<ml-map>`'s
 * `fitTo` prefetch read it.
 */

import { formatOfSource } from "../formats/detect";
import { templateKeys } from "../utils/time-templates";

/** How a page's large GeoJSON loads: tiled in a worker (the default), or on the main thread as before 0.12. */
export type LargeGeoJSONMode = "tile" | "main";

/** The host's setting: a mode, or a mode and the decoded size (bytes) from which a file counts as large. */
export type LargeGeoJSONOption = LargeGeoJSONMode | { mode?: LargeGeoJSONMode; threshold?: number };

/**
 * The decoded size from which a GeoJSON `url:` is tiled in a worker: 16 MB,
 * about 43,000 parcel polygons. Below it the main thread's parse costs
 * little; above it, it freezes the page for ~30 ms per MB and keeps 1.6–2×
 * the file in memory (docs/plans/2026-12-24-002-perf-large-vector-plan.md, U0).
 */
export const LARGE_GEOJSON_BYTES = 16_000_000;

/** The page-wide setting (`MLMap.largeGeoJSON`): a renderer's own option wins. */
export const largeGeoJSONDefault: { option?: LargeGeoJSONOption } = {};

/**
 * The size from which a GeoJSON `url:` is tiled, under `option` (else the
 * page's setting) on maplibre-gl `version`; undefined when nothing is
 * tiled: the host chose `"main"`, or maplibre-gl is older than 4 (no
 * promise-form `addProtocol`).
 */
export function largeGeoJSONThreshold(option: LargeGeoJSONOption | undefined, version: string | undefined): number | undefined {
  const o = option ?? largeGeoJSONDefault.option;
  const { mode, threshold } = typeof o === "string" ? { mode: o, threshold: undefined } : (o ?? {});
  if (mode === "main" || !(Number(version?.split(".")[0]) >= 4)) return undefined;
  return threshold ?? LARGE_GEOJSON_BYTES;
}

const LIVE = ["refresh", "refreshInterval", "updateStrategy", "stream", "data", "prefetchedData"];

/**
 * Whether a GeoJSON `url:` source keeps the main-thread path whatever its
 * size (see the file comment). `spec` is the source as the document wrote
 * it (a time template unfilled); `lineGradient`: a layer over it paints
 * `line-gradient`.
 */
export function keepsGeoJSON(spec: Record<string, unknown>, lineGradient: boolean): boolean {
  if (lineGradient || spec["lineMetrics"] || LIVE.some((key) => spec[key] !== undefined)) return true;
  if (Object.keys(spec).some((key) => key.startsWith("cluster") && spec[key] !== undefined && spec[key] !== false)) return true;
  const format = formatOfSource(spec);
  return format === "flatgeobuf" || format === "geoparquet" || templateKeys(spec).size > 0;
}

/**
 * The decoded size from which a GeoJSON file can't be read on the main
 * thread at all: V8 holds no string longer than 2^29 − 24 characters
 * (~537 MB of ASCII), and the page parses a body from one. 500 MB leaves
 * room for that. A tiled file whose worker stopped is read on the page
 * instead only below it (ml-yor8).
 */
export const MAIN_THREAD_GEOJSON_BYTES = 500_000_000;

/** The sources a `line-gradient` layer draws from, by name (named sources are added before any layer). */
export function lineGradientSources(layers: readonly unknown[]): Set<string> {
  const ids = new Set<string>();
  for (const layer of layers) {
    const l = layer as { source?: unknown; paint?: Record<string, unknown> } | null;
    if (typeof l?.source === "string" && l.paint?.["line-gradient"] !== undefined) ids.add(l.source);
  }
  return ids;
}
