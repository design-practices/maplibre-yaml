/**
 * @file A quiet "Loading map…" while a slow map starts (ml-aot.121)
 * @module @maplibre-yaml/core/components/loading-indicator
 *
 * @description
 * On a slow connection a map takes seconds between the element appearing
 * and its basemap drawing: the scripts, the style and the first tiles all
 * arrive over the network, and until then the box is blank. This says the
 * map is coming:
 *
 * - `aria-busy="true"` on the element from the moment it starts, so a
 *   screen reader knows the region is still loading;
 * - after {@link LOADING_DELAY_MS}, and only if the map hasn't drawn by then,
 *   a small muted "Loading map…" in the middle of the box (`role="status"`),
 *   translatable as `maplibre-yaml.Loading` — a fast map never shows it;
 * - both go away when the basemap first draws, or when the map can't load
 *   (an error card takes the box).
 *
 * It is not a notice: `quiet` (which hides the notice of problems) leaves it
 * alone. A host with its own loading UI hides it with CSS:
 * `ml-map .ml-map-loading { display: none; }`.
 *
 * Its look is in the chrome sheet (renderer/chrome-sheet.ts, ml-djax.16), as
 * the legend's, the panels' and the notice's are, so a rule one step more
 * specific restyles it. It is the one piece of chrome the entry draws itself
 * (the others are in on-demand chunks), so the sheet module joins the entry,
 * and the chunks that draw the rest read the entry's copy (the host link).
 */

import { addChromeRules, type ChromeRule } from "../renderer/chrome-sheet.js";

/** Class of the "Loading map…" element. */
export const LOADING_CLASS = "ml-map-loading";

/**
 * The label's look: the declarations its inline style carried, so a page
 * without the token stylesheet computes what it did. One element, so one
 * part (`data-part="root"`): brainstorm §4a's `bar` and `label` parts and
 * its `indeterminate`/`done` states are not built (it is always
 * indeterminate, and removed when done). On a token host it takes the muted
 * text, the surface and the font; its 13 px size stays (not on the token
 * scale; the layout direction, ml-djax.15, owns sizes).
 */
const LOADING_RULES: ChromeRule[] = [
  [
    `.${LOADING_CLASS}`,
    // Centred over the map, above the chrome corners (1), the notice and
    // MapLibre's controls (2) and popups (3); never in the pointer's way.
    "position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);z-index:4;padding:4px 10px;" +
      "border-radius:999px;background:rgba(255,255,255,0.85);color:#4b5563;" +
      "font:13px/1.4 system-ui,-apple-system,sans-serif;pointer-events:none;white-space:nowrap",
  ],
  [
    `:where(.nolli,[data-nolli]) .${LOADING_CLASS}`,
    "color:var(--nolli-text-muted,#4b5563);background:var(--nolli-surface,rgba(255,255,255,0.85));" +
      "font-family:var(--nolli-font,system-ui,-apple-system,sans-serif)",
  ],
];

/** How long a map may take before "Loading map…" appears. */
export const LOADING_DELAY_MS = 1000;

/** Shows and removes the loading state of one `<ml-map>`. */
export class LoadingIndicator {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private element: HTMLElement | null = null;
  private active = false;

  /**
   * @param host - The `<ml-map>` element (gets `aria-busy`).
   * @param container - Where the label goes (the map's own container).
   * @param label - The label text, read when it is shown (the document's
   *   `locale:` may have arrived by then).
   */
  constructor(
    private readonly host: HTMLElement,
    private readonly container: () => HTMLElement | null,
    private readonly label: () => string
  ) {}

  /** Start (or keep) the loading state. */
  start(delayMs: number = LOADING_DELAY_MS): void {
    if (this.active) return;
    this.active = true;
    this.host.setAttribute("aria-busy", "true");
    this.timer = setTimeout(() => this.show(), delayMs);
  }

  /** End the loading state: the map drew, or it can't. */
  stop(): void {
    if (!this.active) return;
    this.active = false;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.host.removeAttribute("aria-busy");
    this.element?.remove();
    this.element = null;
  }

  private show(): void {
    const container = this.container();
    if (!this.active || !container) return;
    const doc = container.ownerDocument;
    const el = doc.createElement("div");
    el.className = LOADING_CLASS;
    el.dataset["part"] = "root";
    el.setAttribute("role", "status");
    el.textContent = this.label();
    // On every show, as the legend does on every draw: a page that reassigned
    // document.adoptedStyleSheets since gets the sheet back.
    addChromeRules(LOADING_RULES);
    container.appendChild(el);
    this.element = el;
  }
}
