/**
 * @file One look for the library's own map chrome (ui-review L6)
 * @module @maplibre-yaml/core/renderer/chrome-style
 *
 * @description
 * The legend, the params panel, playback, the Google attribution block and
 * the notice each wrote their own box (padding 8/12 vs 10/12 vs 6/8, three
 * backgrounds, radii 4/6/8, two shadows, fonts 12/13/14). They share these
 * values instead, which follow MapLibre's own control group (its 4px radius
 * and 2px ring), so the map's chrome and MapLibre's controls read as one set.
 *
 * Internal; nothing here is a theming API (see ml-8dmi). The legend's, the
 * params panel's and playback's box is the same declarations in the chrome
 * sheet (chrome-sheet.ts, ml-djax.5, .9 and .10), with CHROME_TOKENS after
 * it; the notice's keeps its amber and takes the radius, ring and type
 * (map-notice.ts, ml-djax.12). Imported only by on-demand chunks, so the CDN entry carries none. The story legend's
 * stylesheet (scrollytelling/styles.ts) writes the same values as CSS.
 */

import type { ChromeRule } from "./chrome-sheet";

/** MapLibre's `.maplibregl-ctrl-group` ring. */
export const CHROME_SHADOW = "0 0 0 2px rgba(0,0,0,0.1)";
export const CHROME_RADIUS = "4px";
export const CHROME_FONT = "12px/1.5 system-ui,sans-serif";

/** A chrome panel's box: background, radius, ring, padding, type. */
export const CHROME_BOX =
  `background:rgba(255,255,255,0.95);border-radius:${CHROME_RADIUS};box-shadow:${CHROME_SHADOW};` +
  `padding:8px 12px;font:${CHROME_FONT};color:#333;box-sizing:border-box;`;

/**
 * The box's surface, text and type as tokens, for a chrome-sheet rule after
 * CHROME_BOX's declarations (ml-djax.5, .9). The tokens exist only under a
 * token host (nolli.css scopes them to `.nolli` / `[data-nolli]`) and each
 * fallback is the box's own value, so elsewhere they compute what it did.
 */
export const CHROME_TOKENS =
  "font:12px/var(--nolli-type-leading-s,18px) var(--nolli-font,system-ui,sans-serif);" +
  "color:var(--nolli-text,#333);background:var(--nolli-surface,rgba(255,255,255,0.95))";

/** CHROME_TOKENS' type alone, for a box that keeps its own colours (the notice's amber, ml-djax.12). */
export const CHROME_TOKEN_FONT = CHROME_TOKENS.slice(0, CHROME_TOKENS.indexOf(";"));

/**
 * The box of the params panel and of playback, on the class both wear
 * (ml-djax.9, .10): CHROME_BOX, and on a token host CHROME_TOKENS. The
 * panel's min-width is its own rule (params-builder.ts).
 */
export const CHROME_PARAMS_BOX: ChromeRule[] = [
  [".ml-map-params", CHROME_BOX],
  [":where(.nolli,[data-nolli]) .ml-map-params", CHROME_TOKENS],
];

/**
 * A disclosure's chevron (the map legend's summary, as the story legend's
 * toggle draws it in CSS): down when closed, up when open.
 */
export const CHEVRON_STYLE =
  "display:inline-block;flex:none;width:6px;height:6px;border-right:2px solid;border-bottom:2px solid;" +
  "transform:rotate(225deg) translate(-1px,-1px);";
