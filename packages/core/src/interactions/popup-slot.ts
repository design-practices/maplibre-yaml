/**
 * @file The one-popup slot both interaction hosts share (U7, KTD8)
 * @module @maplibre-yaml/core/interactions
 *
 * @description
 * Popup lifecycle used to be host-owned prose ("mirror the other file"); U7's
 * pinned-vs-hover coexistence quadrupled that duplicated block, so the state
 * machine now lives here once and both hosts (`attachInteractions` and the
 * renderer's `EventHandler`) delegate to it.
 *
 * The contract: ONE popup at a time. A `pinned` popup (click, the default
 * kind) owns the slot until the *user* dismisses it — close button or
 * `closeOnClick` — which frees the slot via the popup's `close` event. A
 * `hover` popup never displaces a pinned one ({@link show} returns `false`)
 * and is itself replaced freely. {@link hideHover} dismisses only a hover
 * popup; a pinned popup's dismissal belongs to the user, never to
 * mouseleave.
 *
 * Keyboard and pointer access (WCAG 3.2.1, 1.4.13, 2.4.3): a hover popup
 * never takes focus (the reader may be typing elsewhere on the page); a
 * pinned one does, as MapLibre's default. Escape dismisses a hover popup
 * from anywhere and a pinned one from inside the map. A hover popup's
 * dismissal waits until the pointer has left the popup too, so its links
 * can be reached and clicked. A pinned popup whose closing drops focus hands
 * it to the map canvas rather than leaving it on `<body>`.
 *
 * Ordering note (pinned with a unit test here): maplibre's `Popup.remove()`
 * fires `close` SYNCHRONOUSLY, so the old popup's close handler runs while
 * `active` still points at it — the `active === popup` guard makes that a
 * correct null, and the new popup is assigned afterwards. Reordering the
 * assignment above the `remove()` would let the old handler null the fresh
 * popup.
 */

import type { Map as MapLibreMap, LngLat } from "maplibre-gl";
import { Popup } from "../renderer/maplibre-interop";
import { liftPopup } from "../renderer/chrome-layout";
import type { PopupBuilder } from "../renderer/popup-builder";
import type { PopupContent } from "./types";
import type { ShowPopupOptions } from "./types";

export class PopupSlot {
  private active: Popup | null = null;
  private kind: "pinned" | "hover" = "pinned";

  constructor(
    private readonly map: MapLibreMap,
    private readonly popupBuilder: PopupBuilder
  ) {
    document.addEventListener("keydown", this.onKey);
  }

  /** Escape: a hover popup from anywhere, a pinned one from inside the map. */
  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.key === "Escape" && (this.kind === "hover" || this.map.getContainer().contains(e.target as Node))) {
      this.active?.remove();
    }
  };

  /**
   * Show a popup, subject to the slot contract.
   *
   * @returns `false` when suppressed (a hover popup while a pinned one is
   * open), `true` when the popup was actually shown — callers deduping "have
   * I shown this feature" must only record on `true`.
   */
  show(
    content: PopupContent,
    feature: any,
    lngLat: LngLat,
    options?: ShowPopupOptions
  ): boolean {
    const kind = options?.kind ?? "pinned";
    if (kind === "hover" && this.active && this.kind === "pinned") return false;

    this.active?.remove();
    const html = this.popupBuilder.build(content, feature?.properties ?? {});
    const popup = liftPopup(
      new Popup({
        ...(options?.closeButton !== undefined ? { closeButton: options.closeButton } : {}),
        ...(options?.closeOnClick !== undefined ? { closeOnClick: options.closeOnClick } : {}),
        focusAfterOpen: kind !== "hover",
      })
    )
      .setLngLat(lngLat)
      .setHTML(html)
      .addTo(this.map);
    // User dismissal frees the slot — what lets hover popups resume after a
    // pin. The identity guard also makes the synchronous close fired by the
    // remove() above a correct no-op for the popup replacing it.
    // A pinned popup took focus when it opened: if closing it dropped focus
    // to <body> (its close button, Escape), the map canvas gets it back.
    popup.on("close", () => {
      if (this.active !== popup) return;
      this.active = null;
      if (kind === "pinned" && document.activeElement === document.body) this.map.getCanvas().focus();
    });
    this.active = popup;
    this.kind = kind;
    return true;
  }

  /**
   * Dismiss the current HOVER popup only — after a short grace, and not
   * while the pointer is over the popup itself (it goes when the pointer
   * leaves it): the pointer can move onto it to reach its links (1.4.13).
   */
  hideHover(): void {
    const popup = this.active;
    if (!popup || this.kind !== "hover") return;
    const el = popup.getElement();
    const hide = () => {
      if (this.active === popup && !el.matches(":hover")) popup.remove();
    };
    el.addEventListener("mouseleave", hide);
    setTimeout(hide, 250);
  }

  /** Tear down whatever occupies the slot (host destroy/reload). */
  destroy(): void {
    const popup = this.active;
    this.active = null;
    popup?.remove();
    document.removeEventListener("keydown", this.onKey);
  }
}
