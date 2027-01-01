/**
 * The story's pinned legend reads `--nolli-corner-gap` (ml-djax.8), as the
 * map's chrome corners do: 10 px from the map's edge on a plain page, 8 px on
 * a token host (`data-nolli` + nolli.css), so the two legends and the skinned
 * controls share one inset. The variable is read live, so opting in after
 * the legend drew is enough.
 */
import { test, expect } from "@playwright/test";

const STORY = "/examples/verification/story-layout/index.html?doc=classify";

test("the story legend sits one corner gap from the edge: 10 px, then 8 px on a token host", async ({ page }) => {
  await page.route("**/*", (route) =>
    /^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(route.request().url()) ? route.continue() : route.abort()
  );
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(STORY, { waitUntil: "domcontentloaded" });
  const panel = page.locator(".scrolly-legend-panel");
  await expect(panel).toContainText("5–12", { timeout: 60_000 });

  const read = () =>
    page.evaluate(() => {
      const legend = document.querySelector<HTMLElement>(".scrolly-legend")!;
      const map = document.querySelector<HTMLElement>(".scrolly-map-container")!.getBoundingClientRect();
      const r = legend.getBoundingClientRect();
      const corner = legend.dataset.corner ?? "";
      return {
        corner,
        fromEdge: Math.round(corner.endsWith("left") ? r.left - map.left : map.right - r.right),
        fromTop: Math.round(r.top - map.top),
      };
    });

  const before = await read();
  expect(before.corner).toMatch(/^top-/);
  expect(before.fromEdge).toBe(10);

  await page.addStyleTag({ url: "/packages/tokens/dist/nolli.css" });
  await page.locator("ml-scrollytelling").evaluate((el) => el.setAttribute("data-nolli", ""));
  await page.waitForTimeout(100);
  const after = await read();
  expect(after.corner).toBe(before.corner);
  expect(after.fromEdge).toBe(8);
  // The top inset is the gap plus whatever MapLibre's controls and the map's
  // chrome occupy in that corner; only the gap changed, so it moved up by 2.
  expect(after.fromTop).toBe(before.fromTop - 2);
});
