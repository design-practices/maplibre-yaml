import { describe, it, expect, vi } from "vitest";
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

describe("addChromeRules: a media condition, and one sheet across chunks (ml-djax.12)", () => {
  it("wraps both halves in the media condition when one is given", () => {
    addChromeRules([[".t-touch", "width:44px"]], "(pointer:coarse)");
    expect(css()).toContain("@media (pointer:coarse){@layer nolli.base{.t-touch{width:44px}}.t-touch{width:revert-layer}}");
    // The same rules without the condition are new rules, not a repeat of the media block.
    addChromeRules([[".t-touch", "width:44px"]]);
    expect(css()).toContain("}}@layer nolli.base{.t-touch{width:44px}}.t-touch{width:revert-layer}");
  });

  it("a second copy of the module (another chunk's) adds to the same sheet", async () => {
    // Each on-demand chunk bundles its own copy: a fresh module instance stands in for one.
    vi.resetModules();
    const copy = await import("../../src/renderer/chrome-sheet");
    expect(copy.addChromeRules).not.toBe(addChromeRules);
    const before = css();
    copy.addChromeRules([[".t-other-chunk", "gap:2px"]]);
    expect(document.head.querySelectorAll("style")).toHaveLength(1);
    expect(css()).toContain(before);
    expect(css()).toContain(".t-other-chunk{gap:2px}");
    // The first copy's next rule keeps the second copy's.
    addChromeRules([[".t-back", "gap:3px"]]);
    expect(css()).toContain(".t-other-chunk{gap:2px}");
    expect(document.head.querySelectorAll("style")).toHaveLength(1);
  });
});
