/**
 * @file What the page shows when nothing else can load: the first-line messages (ml-7qa.5 U4)
 * @module @maplibre-yaml/core/components/first-line
 *
 * @description
 * The message catalogue, the error card's markup and the notice are a
 * core-code chunk (`chunks/messages.js`, components/messages.ts), loaded on
 * the first problem a page has. What must read without it stays in the
 * entry, because an offline page, a `file://` page or a self-hosted copy
 * without its `chunks/` folder is exactly when that chunk can't load:
 *
 * - the `file://` page hint and the worker card that gives it;
 * - a `src` that didn't load: the network failure's card, and a bare card
 *   for an HTTP error or a web page when the catalogue isn't there;
 * - the chunk-failure text (with the cards in chunk-cards.ts and the reader
 *   notices in formats/describe-failure.ts);
 * - a bare card and a bare notice, to show any of it with no chunk at all.
 *
 * Messages may mark names with backticks (`` `cities` ``); the notice renders
 * those as code ({@link appendMessage}).
 */

import type { ParseError } from "../parser/yaml-parser.js";
import { displayPath } from "../parser/validation-utils.js";
import { DEFAULT_STRINGS, defaultStrings, type Strings } from "../i18n/strings.js";
import { CHUNK_HINT } from "../formats/describe-failure.js";

/** Class on the card element; `<ml-map>` removes elements carrying it. */
export const ERROR_CARD_CLASS = "ml-map-error";

/** What the error card shows: a title, the errors, and how to fix them. */
export interface ErrorCardContent {
  title: string;
  errors: ParseError[];
  /** One short paragraph: what to do next. */
  hint?: string;
}

/** Whether `doc` was opened straight from disk (`file://`). */
export function isFilePage(doc: Document | undefined): boolean {
  try {
    return doc?.location?.protocol === "file:";
  } catch {
    return false;
  }
}

/** The fix for a page opened from disk (English; see the string table). */
export const FILE_PAGE_HINT: string = DEFAULT_STRINGS["maplibre-yaml.ErrorCard.LocalServerHint"];

/** `url` resolved against `base` (the page), or `url` itself if it will not parse. */
export function resolveUrl(url: string, base: string | undefined): string {
  try {
    return base ? new URL(url, base).href : new URL(url).href;
  } catch {
    return url;
  }
}

/**
 * Whether a fetched `src` body is a web page rather than YAML — what a dev
 * server or host with an SPA fallback returns (status 200) for a path that
 * does not exist.
 */
export function looksLikeHtml(body: string, contentType: string | null): boolean {
  const start = body.trimStart().slice(0, 64).toLowerCase();
  if (start.startsWith("<!doctype html") || start.startsWith("<html")) return true;
  return start.startsWith("<") && /text\/html/i.test(contentType ?? "");
}

/** `fetch(src)` itself threw (no HTTP response at all). */
export function srcFetchFailedCard(
  src: string,
  resolved: string,
  error: unknown,
  filePage: boolean
): ErrorCardContent {
  if (filePage) {
    return {
      title: "Open this page through a local web server",
      errors: [
        {
          path: "",
          message:
            `This page was opened from a file (file://), and browsers block it from ` +
            `loading "${src}" that way.`,
        },
      ],
      hint: FILE_PAGE_HINT,
    };
  }
  return {
    ...srcBareCard(src, resolved, error instanceof Error ? error.message : String(error)),
    hint:
      "The request didn't complete. Check the address and that the server is " +
      "running. A file on another site must allow cross-origin requests (CORS).",
  };
}


/**
 * A `src` that answered, but not with the document, worded without the
 * catalogue (an HTTP error, a web page): what the card says when
 * `chunks/messages.js` couldn't load either.
 */
export function srcBareCard(src: string, resolved: string, reason: string): ErrorCardContent {
  return {
    title: "Couldn't load the map file",
    errors: [{ path: "", message: `Couldn't load src="${src}" (${resolved}): ${reason}.` }],
  };
}

/**
 * The error card with no catalogue (`chunks/messages.js` didn't load): the
 * same content as `createErrorCard`'s — an error's line, the fix, how to give
 * the element a document — plainly set. `role="alert"`, the card's class,
 * text nodes only.
 */
export function bareErrorCard(
  doc: Document,
  content: ErrorCardContent & { showHelp?: boolean },
  strings: Strings = defaultStrings
): HTMLElement {
  const card = doc.createElement("div");
  card.className = ERROR_CARD_CLASS;
  card.setAttribute("role", "alert");
  card.style.cssText =
    "padding: 20px; background: #fef2f2; border: 1px solid #fecaca; border-radius: 8px; color: #991b1b; " +
    "font: 14px/1.5 system-ui, sans-serif; height: 100%; box-sizing: border-box; overflow: auto;";
  const line = (text: string, bold?: boolean) => {
    const el = doc.createElement(bold ? "strong" : "div");
    el.textContent = text;
    el.style.cssText = "display: block; margin: 0 0 8px; overflow-wrap: anywhere; white-space: pre-wrap;";
    card.appendChild(el);
  };
  line(content.title, true);
  for (const e of content.errors) {
    const where = e.line !== undefined && !e.message.includes(`line ${e.line}`) ? ` (line ${e.line})` : "";
    line(`${displayPath(e) ? `${displayPath(e)}: ` : ""}${e.message}${where}`);
  }
  if (content.hint) line(`${strings("maplibre-yaml.ErrorCard.HowToFix")} ${content.hint}`);
  if (content.showHelp) {
    line('Give <ml-map> a document: src="map.yaml", a <script type="text/yaml"> inside it, or a config attribute.');
  }
  return card;
}

/**
 * Make a notice dismissible: its close button, or Escape inside it, removes
 * it. Focus inside it moves to the map canvas first, rather than falling to
 * `<body>` with the removed button (ui-review A4, WCAG 2.4.3). Both notices
 * (this file's and the catalogue's) use it.
 */
export function dismissible(root: HTMLElement, close: HTMLElement, host: HTMLElement): void {
  const dismiss = () => {
    if (root.contains(root.ownerDocument.activeElement)) host.querySelector<HTMLElement>(".maplibregl-canvas")?.focus();
    root.remove();
  };
  close.addEventListener("click", dismiss);
  root.addEventListener("keydown", (e) => e.key === "Escape" && dismiss());
}

/** More than this many lines collapse into "and N more", as on the catalogue's notice. */
const BARE_MAX_ITEMS = 6;

/**
 * The notice with no catalogue (`chunks/messages.js` didn't load): its
 * class, `role="status"`, the host's `--ml-map-notice-*` placement, the
 * lead line, one item per distinct line (six, then how many more) and a
 * dismiss button — what a missing chunk's line needs to be seen.
 * `MapNotice` replaces it once the chunk loads.
 */
export class BareNotice {
  private root: HTMLElement | null = null;
  private list: HTMLUListElement | null = null;
  private more: HTMLLIElement | null = null;
  private readonly seen = new Set<string>();

  constructor(
    private readonly host: HTMLElement,
    private readonly strings: Strings = defaultStrings
  ) {}

  add(message: string): void {
    if (this.seen.has(message)) return;
    this.seen.add(message);
    const doc = this.host.ownerDocument;
    if (!this.root || !this.list) {
      const root = doc.createElement("div");
      root.className = NOTICE_CLASS;
      root.setAttribute("role", "status");
      root.style.cssText =
        "position: absolute; top: var(--ml-map-notice-top, 10px); left: var(--ml-map-notice-left, 50%); " +
        "transform: var(--ml-map-notice-transform, translateX(-50%)); max-width: var(--ml-map-notice-max-width, min(480px, calc(100% - 20px))); " +
        "width: max-content; box-sizing: border-box; z-index: 2; max-height: 45%; overflow: auto; padding: 8px 32px 8px 12px; " +
        "background: #fffbeb; color: #78350f; border: 1px solid #f59e0b; border-radius: 4px; font: 12px/1.5 system-ui, sans-serif;";
      const title = doc.createElement("strong");
      title.textContent = this.strings("maplibre-yaml.Notice.Title");
      const list = doc.createElement("ul");
      list.style.cssText = "margin: 2px 0 0; padding-left: 18px;";
      const close = doc.createElement("button");
      close.type = "button";
      close.textContent = "×";
      close.setAttribute("aria-label", this.strings("maplibre-yaml.Notice.Dismiss"));
      close.style.cssText = "position: absolute; top: 4px; right: 4px; border: 0; background: transparent; color: inherit; font: 18px/1 sans-serif; cursor: pointer;";
      // Dismissing hides what is listed; a new line brings it back.
      dismissible(root, close, this.host);
      root.append(title, list, close);
      this.root = root;
      this.list = list;
    }
    if (!this.root.isConnected) this.host.appendChild(this.root);
    if (this.seen.size > BARE_MAX_ITEMS) {
      this.more ??= this.list.appendChild(doc.createElement("li"));
      this.more.textContent = this.strings("maplibre-yaml.Notice.More", { count: this.seen.size - BARE_MAX_ITEMS });
      return;
    }
    const item = doc.createElement("li");
    appendMessage(doc, item, message);
    this.list.insertBefore(item, this.more);
  }

  clear(): void {
    this.root?.remove();
    this.root = null;
    this.list = null;
    this.more = null;
    this.seen.clear();
  }
}

/** A declared `images:` entry failed. */
export function describeImageProblem(name: string, url: string): string {
  return `Image \`${name}\` (${url}) didn't load, so layers using it draw without it.`;
}

/** A marker icon failed; the default pin stands in. */
export function describeMarkerIconProblem(index: number, icon: string): string {
  return `Marker ${index + 1}'s icon (${icon}) didn't load, so it shows the default pin.`;
}

/** The worker could not start because the page was opened from disk. */
export function filePageWorkerCard(strings: Strings = defaultStrings): ErrorCardContent {
  return {
    title: strings("maplibre-yaml.ErrorCard.LocalServer"),
    errors: [
      {
        path: "",
        message:
          "This page was opened from a file (file://), and browsers won't start " +
          "the map's background worker for a page opened that way.",
      },
    ],
    hint: strings("maplibre-yaml.ErrorCard.LocalServerHint"),
  };
}

/**
 * A source with `refresh:` (or a stream) whose live updates couldn't start
 * because their code (`chunks/live.js`, loaded on demand) didn't download.
 * Its first data is on the map; it just won't change. `name` is the (first)
 * layer drawing the source.
 */
export function describeLiveUpdatesStopped(name: string, url: string): string {
  return (
    `\`${name}\` shows the data it loaded first, but its live updates stopped: their code ` +
    `(\`${url}\`) couldn't be downloaded. ${CHUNK_HINT} Reload the map to try again; ` +
    "other layers are unaffected."
  );
}

/** Class on the notice element. */
export const NOTICE_CLASS = "ml-map-notice";

/** What a notice line is: something failed, or a hint for the author. */
export type NoticeKind = "failure" | "hint";

/**
 * Append `text` to `parent`, rendering `` `backticked` `` spans as `<code>`.
 * Built with text nodes only — nothing in a message is ever parsed as HTML.
 */
export function appendMessage(doc: Document, parent: HTMLElement, text: string): void {
  text.split("`").forEach((part, index) => {
    if (part === "") return;
    if (index % 2 === 1) {
      const code = doc.createElement("code");
      code.textContent = part;
      code.style.cssText =
        "font: 12px ui-monospace, SFMono-Regular, Menlo, monospace; background: rgba(120, 53, 15, 0.08); padding: 0 3px; border-radius: 3px;";
      parent.appendChild(code);
    } else {
      appendLinked(doc, parent, part);
    }
  });
}

/**
 * The docs links a message ends with ("More: https://docs.maplibre-yaml.org/…"),
 * as links that open in a new tab (ml-cnv.35). Only this site's pages: any
 * other URL in a message (a data file's) stays text. A literal, not built
 * from `DOCS_BASE_URL` (brand.ts): composing it costs the CDN entry bytes it
 * does not have, so the rename changes this matcher by hand (ml-0vdf.17).
 */
const DOCS_LINK = /(https:\/\/docs\.maplibre-yaml\.org\/[A-Za-z0-9/_#.-]*[A-Za-z0-9/_#-])/;

function appendLinked(doc: Document, parent: HTMLElement, text: string): void {
  text.split(DOCS_LINK).forEach((part, index) => {
    if (part === "") return;
    if (index % 2 === 1) {
      const link = doc.createElement("a");
      link.href = part;
      link.textContent = part;
      link.target = "_blank";
      link.rel = "noopener";
      link.style.cssText = "color: inherit; text-decoration: underline;";
      parent.appendChild(link);
    } else {
      parent.appendChild(doc.createTextNode(part));
    }
  });
}

