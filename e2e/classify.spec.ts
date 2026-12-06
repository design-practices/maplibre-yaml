/**
 * classify: (0.9, ml-6x0) — browser verification, which is also the demo.
 *
 * @remarks
 * The unit suites prove the compiled expressions against MapLibre's own
 * evaluator; only a real map proves the reader sees them: classes drawn in
 * their colours at known features, computed breaks landing when a fetched
 * source arrives, no-data features GREY rather than the black MapLibre
 * paints when a `step` input is null or a string, graduated circles sized
 * by class, and a legend (map and story) listing real edges.
 *
 * Colours are read from a canvas screenshot at each feature's projected
 * position (gl.readPixels without preserveDrawingBuffer reads black).
 */
import { test, expect, type Page } from "@playwright/test";
import { PNG } from "pngjs";
import { mkdirSync, readFileSync } from "node:fs";

const PAGE = "/examples/verification/18-classify.html";
const STORY = "/examples/verification/story-layout/index.html?doc=classify";
const RATE = "/examples/verification/19-classify-rate.html";
const STORY_AUTO = "/examples/verification/story-layout/index.html?doc=classify-auto";

/** Fail on page errors and off-origin requests (hermetic). */
async function guard(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    // MapLibre's evaluation failure (the black-fallback path) logs a warning:
    // a classified layer must never produce one.
    if (m.type() === "error" || /Failed to evaluate expression|Falling back to/.test(m.text())) {
      errors.push(`console: ${m.text()}`);
    }
  });
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url) || url.startsWith("data:")) {
      return route.continue();
    }
    errors.push(`external request (suite must stay hermetic): ${url}`);
    return route.abort();
  });
  return errors;
}

type RGB = [number, number, number];

function hex(color: string): RGB {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color)!;
  return [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)];
}

function near(actual: RGB, expected: RGB, tolerance = 6): boolean {
  return actual.every((v, i) => Math.abs(v - expected[i]!) <= tolerance);
}

/** Canvas pixels at map coordinates (CSS px offsets optional). */
async function sample(page: Page, points: Array<{ at: [number, number]; dx?: number }>): Promise<RGB[]> {
  const positions = await page.evaluate((pts) => {
    const map = (document.getElementById("map") as any).getMap();
    return pts.map((p) => {
      const xy = map.project(p.at);
      return [xy.x + (p.dx ?? 0), xy.y];
    });
  }, points);
  const shot = await page.locator("#map canvas.maplibregl-canvas").screenshot();
  const png = PNG.sync.read(shot);
  const box = await page.locator("#map canvas.maplibregl-canvas").boundingBox();
  const scale = png.width / box!.width;
  return positions.map(([x, y]) => {
    const px = Math.round(x! * scale);
    const py = Math.round(y! * scale);
    const i = (py * png.width + px) * 4;
    return [png.data[i]!, png.data[i + 1]!, png.data[i + 2]!];
  });
}

async function openClassified(
  page: Page,
  url = PAGE,
  layers = ["grid", "towns", "kinds"]
): Promise<{ errors: string[]; classified: Record<string, any> }> {
  const errors = await guard(page);
  await page.addInitScript(() => {
    (window as any).__classified = {};
    document.addEventListener("ml-map:layer-classified", (e: Event) => {
      const d = (e as CustomEvent).detail;
      (window as any).__classified[d.layerId] = d.classify;
    });
  });
  await page.goto(url, { waitUntil: "domcontentloaded" });
  // The fetched layer reports its classes (computed or with the data's stats).
  await page.waitForFunction((id) => (window as any).__classified?.[id]?.stats !== undefined, layers[0], {
    timeout: 60_000,
  });
  await page.waitForFunction(
    (ids) => {
      const map = (document.getElementById("map") as any)?.getMap?.();
      if (!map || !map.loaded()) return false;
      return (ids as string[]).every(
        (id) => (map.queryRenderedFeatures(undefined, { layers: [id] }) ?? []).length > 0
      );
    },
    layers,
    { timeout: 30_000 }
  );
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const map = (document.getElementById("map") as any).getMap();
        map.once("idle", () => resolve());
        map.triggerRepaint();
      })
  );
  const classified = await page.evaluate(() => (window as any).__classified);
  return { errors, classified };
}

const REDS = ["#fee0d2", "#fc9272", "#de2d26"];
const BLUES = ["#deebf7", "#9ecae1", "#3182bd"];
const NO_DATA = "#cccccc";

test("a choropleth computes quantile breaks from fetched data and paints each class", async ({ page }) => {
  const { errors, classified } = await openClassified(page);
  expect(classified.grid.breaks).toEqual([12, 30]);
  expect(classified.grid.colors).toEqual(REDS);

  // Top row: 5, 12, "15" (a numeric string), 30.
  const top = await sample(page, [
    { at: [0.5, 0.5] },
    { at: [1.5, 0.5] },
    { at: [2.5, 0.5] },
    { at: [3.5, 0.5] },
  ]);
  const want = [REDS[0], REDS[1], REDS[1], REDS[2]].map((c) => hex(c!));
  top.forEach((rgb, i) => expect(near(rgb, want[i]!), `cell A${i + 1}: ${rgb} vs ${want[i]}`).toBe(true));

  // Bottom row: null, missing, "n/a" → grey, NOT black; 50 → top class.
  const bottom = await sample(page, [{ at: [0.5, 1.5] }, { at: [1.5, 1.5] }, { at: [2.5, 1.5] }, { at: [3.5, 1.5] }]);
  for (let i = 0; i < 3; i++) {
    expect(near(bottom[i]!, hex(NO_DATA)), `cell B${i + 1}: ${bottom[i]} should be no-data grey`).toBe(true);
    expect(near(bottom[i]!, [0, 0, 0], 30), `cell B${i + 1} is black`).toBe(false);
  }
  expect(near(bottom[3]!, hex(REDS[2]!))).toBe(true);

  mkdirSync("e2e/screenshots", { recursive: true });
  await page.screenshot({ path: "e2e/screenshots/classify-map.png" });
  expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
});

test("graduated circles take their class colour and radius; categories their match colour", async ({ page }) => {
  const { errors } = await openClassified(page);
  // Centres: pop 500, 5000, "20000", null.
  const centres = await sample(page, [{ at: [0.5, -1] }, { at: [1.5, -1] }, { at: [2.5, -1] }, { at: [3.5, -1] }]);
  [BLUES[0], BLUES[1], BLUES[2], NO_DATA].forEach((c, i) =>
    expect(near(centres[i]!, hex(c!)), `town ${i}: ${centres[i]} vs ${c}`).toBe(true)
  );
  // 11px right of centre: inside the 13px circle, outside the 5px one.
  const rims = await sample(page, [{ at: [2.5, -1], dx: 11 }, { at: [0.5, -1], dx: 11 }]);
  expect(near(rims[0]!, hex(BLUES[2]!))).toBe(true);
  expect(near(rims[1]!, hex("#cfe8c9"))).toBe(true); // the background

  const kinds = await sample(page, [{ at: [0.5, -2] }, { at: [1.5, -2] }, { at: [2.5, -2] }, { at: [3.5, -2] }]);
  ["#1b9e77", "#d95f02", "#7570b3", NO_DATA].forEach((c, i) =>
    expect(near(kinds[i]!, hex(c)), `kind ${i}: ${kinds[i]} vs ${c}`).toBe(true)
  );
  expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
});

test("the legend lists each classified layer with real class edges", async ({ page }) => {
  const { errors } = await openClassified(page);
  const legend = page.locator(".ml-map-legend");
  await expect(legend).toBeVisible();
  const lines = await legend.locator(".legend-group-heading, .legend-label").allTextContents();
  expect(lines).toEqual([
    "Value",
    "5–12",
    "12–30",
    "30–50",
    "No data",
    "Population",
    "500–1,000",
    "1,000–10,000",
    "10,000–20,000",
    "No data",
    "Kind",
    "a",
    "b",
    "Other",
    "No data",
  ]);
  // Graduated swatches grow with the class.
  const sizes = await legend
    .locator(".legend-item .legend-symbol.circle")
    .evaluateAll((els) => els.map((el) => (el as HTMLElement).getBoundingClientRect().width));
  expect(sizes.slice(0, 3)).toEqual([10, 18, 26]);
  await legend.screenshot({ path: "e2e/screenshots/classify-legend.png" });
  expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
});

test("a story's pinned legend shows the classes its map computed", async ({ page }) => {
  const errors = await guard(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(STORY, { waitUntil: "domcontentloaded" });
  const panel = page.locator(".scrolly-legend-panel");
  await expect(panel).toContainText("5–12", { timeout: 60_000 });
  const lines = await panel.locator(".legend-group-heading, .legend-label").allTextContents();
  expect(lines).toEqual(["Value", "5–12", "12–30", "30–50", "No data"]);
  await page.screenshot({ path: "e2e/screenshots/classify-story.png" });
  expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
});

const PURPLES = ["#efedf5", "#bcbddc", "#756bb1"];

test("normalize: classes the rate (cases per 100k); a zero or missing value is no data", async ({ page }) => {
  const { errors, classified } = await openClassified(page, RATE, ["rate"]);
  expect(classified.rate).toMatchObject({ normalize: "population", multiply: 100000, breaks: [50, 200] });
  expect(classified.rate.stats).toMatchObject({ min: 10, max: 300, noData: 2 });
  // Bottom row: 10, 60, 300 per 100k. Top row: population 0, "8000" (150), no cases.
  const cells = await sample(page, [
    { at: [0.5, 0.5] },
    { at: [1.5, 0.5] },
    { at: [2.5, 0.5] },
    { at: [0.5, 1.5] },
    { at: [1.5, 1.5] },
    { at: [2.5, 1.5] },
  ]);
  const want = [PURPLES[0], PURPLES[1], PURPLES[2], NO_DATA, PURPLES[1], NO_DATA].map((c) => hex(c!));
  cells.forEach((rgb, i) => expect(near(rgb, want[i]!), `cell R${i + 1}: ${rgb} vs ${want[i]}`).toBe(true));
  expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
});

test("a classified map with no legend: block gets its legend automatically", async ({ page }) => {
  const { errors } = await openClassified(page, RATE, ["rate"]);
  const legend = page.locator(".ml-map-chrome-top-left .ml-map-legend");
  await expect(legend).toBeVisible();
  await expect(legend.locator("summary")).toHaveText("Legend");
  const lines = await legend.locator(".legend-group-heading, .legend-label").allTextContents();
  expect(lines).toEqual(["Cases per 100k", "10–50", "50–200", "200–300", "No data"]);
  mkdirSync("e2e/screenshots", { recursive: true });
  await page.screenshot({ path: "e2e/screenshots/classify-rate-auto-legend.png" });
  expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
});

test("a classified story with no legend: pins an automatic legend, and its map builds none", async ({ page }) => {
  const errors = await guard(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(STORY_AUTO, { waitUntil: "domcontentloaded" });
  const panel = page.locator(".scrolly-legend-panel");
  // "10–50" is an edge from the data: the legend as the map classified it,
  // not the first one drawn from the block alone ("< 50", "50–200", "≥ 200").
  await expect(panel).toContainText("10–50", { timeout: 60_000 });
  await expect(page.locator(".scrolly-legend-toggle")).toHaveText("Legend");
  const lines = await panel.locator(".legend-group-heading, .legend-label").allTextContents();
  expect(lines).toEqual(["Cases per 100k", "10–50", "50–200", "200–300", "No data"]);
  // The pinned legend is the only one: no map-chrome legend under the cards.
  await expect(page.locator("ml-map .ml-map-legend")).toHaveCount(0);
  await page.screenshot({ path: "e2e/screenshots/classify-story-auto.png" });
  expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
});

test("classify + fitTo on one url: source: one fetch, built framed, first frame already classified", async ({ page }) => {
  const errors = await guard(page);
  let requests = 0;
  await page.route("**/data/classify-rates.geojson", async (route) => {
    requests += 1;
    await new Promise((resolve) => setTimeout(resolve, 300)); // inside the fitTo wait
    await route.continue();
  });
  await page.goto("/examples/verification/20-classify-fit.html", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (window as any).__first !== null, undefined, { timeout: 60_000 });
  await page.evaluate(() => (document.getElementById("map") as any).mapReady());
  const first = await page.evaluate(() => (window as any).__first);
  // Framed on the districts (lng 0–3, lat 0–2), not the document's world view.
  expect(
    Math.abs(first.lng - 1.5) < 0.3 && Math.abs(first.lat - 1) < 0.3 && first.zoom > 5,
    JSON.stringify(first)
  ).toBe(true);
  // Drawn with the computed classes from its first frame, not the pending flat colour.
  expect(first.paint[0]).toBe("let");
  expect(JSON.stringify(first.paint)).toContain('"step"');
  await expect(page.locator(".ml-map-legend .legend-label").first()).toHaveText("10–60");
  expect(requests).toBe(1);
  expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
});

test("a field the fetched data does not have: console warning and author note, for a named url: source (ml-aot.95/.105)", async ({ page }) => {
  const errors = await guard(page);
  const warnings: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "warning") warnings.push(m.text());
  });
  await page.goto("/examples/verification/21-classify-field-hint.html", { waitUntil: "domcontentloaded" });

  // field: Cases — the data has "cases" (a named source, fetched after the
  // layers are added: the hint must judge the fetched data, not the empty
  // placeholder the source starts with).
  const field = page.locator("#field .ml-map-notice");
  await expect(field).toContainText("Notes for this map's author", { timeout: 60_000 });
  await expect(field).toContainText('classify field: "Cases" is not a property of any feature');
  await expect(field).toContainText('Did you mean "cases"?');
  await expect(field).toContainText('"population"');

  // normalize: populaton under computed breaks.
  const normalize = page.locator("#normalize .ml-map-notice");
  await expect(normalize).toContainText('classify normalize: "populaton" is not a property of any feature', {
    timeout: 60_000,
  });
  await expect(normalize).toContainText('Did you mean "population"?');

  expect(warnings.some((w) => w.includes('classify field: "Cases"') && w.includes('Did you mean "cases"?'))).toBe(true);
  expect(warnings.some((w) => w.includes('classify normalize: "populaton"'))).toBe(true);
  mkdirSync("e2e/screenshots", { recursive: true });
  await page.screenshot({ path: "e2e/screenshots/classify-field-hint.png", fullPage: true });
  expect(errors).toEqual([]);
});

for (const doc of ["choropleth", "rate"]) {
  test(`phone width: the legend and the layer panel share the top edge without overlapping — ${doc} (ml-aot.111)`, async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    const errors = await guard(page);
    // The docs site's own config, with a local basemap and the data file
    // where this server has it.
    await page.route(`**/docs/public/configs/classify/choropleth.yaml`, async (route) => {
      const yaml = readFileSync(`docs/public/configs/classify/${doc}.yaml`, "utf8")
        .replace(/mapStyle: .*/, 'mapStyle: "/examples/verification/configs/local-style.json"')
        .replace(/url: \/data\/classify\//g, "url: /docs/public/data/classify/");
      await route.fulfill({ body: yaml, contentType: "text/yaml" });
    });
    await page.goto("/examples/verification/22-classify-phone.html", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#map .ml-map-legend .legend-label", { timeout: 60_000 });
    await page.waitForSelector("#map .ml-map-params");
    const boxes = await page.evaluate(() => {
      const r = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
      const legend = r("#map .ml-map-legend details");
      const panel = r("#map .ml-map-params");
      const map = r("#map");
      return {
        overlap:
          legend.left < panel.right - 1 &&
          panel.left < legend.right - 1 &&
          legend.top < panel.bottom - 1 &&
          panel.top < legend.bottom - 1,
        inside: legend.left >= map.left && panel.right <= map.right,
      };
    });
    expect(boxes).toEqual({ overlap: false, inside: true });
    mkdirSync("e2e/screenshots", { recursive: true });
    await page.screenshot({ path: `e2e/screenshots/classify-phone-${doc}.png` });
    expect(errors).toEqual([]);
    await context.close();
  });
}

test("by-view GeoParquet: quantile breaks from the whole column match a whole read and hold across zooms and a level switch; FlatGeobuf by view names mlym breaks (0.10 U3, AE4/AE5)", async ({
  page,
}) => {
  const errors = await guard(page);
  await page.addInitScript(() => {
    (window as any).__classifiedBy = {};
    document.addEventListener("ml-map:layer-classified", (e: Event) => {
      const id = (e.target as HTMLElement).id;
      ((window as any).__classifiedBy[id] ||= []).push((e as CustomEvent).detail.classify);
    });
  });
  await page.goto("/examples/verification/26-classify-by-view.html", { waitUntil: "domcontentloaded" });
  const classified = (id: string) =>
    page.evaluate((id) => ((window as any).__classifiedBy[id] ?? []).filter((r: any) => r.breaks), id);
  await expect.poll(async () => (await classified("view")).length, { timeout: 60_000 }).toBeGreaterThan(0);
  await expect.poll(async () => (await classified("whole")).length, { timeout: 60_000 }).toBeGreaterThan(0);
  const view = (await classified("view"))[0];
  const whole = (await classified("whole")).at(-1);
  expect(view.breaks).toHaveLength(3);
  expect(view.breaks).toEqual(whole.breaks);
  expect(view.stats).toEqual(whole.stats);
  expect(view.stats.noData).toBe(0); // floors is INT64: numbers, not no data
  // "whole" really is a whole read; "auto" switched itself to by view, and scans too.
  await expect(page.locator("#whole .ml-map-notice")).toHaveCount(0);
  await expect.poll(async () => (await classified("auto")).length, { timeout: 60_000 }).toBeGreaterThan(0);
  expect((await classified("auto"))[0].breaks).toEqual(whole.breaks);
  await expect(page.locator("#auto .ml-map-notice")).toContainText("so only the part in view is read");

  const legend = (id: string) => page.locator(`#${id} .ml-map-legend .legend-label`).allTextContents();
  await expect.poll(() => legend("view")).toEqual(await legend("whole"));
  const before = await legend("view");
  const paint = () =>
    page.evaluate(() => JSON.stringify((document.getElementById("view") as any).getMap().getPaintProperty("floors", "fill-color")));
  const paintBefore = await paint();

  // Zoom across the overview levels (10 → 12 → 14, the full detail) and pan.
  const levels = () =>
    page.evaluate(() => {
      const map = (document.getElementById("view") as any).getMap();
      return [...new Set(map.querySourceFeatures("lots").map((f: any) => f.properties.level))];
    });
  for (const [zoom, center, level] of [
    [12, [10.117, 42.058], 2],
    [14, [10.117, 42.058], 4],
    [14, [10.11, 42.06], 4],
  ] as const) {
    await page.evaluate(
      ({ zoom, center }) => (document.getElementById("view") as any).getMap().jumpTo({ zoom, center }),
      { zoom, center: center as unknown as [number, number] }
    );
    await expect.poll(levels, { timeout: 30_000 }).toEqual([level]);
    expect(await legend("view")).toEqual(before);
    expect(await paint()).toBe(paintBefore);
  }
  // One computation, ever.
  expect(await classified("view")).toHaveLength(1);
  mkdirSync("e2e/screenshots", { recursive: true });
  await page.screenshot({ path: "e2e/screenshots/classify-by-view.png", fullPage: true });

  // AE5: a FlatGeobuf read by view keeps the refusal, naming mlym breaks.
  const notice = page.locator("#fgb .ml-map-notice");
  await expect(notice).toContainText("can't compute its classes", { timeout: 60_000 });
  await expect(notice).toContainText("mlym breaks points.fgb --field value --method jenks --classes 5");
  // The refusal is reported as a map error on the console too; nothing else is.
  const others = errors.filter((e) => !/Layer `value` can't compute its classes: source `points` is read by view/.test(e));
  expect(errors.length - others.length).toBe(1);
  expect(others, `page errors:\n${others.join("\n")}`).toEqual([]);
});
