/**
 * Bottom-left playback vs MapLibre's compact attribution, after load
 * (UI review L2) — on the null.earth page, which is the demo.
 *
 * @remarks
 * On a phone-width map the renderer collapses MapLibre's compact attribution
 * while bottom-left chrome is mounted (ml-aot.26). It did so once, when the
 * chrome went up — but MapLibre expands a compact attribution again the
 * moment its text first arrives (an empty attribution is never compact):
 * here the coastlines' credit lands with their data, ~140 ms after load,
 * and the expanded attribution wrapped across the playback control in the
 * bottom-left corner. Only a browser shows the claim: once loading settles,
 * every playback button is the topmost element at its centre, and the (i)
 * button still expands the attribution on demand (and it then stays open
 * while tiles keep loading).
 *
 * Runs on every leg: below maplibre-gl 5 the flow and field layers are
 * skipped (flow-field-absence.spec.ts), but the coastlines, their credit and
 * the playback control are the same.
 */
import { test, expect, type Page } from "@playwright/test";
import { ORIGIN, PAGE, guard, editDocument, flowCount, waitReady } from "./null-earth-page";

test.use({ viewport: { width: 390, height: 844 } });

/** The playback buttons not on top at their own centres (what covers them, by class). */
const coveredPlayback = (page: Page) =>
  page.evaluate(() => {
    const buttons = [...document.querySelectorAll<HTMLElement>(".ml-map-playback button")];
    return {
      count: buttons.length,
      covered: buttons
        .map((b) => {
          const r = b.getBoundingClientRect();
          const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return top && (b.contains(top) || top.contains(b)) ? null : (top as HTMLElement | null)?.className || "nothing";
        })
        .filter((x) => x !== null),
    };
  });

test("on a phone the attribution stays collapsed over the bottom-left playback after its credit arrives (ui-review L2)", async ({ page }) => {
  const errors = await guard(page);
  // Keep the particle count SwiftShader-sized.
  await editDocument(page, [flowCount(400)]);
  await page.goto(`${ORIGIN}${PAGE}`);
  await waitReady(page);
  await page.evaluate(async () => {
    const { el } = (window as any).__nullEarth;
    await Promise.all([el.gridReady("wind"), el.gridReady("temp")]);
  });
  // The credit is in the attribution (its arrival is what re-expanded it) ...
  const attrib = page.locator(".maplibregl-ctrl-attrib");
  await expect(attrib).toContainText("Natural Earth");
  await expect(attrib).toHaveClass(/maplibregl-compact\b/);
  // ... and once loading has settled it is still collapsed.
  await page.waitForTimeout(1000);
  await expect(attrib).not.toHaveClass(/maplibregl-compact-show/);

  const { count, covered } = await coveredPlayback(page);
  expect(count).toBeGreaterThan(0);
  expect(covered, "playback buttons covered after load").toEqual([]);

  // The (i) button still opens it, and loading tiles don't snap it shut again.
  await page.locator(".maplibregl-ctrl-attrib-button").click();
  await expect(attrib).toHaveClass(/maplibregl-compact-show/);
  await page.evaluate(() => (window as any).__nullEarth.map.zoomTo(2.2, { duration: 0 }));
  await page.waitForTimeout(1000);
  await expect(attrib).toHaveClass(/maplibregl-compact-show/);

  // Below maplibre-gl 5 each flow/field layer reports its floor (flow-field-absence.spec.ts proves those); nothing else may.
  const unexpected = errors.filter((e) => !/Layer `[\w-]+` isn't drawn: (flow|field) layers need maplibre-gl 5\.0 or later/.test(e));
  expect(unexpected, `page errors:\n${unexpected.join("\n")}`).toEqual([]);
});
