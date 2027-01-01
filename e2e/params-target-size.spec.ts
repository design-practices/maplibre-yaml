/**
 * The params panel's checkbox rows (a layer's toggle, a boolean parameter)
 * are at least 24 × 24 CSS px targets, WCAG 2.2 2.5.8 (ml-djax.6). They
 * were 19 px tall at a 23 px pitch, under the minimum even counting the
 * spacing exception; the chrome spike (e2e/chrome-spike.spec.ts) measured
 * it. The whole <label> is the target, so its box is what is measured, and
 * clicking anywhere on it toggles the checkbox.
 * Page: examples/verification/chrome-look.html.
 */
import { test, expect } from "@playwright/test";

test("every checkbox row in the params panel is a target at least 24 × 24, and adjacent rows do not overlap", async ({ page }) => {
  await page.route("**/*", (route) =>
    /^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(route.request().url()) ? route.continue() : route.abort()
  );
  await page.goto("/examples/verification/chrome-look.html", { waitUntil: "domcontentloaded" });
  const panel = page.locator(".ml-map-params:not(.ml-map-playback)");
  await expect(panel).toBeVisible({ timeout: 60_000 });
  await expect(panel.locator(".ml-map-params-layer").first()).toBeVisible();

  const rows = await panel.evaluate((el) =>
    [...el.querySelectorAll<HTMLLabelElement>("label.ml-map-params-row")]
      .filter((row) => row.querySelector('input[type="checkbox"]'))
      .map((row) => {
        const r = row.getBoundingClientRect();
        return { text: row.textContent?.trim() ?? "", top: r.top, bottom: r.bottom, width: r.width, height: r.height };
      })
  );
  // chrome-look has two layer toggles (and, on maplibre-gl 5.6+, the "Show the dot" boolean).
  expect(rows.length).toBeGreaterThanOrEqual(2);
  for (const row of rows) {
    expect(row.height, `${row.text} height`).toBeGreaterThanOrEqual(24);
    expect(row.width, `${row.text} width`).toBeGreaterThanOrEqual(24);
  }
  for (let i = 1; i < rows.length; i++) {
    expect(rows[i]!.top, `${rows[i]!.text} below ${rows[i - 1]!.text}`).toBeGreaterThanOrEqual(rows[i - 1]!.bottom - 0.5);
  }

  // The label is the target: a click on its caption toggles the box.
  const layerRow = panel.locator(".ml-map-params-layer").first();
  const box = layerRow.locator("input");
  const before = await box.isChecked();
  await layerRow.locator("span").click();
  await expect(box).toBeChecked({ checked: !before });
});
