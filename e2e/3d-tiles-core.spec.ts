/**
 * 3D Tiles in core (ml-3mwb.7.17 PR A, plan 2026-12-29-001 U3) — on
 * examples/verification/3d-tiles/core.html, which is the demo.
 *
 * @remarks
 * No renderer package exists yet, so this proves what core does around one:
 *
 * - **No host:** the `3d-tiles` layer's `fallback:` (three orange
 *   extrusions) is drawn under the layer's own id, with one non-fatal notice
 *   naming the package — or, below maplibre-gl 5.24 (the 4.7.1 leg), naming
 *   the floor. The 3D Tiles source never reaches MapLibre.
 * - **A host** (a page-code stub speaking the host slot's protocol): core
 *   hands it the layer — id, anchor, source, ground, paint — and draws no
 *   fallback and no notice; one registered after the map is ready takes the
 *   fallback's place in the layer order.
 * - **Google:** the page's `google-maps-key` reaches the host; the Google
 *   attribution block ("Google Maps" and the credits the host reports) sits
 *   at the bottom-left corner's edge with the legend stacked above it, clear
 *   of MapLibre's attribution. With no key anywhere: the keyless notice.
 *
 * Hermetic (the suite's local style, inline data; ml-19r). Runs on every CI
 * leg: below 5.24 each case asserts the floor's absence instead.
 */
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { guard } from "./null-earth-page";

const MAPLIBRE_DIR = process.env.VERIFY_MAPLIBRE_DIR ?? join(process.cwd(), "node_modules/maplibre-gl");
const VERSION: string = JSON.parse(readFileSync(join(MAPLIBRE_DIR, "package.json"), "utf8")).version;
const [MAJOR, MINOR] = VERSION.split(".").map(Number) as [number, number];
const DRAWS = MAJOR > 5 || (MAJOR === 5 && MINOR >= 24);

const PAGE = "/examples/verification/3d-tiles/core.html";
const NO_HOST = /^Layer `(\w+)` isn't drawn: load `@maplibre-yaml\/3d-tiles` on the page to draw it\. /;
const FLOOR = /^Layer `(\w+)` isn't drawn: 3d-tiles layers need maplibre-gl 5\.24 or later \(this page runs ([\d.]+)\)\. /;
const KEYLESS = /^Layer `(\w+)` isn't drawn: its `provider: google` source has no key, and the page supplies none/;
// The notice carries backticks; the console quotes them.
const OURS = /Layer [`"]\w+[`"] isn't drawn/;

test.use({ viewport: { width: 900, height: 600 } });

async function open(page: Page, query: string): Promise<string[]> {
  const errors = await guard(page);
  await page.goto(`${PAGE}?${query}`);
  await page.waitForFunction(() => !!(window as any).__tilesPage?.ready);
  await page.evaluate(() => (window as any).__tilesPage.ready);
  return errors;
}

/** The map's layer types and order (custom layers included where the map lists them). */
async function layers(page: Page): Promise<{ types: Record<string, string | undefined>; order: string[] }> {
  return page.evaluate(() => {
    const map = (window as any).__tilesPage.map();
    const order: string[] = typeof map.getLayersOrder === "function" ? map.getLayersOrder() : map.getStyle().layers.map((l: { id: string }) => l.id);
    const types: Record<string, string | undefined> = {};
    for (const id of ["city", "marker", "photoreal", "site"]) types[id] = map.getLayer(id)?.type;
    return { types, order };
  });
}

/** Orange pixels (the fallback's #ff7a00, lit) in the map's canvas (not the notice's amber). */
async function orange(page: Page): Promise<number> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const map = (window as any).__tilesPage.map();
        map.once("idle", () => resolve());
        map.triggerRepaint();
      })
  );
  // An element screenshot is the page region: hide the notice (amber) over the canvas.
  const png = PNG.sync.read(await page.locator("ml-map canvas.maplibregl-canvas").screenshot({ style: ".ml-map-notice { visibility: hidden !important; }" }));
  let n = 0;
  for (let i = 0; i < png.data.length; i += 4) {
    const [r, g, b] = [png.data[i]!, png.data[i + 1]!, png.data[i + 2]!];
    if (r > 150 && g > 50 && g < 0.75 * r && b < 0.4 * r) n++;
  }
  return n;
}

const notices = (page: Page) => page.evaluate(() => (window as any).__tilesPage.notices as Array<{ message: string; fatal: boolean }>);
const calls = (page: Page) => page.evaluate(() => (window as any).__tilesPage.calls as Array<Record<string, any>>);

test(`no host on maplibre-gl ${VERSION}: the fallback under the layer's id, one notice (${DRAWS ? "the package" : "the 5.24 floor"})`, async ({ page }) => {
  const errors = await open(page, "doc=city&host=none");
  await expect.poll(async () => (await notices(page)).length).toBe(1);
  const [notice] = await notices(page);
  expect(notice!.fatal).toBe(false);
  const m = (DRAWS ? NO_HOST : FLOOR).exec(notice!.message);
  expect(m, notice!.message).not.toBeNull();
  expect(m![1]).toBe("city");
  if (!DRAWS) expect(m![2]).toBe(VERSION);
  expect(notice!.message).toMatch(/Its `fallback:` layer is shown instead\./);

  await expect.poll(async () => (await layers(page)).types.city).toBe("fill-extrusion");
  const { order } = await layers(page);
  expect(order.indexOf("city")).toBeLessThan(order.indexOf("marker"));
  // The 3D Tiles source is never MapLibre's.
  expect(await page.evaluate(() => (window as any).__tilesPage.map().getSource("city"))).toBeUndefined();
  const px = await orange(page);
  console.log(`[3d-tiles-core] fallback orange pixels on ${VERSION}: ${px}`);
  expect(px).toBeGreaterThan(800);
  // The element's own console line for the notice is expected; nothing else.
  expect(errors.filter((e) => !OURS.test(e))).toEqual([]);
});

test(`a host registered before the map on ${VERSION}: ${DRAWS ? "core hands it the layer; no fallback, no notice" : "below the floor, still the fallback"}`, async ({ page }) => {
  const errors = await open(page, "doc=city&host=stub");
  if (!DRAWS) {
    await expect.poll(async () => (await notices(page)).length).toBe(1);
    expect((await notices(page))[0]!.message).toMatch(FLOOR);
    expect(await calls(page)).toEqual([]);
    await expect.poll(async () => (await layers(page)).types.city).toBe("fill-extrusion");
    expect(errors.filter((e) => !OURS.test(e))).toEqual([]);
    return;
  }
  await expect.poll(async () => (await layers(page)).types.city).toBe("custom");
  const [call] = await calls(page);
  expect(call).toMatchObject({
    id: "city",
    source: { url: "/e2e/fixtures/3d-tiles/tileset.json", attribution: "Fixture towers" },
    ground: "auto",
    paint: { "3d-tiles-opacity": 1 },
  });
  const { order } = await layers(page);
  expect(order.indexOf("city")).toBeLessThan(order.indexOf("marker"));
  expect(await notices(page)).toEqual([]);
  // The custom layer renders (frames counted by the stub), and no fallback pixels.
  await expect.poll(() => page.evaluate(() => (window as any).__tilesPage.frames())).toBeGreaterThan(0);
  expect(await orange(page)).toBeLessThan(50);
  expect(errors).toEqual([]);
});

test(`a host registered after the map is ready on ${VERSION}: ${DRAWS ? "it takes the fallback's place" : "the fallback stays"}`, async ({ page }) => {
  const errors = await open(page, "doc=city&host=late");
  await expect.poll(async () => (await layers(page)).types.city).toBe("fill-extrusion");
  if (!DRAWS) {
    await page.waitForTimeout(1200);
    expect((await layers(page)).types.city).toBe("fill-extrusion");
    expect(await calls(page)).toEqual([]);
    expect(errors.filter((e) => !OURS.test(e))).toEqual([]);
    return;
  }
  expect((await notices(page))[0]!.message).toMatch(NO_HOST);
  await expect.poll(async () => (await layers(page)).types.city, { timeout: 10_000 }).toBe("custom");
  const { order } = await layers(page);
  expect(order.indexOf("city")).toBeGreaterThanOrEqual(0);
  expect(order.indexOf("city")).toBeLessThan(order.indexOf("marker"));
  expect(await calls(page)).toHaveLength(1);
  expect(await orange(page)).toBeLessThan(50);
  expect(errors.filter((e) => !OURS.test(e))).toEqual([]);
});

test(`Google with the page's key on ${VERSION}: ${DRAWS ? "the key reaches the host; the Google block holds the bottom-left edge, the legend above it" : "the floor"}`, async ({ page }) => {
  const errors = await open(page, "doc=google&host=stub&key=AIza_page_test");
  if (!DRAWS) {
    await expect.poll(async () => (await notices(page)).length).toBe(1);
    expect((await notices(page))[0]!.message).toMatch(FLOOR);
    await expect(page.locator(".ml-map-google-attribution")).toHaveCount(0);
    expect(errors.filter((e) => !OURS.test(e))).toEqual([]);
    return;
  }
  await expect.poll(async () => (await layers(page)).types.photoreal).toBe("custom");
  const [call] = await calls(page);
  expect(call!.source).toMatchObject({ provider: "google", key: "(set)" });
  expect(call!.keyValue).toBe("AIza_page_test");
  const block = page.locator(".ml-map-chrome-bottom-left .ml-map-google-attribution");
  await expect(block).toBeVisible();
  await expect(block).toHaveAttribute("aria-label", "Google Maps");
  await expect(block).toContainText("Google Maps");
  await expect(block.locator(".ml-map-google-attribution-credits")).toHaveText("Google; Data SIO, NOAA");
  // The block hugs the corner's edge; the legend stacks above it, never over it.
  const legend = page.locator(".ml-map-chrome-bottom-left .ml-map-legend, .ml-map-chrome-bottom-left [class*=legend]").first();
  await expect(legend).toBeVisible();
  const b = (await block.boundingBox())!;
  const l = (await legend.boundingBox())!;
  expect(l.y + l.height).toBeLessThanOrEqual(b.y + 0.5);
  const map = (await page.locator("ml-map").boundingBox())!;
  expect(map.y + map.height - (b.y + b.height)).toBeLessThan(60);
  // Clear of MapLibre's attribution control.
  const attrib = page.locator(".maplibregl-ctrl-attrib").first();
  if (await attrib.count()) {
    const a = (await attrib.boundingBox())!;
    const overlaps = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    expect(overlaps).toBe(false);
  }
  expect(await notices(page)).toEqual([]);
  // The key is never logged.
  expect(errors.join("\n")).not.toContain("AIza_page_test");
  expect(errors).toEqual([]);
});

test(`Google with no key anywhere on ${VERSION}: ${DRAWS ? "the keyless notice; the host is not asked" : "the floor"}`, async ({ page }) => {
  const errors = await open(page, "doc=google&host=stub");
  await expect.poll(async () => (await notices(page)).length).toBe(1);
  const [notice] = await notices(page);
  expect(notice!.message).toMatch(DRAWS ? KEYLESS : FLOOR);
  expect(notice!.message).toMatch(/Nothing is drawn in its place/);
  expect(await calls(page)).toEqual([]);
  await expect(page.locator(".ml-map-google-attribution")).toHaveCount(0);
  // The data layer on top still draws.
  expect((await layers(page)).types.site).toBe("circle");
  expect(errors.filter((e) => !OURS.test(e))).toEqual([]);
});
