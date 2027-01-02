/**
 * On-demand format readers (ml-7qa.5, 0.9) — browser verification, which is
 * also the demo.
 *
 * @remarks
 * The CDN build ships the PMTiles and FlatGeobuf readers as separate files,
 * `dist/chunks/pmtiles.js` and `dist/chunks/flatgeobuf.js`, which the bundle
 * imports relative to its own URL only when a document uses the format.
 * Asserted here:
 *
 *  - a plain map downloads no reader at all;
 *  - a self-hosted copy of `dist/` under a GitHub-Pages-like subpath
 *    (`/my-site/js/maplibre-yaml/`, a real copy on disk) draws PMTiles and
 *    FlatGeobuf, its readers fetched from `…/maplibre-yaml/chunks/`;
 *  - a copy of only the bundle (no `chunks/`: the readers 404) shows a plain
 *    notice naming the file and saying to copy the whole `dist/` folder or
 *    use the CDN, while the rest of the map renders, with no unhandled
 *    rejection;
 *  - a reader blocked by the browser (offline, a content blocker, CSP) fails
 *    the same way, for that format's sources only.
 *
 * The synchronous `pmtiles://` registration that lets a basemap style's first
 * requests wait for the lazily loaded reader is covered by the basemap tests
 * in cloud-native.spec.ts.
 *
 * The live-documents update engine (ml-4ug, 0.10) rides the same seam as
 * `dist/chunks/update.js`, so the second describe asserts the same contract
 * for it: a plain page never requests it; the first `el.config = …` change
 * downloads it exactly once and a second change downloads nothing; a first
 * update whose chunk fetch fails is refused (`ml-map:update-rejected`, kind
 * `chunk`) with the map untouched and no error card, and `reload()` asks for
 * the file again under a `?retry=` URL.
 *
 * Live data (polling, streaming, merging; bundle headroom U4) is
 * `dist/chunks/live.js`: the third describe asserts a polling page paints its
 * first data and then fetches it and polls, a static page (or one with only
 * a legacy `updateStrategy`, or `refresh:` with no interval) never requests
 * it, and a blocked download keeps the first data, says once that updates
 * stopped, and `reload()` retries it.
 *
 * The FlatGeobuf and GeoParquet adapters and data providers ride inside their
 * readers' chunks (bundle headroom U5): the last describe asserts a plain
 * GeoJSON `url:` page requests no `chunks/` file (AE1), a FlatGeobuf or
 * GeoParquet page requests only its own chunk, once, a brotli file's codec
 * still loads from `chunks/` (not `chunks/chunks/`), and a FlatGeobuf `fitTo`
 * page asks for the file before its chunk has arrived. (A blocked
 * `chunks/flatgeobuf.js` and its `reload()` retry are the first describe's.)
 * The COG adapter and the PMTiles failure path ride in `chunks/cog.js` and
 * `chunks/pmtiles.js` the same way: a PMTiles or COG page requests only its
 * own chunk, a COG `fitTo` page still asks for the file's header before its
 * chunk has arrived, and with either chunk blocked the format's notice
 * appears and the other layers draw, and `reload()` asks for the chunk
 * again and the source draws.
 * The map's extras (ml-7qa.5 U3: the legend, the params panel, the
 * `images:` loader, `markers:` and the controls but the attribution) are
 * `dist/chunks/extras.js`: the last describe asserts a legend page (and one
 * with controls, markers, a panel and globe) requests only that file, once;
 * an `images:` map asks for it while its style is still on its way; a
 * Protomaps basemap page still requests only its two chunks (the style code
 * moved into `chunks/protomaps-basemap.js`); with the file blocked the map
 * draws everything else, its attribution included, and one notice names what
 * is missing; while the file is on its way the layers, the attribution and
 * `mapReady()` don't wait for it; a story legend's failure is the same one
 * notice line; and a live update that adds a legend fetches it then.
 * Requires `pnpm build` (core's dist/).
 */
import { test, expect, type Page } from "@playwright/test";
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DIST = join(process.cwd(), "packages/core/dist");

/** Page errors (an unhandled rejection is one) and off-origin requests. */
async function guard(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url) || /^(data|blob):/.test(url)) return route.fallback();
    errors.push(`external request (suite must stay hermetic): ${url}`);
    return route.abort();
  });
  return errors;
}

/** Paths of every script the page requested. */
function scriptsOf(page: Page): string[] {
  const scripts: string[] = [];
  page.on("request", (r) => {
    if (/\.m?js(\?|$)/.test(r.url())) scripts.push(new URL(r.url()).pathname);
  });
  return scripts;
}

/** Wait until a map element's source has rendered features. */
async function waitForFeatures(page: Page, mapId: string, source: string, sourceLayer?: string) {
  await page.waitForFunction(
    ({ mapId, source, sourceLayer }) => {
      const map = (document.getElementById(mapId) as any)?.getMap?.();
      if (!map || !map.getSource(source)) return false;
      return map.querySourceFeatures(source, sourceLayer ? { sourceLayer } : undefined).length > 0;
    },
    { mapId, source, sourceLayer },
    { timeout: 45_000 }
  );
}

/** Wait until a layer has rendered features (for a layer with an inline source). */
async function waitForLayer(page: Page, mapId: string, layer: string) {
  await page.waitForFunction(
    ({ mapId, layer }) => {
      const map = (document.getElementById(mapId) as any)?.getMap?.();
      return Boolean(map?.getLayer(layer)) && map.queryRenderedFeatures(undefined, { layers: [layer] }).length > 0;
    },
    { mapId, layer },
    { timeout: 45_000 }
  );
}

/** A page that loads maplibre-yaml from `script` (only maplibre-gl in its import map). */
function pageHtml(script: string, yaml: string): string {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" />
  <title>Self-hosted maplibre-yaml</title>
  <link rel="stylesheet" href="/vendor/maplibre-gl.css" />
  <style>body{margin:0} ml-map{display:block;height:420px}</style>
  <script type="importmap">{ "imports": { "maplibre-gl": "/vendor/maplibre-gl.esm.js" } }</script>
  </head><body>
  <ml-map id="map"><script type="text/yaml">${yaml}</script></ml-map>
  <script type="module" src="${script}"></script>
  </body></html>`;
}

/** PMTiles + FlatGeobuf + an inline GeoJSON layer that needs no reader. */
const CLOUD_DOC = `
type: map
id: self-hosted-cloud
config:
  center: [10.2, 42.15]
  zoom: 9.6
  mapStyle: "/examples/verification/configs/local-style.json"
sources:
  outlines:
    type: vector
    url: /gallery-assets/cloud-native/districts.pmtiles
  districts:
    type: geojson
    url: /gallery-assets/cloud-native/districts.fgb
layers:
  - id: districts
    type: fill
    source: districts
    paint: { fill-color: "#e9c46a", fill-opacity: 0.6 }
  - { id: outlines, type: line, source: outlines, source-layer: districts, paint: { line-color: "#1d3557" } }
  - id: marker
    type: circle
    source:
      type: geojson
      data:
        type: FeatureCollection
        features:
          - { type: Feature, properties: {}, geometry: { type: Point, coordinates: [10.2, 42.15] } }
    paint: { circle-radius: 8, circle-color: "#d62828" }
`;

/**
 * Serve `/my-site/<page>` and `/my-site/js/…` from `dir` (a copy on disk), as
 * a static host would — a missing file is a 404.
 */
async function serveSite(page: Page, dir: string, html: string) {
  await page.route(/\/my-site\//, (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\/my-site\//, "");
    if (path === "index.html") return route.fulfill({ contentType: "text/html", body: html });
    const file = join(dir, path);
    if (!file.startsWith(dir) || !existsSync(file)) return route.fulfill({ status: 404, body: "not found" });
    return route.fulfill({ path: file });
  });
}

let site: string;
test.beforeAll(() => {
  site = mkdtempSync(join(tmpdir(), "mlym-self-hosted-"));
  // A full copy of dist/ (what the docs say to do)…
  cpSync(DIST, join(site, "js/maplibre-yaml"), {
    recursive: true,
    filter: (src) => !/\.(map|d\.ts)$/.test(src),
  });
  // …and someone who copied only the bundle, renamed.
  cpSync(join(DIST, "register.browser.js"), join(site, "js/maplibre-yaml.js"));
});
test.afterAll(() => {
  if (site) rmSync(site, { recursive: true, force: true });
});

test.describe("format readers load on demand (ml-7qa.5)", () => {
  test("a plain map downloads no reader", async ({ page }) => {
    const errors = await guard(page);
    const scripts = scriptsOf(page);
    await serveSite(
      page,
      site,
      pageHtml(
        "/my-site/js/maplibre-yaml/register.browser.js",
        `
type: map
id: plain
config:
  center: [10.2, 42.15]
  zoom: 9
  mapStyle: "/examples/verification/configs/local-style.json"
layers:
  - id: marker
    type: circle
    source:
      type: geojson
      data: { type: FeatureCollection, features: [ { type: Feature, properties: {}, geometry: { type: Point, coordinates: [10.2, 42.15] } } ] }
    paint: { circle-radius: 8, circle-color: "#d62828" }
`
      )
    );
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    await waitForLayer(page, "map", "marker");
    expect(scripts.filter((s) => s.includes("/my-site/"))).toEqual(["/my-site/js/maplibre-yaml/register.browser.js"]);
    // Nor the story element's code (chunks/story.js, ml-7qa.5 U1): only a page with a story asks for it.
    expect(scripts.filter((s) => s.includes("/chunks/"))).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("a copy of dist/ under a subpath draws PMTiles and FlatGeobuf, readers from chunks/", async ({ page }) => {
    const errors = await guard(page);
    const scripts = scriptsOf(page);
    await serveSite(page, site, pageHtml("/my-site/js/maplibre-yaml/register.browser.js", CLOUD_DOC));
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    await waitForFeatures(page, "map", "districts");
    await waitForFeatures(page, "map", "outlines", "districts");
    await waitForLayer(page, "map", "marker");
    await expect(page.locator("#map .ml-map-notice")).toHaveCount(0);
    expect([...new Set(scripts.filter((s) => s.includes("/my-site/")))].sort()).toEqual([
      "/my-site/js/maplibre-yaml/chunks/flatgeobuf.js",
      "/my-site/js/maplibre-yaml/chunks/pmtiles.js",
      // The readers' words (reader U5), loaded beside the first reader chunk.
      "/my-site/js/maplibre-yaml/chunks/reader-words.js",
      // The cloud-native source checks (ml-7qa.5 U2): the document is read with them.
      "/my-site/js/maplibre-yaml/chunks/source-checks.js",
      "/my-site/js/maplibre-yaml/register.browser.js",
    ]);
    await page.screenshot({ path: "e2e/results/lazy_self_hosted.png" });
    expect(errors).toEqual([]);
  });

  test("only the bundle copied (no chunks/): a cloud-native document's card names the source checks' file and says to copy dist/", async ({
    page,
  }) => {
    const errors = await guard(page);
    await serveSite(page, site, pageHtml("/my-site/js/maplibre-yaml.js", CLOUD_DOC));
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    // The document is read with the cloud-native source checks (ml-7qa.5 U2),
    // which are a chunk too: without chunks/ it can't be read at all.
    const card = page.locator("#map .ml-map-error");
    await expect(card).toContainText("Couldn't read the document", { timeout: 30_000 });
    await expect(card).toContainText(/This document has source "outlines" \(a PMTiles URL\), and maplibre-yaml's code for that \((http:\/\/localhost:\d+\/my-site\/js\/)?chunks\/source-checks\.js\) couldn't be downloaded/);
    await expect(card).toContainText("copy the whole dist/ folder (not just register.js)");
    await page.screenshot({ path: "e2e/results/lazy_missing_chunks.png" });
    // No unhandled rejection, no uncaught error.
    expect(errors).toEqual([]);
  });

  test("only the bundle copied, a plain document: it draws, asking for no chunk", async ({ page }) => {
    const errors = await guard(page);
    const scripts = scriptsOf(page);
    await serveSite(
      page,
      site,
      pageHtml(
        "/my-site/js/maplibre-yaml.js",
        `
type: map
id: only-bundle-plain
config:
  center: [10.2, 42.15]
  zoom: 9
  mapStyle: "/examples/verification/configs/local-style.json"
layers:
  - id: marker
    type: circle
    source:
      type: geojson
      data: { type: FeatureCollection, features: [ { type: Feature, properties: {}, geometry: { type: Point, coordinates: [10.2, 42.15] } } ] }
    paint: { circle-radius: 8, circle-color: "#d62828" }
`
      )
    );
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    await waitForLayer(page, "map", "marker");
    expect(scripts.filter((s) => s.includes("/chunks/"))).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("a reader blocked by the browser (offline, a blocker, CSP) fails only its format's sources", async ({ page }) => {
    const errors = await guard(page);
    // Every request for the file, retries (`?retry=1`) included.
    await page.route("**/chunks/flatgeobuf.js*", (route) => route.abort("blockedbyclient"));
    await page.goto("/examples/verification/cloud-native/cdn.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    // PMTiles (its reader loaded) still draws…
    await waitForFeatures(page, "map", "outlines", "districts");
    // …and the FlatGeobuf layer says why it has no data.
    const notice = page.locator("#map .ml-map-notice");
    await expect(notice).toContainText(/Layer districts has no data: The FlatGeobuf reader \(.*chunks\/flatgeobuf\.js\) couldn't be downloaded/, {
      timeout: 30_000,
    });
    await expect(notice).not.toContainText("PMTiles reader");
    expect(errors).toEqual([]);
  });

  test("a reader that failed once downloads again on reload(): the browser's failed import isn't reused", async ({
    page,
  }) => {
    const errors = await guard(page);
    const asked: string[] = [];
    let offline = true;
    await page.route("**/chunks/flatgeobuf.js*", (route) => {
      asked.push(new URL(route.request().url()).search || "(no query)");
      return offline ? route.abort("internetdisconnected") : route.fallback();
    });
    await page.goto("/examples/verification/cloud-native/cdn.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    const notice = page.locator("#map .ml-map-notice");
    await expect(notice).toContainText("The FlatGeobuf reader", { timeout: 30_000 });
    const failedAsks = asked.length;
    expect(failedAsks).toBeGreaterThan(0);
    // Back online: reload() asks for the file again — under a URL of its
    // own, since the browser would repeat the failed import without a
    // request — and the layer draws.
    offline = false;
    await page.evaluate(() => (document.getElementById("map") as any).reload());
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    await waitForFeatures(page, "map", "districts");
    // One ask from the page, under `?retry=` — and the decode worker
    // (ml-37r.18) importing that same file, the one the page got.
    const after = asked.slice(failedAsks);
    expect(after[0]).toBe(`?retry=${failedAsks}`);
    expect(after.length).toBeLessThanOrEqual(2);
    expect(after.every((query) => query === `?retry=${failedAsks}`)).toBe(true);
    await expect(page.locator("#map .ml-map-notice")).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});

/** What the element answered a document with: the next `ml-map:update-*` event, as the page saw it. */
interface UpdateOutcome {
  type: "ml-map:update-applied" | "ml-map:update-rejected";
  detail: { kind?: string; errors?: { kind: string; message: string }[]; summary?: Record<string, unknown> };
}

/**
 * Hand the running map a document — a paint-only edit of one layer's
 * `circle-color` (`{ recolour }`), or a `reload()` — and resolve with the
 * real DOM event the element dispatched for it, listened for before the
 * assignment so nothing is missed.
 */
function outcomeOf(page: Page, action: { recolour: string } | "reload"): Promise<UpdateOutcome> {
  return page.evaluate(
    (action) =>
      new Promise<UpdateOutcome>((resolve) => {
        const el = document.getElementById("map") as any;
        const done = (event: Event) => {
          el.removeEventListener("ml-map:update-applied", done);
          el.removeEventListener("ml-map:update-rejected", done);
          resolve({ type: event.type as UpdateOutcome["type"], detail: (event as CustomEvent).detail });
        };
        el.addEventListener("ml-map:update-applied", done);
        el.addEventListener("ml-map:update-rejected", done);
        if (action === "reload") {
          el.reload();
          return;
        }
        const next = JSON.parse(JSON.stringify(el.getDocument()));
        next.layers.find((layer: { id: string }) => layer.id === "dot").paint["circle-color"] = action.recolour;
        el.config = next;
      }),
    action
  );
}

/** The dots' colour as the live map paints it, and as the element's document says. */
function dotColour(page: Page): Promise<{ painted: unknown; document: unknown }> {
  return page.evaluate(() => {
    const el = document.getElementById("map") as any;
    return {
      painted: el.getMap().getPaintProperty("dot", "circle-color"),
      document: el.getDocument().layers.find((layer: { id: string }) => layer.id === "dot").paint["circle-color"],
    };
  });
}

const UPDATE_CHUNK = "/cdn/@maplibre-yaml/core@0.10.0/dist/chunks/update.js";

test.describe("the update engine loads on the first update only (ml-4ug, live documents)", () => {
  test("a plain page never requests chunks/update.js; the first config change does, once; a second change does not", async ({
    page,
  }) => {
    const errors = await guard(page);
    const scripts = scriptsOf(page);
    const chunkRequests = () => scripts.filter((s) => s.includes("/chunks/"));
    await page.goto("/examples/verification/update-chunk.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    await waitForLayer(page, "map", "dot");
    // The page as served: the bundle and nothing from chunks/.
    expect([...new Set(scripts.filter((s) => s.includes("/cdn/")))].sort()).toEqual([
      "/cdn/@maplibre-yaml/core@0.10.0/dist/register.browser.js",
      "/cdn/@maplibre-yaml/core@0.10.0/register.js",
    ]);
    expect(chunkRequests()).toEqual([]);

    // First change: the engine is downloaded, once, and the edit lands.
    const first = await outcomeOf(page, { recolour: "#e9c46a" });
    expect(first.type).toBe("ml-map:update-applied");
    expect(first.detail.summary?.propertiesSet).toEqual([{ layerId: "dot", property: "circle-color" }]);
    expect(chunkRequests()).toEqual([UPDATE_CHUNK]);
    expect(await dotColour(page)).toEqual({ painted: "#e9c46a", document: "#e9c46a" });

    // Second change: nothing more is requested.
    const second = await outcomeOf(page, { recolour: "#2a9d8f" });
    expect(second.type).toBe("ml-map:update-applied");
    expect(chunkRequests()).toEqual([UPDATE_CHUNK]);
    expect(await dotColour(page)).toEqual({ painted: "#2a9d8f", document: "#2a9d8f" });

    // The page's own log saw the same two events, in order, and no error.
    const logged = await page.evaluate(() => (window as any).__events.map((e: { type: string }) => e.type));
    expect(logged.filter((t: string) => t !== "ml-map:state-change")).toEqual([
      "ml-map:load",
      "ml-map:update-applied",
      "ml-map:update-applied",
    ]);
    await expect(page.locator("#map .ml-map-error")).toHaveCount(0);
    await page.screenshot({ path: "e2e/results/lazy_update_chunk.png" });
    expect(errors).toEqual([]);
  });

  test("a first update whose chunk fetch fails is refused (kind chunk), the map stays, and reload() fetches the chunk again", async ({
    page,
  }) => {
    const errors = await guard(page);
    const asked: string[] = [];
    let offline = true;
    await page.route("**/chunks/update.js*", (route) => {
      asked.push(new URL(route.request().url()).search || "(no query)");
      return offline ? route.abort("internetdisconnected") : route.fallback();
    });
    await page.goto("/examples/verification/update-chunk.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    await waitForLayer(page, "map", "dot");
    expect(asked).toEqual([]);

    // The change is refused: the event says why, the map and its document are untouched, no error card.
    const refused = await outcomeOf(page, { recolour: "#e9c46a" });
    expect(refused.type).toBe("ml-map:update-rejected");
    expect(refused.detail.kind).toBe("chunk");
    expect(refused.detail.errors?.[0]?.kind).toBe("chunk");
    expect(refused.detail.errors?.[0]?.message).toMatch(/chunks\/update\.js/);
    expect(asked).toEqual(["(no query)"]);
    expect(await dotColour(page)).toEqual({ painted: "#d62828", document: "#d62828" });
    await expect(page.locator("#map .ml-map-error")).toHaveCount(0);
    expect(await page.evaluate(() => Boolean((document.getElementById("map") as any).getMap()?.getLayer("route")))).toBe(true);

    // Back online: reload() asks for the file again — under a URL of its own,
    // since the browser would repeat the failed import without a request.
    offline = false;
    const reloaded = await outcomeOf(page, "reload");
    expect(reloaded.type).toBe("ml-map:update-applied");
    expect(asked).toEqual(["(no query)", "?retry=1"]);

    // The engine is now loaded: the same edit applies, with no further request.
    const applied = await outcomeOf(page, { recolour: "#e9c46a" });
    expect(applied.type).toBe("ml-map:update-applied");
    expect(asked).toEqual(["(no query)", "?retry=1"]);
    expect(await dotColour(page)).toEqual({ painted: "#e9c46a", document: "#e9c46a" });
    await expect(page.locator("#map .ml-map-error")).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});

/** A map whose one source is `source` (YAML, indented under `quakes:`), drawn as circles. */
function liveDoc(source: string): string {
  return `
type: map
id: live-chunk
config:
  center: [-118.2, 34.07]
  zoom: 9
  mapStyle: "/examples/verification/configs/local-style.json"
sources:
  quakes:
${source}
layers:
  - id: quakes-points
    type: circle
    source: quakes
    paint: { circle-radius: 6, circle-color: "#e63946" }
`;
}

const FEED_PATH = "/examples/verification/data/usgs-quakes-poll.geojson";
const POLLING_SOURCE = `    type: geojson
    url: "${FEED_PATH}"
    cache: { enabled: false }
    refresh: { refreshInterval: 1000, updateStrategy: replace }`;
const LIVE_CHUNK = "/my-site/js/maplibre-yaml/chunks/live.js";

/** Count every request for the feed (first load and polls). */
function feedRequests(page: Page): () => number {
  let n = 0;
  page.on("request", (r) => {
    if (new URL(r.url()).pathname === FEED_PATH) n += 1;
  });
  return () => n;
}

test.describe("live data loads only for documents that refresh (bundle headroom U4)", () => {
  test("AE2: a polling page paints its first data, then fetches chunks/live.js and polls", async ({ page }) => {
    const errors = await guard(page);
    const scripts = scriptsOf(page);
    const polls = feedRequests(page);
    await serveSite(page, site, pageHtml("/my-site/js/maplibre-yaml/register.browser.js", liveDoc(POLLING_SOURCE)));
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    await waitForLayer(page, "map", "quakes-points");
    expect(scripts.filter((s) => s.includes("/chunks/"))).toEqual([LIVE_CHUNK]);
    // The refresh runs: the feed is asked again on the schedule.
    await expect.poll(polls, { timeout: 10_000 }).toBeGreaterThanOrEqual(3);
    expect(scripts.filter((s) => s.includes("/chunks/"))).toEqual([LIVE_CHUNK]);
    await expect(page.locator("#map .ml-map-notice")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("a static url: source, a legacy updateStrategy alone, or refresh with no interval never request chunks/live.js", async ({ page }) => {
    const errors = await guard(page);
    const scripts = scriptsOf(page);
    for (const source of [
      `    type: geojson\n    url: "${FEED_PATH}"`,
      `    type: geojson\n    url: "${FEED_PATH}"\n    updateStrategy: merge\n    updateKey: id`,
      `    type: geojson\n    url: "${FEED_PATH}"\n    refresh: { updateStrategy: merge, updateKey: id }`,
    ]) {
      await page.unroute(/\/my-site\//);
      await serveSite(page, site, pageHtml("/my-site/js/maplibre-yaml/register.browser.js", liveDoc(source)));
      await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
      await page.evaluate(() => (document.getElementById("map") as any).mapReady());
      await waitForLayer(page, "map", "quakes-points");
      await page.waitForTimeout(1500);
    }
    expect(scripts.filter((s) => s.includes("/chunks/"))).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("chunks/live.js blocked: the first data stays, one notice says updates stopped, reload() retries and polls", async ({
    page,
  }) => {
    const errors = await guard(page);
    const polls = feedRequests(page);
    const asked: string[] = [];
    let offline = true;
    await serveSite(page, site, pageHtml("/my-site/js/maplibre-yaml/register.browser.js", liveDoc(POLLING_SOURCE)));
    // Registered after serveSite: Playwright tries the newest route first.
    await page.route("**/chunks/live.js*", (route) => {
      asked.push(new URL(route.request().url()).search || "(no query)");
      return offline ? route.abort("blockedbyclient") : route.fallback();
    });
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    // The first data is drawn…
    await waitForLayer(page, "map", "quakes-points");
    // …and one line says its updates stopped, naming the file.
    const notice = page.locator("#map .ml-map-notice");
    await expect(notice).toContainText(/`?quakes-points`? shows the data it loaded first, but its live updates stopped/, { timeout: 30_000 });
    await expect(notice).toContainText(/chunks\/live\.js/);
    await expect(notice).not.toContainText("has no data");
    expect((await notice.innerText()).match(/live updates stopped/g)).toHaveLength(1);
    // No poll ran.
    const firstLoads = polls();
    await page.waitForTimeout(2500);
    expect(polls()).toBe(firstLoads);
    const failedAsks = asked.length;
    expect(failedAsks).toBeGreaterThan(0);
    await page.screenshot({ path: "e2e/results/lazy_live_blocked.png" });

    // Back online: reload() asks for the file again under a URL of its own,
    // the poll starts, and the line goes once fresh data lands.
    offline = false;
    await page.evaluate(() => (document.getElementById("map") as any).reload());
    await expect.poll(() => asked.at(-1), { timeout: 10_000 }).toBe(`?retry=${failedAsks}`);
    await expect.poll(polls, { timeout: 10_000 }).toBeGreaterThan(firstLoads + 1);
    await expect(page.locator("#map .ml-map-notice")).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});

/** A PMTiles (`vector`) or COG (`raster`) source, and an inline GeoJSON layer that needs no reader. */
function tiledDoc(id: string, kind: "pmtiles" | "cog", extra = ""): string {
  const source =
    kind === "pmtiles"
      ? "{ type: vector, url: /gallery-assets/cloud-native/districts.pmtiles }"
      : "{ type: raster, url: /gallery-assets/cloud-native/imagery.cog.tif }";
  const layer =
    kind === "pmtiles"
      ? '{ id: tiled, type: line, source: tiled, source-layer: districts, paint: { line-color: "#1d3557" } }'
      : "{ id: tiled, type: raster, source: tiled }";
  return `
type: map
id: ${id}
config:
  center: [10.2, 42.15]
  zoom: 9.6
  mapStyle: "/examples/verification/configs/local-style.json"
${extra}
sources:
  tiled: ${source}
layers:
  - ${layer}
  - id: marker
    type: circle
    source:
      type: geojson
      data:
        type: FeatureCollection
        features:
          - { type: Feature, properties: {}, geometry: { type: Point, coordinates: [10.2, 42.15] } }
    paint: { circle-radius: 8, circle-color: "#d62828" }
`;
}

/** Wait until a tiled source's tiles in view have loaded. */
async function waitForTiled(page: Page, mapId: string, source: string) {
  await page.waitForFunction(
    ({ mapId, source }) => {
      const map = (document.getElementById(mapId) as any)?.getMap?.();
      return Boolean(map?.getSource(source)) && map.isSourceLoaded(source) && map.areTilesLoaded();
    },
    { mapId, source },
    { timeout: 45_000 }
  );
}

/** A page whose one source (`kind: url`) is drawn by a fill or circle layer. */
function sourceDoc(id: string, url: string, extra = "", type: "fill" | "circle" = "fill"): string {
  return `
type: map
id: ${id}
config:
  center: [10.2, 42.15]
  zoom: 9
  mapStyle: "/examples/verification/configs/local-style.json"
${extra}
sources:
  data:
    type: geojson
    url: ${url}
layers:
  - id: data
    type: ${type}
    source: data
    paint: ${type === "fill" ? '{ fill-color: "#e9c46a", fill-opacity: 0.6 }' : '{ circle-radius: 3, circle-color: "#1d3557" }'}
`;
}

/** The `chunks/…` scripts a page asked for, in order, under the self-hosted copy. */
const chunksOf = (scripts: string[]) => scripts.filter((s) => s.includes("/chunks/"));
const SELF = "/my-site/js/maplibre-yaml";

test.describe("cloud adapters ride in their reader chunks (bundle headroom U5)", () => {
  test("AE1: a plain GeoJSON url: page requests no chunks/ file", async ({ page }) => {
    const errors = await guard(page);
    const scripts = scriptsOf(page);
    await serveSite(page, site, pageHtml(`${SELF}/register.browser.js`, sourceDoc("plain-url", "/gallery-assets/alpine-countries.geojson", "  fitTo: { source: data }")));
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    await waitForFeatures(page, "map", "data");
    expect(chunksOf(scripts)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("a FlatGeobuf page requests chunks/source-checks.js, chunks/flatgeobuf.js and chunks/reader-words.js (and its decode worker that file), and no other chunk", async ({ page }) => {
    const errors = await guard(page);
    const scripts = scriptsOf(page);
    await serveSite(page, site, pageHtml(`${SELF}/register.browser.js`, sourceDoc("fgb", "/gallery-assets/cloud-native/districts.fgb")));
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    await waitForFeatures(page, "map", "data");
    await expect(page.locator("#map .ml-map-notice")).toHaveCount(0);
    // The second `flatgeobuf.js` is the decode worker (ml-37r.18) importing the
    // file the page got — from the browser's cache on a real host — not another chunk.
    expect(chunksOf(scripts)).toEqual([
      `${SELF}/chunks/source-checks.js`,
      `${SELF}/chunks/flatgeobuf.js`,
      // The readers' words (reader U5), loaded beside the first reader chunk.
      `${SELF}/chunks/reader-words.js`,
      `${SELF}/chunks/flatgeobuf.js`,
    ]);
    expect(errors).toEqual([]);
  });

  test("a GeoParquet page requests chunks/source-checks.js, chunks/geoparquet.js and chunks/reader-words.js (and its decode worker that file), and no other chunk", async ({ page }) => {
    const errors = await guard(page);
    const scripts = scriptsOf(page);
    await serveSite(page, site, pageHtml(`${SELF}/register.browser.js`, sourceDoc("gp", "/gallery-assets/cloud-native/districts.parquet")));
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    await waitForFeatures(page, "map", "data");
    await expect(page.locator("#map .ml-map-notice")).toHaveCount(0);
    // The second `geoparquet.js` is the decode worker (ml-37r.18) importing the
    // file the page got — from the browser's cache on a real host — not another chunk.
    expect(chunksOf(scripts)).toEqual([
      `${SELF}/chunks/source-checks.js`,
      `${SELF}/chunks/geoparquet.js`,
      // The readers' words (reader U5), loaded beside the first reader chunk.
      `${SELF}/chunks/reader-words.js`,
      `${SELF}/chunks/geoparquet.js`,
    ]);
    expect(errors).toEqual([]);
  });

  test("a brotli GeoParquet footer still loads its codec, from chunks/ (not chunks/chunks/), and draws", async ({ page }) => {
    const errors = await guard(page);
    const scripts = scriptsOf(page);
    await serveSite(
      page,
      site,
      pageHtml(`${SELF}/register.browser.js`, sourceDoc("brotli", "/gallery-assets/cloud-native/points-brotli.parquet", "", "circle"))
    );
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    await waitForFeatures(page, "map", "data");
    await expect(page.locator("#map .ml-map-notice")).toHaveCount(0);
    // The readers' words (reader U5), loaded beside the first reader chunk.
    expect(chunksOf(scripts)).toEqual([
      `${SELF}/chunks/source-checks.js`,
      `${SELF}/chunks/geoparquet.js`,
      `${SELF}/chunks/reader-words.js`,
      `${SELF}/chunks/geoparquet-brotli.js`,
    ]);
    expect(errors).toEqual([]);
  });

  test("a FlatGeobuf fitTo page asks for the file before its reader chunk has arrived (the downloads overlap)", async ({
    page,
  }) => {
    const errors = await guard(page);
    await serveSite(
      page,
      site,
      pageHtml(`${SELF}/register.browser.js`, sourceDoc("fit-fgb", "/gallery-assets/cloud-native/districts.fgb", "  fitTo: { source: data, padding: 20 }"))
    );
    // The network order, as the page saw it. The chunk is held until the
    // file's request is seen (or 10 s, when it never comes first).
    const order: string[] = [];
    let fileAsked!: () => void;
    const asked = new Promise<void>((resolve) => (fileAsked = resolve));
    page.on("request", (r) => {
      if (/\/districts\.fgb(\?|$)/.test(r.url())) {
        order.push("file requested");
        fileAsked();
      }
    });
    await page.route(`**${SELF}/chunks/flatgeobuf.js*`, async (route) => {
      order.push("chunk requested");
      await Promise.race([asked, new Promise((done) => setTimeout(done, 10_000))]);
      order.push("chunk served");
      await route.fallback();
    });
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    await waitForFeatures(page, "map", "data");
    expect(order.indexOf("file requested")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("file requested"), order.join(" → ")).toBeLessThan(order.indexOf("chunk served"));
    // One request for the file: the map was framed on the read the layer reuses.
    expect(order.filter((e) => e === "file requested")).toHaveLength(1);
    expect(errors).toEqual([]);
  });
  test("a PMTiles page requests chunks/source-checks.js, chunks/pmtiles.js and chunks/reader-words.js once, and no other chunk", async ({ page }) => {
    const errors = await guard(page);
    const scripts = scriptsOf(page);
    await serveSite(page, site, pageHtml(`${SELF}/register.browser.js`, tiledDoc("pm", "pmtiles")));
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    await waitForFeatures(page, "map", "tiled", "districts");
    await expect(page.locator("#map .ml-map-notice")).toHaveCount(0);
    // The readers' words (reader U5), loaded beside the first reader chunk.
    expect(chunksOf(scripts)).toEqual([`${SELF}/chunks/source-checks.js`, `${SELF}/chunks/pmtiles.js`, `${SELF}/chunks/reader-words.js`]);
    expect(errors).toEqual([]);
  });

  test("a COG page requests chunks/source-checks.js, chunks/cog.js and chunks/reader-words.js once, and no codec for its DEFLATE file", async ({ page }) => {
    const errors = await guard(page);
    const scripts = scriptsOf(page);
    await serveSite(page, site, pageHtml(`${SELF}/register.browser.js`, tiledDoc("cog", "cog")));
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    await waitForTiled(page, "map", "tiled");
    await expect(page.locator("#map .ml-map-notice")).toHaveCount(0);
    // The readers' words (reader U5), loaded beside the first reader chunk.
    expect(chunksOf(scripts)).toEqual([`${SELF}/chunks/source-checks.js`, `${SELF}/chunks/cog.js`, `${SELF}/chunks/reader-words.js`]);
    expect(errors).toEqual([]);
  });

  test("a COG fitTo page asks for the file's header before its reader chunk has arrived, and reads it once", async ({
    page,
  }) => {
    const errors = await guard(page);
    await serveSite(page, site, pageHtml(`${SELF}/register.browser.js`, tiledDoc("fit-cog", "cog", "  fitTo: { source: tiled }")));
    const order: string[] = [];
    const headerReads: string[] = [];
    let fileAsked!: () => void;
    const asked = new Promise<void>((resolve) => (fileAsked = resolve));
    page.on("request", (r) => {
      if (/\/imagery\.cog\.tif(\?|$)/.test(r.url())) {
        const range = r.headers()["range"] ?? "(none)";
        if (range === "bytes=0-65535") headerReads.push(range);
        order.push("file requested");
        fileAsked();
      }
    });
    await page.route(`**${SELF}/chunks/cog.js*`, async (route) => {
      order.push("chunk requested");
      await Promise.race([asked, new Promise((done) => setTimeout(done, 10_000))]);
      order.push("chunk served");
      await route.fallback();
    });
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    await waitForTiled(page, "map", "tiled");
    expect(order.indexOf("file requested")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("file requested"), order.join(" → ")).toBeLessThan(order.indexOf("chunk served"));
    // One read of the first 64 KB: made ahead of the map, reused by the handler.
    expect(headerReads).toHaveLength(1);
    await expect(page.locator("#map .ml-map-notice")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  for (const [kind, label, name] of [
    ["pmtiles", "The PMTiles reader", "pmtiles"],
    ["cog", "The Cloud Optimized GeoTIFF \\(COG\\) reader", "cog"],
  ] as const) {
    test(`chunks/${name}.js blocked: its notice, and the other layers draw`, async ({ page }) => {
      const errors = await guard(page);
      await serveSite(page, site, pageHtml(`${SELF}/register.browser.js`, tiledDoc(`blocked-${kind}`, kind)));
      // Every request for the file, retries (`?retry=1`) included.
      await page.route(`**${SELF}/chunks/${name}.js*`, (route) => route.abort("internetdisconnected"));
      await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
      await page.evaluate(() => (document.getElementById("map") as any).mapReady());
      const notice = page.locator("#map .ml-map-notice");
      await expect(notice).toContainText(new RegExp(`Source tiled didn't load: ${label} \\(.*chunks/${name}\\.js\\) couldn't be downloaded`), {
        timeout: 30_000,
      });
      // The layer that needs no reader draws.
      await waitForLayer(page, "map", "marker");
      expect(errors).toEqual([]);
    });

    // A tile protocol's source whose reader chunk failed is among the
    // renderer's failed sources (its TileJSON request failed, ml-7qa.13), so
    // `reload()` sets its url again and the handler asks for the chunk anew.
    // FlatGeobuf's retry is the first describe's.
    test(`chunks/${name}.js blocked, then back: reload() asks again and the source draws`, async ({ page }) => {
      const errors = await guard(page);
      const asked: string[] = [];
      let offline = true;
      await serveSite(page, site, pageHtml(`${SELF}/register.browser.js`, tiledDoc(`retry-${kind}`, kind)));
      await page.route(`**${SELF}/chunks/${name}.js*`, (route) => {
        asked.push(new URL(route.request().url()).search || "(no query)");
        return offline ? route.abort("internetdisconnected") : route.fallback();
      });
      await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
      await page.evaluate(() => (document.getElementById("map") as any).mapReady());
      await expect(page.locator("#map .ml-map-notice")).toContainText(`${name}.js`, { timeout: 30_000 });
      const failedAsks = asked.length;
      offline = false;
      await page.evaluate(() => (document.getElementById("map") as any).reload());
      await page.evaluate(() => (document.getElementById("map") as any).mapReady());
      await expect.poll(() => asked.length, { timeout: 10_000 }).toBeGreaterThan(failedAsks);
      expect(asked.at(-1)).toMatch(/^\?retry=\d+$/);
      if (kind === "pmtiles") await waitForFeatures(page, "map", "tiled", "districts");
      else await waitForTiled(page, "map", "tiled");
      await expect(page.locator("#map .ml-map-notice")).toHaveCount(0);
      expect(errors).toEqual([]);
    });
  }
});

/** A story page loading maplibre-yaml from `script`, the story inline. */
function storyPageHtml(script: string): string {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" />
  <title>Self-hosted story</title>
  <link rel="stylesheet" href="/vendor/maplibre-gl.css" />
  <style>body{margin:0}</style>
  <script type="importmap">{ "imports": { "maplibre-gl": "/vendor/maplibre-gl.esm.js" } }</script>
  </head><body>
  <ml-scrollytelling id="story"><script type="text/yaml">
type: scrollytelling
id: lazy-story
config:
  center: [10.2, 42.15]
  zoom: 9
  mapStyle: "/examples/verification/configs/local-style.json"
layers:
  - id: marker
    type: circle
    source:
      type: geojson
      data: { type: FeatureCollection, features: [ { type: Feature, properties: {}, geometry: { type: Point, coordinates: [10.2, 42.15] } } ] }
    paint: { circle-radius: 8, circle-color: "#d62828" }
chapters:
  - { id: one, title: One, center: [10.2, 42.15], zoom: 9 }
  - { id: two, title: Two, center: [10.4, 42.3], zoom: 10 }
</script></ml-scrollytelling>
  <script type="module" src="${script}"></script>
  </body></html>`;
}

test.describe("the story element's code loads on demand (ml-7qa.5 U1)", () => {
  test("a story page requests chunks/story.js once; the story renders on the entry's own modules", async ({ page }) => {
    const errors = await guard(page);
    const scripts = scriptsOf(page);
    await serveSite(page, site, storyPageHtml(`${SELF}/register.browser.js`));
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("story") as any).mapReady());
    await expect(page.locator("#story .scrolly-chapter")).toHaveCount(2);
    await waitForLayer(page, "story-map", "marker");
    expect(chunksOf(scripts)).toEqual([`${SELF}/chunks/story.js`]);
    // One module graph: the element and the story's map are the entry's
    // classes, and the registry the chunk read is under this version's key.
    const shared = await page.evaluate(async (entryUrl) => {
      const entry = await import(entryUrl);
      const story = document.getElementById("story") as any;
      const keys = Object.getOwnPropertySymbols(globalThis).map((s) => s.description ?? "");
      return {
        element: story instanceof entry.MLScrollytelling,
        map: story.mapElement instanceof entry.MLMap,
        registry: keys.filter((k) => k.startsWith("maplibre-yaml/core@")),
      };
    }, `${SELF}/register.browser.js`);
    expect(shared.element).toBe(true);
    expect(shared.map).toBe(true);
    expect(shared.registry).toHaveLength(1);
    expect(errors).toEqual([]);
  });

  test("chunks/story.js blocked: one card says the story's code couldn't be downloaded, and the error event fires", async ({ page }) => {
    const errors = await guard(page);
    await serveSite(page, site, storyPageHtml(`${SELF}/register.browser.js`));
    await page.route(`**${SELF}/chunks/story.js*`, (route) => route.abort("blockedbyclient"));
    await page.addInitScript(() => {
      (window as any).__storyErrors = [];
      document.addEventListener("ml-scrollytelling:error", (e) => (window as any).__storyErrors.push((e as CustomEvent).detail));
    });
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    const card = page.locator("#story .ml-map-error");
    await expect(card).toHaveCount(1, { timeout: 30_000 });
    await expect(card).toContainText("Couldn't show the story");
    await expect(card).toContainText("chunks/story.js");
    await expect(card).toContainText("copy the whole dist/ folder");
    const events = await page.evaluate(() => (window as any).__storyErrors);
    expect(events).toHaveLength(1);
    expect(events[0].errors[0].message).toContain("chunks/story.js");
    await expect(page.locator("#story ml-map")).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});

/** A classified layer over inline points (`classify:`, ml-7qa.5 U2), plus `extra` sources. */
function classifyDoc(id: string, extraSources = "", extraLayers = ""): string {
  return `
type: map
id: ${id}
config:
  center: [10.2, 42.15]
  zoom: 9
  mapStyle: "/examples/verification/configs/local-style.json"
sources:
  pts:
    type: geojson
    data:
      type: FeatureCollection
      features:
        - { type: Feature, properties: { pop: 5 }, geometry: { type: Point, coordinates: [10.1, 42.1] } }
        - { type: Feature, properties: { pop: 50 }, geometry: { type: Point, coordinates: [10.2, 42.15] } }
        - { type: Feature, properties: { pop: 500 }, geometry: { type: Point, coordinates: [10.3, 42.2] } }
${extraSources}
layers:
  - id: pts
    type: circle
    source: pts
    label: Population
    paint: { circle-radius: 10 }
    classify: { field: pop, breaks: [10, 100], palette: Blues }
${extraLayers}
`;
}

test.describe("classify: and the source checks load on first use (ml-7qa.5 U2)", () => {
  test("a classify: page requests chunks/classify.js once, and draws the classes and their legend", async ({ page }) => {
    const errors = await guard(page);
    const scripts = scriptsOf(page);
    await serveSite(page, site, pageHtml(`${SELF}/register.browser.js`, classifyDoc("classified")));
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    await waitForLayer(page, "map", "pts");
    const paint = await page.evaluate(() => (document.getElementById("map") as any).getMap().getPaintProperty("pts", "circle-color"));
    expect(JSON.stringify(paint)).toContain('"step"');
    await expect(page.locator("#map .maplibre-legend")).toContainText("Population");
    // Its automatic legend is the map's extras (ml-7qa.5 U3), asked for beside classify.
    expect([...chunksOf(scripts)].sort()).toEqual([`${SELF}/chunks/classify.js`, `${SELF}/chunks/extras.js`]);
    expect(errors).toEqual([]);
  });

  test("a document that needs both asks for them side by side, not one after the other", async ({ page }) => {
    const errors = await guard(page);
    // (Before the chunk route: a later route wins.)
    await serveSite(
      page,
      site,
      pageHtml(
        `${SELF}/register.browser.js`,
        classifyDoc("both", "  districts: { type: geojson, url: /gallery-assets/cloud-native/districts.fgb }", '  - { id: districts, type: line, source: districts, paint: { line-color: "#1d3557" } }')
      )
    );
    const order: string[] = [];
    let checksAsked!: () => void;
    const asked = new Promise<void>((resolve) => (checksAsked = resolve));
    page.on("request", (r) => {
      if (r.url().includes("/chunks/source-checks.js")) {
        order.push("source-checks requested");
        checksAsked();
      }
    });
    await page.route(`**${SELF}/chunks/classify.js*`, async (route) => {
      order.push("classify requested");
      await Promise.race([asked, new Promise((done) => setTimeout(done, 10_000))]);
      order.push("classify served");
      await route.fallback();
    });
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    await waitForLayer(page, "map", "pts");
    await waitForFeatures(page, "map", "districts");
    expect(order.indexOf("source-checks requested"), order.join(" → ")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("source-checks requested"), order.join(" → ")).toBeLessThan(order.indexOf("classify served"));
    expect(errors).toEqual([]);
  });

  test("chunks/classify.js blocked: the document's card names it; back online, reload() asks again and the map draws", async ({ page }) => {
    const errors = await guard(page);
    // (Before the chunk route: a later route wins.)
    await serveSite(page, site, pageHtml(`${SELF}/register.browser.js`, classifyDoc("blocked-classify")));
    let offline = true;
    const asked: string[] = [];
    await page.route(`**${SELF}/chunks/classify.js*`, (route) => {
      asked.push(new URL(route.request().url()).search || "(no query)");
      return offline ? route.abort("blockedbyclient") : route.fallback();
    });
    await page.addInitScript(() => {
      (window as any).__mapErrors = [];
      document.addEventListener("ml-map:error", (e) => (window as any).__mapErrors.push((e as CustomEvent).detail));
    });
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    const card = page.locator("#map .ml-map-error");
    await expect(card).toContainText("Couldn't read the document", { timeout: 30_000 });
    await expect(card).toContainText("This document has classify:");
    await expect(card).toContainText("chunks/classify.js");
    await expect(card).toContainText("copy the whole dist/ folder");
    expect(await page.evaluate(() => (window as any).__mapErrors.length)).toBe(1);
    offline = false;
    const failedAsks = asked.length;
    await page.evaluate(() => (document.getElementById("map") as any).reload());
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    await waitForLayer(page, "map", "pts");
    await expect(page.locator("#map .ml-map-error")).toHaveCount(0);
    expect(asked.length).toBeGreaterThan(failedAsks);
    expect(asked.at(-1)).toMatch(/^\?retry=\d+$/);
    expect(errors).toEqual([]);
  });
});

/** A plain map with `extra` YAML (a legend, controls, markers…) and one labelled circle layer. */
function extrasDoc(id: string, extra = "", layerExtra = ""): string {
  return `
type: map
id: ${id}
config:
  center: [10.2, 42.15]
  zoom: 9
  mapStyle: "/examples/verification/configs/local-style.json"
${extra}
layers:
  - id: marker
    type: circle
    source:
      type: geojson
      data: { type: FeatureCollection, features: [ { type: Feature, properties: {}, geometry: { type: Point, coordinates: [10.2, 42.15] } } ] }
    paint: { circle-radius: 8, circle-color: "#d62828" }
${layerExtra}
`;
}

test.describe("the map's extras load on first use (ml-7qa.5 U3)", () => {
  test("a legend page requests chunks/extras.js once, and no other chunk; the legend draws", async ({ page }) => {
    const errors = await guard(page);
    const scripts = scriptsOf(page);
    await serveSite(
      page,
      site,
      pageHtml(`${SELF}/register.browser.js`, extrasDoc("legend", "legend:\n  title: Key\n  items: [{ label: Towns, color: \"#d62828\" }]"))
    );
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    await waitForLayer(page, "map", "marker");
    await expect(page.locator("#map .maplibre-legend")).toContainText("Towns");
    expect(chunksOf(scripts)).toEqual([`${SELF}/chunks/extras.js`]);
    expect(errors).toEqual([]);
  });

  test("controls, markers, a params panel and globe: one request for chunks/extras.js, and each one applied", async ({ page }) => {
    const errors = await guard(page);
    const scripts = scriptsOf(page);
    await serveSite(
      page,
      site,
      pageHtml(
        `${SELF}/register.browser.js`,
        extrasDoc(
          "extras",
          "controls: { navigation: true, scale: true }\nmarkers:\n  - { at: [10.3, 42.2] }\nprojection: { type: globe }",
          "    label: Towns"
        )
      )
    );
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    await waitForLayer(page, "map", "marker");
    await expect(page.locator("#map .maplibregl-ctrl-zoom-in")).toHaveCount(1);
    await expect(page.locator("#map .maplibregl-ctrl-scale")).toHaveCount(1);
    await expect(page.locator("#map .maplibregl-marker")).toHaveCount(1);
    await expect(page.locator("#map .ml-map-params")).toContainText("Towns");
    // Globe from maplibre-gl 5 (below it, the setter's one warning, as before).
    const projection = await page.evaluate(() => {
      const map = (document.getElementById("map") as any).getMap();
      return { settable: typeof map.setProjection === "function", type: map.getProjection?.()?.type };
    });
    if (projection.settable) expect(projection.type).toBe("globe");
    expect(chunksOf(scripts)).toEqual([`${SELF}/chunks/extras.js`]);
    expect(errors).toEqual([]);
  });

  test("a Protomaps basemap page: its style code rides in chunks/protomaps-basemap.js, no extra request", async ({ page }) => {
    const errors = await guard(page);
    const scripts = scriptsOf(page);
    const doc = `
type: map
id: protomaps
config:
  center: [-73.9935, 40.6985]
  zoom: 14.6
  mapStyle:
    pmtiles: /gallery-assets/protomaps/brooklyn.pmtiles
    glyphs: /my-repo/protomaps-assets/fonts/{fontstack}/{range}.pbf
    sprite: /my-repo/protomaps-assets/sprites/v4/light
layers:
  - id: pier-dot
    type: circle
    source: { type: geojson, data: { type: Point, coordinates: [-73.9935, 40.6985] } }
    paint: { circle-radius: 9, circle-color: "#e63946" }
`;
    await serveSite(page, site, pageHtml(`${SELF}/register.browser.js`, doc));
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    await waitForLayer(page, "map", "pier-dot");
    await waitForFeatures(page, "map", "protomaps", "earth");
    // The same two chunks as before the style code moved: the generator (now with the style) and the PMTiles
    // reader, with the readers' words beside the reader (reader U5).
    expect([...new Set(chunksOf(scripts))].sort()).toEqual([
      `${SELF}/chunks/pmtiles.js`,
      `${SELF}/chunks/protomaps-basemap.js`,
      `${SELF}/chunks/reader-words.js`,
    ]);
    expect(chunksOf(scripts).filter((s) => s.endsWith("/protomaps-basemap.js"))).toHaveLength(1);
    await expect(page.locator("#map .ml-map-notice")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("an images: map asks for chunks/extras.js while its style is still on its way (the downloads overlap), then draws its icon", async ({
    page,
  }) => {
    const errors = await guard(page);
    await serveSite(
      page,
      site,
      pageHtml(
        `${SELF}/register.browser.js`,
        `
type: map
id: images
config:
  center: [10.2, 42.15]
  zoom: 9
  mapStyle: "/examples/verification/configs/local-style.json"
images:
  pin: /gallery-assets/popup.png
layers:
  - id: icon
    type: symbol
    source:
      type: geojson
      data: { type: FeatureCollection, features: [ { type: Feature, properties: {}, geometry: { type: Point, coordinates: [10.2, 42.15] } } ] }
    layout: { icon-image: pin, icon-allow-overlap: true }
`
      )
    );
    const order: string[] = [];
    let extrasAsked!: () => void;
    const asked = new Promise<void>((resolve) => (extrasAsked = resolve));
    page.on("request", (r) => {
      if (r.url().includes("/chunks/extras.js")) {
        order.push("extras requested");
        extrasAsked();
      }
    });
    await page.route("**/examples/verification/configs/local-style.json", async (route) => {
      order.push("style requested");
      await Promise.race([asked, new Promise((done) => setTimeout(done, 10_000))]);
      order.push("style served");
      await route.fallback();
    });
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    await waitForLayer(page, "map", "icon");
    expect(await page.evaluate(() => (document.getElementById("map") as any).getMap().hasImage("pin"))).toBe(true);
    expect(order.indexOf("extras requested"), order.join(" → ")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("extras requested"), order.join(" → ")).toBeLessThan(order.indexOf("style served"));
    expect(errors).toEqual([]);
  });

  test("chunks/extras.js blocked: one notice names what needed it and the file, the layers draw, no card", async ({ page }) => {
    const errors = await guard(page);
    await serveSite(
      page,
      site,
      pageHtml(
        `${SELF}/register.browser.js`,
        extrasDoc(
          "blocked-extras",
          "legend:\n  items: [{ label: Towns, color: \"#d62828\" }]\nmarkers:\n  - { at: [10.3, 42.2] }\ncontrols:\n  attribution: { compact: false, customAttribution: Ours }"
        )
      )
    );
    await page.route(`**${SELF}/chunks/extras.js*`, (route) => route.abort("blockedbyclient"));
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    await waitForLayer(page, "map", "marker");
    const notice = page.locator("#map .ml-map-notice");
    await expect(notice).toContainText("This map has legend: and markers:", { timeout: 30_000 });
    await expect(notice).toContainText("chunks/extras.js");
    await expect(notice).toContainText("copy the whole dist/ folder");
    await expect(page.locator("#map .ml-map-error")).toHaveCount(0);
    await expect(page.locator("#map .maplibre-legend")).toHaveCount(0);
    await expect(page.locator("#map .maplibregl-marker")).toHaveCount(0);
    // The credit never depends on the extras (review P1): `controls.attribution` turned MapLibre's own off, and ours is there.
    await expect(page.locator("#map .maplibregl-ctrl-attrib")).toHaveCount(1);
    await expect(page.locator("#map .maplibregl-ctrl-attrib")).toContainText("Ours");
    expect(errors).toEqual([]);
  });

  test("while chunks/extras.js is still on its way: the layers, the attribution and mapReady() don't wait; the legend and controls come with it (review P1, P2-a)", async ({
    page,
  }) => {
    const errors = await guard(page);
    await serveSite(
      page,
      site,
      pageHtml(
        `${SELF}/register.browser.js`,
        extrasDoc(
          "slow-extras",
          "legend:\n  items: [{ label: Towns, color: \"#d62828\" }]\ncontrols:\n  navigation: true\n  attribution: { compact: false, customAttribution: Ours }"
        )
      )
    );
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(`**${SELF}/chunks/extras.js*`, async (route) => {
      await held;
      await route.fallback();
    });
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    await waitForLayer(page, "map", "marker");
    await expect(page.locator("#map .maplibregl-ctrl-attrib")).toHaveCount(1);
    await expect(page.locator("#map .maplibregl-ctrl-attrib")).toContainText("Ours");
    await expect(page.locator("#map .maplibre-legend")).toHaveCount(0);
    await expect(page.locator("#map .maplibregl-ctrl-zoom-in")).toHaveCount(0);
    release();
    await expect(page.locator("#map .maplibre-legend")).toContainText("Towns");
    await expect(page.locator("#map .maplibregl-ctrl-zoom-in")).toHaveCount(1);
    // Still one credit: re-added after the other controls, as a synchronous add orders them.
    await expect(page.locator("#map .maplibregl-ctrl-attrib")).toHaveCount(1);
    expect(errors).toEqual([]);
  });

  test("a story with a legend, chunks/extras.js blocked: the story draws, its legend keeps its title, and one notice says so (review P3.6)", async ({
    page,
  }) => {
    const errors = await guard(page);
    await serveSite(
      page,
      site,
      storyPageHtml(`${SELF}/register.browser.js`).replace(
        "chapters:",
        'legend:\n  title: Key\n  items: [{ label: Towns, color: "#d62828" }]\nchapters:'
      )
    );
    await page.route(`**${SELF}/chunks/extras.js*`, (route) => route.abort("blockedbyclient"));
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("story") as any).mapReady());
    await waitForLayer(page, "story-map", "marker");
    const notice = page.locator("#story .ml-map-notice");
    await expect(notice).toContainText("chunks/extras.js", { timeout: 30_000 });
    expect(((await notice.textContent()) ?? "").split("chunks/extras.js").length - 1).toBe(1);
    await expect(page.locator("#story .scrolly-legend-panel")).toContainText("Key");
    await expect(page.locator("#story .scrolly-legend-panel")).not.toContainText("Towns");
    expect(errors).toEqual([]);
  });

  test("a running plain map given a legend (a live update) asks for chunks/extras.js then, and draws it", async ({ page }) => {
    const errors = await guard(page);
    const scripts = scriptsOf(page);
    await serveSite(page, site, pageHtml(`${SELF}/register.browser.js`, extrasDoc("live")));
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    await waitForLayer(page, "map", "marker");
    expect(chunksOf(scripts)).toEqual([]);
    const next = extrasDoc("live", "legend:\n  items: [{ label: Towns, color: \"#d62828\" }]");
    const outcome = await page.evaluate(async (text) => (await (document.getElementById("map") as any).update(text)).outcome, next);
    expect(outcome).toBe("applied");
    await expect(page.locator("#map .maplibre-legend")).toContainText("Towns");
    expect([...chunksOf(scripts)].sort()).toEqual([`${SELF}/chunks/extras.js`, `${SELF}/chunks/update.js`]);
    expect(errors).toEqual([]);
  });
});

/** A self-hosted page whose `<ml-map>` reads `src`, maplibre-yaml from `script`. */
function srcPageHtml(script: string, src: string): string {
  return pageHtml(script, "").replace('<ml-map id="map"><script type="text/yaml"></script></ml-map>', `<ml-map id="map" src="${src}"></ml-map>`);
}

/** Record every `ml-map:*` event the map fires, in order, with what identifies it. */
async function recordEvents(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen: string[] = ((window as any).__events = []);
    for (const name of ["ml-map:loading", "ml-map:error", "ml-map:load", "ml-map:layer-data-error", "ml-map:layer-data-loaded", "ml-map:update-rejected"]) {
      document.addEventListener(name, (e) => {
        const d = (e as CustomEvent).detail ?? {};
        const text = d.error?.message ?? d.errors?.[0]?.message ?? d.layerId ?? "";
        seen.push(`${name.slice(7)}${d.layerId ? `(${d.layerId})` : ""}: ${text}`);
        // Whether the card was already up when the event fired.
        if (name === "ml-map:error") seen.push(`card at error: ${Boolean(document.querySelector("#map .ml-map-error"))}`);
      });
    }
  });
}

const events = (page: Page) => page.evaluate(() => (window as any).__events as string[]);
const MESSAGES = `${SELF}/chunks/messages.js`;

/** A map that loads, one layer whose GeoJSON file 404s and one whose FlatGeobuf file does. */
const PROBLEM_DOC = `
type: map
id: problems
config:
  center: [10.2, 42.15]
  zoom: 9
  mapStyle: "/examples/verification/configs/local-style.json"
sources:
  gone: { type: geojson, url: /gallery-assets/cloud-native/missing.fgb }
layers:
  - id: missing-json
    type: circle
    source: { type: geojson, data: /examples/verification/data/missing.geojson }
    paint: { circle-radius: 4, circle-color: "#333" }
  - { id: missing-fgb, type: fill, source: gone, paint: { fill-color: "#e9c46a" } }
  - id: marker
    type: circle
    source:
      type: geojson
      data: { type: FeatureCollection, features: [ { type: Feature, properties: {}, geometry: { type: Point, coordinates: [10.2, 42.15] } } ] }
    paint: { circle-radius: 8, circle-color: "#d62828" }
`;

test.describe("the messages and the error UI load on the first problem (ml-7qa.5 U4)", () => {
  test("a map with no problem requests no chunks/messages.js", async ({ page }) => {
    const errors = await guard(page);
    const scripts = scriptsOf(page);
    await serveSite(page, site, pageHtml(`${SELF}/register.browser.js`, extrasDoc("fine")));
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    await waitForLayer(page, "map", "marker");
    expect(scripts).not.toContain(MESSAGES);
    expect(errors).toEqual([]);
  });

  test("a YAML syntax error: ml-map:error fires first, then the card from chunks/messages.js (one request)", async ({ page }) => {
    const errors = await guard(page);
    const scripts = scriptsOf(page);
    await recordEvents(page);
    await serveSite(page, site, pageHtml(`${SELF}/register.browser.js`, "type: map\nid: broken\nconfig: [\n"));
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    const card = page.locator("#map .ml-map-error");
    await expect(card).toContainText("YAML syntax error", { timeout: 30_000 });
    // The catalogue's card (its icon), not the first-line one.
    await expect(card.locator("svg")).toHaveCount(1);
    expect(await events(page)).toEqual([expect.stringMatching(/^error: .*YAML syntax error/), "card at error: false"]);
    expect(scripts.filter((s) => s === MESSAGES)).toHaveLength(1);
    expect(errors).toEqual([]);
  });

  test("a src that 404s: one ml-map:error, worded by the catalogue, and the card with the base advice", async ({ page }) => {
    const errors = await guard(page);
    await recordEvents(page);
    await serveSite(page, site, srcPageHtml(`${SELF}/register.browser.js`, "maps/nowhere.yaml"));
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    const card = page.locator("#map .ml-map-error");
    await expect(card).toContainText("Map file not found", { timeout: 30_000 });
    await expect(card).toContainText("The browser looked for it at");
    expect(await events(page)).toEqual([
      "loading: ",
      'error: Couldn\'t load src="maps/nowhere.yaml": 404 Not Found.',
      "card at error: false",
    ]);
    expect(errors).toEqual([]);
  });

  test("while chunks/messages.js is held back, every event still fires, whole; the notice comes with the file", async ({ page }) => {
    const errors = await guard(page);
    await recordEvents(page);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    await serveSite(page, site, pageHtml(`${SELF}/register.browser.js`, PROBLEM_DOC));
    await page.route(`**${MESSAGES}*`, async (route) => {
      await held;
      return route.fallback();
    });
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    await waitForLayer(page, "map", "marker");
    await expect
      .poll(() => events(page), { timeout: 30_000 })
      .toEqual(
        expect.arrayContaining([
          "load: ",
          // A data file's failure and a MapLibre source error, as they were reported, with no catalogue.
          "layer-data-error(gone): HTTP 404: Not Found for /gallery-assets/cloud-native/missing.fgb",
          expect.stringMatching(/^error: .*Not Found \(404\).*missing\.geojson$/),
        ])
      );
    // The notice is the catalogue's: it comes with the file.
    await expect(page.locator("#map .ml-map-notice")).toHaveCount(0);
    release();
    const notice = page.locator("#map .ml-map-notice");
    await expect(notice).toContainText("missing.geojson", { timeout: 30_000 });
    await expect(notice).toContainText("missing.fgb");
    expect(errors).toEqual([]);
  });

  test("offline (every chunks/ file blocked): the first-line card and notice still say what happened", async ({ page }) => {
    const errors = await guard(page);
    // Registered after the site, so it wins over it (the last route registered runs first).
    const offline = () => page.route(`**${SELF}/chunks/**`, (route) => route.abort("internetdisconnected"));
    // A src that 404s: the bare card names the file and the status.
    await serveSite(page, site, srcPageHtml(`${SELF}/register.browser.js`, "maps/nowhere.yaml"));
    await offline();
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    const card = page.locator("#map .ml-map-error");
    await expect(card).toContainText("Couldn't load the map file", { timeout: 30_000 });
    await expect(card).toContainText('src="maps/nowhere.yaml"');
    await expect(card).toContainText("404 Not Found");
    expect(await card.getAttribute("role")).toBe("alert");
    // A document that needs a chunk: the chunk card, bare.
    await page.unroute(/\/my-site\//);
    await serveSite(page, site, pageHtml(`${SELF}/register.browser.js`, classifyDoc("offline-classify")));
    await offline();
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#map .ml-map-error")).toContainText("Couldn't read the document", { timeout: 30_000 });
    await expect(page.locator("#map .ml-map-error")).toContainText("chunks/classify.js");
    // A cloud source whose checks can't download: that card too.
    await page.unroute(/\/my-site\//);
    await serveSite(page, site, pageHtml(`${SELF}/register.browser.js`, tiledDoc("offline-pmtiles", "pmtiles")));
    await offline();
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#map .ml-map-error")).toContainText("chunks/source-checks.js", { timeout: 30_000 });
    expect(errors).toEqual([]);
  });

  test("offline, a map whose extras and reader can't download: one bare notice with each chunk's line", async ({ page }) => {
    const errors = await guard(page);
    await serveSite(
      page,
      site,
      pageHtml(`${SELF}/register.browser.js`, tiledDoc("offline-notice", "pmtiles", "legend:\n  items: [{ label: Towns, color: \"#d62828\" }]"))
    );
    // The source checks load; the extras, the PMTiles reader and the notice's catalogue can't.
    await page.route(`**${SELF}/chunks/**`, (route) =>
      /\/chunks\/source-checks\.js/.test(route.request().url()) ? route.fallback() : route.abort("internetdisconnected")
    );
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    const notice = page.locator("#map .ml-map-notice");
    await expect(notice).toContainText("chunks/pmtiles.js", { timeout: 30_000 });
    await expect(notice).toContainText("chunks/extras.js");
    await expect(notice).toContainText("copy the whole");
    expect(await notice.getAttribute("role")).toBe("status");
    await waitForLayer(page, "map", "marker");
    expect(errors).toEqual([]);
  });

  test("an author on localhost: a document with an on-page hint asks for chunks/messages.js at parse, and the hint shows", async ({ page }) => {
    const errors = await guard(page);
    const scripts = scriptsOf(page);
    // `markers:` written under `config:`: valid, but it does nothing there (an on-page hint, ml-aot.48).
    await serveSite(page, site, pageHtml(`${SELF}/register.browser.js`, extrasDoc("hinted").replace("  zoom: 9\n", "  zoom: 9\n  markers: [{ at: [10.2, 42.15] }]\n")));
    await page.goto("/my-site/index.html", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#map .ml-map-notice")).toContainText("belongs at the top level", { timeout: 30_000 });
    expect(scripts.filter((s) => s === MESSAGES)).toHaveLength(1);
    expect(errors).toEqual([]);
  });
});
