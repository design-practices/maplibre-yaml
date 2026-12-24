/**
 * @file React JSX typings for `<ml-map>`
 * @module @maplibre-yaml/core/react
 *
 * @description
 * Teaches React's JSX types about the `<ml-map>` custom element. Types only:
 * the compiled module is empty, so importing it costs nothing at runtime and
 * it never pulls in `react` (non-React consumers never resolve it at all,
 * because they never import this entry).
 *
 * Reference it once in your project, for example in `src/vite-env.d.ts`:
 *
 * ```ts
 * /// <reference types="@maplibre-yaml/core/react" />
 * ```
 *
 * or as an import in any module (`import "@maplibre-yaml/core/react";`).
 *
 * ## What it types
 *
 * - `src` — URL of a YAML, JSON or TOML document.
 * - `base` — where site paths start on a subpath deployment (`"/my-repo/"`).
 * - `camera` — who owns the camera across document updates: `"document"`
 *   (the default) or `"host"` (updates never move it).
 * - `trust` — the page trusts the document (its `click.emit` / `hover.emit`
 *   fire as `ml-map:emit`); a boolean attribute.
 * - `allow-html` — the document's `!html` popup values render as markup; a
 *   boolean attribute, apart from `trust`.
 * - `allowed-origins` — the origins the document's URLs may point at,
 *   space-separated (`"https://tiles.example.com https://data.example.org"`).
 * - `config` — on React 19 a `MapBlock` object or document text (React 19
 *   sets it as a property); on React 18 document text only, because React 18
 *   sets unknown props on custom elements as attributes and an object would
 *   arrive as `"[object Object]"`. The text can be YAML, JSON or TOML; the
 *   same string on a re-render reads nothing.
 * - `ref` — `useRef<MLMap>(null)`, so `ref.current.mapReady()` is typed.
 * - `onml-map:*` event props (React 19 only; React 18 ignores them), each
 *   typed with its `CustomEvent` detail from {@link MLMapEventMap} — the
 *   live-document ones included: `onml-map:update-applied`,
 *   `onml-map:update-rejected` and `onml-map:state-change`, `onml-map:emit`
 *   (a trusted document's `click.emit` / `hover.emit`), and
 *   `onml-map:source-loaded` (a `type: grid` source's field is in; read it
 *   with `ref.current.getGrid(sourceId)`).
 * - `children` — slot children (`<div slot="top-right">`) and an inline
 *   `<script type="text/yaml">` (or `application/yaml`, `application/json`,
 *   `application/toml`),
 *   through the standard HTML attributes.
 *
 * Works with `@types/react` 18 and 19. The React major is detected from the
 * types themselves: `@types/react` 19 is the first to export `use`.
 */

import type { DetailedHTMLProps, HTMLAttributes } from "react";
import type * as ReactTypes from "react";
import type { MLMap, MLMapEventMap } from "./components/ml-map.js";
import type { MapBlock } from "./parser/yaml-parser.js";

export type { MLMap, MLMapEventMap } from "./components/ml-map.js";

/**
 * `true` when the installed `@types/react` describes React 19 or later.
 * React 19 is the first major whose types export `use`; it is also the first
 * that sets custom-element props as properties and binds `on*` props to
 * custom events, which is what the props below depend on.
 */
export type IsReact19Types = "use" extends keyof typeof ReactTypes
  ? true
  : false;

/**
 * React 19 event props: `onml-map:load`, `onml-map:layer-click`, and so on,
 * one per {@link MLMapEventMap} entry, each receiving its typed
 * `CustomEvent`.
 */
export type MLMapEventProps = {
  [K in keyof MLMapEventMap as `on${K}`]?: (event: MLMapEventMap[K]) => void;
};

/** The props `<ml-map>` accepts in JSX, for the installed React major. */
export type MLMapProps = DetailedHTMLProps<HTMLAttributes<MLMap>, MLMap> & {
  /** URL of a YAML, JSON or TOML map document, fetched when the element connects. */
  src?: string;
  /**
   * The map document. React 19: a `MapBlock` object (keep its identity
   * stable, or pass text) or document text. React 18: document text only
   * (`JSON.stringify(config)`, or YAML or TOML text). Text in any of the
   * three formats is read with line and column positions.
   */
  config?: IsReact19Types extends true ? MapBlock | string : string;
  /**
   * Keep non-fatal notices ("part of this map couldn't load", the zero-height
   * hint) off the page. A boolean attribute: present means quiet, whatever
   * its value. React 19 sets the `quiet` property; on React 18, `quiet=""`
   * is the reliable spelling.
   */
  quiet?: boolean | "";
  /**
   * Show author hints (did-you-mean suggestions, misplaced keys, swapped
   * coordinates) on the page wherever it is served. Without it they show
   * only while developing (localhost, `vite` dev); failures always show.
   * A boolean attribute, like `quiet` (on React 18, `debug=""`).
   */
  debug?: boolean | "";
  /**
   * Where the site paths in the document start, for a site deployed under a
   * subpath (`"/my-repo/"` on a GitHub Pages project site). Vite exposes it
   * as `import.meta.env.BASE_URL`.
   */
  base?: string;
  /**
   * Who owns the camera when the document changes (live documents, 0.10).
   * `"document"` (the default): a changed `center`/`zoom`/`bearing`/`pitch`
   * eases the map there and an added `fitTo` frames once. `"host"`: an
   * update never moves the camera, for a viewport that is per-user.
   */
  camera?: "document" | "host";
  /**
   * The page trusts the document: its `click.emit` / `hover.emit` fire as
   * `ml-map:emit` events. Set it only for documents your own site authors.
   * A boolean attribute, like `quiet` (on React 18, `trust=""`). Changing
   * it rebuilds the map. It does not render `!html` (`allow-html` does).
   */
  trust?: boolean | "";
  /**
   * The document's `!html` popup values render as markup, which can run
   * script on the page: set it only for documents your own site authors.
   * A boolean attribute, apart from `trust`. Changing it rebuilds the map.
   */
  "allow-html"?: boolean | "";
  /**
   * The origins the document's URLs (sources, basemap, images, marker icons)
   * may point at, space-separated: `"https://tiles.example.com
   * https://data.example.org"`. The page's own origin is always allowed; a
   * URL elsewhere is refused before it is requested. Changing it rebuilds
   * the map.
   */
  "allowed-origins"?: string;
} &(IsReact19Types extends true ? MLMapEventProps : unknown);

declare module "react" {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- augmenting React's JSX namespace requires namespace syntax
  namespace JSX {
    interface IntrinsicElements {
      "ml-map": MLMapProps;
    }
  }
}
