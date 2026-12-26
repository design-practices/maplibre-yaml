/**
 * Large GeoJSON drawn from tiles cut in a worker (ml-37r.18, U10–U14) —
 * browser verification, which is also the demo
 * (examples/verification/large-geojson/index.html).
 *
 * @remarks
 * A GeoJSON `url:` whose file reaches the size threshold is streamed to a
 * worker, cut into vector tiles there, and drawn from those: the main
 * thread never parses or holds the features. The page lowers the
 * threshold through the host's setting (`MLMap.largeGeoJSON`, or the
 * `largeGeoJSON` renderer option) so synthetic parcels from the test
 * server stand in for a large file; `?mode=main` is the same page with
 * tiling off — the path every document took before — and each check
 * compares the two: what a reader sees, queries, clicks and is told must
 * not change. Runs on every maplibre-gl leg of the CI matrix (4.x, 5.x,
 * 6.x); maplibre-gl 6 writes nested property values with its JSON prefix
 * and returns them as objects, earlier majors as JSON strings — on both
 * paths alike.
 *
 * ml-yor8: a tiler worker that stops (`?crash=read|later`, a stand-in for
 * running out of memory) gives way to the main-thread path with the same
 * map; a live `url:` edit across the threshold moves the source between a
 * geojson source and tiles both ways, ending the old worker; an expression
 * that reads a nested value on a tiled source is named to the page (vector
 * tiles hold JSON text there — MapLibre's limitation as much as ours).
 */
import { test, expect, type Page } from "@playwright/test";
import { PNG } from "pngjs";
import { unmatchedPixels } from "./pixels";

const PAGE = "/examples/verification/large-geojson/index.html";

async function guard(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url) || /^(data|blob):/.test(url)) return route.continue();
    if (/refused\.example/.test(url)) errors.push(`a refused URL was requested: ${url}`);
    else errors.push(`external request (suite must stay hermetic): ${url}`);
    return route.abort();
  });
  return errors;
}

/** Open the page and wait until its map has its data and has drawn it. */
async function open(page: Page, query: string): Promise<void> {
  await page.goto(`${PAGE}?${query}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => typeof (document.getElementById("map") as any)?.mapReady === "function");
  await page.evaluate(() => (document.getElementById("map") as any).mapReady());
  await page.waitForFunction(() => ((window as any).__events ?? []).some((e: any) => e.type !== "ml-map:layer-classified"), undefined, {
    timeout: 60_000,
  });
  await idle(page);
}

/** The next `idle` of the map, after a repaint. */
async function idle(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const map = (document.getElementById("map") as any).getMap();
        map.once("idle", () => resolve());
        map.triggerRepaint();
      })
  );
}

const sourceType = (page: Page, id: string) =>
  page.evaluate((id) => (document.getElementById("map") as any).getMap().getSource(id)?.type, id);

const version = (page: Page) => page.evaluate(() => (document.getElementById("map") as any).getMap().version ?? "");

/** What `queryRenderedFeatures` hands the page at each point: ids, properties, the layer's source-layer aside. */
function queryAt(page: Page, points: [number, number][], layers: string[]) {
  return page.evaluate(
    ({ points, layers }) => {
      const map = (document.getElementById("map") as any).getMap();
      return points.map((p) =>
        map
          .queryRenderedFeatures([[p[0] - 6, p[1] - 6], [p[0] + 6, p[1] + 6]], { layers })
          .map((f: any) => ({ layer: f.layer.id, id: f.id, properties: f.properties, type: f.geometry?.type, hover: f.state?.hover ?? false }))
          .sort((a: any, b: any) => String(a.layer + a.id).localeCompare(String(b.layer + b.id)))
      );
    },
    { points, layers }
  );
}

/**
 * 20 points to query: the centres of 16 parcels spread over the view (from
 * what the page draws), and 4 points of the canvas between and beside them.
 */
async function points(page: Page): Promise<[number, number][]> {
  return page.evaluate(() => {
    const map = (document.getElementById("map") as any).getMap();
    const all = map.queryRenderedFeatures({ layers: ["lots"] });
    const seen = new Set();
    const lots = all.filter((f: any) => !seen.has(f.id) && seen.add(f.id));
    lots.sort((a: any, b: any) => a.id - b.id);
    const out: [number, number][] = [];
    for (let i = 0; i < 16; i++) {
      const ring = lots[Math.floor((i * lots.length) / 16)].geometry.coordinates[0];
      const c = ring.slice(0, -1).reduce((s: number[], p: number[]) => [s[0] + p[0], s[1] + p[1]], [0, 0]).map((v: number) => v / (ring.length - 1));
      const px = map.project(c);
      out.push([Math.round(px.x), Math.round(px.y)]);
    }
    const c = map.getCanvas();
    out.push([10, 10], [c.clientWidth - 10, c.clientHeight - 10], [Math.round(c.clientWidth / 2), Math.round(c.clientHeight / 2)], [Math.round(c.clientWidth / 3), Math.round(c.clientHeight / 3)]);
    return out;
  });
}

const canvasPng = async (page: Page) => PNG.sync.read(await page.locator("#map canvas.maplibregl-canvas").screenshot());

const noticeText = async (page: Page) => (await page.locator("#map .ml-map-notice").innerText()).replace(/\s+/g, " ").trim();

const legendLines = (page: Page) => page.locator(".ml-map-legend").locator(".legend-group-heading, .legend-label").allTextContents();

test.describe.configure({ timeout: 180_000 });

test("a large file draws from tiles cut in a worker, and reads exactly as the geojson source it replaces", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1000, height: 700 } });
  const tiled = await context.newPage();
  const plain = await context.newPage();
  const errors = [...(await guard(tiled)), ...(await guard(plain))];
  const requests: string[] = [];
  tiled.on("request", (r) => requests.push(r.url()));

  await open(tiled, "mode=tile");
  await open(plain, "mode=main");

  // The tiled map: a vector source of the worker's tiles, its layers on MapLibre's layer name for a geojson source's tiles.
  expect(await sourceType(tiled, "parcels")).toBe("vector");
  expect(await sourceType(plain, "parcels")).toBe("geojson");
  expect(await tiled.evaluate(() => (document.getElementById("map") as any).getMap().getLayer("lots").sourceLayer)).toBe("_geojsonTileLayer");
  expect(requests.some((u) => /chunks\/geojson-tiler\.js/.test(u))).toBe(true);
  // One request for the file (the fitTo prefetch and the source share it).
  expect(requests.filter((u) => /synthetic\/parcels\.geojson/.test(u))).toHaveLength(1);

  // layer:data-loaded: the same count, from the worker.
  const loaded = (page: Page) =>
    page.evaluate(() => (window as any).__events.filter((e: any) => e.type === "ml-map:layer-data-loaded").map((e: any) => e.featureCount));
  expect(await loaded(tiled)).toEqual([3000]);
  expect(await loaded(plain)).toEqual([3000]);

  // fitTo framed the same bounds: the worker's, and the parsed data's.
  const camera = (page: Page) =>
    page.evaluate(() => {
      const map = (document.getElementById("map") as any).getMap();
      const c = map.getCenter();
      return { lng: +c.lng.toFixed(6), lat: +c.lat.toFixed(6), zoom: +map.getZoom().toFixed(4) };
    });
  expect(await camera(tiled)).toEqual(await camera(plain));

  // Computed classify breaks from the worker's column scan: the same legend.
  const legend = await legendLines(tiled);
  expect(legend.length).toBeGreaterThanOrEqual(5);
  expect(legend).toEqual(await legendLines(plain));

  // queryRenderedFeatures at 20 points: the same features, ids and properties — nested values included.
  const at = await points(plain);
  const layers = ["lots", "outlines", "legacy-filter"];
  const a = await queryAt(tiled, at, layers);
  const b = await queryAt(plain, at, layers);
  expect(a.flat().filter((f: any) => f.layer === "lots").length).toBeGreaterThanOrEqual(16);
  expect(a).toEqual(b);
  // Filters by id and by $type / geometry-type select the same features (some points have outlines, some not).
  expect(a.flat().filter((f: any) => f.layer === "outlines").length).toBeGreaterThan(0);
  expect(a.flat().filter((f: any) => f.layer === "legacy-filter").length).toBeGreaterThan(0);
  const zoning = a.flat().find((f: any) => f.properties.Zoning !== undefined)?.properties.Zoning;
  expect(zoning, "a nested property value at one of the points").toBeDefined();
  const major = Number((await version(tiled)).split(".")[0]);
  if (major >= 6) expect(typeof zoning).toBe("object");
  else expect(typeof zoning).toBe("string");

  // The same picture.
  const unmatched = unmatchedPixels(await canvasPng(tiled), await canvasPng(plain), { radius: 1, tolerance: 24 });
  expect(unmatched).toBeLessThan(1000 * 700 * 0.005);

  // A click opens the same popup.
  const [cx, cy] = at.find((_, i) => a[i]!.some((f: any) => f.layer === "lots"))!;
  const popupText = async (page: Page) => {
    const box = (await page.locator("#map canvas.maplibregl-canvas").boundingBox())!;
    await page.mouse.click(box.x + cx, box.y + cy);
    const popup = page.locator(".maplibregl-popup-content");
    await expect(popup).toBeVisible();
    return (await popup.innerText()).replace(/\s+/g, " ").trim();
  };
  const popup = await popupText(tiled);
  expect(popup).toMatch(/\d+ [A-Z ]+ Built \d{4}/);
  expect(popup).toBe(await popupText(plain));

  expect(errors).toEqual([]);
  await context.close();
});

test("hover lights a parcel on both sides of a tile boundary", async ({ page }) => {
  const errors = await guard(page);
  for (const mode of ["tile", "main"]) {
    await open(page, `mode=${mode}`);
    // In close: several tile boundaries in view.
    await page.evaluate(() => (document.getElementById("map") as any).getMap().jumpTo({ zoom: 17.5 }));
    await idle(page);
    // A parcel that a tile boundary (at the zoom its tiles are cut for) runs through.
    const target = await page.evaluate(() => {
      const map = (document.getElementById("map") as any).getMap();
      const n = 2 ** Math.floor(map.getZoom());
      const lngOf = (x: number) => (x / n) * 360 - 180;
      const latOf = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
      const tx = (lng: number) => ((lng + 180) / 360) * n;
      const ty = (lat: number) => ((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * n;
      for (const f of map.queryRenderedFeatures({ layers: ["lots"] })) {
        const ring: number[][] = f.geometry.coordinates[0];
        const lngs = ring.map((p) => p[0]!);
        const lats = ring.map((p) => p[1]!);
        const cLng = lngs.reduce((s, v) => s + v, 0) / lngs.length;
        const cLat = lats.reduce((s, v) => s + v, 0) / lats.length;
        const x = Math.ceil(tx(Math.min(...lngs)));
        const y = Math.ceil(ty(Math.max(...lats)));
        const sides: { at: [number, number]; vertical: boolean }[] = [];
        if (x < tx(Math.max(...lngs))) sides.push({ at: [lngOf(x), cLat], vertical: true });
        if (y < ty(Math.min(...lats))) sides.push({ at: [cLng, latOf(y)], vertical: false });
        for (const { at, vertical } of sides) {
          const p = map.project(at);
          const one: [number, number] = vertical ? [p.x - 2, p.y] : [p.x, p.y - 2];
          const two: [number, number] = vertical ? [p.x + 2, p.y] : [p.x, p.y + 2];
          const l = map.queryRenderedFeatures(one, { layers: ["lots"] })[0];
          const r = map.queryRenderedFeatures(two, { layers: ["lots"] })[0];
          if (l && r && l.id === f.id && r.id === f.id) return { id: f.id, left: one, right: two };
        }
      }
      return null;
    });
    expect(target, `${mode}: a parcel across a tile boundary`).not.toBeNull();
    const box = (await page.locator("#map canvas.maplibregl-canvas").boundingBox())!;
    await page.mouse.move(box.x + target!.left[0], box.y + target!.left[1]);
    await idle(page);
    const lit = await page.evaluate(
      (t) => [t.left, t.right].map((p) => (document.getElementById("map") as any).getMap().queryRenderedFeatures(p, { layers: ["lots"] })),
      target!
    );
    expect(lit.map((fs: any[]) => fs.find((f: any) => f.id === target!.id)?.state?.hover), mode).toEqual([true, true]);
  }
  expect(errors).toEqual([]);
});

test("a source a vector source can't stand in for stays a geojson source, whatever its size", async ({ page }) => {
  const errors = await guard(page);
  await open(page, "mode=tile&case=disqualified");
  await page.waitForFunction(
    () => (window as any).__events.filter((e: any) => e.type === "ml-map:layer-data-loaded").length >= 6,
    undefined,
    { timeout: 60_000 }
  );
  for (const id of ["clustered", "metrics", "gradient", "refreshed", "inline", "timed"]) {
    expect(await sourceType(page, id), id).toBe("geojson");
  }
  expect(await sourceType(page, "plain")).toBe("vector");
  expect(errors).toEqual([]);
});

for (const kase of ["missing", "broken"]) {
  test(`a file that doesn't load says so in the same words: ${kase}`, async ({ page }) => {
    await guard(page);
    const say = async (mode: string) => {
      await page.goto(`${PAGE}?mode=${mode}&case=${kase}`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => typeof (document.getElementById("map") as any)?.mapReady === "function");
      await page.evaluate(() => (document.getElementById("map") as any).mapReady());
      await expect(page.locator("#map .ml-map-notice")).toBeVisible({ timeout: 60_000 });
      const events = await page.evaluate(() => (window as any).__events.map((e: any) => [e.type, e.error]));
      return { notice: await noticeText(page), events };
    };
    const tiled = await say("tile");
    const plain = await say("main");
    expect(tiled.notice.length).toBeGreaterThan(10);
    expect(tiled).toEqual(plain);
  });
}

test("no tiler on the page — its chunk blocked, or blob: workers refused — reads the file as before", async ({ page }) => {
  const errors = await guard(page);
  // The chunk can't be downloaded.
  await page.route("**/chunks/geojson-tiler.js*", (route) => route.abort());
  await open(page, "mode=tile");
  expect(await sourceType(page, "parcels")).toBe("geojson");
  expect(await page.evaluate(() => (window as any).__events.filter((e: any) => e.type === "ml-map:layer-data-loaded").map((e: any) => e.featureCount))).toEqual([3000]);
  await expect(page.locator("#map .ml-map-notice")).toHaveCount(0);
  await page.unroute("**/chunks/geojson-tiler.js*");

  // The tiler's worker refused (as a Content Security Policy without blob: in worker-src refuses it).
  await page.addInitScript(() => {
    const Native = window.Worker;
    (window as any).Worker = class extends Native {
      constructor(url: string | URL, options?: WorkerOptions) {
        if (options?.name === "maplibre-yaml geojson tiler") throw new DOMException("refused by the page's policy", "SecurityError");
        super(url, options);
      }
    };
  });
  await open(page, "mode=tile");
  expect(await sourceType(page, "parcels")).toBe("geojson");
  await expect(page.locator("#map .ml-map-notice")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a real Content Security Policy without blob: workers: read as before (maplibre-gl 6, whose own worker is a file)", async ({ page }) => {
  const errors = await guard(page);
  await page.goto(`${PAGE}?mode=main&case=missing`, { waitUntil: "domcontentloaded" });
  const major = await page.evaluate(async () => {
    const gl: any = await import("maplibre-gl" as string);
    return Number(String((gl.default ?? gl).getVersion?.() ?? "0").split(".")[0]);
  });
  test.skip(major < 6, "maplibre-gl 4 and 5 start their own worker from a blob: URL too");
  await page.route(`**${PAGE}*`, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), "content-security-policy": "worker-src 'self'" } });
  });
  await open(page, "mode=tile");
  expect(await sourceType(page, "parcels")).toBe("geojson");
  await expect(page.locator("#map .ml-map-notice")).toHaveCount(0);
  expect(errors.filter((e) => !/worker-src|Content Security Policy/i.test(e))).toEqual([]);
});

test("the renderer option tiles, and an allowedOrigins refusal reads the same either way", async ({ page }) => {
  const errors = await guard(page);
  const run = async (mode: string) => {
    await page.goto(`/examples/verification/large-geojson/renderer.html?mode=${mode}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => (window as any).__loaded);
    await page.evaluate(() => (window as any).__loaded);
    await page.waitForFunction(() => document.querySelectorAll("#notice li").length > 0);
    return {
      type: await page.evaluate(() => (window as any).__renderer.getMap().getSource("parcels")?.type),
      notice: await page.locator("#notice").innerText(),
    };
  };
  const tiled = await run("tile");
  const plain = await run("main");
  expect(tiled.type).toBe("vector");
  expect(plain.type).toBe("geojson");
  expect(tiled.notice).toContain("refused");
  expect(tiled.notice).toBe(plain.notice);
  expect(errors).toEqual([]);
});

/** Every `ml-map:layer-data-loaded` count so far. */
const loadedCounts = (page: Page) =>
  page.evaluate(() => (window as any).__events.filter((e: any) => e.type === "ml-map:layer-data-loaded").map((e: any) => e.featureCount));

/** What a reader sees and queries: the legend, the features at 20 points, the picture. */
async function sameMap(a: Page, b: Page, label: string): Promise<void> {
  expect(await legendLines(a), `${label}: legend`).toEqual(await legendLines(b));
  const at = await points(b);
  const layers = ["lots", "outlines", "legacy-filter"];
  expect(await queryAt(a, at, layers), `${label}: queryRenderedFeatures`).toEqual(await queryAt(b, at, layers));
  const unmatched = unmatchedPixels(await canvasPng(a), await canvasPng(b), { radius: 1, tolerance: 24 });
  expect(unmatched, `${label}: pixels`).toBeLessThan(1000 * 700 * 0.005);
}

for (const when of ["read", "later"] as const) {
  test(`a tiler worker that stops ${when === "read" ? "while it reads the file" : "after the map drew from its tiles"} (ml-yor8): the file is read on the page instead — the same map — and the console says why, once`, async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1000, height: 700 } });
    const crashed = await context.newPage();
    const plain = await context.newPage();
    const errors = [...(await guard(crashed)), ...(await guard(plain))];
    const warnings: string[] = [];
    crashed.on("console", (m) => {
      if (m.type() === "warning") warnings.push(m.text());
    });

    await open(crashed, `mode=tile&crash=${when}`);
    // The stand-in fired (a check of the simulation itself, not the product): the worker stopped.
    await expect
      .poll(() => crashed.evaluate(() => (window as any).__tilers.map((t: any) => t.crashed)), { message: "the simulated worker stop fired" })
      .toEqual([true]);
    await crashed.waitForFunction(() => (document.getElementById("map") as any).getMap().getSource("parcels")?.type === "geojson", undefined, {
      timeout: 60_000,
    });
    await crashed.waitForFunction((n) => (window as any).__events.filter((e: any) => e.type === "ml-map:layer-data-loaded").length >= n, when === "read" ? 1 : 2);
    await idle(crashed);
    await open(plain, "mode=main");

    // One worker, stopped; the source and every layer back on a geojson source, in place.
    expect(await crashed.evaluate(() => (window as any).__tilers)).toEqual([{ terminated: true, crashed: true }]);
    expect(await crashed.evaluate(() => (document.getElementById("map") as any).getMap().getLayer("lots").sourceLayer)).toBeUndefined();
    // Read once by the worker (it stopped), once here.
    expect(await loadedCounts(crashed)).toEqual(when === "read" ? [3000] : [3000, 3000]);
    await sameMap(crashed, plain, `crash=${when}`);

    // Not the file's failure: no notice on the map; one console line saying why.
    await expect(crashed.locator("#map .ml-map-notice")).toHaveCount(0);
    expect(warnings.filter((w) => /tiling .* stopped/.test(w))).toEqual([
      expect.stringMatching(
        /^\[maplibre-yaml\] Source "parcels": the worker tiling \/synthetic\/parcels\.geojson\?n=3000&nested stopped \(Uncaught RangeError: Array buffer allocation failed \(simulated\)\), so the file is read on the page instead/
      ),
    ]);
    expect(errors).toEqual([]);
    await context.close();
  });
}

test("a live url: edit across the size threshold moves the source between a geojson source and tiles, both ways, leaving no worker behind (ml-yor8)", async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: { width: 1000, height: 700 } });
  const tiled = await context.newPage();
  const plain = await context.newPage();
  const errors = [...(await guard(tiled)), ...(await guard(plain))];
  // 50 parcels: below the page's threshold, a geojson source on both.
  await open(tiled, "mode=tile&n=50");
  await open(plain, "mode=main&n=50");
  expect(await sourceType(tiled, "parcels")).toBe("geojson");

  /** Point the document's source at `n` parcels, as an editor's live update does; resolves once the new data is drawn. */
  const edit = async (page: Page, n: number) => {
    const before = (await loadedCounts(page)).length;
    const outcome = await page.evaluate(async (n) => {
      const el = document.getElementById("map") as any;
      const doc = JSON.parse(JSON.stringify(el.getDocument()));
      doc.sources.parcels.url = `/synthetic/parcels.geojson?n=${n}&nested`;
      return (await el.update(doc)).outcome;
    }, n);
    expect(outcome).toBe("applied");
    await page.waitForFunction(
      ({ before, n }) => (window as any).__events.filter((e: any) => e.type === "ml-map:layer-data-loaded").slice(before).some((e: any) => e.featureCount === n),
      { before, n },
      { timeout: 60_000 }
    );
    await page.waitForFunction(() => (document.querySelectorAll(".ml-map-legend .legend-label").length ?? 0) >= 5);
    await idle(page);
  };

  // Up: a large file — drawn from tiles, its layers moved onto them; the opt-out page parses it, as before.
  await edit(tiled, 3000);
  await edit(plain, 3000);
  expect(await sourceType(tiled, "parcels")).toBe("vector");
  expect(await sourceType(plain, "parcels")).toBe("geojson");
  expect(await tiled.evaluate(() => (document.getElementById("map") as any).getMap().getLayer("outlines").sourceLayer)).toBe("_geojsonTileLayer");
  expect(await tiled.evaluate(() => (window as any).__tilers)).toEqual([{ terminated: false, crashed: false }]);
  await sameMap(tiled, plain, "edited to 3,000 parcels");

  // Down again: a geojson source; the worker ended (no tiles of the old file left to draw).
  await edit(tiled, 50);
  await edit(plain, 50);
  expect(await sourceType(tiled, "parcels")).toBe("geojson");
  expect(await tiled.evaluate(() => (window as any).__tilers)).toEqual([{ terminated: true, crashed: false }]);
  expect(await tiled.evaluate(() => (document.getElementById("map") as any).getMap().getLayer("lots").sourceLayer)).toBeUndefined();
  await sameMap(tiled, plain, "edited back to 50 parcels");

  // And up once more: a new worker, the old one still ended.
  await edit(tiled, 3000);
  expect(await sourceType(tiled, "parcels")).toBe("vector");
  expect(await tiled.evaluate(() => (window as any).__tilers.map((t: any) => t.terminated))).toEqual([true, false]);
  expect(errors).toEqual([]);
  await context.close();
});

test("an expression reading a nested value on a tiled source sees JSON text, as MapLibre's vector tiles hold it — and the page is told (ml-yor8)", async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: { width: 1000, height: 700 } });
  const tiled = await context.newPage();
  const plain = await context.newPage();
  const errors = [...(await guard(tiled)), ...(await guard(plain))];
  const said = (page: Page) => {
    const lines: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "warning") lines.push(m.text());
    });
    return lines;
  };
  const tiledWarnings = said(tiled);
  const plainWarnings = said(plain);
  await open(tiled, "mode=tile&case=nested");
  await open(plain, "mode=main&case=nested");
  expect(await sourceType(tiled, "parcels")).toBe("vector");
  // The console's words: code in quotes.
  await expect.poll(() => tiledWarnings.filter((w) => /reads "Zoning"/.test(w)).length).toBe(1);
  expect(tiledWarnings.find((w) => /reads "Zoning"/.test(w))).toMatch(
    /Layer "zoned" reads "Zoning", which hold objects or arrays in source "parcels": a large GeoJSON file drawn from vector tiles, where its expressions see them as JSON text/
  );
  // The layer reading only flat values is not named; the main thread's geojson source has nothing to say.
  expect(tiledWarnings.filter((w) => /Layer "plain"/.test(w))).toEqual([]);
  expect(plainWarnings.filter((w) => /JSON text/.test(w))).toEqual([]);
  // The limitation itself: the geojson source colours by district, the tiles can't (every lot the fallback grey).
  // Should this ever match, MapLibre's vector tiles kept the values: drop the hint and this check.
  const unmatched = unmatchedPixels(await canvasPng(tiled), await canvasPng(plain), { radius: 1, tolerance: 24 });
  expect(unmatched).toBeGreaterThan(1000 * 700 * 0.01);
  expect(errors).toEqual([]);
  await context.close();
});

test("200,000 parcels: the page's heap after GC stays small — the features live in the worker", async ({ page }) => {
  test.setTimeout(300_000);
  const errors = await guard(page);
  await open(page, "mode=tile&n=200000&gzip");
  expect(await sourceType(page, "parcels")).toBe("vector");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("HeapProfiler.enable");
  await cdp.send("HeapProfiler.collectGarbage");
  await cdp.send("HeapProfiler.collectGarbage");
  const { usedSize } = (await cdp.send("Runtime.getHeapUsage")) as { usedSize: number };
  const mb = usedSize / 1e6;
  console.log(`[large-geojson] 200k parcels, tiled: main heap after GC ${mb.toFixed(1)} MB`);
  expect(mb).toBeLessThan(50);
  expect(await page.evaluate(() => (window as any).__events.find((e: any) => e.type === "ml-map:layer-data-loaded")?.featureCount)).toBe(200000);
  expect(errors).toEqual([]);
});
