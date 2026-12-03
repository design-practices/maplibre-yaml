/**
 * @file Static checks for `stac:` sources (ml-37r.10, U1)
 * @module @maplibre-yaml/core/parser/stac-checks
 *
 * @description
 * What validation can tell from the document alone — no network — about a
 * source that names a STAC catalog, collection or item with `stac:` instead
 * of `url:`, in v1 and v2 maps and in stories. The schema holds the shape
 * (`StacSchema`: an href, or `{ href, collection, item, asset, version }`)
 * and the exclusivity with `url:` / `tiles:` / `data:`; this check owns the
 * rule that crosses the source type:
 *
 * | Authored | Result |
 * | --- | --- |
 * | `stac:` on an `image`, `video` or `grid` source | error at the key: it applies to geojson, vector, raster and raster-dem sources |
 *
 * Whether `collection:` names a collection the catalog has, `item:` an item
 * it holds, or `asset:` an asset the item carries is only known once the
 * JSON is read: the resolver reports those (`mlym validate --resolve`), in
 * the usual voice. `format:` beside `stac:` is fine — it wins over the
 * asset's media type — as are `load:`, `columns:` and `colorRamp:`, whose
 * "does nothing here" warnings wait until the format is known
 * (`format-checks.ts`, `cog-checks.ts`).
 */

import type { Document, LineCounter } from "yaml";
import { sourcesOf } from "./format-checks";
import { positionForPath } from "./validation-utils";

/** An error this check found (the parser's ParseError shape). */
export interface StacCheckError {
  path: string;
  message: string;
  line?: number;
  column?: number;
}

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** The source types a `stac:` reference resolves for (the asset rules are per type). */
export const STAC_SOURCE_TYPES: ReadonlySet<string> = new Set(["geojson", "vector", "raster", "raster-dem"]);

/** How a source type that cannot take `stac:` names its file instead. */
const NAMES_FILE_WITH: Readonly<Record<string, string>> = {
  image: "an image source names its file with url:",
  video: "a video source names its files with urls:",
  grid: "a grid source names its file with url:",
};

/** The error for `stac:` on a source type that cannot use it. */
export function stacTypeMessage(type: string): string {
  const instead = NAMES_FILE_WITH[type] ?? `a ${type} source does not read one`;
  return `stac: applies to geojson, vector, raster and raster-dem sources; ${instead}. Remove stac:.`;
}

/**
 * Check every source's `stac:` against its type.
 *
 * @param value - The materialized document.
 * @param version - 1 for a v1 map or a story, 2 for a v2 map.
 * @param positions - The YAML document and line counter, when known.
 */
export function checkStacSources(
  value: unknown,
  version: 1 | 2,
  positions?: { doc: Document; lineCounter: LineCounter }
): { errors: StacCheckError[] } {
  const errors: StacCheckError[] = [];
  if (!isObject(value)) return { errors };
  const at = (path: (string | number)[]) => {
    const p = positions ? positionForPath(positions.doc, positions.lineCounter, path) : undefined;
    return { path: path.join("."), ...(p ? { line: p.line, column: p.column } : {}) };
  };

  for (const { source, runtime, runtimePath } of sourcesOf(value, version)) {
    const type = source["type"];
    if (typeof type !== "string" || STAC_SOURCE_TYPES.has(type)) continue;
    // In v1 the runtime object IS the source; in v2 a `stac:` left in the
    // style body gets the parser's "goes under runtime:" hint instead.
    if (runtime["stac"] === undefined) continue;
    errors.push({ ...at([...runtimePath, "stac"]), message: stacTypeMessage(type) });
  }
  return { errors };
}
