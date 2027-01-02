/**
 * @file Flow and field layers at render time: the custom layers the `flow` chunk makes (flow and field layers U5)
 * @module @maplibre-yaml/core/renderer/flow-layers
 *
 * @description
 * A `flow` or `field` layer draws a `type: grid` source as a MapLibre custom
 * layer built by the `flow` on-demand chunk under the document layer's id
 * (KTD2). `LayerManager` resolves the layer's grid source (named or inline,
 * held by the grid manager, never by MapLibre) and hands the rest to this
 * manager, which keeps one {@link FlowEntry} per layer: the custom layer, its
 * paint (forwarded to the layer object, since MapLibre rejects
 * `setPaintProperty` on one), its zoom range and visibility (MapLibre's own
 * setters, applied again when the layer is rebuilt after a lost WebGL
 * context), and the field swap in place for a new field (R11).
 *
 * Types only from the chunk (KTD1): its code comes through
 * `getDecoder("flow")`. No maplibre-gl here either, but its types.
 */

import type { Map as MapLibreMap } from "maplibre-gl";
import type { z } from "zod/v3";
import type { LayerSchema } from "../schemas";
import { getDecoder, type Decoders } from "../formats/decoders";
import type { FlowHost, FlowMap, GridGlCustomLayer } from "../formats/lib/flow/host";
import type { GridField } from "../formats/grid-host";
import type { FlowLayerType } from "./flow-needs";

type Layer = z.infer<typeof LayerSchema>;

/**
 * A `flow` or `field` layer on the map: the custom layer the `flow` chunk
 * made under the document layer's id (KTD2), the grid source it draws, and
 * what MapLibre can't keep for a custom layer — its paint, and its zoom
 * range and visibility, applied again when the layer is rebuilt after a
 * lost WebGL context.
 */
interface FlowEntry {
  type: FlowLayerType;
  sourceId: string;
  host: FlowHost;
  layer: GridGlCustomLayer;
  paint: Record<string, unknown>;
  minzoom: number | undefined;
  maxzoom: number | undefined;
  visible: boolean;
  /** Rebuilt after a lost context and not on the map yet (the restored style was still loading). */
  rebuilt?: boolean;
}

/** What a live property set leaves for MapLibre's own setters on a flow layer: `null` when nothing. */
type FlowTarget = "paint" | "layout" | "filter" | "zoom" | "visibility";

/** The `flow` and `field` layers of one map (see the module notes). */
export class FlowLayerManager {
  /** The layers on the map, by layer id. */
  private layers = new Map<string, FlowEntry>();
  /** Each layer's add in flight, by layer id: a removal (or a re-add) meanwhile drops the earlier one. */
  private claims = new Map<string, object>();
  /** The `flow` chunk once it has loaded: what rebuilds the layers after a lost WebGL context. */
  private chunk: Decoders["flow"] | undefined;
  /**
   * Grid sources a layer couldn't draw because the `flow` chunk didn't
   * download: among the layer manager's failed sources, so `reload()`
   * touches the source and the reconciliation adds the missing layers
   * again; a layer over the source that is added clears it.
   */
  readonly unavailable = new Set<string>();

  /**
   * @param map - The map the layers go on.
   * @param field - The field a grid source holds now (the grid manager's).
   * @param warn - A layer's own notice (worded by the chunk).
   */
  constructor(
    private readonly map: MapLibreMap,
    private readonly field: (sourceId: string) => GridField | undefined,
    private readonly warn: (layerId: string, message: string) => void
  ) {}

  /**
   * Start an add for `layerId`, superseding any in flight: answers whether
   * that add still holds the id (not removed or added again meanwhile).
   */
  claim(layerId: string): () => boolean {
    const claim = {};
    this.claims.set(layerId, claim);
    return () => this.claims.get(layerId) === claim;
  }

  /**
   * The `flow` chunk. One that can't be downloaded rejects with its `chunk`
   * FormatError, the source marked {@link unavailable} while the add `owns` its id.
   */
  async load(owns: () => boolean, sourceId: string): Promise<void> {
    try {
      this.chunk = await getDecoder("flow");
    } catch (error) {
      if (owns()) this.unavailable.add(sourceId);
      throw error;
    }
  }

  /** Put `layer` on the map over `sourceId`, before `beforeId` (after {@link load}). */
  add(layer: Layer, type: FlowLayerType, sourceId: string, beforeId: string | undefined): void {
    const host: FlowHost = {
      map: this.map as unknown as FlowMap,
      getField: () => this.field(sourceId),
      warn: (message) => this.warn(layer.id, message),
    };
    const entry: FlowEntry = {
      type,
      sourceId,
      host,
      layer: undefined as never,
      paint: { ...((layer as { paint?: Record<string, unknown> }).paint ?? {}) },
      minzoom: typeof layer.minzoom === "number" ? layer.minzoom : undefined,
      maxzoom: typeof layer.maxzoom === "number" ? layer.maxzoom : undefined,
      visible: layer.visible !== false,
    };
    entry.layer = this.make(layer.id, entry);
    this.layers.set(layer.id, entry);
    this.place(layer.id, entry, beforeId);
    this.unavailable.delete(sourceId);
  }

  /** A new field for `sourceId` (a URL change, a refit): drawn in place by every layer over it (R11). */
  swap(sourceId: string, field: GridField | undefined): void {
    for (const entry of this.layers.values()) if (entry.sourceId === sourceId) entry.layer.setField(field);
  }

  /**
   * Set one live property of a flow or field layer (the layer manager's
   * `setLayerProperty`, `setVisibility`, a story's `setPaintProperty`): paint goes to the layer object, which MapLibre
   * can't style; zoom range and visibility are remembered for a rebuild and
   * left to MapLibre's own setters. It has no filter and no layout but its
   * visibility.
   *
   * @returns `undefined` when `layerId` is no flow or field layer; `null`
   *   when nothing is left to do; else the setter MapLibre still runs.
   */
  setProperty(layerId: string, target: FlowTarget, property: string, value: unknown): FlowTarget | null | undefined {
    const flow = this.layers.get(layerId);
    if (!flow) return undefined;
    switch (target) {
      case "paint": {
        const paint = { ...flow.paint };
        if (value === undefined) delete paint[property];
        else paint[property] = value;
        flow.paint = paint;
        flow.layer.setPaint(paint);
        return null;
      }
      case "zoom":
        if (property === "minzoom") flow.minzoom = value as number | undefined;
        else flow.maxzoom = value as number | undefined;
        return target;
      case "layout":
        if (property !== "visibility") return null;
        target = "visibility";
        break;
      case "filter":
        return null;
    }
    flow.visible = value !== "none";
    return target;
  }

  /** Drop `layerId`'s entry and any add in flight for it (the layer is going). */
  forget(layerId: string): void {
    this.layers.delete(layerId);
    this.claims.delete(layerId);
  }

  /**
   * Put back the flow and field layers a lost WebGL context took off the
   * map. maplibre-gl 6 destroys the style on context loss and rebuilds it
   * from its serialization on restore, which can't carry a custom layer:
   * each missing one is rebuilt from the chunk — the old object told it is
   * gone — and added on top with its zoom range and visibility; the caller
   * puts it back in document order. On maplibre-gl 4 and 5 the layers stay
   * on the map and nothing is done.
   *
   * @returns whether any layer was added again.
   * @throws when the restored style hasn't loaded yet (MapLibre's own
   *   "Style is not done loading"): call again on its `style.load`.
   */
  restore(): boolean {
    let restored = false;
    for (const [layerId, entry] of this.layers) {
      if (this.map.getLayer(layerId)) continue;
      if (!entry.rebuilt) {
        try {
          entry.layer.onRemove(this.map, undefined as never);
        } catch {
          // Already released with its context.
        }
        entry.layer = this.make(layerId, entry);
        entry.rebuilt = true;
      }
      this.place(layerId, entry, undefined);
      entry.rebuilt = false;
      restored = true;
    }
    return restored;
  }

  /** Forget everything (the layer manager is destroyed). */
  clear(): void {
    this.layers.clear();
    this.claims.clear();
    this.unavailable.clear();
  }

  /** The chunk's custom layer for `entry`, under the document layer's id. */
  private make(layerId: string, entry: FlowEntry): GridGlCustomLayer {
    const chunk = this.chunk!;
    const spec = { id: layerId, paint: entry.paint as never };
    return (entry.type === "flow" ? chunk.createFlowLayer(entry.host, spec) : chunk.createFieldLayer(entry.host, spec)) as GridGlCustomLayer;
  }

  /**
   * Put a flow or field layer on the map before `beforeId`, with its zoom
   * range and visibility: MapLibre reads neither off a custom layer's
   * object, but its setters apply to one.
   */
  private place(layerId: string, entry: FlowEntry, beforeId: string | undefined): void {
    this.map.addLayer(entry.layer as never, beforeId);
    if (entry.minzoom !== undefined || entry.maxzoom !== undefined) {
      this.map.setLayerZoomRange(layerId, (entry.minzoom ?? null) as never, (entry.maxzoom ?? null) as never);
    }
    if (!entry.visible) this.map.setLayoutProperty(layerId, "visibility", "none");
  }
}
