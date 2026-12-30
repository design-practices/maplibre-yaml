/**
 * @file `3d-tiles` layers at render time: the host hand-off, the fallback and its notice, the Google attribution block (ml-3mwb.7.17 U3)
 * @module @maplibre-yaml/core/renderer/tiles-layers
 *
 * @description
 * The `3d-tiles` core-code chunk (`CORE_LOADERS["3d-tiles"]`,
 * formats/decoders.ts): `LayerManager` hands it every `3d-tiles` layer, so
 * a document without one never downloads this file and the entry carries
 * one type check.
 *
 * For each layer it decides, in this order:
 *
 * 1. **Refused or below the floor.** A tileset URL the page's
 *    `allowedOrigins` refuse (reported as the source's error), maplibre-gl
 *    below {@link TILES_RUNTIME_FLOOR}, or a `provider: google` source with
 *    no key on the page or in the document: the fallback, with one notice
 *    (none for a refusal, which was reported already).
 * 2. **A host is registered** (`tiles-host.ts`): the host adds its custom
 *    layer under the document layer's id, before the resolved `before:`;
 *    this applies the zoom range and visibility with MapLibre's setters and,
 *    for Google, mounts the Google attribution block.
 * 3. **No host:** the fallback, with one notice naming the package. When a
 *    host registers later (a page that imports the renderer after the map),
 *    the fallback is swapped for the host's layer in the same place, and an
 *    `effect:` on the layer re-attaches, so it shades the mesh rather than
 *    the fallback it was attached to (write once: the layer's type picks the
 *    backend, ml-3mwb.7.17 U6).
 *
 * The fallback is the layer's `fallback:` body under the 3D Tiles layer's
 * id, `before`, zoom range and visibility (KTD4), added through the layer
 * manager's own path, so `before:`, ordering, toggles, stories and live
 * updates address one id whichever is drawn.
 *
 * The Google block ("Google Maps" and the tiles' sorted copyright line, R11)
 * mounts in the bottom-left chrome corner at rank -1, below the legend's 0:
 * it hugs the corner's edge, the corner is inset past MapLibre's own
 * bottom-left controls, and every other chrome piece stacks above it rather
 * than over it (KTD8).
 */

import type { Map as MapLibreMap } from "maplibre-gl";
import type { z } from "zod/v3";
import type { LayerSchema } from "../schemas";
import type { ChromeLayout } from "./chrome-layout";
import type { CapabilityPolicy } from "../capabilities";
import { TILES_RUNTIME_FLOOR, floorText, meetsVersion, originRefusal } from "../capabilities";
import { runtimeVersion } from "./maplibre-interop";
import { CHROME_BOX } from "./chrome-style";
import { getTilesHost, onTilesHost, type TilesHost, type TilesSourceSpec } from "../tiles-host";

type Layer = z.infer<typeof LayerSchema>;
type Obj = Record<string, unknown>;

/** The package that draws a `3d-tiles` layer (name provisional: ADR-002). */
export const TILES_PACKAGE = "@maplibre-yaml/3d-tiles";

/** Where the page's Google Maps key goes, as the notice names it. */
const GOOGLE_PAGE_KEY = "`google-maps-key` on <ml-map>, `googleMapsKey` on the Astro components";

/** What the map shows instead. */
function fallbackWords(fallback: boolean): string {
  return fallback ? "Its `fallback:` layer is shown instead." : "Nothing is drawn in its place (it has no `fallback:`).";
}

/** The notice when nothing on the page draws the layer. */
export function tilesNoHostMessage(layerId: string, fallback: boolean): string {
  return `Layer \`${layerId}\` isn't drawn: load \`${TILES_PACKAGE}\` on the page to draw it. ${fallbackWords(fallback)}`;
}

/** The notice below {@link TILES_RUNTIME_FLOOR}. */
export function tilesFloorMessage(layerId: string, running: string | undefined, fallback: boolean): string {
  return (
    `Layer \`${layerId}\` isn't drawn: 3d-tiles layers need ${floorText(TILES_RUNTIME_FLOOR, running)}. ` +
    fallbackWords(fallback)
  );
}

/** The notice for a Google source with no key on the page or in the document. */
export function tilesKeylessMessage(layerId: string, fallback: boolean): string {
  return (
    `Layer \`${layerId}\` isn't drawn: its \`provider: google\` source has no key, and the page ` +
    `supplies none (${GOOGLE_PAGE_KEY}). ${fallbackWords(fallback)}`
  );
}

/** Google's Photorealistic 3D Tiles root: what `provider: google` stands for. */
export const GOOGLE_TILES_ROOT = "https://tile.googleapis.com/v1/3dtiles/root.json";

/** The chrome rank of the Google attribution block: below the legend's 0, at the corner's edge. */
export const GOOGLE_BLOCK_RANK = -1;

/** What the page gives the 3D Tiles layers (the renderer's options). */
export interface TilesPageOptions {
  /** The page's Google Maps key (`google-maps-key`, `googleMapsKey`): wins over a source's `key:`. */
  googleMapsKey?: string;
  /** The map's corner system (KTD10), for the Google block. */
  chrome?: () => ChromeLayout;
}

/**
 * What this chunk uses of the `LayerManager` handing it a layer: its own
 * members, marked internal there.
 */
export interface TilesManagerSide {
  map: MapLibreMap;
  destroyed: boolean;
  claimedLayerIds: Set<string>;
  namedSources: Map<string, Obj>;
  policy: CapabilityPolicy | undefined;
  tilesPage: TilesPageOptions | undefined;
  callbacks: {
    onLayerWarning?: (layerId: string, message: string) => void;
    onSourceError?: (sourceId: string, error: Error) => void;
  };
  refused(sourceId: string, spec: Obj, once?: boolean): boolean;
  addClaimedLayer(layer: Layer, beforeId: string | undefined, awaitData: boolean): Promise<void>;
  layerOrder(): string[];
  resolveBefore(layer: Layer, beforeId: string | undefined): string | undefined;
}

/** The notices already shown, by map and layer id: one per layer for the map's life. */
const noticed = new WeakMap<MapLibreMap, Set<string>>();

function noticeOnce(lm: TilesManagerSide, layerId: string, message: string): void {
  let seen = noticed.get(lm.map);
  if (!seen) noticed.set(lm.map, (seen = new Set()));
  if (seen.has(layerId)) return;
  seen.add(layerId);
  lm.callbacks.onLayerWarning?.(layerId, message);
}

/** The layer's source: the named one, or the inline object, and the id it goes by. */
function sourceOf(lm: TilesManagerSide, layer: Layer): { id: string; spec: Obj | undefined } {
  const source = (layer as { source?: unknown }).source;
  if (typeof source === "string") return { id: source, spec: lm.namedSources.get(source) };
  return { id: `${layer.id}-source`, spec: typeof source === "object" && source !== null ? (source as Obj) : undefined };
}

/** The source as the host gets it: the page's key wins for Google (R10). */
export function tilesSourceSpec(spec: Obj, pageKey: string | undefined): TilesSourceSpec {
  const out: TilesSourceSpec = {};
  if (typeof spec["url"] === "string") out.url = spec["url"];
  if (spec["provider"] === "google") {
    out.provider = "google";
    const key = pageKey || (typeof spec["key"] === "string" ? spec["key"] : undefined);
    if (key) out.key = key;
  }
  if (typeof spec["attribution"] === "string") out.attribution = spec["attribution"];
  return out;
}

/**
 * The `fallback:` as a layer of its own under the 3D Tiles layer's id, with
 * its `before`, zoom range and visibility (KTD4); `undefined` without one.
 */
export function fallbackLayer(layer: Layer): Layer | undefined {
  const fallback = (layer as { fallback?: unknown }).fallback;
  if (typeof fallback !== "object" || fallback === null) return undefined;
  const out: Obj = { ...(fallback as Obj), id: layer.id };
  for (const key of ["before", "minzoom", "maxzoom"] as const) {
    if (layer[key] !== undefined) out[key] = layer[key];
  }
  if (layer.visible === false) out["visible"] = false;
  return out as Layer;
}

/** Why the mesh can't be drawn, as the notice words it; `null` for a refusal (reported already); `undefined` when it can. */
function absence(lm: TilesManagerSide, layer: Layer, sourceId: string, spec: Obj | undefined, source: TilesSourceSpec): string | null | undefined {
  const fallback = fallbackLayer(layer) !== undefined;
  // A tileset URL `allowedOrigins` refuse (ml-k8l): reported once, as any source's.
  if (spec && lm.refused(sourceId, spec, true)) return null;
  if (source.provider === "google") {
    const refusal = originRefusal(lm.policy, [GOOGLE_TILES_ROOT]);
    if (refusal) {
      lm.callbacks.onSourceError?.(sourceId, refusal);
      return null;
    }
  }
  const running = (lm.map as unknown as { version?: unknown }).version;
  const version = typeof running === "string" ? running : runtimeVersion();
  if (version !== undefined && !meetsVersion(version, TILES_RUNTIME_FLOOR)) return tilesFloorMessage(layer.id, version, fallback);
  if (source.provider === "google" && !source.key) return tilesKeylessMessage(layer.id, fallback);
  return undefined;
}

/**
 * Add one `3d-tiles` layer (see the module notes). Called by
 * `LayerManager.addClaimedLayer` for a layer it has claimed.
 */
export async function addTilesLayer(lm: TilesManagerSide, layer: Layer, beforeId: string | undefined, awaitData: boolean): Promise<void> {
  if (lm.destroyed) return;
  const { id: sourceId, spec } = sourceOf(lm, layer);
  const source = tilesSourceSpec(spec ?? {}, lm.tilesPage?.googleMapsKey);
  const why = absence(lm, layer, sourceId, spec, source);
  const host = why === undefined ? getTilesHost() : undefined;
  if (host) {
    drawWithHost(lm, host, layer, source, lm.resolveBefore(layer, beforeId));
    return;
  }
  if (why !== null) noticeOnce(lm, layer.id, why ?? tilesNoHostMessage(layer.id, fallbackLayer(layer) !== undefined));
  const fallback = fallbackLayer(layer);
  if (fallback) await lm.addClaimedLayer(fallback, beforeId, awaitData);
  // No host yet, and nothing else in the way: a host registered later takes the layer's place.
  if (why === undefined) {
    const stop = onTilesHost((late) => {
      stop();
      if (lm.destroyed || !lm.claimedLayerIds.has(layer.id)) return;
      const order = lm.layerOrder();
      const at = order.indexOf(layer.id);
      const above = at >= 0 ? order[at + 1] : lm.resolveBefore(layer, beforeId);
      if (lm.map.getLayer(layer.id)) lm.map.removeLayer(layer.id);
      drawWithHost(lm, late, layer, source, above);
      withdrawNotice(lm, layer.id);
      const l = layer as { effect?: unknown; runtime?: { effect?: unknown } };
      if (l.effect !== undefined || l.runtime?.effect !== undefined) reattachEffects(lm);
    });
  }
}

/** What this chunk calls on the `<ml-map>` showing the map (its own methods; internal). */
interface NoticeHolder {
  withdrawNotices?: (...about: string[]) => void;
  reattachEffects?: () => void;
}

/** The `<ml-map>` whose map this is (a story's map lives in another element: none). */
function elementOf(lm: TilesManagerSide): NoticeHolder | null | undefined {
  const container = (lm.map as { getContainer?: () => HTMLElement }).getContainer?.();
  return container?.closest?.("ml-map") as NoticeHolder | null | undefined;
}

/**
 * The host now draws a layer that carries an `effect:`: the element detaches
 * its effects and attaches them again, so the effect that was shading the
 * fallback (through the fallback type's backend) now shades the mesh
 * (through the tiles backend). Done from here, as {@link withdrawNotice}
 * is, so the CDN entry carries none of it; a story's map keeps the
 * effect on the layer it attached to.
 */
function reattachEffects(lm: TilesManagerSide): void {
  const el = elementOf(lm);
  if (typeof el?.reattachEffects === "function") el.reattachEffects();
}

/**
 * The host now draws the layer: its "not drawn" line comes off the map's
 * notice (the element's lines about `layer:<id>`), and a later notice from
 * the host about it may show. Done from here rather than through a renderer
 * event so the CDN entry carries none of it; a map in another element
 * (a story's) keeps its line.
 */
function withdrawNotice(lm: TilesManagerSide, layerId: string): void {
  noticed.get(lm.map)?.delete(layerId);
  const el = elementOf(lm);
  if (typeof el?.withdrawNotices === "function") el.withdrawNotices(`layer:${layerId}`);
}

/** The host's custom layer under the layer's id, with its zoom range, visibility and (Google) attribution block. */
function drawWithHost(lm: TilesManagerSide, host: TilesHost, layer: Layer, source: TilesSourceSpec, beforeId: string | undefined): void {
  const map = lm.map;
  const block = source.provider === "google" ? googleBlock(lm) : undefined;
  host.addLayer(
    map,
    {
      id: layer.id,
      ...(beforeId !== undefined ? { beforeId } : {}),
      source,
      ground: (layer as { ground?: "auto" | number }).ground ?? "auto",
      paint: { ...((layer as { paint?: Obj }).paint ?? {}) },
    },
    {
      warn: (message) => noticeOnce(lm, layer.id, message),
      credits: (lines) => block?.credits(lines),
      refuseUrl: (url) => originRefusal(lm.policy, [url]),
    }
  );
  if (!map.getLayer(layer.id)) return;
  if (layer.minzoom !== undefined || layer.maxzoom !== undefined) {
    map.setLayerZoomRange(layer.id, (layer.minzoom ?? 0) as number, (layer.maxzoom ?? 24) as number);
  }
  if (layer.visible === false) map.setLayoutProperty(layer.id, "visibility", "none");
}

/** One Google attribution block per map (R11): every Google layer shares it. */
const blocks = new WeakMap<MapLibreMap, { el: HTMLElement; credits(lines: string[]): void }>();

/**
 * The map's Google attribution block, mounted in the bottom-left chrome
 * corner at {@link GOOGLE_BLOCK_RANK} on first use. "Google Maps" (the
 * text form the policies allow until the logo asset ships, DECISION 1),
 * then the tiles' copyright line, kept apart from MapLibre's attribution.
 */
export function googleBlock(lm: TilesManagerSide): { el: HTMLElement; credits(lines: string[]): void } | undefined {
  const existing = blocks.get(lm.map);
  if (existing) return existing;
  const chrome = lm.tilesPage?.chrome?.();
  if (!chrome || typeof document === "undefined") return undefined;
  const el = document.createElement("div");
  el.className = "ml-map-google-attribution";
  el.setAttribute("aria-label", "Google Maps");
  // The chrome's shared box (chrome-style.ts, ui-review L6), but for its
  // padding: the logo's clear space (10 dp left, right and top, 5 dp below),
  // kept for the text form, and Google's own type (14 px name, 500 weight)
  // and colours. The ring sits outside that clear space and touches neither
  // the name nor the credits, so it is no effect on the attribution itself.
  el.style.cssText = `${CHROME_BOX}padding:10px 10px 5px;font:500 12px/1.3 system-ui,sans-serif;color:#202124;max-width:100%;`;
  const name = document.createElement("div");
  name.textContent = "Google Maps";
  name.style.cssText = "font-size:14px;font-weight:600;";
  const line = document.createElement("div");
  line.className = "ml-map-google-attribution-credits";
  line.style.cssText = "font-size:11px;color:#3c4043;";
  el.append(name, line);
  chrome.mount("bottom-left", el, GOOGLE_BLOCK_RANK);
  // An expanded compact MapLibre attribution must not cover the corner (ml-aot.26).
  chrome.collapseCompactAttribution();
  const block = {
    el,
    credits(lines: string[]) {
      line.textContent = lines.join("; ");
    },
  };
  blocks.set(lm.map, block);
  return block;
}
