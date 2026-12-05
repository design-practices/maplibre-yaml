/**
 * In-browser reprojection (ml-cnv.8, ml-37r.12; plan 2026-12-05-001 U6,
 * U7) — browser verification, which is also the demo
 * (examples/verification/reprojection.html, and reprojection-cog.html for
 * projected COGs: a browser keeps only 16 WebGL maps alive per page).
 *
 * @remarks
 * Each map draws a projected file (or an EPSG:4326 COG) and its
 * longitude/latitude twin with the same paint, framed by fitTo on the
 * projected one. Alignment is checked on screenshots: the projected layer
 * alone and the twin alone cover the same pixels (within a pixel, and for
 * the COGs within resampling). Fixtures: scripts/fixtures/cloud-native.py,
 * reprojection.py and cog.py, served by e2e/server.mjs. Runs on every
 * maplibre-gl leg (4, 5, 6); hermetic.
 */
import { test, expect, type Page } from "@playwright/test";
import { PNG } from "pngjs";
import { mkdirSync, writeFileSync } from "node:fs";
import { differingPixels, paintedMask, unmatchedPixels } from "./pixels";

/** Fail on page errors and off-origin requests (hermeticity). */
async function guard(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url) || /^(data|blob):/.test(url)) return route.continue();
    errors.push(`external request (suite must stay hermetic): ${url}`);
    return route.abort();
  });
  return errors;
}

const PAGE = "/examples/verification/reprojection.html";
const COG_PAGE = "/examples/verification/reprojection-cog.html";
mkdirSync("e2e/results", { recursive: true });

/** Open the page with a console log, and wait for the named maps. */
async function open(page: Page, ...ids: string[]): Promise<string[]> {
  return openAt(page, PAGE, ids);
}

async function openAt(page: Page, path: string, ids: string[]): Promise<string[]> {
  const lines: string[] = [];
  page.on("console", (m) => lines.push(m.text()));
  await page.goto(path, { waitUntil: "domcontentloaded" });
  for (const id of ids) await page.evaluate((id) => (document.getElementById(id) as any).mapReady(), id);
  return lines;
}

/** Wait until both layers of a pair have drawn: features for vectors, tiles for rasters, then idle. */
async function settled(page: Page, id: string) {
  await page.waitForFunction(
    (id) => {
      const map = (document.getElementById(id) as any)?.getMap?.();
      if (!map || !map.getSource("proj") || !map.getSource("twin")) return false;
      const raster = /raster/.test(map.getSource("proj").type);
      if (!raster && (map.querySourceFeatures("proj").length === 0 || map.querySourceFeatures("twin").length === 0)) return false;
      return map.loaded() && map.areTilesLoaded() && !map.isMoving();
    },
    id,
    { timeout: 60_000 }
  );
}

/** The map's canvas with only one layer of its pair shown, or neither. */
async function shot(page: Page, id: string, which: "proj" | "twin" | "none"): Promise<PNG> {
  await page.evaluate(({ id, which }) => (window as any).__reproj.show(id, which), { id, which });
  return PNG.sync.read(await page.locator(`#${id} canvas.maplibregl-canvas`).screenshot());
}

/** The view fitTo framed. */
async function view(page: Page, id: string) {
  return page.evaluate((id) => {
    const map = (document.getElementById(id) as any).getMap();
    const c = map.getCenter();
    return { lng: c.lng, lat: c.lat, zoom: map.getZoom() };
  }, id);
}

/** `png` where `mask` is painted (black), `blank` elsewhere. */
function clipTo(png: PNG, mask: PNG, blank: PNG): PNG {
  const data = Buffer.from(blank.data);
  for (let i = 0; i < png.data.length; i += 4) {
    if (mask.data[i] === 0) for (let c = 0; c < 4; c++) data[i + c] = png.data[i + c]!;
  }
  return { width: png.width, height: png.height, data } as PNG;
}

/**
 * The projected layer covers what its twin covers. `painted`: the twin
 * alone against no layer, so the comparison is not vacuous. `clip`: the
 * projected file's footprint reaches past the twin's (a projected COG's box
 * drawn around the island in its own CRS): it is compared within the
 * twin's.
 */
async function expectAligned(
  page: Page,
  id: string,
  options: { radius?: number; tolerance?: number; within: number; outline?: boolean; clip?: boolean }
) {
  await page.locator(`#${id}`).scrollIntoViewIfNeeded();
  const blank = await shot(page, id, "none");
  const twin = await shot(page, id, "twin");
  const drawn = await shot(page, id, "proj");
  const projected = options.clip ? clipTo(drawn, paintedMask(blank, twin), blank) : drawn;
  await page.evaluate((id) => (window as any).__reproj.show(id, "both"), id);
  for (const [name, png] of [["twin", twin], ["proj", drawn]] as const) {
    writeFileSync(`e2e/results/reprojection_${id}_${name}.png`, PNG.sync.write(png));
  }
  // `outline`: compare where each draws, not its texture.
  const [a, b] = options.outline ? [paintedMask(blank, projected), paintedMask(blank, twin)] : [projected, twin];
  const none = options.outline ? paintedMask(blank, blank) : blank;
  const painted = differingPixels(none, b);
  const unmatched = unmatchedPixels(a, b, options);
  console.log(`[reprojection] ${id}: painted ${painted}, unmatched ${unmatched} (${((unmatched / painted) * 100).toFixed(2)}%)`);
  expect(painted, `${id}: the twin draws`).toBeGreaterThan(twin.width * twin.height * 0.03);
  expect(unmatched, `${id}: projected vs twin`).toBeLessThan(painted * options.within);
  // The measure tells drawings apart: the twin against no layer is far off.
  expect(unmatchedPixels(none, b, options), `${id}: twin vs no layer`).toBeGreaterThan(painted * 0.5);
}

/** Framed by fitTo on the projected source: the island, at a zoom that shows it (the documents say [0, 0] z2). */
async function expectFramed(page: Page, id: string) {
  const v = await view(page, id);
  expect(Math.abs(v.lng - 10.2), `${id} ${JSON.stringify(v)}`).toBeLessThan(0.05);
  expect(Math.abs(v.lat - 42.15), `${id} ${JSON.stringify(v)}`).toBeLessThan(0.05);
  expect(v.zoom, id).toBeGreaterThan(8);
}

test.describe("projected data draws where its longitude/latitude twin does", () => {
  test("GeoParquet and FlatGeobuf: aligned, framed, one console note per file naming its CRS", async ({ page }) => {
    test.setTimeout(180_000);
    const errors = await guard(page);
    const ids = ["gp-2272", "gp-2272-view", "gp-native-2272", "fgb-3857", "fgb-32632", "fgb-wkt"];
    const lines = await open(page, ...ids);
    for (const id of ids) {
      await settled(page, id);
      await expectFramed(page, id);
      // The points are small: matched within a pixel, the districts' outlines too.
      await expectAligned(page, id, { radius: 1, tolerance: 24, within: 0.02 });
      await expect(page.locator(`#${id} .ml-map-notice`)).toHaveCount(0);
    }

    // load: viewport reads the view (AE3): at the zoom fitTo clamps to (the
    // source's minzoom, 10) fewer than the file's 48 districts, where the
    // whole-file read holds all of them.
    const counts = await page.evaluate(async () => {
      // The source's data (getData from maplibre-gl 4.? on; _data before).
      const features = async (id: string, source: string) => {
        const src = (document.getElementById(id) as any).getMap().getSource(source);
        const data = typeof src.getData === "function" ? await src.getData() : src._data;
        return (data?.features ?? []).length;
      };
      return { view: await features("gp-2272-view", "proj"), whole: await features("gp-2272", "proj") };
    });
    expect(counts.whole).toBe(48);
    expect(counts.view).toBeGreaterThan(0);
    expect(counts.view).toBeLessThan(48);

    // One note per file (districts-2272.parquet is on two maps: one note), naming the CRS; nothing on the page.
    const notes = (file: string) =>
      lines.filter((l) => l.includes(`/${file}"`) && l.includes("reprojecting it in the browser"));
    for (const [file, crs] of [
      ["districts-2272.parquet", "EPSG:2272"],
      ["districts-native-2272.parquet", "EPSG:2272"],
      ["districts-3857.fgb", "EPSG:3857"],
      ["points-32632.fgb", "EPSG:32632"],
      // Its WKT names no code, and calls itself "unknown".
      ["districts-tmerc-wkt.fgb", "a custom CRS"],
    ] as const) {
      expect(notes(file), `${file}\n${lines.join("\n")}`).toHaveLength(1);
      expect(notes(file)[0]).toContain(`is in ${crs}; reprojecting it in the browser.`);
      expect(notes(file)[0]).toContain("For a large file, writing it in EPSG:4326 loads faster.");
    }
    // The lon/lat twins are not noted.
    expect(lines.filter((l) => /\/(districts|points)\.(parquet|fgb)"/.test(l))).toEqual([]);
    await page.screenshot({ path: "e2e/results/reprojection_vectors.png", fullPage: true });
    expect(errors).toEqual([]);
  });

  test("an EPSG:4326 COG as photo, raster-dem hillshade and colorRamp: aligned with its Web Mercator twin, framed (AE4)", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const errors = await guard(page);
    const ids = ["cog-photo", "cog-dem", "cog-ramp"];
    const lines = await open(page, ...ids);
    for (const id of ids) {
      await settled(page, id);
      await expectFramed(page, id);
      // Two grids of different resolution, sampled nearest: matched within a
      // pixel and a little colour. A hillshade shades each grid's resampling
      // steps (stripes), so for it the outline of what is shaded is compared.
      await expectAligned(page, id, { radius: 1, tolerance: 40, within: 0.05, outline: id === "cog-dem" });
      await expect(page.locator(`#${id} .ml-map-notice`)).toHaveCount(0);
    }
    // At zoom 12 (AE4), within a pixel.
    await page.evaluate(() => (document.getElementById("cog-photo") as any).getMap().jumpTo({ center: [10.2, 42.15], zoom: 12 }));
    await settled(page, "cog-photo");
    await expectAligned(page, "cog-photo", { radius: 1, tolerance: 40, within: 0.05 });
    // A COG is warped, not reprojected through the projection chunk: no note.
    expect(lines.filter((l) => l.includes("reprojecting it in the browser") && l.includes(".tif"))).toEqual([]);
    await page.screenshot({ path: "e2e/results/reprojection_cogs.png", fullPage: true });
    expect(errors).toEqual([]);
  });

  test("across the antimeridian: Alaska Albers features stay one piece, framed on the Aleutians, not banded round the world", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const errors = await guard(page);
    const lines = await open(page, "fgb-3338");
    await settled(page, "fgb-3338");
    // fitTo frames the boxes (176°E to 168°W), not the world.
    const v = await view(page, "fgb-3338");
    const lng = ((((v.lng + 180) % 360) + 360) % 360) - 180;
    expect(Math.abs(lng - -176), JSON.stringify(v)).toBeLessThan(2);
    expect(Math.abs(v.lat - 52.7), JSON.stringify(v)).toBeLessThan(1);
    expect(v.zoom).toBeGreaterThan(3);
    // Drawn where the unwrapped lon/lat twin is: the box across 180° is one box, not a band.
    await expectAligned(page, "fgb-3338", { radius: 1, tolerance: 24, within: 0.02 });
    await expect(page.locator("#fgb-3338 .ml-map-notice")).toHaveCount(0);
    expect(lines.filter((l) => l.includes("/aleutians-3338.fgb\"") && l.includes("is in EPSG:3338; reprojecting it"))).toHaveLength(1);
    expect(errors).toEqual([]);
  });

  test("a COG in 0–360° longitudes draws round the whole world, both hemispheres", async ({ page }) => {
    const errors = await guard(page);
    await open(page, "cog-0360");
    await page.waitForFunction(
      () => {
        const map = (document.getElementById("cog-0360") as any)?.getMap?.();
        return map && map.getSource("global") && map.loaded() && map.areTilesLoaded() && !map.isMoving();
      },
      undefined,
      { timeout: 60_000 }
    );
    await page.locator("#cog-0360").scrollIntoViewIfNeeded();
    const png = PNG.sync.read(await page.locator("#cog-0360 canvas.maplibregl-canvas").screenshot());
    // Opaque, coloured pixels on both sides of 0°, and of 180°: the grid's eastern half drawn west of 0°.
    const painted = (x0: number, x1: number) => {
      let n = 0;
      const y = Math.floor(png.height / 2);
      for (let x = Math.floor(x0 * png.width); x < Math.floor(x1 * png.width); x++) {
        const i = (y * png.width + x) * 4;
        if (png.data[i + 3]! > 200 && Math.abs(png.data[i]! - png.data[i + 2]!) > 30) n++;
      }
      return n;
    };
    const left = painted(0.05, 0.45);
    const right = painted(0.55, 0.95);
    expect(left, `west of 0°: ${left}, east: ${right}`).toBeGreaterThan(0.3 * png.width * 0.4);
    expect(right, `west of 0°: ${left}, east: ${right}`).toBeGreaterThan(0.3 * png.width * 0.4);
    await expect(page.locator("#cog-0360 .ml-map-notice")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("projected COGs (UTM photo and hillshade, LAEA, a Lambert conformal conic and Mollweide by GeoKeys): warped where their Web Mercator twin draws, framed (R14)", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const errors = await guard(page);
    const ids = ["cog-utm", "cog-utm-dem", "cog-laea", "cog-lcc", "cog-moll"];
    const lines = await openAt(page, COG_PAGE, ids);
    for (const id of ids) {
      await settled(page, id);
      // fitTo frames the island from the preflight's bounds, in lon/lat through the projection chunk.
      await expectFramed(page, id);
      // As the 4326 pairs (two grids of different resolution, sampled
      // nearest), within the twin's footprint; the hillshade by outline (a
      // coarser grid sampled nearest shades its skipped rows as lines, and
      // the file's own box, rotated, as an edge).
      await expectAligned(page, id, { radius: 1, tolerance: 40, within: 0.05, outline: id === "cog-utm-dem", clip: true });
      await expect(page.locator(`#${id} .ml-map-notice`)).toHaveCount(0);
    }
    // At zoom 12, within a pixel.
    await page.evaluate(() => (document.getElementById("cog-utm") as any).getMap().jumpTo({ center: [10.2, 42.15], zoom: 12 }));
    await settled(page, "cog-utm");
    await expectAligned(page, "cog-utm", { radius: 1, tolerance: 40, within: 0.05, clip: true });
    // Warped per tile, not reprojected on read: no console note.
    expect(lines.filter((l) => l.includes("reprojecting it in the browser") && l.includes(".tif"))).toEqual([]);
    // The projection chunk was loaded, once, through the host.
    expect(await page.evaluate(() => performance.getEntriesByType("resource").filter((r) => /chunks\/proj\.js/.test(r.name)).length)).toBe(1);
    await page.screenshot({ path: "e2e/results/reprojection_projected_cogs.png", fullPage: true });
    expect(errors).toEqual([]);
  });

  test("a CRS with no definition, and a COG in a projection method not included, are refused in plain words (AE5)", async ({ page }) => {
    const errors = await guard(page);
    const lines = await open(page, "refusals");
    const notice = page.locator("#refusals .ml-map-notice");
    await expect(notice).toContainText(
      "Layer nodefinition has no data: /gallery-assets/cloud-native/districts-9999.parquet is in EPSG:9999, and " +
        "maplibre-yaml has no definition for it. Reproject it: ogr2ogr -t_srs EPSG:4326 out.parquet districts-9999.parquet."
    );
    await expect(notice).toContainText(
      "Layer unknowncrs has no data: /gallery-assets/cloud-native/districts-unknown-crs.fgb is in EPSG:3400, and " +
        "maplibre-yaml has no definition for it. Reproject it: ogr2ogr -t_srs EPSG:4326 out.fgb districts-unknown-crs.fgb."
    );
    await expect(notice).toContainText(
      "Source cass didn't load: /gallery-assets/cloud-native/imagery-cass.cog.tif is in a user-defined projection, " +
        "which uses a projection method maplibre-yaml doesn't include (Cassini-Soldner). Reproject it: gdalwarp " +
        "-t_srs EPSG:3857 -of COG -co COMPRESS=DEFLATE imagery-cass.cog.tif out.tif (GDAL 3.1 or later)."
    );
    // Refused, not reprojected: no note for them.
    expect(lines.filter((l) => /districts-9999|districts-unknown-crs|imagery-cass/.test(l) && l.includes("reprojecting"))).toEqual([]);
    expect(errors).toEqual([]);
  });
});
