/**
 * `config:` map options in the shape maplibre-gl 6.15–6.16 gave them
 * (ml-vwz) — browser verification and demo
 * (examples/verification/map-options-6x.html).
 *
 * Hermetic: the basemap is the local style; any off-origin request fails the
 * test. What only a real map proves:
 *
 *  1. `dragRotate: { around: pointer }` reaches MapLibre's handler as
 *     written: the map's `dragRotate` handler reports `around: "pointer"`
 *     (6.15 `DragRotateOptions`), and the handler is enabled;
 *  2. `maxBounds: [-.inf, -60, .inf, 75]` constrains one axis: the map's
 *     `getMaxBounds()` is open west/east and finite north/south, a jump to
 *     85°N is clamped under 75°N, and a jump to 170°E keeps its longitude
 *     (6.16 `setMaxBounds`: "an unconstrained longitude range, with finite
 *     latitude limits");
 *  3. neither map shows an error card, and no console error or page error;
 *  4. `verticalFieldOfView: 10` (ml-7w4k; MapLibre has no such option, only
 *     `setVerticalFieldOfView()`) is the map's field of view as it loads —
 *     `getVerticalFieldOfView()` reads the document's value — and the page's
 *     slider, which writes the document (a live update, no rebuild), moves
 *     it; removing the key restores MapLibre's default. On maplibre-gl 4,
 *     which has no setter, the map keeps MapLibre's default (its
 *     `transform.fov`) and the console says so once, with no error.
 *
 * Both 6.x shapes need maplibre-gl 6.16; on an older vendor their test is
 * skipped (the renderer degrades there — unit-tested in
 * packages/core/tests/renderer/map-renderer-map-options.test.ts) and the
 * band map's degrade runs instead: the map renders with its longitude closed
 * at ±180 and one notice (ml-a91w — it showed an error card, see
 * packages/core/tests/renderer/max-bounds-conformance.test.ts). The field
 * of view runs on every major (CI's maplibre-gl 4 leg checks the warning).
 * VERIFY_MAPLIBRE_DIR serves another install locally (see e2e/server.mjs).
 */
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const MAPLIBRE_DIR = process.env.VERIFY_MAPLIBRE_DIR ?? join(process.cwd(), "node_modules/maplibre-gl");
const VENDOR_VERSION: string = JSON.parse(readFileSync(join(MAPLIBRE_DIR, "package.json"), "utf8")).version;
const [MAJOR = 0, MINOR = 0] = VENDOR_VERSION.split(".").map(Number);

/** MapLibre's default vertical field of view, degrees (0.6435011087932844 rad, its transform's default). */
const DEFAULT_FOV = (0.6435011087932844 * 180) / Math.PI;

/** Console warnings, for the tests that read them (the guard collects them). */
let warnings: string[] = [];

/** Fail the test on any page error, console error or off-origin request. */
async function guard(page: Page): Promise<string[]> {
  const errors: string[] = [];
  warnings = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
    if (m.type() === "warning") warnings.push(m.text());
  });
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url) || /^(data|blob):/.test(url)) return route.continue();
    errors.push(`external request (suite must stay hermetic): ${url}`);
    return route.abort();
  });
  return errors;
}

/**
 * Below 6.16 (ml-a91w): the band map's `maxBounds: [-.inf, -60, .inf, 75]`
 * closes its longitude just inside ±180 — MapLibre before 6.19 cannot take
 * an exact 360° span (maplibre/maplibre-gl-js#9018) — so the map renders, at
 * its own camera, with one notice; the latitude limits hold, and the
 * longitude stops at the antimeridian instead of wrapping past it.
 */
test("below 6.16 the band map renders with its longitude closed at ±180 and one notice", async ({ page }) => {
  test.skip(MAJOR > 6 || (MAJOR === 6 && MINOR >= 16), `maplibre-gl ${VENDOR_VERSION} takes an open longitude (the test below)`);
  const errors = await guard(page);
  const notices: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "warning" && /maxBounds/.test(m.text())) notices.push(m.text());
  });
  await page.goto("/examples/verification/map-options-6x.html", { waitUntil: "domcontentloaded" });

  const r = await page.evaluate(async () => {
    const band = await (document.getElementById("band") as any).mapReady();
    const max = band.getMaxBounds();
    const first = { zoom: band.getZoom(), center: band.getCenter().toArray() };
    band.jumpTo({ center: [10, 85], zoom: 3 });
    const north = band.getCenter().lat;
    band.jumpTo({ center: [0, -80], zoom: 3 });
    const south = band.getCenter().lat;
    band.jumpTo({ center: [178, 20], zoom: 3 });
    const east = band.getCenter().lng;
    band.jumpTo({ center: [-178, 20], zoom: 3 });
    const west = band.getCenter().lng;
    // for the screenshot: the 75°N limit line in view
    band.jumpTo({ center: [0, 55], zoom: 1 });
    await new Promise((done) => {
      band.once("idle", done);
      band.triggerRepaint();
    });
    return { max: max && [max.getWest(), max.getSouth(), max.getEast(), max.getNorth()], first, north, south, east, west };
  });

  await expect(page.locator(".ml-map-error")).toHaveCount(0);
  // the document's camera, not a constrain run away to the maximum zoom
  expect(r.first.zoom).toBeCloseTo(1, 6);
  expect(r.first.center[0]).toBeCloseTo(0, 6);
  expect(r.first.center[1]).toBeCloseTo(30, 6);
  // [-180, -60, 180, 75], the longitude 1e-10° inside the antimeridian
  expect(r.max).not.toBeNull();
  const [w, s, e, n] = r.max!;
  expect(w).toBeCloseTo(-180, 6);
  expect(s).toBe(-60);
  expect(e).toBeCloseTo(180, 6);
  expect(n).toBe(75);
  // the latitude limits hold
  expect(r.north).toBeLessThan(75);
  expect(r.north).toBeGreaterThan(60);
  expect(r.south).toBeGreaterThan(-60);
  expect(r.south).toBeLessThan(-40);
  // the longitude is closed: the view stops short of the antimeridian
  expect(r.east).toBeLessThan(178);
  expect(r.east).toBeGreaterThan(120);
  expect(r.west).toBeGreaterThan(-178);
  expect(r.west).toBeLessThan(-120);
  // one notice, naming the floor and what the map does instead
  expect(notices, notices.join("\n")).toHaveLength(1);
  expect(notices[0]).toContain("needs maplibre-gl 6.16.0 or later");
  expect(notices[0]).toContain("the latitude limits hold with longitude closed at ±180");
  await page.locator("#band").screenshot({ path: "e2e/results/small_map-options-band-closed.png" });
  expect(errors).toEqual([]);
});

test("dragRotate around the pointer and a one-axis maxBounds reach MapLibre as written", async ({ page }) => {
  test.skip(MAJOR < 6 || (MAJOR === 6 && MINOR < 16), `dragRotate options and an open-longitude maxBounds need maplibre-gl >= 6.16 (vendor ${VENDOR_VERSION})`);
  const errors = await guard(page);
  await page.goto("/examples/verification/map-options-6x.html", { waitUntil: "domcontentloaded" });

  const r = await page.evaluate(async () => {
    const rotate = await (document.getElementById("rotate") as any).mapReady();
    const band = await (document.getElementById("band") as any).mapReady();
    const handler = rotate.dragRotate;
    const max = band.getMaxBounds();
    band.jumpTo({ center: [10, 85], zoom: 3 });
    const north = band.getCenter();
    band.jumpTo({ center: [170, 20], zoom: 3 });
    const east = band.getCenter();
    band.jumpTo({ center: [0, -80], zoom: 3 });
    const south = band.getCenter();
    return {
      around: handler.around,
      enabled: handler.isEnabled(),
      max: max ? [max.getWest(), max.getSouth(), max.getEast(), max.getNorth()].map((v: number) => (Number.isFinite(v) ? v : String(v))) : null,
      north: north.lat,
      eastLng: east.lng,
      south: south.lat,
      version: (window as any).maplibregl?.getVersion?.() ?? null,
    };
  });

  await expect(page.locator(".ml-map-error")).toHaveCount(0);
  // 1. the handler got the options object
  expect(r.around).toBe("pointer");
  expect(r.enabled).toBe(true);
  // 2. one open axis: longitude unconstrained, latitude finite — and honoured
  expect(r.max).toEqual(["-Infinity", -60, "Infinity", 75]);
  expect(r.north).toBeLessThan(75);
  expect(r.north).toBeGreaterThan(60);
  expect(r.eastLng).toBeCloseTo(170, 3);
  expect(r.south).toBeGreaterThan(-60);
  expect(r.south).toBeLessThan(-40);
  await page.screenshot({ path: "e2e/results/small_map-options-6x.png" });
  // 3. no errors anywhere
  expect(errors).toEqual([]);
});

test("verticalFieldOfView is the camera's field of view, set by the document and by a live update (ml-7w4k)", async ({ page }) => {
  const errors = await guard(page);
  await page.goto("/examples/verification/map-options-6x.html", { waitUntil: "domcontentloaded" });
  await page.evaluate(() => (document.getElementById("lens") as any).mapReady());
  // no map on the page shows an error card (below 6.16 the open-longitude band map used to: ml-a91w)
  await expect(page.locator(".ml-map-error")).toHaveCount(0);

  // maplibre-gl 4 has no getter (or setter): its transform holds the field of view
  const lens = () =>
    page.evaluate(() => {
      const map = (document.getElementById("lens") as any).getMap();
      return {
        method: typeof map.setVerticalFieldOfView,
        fov: (map.getVerticalFieldOfView?.() ?? map.transform.fov) as number,
        pitch: map.getPitch() as number,
      };
    });
  const set = (value: number | undefined) =>
    page.evaluate((v) => (window as any).__lens.set(v ?? undefined), value ?? null) as Promise<{ type: string; rebuild: boolean | null }>;
  const notices = () => warnings.filter((w) => /verticalFieldOfView/.test(w));

  const first = await lens();
  expect(first.pitch).toBe(60);
  if (MAJOR >= 5) {
    // 4. the document's value, as the map loaded; the page calls no setter
    expect(first.method).toBe("function");
    expect(first.fov).toBe(10);
    await page.locator("#lens").screenshot({ path: "e2e/results/small_map-options-fov-10.png" });
    // the slider writes the document: an update applied in place, not a rebuild
    expect(await set(60)).toEqual({ type: "ml-map:update-applied", rebuild: false });
    expect((await lens()).fov).toBe(60);
    await page.locator("#lens").screenshot({ path: "e2e/results/small_map-options-fov-60.png" });
    // removing the key goes back to MapLibre's default
    expect(await set(undefined)).toEqual({ type: "ml-map:update-applied", rebuild: false });
    expect((await lens()).fov).toBeCloseTo(DEFAULT_FOV, 6);
    expect(notices(), warnings.join("\n")).toEqual([]);
  } else {
    // maplibre-gl 4: no setter, so MapLibre's default, one warning naming the floor, and no throw
    expect(first.method).toBe("undefined");
    expect(first.fov).toBeCloseTo(DEFAULT_FOV, 6);
    await expect.poll(() => notices().length).toBe(1);
    expect(notices()[0]).toMatch(/`verticalFieldOfView: 10`, but that needs maplibre-gl 5\.0\.0 or later \(running 4\./);
    expect(notices()[0]).toContain("the map keeps MapLibre's default field of view");
    // a live update neither throws nor warns again
    expect(await set(60)).toEqual({ type: "ml-map:update-applied", rebuild: false });
    expect((await lens()).fov).toBeCloseTo(DEFAULT_FOV, 6);
    expect(notices()).toHaveLength(1);
  }
  expect(errors).toEqual([]);
});
