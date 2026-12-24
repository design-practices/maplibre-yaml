/**
 * STAC catalog-aware sources (ml-37r.10, U5) — browser verification, which is
 * also the demo (examples/verification/stac-sources.html).
 *
 * @remarks
 * A `stac:` source names a catalog, collection or item JSON instead of a
 * file; `<ml-map>` resolves it to the asset the source type reads before
 * the map is built. The catalog is the fixture tree under
 * docs/public/gallery-assets/stac/, its assets the cloud-native fixtures,
 * all served by e2e/server.mjs: hermetic. The maps are flat, on the local
 * style, and the readers (GeoParquet, PMTiles, COG) run on maplibre-gl 4,
 * 5 and 6 alike, so this spec runs on every leg. What only a real page
 * proves:
 *
 *  1. AE1: a geojson source resolves to the collection's GeoParquet `data`
 *     asset and is populated from it; the camera framed the catalog bbox at
 *     `ml-map:load`, before the data (R15); the attribution is the
 *     collection's providers and license (R16);
 *  2. AE2: a vector source resolves to the `rel: pmtiles` link, in
 *     MapLibre's `pmtiles://` form; the layer without `source-layer:` gets
 *     the hint naming the archive's layers (R12); the attribution shows in
 *     MapLibre's control; `fitTo` on a vector source framed from the bbox;
 *  3. AE3: a raster source through two child hops to an item's COG draws;
 *  4. the unhappy paths each put a notice on the map that lists what the
 *     catalog has (assets, versions, items), says a 404 or an unreachable
 *     host in plain words, or that an `s3://` asset can't be fetched; the
 *     map keeps working under each; `reload()` with the host still down
 *     keeps the notice (AE7); `el.update()` pointing at the collection that
 *     answers clears it and loads the data (R13).
 *
 * Requires `pnpm --filter @maplibre-yaml/core build` (the page loads dist/).
 */
import { test, expect, type Page } from "@playwright/test";
import { PNG } from "pngjs";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const PORT = Number(process.env.VERIFY_PORT ?? 4174);
const ORIGIN = `http://localhost:${PORT}`;
const PAGE = "/examples/verification/stac-sources.html";
const CLOUD = `${ORIGIN}/gallery-assets/cloud-native/`;
// VERIFY_MAPLIBRE_DIR serves another install locally (see e2e/server.mjs); the CI matrix overrides node_modules.
const MAPLIBRE_DIR = process.env.VERIFY_MAPLIBRE_DIR ?? join(process.cwd(), "node_modules/maplibre-gl");
const VENDOR_VERSION = JSON.parse(readFileSync(join(MAPLIBRE_DIR, "package.json"), "utf8")).version as string;

/** The fixture collections' bbox and its centre: what `fitTo` frames from the catalog. */
const BBOX_CENTER: [number, number] = [10.2, 42.15];

/** Console errors the unhappy paths produce by design: the library's own report, the browser's log of a failed request, MapLibre's refusal of the layer without source-layer. */
const EXPECTED_CONSOLE = /\[maplibre-yaml\]|Failed to load resource|ERR_CONNECTION_REFUSED|source-layer/;

test.use({ viewport: { width: 1400, height: 800 } });

/** Page errors and off-origin requests (hermeticity); console errors too unless `expected` says they belong. */
async function guard(page: Page, expected?: RegExp): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    if (expected?.test(m.text())) return;
    errors.push(`console: ${m.text()}`);
  });
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url) || /^(data|blob):/.test(url)) return route.continue();
    errors.push(`external request (suite must stay hermetic): ${url}`);
    return route.abort();
  });
  return errors;
}

async function open(page: Page, kase: string): Promise<void> {
  await page.goto(`${ORIGIN}${PAGE}?case=${kase}`);
  await page.waitForSelector("html[data-ready='1']", { timeout: 30_000 });
}

/** Wait until map `id` is idle with every tile of `sources` loaded. */
async function waitForTiles(page: Page, id: string, sources: string[]) {
  await page.waitForFunction(
    ({ id, sources }) => {
      const map = (document.getElementById(id) as any)?.getMap?.();
      if (!map || !map.loaded()) return false;
      return sources.every((s: string) => map.getSource(s) && map.isSourceLoaded(s)) && map.areTilesLoaded();
    },
    { id, sources },
    { timeout: 45_000 }
  );
}

/**
 * Wait until source `source` of map `id` holds features. A source added to a
 * running map (`el.update()`) is drawn empty first and filled once its file
 * is read and decoded (in the decode worker, ml-37r.18): MapLibre can be
 * idle with every tile loaded in between, so {@link waitForTiles} alone
 * doesn't say the data is in.
 */
async function waitForFeatures(page: Page, id: string, source: string) {
  await page.waitForFunction(
    ({ id, source }) => {
      const map = (document.getElementById(id) as any)?.getMap?.();
      return Boolean(map?.getSource(source)) && map.querySourceFeatures(source).length > 0;
    },
    { id, source },
    { timeout: 45_000 }
  );
}

/** The pixel at a geographic point of map `id`, read from a screenshot. */
async function pixelAt(page: Page, id: string, lngLat: [number, number]): Promise<[number, number, number]> {
  const at = await page.evaluate(
    ({ id, lngLat }) => {
      const map = (document.getElementById(id) as any).getMap();
      const p = map.project(lngLat);
      const rect = map.getCanvas().getBoundingClientRect();
      return { x: Math.round(rect.left + p.x), y: Math.round(rect.top + p.y) };
    },
    { id, lngLat }
  );
  const shot = PNG.sync.read(await page.screenshot({ clip: { x: at.x, y: at.y, width: 1, height: 1 } }));
  return [shot.data[0]!, shot.data[1]!, shot.data[2]!];
}

/** The local basemap's background (#cfe8c9): what an empty spot of the map shows. */
const BACKGROUND: [number, number, number] = [0xcf, 0xe8, 0xc9];
const distance = (a: number[], b: number[]) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]!), 0);

/** What the page recorded: the resolved sources, the camera at each map's `ml-map:load`, the errors. */
const pageState = (page: Page) =>
  page.evaluate(async () => {
    const s = (window as any).__stac;
    const resolved = await s.ready;
    return { resolved, loadCenters: s.loadCenters, errors: s.errors } as {
      resolved: Record<string, { url: string | null; attribution: string | null; stac: unknown; format: string | null }>;
      loadCenters: Record<string, { center: [number, number]; zoom: number }>;
      errors: Record<string, string[]>;
    };
  });

/** The style's source `sourceId` on map `id`, as MapLibre holds it. */
const styleSource = (page: Page, id: string, sourceId: string) =>
  page.evaluate(({ id, sourceId }) => (document.getElementById(id) as any).getMap().getStyle().sources[sourceId], { id, sourceId });

/** The map's notice (`role="status"`) on map `id`, once it shows — as read: its backticked spans render as code, so the text has no backticks. */
async function noticeText(page: Page, id: string, expectText: string): Promise<string> {
  const notice = page.locator(`#${id} .ml-map-notice`);
  await expect(notice).toHaveAttribute("role", "status");
  await expect(notice).toContainText(expectText);
  return (await notice.innerText()).replace(/\s+/g, " ");
}

const expectFramed = (camera: { center: [number, number]; zoom: number } | undefined, what: string) => {
  expect(camera, `${what}: no ml-map:load recorded`).toBeTruthy();
  expect(Math.abs(camera!.center[0] - BBOX_CENTER[0]), `${what} centre ${camera!.center}`).toBeLessThan(0.05);
  expect(Math.abs(camera!.center[1] - BBOX_CENTER[1]), `${what} centre ${camera!.center}`).toBeLessThan(0.05);
  expect(camera!.zoom, `${what} zoom`).toBeGreaterThan(8);
};

test.describe(`the three acceptance maps (maplibre-gl ${VENDOR_VERSION})`, () => {
  test("AE1: geojson resolves to the GeoParquet data asset, populated from it; fitTo framed the catalog bbox at load; attribution from providers and license", async ({ page }) => {
    const errors = await guard(page, EXPECTED_CONSOLE);
    await open(page, "ok");
    const state = await pageState(page);
    expect(state.resolved.ae1).toEqual({ url: `${CLOUD}districts.parquet`, attribution: "maplibre-yaml fixtures · CC0-1.0", stac: null, format: "geoparquet" });
    // The camera at ml-map:load: the bbox centre, framed from the catalog (the document said [0, 0] at zoom 1).
    expectFramed(state.loadCenters.ae1, "AE1");

    // The source MapLibre holds is a geojson source with features in it, read from the Parquet.
    await waitForTiles(page, "ae1", ["districts"]);
    const districts = await page.evaluate(() => {
      const map = (document.getElementById("ae1") as any).getMap();
      const source = map.getSource("districts");
      return { type: source.type, features: map.querySourceFeatures("districts").length, hasUrl: Boolean(map.getStyle().sources.districts.url) };
    });
    expect(districts.type).toBe("geojson");
    expect(districts.features).toBeGreaterThan(0);
    expect(districts.hasUrl).toBe(false); // decoded by the library, handed to MapLibre as data
    // The fills drew over the island.
    const land = await pixelAt(page, "ae1", BBOX_CENTER);
    expect(distance(land, BACKGROUND), `land pixel ${land}`).toBeGreaterThan(40);
    await expect(page.locator("#ae1 .ml-map-notice")).toHaveCount(0);
    expect(state.errors.ae1).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("AE2: vector resolves to the rel: pmtiles link; the layer without source-layer gets the hint naming the archive's layers; attribution in the control; fitTo from the bbox", async ({ page }) => {
    const errors = await guard(page, EXPECTED_CONSOLE);
    await open(page, "ok");
    const state = await pageState(page);
    expect(state.resolved.ae2).toEqual({ url: `${CLOUD}districts.pmtiles`, attribution: "maplibre-yaml fixtures · CC0-1.0", stac: null, format: "pmtiles" });
    // A vector source has no extent of its own to fit; the catalog's bbox framed it (R15).
    expectFramed(state.loadCenters.ae2, "AE2");
    const outlines = await styleSource(page, "ae2", "outlines");
    expect(outlines.type).toBe("vector");
    expect(outlines.url).toBe(`pmtiles://${CLOUD}districts.pmtiles`);

    // R12: one hint, naming the layer and the archive's layer names; the layer with source-layer is not named.
    const text = await noticeText(page, "ae2", "the archive has: districts, points");
    expect(text).toContain("Layer outlines reads tiles from outlines without source-layer:; the archive has: districts, points.");
    expect(text).not.toMatch(/Layer[s]? [^.]*fills/);

    // The attribution MapLibre shows is the catalog's (R16): in its control, visible once expanded if compact.
    const attrib = page.locator("#ae2 .maplibregl-ctrl-attrib");
    await expect(attrib).toContainText("maplibre-yaml fixtures · CC0-1.0");
    const toggle = page.locator("#ae2 .maplibregl-ctrl-attrib-button");
    if ((await toggle.count()) && !(await page.locator("#ae2 .maplibregl-ctrl-attrib-inner").isVisible())) await toggle.click();
    await expect(page.locator("#ae2 .maplibregl-ctrl-attrib-inner")).toBeVisible();
    await expect(page.locator("#ae2 .maplibregl-ctrl-attrib-inner")).toContainText("maplibre-yaml fixtures · CC0-1.0");

    // The fills (source-layer: districts) drew from the archive.
    await waitForTiles(page, "ae2", ["outlines"]);
    const land = await pixelAt(page, "ae2", BBOX_CENTER);
    expect(distance(land, BACKGROUND), `land pixel ${land}`).toBeGreaterThan(40);
    // The only map error is MapLibre's about the layer missing source-layer, if it reports one.
    for (const message of state.errors.ae2) expect(message).toMatch(/outlines|source-layer/);
    expect(errors).toEqual([]);
  });

  test("AE3: raster walks two child hops to the item's COG, draws it, with the collection's attribution", async ({ page }) => {
    const errors = await guard(page, EXPECTED_CONSOLE);
    await open(page, "ok");
    const state = await pageState(page);
    expect(state.resolved.ae3).toEqual({ url: `${CLOUD}imagery.cog.tif`, attribution: "maplibre-yaml fixtures · CC-BY-4.0", stac: null, format: "cog" });
    expectFramed(state.loadCenters.ae3, "AE3");
    const imagery = await styleSource(page, "ae3", "imagery");
    expect(imagery.type).toBe("raster");
    expect(imagery.url).toBe(`cog://${CLOUD}imagery.cog.tif`);
    expect(imagery.tileSize).toBe(256);
    await waitForTiles(page, "ae3", ["imagery"]);
    const land = await pixelAt(page, "ae3", BBOX_CENTER);
    expect(distance(land, BACKGROUND), `land pixel ${land}`).toBeGreaterThan(60);
    await expect(page.locator("#ae3 .maplibregl-ctrl-attrib")).toContainText("maplibre-yaml fixtures · CC-BY-4.0");
    await expect(page.locator("#ae3 .ml-map-notice")).toHaveCount(0);
    expect(state.errors.ae3).toEqual([]);
    expect(errors).toEqual([]);
  });
});

test.describe("the unhappy paths: one notice each, in the catalog's own words", () => {
  test("missing-asset: no asset `nope`; the notice lists the assets the collection has", async ({ page }) => {
    const errors = await guard(page, EXPECTED_CONSOLE);
    await open(page, "missing-asset");
    const text = await noticeText(page, "map", "Source districts didn't load");
    expect(text).toContain("Collection boundaries/districts has no asset nope (as a key or a role); it has: data (geoparquet, data), data-fgb (flatgeobuf, data), visual (pmtiles, visual), version-2026-01-01 (geoparquet, archive), source (application/zip, source).");
    const state = await pageState(page);
    expect(state.resolved.map.url).toBeNull();
    expect(state.resolved.map.stac).toEqual({ href: "/gallery-assets/stac/boundaries/districts/collection.json", asset: "nope" });
    expect(errors).toEqual([]);
  });

  test("bad-version: no version-1999-01-01 asset; the notice lists the versions", async ({ page }) => {
    const errors = await guard(page, EXPECTED_CONSOLE);
    await open(page, "bad-version");
    const text = await noticeText(page, "map", "Source districts didn't load");
    expect(text).toContain("Collection boundaries/districts has no version-1999-01-01 asset; its versions are: 2026-01-01.");
    expect(errors).toEqual([]);
  });

  test("bad-item: no item r9; the notice lists the items", async ({ page }) => {
    const errors = await guard(page, EXPECTED_CONSOLE);
    await open(page, "bad-item");
    const text = await noticeText(page, "map", "Source imagery didn't load");
    expect(text).toContain("Collection raster/imagery has no item r9; its items are: r1, r2.");
    expect(errors).toEqual([]);
  });

  test("scheme: the collection's data asset is s3://; the notice says browsers cannot fetch it", async ({ page }) => {
    const errors = await guard(page, EXPECTED_CONSOLE);
    await open(page, "scheme");
    const text = await noticeText(page, "map", "Source districts didn't load");
    expect(text).toContain("Collection boundaries/s3-only keeps asset data at s3://fixtures-bucket/boundaries/districts.parquet, which browsers cannot fetch; publish it over https.");
    expect(errors).toEqual([]);
  });

  test("not-found: a collection.json that 404s is said with the status; el.update() pointing at the one that answers clears it", async ({ page }) => {
    const errors = await guard(page, EXPECTED_CONSOLE);
    await open(page, "not-found");
    const text = await noticeText(page, "map", "Source districts didn't load");
    expect(text).toMatch(/counties\/collection\.json didn't load \(404 Not Found\)/);
    await page.evaluate(() => (window as any).__stac.fix());
    expect(await page.evaluate(() => (window as any).__stac.resolved.fixed)).toBe(`${CLOUD}districts.parquet`);
    await expect(page.locator("#map .ml-map-notice")).toHaveCount(0);
    await waitForFeatures(page, "map", "districts");
    expect(errors).toEqual([]);
  });

  test("host-down (AE7): the notice says the catalog couldn't be reached; reload() with the host still down keeps it; el.update() to a host that answers recovers", async ({ page }) => {
    const errors = await guard(page, EXPECTED_CONSOLE);
    await open(page, "host-down");
    const text = await noticeText(page, "map", "Source districts didn't load");
    expect(text).toContain("The browser couldn't read http://127.0.0.1:1/stac/boundaries/districts/collection.json");
    expect(text).toContain("or it couldn't be reached");
    // The map itself is up (its ml-map:load fired, the basemap settled), without the source.
    await page.evaluate(() => (window as any).__stac.ready);
    await page.waitForFunction(() => (document.getElementById("map") as any).getMap().loaded());

    // reload(): the catalog is read again, the host is still down, the notice stays (one line, not two).
    await page.evaluate(() => (window as any).__stac.el.reload());
    await page.waitForTimeout(500);
    const after = await noticeText(page, "map", "Source districts didn't load");
    expect(after).toContain("or it couldn't be reached");
    expect(await page.locator("#map .ml-map-notice li").count()).toBe(1);

    // The href corrected (el.update): resolved again, the notice goes, the data loads (R13).
    await page.evaluate(() => (window as any).__stac.fix());
    expect(await page.evaluate(() => (window as any).__stac.resolved.fixed)).toBe(`${CLOUD}districts.parquet`);
    await expect(page.locator("#map .ml-map-notice")).toHaveCount(0);
    await waitForFeatures(page, "map", "districts");
    expect(errors).toEqual([]);
  });
});
