/**
 * The chrome sheet (ml-djax.5): the legend's box and swatch geometry moved
 * from inline styles into one stylesheet per document (the corners keep inline styles reading --nolli-corner-gap),
 * in `@layer nolli` plus an unlayered `revert-layer` of the same properties.
 *
 * Neutrality for pages without the token stylesheet is e2e/chrome-look.spec.ts
 * (unchanged, four window sizes). This checks what the move adds:
 *
 * - one adopted sheet, however many corners and legends draw;
 * - a hostile page stylesheet (the spike's: global details, summary, div,
 *   span, * rules) changes nothing the legend or the corners compute;
 * - the override path: a page rule on a property that was never inline
 *   still applies (as before), and a rule one compound stronger than the
 *   chrome's overrides the box (inline styles never allowed that);
 * - on a token host (`data-nolli` + nolli.css) the corners sit on the 8 px
 *   grid and the legend takes the token surface, text and type;
 * - a story's pinned legend (outside any <ml-map>) still sizes its swatches.
 */
import { test, expect, type Page } from "@playwright/test";

const PAGE = "/examples/verification/chrome-look.html";
const STORY = "/examples/verification/story-layout/index.html?doc=classify";

async function open(page: Page, path = PAGE): Promise<void> {
  await page.route("**/*", (route) =>
    /^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(route.request().url()) ? route.continue() : route.abort()
  );
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(path, { waitUntil: "domcontentloaded" });
}

async function openMap(page: Page): Promise<void> {
  await open(page);
  await expect(page.locator(".maplibre-legend")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(".ml-map-params:not(.ml-map-playback)")).toBeVisible();
  await page.waitForTimeout(300);
}

/** What the legend and the corners compute. */
const read = (page: Page) =>
  page.evaluate(() => {
    const legend = document.querySelector<HTMLElement>(".maplibre-legend")!;
    const map = document.querySelector("ml-map")!.getBoundingClientRect();
    const s = getComputedStyle(legend);
    const r = legend.getBoundingClientRect();
    const swatch = legend.querySelector(".legend-symbol")!;
    const sw = getComputedStyle(swatch);
    const corner = getComputedStyle(legend.closest(".ml-map-chrome")!);
    return {
      legend: {
        background: s.backgroundColor,
        color: s.color,
        padding: s.padding,
        radius: s.borderTopLeftRadius,
        shadow: s.boxShadow,
        font: `${s.fontSize}/${s.lineHeight} ${s.fontFamily}`,
        display: s.display,
        width: Math.round(r.width),
        height: Math.round(r.height),
        fromRight: Math.round(map.right - r.right),
      },
      swatch: { w: sw.width, h: sw.height, bg: sw.backgroundColor, radius: sw.borderTopLeftRadius, display: sw.display },
      corner: { position: corner.position, gap: corner.gap, pointerEvents: corner.pointerEvents, display: corner.display },
    };
  });

test("one chrome sheet per document, adopted, holding the legend's rules; the corners stay inline, reading the gap", async ({ page }) => {
  await openMap(page);
  const sheets = await page.evaluate(() =>
    document.adoptedStyleSheets
      .map((sheet) => [...sheet.cssRules].map((r) => r.cssText).join("\n"))
      .filter((text) => text.includes(".maplibre-legend"))
  );
  expect(sheets).toHaveLength(1);
  // The sub-layer, so a theme in nolli.theme can outrank these (a layer's own rules beat its sub-layers).
  expect(sheets[0]).toContain("@layer nolli.base");
  expect(sheets[0]).toContain(".legend-symbol");
  // Constructable sheets in a real browser: no <style> fallback. (Read the
  // DOM directly: Playwright's text matcher skips <style>, so a locator with
  // hasText would count 0 whether or not the fallback fired.)
  const fallbacks = await page.evaluate(
    () => [...document.querySelectorAll("style")].filter((s) => s.textContent?.includes(".maplibre-legend")).length
  );
  expect(fallbacks).toBe(0);
  // The corners keep inline styles (entry headroom), reading --nolli-corner-gap.
  const corner = await page.locator(".ml-map-chrome-top-right").getAttribute("style");
  expect(corner).toContain("gap: var(--nolli-corner-gap,10px)");
});

test("a hostile page stylesheet changes nothing the legend or the corners compute", async ({ page }) => {
  await openMap(page);
  const clean = await read(page);
  await page.addStyleTag({ url: "/examples/verification/chrome-spike/hostile.css" });
  await page.waitForTimeout(200);
  const hostile = await read(page);
  // Positive control: the hostile sheet did load and does reach the legend
  // on a property that was never inline (`details { margin: 30px }`).
  expect(await page.locator(".maplibre-legend").evaluate((el) => getComputedStyle(el).marginTop)).toBe("30px");
  // The formerly-inline properties are shielded, as inline styles shielded them.
  expect(hostile.legend.background).toBe(clean.legend.background);
  expect(hostile.legend.padding).toBe(clean.legend.padding);
  expect(hostile.legend.radius).toBe(clean.legend.radius);
  expect(hostile.legend.shadow).toBe(clean.legend.shadow);
  expect(hostile.legend.font).toBe(clean.legend.font);
  expect(hostile.legend.color).toBe(clean.legend.color);
  // (Margins were never inline, so the hostile `details { margin }` moves the legend as it always did.)
  expect(hostile.swatch).toEqual(clean.swatch);
  expect(hostile.corner).toEqual(clean.corner);
});

test("the override path: a never-inline property still takes page CSS; a stronger rule now overrides the box", async ({ page }) => {
  await openMap(page);
  await page.addStyleTag({
    content: ".maplibre-legend { border-left: 3px solid rgb(200, 0, 0); } body .maplibre-legend { background: rgb(1, 2, 3); }",
  });
  const s = await page.locator(".maplibre-legend").evaluate((el) => {
    const c = getComputedStyle(el);
    return { border: c.borderLeft, background: c.backgroundColor };
  });
  expect(s.border).toBe("3px solid rgb(200, 0, 0)");
  expect(s.background).toBe("rgb(1, 2, 3)");
});

test("a token host (data-nolli + nolli.css): corners on the 8 px grid, the legend on the token surface, text and type", async ({ page }) => {
  await openMap(page);
  const before = await read(page);
  expect(before.legend.fromRight).toBe(10);
  expect(before.corner.gap).toBe("10px");
  // The sheet's var()s are live, so opting in after the chrome drew is enough.
  await page.addStyleTag({ url: "/packages/tokens/dist/nolli.css" });
  await page.locator("ml-map").evaluate((el) => el.setAttribute("data-nolli", ""));
  await page.waitForTimeout(100);
  const after = await read(page);
  expect(await page.locator("ml-map").getAttribute("data-nolli")).toBe("");
  expect(after.corner.gap).toBe("8px");
  expect(after.legend.fromRight).toBe(8);
  expect(after.legend.background).toBe("rgb(255, 255, 255)"); // --nolli-surface (light), opaque
  expect(after.legend.color).toBe("rgb(30, 30, 30)"); // --nolli-text (light)
  expect(after.legend.font).toMatch(/^12px\/16px system-ui/); // --nolli-type-leading-s, --nolli-font
  // What equals its token is unchanged.
  expect(after.legend.padding).toBe(before.legend.padding);
  expect(after.legend.radius).toBe(before.legend.radius);
  expect(after.legend.shadow).toBe(before.legend.shadow);
});

test("a story's pinned legend, outside any <ml-map>, still draws sized swatches from the sheet", async ({ page }) => {
  await open(page, STORY);
  const panel = page.locator(".scrolly-legend-panel");
  await expect(panel).toContainText("5–12", { timeout: 60_000 });
  const swatches = await panel.locator(".legend-symbol").evaluateAll((els) =>
    els.map((el) => {
      const s = getComputedStyle(el);
      return { w: s.width, h: s.height, bg: s.backgroundColor, display: s.display };
    })
  );
  expect(swatches.length).toBeGreaterThanOrEqual(4);
  for (const s of swatches) {
    // A flex item: inline-block computes to block, as it did inline.
    expect(s).toMatchObject({ w: "12px", h: "12px", display: "block" });
    expect(s.bg).not.toBe("rgba(0, 0, 0, 0)");
  }
});
