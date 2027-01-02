/**
 * @file The non-fatal on-map notice: "part of this map couldn't load"
 * @module @maplibre-yaml/core/components/map-notice
 *
 * @description
 * When the map renders but part of the document does not — a layer MapLibre
 * rejected, a data file that 404'd, a source name with a typo — the basemap
 * still shows and the author's layer is simply missing. The reason used to
 * reach only the console, which few people open (ml-aot.15). This small
 * dismissible panel lists those problems on the map itself, while the map
 * keeps working. `<ml-map quiet>` turns it off.
 *
 * Two readers see it: the map's author, who needs the fix (paths, folders,
 * did-you-mean), and a visitor to the published site, who only needs to
 * know part of the map is missing. So it leads with one plain line and puts
 * the author's detail in a "Details for the map's author" disclosure,
 * open while the author is developing (see `author-hints.ts`) and closed on
 * a published site, where a click still opens it.
 *
 * Two kinds of line (ml-aot.57): a *failure* (something didn't load) always
 * shows; an author *hint* (a did-you-mean, a misplaced key) is only ever
 * added while the author is developing — the element decides, via
 * `showAuthorHints`. A notice holding only hints leads with
 * {@link NOTICE_HINTS_TITLE} instead, since nothing failed.
 */

import { DEFAULT_STRINGS, defaultStrings, type Strings } from "../i18n/strings";
import { appendMessage, dismissible, NOTICE_CLASS, type NoticeKind } from "./first-line.js";
import { isLocalPage } from "./local-page.js";
import { CHROME_FONT, CHROME_RADIUS, CHROME_SHADOW, CHROME_TOKEN_FONT } from "../renderer/chrome-style.js";
import { addChromeRules, type ChromeRule } from "../renderer/chrome-sheet.js";

// The notice's class, its line kinds and its text rendering are the entry's
// (first-line.ts: the bare notice shows a missing chunk's line with no
// chunk at all); where a page is served from is the author-hints rule's.
export { appendMessage, isLocalPage, NOTICE_CLASS, type NoticeKind };

/**
 * The notice's lead line, for every reader (English; a document's `locale:`
 * overrides it as `maplibre-yaml.Notice.Title`).
 */
export const NOTICE_TITLE = DEFAULT_STRINGS["maplibre-yaml.Notice.Title"];

/**
 * The lead line of a notice that holds only author hints (nothing failed);
 * `maplibre-yaml.Notice.HintsTitle` in a document's `locale:`.
 */
export const NOTICE_HINTS_TITLE = DEFAULT_STRINGS["maplibre-yaml.Notice.HintsTitle"];

/** The disclosure's summary line (`maplibre-yaml.Notice.AuthorDetails`). */
export const NOTICE_DETAILS_SUMMARY = DEFAULT_STRINGS["maplibre-yaml.Notice.AuthorDetails"];

/** Options for {@link MapNotice}. */
export interface MapNoticeOptions {
  /** Start with the author's details open (default: on a local page). */
  openDetails?: boolean;
  /** The document's UI strings (`maplibre-yaml.Notice.*`); English by default. */
  strings?: Strings;
}

/** More than this many items collapse into "and N more". */
const MAX_ITEMS = 6;

/**
 * The root's rules key on its part as well as the class: the entry's bare
 * notice (first-line.ts) wears the class too, with no parts, and keeps its
 * own inline look even when this sheet is in the document.
 */
const ROOT = `.${NOTICE_CLASS}:where([data-part=root])`;
const PART = `.${NOTICE_CLASS}-`;

/**
 * The notice's box and parts (ml-djax.12), in the chrome sheet
 * (renderer/chrome-sheet.ts) rather than inline, as the legend's, the params
 * panel's and playback's are: the declarations the inline styles carried, so
 * a page without the token stylesheet computes what it did. Every rule is one
 * class in specificity (qualifiers in `:where()`). The anatomy (brainstorm
 * §4a) is on the elements: `data-part` root, title, details, summary, list,
 * item, more and dismiss, and `data-kind` on the root (`failure` once any
 * line failed, else `hint`). The "and N more" line had no inline style and
 * gets no rule. Left inline: the placement the notice computes
 * (`--ml-notice-*`, place()) and the code spans and links inside a line,
 * which the entry draws for both notices (`appendMessage`).
 */
const NOTICE_RULES: ChromeRule[] = [
  [
    ROOT,
    // A host can move the notice clear of its own chrome (a story's pinned
    // legend on a phone, ml-aot.108) through --ml-map-notice-*; else the
    // notice's own placement clear of the top corners (place()). z-index:
    // above the chrome corners (1), level with MapLibre's controls (2, which
    // it keeps clear of), below popups (3): a popup the reader opened is never
    // covered by it (UI review W5). A status message keeps its amber; the
    // chrome's radius, ring and type (ui-review L6).
    "position:absolute;top:var(--ml-map-notice-top,var(--ml-notice-top,10px));" +
      "left:var(--ml-map-notice-left,var(--ml-notice-left,50%));" +
      "transform:var(--ml-map-notice-transform,translateX(-50%));z-index:2;box-sizing:border-box;width:max-content;" +
      "max-width:var(--ml-map-notice-max-width,var(--ml-notice-max-width,min(480px,calc(100% - 20px))));" +
      "max-height:45%;overflow:auto;padding:8px 32px 8px 12px;background:#fffbeb;color:#78350f;border:1px solid #f59e0b;" +
      `border-radius:${CHROME_RADIUS};box-shadow:${CHROME_SHADOW};font:${CHROME_FONT};text-align:left;overflow-wrap:anywhere`,
  ],
  // On a token host: the type tokens, as the other panels take them; the amber stays.
  [`:where(.nolli,[data-nolli]) ${ROOT}`, CHROME_TOKEN_FONT],
  [`${PART}title`, "display:block;margin-bottom:2px"],
  [`${PART}details`, "font-size:12px;line-height:1.4"],
  [`${PART}summary`, "cursor:pointer;opacity:0.85"],
  [`${PART}list`, "margin:2px 0 0;padding-left:18px"],
  [`${PART}list>:where([data-part=item])`, "margin:2px 0"],
  [
    `${PART}dismiss`,
    "position:absolute;top:4px;right:4px;width:24px;height:24px;border:0;border-radius:4px;" +
      "background:transparent;color:inherit;font:18px/1 system-ui,sans-serif;cursor:pointer",
  ],
];

/** A finger needs a 44 px close target (WCAG 2.5.5); a mouse keeps 24 px. */
const NOTICE_COARSE_RULES: ChromeRule[] = [
  [ROOT, "padding-right:44px"],
  [`${PART}dismiss`, "top:0;right:0;width:44px;height:44px"],
];

/**
 * A dismissible list of non-fatal document problems, shown over the map.
 *
 * @remarks
 * Created lazily on the first problem, inside the map container (which
 * MapLibre positions), top-centre where no control or corner chrome sits.
 * Identical messages are listed once. `role="status"`, so assistive tech
 * announces it politely without stealing focus.
 */
export class MapNotice {
  private root: HTMLElement | null = null;
  private list: HTMLUListElement | null = null;
  private more: HTMLLIElement | null = null;
  private title: HTMLElement | null = null;
  private readonly seen = new Set<string>();
  private hidden = 0;
  private failures = 0;

  /**
   * @param host - where the panel mounts (the map container)
   * @param options - see {@link MapNoticeOptions}
   */
  constructor(
    private readonly host: HTMLElement,
    private readonly options: MapNoticeOptions = {}
  ) {}

  private get t(): Strings {
    return this.options.strings ?? defaultStrings;
  }

  /** Number of distinct problems reported so far. */
  get size(): number {
    return this.seen.size;
  }

  /** Number of distinct failures (not hints) reported so far. */
  get failureCount(): number {
    return this.failures;
  }

  /**
   * Add one line (a no-op for a message already listed).
   *
   * @param kind - `"failure"` (default) or `"hint"`. The caller has already
   *   decided a hint may show; the notice only words its lead line by kind.
   */
  add(message: string, kind: NoticeKind = "failure"): void {
    if (this.seen.has(message)) return;
    this.seen.add(message);
    if (kind === "failure") this.failures += 1;
    const doc = this.host.ownerDocument;
    if (!this.root || !this.list) this.mount(doc);
    if (!this.root || !this.list) return;
    // On every line, as the legend does on every draw: a page that reassigned
    // document.adoptedStyleSheets since gets the sheet back.
    addChromeRules(NOTICE_RULES);
    addChromeRules(NOTICE_COARSE_RULES, "(pointer:coarse)");
    if (!this.root.isConnected) this.host.appendChild(this.root);
    this.watch();
    // The kind and the lead line both turn on whether anything failed.
    const failing = this.failures > 0;
    this.root.dataset["kind"] = failing ? "failure" : "hint";
    if (this.title) {
      this.title.textContent = this.t(failing ? "maplibre-yaml.Notice.Title" : "maplibre-yaml.Notice.HintsTitle");
    }

    if (this.seen.size > MAX_ITEMS) {
      this.hidden += 1;
      if (!this.more) {
        this.more = doc.createElement("li");
        this.more.dataset["part"] = "more";
        this.list.appendChild(this.more);
      }
      this.more.textContent = this.t("maplibre-yaml.Notice.More", { count: this.hidden });
      return;
    }
    const item = doc.createElement("li");
    item.dataset["part"] = "item";
    appendMessage(doc, item, message);
    if (this.more) this.list.insertBefore(item, this.more);
    else this.list.appendChild(item);
  }

  /**
   * Move the panel clear of the occupied top corners (UI review L5): the
   * map's chrome (legend, params panel, slots) and MapLibre's own controls.
   * Centred where the centred band clears both; else centred in the room
   * between them, when that holds a readable line; else (a phone) below
   * the taller corner. Set as the panel's own `--ml-notice-*` properties,
   * which a host's `--ml-map-notice-*` (a story's legend, ml-aot.108)
   * still overrides. Re-run when the map or a corner changes size.
   */
  private place(): void {
    const root = this.root;
    if (!root?.isConnected) return;
    const host = this.host.getBoundingClientRect();
    if (host.width === 0) return;
    // Each top corner's occupied box, relative to the host: [left, right, bottom].
    const extent = (side: "left" | "right") => {
      let near = side === "left" ? 0 : host.width;
      let bottom = 0;
      for (const corner of this.host.querySelectorAll<HTMLElement>(
        `.maplibregl-ctrl-top-${side}, .ml-map-chrome-top-${side}`
      )) {
        this.resize?.observe(corner);
        for (const piece of Array.from(corner.children)) {
          const r = piece.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          near = side === "left" ? Math.max(near, r.right - host.left) : Math.min(near, r.left - host.left);
          bottom = Math.max(bottom, r.bottom - host.top);
        }
      }
      return { near, bottom };
    };
    const left = extent("left");
    const right = extent("right");
    const band = Math.min(480, host.width - 20);
    // The chrome's one spacing, 10 px (ui-review L9).
    const gapLeft = left.near + 10;
    const gapRight = right.near - 10;
    const style = root.style;
    for (const p of ["top", "left", "max-width"]) style.removeProperty(`--ml-notice-${p}`);
    if (gapLeft <= (host.width - band) / 2 && gapRight >= (host.width + band) / 2) return;
    if (gapRight - gapLeft >= 240) {
      style.setProperty("--ml-notice-left", `${(gapLeft + gapRight) / 2}px`);
      style.setProperty("--ml-notice-max-width", `${Math.min(480, gapRight - gapLeft)}px`);
    } else {
      style.setProperty("--ml-notice-top", `${Math.ceil(Math.max(left.bottom, right.bottom)) + 10}px`);
    }
  }

  private resize: ResizeObserver | undefined;
  private mutations: MutationObserver | undefined;

  /**
   * Place the panel now, and again whenever the map or a top corner changes
   * size or a chrome corner appears. Not in a story: its pinned legend
   * places the notice through `--ml-map-notice-*` (ml-aot.108).
   */
  private watch(): void {
    if (this.host.closest("ml-scrollytelling")) return;
    if (!this.resize && typeof ResizeObserver !== "undefined") {
      this.resize = new ResizeObserver(() => this.place());
      this.resize.observe(this.host);
    }
    if (!this.mutations && typeof MutationObserver !== "undefined") {
      this.mutations = new MutationObserver(() => this.place());
      this.mutations.observe(this.host, { childList: true });
    }
    this.place();
  }

  /** Remove the panel and forget every message. */
  clear(): void {
    this.resize?.disconnect();
    this.mutations?.disconnect();
    this.resize = this.mutations = undefined;
    this.root?.remove();
    this.root = null;
    this.list = null;
    this.more = null;
    this.title = null;
    this.seen.clear();
    this.hidden = 0;
    this.failures = 0;
  }

  private mount(doc: Document): void {
    /** An element of the notice: its tag, its class (`ml-map-notice-<part>`) and `data-part`. */
    const part = <K extends keyof HTMLElementTagNameMap>(tag: K, name: string): HTMLElementTagNameMap[K] => {
      const el = doc.createElement(tag);
      el.className = `${NOTICE_CLASS}-${name}`;
      el.dataset["part"] = name;
      return el;
    };
    const root = doc.createElement("div");
    root.className = NOTICE_CLASS;
    root.dataset["part"] = "root";
    root.setAttribute("role", "status");
    root.setAttribute("aria-live", "polite");

    const title = part("strong", "title");
    title.textContent = this.t("maplibre-yaml.Notice.Title");

    // The author's fix, one click away for a visitor (see the file header).
    const details = part("details", "details");
    details.open = this.options.openDetails ?? isLocalPage(doc);
    const summary = part("summary", "summary");
    summary.textContent = this.t("maplibre-yaml.Notice.AuthorDetails");
    const list = part("ul", "list");
    details.append(summary, list);

    const close = part("button", "dismiss");
    close.type = "button";
    close.textContent = "×";
    close.setAttribute("aria-label", this.t("maplibre-yaml.Notice.Dismiss"));
    close.title = this.t("maplibre-yaml.Notice.Dismiss");
    // Dismissing hides what is listed; a NEW problem brings the panel back.
    dismissible(root, close, this.host);

    root.append(title, details, close);
    this.root = root;
    this.title = title;
    this.list = list;
  }
}
