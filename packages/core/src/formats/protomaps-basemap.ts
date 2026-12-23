/**
 * @file A Protomaps basemap, built and checked in the page (0.9, ml-cnv.7; a chunk since ml-7qa.5 U3)
 * @module @maplibre-yaml/core/formats/protomaps-basemap
 *
 * @description
 * `mapStyle: { pmtiles: data/nyc.pmtiles, flavor: dark, lang: es }` becomes
 * the style the Protomaps documentation builds by hand:
 *
 * - one vector source, `protomaps`, reading the file through `pmtiles://`
 *   (registered by core for every map) — or, for `key:` (ml-wvt), Protomaps'
 *   hosted TileJSON (`api.protomaps.com/tiles/v4.json?key=…`, the v4 tile
 *   schema the bundled `@protomaps/basemaps` draws) — with the OpenStreetMap
 *   and Protomaps attribution;
 * - the flavor's layers, from `@protomaps/basemaps`;
 * - glyphs and sprite from Protomaps' hosted assets, unless `glyphs:` /
 *   `sprite:` point elsewhere (full self-hosting). Labels need the glyph
 *   host reachable.
 *
 * This module is the `protomaps-basemap` core-code chunk (formats/decoders.ts
 * `CORE_LOADERS`): the generator library, the style it builds, the checks of
 * the file and its fonts and icons, and the renderer's loader
 * ({@link showProtomapsBasemap}). A map without a Protomaps basemap never
 * downloads it; one with it downloads it once, started at parse
 * (`prefetchProtomapsBasemap`). The entry keeps only what a failed download
 * needs (formats/protomaps-style.ts: the source id, the stand-in style).
 *
 * Shared by the renderer (in the page, URLs made absolute against it) and
 * by `mlym emit` (in Node, URLs written as given), both through
 * `protomapsStyle()` in formats/protomaps-style.ts.
 */

import { layers as basemapLayers, namedFlavor } from "@protomaps/basemaps";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { ProtomapsBasemap } from "../schemas/basemap.schema";
import {
  PROTOMAPS_FLAVORS,
  PROTOMAPS_LANGUAGES,
  PROTOMAPS_KEYLESS_MESSAGE,
  PROTOMAPS_TILEJSON,
} from "../schemas/basemap.schema";
import { absolutizeTileTemplate } from "../utils/tile-url";
import { consoleText } from "../utils/console-text";
import { elementLanguage } from "../i18n/strings";
import { runtimeVersion } from "../renderer/maplibre-interop";
import { pmtilesUnavailable } from "../renderer/cloud-protocols";
import {
  basemapAssetMessage,
  ensureRightToLeftLabels,
  probeBasemapAssets,
  type BasemapAssets,
} from "../renderer/basemap-assets";
import { archiveMetadata } from "./pmtiles";
import {
  PROTOMAPS_ASSETS,
  PROTOMAPS_GLYPHS,
  PROTOMAPS_SOURCE_ID,
  type ProtomapsStyleOptions,
} from "./protomaps-style";

/** Protomaps' hosted TileJSON for a key (the key URL-encoded; ml-wvt). */
export function protomapsTileJsonUrl(key: string): string {
  return `${PROTOMAPS_TILEJSON}?key=${encodeURIComponent(key)}`;
}

/** Default sprite for a flavor. */
export function protomapsSprite(flavor: string): string {
  return `${PROTOMAPS_ASSETS}/sprites/v4/${flavor}`;
}

/** Attribution every Protomaps basemap carries: the data is OpenStreetMap's. */
export const PROTOMAPS_ATTRIBUTION =
  '<a href="https://github.com/protomaps/basemaps">Protomaps</a> © ' +
  '<a href="https://openstreetmap.org/copyright">OpenStreetMap</a>';

/** Tile layers every Protomaps basemap file has; their absence means another kind of file. */
const BASEMAP_TILE_LAYERS = ["earth", "water", "roads", "places"];

/**
 * The label language: `lang:` when given; otherwise the page's, when the
 * basemap has labels in it (`es-MX` → `es`, `zh-TW` → `zh-Hant`); else `en`.
 */
export function basemapLanguage(spec: Pick<ProtomapsBasemap, "lang">, pageLanguage?: string): string {
  if (typeof spec.lang === "string" && spec.lang !== "") return spec.lang;
  const known: readonly string[] = PROTOMAPS_LANGUAGES;
  if (pageLanguage) {
    const tag = pageLanguage.toLowerCase();
    if (tag.startsWith("zh")) {
      return /^zh-(hant|tw|hk|mo)\b/.test(tag) ? "zh-Hant" : "zh-Hans";
    }
    const primary = tag.split("-")[0]!;
    const mapped = primary === "nb" || primary === "nn" ? "no" : primary;
    if (known.includes(mapped)) return mapped;
  }
  return "en";
}

/** The shorthand's `pmtiles:` as a `pmtiles://` URL, its file resolved against `pageUrl` when given. */
export function protomapsTilesUrl(pmtiles: string, pageUrl?: string): string {
  const inner = pmtiles.replace(/^pmtiles:\/\//i, "");
  return `pmtiles://${pageUrl ? absolutizeTileTemplate(inner, pageUrl) : inner}`;
}

/** The file a `pmtiles://` URL reads, for messages: a same-origin path, else the full URL. */
function fileOf(url: string): string {
  const file = url.replace(/^pmtiles:\/\//i, "");
  try {
    const here = typeof location !== "undefined" ? location : undefined;
    const target = new URL(file, here?.href);
    return here && target.origin === here.origin ? target.pathname + target.search : file;
  } catch {
    return file;
  }
}

/**
 * Build the full style for a Protomaps basemap shorthand.
 *
 * @throws Error for a flavor this version doesn't have (validation refuses
 *   it first; this guards a programmatic config), or a shorthand with
 *   neither `key:` nor `pmtiles:` (or both).
 */
export function buildProtomapsStyle(
  spec: ProtomapsBasemap,
  options: ProtomapsStyleOptions = {}
): Record<string, unknown> {
  // Any case (`flavor: Dark`), as palette names are.
  const flavor = typeof spec.flavor === "string" ? (spec.flavor.toLowerCase() as typeof spec.flavor & string) : "light";
  if (!(PROTOMAPS_FLAVORS as readonly string[]).includes(flavor)) {
    throw new Error(
      `The Protomaps basemap has no flavor "${String(flavor)}"; use one of ${PROTOMAPS_FLAVORS.join(", ")}.`
    );
  }
  const key = typeof spec.key === "string" && spec.key.trim() !== "" ? spec.key.trim() : undefined;
  const file = typeof spec.pmtiles === "string" && spec.pmtiles !== "" ? spec.pmtiles : undefined;
  if (key !== undefined && file !== undefined) {
    throw new Error(
      "The Protomaps basemap has both key: and pmtiles:. Use key: for Protomaps' hosted tiles, " +
        "or pmtiles: for a .pmtiles file — not both."
    );
  }
  if (key === undefined && file === undefined) {
    throw new Error(PROTOMAPS_KEYLESS_MESSAGE);
  }
  const resolve = (url: string) => (options.pageUrl ? absolutizeTileTemplate(url, options.pageUrl) : url);
  return {
    version: 8,
    glyphs: typeof spec.glyphs === "string" ? resolve(spec.glyphs) : PROTOMAPS_GLYPHS,
    sprite: typeof spec.sprite === "string" ? resolve(spec.sprite) : protomapsSprite(flavor),
    sources: {
      [PROTOMAPS_SOURCE_ID]: {
        type: "vector",
        url: key !== undefined ? protomapsTileJsonUrl(key) : protomapsTilesUrl(file!, options.pageUrl),
        attribution: PROTOMAPS_ATTRIBUTION,
      },
    },
    layers: basemapLayers(PROTOMAPS_SOURCE_ID, namedFlavor(flavor), {
      lang: basemapLanguage(spec, options.pageLanguage),
    }),
  };
}

/**
 * `text` with every Protomaps key in it replaced by `…`: the `key=` query
 * parameter of a hosted URL, and `key` itself wherever it appears (MapLibre
 * quotes the URL it failed on). (In this chunk, not the entry: only a map on the hosted tiles needs it.) For every message, warning and error that
 * could carry a key: a key is never logged.
 */
export function redactProtomapsKey(text: string, key?: string): string {
  let out = text.replace(/(api\.protomaps\.com\/[^\s"'`)]*?[?&]key=)[^&#\s"'`)]+/gi, "$1…");
  if (key) {
    for (const form of new Set([key, encodeURIComponent(key)])) {
      if (form.length >= 4) out = out.split(form).join("…");
    }
  }
  return out;
}

/**
 * A request for Protomaps' hosted tiles failed (key:, ml-wvt): MapLibre's
 * words with the key redacted (it quotes the URL), and for a refused key
 * (HTTP 401/403) what to check. The key is never in the result.
 *
 * @param status - The HTTP status MapLibre reported, when it did.
 */
export function hostedBasemapFailure(message: string, key: string | undefined, status?: unknown): string {
  const text = redactProtomapsKey(message, key).replace(/\s+$/, "");
  const code = typeof status === "number" ? status : Number(/\((40[13])\)/.exec(text)?.[1]);
  if (code !== 401 && code !== 403) return text;
  const origin = typeof location !== "undefined" && /^https?:$/.test(location.protocol) ? location.origin : undefined;
  return (
    `${text} — Protomaps refused the key (HTTP ${code}). Check the key, and that ` +
    (origin ? `this page's origin, ${origin}, is` : "this page's origin is") +
    " among the key's allowed domains in your Protomaps account."
  );
}

/**
 * When the file behind a Protomaps basemap is some other kind of PMTiles
 * (its own `vector_layers` lack the basemap's), the message to show;
 * otherwise `undefined`. A raster archive has no vector layers at all.
 *
 * @param vectorLayerIds - The archive's layer ids (from its metadata), or
 *   `undefined` when the archive declared none.
 * @param url - The `pmtiles://` URL the source reads.
 */
export function notAProtomapsBasemap(vectorLayerIds: readonly string[] | undefined, url: string): string | undefined {
  const ids = vectorLayerIds ?? [];
  const missing = BASEMAP_TILE_LAYERS.filter((id) => !ids.includes(id));
  if (missing.length === 0) return undefined;
  const has =
    ids.length > 0
      ? `its layers are ${ids.slice(0, 6).join(", ")}${ids.length > 6 ? ", …" : ""}`
      : "it has no vector layers";
  return (
    `\`${fileOf(url)}\` doesn't look like a Protomaps basemap: ${has}, while a Protomaps basemap ` +
    "has earth, water, roads and places. Use a Protomaps basemap file there (for example one cut " +
    "with `pmtiles extract` from https://build.protomaps.com). To draw this file's own data, add " +
    "it as a source and give it layers instead."
  );
}

/**
 * When a Protomaps basemap file was built with the older tile schema (v3,
 * before late 2024) — whose features carry `pmap:kind` / `pmap:min_zoom`
 * where the current style reads `kind` / `min_zoom`, so only earth and water
 * draw — the message to show; otherwise `undefined`.
 *
 * @param metadata - The archive's JSON metadata.
 * @param url - The `pmtiles://` URL the source reads.
 */
export function olderProtomapsSchema(metadata: unknown, url: string): string | undefined {
  if (!metadata || typeof metadata !== "object") return undefined;
  const m = metadata as Record<string, unknown>;
  const version = typeof m["version"] === "string" ? m["version"] : undefined;
  const major = version ? Number(version.split(".")[0]) : NaN;
  const fields = Array.isArray(m["vector_layers"])
    ? (m["vector_layers"] as Array<{ fields?: Record<string, unknown> }>).flatMap((l) => Object.keys(l?.fields ?? {}))
    : [];
  const v3 = (Number.isFinite(major) && major < 4) || fields.some((f) => f.startsWith("pmap:"));
  if (!v3) return undefined;
  return (
    `\`${fileOf(url)}\` is a Protomaps basemap built with an older tile schema` +
    (version ? ` (version ${version})` : "") +
    ", so only land and water draw: roads, buildings, labels and places need a basemap cut from " +
    "the current schema (version 4 or later). Cut a new extract with `pmtiles extract` from " +
    "https://build.protomaps.com."
  );
}

/**
 * Leave a Protomaps basemap's label layers out (maplibre-gl 4 with its
 * fonts unreachable: every basemap tile fails to parse, so nothing of the
 * basemap draws). The style is set again in full — the tiles that failed
 * are only requested again by a fresh load — keeping every other layer.
 *
 * @returns Whether labels were removed.
 */
function hideBasemapLabels(map: MapLibreMap): boolean {
  try {
    const style = map.getStyle() as { layers?: Array<Record<string, unknown>> };
    const layers = style.layers ?? [];
    const kept = layers.filter(
      (layer) =>
        !(
          layer["type"] === "symbol" &&
          layer["source"] === PROTOMAPS_SOURCE_ID &&
          (layer["layout"] as Record<string, unknown> | undefined)?.["text-field"] !== undefined
        )
    );
    if (kept.length === layers.length) return false;
    map.setStyle({ ...style, layers: kept } as never, { diff: false });
    return true;
  } catch (error) {
    console.warn("[maplibre-yaml] the basemap labels could not be left out:", error);
    return false;
  }
}

/** What the renderer hands {@link showProtomapsBasemap}: its map and how it reports. */
export interface ProtomapsBasemapHost {
  /** The map, built without a style. */
  map: MapLibreMap;
  /** The document's `mapStyle:` shorthand. */
  spec: ProtomapsBasemap;
  /** The page URL relative paths resolve against (`document.baseURI`). */
  pageUrl?: string;
  /** Whether the renderer was destroyed meanwhile. */
  destroyed(): boolean;
  /** Whether an image name is one the document's own layers can ask for (they keep their warning). */
  documentImage(id: string): boolean;
  /** A non-fatal basemap problem, already worded (the map's notice). */
  report(error: Error, context: { kind: "basemap" } | { kind: "source"; sourceId: string; basemap: true }): void;
  /** The style couldn't be built: the renderer's stand-in style and notice. */
  fail(error: unknown): void;
}

/**
 * Generate a Protomaps basemap's style and give it to the map, which was
 * built without one; labels default to the page's language at the map. A
 * file that is not a Protomaps basemap, or from the older tile schema,
 * fonts or icons that don't load, and right-to-left labels on an older
 * maplibre-gl each get one notice.
 */
export function showProtomapsBasemap(host: ProtomapsBasemapHost): void {
  const { map, spec } = host;
  // Protomaps' hosted tiles (key:, ml-wvt) are always a current Protomaps
  // basemap read over HTTP: the file checks and the PMTiles notice are the
  // .pmtiles file's alone.
  const hosted = spec.pmtiles === undefined;
  let pageLanguage: string | undefined;
  try {
    pageLanguage = elementLanguage(map.getContainer());
  } catch {
    pageLanguage = undefined;
  }
  let checked = false;
  map.on("sourcedata", (e: { sourceId?: unknown; sourceDataType?: unknown }) => {
    if (hosted || checked || e.sourceId !== PROTOMAPS_SOURCE_ID || e.sourceDataType !== "metadata") return;
    checked = true;
    const source = map.getSource(PROTOMAPS_SOURCE_ID) as
      | { vectorLayerIds?: string[]; url?: string; loaded?: () => boolean }
      | undefined;
    // A source whose file didn't load (maplibre-gl 4 announces metadata
    // for it too) has nothing to judge: its own notice says why.
    if (!source?.url) {
      checked = false;
      return;
    }
    const problem = notAProtomapsBasemap(source.vectorLayerIds, source.url);
    if (!problem) {
      // A Protomaps file from the older tile schema draws only land and
      // water, silently (ml-aot.126): its metadata says which it is.
      const url = source.url;
      void archiveMetadata(url).then((metadata) => {
        const older = olderProtomapsSchema(metadata, url);
        if (!older || host.destroyed()) return;
        console.warn(`[maplibre-yaml] ${consoleText(older)}`);
        host.report(new Error(older), { kind: "basemap" });
      });
      return;
    }
    console.warn(`[maplibre-yaml] ${consoleText(problem)}`);
    host.report(new Error(problem), { kind: "basemap" });
  });
  // A basemap icon its sprite lacks (the generator names "townhall", which
  // Protomaps' hosted sprite doesn't have): a blank image instead of a
  // MapLibre console warning on every load. The document's own image
  // names keep their warning (the renderer's styleimagemissing handler).
  map.on("styleimagemissing", (e: { id: string }) => {
    if (host.documentImage(e.id) || map.hasImage(e.id)) return;
    map.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) });
  });
  // Right-to-left labels on a maplibre-gl older than 6.9 need MapLibre's
  // plugin (renderer/basemap-assets).
  const language = basemapLanguage(spec, pageLanguage);
  ensureRightToLeftLabels(language, (pluginUrl) => {
    if (host.destroyed()) return;
    const problem =
      `The basemap's ${language} labels need MapLibre's right-to-left text plugin, which couldn't ` +
      `be downloaded from ${new URL(pluginUrl).host}, so they may draw unjoined or reversed. ` +
      "maplibre-gl 6.9 or later draws them without it.";
    console.warn(`[maplibre-yaml] ${problem}`);
    host.report(new Error(problem), { kind: "basemap" });
  });
  let style: Record<string, unknown>;
  try {
    style = buildProtomapsStyle(spec, {
      ...(host.pageUrl ? { pageUrl: host.pageUrl } : {}),
      ...(pageLanguage ? { pageLanguage } : {}),
    });
  } catch (error) {
    host.fail(error);
    return;
  }
  map.setStyle(style as never);
  // Fonts or icons that don't load (Protomaps' host unreachable, a
  // self-hosted path that 404s): one notice, naming the host and the fix.
  const assets: BasemapAssets = {
    glyphs: String(style["glyphs"] ?? ""),
    sprite: String(style["sprite"] ?? ""),
    hostedGlyphs: typeof spec.glyphs !== "string",
    hostedSprite: typeof spec.sprite !== "string",
  };
  // Checked once: on the first error that may be about them (a style
  // error; on maplibre-gl 4 a basemap tile error, which is how missing
  // fonts show there), else after the map first goes idle — MapLibre
  // reports a font that didn't load only on the console (5 and later).
  let assetsChecked = false;
  const checkAssets = () => {
    if (assetsChecked || host.destroyed()) return;
    assetsChecked = true;
    void probeBasemapAssets(assets).then((failed) => {
      if (host.destroyed() || failed.length === 0) return;
      // maplibre-gl 4 parses no basemap tile whose labels lack their
      // fonts: leave the labels out so the rest of the basemap draws.
      const major = Number(runtimeVersion()?.split(".")[0]);
      const labelsHidden = failed.includes("glyphs") && major > 0 && major < 5 && hideBasemapLabels(map);
      const problem = basemapAssetMessage(failed, assets, { labelsHidden });
      console.warn(`[maplibre-yaml] ${consoleText(problem)}`);
      host.report(new Error(problem), { kind: "basemap" });
    });
  };
  map.on("error", (event) => {
    const e = event as unknown as { sourceId?: unknown; tile?: unknown; layer?: unknown };
    if (e.layer !== undefined) return;
    if (e.sourceId === undefined && e.tile === undefined) checkAssets();
    else if (e.sourceId === PROTOMAPS_SOURCE_ID) checkAssets();
  });
  map.on("idle", checkAssets); // checkAssets runs once
  // maplibre-gl 3 cannot read pmtiles:// (cloud-protocols).
  const problem = hosted ? undefined : pmtilesUnavailable();
  if (problem) {
    console.warn(`[maplibre-yaml] the basemap uses PMTiles: ${problem.message}`);
    host.report(problem, { kind: "source", sourceId: PROTOMAPS_SOURCE_ID, basemap: true });
  }
}
