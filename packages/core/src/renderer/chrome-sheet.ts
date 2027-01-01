/**
 * @file The chrome's one stylesheet per document (ml-djax.5)
 * @module @maplibre-yaml/core/renderer/chrome-sheet
 *
 * @description
 * The chrome used to carry its box as inline `style=""`, which outranks
 * every stylesheet, so nothing could restyle it short of `!important`. It
 * now lives in one stylesheet per document, adopted once
 * (`document.adoptedStyleSheets`, or a `<style>` where constructable sheets
 * are missing, as in jsdom) and created on the first rules added. Today
 * only the legend adds any (extras chunk). The chrome corners keep inline
 * styles that read `var(--nolli-corner-gap,10px)`: moving them here costs
 * the CDN entry about 300 B gzip, and can come with the first visible
 * redesign of the corners (chrome-layout.ts).
 *
 * Each rule is added twice (brainstorm §4c, spike §11):
 * - its declarations in `@layer nolli`, with today's values, so a page
 *   without the token stylesheet computes exactly what the inline styles
 *   did; token values come in separate rules under a `.nolli` /
 *   `[data-nolli]` host;
 * - the same properties set to `revert-layer`, unlayered. A layered rule
 *   loses to any unlayered page rule, so without this a page's `details {}`
 *   or `div {}` would now reach what inline styles shielded. It names only
 *   the properties that were inline, not `all`: page rules on any other
 *   property (a border on `.maplibre-legend`, say) keep applying, as they
 *   always did. An author rule one compound stronger
 *   (`.page .maplibre-legend`) now overrides the chrome, which inline
 *   styles never allowed.
 *
 * Internal; not a theming API (the token stylesheet is).
 */

/** A rule: a selector and its declarations (`prop:value;…`, no `:` inside values). */
export type ChromeRule = [selector: string, declarations: string];

let css = "";
let sheet: CSSStyleSheet | undefined;
let style: HTMLStyleElement | undefined;

/** Add rules to the document's chrome sheet, once: each layered, and unlayered as `revert-layer`. */
export function addChromeRules(rules: ChromeRule[]): void {
  const text =
    `@layer nolli{${rules.map(([s, d]) => `${s}{${d}}`).join("")}}` +
    rules.map(([s, d]) => `${s}{${d.replace(/:[^;]+/g, ":revert-layer")}}`).join("");
  if (css.includes(text)) return;
  css += text;
  // Constructable sheets where the browser has them; jsdom (which has CSSStyleSheet but no replaceSync) gets a <style>.
  if (document.adoptedStyleSheets && "replaceSync" in CSSStyleSheet.prototype) {
    if (!sheet) document.adoptedStyleSheets = [...document.adoptedStyleSheets, (sheet = new CSSStyleSheet())];
    sheet.replaceSync(css);
  } else {
    (style ??= document.head.appendChild(document.createElement("style"))).textContent = css;
  }
}
