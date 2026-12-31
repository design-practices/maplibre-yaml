/**
 * @file A server-safe base class for the custom elements
 * @module @maplibre-yaml/core/components
 *
 * @description
 * `class X extends HTMLElement` evaluates `HTMLElement` when the module
 * loads, so a plain `extends HTMLElement` throws `ReferenceError:
 * HTMLElement is not defined` the moment a server (Node SSR: Next.js,
 * SvelteKit, Nuxt, Astro frontmatter) imports `@maplibre-yaml/core/register`
 * or `/components` — before any `typeof window` guard can run.
 *
 * The elements extend this instead. In a browser (and in jsdom) it IS
 * `HTMLElement`, so nothing changes there; on a server it is an empty class,
 * so the module evaluates and the element class exists, but it is never
 * defined as a custom element — registration stays browser-gated
 * (`registerMLMap()`, `registerMLScrollytelling()`).
 */
export const BaseElement: typeof HTMLElement =
  (globalThis as { HTMLElement?: typeof HTMLElement }).HTMLElement ??
  (class {} as unknown as typeof HTMLElement);

/**
 * The chrome's theme as an author may force it (chrome design system,
 * ml-djax.7); unset follows the page's `prefers-color-scheme`. Internal
 * until `runtime.chrome.theme` exists in the schema (DECISION 5).
 */
export type ChromeTheme = "light" | "dark";

/** A host element that may carry the internal theme hook. */
type ThemeHost = HTMLElement & { chromeTheme?: ChromeTheme };

/** `prefers-color-scheme: dark`, queried once for every host. */
let darkQuery: MediaQueryList | undefined;

/**
 * Resolve a host's chrome theme to `data-theme="light|dark"`.
 * `light-dark()` covers colours but not images (MapLibre's icons need a
 * selector to invert), and a test can only assert against a resolved mode,
 * hence the attribute. `color-scheme` follows from it in the token
 * stylesheet (`@maplibre-yaml/tokens`: `[data-theme]` on a `.nolli` /
 * `[data-nolli]` host), so only pages that load the tokens see it: setting
 * it here would darken today's native form controls and scrollbars in the
 * chrome for pages that did not opt in.
 */
export function applyTheme(host: ThemeHost): void {
  host.dataset.theme = host.chromeTheme || (darkQuery?.matches ? "dark" : "light");
}

/**
 * On connect: apply the theme, and on the first call install the one
 * listener that re-applies it to every map and story when the page's
 * colour scheme changes (no per-element listener, nothing to remove).
 */
export function watchTheme(host: ThemeHost): void {
  if (!darkQuery) {
    // Optional call: jsdom (and some test setups) have no usable matchMedia.
    darkQuery = self.matchMedia?.("(prefers-color-scheme: dark)");
    darkQuery?.addEventListener("change", () => document.querySelectorAll<ThemeHost>("ml-map,ml-scrollytelling").forEach(applyTheme));
  }
  applyTheme(host);
}
