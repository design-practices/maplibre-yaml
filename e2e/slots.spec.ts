/**
 * <ml-map> slots (U9) — browser verification, which is also the demo.
 *
 * @remarks
 * The unit suites prove slot children are collected, handed to the
 * renderer, and parked across teardown. What only a real browser proves:
 * the author markup actually lands in the same corner as the built-in
 * legend and params panel and stacks with them WITHOUT overlapping (KTD10),
 * the buttons drive the live map (the behavior FullPageMap's hand-rolled
 * chrome never had), and everything survives reload() of an inline-YAML
 * document — whose script the pre-0.7 `innerHTML = ""` wipe destroyed.
 */
import { test, expect, type Page } from "@playwright/test";

const PAGE = "/examples/verification/12-slots.html";

/** Fail the test on any page error or off-origin request (hermeticity). */
async function guard(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url) || url.startsWith("data:")) {
      return route.continue();
    }
    errors.push(`external request (suite must stay hermetic): ${url}`);
    return route.abort();
  });
  return errors;
}

async function waitForChrome(page: Page) {
  // Slot children mount on the map's load, after the built-in chrome.
  await page.waitForFunction(
    () =>
      document.querySelector(".ml-map-chrome-top-right #controls") !== null &&
      document.querySelector(".ml-map-chrome-bottom-left #caption") !== null,
    undefined,
    { timeout: 60_000 }
  );
}

const zoom = (page: Page) =>
  page.evaluate(() => (document.getElementById("map") as any).getMap().getZoom());

test("slot children stack with the legend and params panel, and drive the map", async ({ page }) => {
  const errors = await guard(page);
  await page.goto(PAGE, { waitUntil: "domcontentloaded" });
  await waitForChrome(page);

  // One corner, registration order: legend, params panel, author controls.
  const order = await page.evaluate(() =>
    Array.from(document.querySelector(".ml-map-chrome-top-right")!.children).map((c) =>
      c.classList.contains("ml-map-legend")
        ? "legend"
        : c.querySelector(".ml-map-params")
          ? "params"
          : c.id
    )
  );
  expect(order).toEqual(["legend", "params", "controls"]);

  // Stacked, not overlapping: each piece starts below the previous one.
  const boxes = await page.evaluate(() =>
    Array.from(document.querySelector(".ml-map-chrome-top-right")!.children).map((c) => {
      const r = c.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, height: r.height };
    })
  );
  for (const box of boxes) expect(box.height).toBeGreaterThan(0);
  for (let i = 1; i < boxes.length; i++) {
    expect(boxes[i].top).toBeGreaterThanOrEqual(boxes[i - 1].bottom);
  }

  // The buttons work against the live map.
  const start = await zoom(page);
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect.poll(() => zoom(page)).toBeCloseTo(start + 1, 5);
  await page.getByRole("button", { name: "Reset view" }).click();
  await expect.poll(() => zoom(page)).toBeCloseTo(start, 5);

  expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
});

test("reload() of an inline-YAML document keeps its map, its script and its slot children", async ({ page }) => {
  const errors = await guard(page);
  await page.goto(PAGE, { waitUntil: "domcontentloaded" });
  await waitForChrome(page);
  const firstMap = await page.evaluate(() => {
    const map = (document.getElementById("map") as any).getMap();
    (window as any).__firstMap = map;
    return Boolean(map);
  });
  expect(firstMap).toBe(true);
  const slotNodes = await page.evaluate(() => {
    (window as any).__slotNodes = [document.getElementById("controls"), document.getElementById("caption")];
    return (window as any).__slotNodes.every(Boolean);
  });
  expect(slotNodes).toBe(true);

  // reload() re-reads the inline script and applies it as an update (live
  // documents, 0.10): the element answers with ml-map:update-applied.
  const applied = page.evaluate(
    () =>
      new Promise<{ summary: { rebuild: boolean; failures: unknown[] } }>((resolve) => {
        document
          .getElementById("map")!
          .addEventListener("ml-map:update-applied", (e) => resolve((e as CustomEvent).detail), { once: true });
      })
  );
  await page.getByRole("button", { name: "Reload" }).click();
  const { summary } = await applied;
  expect(summary.rebuild).toBe(false);
  expect(summary.failures).toEqual([]);

  // The SAME map (nothing was torn down) ... and it settles: reload() also
  // retries sources, so loaded() can be false for a moment after the event.
  expect(
    await page.evaluate(() => (document.getElementById("map") as any).getMap() === (window as any).__firstMap)
  ).toBe(true);
  await expect
    .poll(() => page.evaluate(() => (document.getElementById("map") as any).getMap().loaded()), { timeout: 10_000 })
    .toBe(true);
  // ... the inline script still there, and the same author elements still in their corners.
  await waitForChrome(page);
  expect(await page.locator("ml-map script[type='text/yaml']").count()).toBe(1);
  expect(await page.locator("#controls").count()).toBe(1);
  expect(
    await page.evaluate(() => {
      const [controls, caption] = (window as any).__slotNodes;
      return controls === document.getElementById("controls") && caption === document.getElementById("caption");
    })
  ).toBe(true);
  expect(await page.locator("canvas.maplibregl-canvas").count()).toBe(1);

  // The same button elements (listeners intact) still drive the map.
  const start = await zoom(page);
  await page.getByRole("button", { name: "Zoom out" }).click();
  await expect.poll(() => zoom(page)).toBeCloseTo(start - 1, 5);

  expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
});

/**
 * UI review L1: the CDN entry (register.js) never imported components/styles.ts,
 * so the rule hiding unmounted slot children was never on the page. On an
 * invalid document the slot children stayed in normal flow above the error
 * card — their text visible, the card pushed out of the element, the page
 * scrolling. Only the card may show, inside the element.
 */
for (const viewport of [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
]) {
  test(`an invalid document's error card hides the slot children and fits the element (${viewport.width}x${viewport.height}, ui-review L1)`, async ({
    page,
  }) => {
    const errors = await guard(page);
    await page.setViewportSize(viewport);
    await page.goto("/examples/verification/slots-error-card.html", { waitUntil: "domcontentloaded" });
    const card = page.locator("ml-map .ml-map-error");
    await expect(card).toBeVisible({ timeout: 60_000 });

    for (const id of ["controls", "caption", "more", "legend"]) {
      await expect(page.locator(`#${id}`), `slot child #${id} shows beside the error card`).toBeHidden();
    }

    const geometry = await page.evaluate(() => {
      const host = document.getElementById("map")!.getBoundingClientRect();
      const c = document.querySelector("ml-map .ml-map-error")!.getBoundingClientRect();
      const se = document.scrollingElement!;
      return { host, card: c, scrolls: se.scrollHeight > se.clientHeight + 1 };
    });
    expect(geometry.card.top).toBeGreaterThanOrEqual(geometry.host.top - 1);
    expect(geometry.card.bottom).toBeLessThanOrEqual(geometry.host.bottom + 1);
    expect(geometry.scrolls, "the page scrolls under the error card").toBe(false);

    // The validation error is logged to the console by design; nothing else may be.
    expect(errors.filter((e) => !e.startsWith("console:")), `page errors:\n${errors.join("\n")}`).toEqual([]);
  });
}
