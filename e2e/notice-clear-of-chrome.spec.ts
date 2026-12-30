/**
 * The on-map notice vs the top corners and popups (UI review L5/W5) —
 * browser verification, which is also the demo
 * (examples/verification/notice-clear-of-chrome.html).
 *
 * @remarks
 * The notice sat top-centre at z-index 5, so on a tablet or a phone it
 * covered a top-corner legend, the params panel and MapLibre's zoom
 * buttons, and it drew over a popup the reader had opened; its close button
 * was 24 px. Only a browser shows the claims: with a legend and navigation
 * top-right and the params panel top-left, the notice's box meets none of
 * their boxes; a popup dragged under the notice is the topmost element
 * where they overlap; on a touch screen the close button is >= 44 px square.
 */
import { test, expect, type Page } from "@playwright/test";

const PAGE = "/examples/verification/notice-clear-of-chrome.html";

async function guard(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    // The fixture's missing data file is the point: its 404 is expected.
    if (m.type() === "error" && !/does-not-exist|404|Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`);
  });
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url) || /^(data|blob):/.test(url)) return route.continue();
    errors.push(`external request (suite must stay hermetic): ${url}`);
    return route.abort();
  });
  return errors;
}

const CHROME = [
  ".ml-map-chrome-top-left > *",
  ".ml-map-chrome-top-right > *",
  ".maplibregl-ctrl-top-left > *",
  ".maplibregl-ctrl-top-right > *",
].join(", ");

/** Every top-corner piece the notice's box meets (by class), or [] when clear. */
const overlaps = (page: Page) =>
  page.evaluate((selector) => {
    const n = document.querySelector(".ml-map-notice")!.getBoundingClientRect();
    return [...document.querySelectorAll<HTMLElement>(selector)]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return false;
        return Math.min(n.right, r.right) - Math.max(n.left, r.left) > 0 && Math.min(n.bottom, r.bottom) - Math.max(n.top, r.top) > 0;
      })
      .map((el) => el.className || el.tagName);
  }, CHROME);

for (const viewport of [
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
]) {
  test(`the notice clears the top corners and sits under popups (${viewport.width}x${viewport.height}, ui-review L5)`, async ({ browser }) => {
    const context = await browser.newContext({ viewport, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    const errors = await guard(page);
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).extrasReady());
    const notice = page.locator(".ml-map-notice");
    await expect(notice).toBeVisible();
    await expect(page.locator(".ml-map-chrome-top-left > *").first()).toBeVisible();
    await expect(page.locator(".ml-map-legend")).toBeVisible();
    await expect(page.locator(".maplibregl-ctrl-zoom-in")).toBeVisible();

    await expect.poll(() => overlaps(page)).toEqual([]);
    // Inside the map, not pushed off it.
    const box = (await notice.boundingBox())!;
    expect(box.y + Math.min(box.height, 40)).toBeLessThan(viewport.height);

    // Touch screens: a 44 px close target (WCAG 2.5.5 / 2.5.8).
    const close = (await notice.getByRole("button").boundingBox())!;
    expect(close.width).toBeGreaterThanOrEqual(44);
    expect(close.height).toBeGreaterThanOrEqual(44);

    // A popup dragged under the notice draws above it.
    await page.waitForSelector(".maplibregl-popup-content");
    const onTop = await page.evaluate(async () => {
      const map = (document.getElementById("map") as any).getMap();
      const n = document.querySelector(".ml-map-notice")!.getBoundingClientRect();
      const host = map.getContainer().getBoundingClientRect();
      const tip = map.project([0, 0]);
      // Put the popup's tip just below the notice's centre (the popup opens above its tip).
      map.panBy([tip.x - (n.left + n.width / 2 - host.left), tip.y - (n.top + n.height / 2 - host.top + 20)], { duration: 0 });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const p = document.querySelector(".maplibregl-popup-content")!.getBoundingClientRect();
      const x = (Math.max(p.left, n.left) + Math.min(p.right, n.right)) / 2;
      const y = (Math.max(p.top, n.top) + Math.min(p.bottom, n.bottom)) / 2;
      const overlap = Math.min(p.right, n.right) > Math.max(p.left, n.left) && Math.min(p.bottom, n.bottom) > Math.max(p.top, n.top);
      return { overlap, top: !!document.elementFromPoint(x, y)?.closest(".maplibregl-popup") };
    });
    expect(onTop.overlap, "fixture drifted: the popup no longer overlaps the notice").toBe(true);
    expect(onTop.top, "the notice draws over the popup").toBe(true);

    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
    await context.close();
  });
}
