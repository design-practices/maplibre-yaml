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
 * The chrome's theme as an author may ask for it (chrome design system,
 * ml-djax.7): `auto` follows the page's `prefers-color-scheme`. Internal
 * until `runtime.chrome.theme` exists in the schema (brainstorm DECISION 5).
 */
export type ChromeTheme = "auto" | "light" | "dark";

/** The mode the chrome actually draws in. */
export type ResolvedChromeTheme = "light" | "dark";

/** `auto` → the page's preference; `light`/`dark` → themselves. */
export const resolveChromeTheme = (theme: ChromeTheme, prefersDark: boolean): ResolvedChromeTheme =>
  theme === "auto" ? (prefersDark ? "dark" : "light") : theme;

/** A host that opted into the token stylesheet (packages/tokens' host selector). */
const TOKEN_HOST = ".nolli, [data-nolli]";

/**
 * Keeps a host element's `data-theme` (always) and inline `color-scheme`
 * (only on a token host) on the resolved chrome theme, following the page's
 * `prefers-color-scheme` while connected.
 *
 * @remarks
 * `light-dark()` covers colours but not images (MapLibre's icon SVGs need a
 * selector to invert), and a test can only assert against a resolved mode,
 * hence the attribute. `color-scheme` is left alone unless the page loads
 * the tokens and marks the host: forcing it would darken today's native
 * form controls and scrollbars in the chrome, which pages did not opt into.
 * An inline `color-scheme` the author set themselves is never overwritten.
 */
export class HostTheme {
  private query: MediaQueryList | undefined;
  private wroteScheme = false;
  private readonly onChange = (): void => {
    this.apply();
  };

  constructor(
    private readonly host: HTMLElement,
    private readonly theme: () => ChromeTheme
  ) {}

  connect(): void {
    const view = this.host.ownerDocument?.defaultView;
    this.query = typeof view?.matchMedia === "function" ? view.matchMedia("(prefers-color-scheme: dark)") : undefined;
    this.query?.addEventListener?.("change", this.onChange);
    this.apply();
  }

  disconnect(): void {
    this.query?.removeEventListener?.("change", this.onChange);
    this.query = undefined;
  }

  /** Resolve the theme now and apply it to the host. */
  apply(): ResolvedChromeTheme {
    const resolved = resolveChromeTheme(this.theme(), this.query?.matches ?? false);
    if (this.host.dataset.theme !== resolved) this.host.dataset.theme = resolved;
    const style = this.host.style;
    const tokenHost = this.host.matches(TOKEN_HOST);
    if (tokenHost && (this.wroteScheme || !style.colorScheme)) {
      style.colorScheme = resolved;
      this.wroteScheme = true;
    } else if (!tokenHost && this.wroteScheme) {
      style.removeProperty("color-scheme");
      this.wroteScheme = false;
    }
    return resolved;
  }
}
