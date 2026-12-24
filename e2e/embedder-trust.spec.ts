/**
 * The embedder's capability policy on `<ml-map>` (ml-1lz, ml-wzd) — browser
 * verification, which is also the demo
 * (examples/verification/embedder-trust.html).
 *
 * @remarks
 * One document with `click.emit` and `hover.emit`, on a trusted and an
 * untrusted `<ml-map>`: the trusted map's click and hover arrive as
 * `ml-map:emit` events with the projected payload; the untrusted map's do not
 * (its `ml-map:layer-click` still fires, so the click did reach it) until the
 * page sets `trust`, which rebuilds the map trusted. A third map's
 * `allowed-origins` names 127.0.0.1 only: its sources on this page's origin
 * and on 127.0.0.1 draw, and the one on https://refused.example is never
 * requested and is named on the map's notice. A fourth, `allow-html` and
 * untrusted, renders its popup's `!html` as markup; swapping that for
 * `trust` escapes it at once. Revocation holds in the same turn: a document
 * and `trust = false` set together never emit, before or after the rebuild.
 */
import { test, expect, type Page } from "@playwright/test";

const PAGE = "/examples/verification/embedder-trust.html";

/** Wait until an `<ml-map>`'s layer has hit-testable features at the centre. */
async function waitForHittable(page: Page, mapId: string, layerId: string) {
  await page.waitForFunction(
    ({ mapId, layerId }) => {
      const map = (document.getElementById(mapId) as any)?.getMap?.();
      if (!map || !map.isStyleLoaded?.() || !map.getLayer?.(layerId)) return false;
      return map.queryRenderedFeatures(map.project(map.getCenter()), { layers: [layerId] }).length > 0;
    },
    { mapId, layerId },
    { timeout: 60_000 }
  );
}

/** Fire a map event at the feature under an `<ml-map>`'s centre. */
async function fireAtCentre(page: Page, mapId: string, type: "click" | "mousemove") {
  await page.evaluate(
    ({ mapId, type }) => {
      const map = (document.getElementById(mapId) as any).getMap();
      const c = map.getCenter();
      const point = map.project(c);
      // maplibre-gl 4.x builds its delegated layer event from originalEvent's
      // clientX/clientY, so the synthetic event carries a real MouseEvent.
      const rect = map.getCanvas().getBoundingClientRect();
      const originalEvent = new MouseEvent(type, { clientX: rect.left + point.x, clientY: rect.top + point.y });
      map.fire(type, { lngLat: c, point, originalEvent });
    },
    { mapId, type }
  );
}

/** Refuse every non-loopback request; what was refused off-list goes in `errors`. */
async function hermetic(page: Page, errors: string[]) {
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url) || /^(data|blob):/.test(url)) return route.continue();
    if (!url.startsWith("https://refused.example/")) errors.push(`external request (suite must stay hermetic): ${url}`);
    return route.abort();
  });
}

const emits = (page: Page) => page.evaluate(() => (window as any).__emits as { map: string; event: string; payload: unknown }[]);

test.describe("<ml-map trust> and allowed-origins: the page decides what a document may do", () => {
  test("trusted: click.emit and hover.emit arrive as ml-map:emit; untrusted: inert until the page sets trust", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (route) => {
      const url = route.request().url();
      if (/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url) || /^(data|blob):/.test(url)) return route.continue();
      if (!url.startsWith("https://refused.example/")) errors.push(`external request (suite must stay hermetic): ${url}`);
      return route.abort();
    });
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    await waitForHittable(page, "trusted", "sites");
    await waitForHittable(page, "untrusted", "sites");

    await fireAtCentre(page, "trusted", "click");
    await fireAtCentre(page, "trusted", "mousemove");
    await fireAtCentre(page, "trusted", "mousemove");
    await expect.poll(() => emits(page)).toEqual([
      { map: "trusted", event: "select-site", payload: { name: "Mill Creek" } },
      // Once per feature entered, not once per mousemove.
      { map: "trusted", event: "hover-site", payload: { name: "Mill Creek" } },
    ]);
    await expect(page.locator("#log li")).toHaveCount(2);

    // The untrusted map got the click (layer-click) but emitted nothing.
    await fireAtCentre(page, "untrusted", "click");
    await fireAtCentre(page, "untrusted", "mousemove");
    await expect.poll(() => page.evaluate(() => (window as any).__clicks)).toContain("untrusted");
    await page.waitForTimeout(250);
    expect((await emits(page)).filter((e) => e.map === "untrusted")).toEqual([]);

    // The page trusts it: the map is rebuilt with the new policy, and a click emits.
    await page.evaluate(() => {
      const el = document.getElementById("untrusted") as any;
      (window as any).__oldMap = el.getMap();
    });
    await page.click("#trust-it");
    await page.waitForFunction(() => {
      const el = document.getElementById("untrusted") as any;
      return el.hasAttribute("trust") && el.getMap() !== (window as any).__oldMap;
    }, undefined, { timeout: 60_000 });
    await waitForHittable(page, "untrusted", "sites");
    await fireAtCentre(page, "untrusted", "click");
    await expect
      .poll(async () => (await emits(page)).filter((e) => e.map === "untrusted"))
      .toEqual([{ map: "untrusted", event: "select-site", payload: { name: "Mill Creek" } }]);
    expect(errors).toEqual([]);
  });

  test("allowed-origins: the listed and own-origin sources draw; the off-list one is never requested and is on the notice", async ({ page }) => {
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
    await page.waitForFunction(
      () => {
        const map = (document.getElementById("limited") as any)?.getMap?.();
        return map?.isStyleLoaded?.() && ["own", "listed"].every((id) => map.getLayer(id) && map.queryRenderedFeatures({ layers: [id] }).length > 0);
      },
      undefined,
      { timeout: 60_000 }
    );
    const drawn = await page.evaluate(() => {
      const map = (document.getElementById("limited") as any).getMap();
      return Object.fromEntries(["own", "listed", "refused"].map((id) => [id, map.queryRenderedFeatures({ layers: [id] }).length]));
    });
    expect(drawn.own).toBeGreaterThan(0);
    expect(drawn.listed).toBeGreaterThan(0);
    expect(drawn.refused).toBe(0);
    await expect(page.locator("#limited .ml-map-notice")).toContainText("https://refused.example/quakes.geojson");
    await expect(page.locator("#limited .ml-map-notice")).toContainText("allowedOrigins");
    // The element's property reads the attribute back as origins.
    const port = new URL(page.url()).port;
    expect(await page.evaluate(() => (document.getElementById("limited") as any).allowedOrigins)).toEqual([`http://127.0.0.1:${port}`]);
    await page.waitForTimeout(1000);
    expect(refused).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("revocation in one turn: a new document and trust = false together never emit, before or after the rebuild", async ({ page }) => {
    const errors: string[] = [];
    await hermetic(page, errors);
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    await waitForHittable(page, "trusted", "sites");
    await page.evaluate(() => {
      const el = document.getElementById("trusted") as any;
      const old = el.getMap();
      (window as any).__oldMap = old;
      const doc = structuredClone(el.config);
      doc.config.zoom = 3.5;
      el.config = doc;
      el.trust = false;
      // Same turn, on the map still showing: nothing is emitted.
      const c = old.getCenter();
      old.fire("click", { lngLat: c, point: old.project(c) });
    });
    await page.waitForFunction(() => (document.getElementById("trusted") as any).getMap() !== (window as any).__oldMap, undefined, { timeout: 60_000 });
    await waitForHittable(page, "trusted", "sites");
    await fireAtCentre(page, "trusted", "click");
    await expect.poll(() => page.evaluate(() => (window as any).__clicks)).toContain("trusted");
    await page.waitForTimeout(250);
    expect(await emits(page)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("allow-html renders !html without trust; trust alone escapes it, at once on the map showing", async ({ page }) => {
    const errors: string[] = [];
    await hermetic(page, errors);
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    await waitForHittable(page, "rich", "rich");
    await fireAtCentre(page, "rich", "click");
    await expect(page.locator("#rich .maplibregl-popup em.rich")).toHaveText("rich");
    expect(await page.evaluate(() => (document.getElementById("rich") as any).trust)).toBe(false);

    // Swap allow-html for trust, and click the map still showing before the
    // rebuilt one loads (its popup goes with it when the new map commits, so
    // it is read in the same turn).
    const before = await page.evaluate(() => {
      const el = document.getElementById("rich") as any;
      const old = el.getMap();
      (window as any).__oldMap = old;
      el.allowHtml = false;
      el.trust = true;
      const c = old.getCenter();
      old.fire("click", { lngLat: c, point: old.project(c) });
      const popup = old.getContainer().querySelector(".maplibregl-popup-content");
      return { text: popup?.textContent ?? null, rich: popup?.querySelector("em.rich") !== null && popup !== null };
    });
    expect(before.text).toContain('<em class="rich">rich</em> text');
    expect(before.rich).toBe(false);

    await page.waitForFunction(() => (document.getElementById("rich") as any).getMap() !== (window as any).__oldMap, undefined, { timeout: 60_000 });
    await waitForHittable(page, "rich", "rich");
    await fireAtCentre(page, "rich", "click");
    await expect(page.locator("#rich .maplibregl-popup")).toContainText('<em class="rich">rich</em> text');
    await expect(page.locator("#rich .maplibregl-popup em.rich")).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});
