import { describe, it, expect } from "vitest";
import { addChromeRules } from "../../src/renderer/chrome-sheet";

/** The chrome sheet's text as jsdom sees it (a <style>, no constructable sheets). */
const css = () => [...document.head.querySelectorAll("style")].map((s) => s.textContent).join("");

describe("addChromeRules (ml-djax.5)", () => {
  it("writes each rule layered with its values and unlayered as revert-layer, per property", () => {
    addChromeRules([[".t-box", "display:block;padding:8px 12px;color:#333"]]);
    expect(css()).toContain("@layer nolli.base{.t-box{display:block;padding:8px 12px;color:#333}}");
    expect(css()).toContain(".t-box{display:revert-layer;padding:revert-layer;color:revert-layer}");
    expect(css()).not.toContain("all:revert-layer");
  });

  it("a colon inside a value (url(http://…), a var() fallback) is part of the value, not a new property", () => {
    addChromeRules([[".t-url", "background:url(http://x/y.png);width:var(--w,12px)"]]);
    expect(css()).toContain(".t-url{background:url(http://x/y.png);width:var(--w,12px)}");
    expect(css()).toContain(".t-url{background:revert-layer;width:revert-layer}");
  });

  it("the same rules twice add nothing; new rules extend the one sheet", () => {
    const before = css();
    addChromeRules([[".t-box", "display:block;padding:8px 12px;color:#333"]]);
    expect(css()).toBe(before);
    addChromeRules([[".t-more", "gap:4px"]]);
    expect(css()).toContain(before);
    expect(css()).toContain("@layer nolli.base{.t-more{gap:4px}}.t-more{gap:revert-layer}");
    expect(document.head.querySelectorAll("style")).toHaveLength(1);
  });
});
