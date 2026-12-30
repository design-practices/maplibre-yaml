/**
 * @file The 3D Tiles host: what core hands a `3d-tiles` layer to
 * @module @maplibre-yaml/3d-tiles/host
 *
 * @description
 * **Experimental.** Core (`@maplibre-yaml/core`) owns the `3d-tiles` source
 * and layer — schema, validation, key resolution, fallback, notice and the
 * Google attribution block — and hands each layer it can draw to the host
 * registered in its slot (`TilesHost`, apiVersion 1). This host puts a
 * MapLibre custom layer on the map under the layer's id, synchronously, as
 * the contract asks; the layer's three.js part (`scene.ts`) is imported on
 * its first `onAdd`, so the register entry stays small and three.js and
 * 3d-tiles-renderer load only when a map draws a tileset.
 *
 * Besides drawing, the host:
 *
 * - declares absence below maplibre-gl {@link TILES_RUNTIME_FLOOR} (core
 *   checks first; this is the host's own guard) and without WebGL2;
 * - puts a non-Google tileset's `attribution:` in MapLibre's attribution
 *   control, through an empty GeoJSON source and an invisible layer that
 *   follows the tiles layer's visibility and zoom range (a custom layer has
 *   no source of its own for the control to read);
 * - puts the layer back after a lost WebGL context on maplibre-gl 6, which
 *   rebuilds its style without custom layers (the flow layers' precedent),
 *   with its paint and its effect;
 * - takes an effect (ml-3mwb.7.17 U6): the custom layer names its document
 *   type (`layerType: "3d-tiles"`), so @maplibre-yaml/effects' `tiles`
 *   backend attaches an `effect:` on the layer to it and hands it the
 *   assembled program (`setEffect`, effect.ts).
 */

import type { Map as MapLibreMap } from "maplibre-gl";
import type { TilesHost, TilesLayerContext, TilesLayerHandle, TilesLayerSpec } from "@maplibre-yaml/core";
import { deviceClass, tilesBudget, type DeviceClass, type TilesBudget } from "./budget";
import { registerHost } from "./slot";
import type { SceneStats, TilesScene } from "./scene";
import type { TilesEffect } from "./effect";

/** The earliest maplibre-gl a `3d-tiles` layer draws on (core's `TILES_RUNTIME_FLOOR`). */
export const TILES_RUNTIME_FLOOR = "5.24.0";

/** Google's Photorealistic 3D Tiles root (core's `GOOGLE_TILES_ROOT`). */
export const GOOGLE_TILES_ROOT = "https://tile.googleapis.com/v1/3dtiles/root.json";

/** Options for {@link createTilesHost} and {@link installTilesHost}. */
export interface TilesHostOptions {
  /** The budget's device class; default: read from the browser ({@link deviceClass}). */
  deviceClass?: DeviceClass;
  /** A budget of your own, over the device class's. */
  budget?: Partial<TilesBudget>;
  /**
   * Where the Draco decoder loads from (a folder URL ending in `/`), for
   * Draco-compressed tilesets. Default: three's own copy beside the `three`
   * the page resolves (`import.meta.resolve`, which import maps answer),
   * else jsDelivr's copy of the running three revision.
   */
  dracoDecoderPath?: string;
  /** Where the Basis (KTX2) transcoder loads from; default as for Draco. */
  ktx2TranscoderPath?: string;
}

/** `version` ≥ `floor`, by major.minor.patch. */
export function meetsFloor(version: string | undefined, floor: string = TILES_RUNTIME_FLOOR): boolean {
  if (!version) return false;
  const parse = (v: string) => v.replace(/^[^\d]*/, "").split(".").map((p) => Number.parseInt(p, 10) || 0);
  const [a = 0, b = 0, c = 0] = parse(version);
  const [x = 0, y = 0, z = 0] = parse(floor);
  if (a !== x) return a > x;
  if (b !== y) return b > y;
  return c >= z;
}

/** The notice below the floor (core's words). */
export function floorMessage(layerId: string, running: string | undefined): string {
  return (
    `The 3d-tiles layer "${layerId}" is not drawn: it needs maplibre-gl ${TILES_RUNTIME_FLOOR} or later` +
    (running ? ` (running ${running})` : "") +
    "."
  );
}

/** The scene module, imported once per page. */
let sceneModule: Promise<typeof import("./scene")> | undefined;
const loadScene = () => (sceneModule ??= import("./scene"));

/** Three's folder beside the `three` the page resolves, for the decoders. */
function threeBase(): string | undefined {
  try {
    const resolve = (import.meta as ImportMeta & { resolve?: (s: string) => string }).resolve;
    if (typeof resolve !== "function") return undefined;
    const main = resolve("three");
    // .../three@x/build/three.module.js -> .../three@x/
    return new URL("../", main).href;
  } catch {
    return undefined;
  }
}

function decoderPaths(options: TilesHostOptions, revision: string): { draco: string; ktx2: string } {
  const base = threeBase() ?? `https://cdn.jsdelivr.net/npm/three@0.${revision}.0/`;
  return {
    draco: options.dracoDecoderPath ?? `${base}examples/jsm/libs/draco/gltf/`,
    ktx2: options.ktx2TranscoderPath ?? `${base}examples/jsm/libs/basis/`,
  };
}

/** The tileset URL the renderer requests: absolute (Google's root for the provider). */
export function tilesetUrl(spec: TilesLayerSpec, base: string | undefined): string | undefined {
  if (spec.source.provider === "google") return GOOGLE_TILES_ROOT;
  const url = spec.source.url;
  if (!url) return undefined;
  try {
    return new URL(url, base).href;
  } catch {
    return url;
  }
}

/** The id of the attribution source and layer beside a tiles layer. */
export const attributionId = (layerId: string) => `${layerId}:3d-tiles-attribution`;

/**
 * The custom layer core puts on the map. `stats()` and `debugProject()`
 * read the scene (`map.getLayer(id).implementation` in MapLibre): the
 * verification page and the browser tests use them.
 */
export class TilesCustomLayer {
  readonly type = "custom";
  readonly renderingMode = "3d";
  /** The document's layer type: what @maplibre-yaml/effects reads in place of MapLibre's "custom" (write once). */
  readonly layerType = "3d-tiles";
  private scene: TilesScene | null = null;
  private removed = false;
  private paint: Record<string, unknown>;
  private effect: TilesEffect | null = null;
  private map: MapLibreMap | null = null;
  /** Why it draws nothing (no WebGL2, the peers didn't load), once known. */
  unavailable: string | null = null;
  /** Settles once the scene is built (or can't be). */
  ready: Promise<void> | null = null;

  constructor(
    readonly id: string,
    private readonly spec: TilesLayerSpec,
    private readonly context: TilesLayerContext,
    private readonly options: TilesHostOptions,
    private readonly url: string,
    private readonly onRemoved: () => void = () => {}
  ) {
    this.paint = { ...spec.paint };
  }

  onAdd(map: MapLibreMap, gl: WebGL2RenderingContext | WebGLRenderingContext): void {
    this.removed = false;
    this.map = map;
    this.ready = this.build(map, gl);
  }

  private async build(map: MapLibreMap, gl: WebGL2RenderingContext | WebGLRenderingContext): Promise<void> {
    if (typeof WebGL2RenderingContext === "undefined" || !(gl instanceof WebGL2RenderingContext)) {
      this.unavailable = `The 3d-tiles layer "${this.id}" is not drawn: it needs WebGL2, which this browser didn't give the map.`;
      this.context.warn(this.unavailable);
      return;
    }
    let mod: typeof import("./scene");
    try {
      mod = await loadScene();
    } catch (error) {
      this.unavailable =
        `The 3d-tiles layer "${this.id}" is not drawn: three.js and 3d-tiles-renderer didn't load ` +
        `(${error instanceof Error ? error.message : String(error)}). Map "three", "three/addons/", ` +
        `"3d-tiles-renderer" and "3d-tiles-renderer/plugins" in the page's import map, or install them.`;
      this.context.warn(this.unavailable);
      return;
    }
    if (this.removed) return;
    const cls = this.options.deviceClass ?? deviceClass();
    const budget = { ...tilesBudget(cls), ...this.options.budget };
    try {
      this.scene = mod.createTilesScene({
        map,
        gl,
        spec: { ...this.spec, paint: this.paint },
        url: this.url,
        context: this.context,
        budget,
        decoders: decoderPaths(this.options, mod.THREE_REVISION),
        effect: this.effect,
      });
    } catch (error) {
      this.unavailable = `The 3d-tiles layer "${this.id}" is not drawn: ${error instanceof Error ? error.message : String(error)}`;
      this.context.warn(this.unavailable);
      return;
    }
    map.triggerRepaint();
  }

  render(_gl: unknown, args: unknown): void {
    this.scene?.render(args as never);
  }

  /** MapLibre removed the layer (core took it off the map): release it and what the host added beside it. */
  onRemove(map: MapLibreMap): void {
    this.removed = true;
    this.dispose();
    // maplibre-gl 6 also calls this when a lost WebGL context destroys the
    // style (it then has none): the host puts the layer back on restore, so
    // only a removal that leaves the style in place releases the rest.
    queueMicrotask(() => {
      if (map.getStyle() !== undefined) this.onRemoved();
    });
  }

  /** Release the scene (also when MapLibre dropped the layer with its context). */
  dispose(): void {
    this.scene?.dispose();
    this.scene = null;
  }

  /** The paint as last set. */
  currentPaint(): Record<string, unknown> {
    return { ...this.paint };
  }

  setPaint(paint: Record<string, unknown>): void {
    this.paint = { ...paint };
    this.scene?.setPaint(this.paint);
  }

  /** Shade the mesh with an effect (from @maplibre-yaml/effects' `tiles` backend), or (null) draw it unshaded again. */
  setEffect(effect: TilesEffect | null): void {
    this.effect = effect;
    this.scene?.setEffect(effect);
    this.map?.triggerRepaint();
  }

  /** The effect as last set. */
  currentEffect(): TilesEffect | null {
    return this.effect;
  }

  /** Settles once the scene is built and has drawn its visible tiles (with the effect, when one is set). */
  async whenDrawn(): Promise<void> {
    await this.ready;
    await this.scene?.whenDrawn();
  }

  /** The scene's state; `null` until it is built. */
  stats(): SceneStats | null {
    return this.scene?.stats() ?? null;
  }

  /** Where the last frame put a lng/lat at an ellipsoidal height (default: the ground), CSS px. */
  debugProject(lng: number, lat: number, h?: number): [number, number] | null {
    return this.scene?.debugProject(lng, lat, h) ?? null;
  }
}

type LayerLike = { minzoom?: number; maxzoom?: number };

/** The tiles layer's visibility and zoom range, copied to its attribution layer (so the credit shows only while the mesh can). */
function followLayer(map: MapLibreMap, id: string, follower: string): () => void {
  const sync = () => {
    const layer = map.getLayer(id) as LayerLike | undefined;
    if (!layer || !map.getLayer(follower)) return;
    const visibility = map.getLayoutProperty(id, "visibility") === "none" ? "none" : "visible";
    if (map.getLayoutProperty(follower, "visibility") !== visibility) map.setLayoutProperty(follower, "visibility", visibility);
    const own = map.getLayer(follower) as LayerLike;
    const min = layer.minzoom ?? 0;
    const max = layer.maxzoom ?? 24;
    if ((own.minzoom ?? 0) !== min || (own.maxzoom ?? 24) !== max) map.setLayerZoomRange(follower, min, max);
  };
  map.on("styledata", sync);
  sync();
  return () => map.off("styledata", sync);
}

/** Add the empty source and invisible layer whose `attribution` MapLibre's control shows. */
function addAttribution(map: MapLibreMap, id: string, attribution: string, beforeId: string | undefined): () => void {
  const aid = attributionId(id);
  try {
    if (!map.getSource(aid)) {
      map.addSource(aid, { type: "geojson", data: { type: "FeatureCollection", features: [] }, attribution });
    }
    if (!map.getLayer(aid)) {
      map.addLayer({ id: aid, type: "fill", source: aid, paint: { "fill-opacity": 0 } }, beforeId && map.getLayer(beforeId) ? beforeId : undefined);
    }
  } catch {
    return () => {};
  }
  const stop = followLayer(map, id, aid);
  return () => {
    stop();
    try {
      if (map.getLayer(aid)) map.removeLayer(aid);
      if (map.getSource(aid)) map.removeSource(aid);
    } catch {
      // The style is gone with the map.
    }
  };
}

/** What was true of the layer when the context went: where and how to put it back. */
interface Placement {
  next: string | undefined;
  visible: boolean;
  minzoom: number | undefined;
  maxzoom: number | undefined;
}

function placementOf(map: MapLibreMap, id: string): Placement | undefined {
  const layer = map.getLayer(id) as LayerLike | undefined;
  if (!layer) return undefined;
  const order = (map as unknown as { getLayersOrder?: () => string[] }).getLayersOrder?.() ?? map.getStyle().layers.map((l) => l.id);
  const at = order.indexOf(id);
  return {
    next: at >= 0 ? order.slice(at + 1).find((l) => l !== attributionId(id)) : undefined,
    visible: map.getLayoutProperty(id, "visibility") !== "none",
    minzoom: layer.minzoom,
    maxzoom: layer.maxzoom,
  };
}

/**
 * The host core reads. Each `addLayer` puts one {@link TilesCustomLayer} on
 * the map; the handle's `remove` releases it (core removes the layer from
 * the map itself) and `setPaint` applies a live paint change.
 *
 * @experimental
 */
export function createTilesHost(options: TilesHostOptions = {}): TilesHost {
  return {
    apiVersion: 1,
    addLayer(map: MapLibreMap, spec: TilesLayerSpec, context: TilesLayerContext): TilesLayerHandle {
      const version = (map as unknown as { version?: unknown }).version;
      if (typeof version === "string" && !meetsFloor(version)) {
        context.warn(floorMessage(spec.id, version));
        return { remove() {} };
      }
      const base = typeof document !== "undefined" ? document.baseURI : undefined;
      const url = tilesetUrl(spec, base);
      if (!url) {
        context.warn(`The 3d-tiles layer "${spec.id}" is not drawn: its source has no url.`);
        return { remove() {} };
      }

      const credit = spec.source.provider !== "google" ? spec.source.attribution : undefined;
      let dropAttribution = () => {};
      // Where the layer sits, kept current: maplibre-gl 6 destroys the style
      // before it says the context is lost, so it is read beforehand.
      let placement: Placement | undefined;
      const track = () => {
        try {
          if (map.getLayer(spec.id)) placement = placementOf(map, spec.id);
        } catch {
          // No style right now.
        }
      };
      let layer: TilesCustomLayer;
      let done = false;
      const cleanup = () => {
        if (done) return;
        done = true;
        map.off("styledata", track);
        map.off("webglcontextrestored", restored);
        map.off("remove", cleanup);
        dropAttribution();
        layer.dispose();
      };
      const make = (paint: Record<string, unknown>, effect: TilesEffect | null = null) => {
        const made = new TilesCustomLayer(spec.id, spec, context, options, url, cleanup);
        made.setPaint(paint);
        made.setEffect(effect);
        return made;
      };
      // A lost context: maplibre-gl 6 rebuilds the style without custom
      // layers (it keeps the attribution source and layer, which are plain).
      const restored = () => {
        const put = () => {
          if (done || map.getLayer(spec.id) || !placement) return;
          layer.dispose();
          layer = make(layer.currentPaint(), layer.currentEffect());
          const before = placement.next && map.getLayer(placement.next) ? placement.next : undefined;
          map.addLayer(layer as never, before);
          if (placement.minzoom !== undefined || placement.maxzoom !== undefined) {
            map.setLayerZoomRange(spec.id, placement.minzoom ?? 0, placement.maxzoom ?? 24);
          }
          if (!placement.visible) map.setLayoutProperty(spec.id, "visibility", "none");
          if (credit && !map.getLayer(attributionId(spec.id))) {
            dropAttribution();
            dropAttribution = addAttribution(map, spec.id, credit, before);
          }
        };
        try {
          put();
        } catch {
          // The restored style is still loading.
          map.once("style.load", () => {
            try {
              put();
            } catch {
              // Gone with the map.
            }
          });
        }
      };

      layer = make(spec.paint);
      map.addLayer(layer as never, spec.beforeId);
      if (credit) dropAttribution = addAttribution(map, spec.id, credit, spec.beforeId);
      track();
      map.on("styledata", track);
      map.on("webglcontextrestored", restored);
      map.once("remove", cleanup);

      return {
        remove: cleanup,
        setPaint(paint) {
          layer.setPaint(paint);
        },
      };
    },
  };
}

/** The host this page installed (one per realm). */
let installed: TilesHost | undefined;

/**
 * Create the host and register it in core's slot, once per page: every
 * `<ml-map>` then draws its `3d-tiles` layers, including maps that loaded
 * first (they swap their fallback for the mesh).
 *
 * @experimental
 */
export function installTilesHost(options: TilesHostOptions = {}): TilesHost {
  installed ??= createTilesHost(options);
  registerHost(installed);
  return installed;
}
