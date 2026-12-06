/**
 * @file Every source object of a document, as the source checks visit them
 * @module @maplibre-yaml/core/parser/sources-of
 *
 * @description
 * The one walk the cloud-native, COG, grid and STAC checks share, and the
 * one the parser reads to know whether a document needs those checks at all
 * (parser/extension-needs.ts): the checks are the `source-checks` chunk
 * (ml-7qa.5 U2), this walk stays in the entry.
 */

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** One source the checks visit: the object, its path, and where its runtime keys sit. */
export interface SourceAt {
  source: Obj;
  path: (string | number)[];
  /** The object holding `format`/`load`/`refresh` (the source in v1, `runtime:` in v2). */
  runtime: Obj;
  runtimePath: (string | number)[];
}

/** Every source object of a document (named, then inline on layers). */
export function sourcesOf(value: Obj, version: 1 | 2): SourceAt[] {
  const root = version === 2 ? value["style"] : value;
  if (!isObject(root)) return [];
  const base: (string | number)[] = version === 2 ? ["style"] : [];
  const out: SourceAt[] = [];
  const add = (source: unknown, path: (string | number)[]) => {
    if (!isObject(source)) return;
    const runtime = version === 2 && isObject(source["runtime"]) ? source["runtime"] : version === 2 ? {} : source;
    out.push({ source, path, runtime, runtimePath: version === 2 ? [...path, "runtime"] : path });
  };
  const sources = root["sources"];
  if (isObject(sources)) {
    for (const [name, source] of Object.entries(sources)) add(source, [...base, "sources", name]);
  }
  const layers = root["layers"];
  if (Array.isArray(layers)) {
    layers.forEach((layer, i) => {
      if (isObject(layer)) add(layer["source"], [...base, "layers", i, "source"]);
    });
  }
  return out;
}
