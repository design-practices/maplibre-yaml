/**
 * The 0.12 docs examples (ml-z0h7) — browser verification of the BUILT docs
 * pages a reader opens, which are also the demos:
 *
 *  - /examples/gallery/draw-a-large-geojson-file/: a 40 MB Natural Earth
 *    GeoJSON by `url:`, tiled in a worker (large-geojson-worker-tiling);
 *  - /examples/gallery/trust-a-map-document/: `trust`, `allow-html` and
 *    `allowed-origins` set by the page (embedder-trust);
 *  - /guides/host-your-own-basemap/#page-key: Protomaps' hosted basemap
 *    keyed by the page's `protomaps-key` (protomaps-key);
 *  - /examples/gallery/set-state-from-a-story/: story chapters that set
 *    `state:` values with `setGlobalStateProperty` (story-set-global-state).
 *
 * @remarks
 * Hermetic, as the other built-page specs (e2e/classics.spec.ts,
 * e2e/gallery-u18.spec.ts): e2e/server.mjs mounts these pages from
 * docs/dist (`pnpm build` first), and every off-box URL the documents name
 * is answered here — OpenFreeMap's styles by a blank style, its planet
 * TileJSON by the Lower Manhattan tile fixture, USGS by an inline feed, the
 * Natural Earth file by a generated file of the same shape over 16 MB, and
 * api.protomaps.com by the local extract (e2e/protomaps-hosted.ts). Any
 * other off-box request fails the test.
 */
import { test, expect, type Page, type Route } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { routeProtomapsHosted, type HostedKeys } from "./protomaps-hosted";
import { meetsVersion, STATE_RUNTIME_FLOOR } from "../packages/core/src/capabilities";

const MAPLIBRE_DIR = process.env.VERIFY_MAPLIBRE_DIR ?? join(process.cwd(), "node_modules/maplibre-gl");
const VENDOR_VERSION: string = JSON.parse(readFileSync(join(MAPLIBRE_DIR, "package.json"), "utf8")).version;

const DIST = join(process.cwd(), "docs", "dist");
const PORT = Number(process.env.VERIFY_PORT ?? 4174);
const ORIGIN = `http://localhost:${PORT}`;
const CORS = { "access-control-allow-origin": "*" };

const BLANK_STYLE = {
  version: 8,
  name: "hermetic-blank",
  sources: {},
  layers: [{ id: "background", type: "background", paint: { "background-color": "#dfe7ec" } }],
};

/** OpenFreeMap's planet TileJSON, answered by the Lower Manhattan fixture (examples/gallery/fixtures/omt). */
const OMT_TILEJSON = {
  tilejson: "3.0.0",
  tiles: [`${ORIGIN}/examples/gallery/fixtures/omt/{z}/{x}/{y}.pbf`],
  minzoom: 13,
  maxzoom: 14,
  bounds: [-74.035, 40.695, -73.985, 40.735],
  attribution: "© OpenStreetMap contributors",
};

/** Expect the docs build to have the page, with the reason when it is missing. */
function built(path: string): void {
  const file = join(DIST, path, "index.html");
  expect(existsSync(file), `docs/dist${path}index.html is missing — build the docs first (pnpm build)`).toBe(true);
}

interface Seen {
  errors: string[];
  console: string[];
  /** Every off-box URL requested, answered or not. */
  external: string[];
}

/**
 * Page errors and console errors fail the test; OpenFreeMap is answered
 * locally; anything else off the box is refused and recorded. Register a
 * test's own routes after this one: Playwright tries the newest first.
 */
async function docsGuard(page: Page): Promise<Seen> {
  const seen: Seen = { errors: [], console: [], external: [] };
  page.on("pageerror", (e) => seen.errors.push(`pageerror: ${e.message}`));
  // A failed load's console line doesn't name the URL; this does.
  page.on("response", (r) => {
    if (r.status() >= 400) seen.errors.push(`HTTP ${r.status()}: ${r.url()}`);
  });
  page.on("console", (m) => {
    seen.console.push(m.text());
    if (m.type() === "error") seen.errors.push(`console: ${m.text()}`);
  });
  await page.route("**/*", (route: Route) => {
    const url = new URL(route.request().url());
    if (/^(localhost|127\.0\.0\.1)$/.test(url.hostname) || /^(data|blob):/.test(url.protocol)) return route.continue();
    seen.external.push(url.href);
    if (url.origin === "https://tiles.openfreemap.org") {
      if (url.pathname.startsWith("/styles/")) return route.fulfill({ json: BLANK_STYLE, headers: CORS });
      if (url.pathname === "/planet") return route.fulfill({ json: OMT_TILEJSON, headers: CORS });
      if (url.pathname.startsWith("/fonts/")) {
        return route.fulfill({ status: 200, headers: { ...CORS, "content-type": "application/x-protobuf" }, body: Buffer.alloc(0) });
      }
    }
    seen.errors.push(`external request (suite must stay hermetic): ${url.href}`);
    return route.abort();
  });
  return seen;
}

/** Wait for the page's map (`sel`) to be defined and loaded. */
async function mapLoaded(page: Page, sel: string): Promise<void> {
  await page.waitForFunction((s) => typeof (document.querySelector(s) as any)?.mapReady === "function", sel, { timeout: 60_000 });
  await page.evaluate((s) => (document.querySelector(s) as any).mapReady().then(() => null), sel);
}

/** The next `idle` of the map, after a repaint. */
async function idle(page: Page, sel: string): Promise<void> {
  await page.evaluate(
    (s) =>
      new Promise<void>((resolve) => {
        const map = (document.querySelector(s) as any).getMap();
        map.once("idle", () => resolve());
        map.triggerRepaint();
      }),
    sel
  );
}

/** Where a longitude/latitude is on the page, in CSS pixels. */
function pagePoint(page: Page, sel: string, lngLat: [number, number]): Promise<{ x: number; y: number }> {
  return page.evaluate(
    ({ s, lngLat }) => {
      const el = document.querySelector(s) as any;
      const p = el.getMap().project(lngLat);
      const r = el.getMap().getCanvas().getBoundingClientRect();
      return { x: r.left + p.x, y: r.top + p.y };
    },
    { s: sel, lngLat }
  );
}

// ---------------------------------------------------------------------------
// large-geojson-worker-tiling
// ---------------------------------------------------------------------------

const NE_URL =
  "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_admin_1_states_provinces.geojson";

/**
 * A file shaped like Natural Earth's admin-1 layer (the properties the page's
 * document reads: name, admin, type_en, latitude), over the 16 MB threshold:
 * a grid of 4° cells, each a polygon of many vertices, as real boundaries are.
 */
function naturalEarthLike(): { body: string; features: number; cell: (i: number) => { center: [number, number]; name: string; admin: string } } {
  const lons = Array.from({ length: 80 }, (_, i) => -160 + i * 4);
  const lats = Array.from({ length: 30 }, (_, j) => -56 + j * 4);
  const SIDE = 80; // vertices per side
  const cells: { center: [number, number]; name: string; admin: string }[] = [];
  const features: string[] = [];
  lats.forEach((lat, j) => {
    lons.forEach((lon, i) => {
      const [w, s, e, n] = [lon + 0.2, lat + 0.2, lon + 3.8, lat + 3.8];
      const ring: string[] = [];
      for (let k = 0; k < SIDE; k++) ring.push(`[${(w + ((e - w) * k) / SIDE).toFixed(6)},${s.toFixed(6)}]`);
      for (let k = 0; k < SIDE; k++) ring.push(`[${e.toFixed(6)},${(s + ((n - s) * k) / SIDE).toFixed(6)}]`);
      for (let k = 0; k < SIDE; k++) ring.push(`[${(e - ((e - w) * k) / SIDE).toFixed(6)},${n.toFixed(6)}]`);
      for (let k = 0; k < SIDE; k++) ring.push(`[${w.toFixed(6)},${(n - ((n - s) * k) / SIDE).toFixed(6)}]`);
      ring.push(ring[0]);
      const name = `Province ${j}-${i}`;
      const admin = `Country ${j}`;
      cells.push({ center: [lon + 2, lat + 2], name, admin });
      const props = { featurecla: "Admin-1 states provinces", name, admin, type_en: "Province", latitude: lat + 2, longitude: lon + 2 };
      features.push(`{"type":"Feature","properties":${JSON.stringify(props)},"geometry":{"type":"Polygon","coordinates":[[${ring.join(",")}]]}}`);
    });
  });
  return {
    body: `{"type":"FeatureCollection","features":[\n${features.join(",\n")}\n]}`,
    features: features.length,
    cell: (i) => cells[i],
  };
}

test.describe("Draw a large GeoJSON file (gallery)", () => {
  test.describe.configure({ timeout: 180_000 });
  const PATH = "/examples/gallery/draw-a-large-geojson-file/";
  const MAP = ".livemap-wrapper ml-map";
  const file = naturalEarthLike();

  async function open(page: Page, mode?: "main"): Promise<Seen> {
    built(PATH);
    expect(Buffer.byteLength(file.body), "the stand-in file must be over the 16 MB threshold").toBeGreaterThan(16 * 1024 * 1024);
    const seen = await docsGuard(page);
    await page.route(NE_URL, (route) => {
      seen.external.push(route.request().url());
      return route.fulfill({ status: 200, headers: { ...CORS, "content-type": "text/plain; charset=utf-8" }, body: file.body });
    });
    if (mode === "main") {
      // The page's setting, before the map renders: every file on the page's thread.
      await page.addInitScript(() => {
        const define = customElements.define.bind(customElements);
        customElements.define = (name: string, ctor: CustomElementConstructor, options?: ElementDefinitionOptions) => {
          define(name, ctor, options);
          if (name === "ml-map") (ctor as any).largeGeoJSON = "main";
        };
      });
    }
    await page.setViewportSize({ width: 1100, height: 900 });
    await page.goto(PATH, { waitUntil: "domcontentloaded" });
    await page.locator(MAP).scrollIntoViewIfNeeded();
    await mapLoaded(page, MAP);
    await page.waitForFunction(
      (s) => {
        const map = (document.querySelector(s) as any).getMap();
        return map.getLayer("provinces") && map.queryRenderedFeatures({ layers: ["provinces"] }).length > 0;
      },
      MAP,
      { timeout: 120_000 }
    );
    await idle(page, MAP);
    return seen;
  }

  test("the file is tiled in a worker: a vector source on _geojsonTileLayer, classified, with hover and a popup", async ({ page }) => {
    const seen = await open(page);
    const source = await page.evaluate((s) => {
      const map = (document.querySelector(s) as any).getMap();
      const layer = map.getLayer("provinces");
      return { type: map.getSource(layer.source)?.type, sourceLayer: layer.sourceLayer };
    }, MAP);
    expect(source).toEqual({ type: "vector", sourceLayer: "_geojsonTileLayer" });

    // classify: five quantile classes, computed from the worker's column, in the legend.
    await expect(page.locator(`${MAP} .ml-map-legend .legend-label`)).toHaveCount(5);
    const fill = await page.evaluate((s) => JSON.stringify((document.querySelector(s) as any).getMap().getPaintProperty("provinces", "fill-color")), MAP);
    expect(fill).toContain('"step"');

    // Hover lights the province under the pointer.
    const cell = file.cell(15 * 80 + 40); // a cell near the middle of the grid
    const at = await pagePoint(page, MAP, cell.center);
    await page.mouse.move(at.x, at.y);
    await expect
      .poll(() =>
        page.evaluate(
          ({ s, p }) => {
            const el = document.querySelector(s) as any;
            const r = el.getMap().getCanvas().getBoundingClientRect();
            const f = el.getMap().queryRenderedFeatures([p.x - r.left, p.y - r.top], { layers: ["provinces"] })[0];
            return f ? { name: f.properties.name, hover: f.state?.hover ?? false } : null;
          },
          { s: MAP, p: at }
        )
      )
      .toEqual({ name: cell.name, hover: true });

    // A click opens the document's popup.
    await page.mouse.click(at.x, at.y);
    const popup = page.locator(`${MAP} .maplibregl-popup`);
    await expect(popup).toContainText(cell.name);
    await expect(popup).toContainText(`Province of ${cell.admin}`);

    expect(seen.external).toContain(NE_URL);
    await page.locator(".livemap-wrapper").screenshot({ path: "e2e/results/docs-large-geojson.png" });
    expect(seen.errors, `page errors:\n${seen.errors.join("\n")}`).toEqual([]);
  });

  test("with largeGeoJSON = 'main' the same page draws a geojson source", async ({ page }) => {
    const seen = await open(page, "main");
    const type = await page.evaluate((s) => {
      const map = (document.querySelector(s) as any).getMap();
      return map.getSource(map.getLayer("provinces").source)?.type;
    }, MAP);
    expect(type).toBe("geojson");
    await expect(page.locator(`${MAP} .ml-map-legend .legend-label`)).toHaveCount(5);
    expect(seen.errors, `page errors:\n${seen.errors.join("\n")}`).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// embedder-trust
// ---------------------------------------------------------------------------

const USGS_URL = "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_week.geojson";
const PLATES_URL = "https://raw.githubusercontent.com/fraxen/tectonicplates/master/GeoJSON/PB2002_boundaries.json";

/** A USGS-shaped feed: three quakes around the western Pacific. */
const QUAKES = {
  type: "FeatureCollection",
  metadata: { title: "USGS-shaped docs fixture", count: 3 },
  features: [
    { type: "Feature", id: "us1", properties: { mag: 6.1, place: "Off the east coast of Honshu, Japan", code: "7000aaa1" }, geometry: { type: "Point", coordinates: [142.4, 38.3, 20] } },
    { type: "Feature", id: "us2", properties: { mag: 5.2, place: "Banda Sea", code: "7000aaa2" }, geometry: { type: "Point", coordinates: [129.5, -6.4, 110] } },
    { type: "Feature", id: "us3", properties: { mag: 4.8, place: "Tonga", code: "7000aaa3" }, geometry: { type: "Point", coordinates: [-174.8, -18.9, 35] } },
  ],
};

test.describe("Trust a map document (gallery)", () => {
  const PATH = "/examples/gallery/trust-a-map-document/";
  const MAP = ".livemap-wrapper ml-map";

  test("trust delivers click.emit to the page's <output>, allow-html renders the !html line, allowed-origins refuses the plates", async ({ page }) => {
    built(PATH);
    const seen = await docsGuard(page);
    await page.route(USGS_URL, (route) => route.fulfill({ json: QUAKES, headers: CORS }));
    await page.setViewportSize({ width: 1100, height: 900 });
    await page.goto(PATH, { waitUntil: "domcontentloaded" });
    await page.locator(MAP).scrollIntoViewIfNeeded();
    await mapLoaded(page, MAP);
    await page.waitForFunction(
      (s) => (document.querySelector(s) as any).getMap().queryRenderedFeatures({ layers: ["quakes"] }).length === 3,
      MAP,
      { timeout: 60_000 }
    );
    await idle(page, MAP);

    // The plates' origin isn't listed: refused before any request, and named on the notice.
    await expect(page.locator(`${MAP} .ml-map-notice`)).toContainText(PLATES_URL);
    // The refusal is also a map error on the console, by design; nothing else may be.
    const refusal = (line: string) => line.startsWith("console: [maplibre-yaml] map error: OriginRefused:") && line.includes(PLATES_URL);
    expect(seen.errors.some(refusal)).toBe(true);
    expect(seen.external.filter((u) => u.startsWith("https://raw.githubusercontent.com/"))).toEqual([]);

    const log = page.locator("[data-emit-log]");
    await expect(log).toHaveText("Click an earthquake");
    const lines = log.locator("div");
    const clickQuake = async () => {
      // The Banda Sea quake: clear of the notice the refused plates put across the top.
      const at = await pagePoint(page, MAP, [129.5, -6.4]);
      await page.mouse.click(at.x, at.y);
    };

    // Trusted: one click, one ml-map:emit line with the payload; the popup renders !html as markup.
    await clickQuake();
    await expect(lines).toHaveCount(1);
    await expect(lines.first()).toHaveText('1. select-quake {"code":"7000aaa2","place":"Banda Sea","mag":5.2}');
    const popup = page.locator(`${MAP} .maplibregl-popup`);
    await expect(popup).toContainText("Banda Sea");
    await expect(popup.locator("em")).toHaveText("Raw HTML");
    await expect(popup.locator("code")).toHaveText("allow-html");

    // "Remove trust": the map rebuilds untrusted; a click opens the popup but logs nothing.
    await page.locator("[data-trust-toggle]").click();
    await expect(page.locator(MAP)).not.toHaveAttribute("trust", "");
    await expect(page.locator("[data-trust-toggle]")).toHaveText("Restore trust");
    await mapLoaded(page, MAP);
    await page.waitForFunction(
      (s) => (document.querySelector(s) as any).getMap().queryRenderedFeatures({ layers: ["quakes"] }).length === 3,
      MAP,
      { timeout: 60_000 }
    );
    await clickQuake();
    await expect(page.locator(`${MAP} .maplibregl-popup`)).toContainText("Banda Sea");
    await page.waitForTimeout(500);
    await expect(lines).toHaveCount(1);

    // "Restore trust": the next click logs again.
    await page.locator("[data-trust-toggle]").click();
    await mapLoaded(page, MAP);
    await page.waitForFunction(
      (s) => (document.querySelector(s) as any).getMap().queryRenderedFeatures({ layers: ["quakes"] }).length === 3,
      MAP,
      { timeout: 60_000 }
    );
    await clickQuake();
    await expect(lines).toHaveCount(2);
    await expect(lines.nth(1)).toContainText("2. select-quake");

    expect(seen.external.filter((u) => u.startsWith("https://raw.githubusercontent.com/"))).toEqual([]);
    const errors = seen.errors.filter((line) => !refusal(line));
    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// protomaps-key
// ---------------------------------------------------------------------------

test.describe("Keep the key out of the YAML (basemap guide, #page-key)", () => {
  const PATH = "/guides/host-your-own-basemap/";
  const MAP = 'ml-map[src="/configs/protomaps-page-key-demo.yaml"]';
  const FAKE_KEY = "docs-fake-page-key-0123";

  async function open(page: Page, key?: string): Promise<{ seen: Seen; keys: HostedKeys }> {
    built(PATH);
    const seen = await docsGuard(page);
    const keys: HostedKeys = { tilejson: [], tiles: [] };
    await routeProtomapsHosted(page, keys);
    if (key) {
      // A build with PUBLIC_PROTOMAPS_KEY set writes the attribute on this
      // map's element; the page is served as that build would serve it.
      await page.route(`${ORIGIN}${PATH}`, async (route) => {
        const response = await route.fetch();
        const html = (await response.text()).replace(
          '<ml-map src="/configs/protomaps-page-key-demo.yaml"',
          `<ml-map src="/configs/protomaps-page-key-demo.yaml" protomaps-key="${key}"`
        );
        expect(html).toContain(`protomaps-key="${key}"`);
        return route.fulfill({ response, body: html });
      });
    }
    await page.goto(PATH, { waitUntil: "domcontentloaded" });
    await page.locator(MAP).scrollIntoViewIfNeeded();
    await mapLoaded(page, MAP);
    return { seen, keys };
  }

  const basemapUrl = (page: Page) =>
    page.evaluate((s) => (document.querySelector(s) as any).getMap().getStyle().sources.protomaps?.url ?? null, MAP);

  test("with no key in the build: a plain background and the keyless notice", async ({ page }) => {
    const { seen, keys } = await open(page);
    await expect(page.locator(MAP)).not.toHaveAttribute("protomaps-key", /.*/);
    // LiveMap's trust switches default off: no map on the guide carries one.
    await expect(page.locator("ml-map[trust], ml-map[allow-html], ml-map[allowed-origins]")).toHaveCount(0);
    const notice = page.locator(`${MAP} .ml-map-notice`);
    await expect(notice).toContainText("neither key: nor pmtiles:");
    await expect(notice).toContainText("protomaps-key");
    expect(await basemapUrl(page)).toBeNull();
    expect(keys.tilejson).toEqual([]);
    expect(seen.errors, `page errors:\n${seen.errors.join("\n")}`).toEqual([]);
  });

  test("with the page's key: hosted tiles draw, and the key is in no notice and no console line", async ({ page }) => {
    const { seen, keys } = await open(page, FAKE_KEY);
    expect(await basemapUrl(page)).toBe(`https://api.protomaps.com/tiles/v4.json?key=${FAKE_KEY}`);
    await expect
      .poll(
        () =>
          page.evaluate((s) => {
            const map = (document.querySelector(s) as any).getMap();
            const layers = ["earth", "roads_minor", "roads_other"].filter((l) => map.getLayer(l));
            return map.queryRenderedFeatures(undefined, { layers }).length;
          }, MAP),
        { timeout: 45_000 }
      )
      .toBeGreaterThan(0);
    expect(keys.tilejson).toContain(FAKE_KEY);
    expect(keys.tiles.length).toBeGreaterThan(0);
    expect(keys.tiles.every((k) => k === FAKE_KEY)).toBe(true);
    await expect(page.locator(`${MAP} .ml-map-notice`)).toHaveCount(0);
    const notices = await page.locator(".ml-map-notice").allTextContents();
    expect(notices.filter((t) => t.includes(FAKE_KEY))).toEqual([]);
    expect(seen.console.filter((line) => line.includes(FAKE_KEY))).toEqual([]);
    await page.locator(MAP).screenshot({ path: "e2e/results/docs-protomaps-page-key.png" });
    expect(seen.errors, `page errors:\n${seen.errors.join("\n")}`).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// story-set-global-state
// ---------------------------------------------------------------------------

test.describe("Set the map's state from a story (gallery)", () => {
  test.describe.configure({ timeout: 150_000 });
  const PATH = "/examples/gallery/set-state-from-a-story/";
  const MAP = ".scrollytelling-container ml-map";
  test.use({ reducedMotion: "reduce" });

  async function goToChapter(page: Page, id: string): Promise<void> {
    await page.evaluate((chapterId) => {
      document.querySelector(`.scrolly-chapter[data-chapter-id="${chapterId}"]`)!.scrollIntoView({ block: "center" });
    }, id);
    await expect(page.locator(".scrollytelling-container")).toHaveAttribute("data-active-chapter", id);
  }

  const state = (page: Page) => page.evaluate((s) => (document.querySelector(s) as any).getState(), MAP);
  const light = (page: Page) => page.evaluate((s) => JSON.stringify((document.querySelector(s) as any).getMap().getLight()), MAP);

  /** The map's canvas, decoded, after the map has drawn its current state. */
  async function frame(page: Page): Promise<PNG> {
    await page.waitForFunction(
      (s) => {
        const map = (document.querySelector(s) as any).getMap();
        return map.loaded() && map.areTilesLoaded() && !map.isMoving();
      },
      MAP,
      { timeout: 60_000 }
    );
    await idle(page, MAP);
    // The map's pixels only: the chapter cards scroll over it and the panel sits on it.
    const hide = ".scrolly-chapters, .ml-map-params, .maplibregl-control-container { visibility: hidden !important; }";
    return PNG.sync.read(await page.locator(`${MAP} canvas.maplibregl-canvas`).screenshot({ style: hide }));
  }

  /** Pixels in the towers' red (#e63946, lit or shaded). */
  function red(png: PNG): number {
    let n = 0;
    for (let i = 0; i < png.data.length; i += 4) {
      const [r, g, b] = [png.data[i], png.data[i + 1], png.data[i + 2]];
      if (r > 120 && r > g + 70 && r > b + 50) n++;
    }
    return n;
  }

  function differing(a: PNG, b: PNG): number {
    let n = 0;
    for (let i = 0; i < a.data.length; i += 4) {
      if (Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]) > 24) n++;
    }
    return n;
  }

  test("a chapter's setGlobalStateProperty moves the sun and picks out the towers; leaving it puts each back", async ({ page }) => {
    // The towers' colour reads ["global-state", ...]: a vendor without it draws no buildings layer at all.
    test.skip(!meetsVersion(VENDOR_VERSION, STATE_RUNTIME_FLOOR), `global-state needs maplibre-gl >= ${STATE_RUNTIME_FLOOR} (vendor is ${VENDOR_VERSION})`);
    built(PATH);
    const seen = await docsGuard(page);
    await page.setViewportSize({ width: 1100, height: 900 });
    await page.goto(PATH, { waitUntil: "domcontentloaded" });
    await expect(page.locator(".scrolly-chapter")).toHaveCount(4);
    await mapLoaded(page, MAP);
    await goToChapter(page, "morning");
    await page.waitForFunction(
      (s) => (document.querySelector(s) as any).getMap().queryRenderedFeatures({ layers: ["buildings"] }).length > 0,
      MAP,
      { timeout: 60_000 }
    );
    expect(await state(page)).toEqual({ hour: "09:00", towers: false });
    const morning = await frame(page);
    const morningLight = await light(page);
    const before = red(morning);
    expect(before, "no tower is red before its chapter").toBeLessThan(200);

    // Evening: hour 17:00 — the sun relights the buildings; the panel follows.
    await goToChapter(page, "evening");
    await expect.poll(() => state(page)).toEqual({ hour: "17:00", towers: false });
    const evening = await frame(page);
    expect(await light(page)).not.toEqual(morningLight);
    expect(differing(morning, evening), "the evening sun lights the buildings differently").toBeGreaterThan(2000);
    await expect(page.locator(`${MAP} .ml-map-params select option:checked`)).toHaveText("17:00");

    // The towers chapter: leaving evening put hour back; towers is true and the tall buildings are red.
    await goToChapter(page, "towers");
    await expect.poll(() => state(page)).toEqual({ hour: "09:00", towers: true });
    const towers = await frame(page);
    expect(red(towers) - before, "the towers of 150 m or more turn red").toBeGreaterThan(500);
    await expect(page.locator(`${MAP} .ml-map-params select option:checked`)).toHaveText("09:00");
    await expect(page.locator(`${MAP} .ml-map-params input[type="checkbox"]`).first()).toBeChecked();
    expect(differing(morning, towers)).toBeGreaterThan(500);

    // Past it: both back at their defaults, and the map looks as it did in the morning.
    await goToChapter(page, "after");
    await expect.poll(() => state(page)).toEqual({ hour: "09:00", towers: false });
    const after = await frame(page);
    expect(Math.abs(red(after) - before)).toBeLessThan(50);
    expect(await light(page), "leaving the chapters restores the morning sun").toEqual(morningLight);

    // Scrolling back up into the towers chapter sets it again.
    await goToChapter(page, "towers");
    await expect.poll(() => state(page)).toEqual({ hour: "09:00", towers: true });
    await page.locator(".scrolly-map-container").screenshot({ path: "e2e/results/docs-story-state.png" });
    expect(seen.errors, `page errors:\n${seen.errors.join("\n")}`).toEqual([]);
  });
});
