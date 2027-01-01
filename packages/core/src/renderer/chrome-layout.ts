/**
 * @file Shared overlay-chrome corner layout (KTD10)
 * @module @maplibre-yaml/core/renderer
 *
 * @description
 * One positioning contract for everything rendered OVER the map: the legend,
 * the params panel (U8), and author slot children (U9) all register into the
 * same four corner containers instead of inventing their own absolute
 * placement. Multiple occupants of one corner stack by rank, then in
 * registration order: the legend at the corner's edge, then the parameters
 * panel, then playback, then anything else (author slots) — so a piece
 * remounted by a live update (a moved panel, a legend rebuilt) takes its
 * usual place, not the end of the stack;
 * corner containers are `pointer-events: none` so an empty corner never
 * shadows map gestures, and each mounted piece opts back in.
 *
 * The corners deliberately mirror MapLibre's own control positions, but this
 * system is separate from `map.addControl` on purpose: chrome here is
 * document chrome (legend, parameter controls, author markup), not map
 * controls, and it lives on the HOST element so it survives style reloads.
 */

import type { ControlPosition } from "../schemas/map.schema";

/**
 * The corner gap (ml-djax.5): 10 px, MapLibre's spacing, unless a token host
 * (`.nolli` / `[data-nolli]` with the token stylesheet) sets the grid's 8.
 * The corners keep their inline styles, reading it through `var()`: moving
 * them into the chrome sheet costs the CDN entry about 300 B gzip, and can
 * come with the first visible redesign of the corners, when their rules
 * change anyway. The legend's box is in the sheet (legend-builder.ts).
 */
const G = "var(--nolli-corner-gap,10px)";

/**
 * Chrome corners are the SAME four positions the schema's
 * `ControlPosition` already names — one vocabulary for every placed thing,
 * not a third spelling of the corners.
 */
export type ChromeCorner = ControlPosition;

export const CHROME_CORNERS: readonly ChromeCorner[] = [
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
];

/**
 * Stacking above the map (ml-3d0). Chrome corners sit at z-index 1 and
 * MapLibre's own control corners at 2; popups carry no z-index of their own,
 * so a panel used to cover any popup opened near it. Popups are transient
 * and user-invoked, so they go on top of both. Markers stay map content,
 * below the chrome.
 */
export const POPUP_Z_INDEX = "3";

/** Anything with MapLibre Popup's element accessor and `open` event. */
interface LiftablePopup {
  getElement?(): HTMLElement | undefined;
  on?(type: "open", listener: () => void): unknown;
}

/**
 * Raise a popup above the chrome corners and map controls. Applied on every
 * `open`, since MapLibre creates the popup element only when it opens (and a
 * marker's popup re-opens on each click), and once immediately for a popup
 * that is already open.
 */
export function liftPopup<P extends LiftablePopup>(popup: P): P {
  const apply = () => {
    const el = popup.getElement?.();
    if (el) el.style.zIndex = POPUP_Z_INDEX;
  };
  popup.on?.("open", apply);
  apply();
  return popup;
}

/**
 * Where a built-in piece stacks in a shared corner, from the corner's edge
 * outward ({@link ChromeLayout.mount}). An unranked piece (an author slot)
 * goes after all of them.
 */
export const CHROME_RANK = { legend: 0, parameters: 1, playback: 2 } as const;

export class ChromeLayout {
  private readonly corners = new Map<ChromeCorner, HTMLElement>();
  /** Each mounted piece's rank (unranked: after every ranked one). */
  private readonly ranks = new WeakMap<Element, number>();
  /**
   * Compact attributions already collapsed since they last went compact: a
   * later `compact-show` on one of these is the reader's (i) toggle, which
   * {@link collapseCompactAttribution} with `onlyNew` leaves alone.
   */
  private readonly settled = new WeakSet<Element>();

  constructor(private readonly host: HTMLElement) {}

  /** The corner's container, created on first use. */
  corner(corner: ChromeCorner): HTMLElement {
    const existing = this.corners.get(corner);
    if (existing) return existing;

    const el = document.createElement("div");
    el.className = `ml-map-chrome ml-map-chrome-${corner}`;
    // One spacing in a corner, MapLibre's own between its groups (ui-review L9).
    el.style.cssText = `position:absolute;z-index:1;display:flex;gap:${G};pointer-events:none`;
    // Bottom corners grow upward so the first-registered piece hugs the edge.
    el.style.flexDirection = corner.startsWith("bottom") ? "column-reverse" : "column";
    // MapLibre's own control corner (z-index 2, same 10px inset) may already
    // occupy this corner — nudge the chrome corner past it so a navigation
    // control and the params panel compose instead of overlapping. Controls
    // added AFTER the first chrome mount are not re-measured (documented).
    // The corner's height already holds the margin at its edge, so the first
    // piece sits one gap past the last control, as the controls sit apart.
    const controls = this.host.querySelector<HTMLElement>(
      `.maplibregl-ctrl-${corner}`
    );
    const h = controls?.offsetHeight || 0;
    el.style.maxHeight = `calc(100% - ${h}px - 2*${G})`;
    el.style[corner.startsWith("top") ? "top" : "bottom"] = `calc(${G} + ${h}px)`;
    el.style[corner.endsWith("left") ? "left" : "right"] = G;
    // Bottom-left pieces stop one gap short of MapLibre's compact attribution
    // (its (i): 24px, one gap from the edge; 44px by default) instead of running under it.
    if (corner === "bottom-left") el.style.right = `calc(2*${G} + 24px)`;
    el.style.alignItems = corner.endsWith("left") ? "flex-start" : "flex-end";

    this.host.appendChild(el);
    this.corners.set(corner, el);
    return el;
  }

  /**
   * Mount one chrome piece into a corner: after the current occupants, at
   * the corner's edge (`first: true`), or by rank (a number, see
   * {@link CHROME_RANK}): after the pieces of the same or a lower rank and
   * before the rest.
   */
  mount(corner: ChromeCorner, el: HTMLElement, first: boolean | number = false): void {
    el.style.pointerEvents = "auto";
    // Flex children refuse to shrink by default (min-height: auto) — a
    // piece taller than the corner must scroll, not clip unreachably under
    // MapLibre's overflow: hidden host.
    el.style.minHeight = "0";
    el.style.overflowY = "auto";
    const host = this.corner(corner);
    const rank = first === true ? -Infinity : first === false ? Infinity : first;
    this.ranks.set(el, rank);
    const after = Array.from(host.children).find((child) => child !== el && (this.ranks.get(child) ?? Infinity) > rank);
    host.insertBefore(el, after ?? null);
    this.shareRows();
    // A piece arriving in bottom-left after the chrome went up (playback,
    // a live update): MapLibre may have expanded the attribution meanwhile.
    if (corner === "bottom-left") this.collapseCompactAttribution(true);
  }

  /** Take a piece out of its corner (a moved or emptied panel); the corners' shared widths follow. */
  unmount(el: HTMLElement): void {
    el.remove();
    this.shareRows();
  }

  /**
   * Two occupied corners on one edge (top-left and top-right, or the bottom
   * pair) share that edge: each may take at most half the map's width, so
   * on a narrow map — a phone — a legend and the layer panel sit side by
   * side instead of overlapping (ml-aot.111). A corner alone keeps the full
   * width. Pieces wrap their text within the limit.
   */
  private shareRows(): void {
    for (const edge of ["top", "bottom"] as const) {
      const left = this.corners.get(`${edge}-left`);
      const right = this.corners.get(`${edge}-right`);
      const shared = Boolean(left?.childElementCount && right?.childElementCount);
      for (const el of [left, right]) {
        if (!el) continue;
        el.style.maxWidth = shared ? "calc(50% - 15px)" : "";
        for (const child of Array.from(el.children) as HTMLElement[]) {
          child.style.maxWidth = shared ? "100%" : "";
          child.style.boxSizing = shared ? "border-box" : child.style.boxSizing;
        }
      }
    }
  }

  /**
   * Keep MapLibre's compact attribution from covering bottom-left chrome.
   *
   * @remarks
   * On a narrow map (MapLibre's threshold is 640px) the attribution control
   * goes compact and starts EXPANDED until the first drag. Expanded, it wraps
   * across the map's whole bottom edge from the bottom-right corner, above
   * the chrome (z-index 2 vs 1) -- a bottom-left legend on a phone showed only
   * its title (ml-aot.26). The bottom-left corner cannot reserve space for it
   * (the attribution lives in the other corner and shrinks to an (i) button a
   * moment later), so while bottom-left chrome is mounted the attribution
   * starts collapsed, exactly as MapLibre leaves it after a drag. The (i)
   * button still expands it on demand. Same-corner placement past MapLibre's
   * own controls is unchanged. MapLibre's own controls in the bottom-left
   * corner -- the scale bar, by default -- count too (ml-aot.38); its logo
   * alone does not.
   *
   * MapLibre expands it whenever it first goes compact, and an attribution
   * with no text yet never goes compact: one whose credit arrives with a
   * source's data after the chrome went up expanded then, over a bottom-left
   * playback control (UI review L2). So the renderer calls this again after
   * every map data event with `onlyNew`, which collapses only an attribution
   * that went compact since the last call -- MapLibre's expansion, never
   * the reader's (i) toggle.
   *
   * @param onlyNew - Skip attributions already collapsed since they went compact.
   * @returns Whether an expanded attribution was collapsed.
   */
  collapseCompactAttribution(onlyNew = false): boolean {
    if (!this.bottomLeftOccupied()) return false;
    let collapsed = false;
    for (const attribution of this.host.querySelectorAll<HTMLElement>(".maplibregl-ctrl-attrib")) {
      if (!attribution.classList.contains("maplibregl-compact")) {
        this.settled.delete(attribution);
        continue;
      }
      if (onlyNew && this.settled.has(attribution)) continue;
      this.settled.add(attribution);
      if (!attribution.classList.contains("maplibregl-compact-show")) continue;
      attribution.classList.remove("maplibregl-compact-show");
      attribution.removeAttribute("open");
      collapsed = true;
    }
    return collapsed;
  }

  /** Whether anything readable sits in the bottom-left corner. */
  private bottomLeftOccupied(): boolean {
    const chrome = this.corners.get("bottom-left");
    if (chrome && chrome.childElementCount > 0) return true;
    const controls = this.host?.querySelector?.<HTMLElement>(".maplibregl-ctrl-bottom-left");
    if (!controls) return false;
    return [...controls.children].some(
      (child) =>
        !child.classList.contains("maplibregl-ctrl-logo") &&
        !child.querySelector(".maplibregl-ctrl-logo")
    );
  }

  /** Remove every corner container (renderer destroy). */
  destroy(): void {
    for (const el of this.corners.values()) el.remove();
    this.corners.clear();
  }
}
