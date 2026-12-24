/**
 * MapLibre URL-data probe (ml-37r.18 U0) — the spike behind the large-vector
 * plan (docs/plans/2026-12-24-002-perf-large-vector-plan.md), kept as a
 * browser check on every leg (examples/verification/data/maplibre-url-probe.html).
 *
 * @remarks
 * The plan's time track hands a GeoJSON `url:` to MapLibre's worker
 * (`addSource({ data: url })`) and its memory track serves worker-built
 * tiles through `addProtocol`. Both lean on MapLibre behaviour that differs
 * by major; each test pins one fact the plan relies on and logs the rest as
 * a `PROBE {...}` line (run with `--reporter=list` to read them):
 *  - GeoJSONSource.getData() exists and resolves to the loaded features;
 *  - the order of source events vs `error` for a good, a missing (404) and a
 *    non-JSON URL, through addSource and setData, and whether the error
 *    names its source (`e.sourceId`);
 *  - whether the worker posts URL-loaded data back to the main thread
 *    (`source._data` then holds the features);
 *  - that core's retained copy (LayerManager.sourceData) and MapLibre's are
 *    one object, measured: dropping core's reference frees nothing, dropping
 *    both frees the features (CDP forced GC + Runtime.getHeapUsage);
 *  - the promise form of addProtocol serves an MVT to a vector source.
 */
import { test, expect, type Page } from "@playwright/test";

const PAGE = "/examples/verification/data/maplibre-url-probe.html";

/** n points with two properties, as GeoJSON text. */
function points(n: number): string {
  const features = [];
  for (let i = 0; i < n; i++) {
    features.push({
      type: "Feature",
      properties: { id: i, name: `point number ${i}` },
      geometry: { type: "Point", coordinates: [((i * 7.3) % 360) - 180, ((i * 3.1) % 170) - 85] },
    });
  }
  return JSON.stringify({ type: "FeatureCollection", features });
}

const SMALL = points(500);
const LARGE = points(200_000);

async function open(page: Page) {
  page.on("pageerror", (e) => console.log(`pageerror: ${e.message}`));
  await page.route("**/probe-data/*", (route) => {
    const name = new URL(route.request().url()).pathname.split("/").pop();
    if (name === "good.geojson") return route.fulfill({ status: 200, contentType: "application/geo+json", body: SMALL });
    if (name === "large.geojson") return route.fulfill({ status: 200, contentType: "application/geo+json", body: LARGE });
    if (name === "bad.geojson") return route.fulfill({ status: 200, contentType: "application/geo+json", body: "{ not json" });
    return route.fulfill({ status: 404, contentType: "text/plain", body: "not found" });
  });
  await page.goto(PAGE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!(window as any).probe);
  return (await page.evaluate(() => (window as any).probe.version)) as string;
}

const log = (version: string, probe: string, facts: unknown) =>
  console.log(`PROBE ${JSON.stringify({ version, probe, facts })}`);

test("GeoJSONSource.getData() exists and resolves to the features a URL loaded", async ({ page }) => {
  const version = await open(page);
  const facts = await page.evaluate(() => (window as any).probe.getData("/probe-data/good.geojson"));
  log(version, "getData", facts);
  expect(facts.hasGetData).toBe(true);
  expect(facts.features).toBe(500);
});

for (const how of ["add", "set"] as const) {
  for (const file of ["good", "missing", "bad"] as const) {
    test(`${how === "add" ? "addSource({data: url})" : "setData(url)"}, ${file} URL: source events vs error`, async ({ page }) => {
      const version = await open(page);
      const facts = await page.evaluate(
        ([url, how]) => (window as any).probe.events(url, how),
        [`/probe-data/${file}.geojson`, how] as const
      );
      log(version, `events:${how}:${file}`, facts);
      const errors = facts.log.filter((e: any) => e.ev === "error");
      if (file === "good") {
        expect(errors).toEqual([]);
        expect(facts.log.some((e: any) => e.ev === "data" && e.sourceDataType === "metadata")).toBe(true);
      } else {
        // Every leg reports a failed URL load as a map error event.
        expect(errors.length).toBeGreaterThan(0);
      }
    });
  }
}

test("worker post-back: does the main thread hold URL-loaded features?", async ({ page }) => {
  const version = await open(page);
  const facts = await page.evaluate(() => (window as any).probe.postBack("/probe-data/good.geojson"));
  log(version, "postBack", facts);
  const major = Number(version.split(".")[0]);
  // 4.x keeps URL data in the worker only (`_data` is the URL string); 5.x
  // (from at least 5.24) and 6.x post it back and keep it as `_data.geojson`.
  if (major >= 5) expect(facts.mainFeatures).toBe(500);
  else expect(facts.mainFeatures).toBeNull();
});

test("core's retained copy and MapLibre's are one object (retained-heap check)", async ({ page }) => {
  test.setTimeout(120_000);
  const version = await open(page);
  const cdp = await page.context().newCDPSession(page);
  const heap = async () => {
    await cdp.send("HeapProfiler.collectGarbage");
    await cdp.send("HeapProfiler.collectGarbage");
    return Math.round(((await cdp.send("Runtime.getHeapUsage")) as { usedSize: number }).usedSize / 2 ** 20);
  };
  const facts: any = await page.evaluate(() => (window as any).probe.core("/probe-data/large.geojson"));
  const heaps: Record<string, number> = { loaded: await heap() };
  for (const which of ["core", "cache", "maplibre"]) {
    await page.evaluate((w) => (window as any).probe.dropRefs(w), which);
    heaps[`${which}Dropped`] = await heap();
  }
  Object.assign(facts, { heapsMB: heaps });
  log(version, "core-retainers", facts);
  expect(facts.coreFeatures).toBe(200_000);
  // One parsed object, three holders: core's sourceData, the DataFetcher's
  // cache (default on, 5 min TTL) and MapLibre's _data (setData(object)
  // keeps the caller's object; on 4.x _data is the object itself).
  expect(facts.sameObject).toBe(true);
  expect(facts.cacheSameObject).toBe(true);
  // Dropping one or two holders frees (almost) nothing; the last frees the features.
  expect(heaps.loaded - heaps.cacheDropped).toBeLessThan(5);
  expect(heaps.cacheDropped - heaps.maplibreDropped).toBeGreaterThan(15);
});

test("addProtocol's promise form serves an MVT to a vector source", async ({ page }) => {
  const version = await open(page);
  const facts = await page.evaluate(() => (window as any).probe.protocol());
  log(version, "addProtocol", facts);
  expect(facts.calls).toBeGreaterThan(0);
  expect(facts.features).toBeGreaterThan(0);
});
