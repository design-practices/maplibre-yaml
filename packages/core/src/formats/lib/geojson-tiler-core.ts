/**
 * @file The tiler worker's work: features in, vector tiles out (ml-37r.18 U10)
 * @module @maplibre-yaml/core/formats/lib/geojson-tiler-core
 *
 * @description
 * What the `geojson-tiler` chunk's worker does with a large GeoJSON file,
 * apart from the messages (geojson-tiler-worker.ts): the bytes are split
 * into features as they arrive (geojson-split.ts), counted and bounded, and
 * indexed by `@maplibre/geojson-vt` with the options MapLibre's own
 * `geojson` source passes it (`geojson_source.ts`: a 512 px tile is 8192
 * units, so the pixel options are ×16; `maxZoom` the source's `maxzoom`,
 * 18 by default; `generateId` as the source asks). Each tile is encoded as
 * MapLibre's geojson worker encodes the copy it queries (`rawData`):
 * `@maplibre/vt-pbf` over the tile's features, one layer named
 * `_geojsonTileLayer`, nested property values as JSON — prefixed with
 * `__$json__:` for maplibre-gl 6, which parses them back into objects when
 * it is queried, and bare before 6, where `queryRenderedFeatures` has always
 * returned them as JSON strings. So a document's popups, queries and
 * `feature-state` see what they see on a `geojson` source. Its expressions
 * don't quite: MapLibre draws a `geojson` source from the features
 * themselves (nested values as values, nulls kept), a `vector` source from
 * the tile's bytes (JSON text, no nulls). No tile encoding carries either
 * through MapLibre's vector tile reader, so {@link TilerCore.kinds} says
 * where a layer would read one, and the layer manager tells the page
 * (ml-yor8).
 *
 * `updateable: false`: MapLibre keeps the source's features for its
 * `updateData`; nothing updates these, so the index keeps only its own
 * converted copy. The properties stay referenced from that copy, and
 * {@link TilerCore.columns} reads them for computed `classify` breaks.
 *
 * Testable in Node: nothing here touches a worker or the DOM.
 */

import { GeoJSONVT } from "@maplibre/geojson-vt";
import { fromVectorTileJs, GeoJSONWrapper } from "@maplibre/vt-pbf";
import { FeatureCollectionSplitter } from "./geojson-split";

/** MapLibre's tile extent and the `geojson` source's tile size. */
export const EXTENT = 8192;
const TILE_SIZE = 512;
const SCALE = EXTENT / TILE_SIZE;

/** The layer MapLibre names a `geojson` source's tiles' only layer. */
export const TILE_LAYER = "_geojsonTileLayer";

/** What the source asked for: MapLibre's `geojson` source options, as the document wrote them. */
export interface TilerOptions {
  /** Pixels (MapLibre default 128). */
  buffer?: number;
  /** Pixels (MapLibre default 0.375). */
  tolerance?: number;
  /** MapLibre default 18. */
  maxzoom?: number;
  generateId?: boolean;
  /** `"__$json__:"` for maplibre-gl 6 and later, `""` before. */
  jsonPrefix: string;
  /**
   * maplibre-gl 4's rule for a feature's `id` in its tiles: kept (as an
   * integer) only when it reads as a number. From 5.0 a string id is
   * `parseInt` whatever it holds, as `@maplibre/vt-pbf` does.
   */
  legacyIds?: boolean;
}

/** The tile's layer with maplibre-gl 4's id rule (see {@link TilerOptions.legacyIds}). */
class LegacyIdWrapper extends GeoJSONWrapper {
  override feature(i: number): ReturnType<GeoJSONWrapper["feature"]> {
    const wrapped = super.feature(i) as { id?: number };
    const id = (this.features[i] as { id?: unknown }).id;
    if (id !== undefined && !Number.isNaN(Number(id))) wrapped.id = parseInt(String(id), 10);
    else delete wrapped.id;
    return wrapped as never;
  }
}

/** The file's facts, once read. */
export interface TilerFacts {
  count: number;
  /** `[west, south, east, north]`, or null when no feature has a coordinate. */
  bbox: [number, number, number, number] | null;
}

type Obj = Record<string, unknown>;

/** Features in, tiles out (see the file comment). */
export class TilerCore {
  private features: unknown[] | null = [];
  /** Each feature's properties, in file order (references: the index keeps the same objects). */
  private props: (Obj | null)[] = [];
  private count = 0;
  private west = Infinity;
  private south = Infinity;
  private east = -Infinity;
  private north = -Infinity;
  private index: GeoJSONVT | null = null;
  private readonly splitter = new FeatureCollectionSplitter((batch) => this.add(batch));

  constructor(private readonly options: TilerOptions) {}

  /** The next chunk of the file's bytes. Throws `SplitError`. */
  push(chunk: Uint8Array): void {
    this.splitter.push(chunk);
  }

  /** The file has ended: index it. Throws `SplitError`. */
  end(): TilerFacts {
    this.splitter.end();
    const o = this.options;
    this.index = new GeoJSONVT({ type: "FeatureCollection", features: this.features } as never, {
      buffer: (o.buffer ?? 128) * SCALE,
      tolerance: (o.tolerance ?? 0.375) * SCALE,
      extent: EXTENT,
      maxZoom: o.maxzoom ?? 18,
      lineMetrics: false,
      generateId: o.generateId ?? false,
      updateable: false,
    } as never);
    // The index holds its own copy (and the properties): the parsed features go.
    this.features = null;
    return {
      count: this.count,
      bbox: this.west <= this.east ? [this.west, this.south, this.east, this.north] : null,
    };
  }

  /** The tile's MVT bytes, or null when no feature reaches it. */
  tile(z: number, x: number, y: number): Uint8Array | null {
    const tile = this.index?.getTile(z, x, y) as { features: unknown[] } | null | undefined;
    if (!tile) return null;
    const Wrapper = this.options.legacyIds ? LegacyIdWrapper : GeoJSONWrapper;
    const wrapper = new Wrapper(tile.features as never, { version: 2, extent: EXTENT });
    return fromVectorTileJs(wrapper as never, this.options.jsonPrefix);
  }

  /** The named properties of every feature, in file order (computed `classify` breaks). */
  columns(fields: readonly string[]): Record<string, unknown[]> {
    const out: Record<string, unknown[]> = {};
    for (const field of fields) out[field] = this.props.map((p) => (p ? p[field] : undefined));
    return out;
  }

  /**
   * Which of the named properties hold, in some feature, a value a vector
   * tile can't (ml-yor8): an object or an array (written as JSON text, so a
   * layer's expressions read a string where a `geojson` source hands them
   * the value), or null (left out, so `["has", key]` is false there).
   */
  kinds(fields: readonly string[]): Record<string, { nested: boolean; nulls: boolean }> {
    const out: Record<string, { nested: boolean; nulls: boolean }> = {};
    for (const field of fields) {
      const kind: { nested: boolean; nulls: boolean } = (out[field] = { nested: false, nulls: false });
      for (const p of this.props) {
        if (!p || !Object.prototype.hasOwnProperty.call(p, field)) continue;
        const value = p[field];
        if (value === null) kind.nulls = true;
        else if (typeof value === "object") kind.nested = true;
        if (kind.nested && kind.nulls) break;
      }
    }
    return out;
  }

  private add(batch: unknown[]): void {
    for (const feature of batch) {
      this.count++;
      const f = feature as Obj | null;
      if (!f || typeof f !== "object") continue;
      this.props.push((f["properties"] as Obj | null | undefined) ?? null);
      this.walkGeometry(f["geometry"]);
      this.features!.push(f);
    }
  }

  /** The bounds' walk, as `geojsonBounds` walks (interactions/geometry-bounds): positions' lng/lat, GeometryCollection's members. */
  private walkGeometry(geometry: unknown): void {
    if (!geometry || typeof geometry !== "object") return;
    const g = geometry as Obj;
    if (g["type"] === "GeometryCollection") {
      if (Array.isArray(g["geometries"])) for (const member of g["geometries"]) this.walkGeometry(member);
      return;
    }
    this.walk(g["coordinates"]);
  }

  private walk(coordinates: unknown): void {
    if (!Array.isArray(coordinates)) return;
    if (typeof coordinates[0] === "number") {
      const lng = coordinates[0];
      const lat = coordinates[1];
      if (typeof lat !== "number") return;
      if (lng < this.west) this.west = lng;
      if (lng > this.east) this.east = lng;
      if (lat < this.south) this.south = lat;
      if (lat > this.north) this.north = lat;
      return;
    }
    for (const child of coordinates) this.walk(child);
  }
}
