/**
 * @file A document's `stac:` sources, found without the resolver (STAC sources, U3; ml-7qa.5 U2)
 * @module @maplibre-yaml/core/data/stac-sites
 *
 * @description
 * The scan `<ml-map>` runs on every document to know whether it has a
 * `stac:` source before building its renderer. The resolver itself
 * ({@link import("./resolve-stac").resolveStacSources}) is part of the
 * `source-checks` chunk, which a document with a `stac:` source has already
 * loaded to be read (ml-7qa.5 U2); this stays in the entry.
 */

import type { StacSourceType, StacSpec } from "../formats/lib/stac";

type Obj = Record<string, unknown>;

const STAC_TYPES = new Set(["geojson", "vector", "raster", "raster-dem"]);

export const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** A source's `stac`, on the source (v1) or under its `runtime` (a v2 source object). */
function stacOf(source: unknown): unknown {
  if (!isObj(source)) return undefined;
  const runtime = source["runtime"];
  return source["stac"] ?? (isObj(runtime) ? runtime["stac"] : undefined);
}

/** A `stac:` source and where it sits, so the copy can be written. */
export interface Site {
  sourceId: string;
  layerId?: string;
  source: Obj;
  spec: StacSpec;
  type: StacSourceType;
  /** Write the resolved source into `root`: the copy's holder of `sources` and `layers`. */
  write(root: Obj, next: Obj): void;
}

/** Where a document keeps `sources` and `layers`: at the root (v1), or under `style:` (format v2). */
export const isV2 = (doc: Obj): boolean => isObj(doc["style"]) && doc["sources"] === undefined;

export function sitesOf(doc: unknown): Site[] {
  const sites: Site[] = [];
  const add = (sourceId: string, source: unknown, write: Site["write"], layerId?: string) => {
    const stac = stacOf(source);
    if (stac === undefined || !isObj(source) || !STAC_TYPES.has(source["type"] as string)) return;
    const spec = (typeof stac === "string" ? { href: stac } : stac) as StacSpec;
    sites.push({ sourceId, source, spec, type: source["type"] as StacSourceType, write, ...(layerId ? { layerId } : {}) });
  };
  if (!isObj(doc)) return sites;
  const root = isV2(doc) ? (doc["style"] as Obj) : doc;
  const sources = root["sources"];
  if (isObj(sources)) {
    for (const id of Object.keys(sources)) add(id, sources[id], (out, next) => ((out["sources"] as Obj)[id] = next));
  }
  const layers = root["layers"];
  if (Array.isArray(layers)) {
    layers.forEach((layer, i) => {
      if (!isObj(layer) || typeof layer["id"] !== "string") return;
      const id = layer["id"];
      add(`${id}-source`, layer["source"], (out, next) => ((out["layers"] as unknown[])[i] = { ...layer, source: next }), id);
    });
  }
  return sites;
}

/** Whether `document` (a parsed map document, v1 or v2) has a `stac:` source, named or inline: cheap, synchronous, no chunk. */
export function hasStacSources(document: unknown): boolean {
  return sitesOf(document).length > 0;
}
