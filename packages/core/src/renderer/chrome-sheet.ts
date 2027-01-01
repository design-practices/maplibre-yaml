/**
 * @file The chrome's one stylesheet per document (ml-djax.5)
 * @module @maplibre-yaml/core/renderer/chrome-sheet
 *
 * @description
 * The chrome used to carry its box as inline `style=""`, which outranks
 * every stylesheet, so nothing could restyle it short of `!important`. It
 * now lives in one stylesheet per document, adopted once
 * (`document.adoptedStyleSheets`, or a `<style>` where constructable sheets
 * are missing, as in jsdom) and created on the first rules added: the
 * legend's, the params panel's and playback's (extras chunk). The chrome corners keep inline
 * styles that read `var(--nolli-corner-gap,10px)`: moving them here costs
 * the CDN entry about 300 B gzip, and can come with the first visible
 * redesign of the corners (chrome-layout.ts).
 *
 * Each rule is added twice (brainstorm §4c, spike §11):
 * - its declarations in `@layer nolli.base`, with today's values, so a page
 *   without the token stylesheet computes exactly what the inline styles
 *   did; token values come in separate rules under a `.nolli` /
 *   `[data-nolli]` host. The sub-layer, not bare `nolli`: a layer's own
 *   declarations outrank its sub-layers, so rules in `nolli` itself would
 *   beat a theme in `nolli.theme` (the spike's layer order:
 *   `nolli.reset, nolli.base, nolli.theme`).
 * - the same properties set to `revert-layer`, unlayered. A layered rule
 *   loses to any unlayered page rule, so without this a page's `details {}`
 *   or `div {}` would now reach what inline styles shielded. It names only
 *   the properties that were inline, not `all`: page rules on any other
 *   property (a border on `.maplibre-legend`, say) keep applying, as they
 *   always did. An author rule one compound stronger
 *   (`.page .maplibre-legend`) now overrides the chrome, which inline
 *   styles never allowed.
 *
 * Needs cascade layers and `revert-layer` (Chrome 99, Firefox 97, Safari
 * 16.4); an older engine drops both halves and draws the legend bare.
 * Adoption is checked on every call, so a page that later reassigns
 * `document.adoptedStyleSheets` (or empties `<head>`) gets the sheet back
 * with the next legend drawn.
 *
 * Internal; not a theming API (the token stylesheet is).
 */

/**
 * A rule: a selector and its declarations (`prop:value;…`). A value may
 * hold `:` (`url(http://…)`) but not `;`: the revert half is derived by
 * replacing each `:`-to-`;` run, so a `;` inside a value would split it.
 */
export type ChromeRule = [selector: string, declarations: string];

let css = "";
let sheet: CSSStyleSheet | undefined;
let style: HTMLStyleElement | undefined;

/** Add rules to the document's chrome sheet, once: each layered, and unlayered as `revert-layer`. */
export function addChromeRules(rules: ChromeRule[]): void {
  const text =
    `@layer nolli.base{${rules.map(([s, d]) => `${s}{${d}}`).join("")}}` +
    rules.map(([s, d]) => `${s}{${d.replace(/:[^;]+/g, ":revert-layer")}}`).join("");
  const fresh = !css.includes(text);
  if (fresh) css += text;
  // Constructable sheets where the browser has them; jsdom (which has CSSStyleSheet but no replaceSync) gets a <style>.
  if (document.adoptedStyleSheets && "replaceSync" in CSSStyleSheet.prototype) {
    sheet ??= new CSSStyleSheet();
    if (!document.adoptedStyleSheets.includes(sheet)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    if (fresh) sheet.replaceSync(css);
  } else {
    if (!style?.isConnected) style = document.head.appendChild(document.createElement("style"));
    if (fresh || !style.textContent) style.textContent = css;
  }
}
