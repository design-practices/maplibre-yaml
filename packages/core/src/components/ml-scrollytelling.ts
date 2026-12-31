/**
 * @file `<ml-scrollytelling>`: scroll-driven map stories as a web component
 * @module @maplibre-yaml/core/components/ml-scrollytelling
 *
 * @description
 * A story map from a `type: scrollytelling` document, with no build step:
 * load `@maplibre-yaml/core/register` (from a CDN with an import map, or
 * through a bundler) and write the element. Astro's `<Scrollytelling>`
 * renders this same element, so both paths run one engine.
 *
 * ## Giving it a story (same order as `<ml-map>`)
 *
 * 1. The `story` (alias `config`) property: an object or document text.
 * 2. An inline `<script type="text/yaml">` child (or `application/yaml`,
 *    `application/json`, `application/toml`).
 * 3. `src="story.yaml"` (or `.json`, `.toml`): fetched, parsed and
 *    validated in the browser.
 * 4. The `config` attribute: the story as text, in any of the three formats.
 *
 * ```html
 * <ml-scrollytelling src="story.yaml"></ml-scrollytelling>
 * ```
 *
 * It renders a sticky `<ml-map>` (so slots, the worker setup, effects and
 * the map's own error card all apply) and the chapter column, and drives the
 * map from the scroll position: camera moves, layer show/hide, chapter
 * actions, the chapter rail, themes and reduced motion. A story that fails
 * to load or validate shows ONE error card -- the errors with their line
 * numbers and did-you-mean hints -- and no map.
 *
 * Children with `slot="top-left|top-right|bottom-left|bottom-right"` are
 * handed to the story's map, as on `<ml-map>`. The legend (`legend:` or a
 * `slot="legend"` child) is the story's own: pinned in one corner above the
 * chapter cards, never moved by the scroll, a "Legend" button on phones
 * (see scrollytelling/story-legend).
 *
 * Nothing on the map moves with the scroll. MapLibre's controls (scale bar,
 * attribution, navigation), corner slots, the params panel and the notice
 * stay in their corners in the map's layer, under the cards: a card passes
 * over a corner while it scrolls by and comes to rest clear of the bottom
 * ones. On phones the attribution stays a compact (i).
 *
 * `base="/my-repo/"` (same meaning as `<ml-map base>`) makes the story work on
 * a site published under a subpath, such as a GitHub Pages project site: the
 * `src` URL, every path in the story's map document, and chapter
 * `image`/`video` paths resolve against it.
 *
 * Light DOM (no shadow root): the chapters are ordinary page content -- page
 * CSS styles them, links and images in a chapter work, and find-in-page and
 * screen readers see them.
 *
 * ## Loaded on demand (ml-7qa.5 U1)
 *
 * This file is the element's synchronous **shell**: it is defined with
 * `<ml-map>` (so `customElements.define`, {@link registerMLScrollytelling}
 * and the `/register` export stay synchronous), and on connect it starts two
 * downloads side by side: the implementation (components/story-element.ts,
 * `chunks/story.js` on the CDN, through the seam) and the `src` document.
 * Until the implementation has loaded, `story`/`config` and
 * `activeChapterId` read `null`, `mapReady()`/`gridReady()` wait, a
 * `story`/`config` assignment and a `goToChapter()` are kept and replayed,
 * and the attributes are read as they are when it arrives. A one-line rule
 * keeps the element a screen tall meanwhile (no layout jump), and if the
 * file can't be loaded the element shows the standard chunk card and fires
 * `ml-scrollytelling:error`. A page with no story downloads none of it.
 *
 * @fires ml-scrollytelling:chapter - A chapter became active
 * @fires ml-scrollytelling:action - A `custom` chapter action ran
 * @fires ml-scrollytelling:error - The story could not be loaded or validated
 */

import { BaseElement, HostTheme, type ChromeTheme } from "./base-element.js";
import { fetchDocument } from "./document-ingest.js";
import { findDocumentScript } from "./document-script.js";
import { storyChunkCard } from "./chunk-cards.js";
import { bareErrorCard } from "./first-line.js";
import { messagesNow } from "./messages-slot.js";
import { getDecoder, type Decoders } from "../formats/decoders.js";
import { registerMLMap, type MLMap } from "./ml-map.js";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { GridField } from "../renderer/grid-host.js";
import type { ParseError, ScrollytellingBlock, ValidationWarning } from "../parser/yaml-parser.js";
import type { ChapterAction } from "../schemas/scrollytelling.schema";
import type { StoryElement } from "./story-element.js";

/**
 * Every event `<ml-scrollytelling>` dispatches, typed with its `detail`. All
 * bubble.
 */
export interface MLScrollytellingEventMap {
  "ml-scrollytelling:chapter": CustomEvent<{
    chapterId: string;
    previousChapterId: string | null;
    index: number;
    callback: string | null;
    /** The story's MapLibre map; `null` when it failed to load. */
    map: MapLibreMap | null;
  }>;
  "ml-scrollytelling:action": CustomEvent<{
    action: ChapterAction;
    chapterId: string;
    phase: "enter" | "exit";
    map: MapLibreMap | null;
  }>;
  "ml-scrollytelling:error": CustomEvent<{
    errors: ParseError[];
    warnings: ValidationWarning[];
    /** The `src` URL, when the story came from one. */
    source: string | null;
  }>;
}

/**
 * What the element received before its implementation loaded, handed to
 * it once (components/story-element.ts).
 *
 * @internal
 */
export interface StoryHandoff {
  /** A `story`/`config` assignment, or `undefined`. */
  value: unknown;
  /** A `goToChapter()` call's chapter id, replayed once the story renders. */
  chapter: string | null;
  /** The `src` fetch started at connect, for that URL under that base (`failed` once it resolved to a failure). */
  fetched: { url: string; base: string | null; got: ReturnType<typeof fetchDocument>; failed?: boolean } | null;
}

/**
 * The key of the element's (non-enumerable) handle on its implementation:
 * tests and debugging only.
 *
 * @internal
 */
export const STORY_IMPL: unique symbol = Symbol.for("maplibre-yaml.story-impl") as never;

/** The implementation module, once one element has loaded it (later elements start at once). */
let implementation: Decoders["story"] | null = null;

/** While the implementation loads: the element keeps a screen of height (its story will need at least that). */
const PENDING = "data-ml-pending";
const PENDING_CSS = `ml-scrollytelling[${PENDING}]{display:block;min-height:var(--ml-scrolly-map-height,100vh)}ml-scrollytelling[${PENDING}]>[slot]{display:none}`;

/**
 * The `<ml-scrollytelling>` custom element.
 *
 * @fires ml-scrollytelling:chapter - A chapter became active
 * @fires ml-scrollytelling:action - A `custom` chapter action ran
 * @fires ml-scrollytelling:error - The story could not be loaded or validated
 */
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- the interface below only adds typed addEventListener overloads
export class MLScrollytelling extends BaseElement {
  static get observedAttributes(): string[] {
    return ["src", "config", "base", "quiet", "debug", "protomaps-key", "google-maps-key"];
  }

  // The shell's bookkeeping: #private, so the element gains no enumerable
  // properties (a framework that copies an element's own props sees none).
  /** The implementation, once its module has loaded and this element has connected. */
  #impl: StoryElement | null = null;
  /** `data-theme` (and, on a token host, `color-scheme`) from the page's colour scheme (ml-djax.7). */
  #chromeTheme: ChromeTheme = "auto";
  #hostTheme = new HostTheme(this, () => this.#chromeTheme);

  /**
   * The chrome's theme: `auto` (default) follows `prefers-color-scheme`.
   * @internal The hook a future `runtime.chrome.theme` sets; not a public API yet.
   */
  get chromeTheme(): ChromeTheme {
    return this.#chromeTheme;
  }
  set chromeTheme(theme: ChromeTheme) {
    this.#chromeTheme = theme;
    if (this.isConnected) this.#hostTheme.apply();
  }
  /** What arrived before it: replayed when it starts. */
  #handoff: StoryHandoff = { value: undefined, chapter: null, fetched: null };
  /** Waiting for the module (one wait per element at a time). */
  #loading = false;
  /** Calls waiting for the implementation (`mapReady()`, `gridReady()`). */
  #waiters: Array<{ resolve: (impl: StoryElement) => void; reject: (error: Error) => void }> = [];
  /** The card shown when the module couldn't be loaded, and the server-rendered parts it hides. */
  #chunkCard: HTMLElement | null = null;
  #hidden: HTMLElement[] = [];
  /** Why the module couldn't be loaded, until connecting again retries: later calls reject with it. */
  #chunkError: Error | null = null;

  /**
   * The implementation (components/story-element.ts), or `undefined` before
   * it has loaded. Not enumerable; for tests and debugging only.
   *
   * @internal
   */
  get [STORY_IMPL](): StoryElement | undefined {
    return this.#impl ?? undefined;
  }

  // ------------------------------------------------------------------
  // Properties
  // ------------------------------------------------------------------

  /**
   * Where the story's own paths start: reflects the `base` attribute; `null`
   * when unset. Same semantics as `<ml-map base>`: with a base, `src`, every
   * path in the story's map document (sources, images, marker icons, style)
   * and chapter `image`/`video` paths resolve against it; full URLs are never
   * changed. Handed to the story's `<ml-map>`.
   */
  get base(): string | null {
    return this.getAttribute("base");
  }

  set base(value: string | null) {
    if (value === null || value === undefined) this.removeAttribute("base");
    else this.setAttribute("base", String(value));
  }

  /** The validated story, or `null` before one loads (or after it failed). */
  get story(): ScrollytellingBlock | null {
    return this.#impl?.story ?? null;
  }

  /**
   * Show a story: a `type: scrollytelling` object or document text (YAML,
   * JSON or TOML). It is validated like every other path. Assigning a value
   * JSON-equal to the one shown, or the same text again, is a no-op. While
   * text is being read, this is still the story shown.
   */
  set story(value: ScrollytellingBlock | string | null) {
    if (value === null || value === undefined) return;
    if (this.#impl) this.#impl.story = value;
    else this.#handoff.value = value;
  }

  /** Alias of {@link story}, mirroring `<ml-map>`'s `config`. */
  get config(): ScrollytellingBlock | null {
    return this.story;
  }

  set config(value: ScrollytellingBlock | string | null) {
    this.story = value;
  }

  /** The active chapter's id, or `null`. */
  get activeChapterId(): string | null {
    return this.#impl?.activeChapterId ?? null;
  }

  /** The story's `<ml-map>`, once the story has rendered. */
  get mapElement(): MLMap | null {
    return this.querySelector<MLMap>(":scope > .scrolly-map-container > ml-map");
  }

  /** The story's MapLibre map, or `null` before it has loaded. */
  getMap(): MapLibreMap | null {
    const el = this.mapElement;
    return el && typeof el.getMap === "function" ? el.getMap() : null;
  }

  /**
   * Resolve with the story's MapLibre map once it has loaded; reject if the
   * story or its map fails.
   */
  mapReady(): Promise<MapLibreMap> {
    if (this.#impl) return this.#impl.mapReady();
    // The code couldn't be loaded and nothing is retrying: say so now, as a failed story does.
    if (this.#chunkError && !this.#loading) return Promise.reject(this.#chunkError);
    return this.whenImpl().then((impl) => impl.mapReady());
  }

  /** A `type: grid` source's field on the story's map (grid source, R14), or `undefined` before it is decoded. */
  getGrid(sourceId: string): GridField | undefined {
    const el = this.mapElement;
    return el && typeof el.getGrid === "function" ? el.getGrid(sourceId) : undefined;
  }

  /** Whether the story's map has a `type: grid` source of this id (decoded or not); false before the map has loaded. */
  hasGrid(sourceId: string): boolean {
    const el = this.mapElement;
    return el && typeof el.hasGrid === "function" ? el.hasGrid(sourceId) : false;
  }

  /**
   * Resolve with a `type: grid` source's field on the story's map once it
   * is decoded (R14); before the story has rendered, once it has a map.
   * Rejects as `<ml-map>`'s does, and when the story fails.
   */
  gridReady(sourceId: string): Promise<GridField> {
    // Before the implementation the story hasn't rendered: wait for its map, as before a render.
    return this.#impl ? this.#impl.gridReady(sourceId) : this.mapReady().then(() => this.mapElement!.gridReady(sourceId));
  }

  /**
   * Scroll to a chapter and make it active at once (the rail's click). The
   * chapters scrolled past on the way are skipped. Before the story has
   * loaded, the last call is kept and made once its chapters render.
   */
  goToChapter(chapterId: string): void {
    if (this.#impl) this.#impl.goToChapter(chapterId);
    else this.#handoff.chapter = chapterId;
  }

  // ------------------------------------------------------------------
  // Lifecycle
  // ------------------------------------------------------------------

  connectedCallback(): void {
    this.upgradeProperty("base");
    this.upgradeProperty("story");
    this.upgradeProperty("config");
    // The container class the Astro component always carried: page CSS and
    // scripts written against `.scrollytelling-container` keep working.
    this.classList.add("scrollytelling-container");
    this.#hostTheme.connect();
    if (!this.#impl && implementation) this.start(implementation);
    if (this.#impl) {
      this.#impl.connected();
      return;
    }
    this.clearChunkCard();
    this.#chunkError = null;
    this.setAttribute(PENDING, "");
    const doc = this.ownerDocument;
    if (doc.head && !doc.getElementById("ml-scrollytelling-pending")) {
      const style = doc.createElement("style");
      style.id = "ml-scrollytelling-pending";
      style.textContent = PENDING_CSS;
      doc.head.prepend(style);
    }
    this.prefetch();
    if (this.#loading) return;
    this.#loading = true;
    getDecoder("story").then(
      (module) => {
        this.#loading = false;
        implementation = module;
        if (!this.isConnected || this.#impl) return;
        this.start(module);
        this.#impl!.connected();
      },
      (error: Error) => {
        this.#loading = false;
        if (this.isConnected) this.chunkFailed(error);
      }
    );
  }

  disconnectedCallback(): void {
    this.#hostTheme.disconnect();
    this.#impl?.disconnected();
  }

  attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    // Before the implementation: it reads the attributes as they are when it starts.
    this.#impl?.attributeChanged(name, oldValue, newValue);
  }

  private upgradeProperty(name: "story" | "config" | "base"): void {
    if (Object.prototype.hasOwnProperty.call(this, name)) {
      const self = this as unknown as Record<string, unknown>;
      const value = self[name];
      delete self[name];
      self[name] = value;
    }
  }

  /** The implementation, created once its module is here (the caller connects it). */
  private start(module: Decoders["story"]): void {
    this.removeAttribute(PENDING);
    this.clearChunkCard();
    this.#chunkError = null;
    const handoff = this.#handoff;
    this.#handoff = { value: undefined, chapter: null, fetched: null };
    this.#impl = new module.StoryElement(this, handoff);
    const waiters = this.#waiters;
    this.#waiters = [];
    for (const w of waiters) w.resolve(this.#impl);
  }

  private whenImpl(): Promise<StoryElement> {
    return new Promise((resolve, reject) => this.#waiters.push({ resolve, reject }));
  }

  /**
   * Start fetching `src` while the implementation downloads, when `src` is
   * where the story will come from (no property value, no inline script).
   */
  private prefetch(): void {
    const url = this.getAttribute("src");
    if (!url || this.#handoff.value !== undefined || findDocumentScript(this, true)?.textContent?.trim()) return;
    const fetched = this.#handoff.fetched;
    if (fetched && fetched.url === url && fetched.base === this.base && !fetched.failed) return;
    const next: StoryHandoff["fetched"] = { url, base: this.base, got: fetchDocument(url, this.base, this.ownerDocument) };
    // A fetch that failed is not kept for a later attempt (the network may be back by then).
    void next!.got.then((got) => {
      if ("failed" in got) next!.failed = true;
    });
    this.#handoff.fetched = next;
  }

  private clearChunkCard(): void {
    this.#chunkCard?.remove();
    this.#chunkCard = null;
    for (const el of this.#hidden) el.hidden = false;
    this.#hidden = [];
  }

  /** The implementation couldn't be loaded: one card, the error event, and the waiting calls rejected. */
  private chunkFailed(error: Error): void {
    this.removeAttribute(PENDING);
    const content = storyChunkCard(error);
    // The card as the catalogue sets it when it is already in; else (as
    // when the chunks can't load at all) the first-line card (ml-7qa.5 U4).
    const card = messagesNow()?.createErrorCard(this.ownerDocument, content) ?? bareErrorCard(this.ownerDocument, content);
    this.clearChunkCard();
    // In place of the story, as a story that fails to load shows its card:
    // a server render's map and chapters (Astro) are hidden while it shows.
    this.#hidden = Array.from(this.querySelectorAll<HTMLElement>(":scope > .scrolly-map-container, :scope > .scrolly-chapters")).filter(
      (el) => !el.hidden
    );
    for (const el of this.#hidden) el.hidden = true;
    this.#chunkCard = card;
    this.prepend(card);
    // The src fetched alongside is not kept: the next attempt fetches afresh.
    this.#handoff.fetched = null;
    const failure = Object.assign(new Error(`[ml-scrollytelling] ${content.errors[0]!.message}`), { errors: content.errors });
    this.#chunkError = failure;
    console.error(failure.message);
    const waiters = this.#waiters;
    this.#waiters = [];
    for (const w of waiters) w.reject(failure);
    this.dispatchEvent(
      // Literal on purpose (ml-0vdf.17 moves every dispatch onto the dispatcher): the
      // constant alone would cost the CDN entry 20 bytes it does not have.
      new CustomEvent("ml-scrollytelling:error", {
        bubbles: true,
        detail: { errors: content.errors, warnings: [], source: this.getAttribute("src") },
      })
    );
  }
}

/** Typed listener overloads (declaration merging; no runtime code). */
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- merges typed addEventListener overloads onto the class; no runtime members
export interface MLScrollytelling {
  addEventListener<K extends keyof MLScrollytellingEventMap>(
    type: K,
    listener: (this: MLScrollytelling, event: MLScrollytellingEventMap[K]) => unknown,
    options?: boolean | AddEventListenerOptions
  ): void;
  addEventListener<K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (this: MLScrollytelling, event: HTMLElementEventMap[K]) => unknown,
    options?: boolean | AddEventListenerOptions
  ): void;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions
  ): void;
  removeEventListener<K extends keyof MLScrollytellingEventMap>(
    type: K,
    listener: (this: MLScrollytelling, event: MLScrollytellingEventMap[K]) => unknown,
    options?: boolean | EventListenerOptions
  ): void;
  removeEventListener<K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (this: MLScrollytelling, event: HTMLElementEventMap[K]) => unknown,
    options?: boolean | EventListenerOptions
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions
  ): void;
}

declare global {
  interface HTMLElementTagNameMap {
    "ml-scrollytelling": MLScrollytelling;
  }
}

/** Register `<ml-scrollytelling>` (and the `<ml-map>` it renders). */
export function registerMLScrollytelling(): void {
  if (typeof window === "undefined") return;
  registerMLMap();
  if (!customElements.get("ml-scrollytelling")) {
    customElements.define("ml-scrollytelling", MLScrollytelling);
  }
}
