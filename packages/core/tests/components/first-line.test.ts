/**
 * The first-line card and notice (ml-7qa.5 U4): what shows when the
 * catalogue (`chunks/messages.js`) can't load. Review P3-3, P3-4: the card
 * keeps an error's line and the "how to configure" pointer; the notice
 * dedupes, caps, dismisses and honours the host's position variables.
 */
import { describe, it, expect } from "vitest";
import { BareNotice, bareErrorCard } from "../../src/components/first-line";

describe("bareErrorCard", () => {
  it("says the line an error is on, unless its message already does", () => {
    const card = bareErrorCard(document, {
      title: "The map's document has a problem",
      errors: [
        { path: "config.zoom", message: "Expected a number", line: 5 },
        { path: "", message: "YAML syntax error at line 2, column 3", line: 2 },
      ],
    });
    expect(card.textContent).toContain("config.zoom: Expected a number (line 5)");
    expect(card.textContent).toContain("YAML syntax error at line 2, column 3");
    expect(card.textContent).not.toContain("(line 2)");
  });

  it("with showHelp, says how to give the element a document", () => {
    const card = bareErrorCard(document, { title: "The map's document has a problem", errors: [{ path: "", message: "No configuration provided." }], showHelp: true });
    expect(card.textContent).toContain('src="map.yaml"');
  });
});

describe("BareNotice", () => {
  const host = () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    return el;
  };

  it("lists a line once, and six at most, then how many more", () => {
    const el = host();
    const notice = new BareNotice(el);
    notice.add("same", "failure");
    notice.add("same", "failure");
    for (let i = 0; i < 8; i++) notice.add(`line ${i}`, "failure");
    const items = el.querySelectorAll(".ml-map-notice li");
    expect(items).toHaveLength(7);
    expect(items[6]!.textContent).toBe("…and 3 more (see the browser console).");
  });

  it("can be dismissed, and a new line brings it back", () => {
    const el = host();
    const notice = new BareNotice(el);
    notice.add("first", "failure");
    (el.querySelector(".ml-map-notice button") as HTMLButtonElement).click();
    expect(el.querySelector(".ml-map-notice")).toBeNull();
    notice.add("second", "failure");
    expect(el.querySelector(".ml-map-notice")!.textContent).toContain("second");
  });

  it("is placed by the host's --ml-map-notice-* variables, as the notice is", () => {
    const el = host();
    new BareNotice(el).add("x", "failure");
    const style = (el.querySelector(".ml-map-notice") as HTMLElement).getAttribute("style")!;
    for (const name of ["--ml-map-notice-top", "--ml-map-notice-left", "--ml-map-notice-transform", "--ml-map-notice-max-width"]) {
      expect(style).toContain(name);
    }
  });
});
