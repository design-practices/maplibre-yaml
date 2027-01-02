/**
 * @file What the STAC resolver chunk receives from core (STAC sources, U2)
 * @module @maplibre-yaml/core/formats/stac-host
 *
 * @description
 * A `stac:` source names a STAC catalog, collection or item instead of a
 * file, and before the map is built the asset that fits the source `type:`
 * is resolved to a plain `url`. The walk, the item lookup, the asset rules
 * and the media-type map live in the `stac` on-demand chunk
 * (`chunks/stac.js`, formats/lib/stac.ts), reached through the seam
 * (formats/decoders.ts). What the chunk needs from core — one JSON fetch
 * with a size cap and a signal, URL resolution against the page, the
 * plain-language error, the caps — is handed in as one {@link StacHost}, as
 * the grid chunk is given its `GridHost` (formats/grid-host.ts). The chunk
 * imports core as types only.
 *
 * On the formats side since 2026-12-31 (ADR-002, "host interfaces
 * inverted"): the resolver declares what it needs, its hosts implement it.
 * index.ts exports `StacHost` from here and `StacLimits` from its
 * document-side copy (formats/reader.ts); the renderer's re-export shim is
 * gone (reader U6, ml-0vdf.16).
 *
 * Types only: importing this module never brings code with it.
 */

import type { FormatError, FormatFailure } from "./errors";

/** The caps a resolution runs under (R13; tests pass smaller ones). */
export interface StacLimits {
  /** JSON documents fetched in one collection walk (`child` links, breadth-first). */
  maxDocuments: number;
  /** Item documents fetched while looking for an `item:` by id. */
  maxItemFetches: number;
  /** Bytes above which a JSON document isn't read. */
  maxBytes: number;
  /** Bytes of JSON one resolution may read in all (default 32 MiB). */
  maxTotalBytes?: number | undefined;
  /**
   * Milliseconds after which a resolution gives up (the same per-source
   * notice as an unreachable host). Absent, the caller's signal alone ends
   * it.
   */
  timeoutMs?: number | undefined;
}

/** Everything the STAC chunk uses from core. */
export interface StacHost {
  /**
   * One `GET` of a JSON document, parsed: formats/http `fetchWhole` with
   * `maxBytes` as the cap, then `JSON.parse`. Rejects with the `HTTP <status>`
   * shape (`status` set), whatever `fetch` threw (a `TypeError` for CORS or
   * an unreachable host), `BodyTooLarge` (`name`, `size`), a `SyntaxError`
   * for a body that isn't JSON, or the `AbortError` when `signal` aborts.
   * The chunk fetches each absolute URL once per page and classifies every
   * rejection into a {@link FormatError}.
   */
  fetchJson(url: string, options: { signal?: AbortSignal | undefined; maxBytes?: number | undefined }): Promise<unknown>;
  /**
   * `href` made absolute: against `base` (the URL of the JSON document that
   * contains it) when given, else against the page (or, in Node, the
   * document's own base) — the memo key and the URL the source is given.
   */
  absoluteUrl(href: string, base?: string): string;
  /**
   * The plain-language error for a failure. A factory, not the class (one
   * class on the page, so `instanceof` holds); the document side words the
   * message (formats/describe-failure.ts, reader U5).
   */
  formatError(failure: FormatFailure): FormatError;
  /** The caps in force; the chunk's defaults where absent. */
  limits?: Partial<StacLimits> | undefined;
}
