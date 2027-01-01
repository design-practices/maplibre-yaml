/**
 * @file A story's legend: pinned, above the cards, a button on small screens
 * @module @maplibre-yaml/core/scrollytelling
 *
 * @description
 * The legend of a `<ml-scrollytelling>` story is not map chrome under the
 * chapter cards (where every card passing its corner covered it). It is
 * pinned in one corner of a layer above the cards and never moves while the
 * story scrolls (predictable, no scroll-linked motion: WCAG 3.2).
 *
 * The rule, worked out from the layout -- never from the scroll position:
 *
 * - **Corner:** the author's `legend.position`; else top-left (opposite the
 *   chapter rail), or top-right on a wide screen whose cards are all on the
 *   left.
 * - **Open or collapsed:** the author's `legend.collapsed: true | false`;
 *   else (`auto`) a compact "Legend" button on phones (either orientation)
 *   and wherever cards pass the legend's corner, and open elsewhere -- so an
 *   open legend never sits over card text.
 * - **Opened:** a non-modal panel above the cards. The toggle is a real
 *   button (`aria-expanded`, `aria-controls`); Escape closes it and returns
 *   focus to the button; on phones a tap outside closes it; focus is never
 *   trapped and the map stays usable. The panel scrolls when it is taller
 *   than the map.
 */

import type { Chapter, ScrollytellingBlock } from "../schemas/scrollytelling.schema";
import type { ControlPosition } from "../schemas/map.schema";
import { effectiveLegend, type ClassifyRecord } from "../classify/record";
// The legend's builder is the map's extras (ml-7qa.5 U3), read through the
// `extras` slot: the story chunk carries no copy of it.
import { extensionSlot } from "../extension-slots";
import { loadRuntimeExtensions } from "../runtime-extensions";
import { extrasFailureMessage } from "../renderer/extras-needs";

/**
 * The legend a story pins: its `legend:` block; else, when a layer is
 * classified, an automatic one (the 0.8.1 story-legend rules, defaults);
 * `legend: false` — none.
 */
export function storyLegendConfig(story: { legend?: unknown; layers?: unknown }): Record<string, unknown> | undefined {
  return effectiveLegend(
    story.legend as Record<string, unknown> | false | undefined,
    story.layers as unknown[] | undefined,
    {}
  );
}
import { escapeHtml } from "../utils/html";
import { createStrings, elementLanguage, legendHeadingText, type Strings } from "../i18n/strings";

/** Phones held upright, and narrow windows: cards span the map's width. */
export const STORY_NARROW_QUERY = "(max-width: 768px)";
/** Phones on their side: short, touch, cards beside the map's centre. */
export const STORY_LANDSCAPE_QUERY =
  "(max-height: 500px) and (max-width: 1000px) and (min-width: 769px) and (pointer: coarse)";

/** The screen the legend is laid out for. */
export interface StoryScreen {
  /** `STORY_NARROW_QUERY` matches. */
  narrow: boolean;
  /** `STORY_LANDSCAPE_QUERY` matches. */
  landscape: boolean;
  /** Viewport width in CSS pixels. */
  width: number;
}

/** Where the legend sits and whether it starts collapsed. */
export interface StoryLegendPlacement {
  corner: ControlPosition;
  collapsed: boolean;
}

/** A desktop card's widest (`.chapter-content` max-width). */
const CARD_MAX_WIDTH = 450;
/** Room an open legend takes from the map's edge. */
const LEGEND_ROOM = 190;

/**
 * The legend's corner and starting state for a screen (see the file header).
 * Pure: the same story and screen always give the same answer.
 */
export function storyLegendPlacement(
  story: { chapters?: unknown; legend?: unknown },
  screen: StoryScreen
): StoryLegendPlacement {
  const legend = (story.legend || {}) as { position?: ControlPosition; collapsed?: boolean | "auto" };
  // The sides of the map a card passes over on this screen.
  const sides = new Set<"left" | "right">();
  for (const chapter of (story.chapters ?? []) as Chapter[]) {
    if (chapter.hidden) continue;
    const align = chapter.alignment ?? "center";
    if (screen.narrow) {
      sides.add("left").add("right");
    } else if (screen.landscape) {
      // On a phone on its side centred and full-width cards sit on the left.
      sides.add(align === "right" ? "right" : "left");
    } else if (align === "left" || align === "right") {
      sides.add(align);
    } else if (align === "full" || (screen.width - CARD_MAX_WIDTH) / 2 < LEGEND_ROOM) {
      sides.add("left").add("right");
    }
  }
  const corner: ControlPosition =
    legend.position ?? (sides.has("left") && !sides.has("right") ? "top-right" : "top-left");
  const side = corner.endsWith("left") ? "left" : "right";
  const small = screen.narrow || screen.landscape;
  const collapsed =
    legend.collapsed === true || legend.collapsed === false ? legend.collapsed : small || sides.has(side);
  return { corner, collapsed };
}

let nextId = 0;

/**
 * The legend layer of one story element. Built once per render; laid out
 * again only when the screen changes (resize, rotation), never on scroll.
 */
export class StoryLegend {
  readonly layer: HTMLElement;
  private readonly root: HTMLElement;
  private readonly toggle: HTMLButtonElement;
  private readonly panel: HTMLElement;
  private readonly cleanups: Array<() => void> = [];
  /** The reader opened or closed it since the last layout change. */
  private readerChoice: boolean | null = null;
  /** The layout's last answer, to tell a screen change from a re-layout. */
  private lastKey = "";
  private placement: StoryLegendPlacement = { corner: "top-left", collapsed: false };
  /** `classify:` classes as the story's map drew them, by layer id. */
  private readonly classified = new Map<string, ClassifyRecord>();
  /** The author's own legend markup fills the panel; nothing to regenerate. */
  private readonly slotted: boolean;
  private readonly heading: string;
  /** The story's UI strings (its `config.locale`). */
  private readonly strings: Strings;

  /** The legend was taken off the page (a late `extras` chunk draws nothing). */
  private destroyed = false;
  /** The `extras` chunk is on its way (or failed: then nothing more is asked). */
  private extrasAsked = false;
  /** The map's chrome corner the legend stacks past, watched for size changes. */
  private chromeWatched: HTMLElement | null = null;
  private chromeObserver: ResizeObserver | null | undefined;

  /**
   * @param onProblem - Told, in a notice's words, when the legend's code
   *   (the map's extras) couldn't be downloaded.
   */
  constructor(
    private readonly host: HTMLElement,
    private readonly story: ScrollytellingBlock,
    slotElement: HTMLElement | null,
    private readonly onProblem?: (message: string) => void
  ) {
    const doc = host.ownerDocument;
    const id = `ml-story-legend-${++nextId}`;
    const config = (story.legend || {}) as { title?: string; items?: unknown[] };
    // The story's UI strings: its `config.locale` (the table MapLibre reads).
    const strings = createStrings(story.config?.locale);
    this.strings = strings;
    const toggleText = strings("maplibre-yaml.Legend.Title");
    const heading = legendHeadingText(config.title, strings);
    const title = heading || toggleText;

    this.layer = doc.createElement("div");
    this.layer.className = "scrolly-legend-layer";
    this.root = doc.createElement("div");
    this.root.className = "scrolly-legend";
    this.toggle = doc.createElement("button");
    this.toggle.type = "button";
    this.toggle.className = "scrolly-legend-toggle";
    this.toggle.setAttribute("aria-controls", `${id}-panel`);
    // The button always says what it is ("Legend"), whatever the legend's
    // title: a reader scanning the map — or a screen reader announcing
    // "Legend, button, collapsed" — knows what it opens. The author's title
    // heads the panel instead.
    this.toggle.innerHTML = `<span class="scrolly-legend-label">${escapeHtml(toggleText)}</span>`;
    this.panel = doc.createElement("div");
    this.panel.className = "scrolly-legend-panel";
    this.panel.id = `${id}-panel`;
    this.panel.setAttribute("role", "region");
    this.panel.setAttribute("aria-label", title);

    this.slotted = slotElement !== null;
    this.heading = heading ? `<div class="scrolly-legend-heading">${escapeHtml(heading)}</div>` : "";
    if (slotElement) {
      // The author's own legend markup (`slot="legend"`) fills the panel.
      slotElement.removeAttribute("hidden");
      this.panel.appendChild(slotElement);
    } else {
      this.renderItems();
    }
    this.root.append(this.toggle, this.panel);
    this.layer.appendChild(this.root);

    this.listen(this.toggle, "click", () => this.setOpen(this.panel.hidden, true));
    this.listen(doc, "keydown", (event) => {
      const e = event as KeyboardEvent;
      if (e.key !== "Escape" || this.panel.hidden) return;
      const inside = this.root.contains(doc.activeElement);
      // Escape closes a legend the reader opened, or one they are in; an
      // open-by-default legend on a wide screen stays open otherwise.
      if (!inside && this.readerChoice !== true) return;
      this.setOpen(false, true);
      this.toggle.focus();
    });
    this.listen(doc, "pointerdown", (event) => {
      // Phones: a tap outside closes an opened panel (not modal: the tap
      // still reaches the page).
      if (this.panel.hidden || !this.isSmall()) return;
      if (event.target instanceof Node && this.root.contains(event.target)) return;
      this.setOpen(false, true);
    });
  }

  /**
   * Draw the generated entries (the story's `legend:` items or its layers'),
   * once the legend's builder (the `extras` slot, ml-7qa.5 U3) is here: the
   * panel shows its heading until then, and the entries — with every class
   * the map reported meanwhile — when it lands.
   */
  private renderItems(): void {
    const extras = extensionSlot("extras");
    if (!extras) {
      if (this.extrasAsked) return;
      this.extrasAsked = true;
      this.panel.innerHTML = this.heading;
      loadRuntimeExtensions(["extras"], { extras: "legend:" }).then(
        () => {
          if (!this.destroyed) this.renderItems();
        },
        (error: unknown) => {
          if (this.destroyed) return;
          const message = extrasFailureMessage(error, "a legend");
          console.warn(`[maplibre-yaml] ${message}`);
          this.onProblem?.(message);
        }
      );
      return;
    }
    const locale = elementLanguage(this.host);
    const builder = new extras.LegendBuilder({ strings: this.strings, ...(locale ? { locale } : {}) });
    const items = builder.entries(
      (this.story.layers ?? []) as never[],
      (this.story.legend || undefined) as never,
      this.classified
    );
    this.panel.innerHTML = this.heading + builder.itemsHTML(items);
  }

  /**
   * A `classify:` layer's classes as the story's map drew them (computed
   * breaks, the data's range): redraw the entries to match.
   */
  updateClassify(layerId: string, record: ClassifyRecord): void {
    this.classified.set(layerId, record);
    if (!this.slotted) this.renderItems();
    this.clearNotice();
  }

  /** The legend's element tree (for tests and the host). */
  get element(): HTMLElement {
    return this.root;
  }

  /** Whether the panel is showing. */
  get open(): boolean {
    return !this.panel.hidden;
  }

  /**
   * Work out the corner and starting state for the screen as it is now.
   * A reader's own open/close stays until the screen changes.
   */
  layout(): void {
    const view = this.host.ownerDocument.defaultView;
    const screen: StoryScreen = {
      narrow: view?.matchMedia?.(STORY_NARROW_QUERY).matches ?? false,
      landscape: view?.matchMedia?.(STORY_LANDSCAPE_QUERY).matches ?? false,
      width: view?.innerWidth ?? 1024,
    };
    this.placement = storyLegendPlacement(this.story, screen);
    const key = `${this.placement.corner}|${this.placement.collapsed}|${screen.narrow}|${screen.landscape}`;
    if (key !== this.lastKey) {
      this.lastKey = key;
      this.readerChoice = null;
    }
    const { corner } = this.placement;
    this.root.dataset.corner = corner;
    this.root.dataset.collapsedByDefault = String(this.placement.collapsed);
    this.place(corner);
    this.setOpen(this.readerChoice ?? !this.placement.collapsed, false);
  }

  /**
   * Keep the legend clear of MapLibre's own controls, the map's own chrome
   * in that corner (its parameters panel, playback, slot children — UI
   * review L3: the automatic panel sat under the legend at the same 10,10)
   * and the rail. The chrome corner already sits past MapLibre's controls,
   * so the legend goes below whichever reaches further, and follows the
   * chrome's size as it changes.
   */
  private place(corner: ControlPosition): void {
    const top = corner.startsWith("top");
    const left = corner.endsWith("left");
    const controls = this.host.querySelector<HTMLElement>(
      `:scope > .scrolly-map-container .maplibregl-ctrl-${corner}`
    );
    // The corner's height holds its edge margin: 10 px past the last control (ui-review L9).
    const controlsExtent = controls?.offsetHeight || 0;
    const container = this.host.querySelector<HTMLElement>(":scope > .scrolly-map-container");
    const chrome = container?.querySelector<HTMLElement>(`.ml-map-chrome-${corner}`);
    if (chrome && chrome !== this.chromeWatched) {
      this.chromeWatched = chrome;
      this.chromeObserver ??= typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
        this.place(this.placement.corner);
        this.clearNotice();
      });
      this.chromeObserver?.disconnect();
      this.chromeObserver?.observe(chrome);
    }
    // Beside the rail: one gap past its outer edge, measured, since its inset
    // moves at the narrow breakpoint (styles.ts: 14 px, 8 px under 768). Where
    // nothing lays out (jsdom) the desktop rail's 38 px (24 px markers, 14 px in).
    const rail = left ? null : container?.querySelector<HTMLElement>(":scope > .chapter-markers");
    // The corner gap (ml-djax.8): 10 px, MapLibre's spacing, unless a token
    // host (`.nolli` / `[data-nolli]` with the token stylesheet) sets the
    // grid's 8. The variable the map's chrome corners read (#352,
    // renderer/chrome-layout.ts), so both legends sit at one inset.
    const G = "var(--nolli-corner-gap,10px)";
    let extent = `${controlsExtent}px`;
    // One layout read of the map's box, only when the chrome or the rail needs it.
    const map = chrome?.childElementCount || rail ? container?.getBoundingClientRect() : undefined;
    if (map && chrome?.childElementCount) {
      const box = chrome.getBoundingClientRect();
      const reach = Math.ceil(top ? box.bottom - map.top : map.bottom - box.top);
      // The corner sits one gap in (calc(gap + controls)), so its reach holds
      // that gap in px. Taken out at the value the corner computes now (its
      // `gap` is the same variable) and put back as the var(), the legend
      // follows a change of the variable that moves the corner without
      // resizing it, which no ResizeObserver reports: a token host opting in
      // after the chrome drew.
      if (reach > controlsExtent) extent = `${G} + ${reach - (parseFloat(getComputedStyle(chrome).rowGap) || 0)}px`;
    }
    const railExtent = rail && map ? Math.ceil(map.right - rail.getBoundingClientRect().left) || 38 : 0;
    const style = this.root.style;
    style.top = top ? `calc(${G} + ${extent})` : "";
    style.bottom = top ? "" : `calc(${G} + ${extent})`;
    style.left = left ? G : "";
    style.right = left ? "" : rail ? `calc(${G} + ${railExtent}px)` : G;
    // The panel's max-height reads this: the inset at both ends.
    style.setProperty("--ml-story-legend-offset", `calc(2*${G} + ${extent})`);
  }

  private setOpen(open: boolean, byReader: boolean): void {
    if (byReader) this.readerChoice = open;
    this.panel.hidden = !open;
    this.toggle.setAttribute("aria-expanded", String(open));
    this.root.classList.toggle("is-open", open);
    this.clearNotice();
  }

  /**
   * Keep the map's notice (`.ml-map-notice`, top-centre) readable beside the
   * legend (ml-aot.108): on a narrow map the two would overlap, and the
   * legend layer sits above the map. When the legend, open or closed, takes
   * part of the notice's band at the top, the notice moves into the room
   * beside it, or — too narrow for that — below it. Set as custom
   * properties on the map container, which the notice reads; removed when
   * there is no conflict.
   */
  private clearNotice(): void {
    const container = this.host.querySelector<HTMLElement>(":scope > .scrolly-map-container");
    if (!container) return;
    const style = container.style;
    const props = ["top", "left", "transform", "max-width"].map((p) => `--ml-map-notice-${p}`);
    for (const prop of props) style.removeProperty(prop);
    if (!this.placement.corner.startsWith("top") || !this.root.isConnected) return;
    const map = container.getBoundingClientRect();
    const legend = this.root.getBoundingClientRect();
    if (map.width === 0 || legend.width === 0) return;
    // The band the notice may use: centred, at most 480 px, 10 px margins.
    const width = Math.min(480, map.width - 20);
    const bandLeft = map.left + (map.width - width) / 2;
    const bandRight = bandLeft + width;
    if (legend.right <= bandLeft || legend.left >= bandRight) return;
    const left = this.placement.corner.endsWith("left");
    const room = left ? map.right - 10 - (legend.right + 10) : legend.left - 10 - (map.left + 10);
    if (room >= 320) {
      // Beside the legend.
      style.setProperty("--ml-map-notice-left", `${left ? legend.right + 10 - map.left : 10}px`);
      style.setProperty("--ml-map-notice-transform", "none");
      style.setProperty("--ml-map-notice-max-width", `${Math.min(480, room)}px`);
    } else {
      // Below it.
      style.setProperty("--ml-map-notice-top", `${Math.ceil(legend.bottom - map.top) + 10}px`);
    }
  }

  private isSmall(): boolean {
    const view = this.host.ownerDocument.defaultView;
    return Boolean(
      view?.matchMedia?.(STORY_NARROW_QUERY).matches || view?.matchMedia?.(STORY_LANDSCAPE_QUERY).matches
    );
  }

  private listen(target: EventTarget, type: string, handler: (event: Event) => void): void {
    target.addEventListener(type, handler, true);
    this.cleanups.push(() => target.removeEventListener(type, handler, true));
  }

  /**
   * Take the layer off the page. The author's slot element, if any, goes
   * back on the story element so a later render finds it.
   */
  destroy(): void {
    this.destroyed = true;
    this.chromeObserver?.disconnect();
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    const container = this.host.querySelector<HTMLElement>(":scope > .scrolly-map-container");
    for (const p of ["top", "left", "transform", "max-width"]) container?.style.removeProperty(`--ml-map-notice-${p}`);
    const slot = this.panel.querySelector<HTMLElement>(':scope > [slot="legend"]');
    if (slot) this.host.appendChild(slot);
    this.layer.remove();
  }
}
