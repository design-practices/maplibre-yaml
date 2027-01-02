/**
 * @file Compile-time basemap merge
 * @module @maplibre-yaml/core/emitter
 *
 * @description
 * A document names its base style; the emitted artifact has to *contain* it.
 * That is the difference between a style.json that opens in Maputnik on a
 * machine that has never seen this library and one that is still a reference to
 * somewhere else.
 *
 * The merge exists because MapLibre has no style `imports` mechanism. If one
 * ships, this is the unit that changes — the approach, not the goal.
 *
 * Resolution and merging are separate on purpose. {@link mergeBasemap} is pure:
 * two style objects in, one out, no IO, so every ordering and collision rule is
 * testable without a network. {@link resolveBasemap} is the only part that
 * touches the outside world, and it reads through a {@link Transport}'s
 * `fetchJson` given as an argument, so a build can supply a cache, an offline
 * mirror, or a vendored file (reader U6, ml-0vdf.9).
 */

import type { EmitResult, EmitWarning } from "./project";
import { EmitError, sanitizeEmittedAttribution } from "./project";
import { PROTOMAPS_KEY_PLACEHOLDER, protomapsBasemapOf } from "../schemas/basemap.schema";
import { protomapsStyle } from "../formats/protomaps-style";
import type { Transport } from "../formats/reader";

/**
 * Root properties inherited from the base style.
 *
 * @remarks
 * These describe the base's own rendering resources and have no document-level
 * equivalent — a document that names a basemap wants its sprite and glyphs, or
 * every symbol layer in it renders blank. `center`/`zoom`/`pitch`/`bearing` are
 * deliberately absent: the author's camera wins over the basemap's default, and
 * that is the whole point of declaring one.
 */
const INHERITED_ROOT_KEYS = [
  "sprite",
  "glyphs",
  "light",
  "sky",
  "terrain",
  "projection",
  "transition",
  "name",
] as const;

/**
 * The inherited root keys a document can also AUTHOR (U15: `terrain:`,
 * `sky:`, `projection:`). When both sides carry one, the document wins.
 */
const SCENE_ROOT_KEYS = ["terrain", "sky", "projection"] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asLayerArray(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? (value as Record<string, unknown>[]) : [];
}

/**
 * Merge a projected document over a base style.
 *
 * @remarks
 * The document wins on every conflict. It is the thing being authored; the
 * basemap is the substrate. But a silent win is a debugging problem — an author
 * who unknowingly shadows a basemap source gets a map that renders wrong with
 * no explanation — so every collision warns.
 *
 * Layer order across the seam is the substantive decision here. Document layers
 * append after the base's by default, which is what "draw my data on top of the
 * map" means. A `before` naming a base layer inserts at that position instead,
 * which is how a layer gets slotted underneath labels — the common reason to
 * reach for it at all.
 */
export function mergeBasemap(base: unknown, projected: EmitResult): EmitResult {
  if (!isPlainObject(base)) {
    throw new EmitError(
      "The basemap did not resolve to a style object. A base style must be a " +
        "JSON object with `version`, `sources`, and `layers`."
    );
  }

  const warnings: EmitWarning[] = [...projected.warnings];
  const documentStyle = projected.style;

  // Sources: base first, document over the top.
  // The basemap is fetched from a URL the document chose, so its attribution
  // is as untrusted as the document's own (GHSA-jrc7-96c5-q579).
  const baseSources = isPlainObject(base["sources"])
    ? sanitizeEmittedAttribution(base["sources"], warnings, "basemap")
    : {};
  const documentSources = isPlainObject(documentStyle["sources"])
    ? documentStyle["sources"]
    : {};
  const sources: Record<string, unknown> = { ...baseSources };
  for (const [name, source] of Object.entries(documentSources)) {
    if (name in sources) {
      warnings.push({
        path: `sources.${name}`,
        kind: "lossy",
        message:
          `Source "${name}" shadows one of the same name in the basemap. ` +
          "The document's definition is used.",
      });
    }
    sources[name] = source;
  }

  // Layers: start from the base, then place the document's.
  const baseLayers = asLayerArray(base["layers"]);
  const documentLayers = asLayerArray(documentStyle["layers"]);
  const byId = new Map(documentLayers.map((l) => [String(l["id"]), l]));

  const merged: Record<string, unknown>[] = [];
  for (const layer of baseLayers) {
    const id = String(layer["id"]);
    if (byId.has(id)) {
      warnings.push({
        path: `layers.${id}`,
        kind: "lossy",
        message:
          `Layer "${id}" shadows one of the same name in the basemap. ` +
          "The document's definition replaces it in place.",
      });
      merged.push(byId.get(id)!);
      byId.delete(id);
      continue;
    }
    merged.push(layer);
  }

  // Placement order follows the document's own order, so a chain of `before`
  // references between document layers resolves the way the author wrote it.
  const placements = new Map(projected.placements.map((p) => [p.id, p]));
  for (const layer of documentLayers) {
    const id = String(layer["id"]);
    if (!byId.has(id)) continue; // already placed as a shadow of a base layer
    byId.delete(id);

    const before = placements.get(id)?.before;
    if (before === undefined) {
      merged.push(layer);
      continue;
    }

    const index = merged.findIndex((l) => String(l["id"]) === before);
    if (index === -1) {
      warnings.push({
        path: `layers.${id}`,
        kind: "lossy",
        message:
          `\`before: ${before}\` names a layer that is in neither the document ` +
          "nor the basemap; this layer is appended instead.",
      });
      merged.push(layer);
      continue;
    }
    merged.splice(index, 0, layer);
  }

  const style: Record<string, unknown> = { version: 8 };
  for (const key of INHERITED_ROOT_KEYS) {
    if (key in base) style[key] = base[key];
  }
  for (const [key, value] of Object.entries(documentStyle)) {
    if (key === "sources" || key === "layers") continue;
    style[key] = value;
  }

  // The 3D trio (U15) follows the same precedence as everything else here:
  // the document's authored value WINS over the basemap's, wholesale — no
  // per-property merge, because a half-basemap/half-document sky is a look
  // nobody authored. Live, the renderer's setTerrain/setSky/setProjection
  // calls override the basemap's in exactly the same way, so emit and live
  // agree. Overriding is the point of authoring the key, so the note is a
  // `contract` warning (visible, never a --strict failure).
  for (const key of SCENE_ROOT_KEYS) {
    if (key in base && key in documentStyle) {
      warnings.push({
        path: key,
        kind: "contract",
        construct: key,
        exportClass: "exports",
        message:
          `The document's \`${key}:\` replaces the basemap's \`${key}\` in the ` +
          "emitted style (the document wins, as it does live).",
      });
    }
  }

  // Terrain's source can live in the basemap, so projectStyle deferred its
  // resolution to here, where the whole source set is finally known. A
  // terrain whose source is absent, or is not raster-dem, would make the
  // merged style fail spec validation — drop it, said out loud. An INHERITED
  // basemap terrain can break the same way (a document source shadowing the
  // basemap's DEM), so whichever terrain survived is checked.
  const terrain = style["terrain"];
  if (isPlainObject(terrain) && typeof terrain["source"] === "string") {
    const target = sources[terrain["source"]];
    const targetType = isPlainObject(target) ? target["type"] : undefined;
    if (targetType !== "raster-dem") {
      warnings.push({
        path: "terrain.source",
        kind: "lossy",
        construct: "terrain",
        exportClass: "exports",
        message:
          target === undefined
            ? `\`terrain.source\` names "${terrain["source"]}", which neither the ` +
              "document nor the basemap declares; the emitted style omits `terrain` " +
              "and renders flat."
            : `\`terrain.source\` names "${terrain["source"]}", a ${String(targetType)} ` +
              "source; terrain needs raster-dem, so the emitted style omits `terrain` " +
              "and renders flat.",
      });
      delete style["terrain"];
    }
  }

  // Sprite is the one root key MERGED rather than won (KTD3): the basemap
  // keeps its icons under `default`, document-generated assets live under
  // their own id, and both survive in the spec's array form. The blind
  // document-wins overwrite above would orphan every basemap icon the moment
  // a document generates one sprite asset — that is the bug this fixes.
  const baseSprite = base["sprite"];
  const documentSprite = documentStyle["sprite"];
  if (typeof documentSprite === "string" && baseSprite !== undefined) {
    // A string document sprite (no current producer emits one) would fall
    // through to the document-wins copy above and silently orphan every
    // basemap icon — the exact clobber the array branch below exists to
    // prevent. Warn like every other collision in this function.
    warnings.push({
      path: "sprite",
      kind: "lossy",
      message:
        "The document's sprite replaces the basemap's entirely; basemap icons are orphaned. " +
        "Use the array form to carry both.",
    });
  }
  if (Array.isArray(documentSprite) && baseSprite !== undefined) {
    const combined: { id: string; url: string }[] =
      typeof baseSprite === "string"
        ? [{ id: "default", url: baseSprite }]
        : Array.isArray(baseSprite)
          ? [...(baseSprite as { id: string; url: string }[])]
          : [];
    for (const entry of documentSprite as { id: string; url: string }[]) {
      const collision = combined.findIndex((e) => e.id === entry.id);
      if (collision !== -1) {
        warnings.push({
          path: `sprite.${entry.id}`,
          kind: "lossy",
          message:
            `Sprite id "${entry.id}" shadows one of the same id in the basemap. ` +
            "The document's sprite is used; basemap icons under that id are orphaned.",
        });
        combined[collision] = entry;
      } else {
        combined.push(entry);
      }
    }
    style["sprite"] = combined;
  }

  style["sources"] = sources;
  style["layers"] = merged;

  return { ...projected, style, warnings };
}

/**
 * What {@link resolveBasemap} reads a basemap URL with: the `fetchJson` of a
 * {@link Transport} (the runtime's, the CLI's, or a build's own cache, offline
 * mirror or vendored file). A whole `Transport` fits.
 */
export type BasemapTransport = Pick<Transport, "fetchJson">;

/**
 * The function {@link resolveBasemap} took before it read through a
 * {@link BasemapTransport}: called with the URL, it resolves to the style.
 *
 * @deprecated Since 0.13.0: pass a {@link BasemapTransport} (`{ fetchJson }`,
 * or a whole `Transport`). Still accepted through 0.13.x; removed in 0.14.0.
 */
export type BasemapFetcher = (url: string) => Promise<unknown>;

/**
 * A basemap style is read whole, with no cap, as it always has been: a cap
 * would refuse a style that emits today. A transport that wants one applies
 * its own.
 */
const BASEMAP_READ = { maxBytes: Number.POSITIVE_INFINITY } as const;

/** No transport given: one plain `fetch`, its status line as the reason (unchanged by U6). */
const defaultTransport: BasemapTransport = {
  async fetchJson(url) {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`${response.status} ${response.statusText}`);
    }
    return response.json();
  },
};

/** How {@link resolveBasemap} writes what it resolves. */
export interface ResolveBasemapOptions {
  /**
   * Write a Protomaps basemap's `key:` into the style (ml-wvt; `mlym emit
   * --include-key`). Default `false`: the hosted tiles URL reads
   * `key=YOUR_PROTOMAPS_KEY` instead, so a style.json shared or committed
   * never carries the credential.
   */
  includeProtomapsKey?: boolean;
}

/**
 * Resolve a `basemap` declaration to a style object.
 *
 * @remarks
 * A basemap may be given inline as an object, in which case there is nothing to
 * resolve. A URL is read through `transport.fetchJson` (a plain `fetch` when
 * none is given). A Protomaps basemap shorthand is generated.
 *
 * Failure is an error rather than a degradation, in both modes. Every other
 * unrepresentable thing has a sane fallback — live data becomes a snapshot,
 * chrome becomes absence — but a map with no basemap is not a degraded map, it
 * is a blank screen. Emitting one silently would hand someone an artifact that
 * looks like it worked.
 *
 * @param transport - What a URL is read with. A {@link BasemapFetcher}
 * function is still accepted (deprecated; removed in 0.14.0).
 */
export async function resolveBasemap(
  basemap: unknown,
  transport: BasemapTransport | BasemapFetcher = defaultTransport,
  options: ResolveBasemapOptions = {}
): Promise<unknown> {
  // A Protomaps basemap (`{ pmtiles, flavor, lang }`, ml-cnv.7) is generated,
  // not fetched: the full style, layers expanded, its file as `pmtiles://`
  // written as the document gave it (projectStyle says what that needs).
  let protomaps = protomapsBasemapOf(basemap);
  if (protomaps) {
    // Protomaps' hosted tiles (key:, ml-wvt): the key is a credential, so
    // the style reads a placeholder in its place unless asked to carry it
    // (projectStyle's warning says which).
    if (protomaps.pmtiles === undefined) {
      if (!options.includeProtomapsKey) protomaps = { ...protomaps, key: PROTOMAPS_KEY_PLACEHOLDER };
      else if (!protomaps.key) {
        throw new EmitError(
          "The Protomaps basemap has no key: to include (--include-key): its key comes from the page " +
            "(protomaps-key). Add key: to the document, or emit without --include-key to write the " +
            `placeholder ${PROTOMAPS_KEY_PLACEHOLDER} in its place.`
        );
      }
    }
    try {
      return await protomapsStyle(protomaps);
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      throw new EmitError(`Could not build the Protomaps basemap: ${reason}`);
    }
  }
  if (isPlainObject(basemap)) return basemap;

  if (typeof basemap !== "string") {
    throw new EmitError(
      "`basemap` must be a URL or an inline style object; got " + typeof basemap + "."
    );
  }

  try {
    return typeof transport === "function"
      ? await transport(basemap)
      : await transport.fetchJson(basemap, BASEMAP_READ);
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    throw new EmitError(
      `Could not fetch the basemap at ${basemap}: ${reason}. ` +
        "Emit needs the base style to inline it; a style that only references " +
        "it is not self-contained."
    );
  }
}
