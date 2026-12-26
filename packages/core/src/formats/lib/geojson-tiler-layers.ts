/**
 * @file The layers over a large GeoJSON as it moves onto tiles and off them, and what they read (ml-yor8)
 * @module @maplibre-yaml/core/formats/lib/geojson-tiler-layers
 *
 * @description
 * {@link reseat} moves a source's layers between a `geojson` source and
 * the tiles (a live `url:` edit across the size threshold, a worker that
 * stopped): MapLibre can't change a layer's source or source-layer.
 *
 * MapLibre draws a `geojson` source from the features themselves: an
 * expression's `["get", key]` gets an object or array value as it is, and
 * `["has", key]` is true for a null value. It draws a `vector` source from
 * the tile's bytes, where nested values are JSON text and nulls are left
 * out — and no tile encoding carries either through MapLibre's vector tile
 * reader. So a layer over a tiled file can read differently there; this
 * finds the properties its expressions read, and words the author hint
 * for the ones the file holds such values in (geojson-tiler-core `kinds`).
 *
 * Part of the `geojson-tiler` chunk: the entry pays nothing for it.
 */

/** What {@link reseat} needs of the map. */
export interface ReseatMap {
  removeLayer(id: string): unknown;
  removeSource(id: string): unknown;
  addLayer(layer: never, before?: string): unknown;
}

/**
 * Replace a source — `add` puts the new one on the map — and put every
 * layer over it back in its place, on `sourceLayer` (none: a `geojson`
 * source's). `layers` are the style's layers as serialized (in order, so
 * as they are now: paint, filter, visibility), `order` every layer id
 * bottom to top, custom layers too. Each goes back below the first layer
 * that was above it and isn't moving; event bindings name the layer, and
 * stay.
 */
export function reseat(
  map: ReseatMap,
  sourceId: string,
  layers: readonly Record<string, unknown>[],
  order: readonly string[],
  add: () => void,
  sourceLayer?: string
): void {
  const users = layers.filter((l) => l["source"] === sourceId);
  const ids = new Set(users.map((l) => l["id"] as string));
  const anchors = users.map((l) => {
    let i = order.indexOf(l["id"] as string) + 1;
    while (i > 0 && i < order.length && ids.has(order[i]!)) i++;
    return i > 0 ? order[i] : undefined;
  });
  for (const id of ids) map.removeLayer(id);
  map.removeSource(sourceId);
  add();
  users.forEach((layer, i) => {
    const next: Record<string, unknown> = { ...layer };
    if (sourceLayer) next["source-layer"] = sourceLayer;
    else delete next["source-layer"];
    map.addLayer(next as never, anchors[i]);
  });
}

/** The feature properties a layer's expressions read: by `get` (its value) and by `has` (whether it is there). */
export interface PropertyReads {
  get: Set<string>;
  has: Set<string>;
}

/**
 * The properties a layer's `filter`, `paint` and `layout` read off its
 * features: `["get", key]` and `["has", key]` with a literal key (not an
 * object's member: `["get", key, object]`), the legacy filters' `has` /
 * `!has`, and a legacy function's `property`.
 */
export function propertyReads(layer: { filter?: unknown; paint?: unknown; layout?: unknown }): PropertyReads {
  const reads: PropertyReads = { get: new Set(), has: new Set() };
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      const [op, key] = value;
      if (value.length === 2 && typeof key === "string") {
        if (op === "get") reads.get.add(key);
        else if (op === "has" || op === "!has") reads.has.add(key);
      }
      for (const item of value) walk(item);
    } else if (value && typeof value === "object") {
      const fn = value as { property?: unknown; stops?: unknown };
      if (typeof fn.property === "string" && fn.stops !== undefined) reads.get.add(fn.property);
      for (const item of Object.values(value)) walk(item);
    }
  };
  walk(layer.filter);
  walk(layer.paint);
  walk(layer.layout);
  return reads;
}

/** A layer as the map's style serializes it. */
export interface StyleLayer {
  id: string;
  filter?: unknown;
  paint?: unknown;
  layout?: unknown;
}

/** One author hint: the layer, a key that is the same for the same hint, the words. */
export interface ReadHint {
  layerId: string;
  key: string;
  message: string;
}

/** Which properties hold nested values or nulls somewhere in the file. */
export type Kinds = Record<string, { nested: boolean; nulls: boolean }>;

/**
 * The properties `layers` read, and — given what the file holds there
 * (`kinds` of them) — the hints, one per layer and kind.
 */
export async function readHints(sourceId: string, layers: readonly StyleLayer[], kinds: (fields: string[]) => Promise<Kinds>): Promise<ReadHint[]> {
  const reads = layers.map((layer) => ({ id: layer.id, ...propertyReads(layer) }));
  const fields = [...new Set(reads.flatMap((r) => [...r.get, ...r.has]))];
  if (fields.length === 0) return [];
  const held = await kinds(fields);
  const list = (keys: string[]) => keys.map((k) => `\`${k}\``).join(", ");
  const where = `source \`${sourceId}\`: a large GeoJSON file drawn from vector tiles`;
  const fix = `Flatten them into top-level properties in the file, or have the page keep its GeoJSON on the main thread (largeGeoJSON: "main").`;
  const hints: ReadHint[] = [];
  for (const r of reads) {
    const nested = [...r.get].filter((k) => held[k]?.nested);
    const nulls = [...r.has].filter((k) => held[k]?.nulls);
    if (nested.length > 0) {
      hints.push({
        layerId: r.id,
        key: `\0nested\0${nested.join("\0")}`,
        message:
          `Layer \`${r.id}\` reads ${list(nested)}, which hold objects or arrays in ${where}, where its expressions see them as JSON text, ` +
          `not the values (popups and queryRenderedFeatures still get the values). ${fix}`,
      });
    }
    if (nulls.length > 0) {
      hints.push({
        layerId: r.id,
        key: `\0nulls\0${nulls.join("\0")}`,
        message:
          `Layer \`${r.id}\` tests \`has\` on ${list(nulls)}, which are null in some features of ${where}, ` +
          `which hold no nulls, so \`has\` is false for them where a geojson source says true. ${fix}`,
      });
    }
  }
  return hints;
}
