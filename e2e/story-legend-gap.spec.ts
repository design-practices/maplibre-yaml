/**
 * The story's pinned legend reads `--nolli-corner-gap` (ml-djax.8), as the
 * map's chrome corners do from #352 on: 10 px from the map's edge on a plain
 * page, 8 px on a token host (`data-nolli` + nolli.css), so the two legends
 * and the skinned controls share one inset. The variable is read live, so
 * opting in after the legend drew is enough.
 */
import { test, expect, type Page } from "@playwright/test";

const STORY = "/examples/verification/story-layout/index.html?doc=";

/** Open a story fixture at desktop size with every non-loopback request refused. */
async function open(page: Page, doc: string): Promise<void> {
  await page.route("**/*", (route) =>
    /^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(route.request().url()) ? route.continue() : route.abort()
  );
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(STORY + doc, { waitUntil: "domcontentloaded" });
}

/** Opt the page in: the token stylesheet plus `data-nolli` on the story element. */
async function optIn(page: Page): Promise<void> {
  await page.addStyleTag({ url: "/packages/tokens/dist/nolli.css" });
  await page.locator("ml-scrollytelling").evaluate((el) => el.setAttribute("data-nolli", ""));
  await page.waitForTimeout(100);
}

test("the story legend sits one corner gap from the edge: 10 px, then 8 px on a token host", async ({ page }) => {
  await open(page, "classify");
  await expect(page.locator(".scrolly-legend-panel")).toContainText("5–12", { timeout: 60_000 });

  const read = () =>
    page.evaluate(() => {
      const legend = document.querySelector<HTMLElement>(".scrolly-legend")!;
      const container = document.querySelector<HTMLElement>(".scrolly-map-container")!;
      const map = container.getBoundingClientRect();
      const r = legend.getBoundingClientRect();
      const corner = legend.dataset.corner ?? "";
      // The legend stacks below the map's own chrome in its corner (the params
      // panel here) when there is any, else below the map's top edge. Measured
      // from whichever it sits under, so the number is the gap alone: it holds
      // whether or not the chrome corners themselves read the variable (#352).
      const chrome = container.querySelector<HTMLElement>(`.ml-map-chrome-${corner}`);
      const above = chrome?.childElementCount ? chrome.getBoundingClientRect().bottom : map.top;
      return {
        corner,
        fromEdge: Math.round(corner.endsWith("left") ? r.left - map.left : map.right - r.right),
        gapAbove: Math.round(r.top - above),
      };
    });

  const before = await read();
  expect(before.corner).toMatch(/^top-/);
  expect(before.fromEdge).toBe(10);
  expect(before.gapAbove).toBe(10);

  await optIn(page);
  const after = await read();
  expect(after.corner).toBe(before.corner);
  expect(after.fromEdge).toBe(8);
  expect(after.gapAbove).toBe(8);
});

test("beside the chapter rail the legend sits one gap past the rail's measured outer edge", async ({ page }) => {
  // Left-aligned cards put the legend top-right, open, with the rail on the right.
  await open(page, "legend-left");
  const legend = page.locator(".scrolly-legend");
  await expect(legend).toHaveAttribute("data-corner", "top-right", { timeout: 60_000 });
  await expect(page.locator(".chapter-markers")).toBeVisible();

  const read = () =>
    page.evaluate(() => {
      const r = document.querySelector<HTMLElement>(".scrolly-legend")!.getBoundingClientRect();
      const rail = document.querySelector<HTMLElement>(".chapter-markers")!.getBoundingClientRect();
      return { toRail: Math.round(rail.left - r.right), railWidth: Math.round(rail.width) };
    });
  const before = await read();
  expect(before.railWidth).toBeGreaterThan(0);
  expect(before.toRail).toBe(10);

  await optIn(page);
  expect((await read()).toRail).toBe(8);
});
