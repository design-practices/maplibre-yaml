/**
 * The 3D Tiles docs (ml-3mwb.7.17 PR D, plan 2026-12-29-001 U8) — the BUILT
 * docs pages a reader opens, which are also the demos:
 *
 *  - /guides/3d-tiles/: PLATEAU's Shinjuku buildings on positron with a line
 *    and an extrusion of the document's own (depth), the built-in `blueprint`
 *    effect on the mesh, and the mesh on the globe; each map mounted only
 *    while it is near the screen (LiveMap `lazy`);
 *  - /guides/google-photorealistic-3d-tiles/: the Google map, keyed by the
 *    page's `google-maps-key` (PUBLIC_GOOGLE_MAPS_KEY at build time), and
 *    the keyless notice a build without the variable shows;
 *  - /examples/gallery/add-3d-tiles-using-threejs/: the MapLibre example as
 *    a document — the mesh, floating extrusions and lines, on the globe.
 *
 * @remarks
 * Hermetic, as e2e/docs-core-examples.spec.ts: e2e/server.mjs mounts these
 * pages from docs/dist (`pnpm build` first), and the docs build bundles
 * @maplibre-yaml/3d-tiles, three and 3d-tiles-renderer from the workspace.
 * Every off-box URL the documents name is answered here: PLATEAU's tileset
 * by the committed fixture (e2e/fixtures/3d-tiles: three orange towers at
 * Shinjuku; the 40x towers for the globe), OpenFreeMap's styles by a blank
 * style with an `openmaptiles` source (the fallbacks name it), its planet
 * TileJSON by the Lower Manhattan fixture, and tile.googleapis.com by the
 * Google stand-in (e2e/fixtures/3d-tiles/google, as e2e/3d-tiles.spec.ts).
 * Any other off-box request fails the test.
 *
 * The maplibre-gl that runs is the one the docs build bundled (the CI matrix
 * overrides it). From 5.24 the mesh draws; below it (the 4.7.1 leg) the
 * guide's first map draws its fallback with the floor notice, and the rest
 * skips with the reason.
 */
import { test, expect, type Page, type Route } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";

const ROOT = join(__dirname, "..");
const DIST = join(ROOT, "docs", "dist");
const FIXTURE = join(__dirname, "fixtures", "3d-tiles");
const PORT = Number(process.env.VERIFY_PORT ?? 4174);
const ORIGIN = `http://localhost:${PORT}`;
const CORS = { "access-control-allow-origin": "*" };

/** The maplibre-gl the docs build bundled (the CI matrix overrides it). */
const VERSION: string = JSON.parse(readFileSync(join(ROOT, "docs/node_modules/maplibre-gl/package.json"), "utf8")).version;
const [MAJOR, MINOR] = VERSION.split(".").map(Number) as [number, number];
const DRAWS = MAJOR > 5 || (MAJOR === 5 && MINOR >= 24);
const BELOW_FLOOR = `the docs build bundles maplibre-gl ${VERSION}, below the 3D Tiles floor (5.24.0): the meshes draw their fallback there (the floor test below asserts it)`;

const PLATEAU_DIR =
  "https://assets.cms.plateau.reearth.io/assets/60/2ddca9-285f-422c-b8e6-70661dfc6d49/13104_shinjuku-ku_pref_2025_citygml_1_op_bldg_3dtiles_13104_shinjuku-ku_lod2_no_texture/";
const KEY = "AIza_docs_e2e_google_key";

const GUIDE = "/guides/3d-tiles/";
const GOOGLE = "/guides/google-photorealistic-3d-tiles/";
const GALLERY = "/examples/gallery/add-3d-tiles-using-threejs/";
const lazyMap = (src: string) => `[data-livemap-lazy="${src}"] ml-map`;
const MAIN = lazyMap("/configs/3d-tiles/shinjuku.yaml");
const EFFECT = lazyMap("/configs/3d-tiles/effect.yaml");
const GLOBE = lazyMap("/configs/3d-tiles/globe.yaml");
const GOOGLE_MAP = 'ml-map[src="/configs/3d-tiles/google.yaml"]';
const GALLERY_MAP = 'ml-map[src="/configs/gallery/add-3d-tiles-using-threejs.yaml"]';

/** OpenFreeMap's styles: a background and the `openmaptiles` source the fallbacks extrude. */
const BLANK_STYLE = {
  version: 8,
  name: "hermetic-blank",
  sources: { openmaptiles: { type: "vector", url: "https://tiles.openfreemap.org/planet" } },
  layers: [{ id: "background", type: "background", paint: { "background-color": "#dfe7ec" } }],
};
const OMT_TILEJSON = {
  tilejson: "3.0.0",
  tiles: [`${ORIGIN}/examples/gallery/fixtures/omt/{z}/{x}/{y}.pbf`],
  minzoom: 13,
  maxzoom: 14,
  bounds: [-74.035, 40.695, -73.985, 40.735],
  attribution: "© OpenStreetMap contributors",
};

type Rgb = [number, number, number];
// The fixture's orange towers (lit), the document's red column, blueprint's blue.
const ORANGE = ([r, g, b]: Rgb) => r > 150 && g > 70 && g < 200 && b < 140 && r - b > 70;
const RED = ([r, g, b]: Rgb) => r > 170 && g < 70 && b < 100;
const BLUEPRINT = ([r, g, b]: Rgb) => b > 110 && b - r > 60 && g < 170;

interface Seen {
  errors: string[];
  console: string[];
  plateau: string[];
  google: Array<{ path: string; key: string | null }>;
}

function built(path: string): void {
  const file = join(DIST, path, "index.html");
  expect(existsSync(file), `docs/dist${path}index.html is missing — build the docs first (pnpm build)`).toBe(true);
}

/**
 * Page and console errors fail the test; OpenFreeMap, PLATEAU (the fixture,
 * `tileset` naming which root) and Google (the stand-in) are answered here;
 * anything else off the box is refused and recorded.
 */
async function docsGuard(page: Page, tileset = "tileset.json"): Promise<Seen> {
  const seen: Seen = { errors: [], console: [], plateau: [], google: [] };
  page.on("pageerror", (e) => seen.errors.push(`pageerror: ${e.message}`));
  page.on("response", (r) => {
    if (r.status() >= 400) seen.errors.push(`HTTP ${r.status()}: ${r.url()}`);
  });
  page.on("console", (m) => {
    seen.console.push(m.text());
    if (m.type() === "error") seen.errors.push(`console: ${m.text()}`);
  });
  await page.route("**/*", async (route: Route) => {
    const url = new URL(route.request().url());
    if (/^(localhost|127\.0\.0\.1)$/.test(url.hostname) || /^(data|blob):/.test(url.protocol)) return route.continue();
    if (url.origin === "https://tiles.openfreemap.org") {
      if (url.pathname.startsWith("/styles/")) return route.fulfill({ json: BLANK_STYLE, headers: CORS });
      if (url.pathname === "/planet") return route.fulfill({ json: OMT_TILEJSON, headers: CORS });
      if (url.pathname.startsWith("/fonts/")) {
        return route.fulfill({ status: 200, headers: { ...CORS, "content-type": "application/x-protobuf" }, body: Buffer.alloc(0) });
      }
    }
    if (url.href.startsWith(PLATEAU_DIR)) {
      seen.plateau.push(url.href);
      const name = url.pathname.split("/").pop()!;
      const file = name === "tileset.json" ? tileset : name;
      if (!/^[\w.-]+\.(json|glb)$/.test(file) || !existsSync(join(FIXTURE, file))) return route.fulfill({ status: 404, body: "not found", headers: CORS });
      return route.fulfill({
        status: 200,
        body: readFileSync(join(FIXTURE, file)),
        contentType: file.endsWith(".json") ? "application/json" : "model/gltf-binary",
        headers: CORS,
      });
    }
    if (url.origin === "https://tile.googleapis.com") {
      seen.google.push({ path: url.pathname, key: url.searchParams.get("key") });
      const file = url.pathname === "/v1/3dtiles/root.json" ? "root.json" : /\/files\/([\w-]+\.(?:glb|json))$/.exec(url.pathname)?.[1];
      if (!file) return route.fulfill({ status: 404, body: "not found", headers: CORS });
      // Google's fine tiles arrive after its coarse ones (ml-d0gv: the coarse tile then must not ground the mesh).
      if (/^[ab]\.glb$/.test(file)) await new Promise((r) => setTimeout(r, 1000));
      return route.fulfill({
        status: 200,
        body: readFileSync(join(FIXTURE, "google", file)),
        contentType: file.endsWith(".json") ? "application/json" : "model/gltf-binary",
        headers: CORS,
      });
    }
    seen.errors.push(`external request (suite must stay hermetic): ${url.href}`);
    return route.abort();
  });
  return seen;
}

/** Scroll a lazy map's wrapper into view, then wait for its map to load. */
async function showLazy(page: Page, sel: string): Promise<void> {
  const wrapper = sel.replace(/ ml-map$/, "");
  await page.locator(wrapper).scrollIntoViewIfNeeded();
  await mapLoaded(page, sel);
}

async function mapLoaded(page: Page, sel: string): Promise<void> {
  await page.waitForFunction((s) => typeof (document.querySelector(s) as any)?.mapReady === "function", sel, { timeout: 60_000 });
  await page.evaluate((s) => (document.querySelector(s) as any).mapReady().then(() => null), sel);
}

/** The 3D Tiles custom layer's stats once `min` tiles show. */
async function meshDrawn(page: Page, sel: string, id: string, min = 1): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(
          ([s, i]) => (document.querySelector(s) as any)?.getMap?.()?.getLayer(i)?.implementation?.stats?.()?.tilesVisible ?? 0,
          [sel, id] as const
        ),
      { timeout: 45_000 }
    )
    .toBeGreaterThanOrEqual(min);
}

/** One more frame after the map goes idle. */
async function settle(page: Page, sel: string): Promise<void> {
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

/** Pixels of one map's canvas matching `pred` (notices hidden: they are not the map). */
async function count(page: Page, sel: string, pred: (rgb: Rgb) => boolean): Promise<number> {
  await settle(page, sel);
  const png = PNG.sync.read(await page.locator(`${sel} canvas.maplibregl-canvas`).screenshot({ style: ".ml-map-notice { visibility: hidden !important; }" }));
  let n = 0;
  for (let i = 0; i < png.data.length; i += 4) if (pred([png.data[i]!, png.data[i + 1]!, png.data[i + 2]!])) n++;
  return n;
}

/** Every layer on the map, in order, as `id:type` (custom layers too, which getStyle() leaves out). */
const layerTypes = (page: Page, sel: string): Promise<string[]> =>
  page.evaluate((s) => {
    const map = (document.querySelector(s) as any).getMap();
    return (map.getLayersOrder() as string[]).map((id) => `${id}:${map.getLayer(id).type}`);
  }, sel);

/** The notices a map logs as console errors by design (each is asserted on the map too). */
const expected = (errors: string[], words: string) => errors.filter((e) => !e.includes(words));

const attribution = (page: Page, sel: string) => page.locator(`${sel} .maplibregl-ctrl-attrib`);

test.use({ viewport: { width: 1000, height: 700 } });

test.describe("3D Tiles guide (/guides/3d-tiles/)", () => {
  test.describe.configure({ timeout: 120_000 });

  test("below the floor: the first map draws its fallback with the floor notice", async ({ page }) => {
    test.skip(DRAWS, `the docs build bundles maplibre-gl ${VERSION}, which draws the mesh (the tests below)`);
    built(GUIDE);
    const seen = await docsGuard(page);
    await page.goto(GUIDE, { waitUntil: "domcontentloaded" });
    await showLazy(page, MAIN);
    await expect(page.locator(`${MAIN} .ml-map-notice`)).toContainText('The 3d-tiles layer "shinjuku" is not drawn: it needs maplibre-gl 5.24.0 or later');
    expect(await page.evaluate((s) => (document.querySelector(s) as any).getMap().getLayer("shinjuku")?.type, MAIN)).toBe("fill-extrusion");
    expect(seen.plateau).toEqual([]);
    const errors = expected(seen.errors, "it needs maplibre-gl 5.24.0 or later");
    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });

  test("the first map: the mesh draws under the basemap and the document's line, an extrusion shares its depth, PLATEAU's credit shows; the maps below wait until they are near", async ({ page }) => {
    test.skip(!DRAWS, BELOW_FLOOR);
    built(GUIDE);
    const seen = await docsGuard(page);
    await page.goto(GUIDE, { waitUntil: "domcontentloaded" });
    // Lazy: nothing is mounted until the reader comes near it; the globe map is far below.
    await expect(page.locator(GLOBE)).toHaveCount(0);
    await showLazy(page, MAIN);
    await meshDrawn(page, MAIN, "shinjuku");
    const layers = await layerTypes(page, MAIN);
    expect(layers).toEqual(expect.arrayContaining(["shinjuku:custom", "column:fill-extrusion", "walk:line"]));
    expect(layers.indexOf("shinjuku:custom")).toBeLessThan(layers.indexOf("walk:line"));
    expect(await count(page, MAIN, ORANGE)).toBeGreaterThan(1500);
    expect(await count(page, MAIN, RED)).toBeGreaterThan(300);
    await expect(attribution(page, MAIN)).toContainText("出典：国土交通省 PLATEAU");
    await expect(page.locator(`${MAIN} .ml-map-notice`)).toHaveCount(0);
    expect(seen.plateau.some((u) => u.endsWith("/tileset.json"))).toBe(true);
    expect(seen.google).toEqual([]);
    await page.locator(MAIN).screenshot({ path: "e2e/results/docs-3d-tiles-guide.png" });
    expect(seen.errors, `page errors:\n${seen.errors.join("\n")}`).toEqual([]);
  });

  test("an effect on the mesh: blueprint shades the towers where the static mesh is orange", async ({ page }) => {
    test.skip(!DRAWS, BELOW_FLOOR);
    built(GUIDE);
    const seen = await docsGuard(page);
    await page.goto(GUIDE, { waitUntil: "domcontentloaded" });
    await showLazy(page, EFFECT);
    await meshDrawn(page, EFFECT, "shinjuku");
    await expect
      .poll(() => page.evaluate((s) => (document.querySelector(s) as any).getMap().getLayer("shinjuku").implementation.currentEffect?.() != null, EFFECT), { timeout: 30_000 })
      .toBe(true);
    await expect.poll(() => count(page, EFFECT, BLUEPRINT), { timeout: 30_000 }).toBeGreaterThan(1500);
    expect(await count(page, EFFECT, ORANGE)).toBeLessThan(300);
    await expect(page.locator(`${EFFECT} .ml-map-notice`)).toHaveCount(0);
    await page.locator(EFFECT).screenshot({ path: "e2e/results/docs-3d-tiles-effect.png" });
    expect(seen.errors, `page errors:\n${seen.errors.join("\n")}`).toEqual([]);
  });

  test("on the globe: the (40x) towers draw on the sphere; the first map was released when it scrolled away", async ({ page }) => {
    test.skip(!DRAWS, BELOW_FLOOR);
    built(GUIDE);
    const seen = await docsGuard(page, "tileset-large.json");
    await page.goto(GUIDE, { waitUntil: "domcontentloaded" });
    await showLazy(page, MAIN);
    await showLazy(page, GLOBE);
    await meshDrawn(page, GLOBE, "shinjuku");
    expect(await page.evaluate((s) => (document.querySelector(s) as any).getMap().getProjection?.()?.type, GLOBE)).toBe("globe");
    expect(await count(page, GLOBE, ORANGE)).toBeGreaterThan(300);
    await expect(page.locator(MAIN)).toHaveCount(0);
    await expect(page.locator(`${GLOBE} .ml-map-notice`)).toHaveCount(0);
    expect(seen.errors, `page errors:\n${seen.errors.join("\n")}`).toEqual([]);
  });
});

test.describe("Google Photorealistic 3D Tiles (/guides/google-photorealistic-3d-tiles/)", () => {
  test.describe.configure({ timeout: 120_000 });

  async function open(page: Page, key?: string): Promise<Seen> {
    built(GOOGLE);
    const seen = await docsGuard(page);
    if (key) {
      // A build with PUBLIC_GOOGLE_MAPS_KEY set writes the attribute on this
      // map's element; the page is served as that build would serve it.
      await page.route(`${ORIGIN}${GOOGLE}`, async (route) => {
        const response = await route.fetch();
        const html = (await response.text()).replace(
          '<ml-map src="/configs/3d-tiles/google.yaml"',
          `<ml-map src="/configs/3d-tiles/google.yaml" google-maps-key="${key}"`
        );
        expect(html).toContain(`google-maps-key="${key}"`);
        return route.fulfill({ response, body: html });
      });
    }
    await page.goto(GOOGLE, { waitUntil: "domcontentloaded" });
    await page.locator(GOOGLE_MAP).scrollIntoViewIfNeeded();
    await mapLoaded(page, GOOGLE_MAP);
    return seen;
  }

  test("with no key in the build: the keyless notice, nothing asked of Google, no Google block", async ({ page }) => {
    test.skip(!DRAWS, BELOW_FLOOR);
    const seen = await open(page);
    await expect(page.locator(GOOGLE_MAP)).not.toHaveAttribute("google-maps-key", /.*/);
    const notice = page.locator(`${GOOGLE_MAP} .ml-map-notice`);
    await expect(notice).toContainText('The 3d-tiles layer "photoreal" is not drawn: its provider: google source has no key');
    await expect(notice).toContainText("google-maps-key");
    await page.waitForTimeout(500);
    expect(seen.google).toEqual([]);
    await expect(page.locator(`${GOOGLE_MAP} .ml-map-google-attribution`)).toHaveCount(0);
    // The document's own line still draws on the background.
    expect(await page.evaluate((s) => !!(document.querySelector(s) as any).getMap().getLayer("walk"), GOOGLE_MAP)).toBe(true);
    const errors = expected(seen.errors, "its provider: google source has no key");
    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });

  test("with the page's key: the mesh draws, the key on every request to Google and in no notice or console line, the Google block shows the sorted credits", async ({ page }) => {
    test.skip(!DRAWS, BELOW_FLOOR);
    const seen = await open(page, KEY);
    await meshDrawn(page, GOOGLE_MAP, "photoreal", 2);
    expect(seen.google[0]!.path).toBe("/v1/3dtiles/root.json");
    expect(seen.google.every((r) => r.key === KEY)).toBe(true);
    const block = page.locator(`${GOOGLE_MAP} .ml-map-chrome-bottom-left .ml-map-google-attribution`);
    await expect(block).toBeVisible();
    await expect(block).toContainText("Google Maps");
    await expect(block.locator(".ml-map-google-attribution-credits")).toHaveText("Google; Data SIO, NOAA");
    // The mesh stays (ml-d0gv: it flashed, then was gone), grounded on its fine tiles.
    for (let i = 0; i < 3; i++) {
      expect(await count(page, GOOGLE_MAP, ORANGE), `orange pixels at sample ${i}`).toBeGreaterThan(1500);
      await page.waitForTimeout(1000);
    }
    const stats = await page.evaluate((s) => (document.querySelector(s) as any).getMap().getLayer("photoreal").implementation.stats(), GOOGLE_MAP);
    expect(stats.groundFrom).toBe("raycast");
    expect(stats.ground).toBeCloseTo(41, 0);
    // Google is the basemap: the style draws a background, our line and the mesh, nothing else.
    const types = (await layerTypes(page, GOOGLE_MAP)).map((l) => l.slice(l.lastIndexOf(":") + 1));
    expect(types.filter((t) => !["background", "line", "custom", "fill"].includes(t))).toEqual([]);
    await expect(page.locator(`${GOOGLE_MAP} .ml-map-notice`)).toHaveCount(0);
    expect((await page.locator(".ml-map-notice").allTextContents()).filter((t) => t.includes(KEY))).toEqual([]);
    expect(seen.console.filter((line) => line.includes(KEY))).toEqual([]);
    await page.locator(GOOGLE_MAP).screenshot({ path: "e2e/results/docs-3d-tiles-google.png" });
    expect(seen.errors, `page errors:\n${seen.errors.join("\n")}`).toEqual([]);
  });
});

test.describe("Add 3D Tiles, 3D objects and models using three.js (gallery)", () => {
  test.describe.configure({ timeout: 120_000 });

  test("the mesh, the floating extrusions and the lines draw on a globe map; PLATEAU's credit shows", async ({ page }) => {
    test.skip(!DRAWS, BELOW_FLOOR);
    built(GALLERY);
    const seen = await docsGuard(page);
    await page.goto(GALLERY, { waitUntil: "domcontentloaded" });
    await page.locator(GALLERY_MAP).scrollIntoViewIfNeeded();
    await mapLoaded(page, GALLERY_MAP);
    await meshDrawn(page, GALLERY_MAP, "shinjuku");
    const layers = await layerTypes(page, GALLERY_MAP);
    expect(layers).toEqual(expect.arrayContaining(["shinjuku:custom", "objects:fill-extrusion", "roads-outline:line", "roads-fill:line"]));
    expect(await page.evaluate((s) => (document.querySelector(s) as any).getMap().getProjection?.()?.type, GALLERY_MAP)).toBe("globe");
    expect(await count(page, GALLERY_MAP, ORANGE)).toBeGreaterThan(1500);
    // The floating blocks (red, green, blue, yellow, magenta): pure colours the basemap and mesh don't have.
    const pure = ([r, g, b]: Rgb) => (r > 180 && g < 60 && b < 60) || (g > 180 && r < 60 && b < 60) || (b > 180 && r < 60 && g < 60) || (r > 180 && g > 180 && b < 60) || (r > 180 && b > 180 && g < 60);
    expect(await count(page, GALLERY_MAP, pure)).toBeGreaterThan(100);
    await expect(attribution(page, GALLERY_MAP)).toContainText("出典：国土交通省 PLATEAU");
    await expect(page.locator(`${GALLERY_MAP} .ml-map-notice`)).toHaveCount(0);
    await page.locator(GALLERY_MAP).screenshot({ path: "e2e/results/docs-3d-tiles-gallery.png" });
    expect(seen.errors, `page errors:\n${seen.errors.join("\n")}`).toEqual([]);
  });
});
