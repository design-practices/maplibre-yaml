/**
 * @file Static checks for 3D Tiles sources and layers (ml-3mwb.7.17)
 * @module @maplibre-yaml/core/parser/tiles-checks
 *
 * @description
 * What validation can tell from the document alone about a `type: 3d-tiles`
 * source and layer, in v1 and v2 maps and in stories. The schemas hold the
 * shape; the rules that cross keys live here (the source union is at the
 * TypeScript instantiation-depth limit and cannot take a refinement), in the
 * `source-checks` chunk, which the parser loads for a document with a
 * `3d-tiles` source or layer (parser/extension-needs.ts):
 *
 * | Authored | Result |
 * | --- | --- |
 * | a `3d-tiles` source with both `url:` and `provider:`, or neither | error |
 * | `key:` on a source without `provider: google` | error at `key:` |
 * | `provider: google` with a basemap that draws anything (a style URL, a Protomaps basemap, an inline style with sources) | error at the basemap (Google's ToS 3.2.3(e)) |
 * | `terrain:` with a `3d-tiles` layer | warning at `terrain:` (pending in 0.12) |
 * | a `3d-tiles` layer whose source is not a `3d-tiles` source | error at the layer's `source:` |
 * | another layer type over a `3d-tiles` source | error at the layer's `source:` |
 * | `fallback:` with an `id:`, of type `3d-tiles` / `flow` / `field`, or not a valid layer | error under `fallback` |
 * | v2 `runtime.interactive` / `runtime.legend` on a `3d-tiles` layer | warning (a mesh has no features) |
 */

import type { Document, LineCounter } from "yaml";
import { LayerSchema } from "../schemas/layer.schema";
import { LayerV2Schema } from "../schemas/map-v2.schema";
import { isInlineStyle } from "../schemas/basemap.schema";
import { sourcesOf } from "./sources-of";
import { positionForPath, type ValidationWarning } from "./validation-utils";
import { GOOGLE_BASEMAP_MESSAGE, TILES_TERRAIN_MESSAGE } from "../tiles-words";

/** An error this check found (the parser's ParseError shape). */
export interface TilesCheckError {
  path: string;
  message: string;
  line?: number;
  column?: number;
}

type Obj = Record<string, unknown>;
type Path = (string | number)[];
const isObject = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Layer types a `fallback:` may not be: it must be a layer MapLibre draws itself. */
const NOT_A_FALLBACK = new Set(["3d-tiles", "flow", "field"]);

/** The source a `{ $ref: "#/sources/<name>" }` names, if `source` is one. */
function sourceRefName(source: unknown): string | undefined {
  const ref = isObject(source) ? source["$ref"] : undefined;
  return typeof ref === "string" && ref.startsWith("#/sources/") ? ref.slice("#/sources/".length) : undefined;
}

/**
 * Whether a basemap value draws anything: a style URL, a Protomaps basemap,
 * or an inline style with at least one source. An inline style with no
 * sources (a background colour) draws no map.
 */
export function basemapDrawsMap(value: unknown): boolean {
  if (value === undefined || value === null || value === false) return false;
  if (isInlineStyle(value)) {
    const sources = value["sources"];
    return isObject(sources) && Object.keys(sources).length > 0;
  }
  return true;
}

/**
 * Check every 3D Tiles source, every `3d-tiles` layer and the layers over a
 * 3D Tiles source.
 *
 * @param value - The materialized document.
 * @param version - 1 for a v1 map or a story, 2 for a v2 map.
 * @param positions - The YAML document and line counter, when known.
 */
export function checkTilesSources(
  value: unknown,
  version: 1 | 2,
  positions?: { doc: Document; lineCounter: LineCounter }
): { errors: TilesCheckError[]; warnings: ValidationWarning[] } {
  const errors: TilesCheckError[] = [];
  const warnings: ValidationWarning[] = [];
  if (!isObject(value)) return { errors, warnings };
  const at = (path: Path) => {
    const p = positions ? positionForPath(positions.doc, positions.lineCounter, path) : undefined;
    return { path: path.join("."), ...(p ? { line: p.line, column: p.column } : {}) };
  };
  const error = (path: Path, message: string) => errors.push({ ...at(path), message });

  let google = false;
  for (const { source, path } of sourcesOf(value, version)) {
    if (source["type"] !== "3d-tiles") continue;
    const hasUrl = source["url"] !== undefined;
    const provider = source["provider"];
    if (hasUrl && provider !== undefined) {
      error([...path, "provider"], "A 3d-tiles source takes url: or provider:, not both.");
    } else if (!hasUrl && provider === undefined) {
      error(path, "A 3d-tiles source needs url: (a tileset.json) or provider: google.");
    }
    if (provider === "google") google = true;
    else if (source["key"] !== undefined) {
      error(
        [...path, "key"],
        "key: goes with provider: google. A url: tileset that needs a token carries it in the URL."
      );
    }
  }

  const root = version === 2 ? value["style"] : value;
  const base: Path = version === 2 ? ["style"] : [];

  // Google's mesh is the basemap (ToS 3.2.3(e), DECISION 2).
  if (google) {
    const holder = version === 2 ? value["style"] : value["config"];
    const key = version === 2 ? "basemap" : "mapStyle";
    if (isObject(holder) && basemapDrawsMap(holder[key])) {
      error([version === 2 ? "style" : "config", key], GOOGLE_BASEMAP_MESSAGE);
    }
  }

  if (!isObject(root) || !Array.isArray(root["layers"])) return { errors, warnings };
  const sources = isObject(root["sources"]) ? root["sources"] : {};
  let tilesLayer = false;
  root["layers"].forEach((layer, i) => {
    if (!isObject(layer)) return;
    const source = layer["source"];
    const name = typeof source === "string" ? source : sourceRefName(source);
    const resolved = name !== undefined ? sources[name] : source;
    const sourcePath: Path = [...base, "layers", i, "source"];
    const sourceType = isObject(resolved) ? resolved["type"] : undefined;

    if (layer["type"] !== "3d-tiles") {
      if (sourceType === "3d-tiles") {
        error(
          sourcePath,
          `Only a 3d-tiles layer draws a 3d-tiles source${name !== undefined ? ` ("${name}")` : ""}; ` +
            `this layer is type: ${String(layer["type"])}.`
        );
      }
      return;
    }
    tilesLayer = true;
    // v2 takes these under runtime: (the plain v2 extension); a mesh has no features for them.
    const runtime = layer["runtime"];
    for (const key of ["interactive", "legend"]) {
      if (version === 2 && isObject(runtime) && runtime[key] !== undefined) {
        warnings.push({
          ...at([...base, "layers", i, "runtime", key]),
          message: `A 3d-tiles layer has no features to ${key === "legend" ? "list" : "hover or click"}: runtime.${key} does nothing here. Remove it.`,
        });
      }
    }
    // A name the document doesn't define is source-refs' to report; a grid, grid-checks'.
    if (isObject(resolved) && sourceType !== "3d-tiles" && sourceType !== "grid") {
      error(
        sourcePath,
        `A 3d-tiles layer draws a 3d-tiles source; ${name !== undefined ? `"${name}"` : "this source"} is type: ${String(sourceType)}.`
      );
    }

    const fallback = layer["fallback"];
    if (!isObject(fallback)) return;
    const fallbackPath: Path = [...base, "layers", i, "fallback"];
    if (fallback["id"] !== undefined) {
      error([...fallbackPath, "id"], "A fallback takes its 3d-tiles layer's id; remove id: here.");
      return;
    }
    if (NOT_A_FALLBACK.has(fallback["type"] as string)) {
      error(
        [...fallbackPath, "type"],
        `A fallback is a layer MapLibre draws itself (fill-extrusion, fill, line, …), not type: ${String(fallback["type"])}.`
      );
      return;
    }
    const id = typeof layer["id"] === "string" ? layer["id"] : "fallback";
    const parsed = (version === 2 ? LayerV2Schema : LayerSchema).safeParse({ ...fallback, id });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) error([...fallbackPath, ...issue.path], issue.message);
    }
  });

  // Terrain under tiles is a pending cell (DECISION 9).
  if (tilesLayer) {
    const terrainHolder = version === 2 ? value["style"] : value;
    if (isObject(terrainHolder) && terrainHolder["terrain"]) {
      const path: Path = version === 2 ? ["style", "terrain"] : ["terrain"];
      warnings.push({ ...at(path), message: TILES_TERRAIN_MESSAGE });
    }
  }

  return { errors, warnings };
}
