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
 * legend's, the params panel's and playback's (extras chunk), the
 * notice's (messages chunk) and the loading label's (the entry,
 * ml-djax.16). Since the entry imports this module, the CDN's core chunks
 * read the entry's copy through the host link (scripts/host-link.ts) and
 * the npm build shares it by code splitting. The sheet and its text still
 * live on the realm (`Symbol.for`), not in module variables, so any second
 * copy of this module on a page (a second bundle, a chunk built before the
 * entry imported it) adds to the one sheet instead of adopting a second. The chrome corners keep
 * inline styles that read `var(--nolli-corner-gap,10px)`: this module is in
 * the CDN entry now, so moving them costs only their rules, and can come
 * with the first visible redesign of the corners (chrome-layout.ts).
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

/** The sheet's text and where it is adopted: one per realm, whichever chunk's copy of this module adds first. */
type SheetState = { css: string; added: Set<string>; sheet?: CSSStyleSheet; style?: HTMLStyleElement };
const realm = globalThis as { [key: symbol]: SheetState | undefined };
const KEY = Symbol.for("maplibre-yaml.chrome-sheet");

/**
 * Add rules to the document's chrome sheet, once: each layered, and unlayered
 * as `revert-layer`; both halves inside `@media media` when it is given.
 */
export function addChromeRules(rules: ChromeRule[], media?: string): void {
  const state = (realm[KEY] ??= { css: "", added: new Set() });
  let text =
    `@layer nolli.base{${rules.map(([s, d]) => `${s}{${d}}`).join("")}}` +
    rules.map(([s, d]) => `${s}{${d.replace(/:[^;]+/g, ":revert-layer")}}`).join("");
  if (media) text = `@media ${media}{${text}}`;
  // Each call's text once, by identity: a substring test would skip plain rules
  // already added inside an @media block.
  const fresh = !state.added.has(text);
  if (fresh) {
    state.added.add(text);
    state.css += text;
  }
  // Constructable sheets where the browser has them; jsdom (which has CSSStyleSheet but no replaceSync) gets a <style>.
  if (document.adoptedStyleSheets && "replaceSync" in CSSStyleSheet.prototype) {
    const sheet = (state.sheet ??= new CSSStyleSheet());
    if (!document.adoptedStyleSheets.includes(sheet)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    if (fresh) sheet.replaceSync(state.css);
  } else {
    if (!state.style?.isConnected) state.style = document.head.appendChild(document.createElement("style"));
    if (fresh || !state.style.textContent) state.style.textContent = state.css;
  }
}
