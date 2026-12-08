/**
 * `CapabilityPolicy.allowedOrigins`, enforced on the render path (ml-k8l) —
 * browser verification, which is also the demo
 * (examples/verification/allowed-origins.html).
 *
 * @remarks
 * A host renders one document with `MapRenderer` and an `allowedOrigins`
 * policy. The same point file is named on three origins: the page's own
 * (always allowed), 127.0.0.1 (listed), and https://refused.example (not
 * listed). The first two draw; the third is never requested, and the host's
 * notice — built from `onError`, as a host shows a 404 — has exactly one
 * line, for that source. Runs on every maplibre-gl leg (4/5/6; locally with
 * VERIFY_MAPLIBRE_DIR, see e2e/server.mjs).
 */
import { test, expect } from "@playwright/test";

const PAGE = "/examples/verification/allowed-origins.html";

test.describe("allowedOrigins: a refused URL is never requested and fails only its source", () => {
  test("the allowed sources draw; the refused one is one notice line and no request", async ({ page }) => {
    const errors: string[] = [];
    const refused: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (route) => {
      const url = route.request().url();
      if (/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url) || /^(data|blob):/.test(url)) return route.continue();
      if (url.startsWith("https://refused.example/")) refused.push(url);
      else errors.push(`external request (suite must stay hermetic): ${url}`);
      return route.abort();
    });

    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => (window as any).__loaded === true, undefined, { timeout: 45_000 });
    // Both allowed sources drew: their circles are on the map.
    await page.waitForFunction(
      () => {
        const map = (window as any).__renderer.getMap();
        return ["own", "listed"].every((id) => map.queryRenderedFeatures({ layers: [id] }).length > 0);
      },
      undefined,
      { timeout: 45_000 }
    );
    const drawn = await page.evaluate(() => {
      const map = (window as any).__renderer.getMap();
      return Object.fromEntries(["own", "listed", "refused"].map((id) => [id, map.queryRenderedFeatures({ layers: [id] }).length]));
    });
    expect(drawn.own).toBeGreaterThan(0);
    expect(drawn.listed).toBeGreaterThan(0);
    // The refused source's layer is on the map, over an empty stand-in.
    expect(drawn.refused).toBe(0);
    expect(await page.evaluate(() => Boolean((window as any).__renderer.getMap().getLayer("refused")))).toBe(true);

    const lines = page.locator("#notice li");
    await expect(lines).toHaveCount(1);
    await expect(lines.first()).toHaveAttribute("data-source", "refused");
    await expect(lines.first()).toHaveText(
      "Source `refused` didn't load: `https://refused.example/quakes.geojson` wasn't requested: " +
        "its origin, https://refused.example, isn't in the page's allowedOrigins."
    );
    // Settled: nothing more arrives, and the refused origin was never asked.
    await page.waitForTimeout(500);
    await expect(lines).toHaveCount(1);
    expect(refused).toEqual([]);
    expect(errors).toEqual([]);
  });
});
