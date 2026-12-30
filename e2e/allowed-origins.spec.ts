/**
 * `CapabilityPolicy.allowedOrigins`, enforced on the render path (ml-k8l) —
 * browser verification, which is also the demo
 * (examples/verification/allowed-origins.html).
 *
 * @remarks
 * A host renders one document with `MapRenderer` and an `allowedOrigins`
 * policy. The same point file is named on three origins: the page's own
 * (always allowed), 127.0.0.1 (listed), and https://refused.example (not
 * listed). The first two draw; the third is never requested. A vector source
 * whose `url:` is a data: TileJSON naming tiles on the refused origin is
 * refused too (a data: URL whose contents name further URLs). The host's
 * notice — built from `onError`, as a host shows a 404 — has exactly one
 * line per refused source, and no request reaches refused.example. Runs on
 * every maplibre-gl leg (4/5/6; locally with VERIFY_MAPLIBRE_DIR, see
 * e2e/server.mjs).
 */
import { test, expect } from "@playwright/test";

const PAGE = "/examples/verification/allowed-origins.html";

test.describe("allowedOrigins: a refused URL is never requested and fails only its source", () => {
  test("the allowed sources draw; each refused one (a GeoJSON file, a data: TileJSON) is one notice line and no request", async ({ page }) => {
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

    // One line per refused source: the GeoJSON file, and the vector source
    // whose `url:` is a data: TileJSON naming tiles on the refused origin.
    const lines = page.locator("#notice li");
    await expect(lines).toHaveCount(2);
    const refusedLine = page.locator('#notice li[data-source="refused"]');
    await expect(refusedLine).toHaveText(
      "Source `refused` didn't load: `https://refused.example/quakes.geojson` wasn't requested: " +
        "its origin, https://refused.example, isn't in the page's allowed origins (`allowed-origins` on <ml-map>, `allowedOrigins` on the Astro components)."
    );
    await expect(page.locator('#notice li[data-source="tilejson"]')).toContainText(
      "a `data:` URL here can name further URLs, which the page's allowed origins (`allowed-origins` on <ml-map>, `allowedOrigins` on the Astro components) can't check."
    );
    expect(await page.evaluate(() => Boolean((window as any).__renderer.getMap().getLayer("tilejson")))).toBe(true);
    // Settled (tiles would have been asked for by now), and the refused origin was never asked.
    await page.waitForTimeout(1000);
    await expect(lines).toHaveCount(2);
    expect(refused).toEqual([]);
    expect(errors).toEqual([]);
  });
});
