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

/**
 * What the params panel and playback compute (ml-djax.9): the properties that
 * were inline, which the sheet now carries and its revert-layer half shields.
 */
const readParams = (page: Page) =>
  page.evaluate(() => {
    const panel = document.querySelector<HTMLElement>(".ml-map-params:not(.ml-map-playback)")!;
    const box = (el: Element) => {
      const s = getComputedStyle(el);
      return {
        background: s.backgroundColor,
        color: s.color,
        padding: s.padding,
        radius: s.borderTopLeftRadius,
        shadow: s.boxShadow,
        font: `${s.fontSize}/${s.lineHeight} ${s.fontWeight} ${s.fontFamily}`,
        minWidth: s.minWidth,
        boxSizing: s.boxSizing,
      };
    };
    const row = (el: Element) => {
      const s = getComputedStyle(el);
      return { display: s.display, margin: s.margin, minHeight: s.minHeight, gap: s.gap, alignItems: s.alignItems };
    };
    // A layer's row: on every maplibre-gl leg (the page's time parameter is
    // playback's, and its boolean one needs 5.6). Range and select rows are
    // the unit tests' and the computed-style comparison in the PR.
    const layer = panel.querySelector(".ml-map-params-layer")!;
    const caption = getComputedStyle(layer.querySelector('[data-part="label"]')!);
    return {
      panel: box(panel),
      layerRow: row(layer),
      layerLabel: { display: caption.display, weight: caption.fontWeight },
      playback: box(document.querySelector(".ml-map-playback")!),
    };
  });

test("the params panel: its anatomy and rules in the one sheet; playback's box still inline (ml-djax.9)", async ({ page }) => {
  await openMap(page);
  const panel = page.locator(".ml-map-params:not(.ml-map-playback)");
  await expect(panel).toHaveAttribute("data-part", "root");
  expect(await panel.getAttribute("style")).toBeNull();
  expect(await panel.locator('.ml-map-params-layer[data-part="field"][data-kind="toggle"]').count()).toBeGreaterThan(0);
  const sheets = await page.evaluate(() =>
    document.adoptedStyleSheets
      .map((sheet) => [...sheet.cssRules].map((r) => r.cssText).join("\n"))
      .filter((text) => text.includes(".ml-map-params-row"))
  );
  expect(sheets).toHaveLength(1);
  expect(sheets[0]).toContain(".maplibre-legend"); // the legend's sheet, not a second one
  expect(await page.locator(".ml-map-playback").getAttribute("style")).toContain("padding: 8px 12px");
});

test("a hostile page stylesheet changes none of the params panel's formerly-inline properties", async ({ page }) => {
  await openMap(page);
  const clean = await readParams(page);
  await page.addStyleTag({ url: "/examples/verification/chrome-spike/hostile.css" });
  // Bare element rules aimed at what was inline on the panel and its rows
  // (hostile.css has none for <label>, and none on these <div> properties).
  await page.addStyleTag({
    content:
      "label { display: inline; margin: 9px; min-height: 0; gap: 0; } div { padding: 0; background: red; min-width: 0; border-radius: 0; }",
  });
  await page.waitForTimeout(200);
  const hostile = await readParams(page);
  // Positive control: the hostile `span { margin }` reaches a layer row's caption, a property never inline.
  expect(
    await page
      .locator('.ml-map-params-layer [data-part="label"]')
      .first()
      .evaluate((el) => getComputedStyle(el).marginTop)
  ).toBe("10px");
  // A checkbox caption had no style of its own (it was plain text), and still has none.
  expect(clean.layerLabel.weight).toBe("400");
  expect(hostile.panel).toEqual(clean.panel);
  expect(hostile.layerRow).toEqual(clean.layerRow);
  expect(hostile.layerLabel).toEqual(clean.layerLabel);
  // Playback's inline box is unchanged; its min-width was never inline, so `div { min-width }` reaches it, as on main.
  expect({ ...hostile.playback, minWidth: "" }).toEqual({ ...clean.playback, minWidth: "" });
});

test("the override path reaches the params panel: a rule one compound stronger restyles its box and rows", async ({ page }) => {
  await openMap(page);
  await page.addStyleTag({
    content:
      "body .ml-map-params { background: rgb(1, 2, 3); } body .ml-map-params-row { margin: 7px 0; } body .ml-map-params-label { font-weight: 300; }",
  });
  const s = await readParams(page);
  expect(s.panel.background).toBe("rgb(1, 2, 3)");
  expect(s.layerRow.margin).toBe("7px 0px");
  expect(s.layerLabel.weight).toBe("300");
  // Playback's box is still inline, so the same rule does not reach it.
  expect(s.playback.background).not.toBe("rgb(1, 2, 3)");
});

test("a token host: the params panel takes the token surface, text and type; playback keeps its inline box", async ({ page }) => {
  await openMap(page);
  const before = await readParams(page);
  await page.addStyleTag({ url: "/packages/tokens/dist/nolli.css" });
  await page.locator("ml-map").evaluate((el) => el.setAttribute("data-nolli", ""));
  await page.waitForTimeout(100);
  const after = await readParams(page);
  expect(after.panel.background).toBe("rgb(255, 255, 255)"); // --nolli-surface (light), opaque
  expect(after.panel.color).toBe("rgb(30, 30, 30)"); // --nolli-text (light)
  expect(after.panel.font).toMatch(/^12px\/16px 400 system-ui/); // --nolli-type-leading-s, --nolli-font
  expect(after.panel.padding).toBe(before.panel.padding);
  expect(after.panel.radius).toBe(before.panel.radius);
  expect(after.panel.shadow).toBe(before.panel.shadow);
  expect(after.layerRow).toEqual(before.layerRow); // no token rule touches the rows
  expect(after.playback).toEqual(before.playback);
});
