/**
 * @file The shared one-popup slot (U7, KTD8) — the single implementation
 * both hosts delegate to, so this file is where the coexistence contract
 * and its close-event ordering are pinned.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const popupInstances: any[] = [];

vi.mock("maplibre-gl", () => {
  const Popup = vi.fn((options?: unknown) => {
    const handlers = new Map<string, Function[]>();
    const element = document.createElement("div");
    const instance = {
      options,
      element,
      html: "",
      getElement: () => element,
      setLngLat: vi.fn().mockReturnThis(),
      setHTML: vi.fn(function (this: any, html: string) {
        this.html = html;
        return this;
      }),
      addTo: vi.fn(function (this: any) {
        document.body.append(element);
        return this;
      }),
      // Real maplibre fires 'close' SYNCHRONOUSLY on remove(), after taking
      // its element out of the page.
      remove: vi.fn(() => {
        element.remove();
        for (const cb of handlers.get("close") ?? []) cb();
      }),
      on: vi.fn((event: string, cb: Function) => {
        handlers.set(event, [...(handlers.get(event) ?? []), cb]);
      }),
    };
    popupInstances.push(instance);
    return instance;
  });
  return { default: { Popup }, Popup };
});

import { PopupSlot } from "../../src/interactions/popup-slot";
import { PopupBuilder } from "../../src/renderer/popup-builder";

const LNGLAT = { lng: 1, lat: 2 } as any;
const container = document.createElement("div");
const canvas = document.createElement("canvas");
canvas.tabIndex = 0;
container.append(canvas);
document.body.append(container);
const MAP = { getContainer: () => container, getCanvas: () => canvas } as any;
const CONTENT = [{ p: [{ text: "hello" }] }] as any;
const HOVER = { closeButton: false, closeOnClick: false, kind: "hover" as const };

describe("PopupSlot", () => {
  beforeEach(() => {
    popupInstances.length = 0;
    vi.clearAllMocks();
  });

  const slots: PopupSlot[] = [];
  afterEach(() => {
    for (const slot of slots.splice(0)) slot.destroy();
    vi.useRealTimers();
  });

  const makeSlot = () => {
    const slot = new PopupSlot(MAP, new PopupBuilder({ trust: "untrusted" }));
    slots.push(slot);
    return slot;
  };

  it("pinned replaces pinned; the synchronous close from remove() never nulls the new popup", () => {
    const slot = makeSlot();
    expect(slot.show(CONTENT, { properties: {} }, LNGLAT)).toBe(true);
    expect(slot.show(CONTENT, { properties: {} }, LNGLAT)).toBe(true);
    expect(popupInstances[0].remove).toHaveBeenCalled();

    // If the old popup's synchronous close had nulled the NEW popup's slot
    // tracking, a hover popup would now wrongly display; it must still be
    // suppressed by the live pinned popup.
    expect(slot.show(CONTENT, { properties: {} }, LNGLAT, HOVER)).toBe(false);
  });

  it("hover never displaces pinned; user dismissal frees the slot", () => {
    const slot = makeSlot();
    slot.show(CONTENT, { properties: {} }, LNGLAT); // pinned
    expect(slot.show(CONTENT, { properties: {} }, LNGLAT, HOVER)).toBe(false);

    popupInstances[0].remove(); // user dismissal fires close → slot freed
    expect(slot.show(CONTENT, { properties: {} }, LNGLAT, HOVER)).toBe(true);
  });

  it("hover replaces hover freely; hideHover removes only hover popups", () => {
    vi.useFakeTimers();
    const slot = makeSlot();
    expect(slot.show(CONTENT, { properties: {} }, LNGLAT, HOVER)).toBe(true);
    expect(slot.show(CONTENT, { properties: {} }, LNGLAT, HOVER)).toBe(true);
    expect(popupInstances[0].remove).toHaveBeenCalled();

    slot.hideHover();
    vi.runAllTimers();
    expect(popupInstances[1].remove).toHaveBeenCalled();

    slot.show(CONTENT, { properties: {} }, LNGLAT); // pinned
    slot.hideHover(); // must NOT touch the pinned popup
    expect(popupInstances[2].remove).not.toHaveBeenCalled();
  });

  it("a hover popup never takes focus; a pinned one does (focusAfterOpen)", () => {
    const slot = makeSlot();
    slot.show(CONTENT, { properties: {} }, LNGLAT, HOVER);
    expect(popupInstances[0].options).toMatchObject({ focusAfterOpen: false });
    popupInstances[0].remove();
    slot.show(CONTENT, { properties: {} }, LNGLAT);
    expect(popupInstances[1].options).toMatchObject({ focusAfterOpen: true });
  });

  it("hideHover waits while the pointer is over the popup, and hides when it leaves (1.4.13)", () => {
    vi.useFakeTimers();
    const slot = makeSlot();
    slot.show(CONTENT, { properties: {} }, LNGLAT, HOVER);
    const popup = popupInstances[0];
    const hovered = vi.spyOn(popup.element, "matches").mockReturnValue(true);
    slot.hideHover();
    vi.runAllTimers();
    expect(popup.remove).not.toHaveBeenCalled();
    hovered.mockReturnValue(false);
    popup.element.dispatchEvent(new MouseEvent("mouseleave"));
    expect(popup.remove).toHaveBeenCalled();
    // The slot is free again: a pinned popup is not suppressed, a hover one shows.
    expect(slot.show(CONTENT, { properties: {} }, LNGLAT, HOVER)).toBe(true);
  });

  it("a deferred hide never removes the popup that replaced it", () => {
    vi.useFakeTimers();
    const slot = makeSlot();
    slot.show(CONTENT, { properties: {} }, LNGLAT, HOVER);
    slot.hideHover();
    slot.show(CONTENT, { properties: {} }, LNGLAT, HOVER);
    vi.runAllTimers();
    expect(popupInstances[1].remove).not.toHaveBeenCalled();
  });

  it("Escape closes a hover popup from anywhere, a pinned one only from inside the map", () => {
    const slot = makeSlot();
    const input = document.createElement("input");
    document.body.append(input);
    const escape = (target: Element) =>
      target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

    slot.show(CONTENT, { properties: {} }, LNGLAT, HOVER);
    escape(input);
    expect(popupInstances[0].remove).toHaveBeenCalled();

    slot.show(CONTENT, { properties: {} }, LNGLAT); // pinned
    escape(input);
    expect(popupInstances[1].remove).not.toHaveBeenCalled();
    escape(canvas);
    expect(popupInstances[1].remove).toHaveBeenCalled();
    input.remove();
  });

  it("closing a pinned popup that held focus returns focus to the map canvas, not <body>", () => {
    const slot = makeSlot();
    slot.show(CONTENT, { properties: {} }, LNGLAT);
    const button = document.createElement("button");
    popupInstances[0].element.append(button);
    button.focus();
    popupInstances[0].remove(); // the close button / Escape
    expect(document.activeElement).toBe(canvas);
  });

  it("destroy removes the Escape listener", () => {
    const slot = makeSlot();
    slot.show(CONTENT, { properties: {} }, LNGLAT, HOVER);
    slot.destroy();
    slot.show(CONTENT, { properties: {} }, LNGLAT, HOVER);
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(popupInstances[1].remove).not.toHaveBeenCalled();
  });

  it("hideHover with an empty slot is a no-op", () => {
    expect(() => makeSlot().hideHover()).not.toThrow();
  });

  it("escapes hostile feature properties under an untrusted policy — the hover path shares click's XSS gate", () => {
    const slot = makeSlot();
    slot.show(
      [{ p: [{ property: "name" }] }] as any,
      { properties: { name: '<img src=x onerror=alert(1)>' } },
      LNGLAT,
      HOVER
    );
    const html = popupInstances[0].html as string;
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });

  it("destroy tears down whatever occupies the slot", () => {
    const slot = makeSlot();
    slot.show(CONTENT, { properties: {} }, LNGLAT);
    slot.destroy();
    expect(popupInstances[0].remove).toHaveBeenCalled();
  });
});
