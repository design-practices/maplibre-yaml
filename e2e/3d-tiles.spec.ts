/**
 * @maplibre-yaml/3d-tiles (ml-3mwb.7.17 PR B, plan 2026-12-29-001 U4, U5,
 * U7) — on examples/verification/3d-tiles/package.html, which is the demo.
 *
 * @remarks
 * The package draws `3d-tiles` layers from YAML documents in `<ml-map>`:
 *
 * - **Mercator:** the committed fixture tileset (three orange towers) draws
 *   its mesh in MapLibre's context, its `attribution:` in MapLibre's control.
 * - **Depth:** a red `fill-extrusion` ordered before the tiles but standing in
 *   front of the tallest tower stays whole, and a blue one ordered after
 *   them but standing behind it is hidden: one depth buffer, both ways.
 * - **Paint and visibility:** `3d-tiles-opacity`, `3d-tiles-color`,
 *   `visible: false` and MapLibre's visibility setter (what core's toggles call).
 * - **Ground:** `ground: auto` draws a tileset's lowest bound at MapLibre's 0
 *   (the anchor's screen point within a pixel of `map.project`); a number is
 *   taken as given.
 * - **Globe:** on the sphere variant the mesh draws and projects within a
 *   pixel or two of `map.project`.
 * - **A late host:** the package imported after the map is ready swaps the
 *   `fallback:` for the mesh and takes the "not drawn" line off the notice.
 * - **Google** (a stand-in for tile.googleapis.com, mirroring
 *   e2e/protomaps-hosted.ts): the key on every request to Google and in no
 *   notice or console line, the session carried on, the tiles' credits in the
 *   Google block sorted by occurrence, `ground: auto` from a raycast, no
 *   basemap; a drawing basemap refused with nothing asked of Google.
 * - **Effects on the mesh** (PR C, U6): an `effect:` on the layer shades the
 *   mesh through @maplibre-yaml/effects' `tiles` backend — pixels only the
 *   effect draws, where the static mesh is orange; detached, the orange is
 *   back. The mesh's normals, or (a tileset without them, as Google's)
 *   faceted ones that read the same; `i.feature` from a property
 *   (`gml_id`), the same whichever way the tileset numbers its features;
 *   the globe; a late package moves the effect from the fallback to the mesh.
 * - **The spike page** (index.html) still draws through the same vendored
 *   peers, and its effect prototype still shades (PR C builds on it).
 *
 * Hermetic: three and 3d-tiles-renderer come from /vendor/ (e2e/server.mjs,
 * the versions packages/3d-tiles pins), the tilesets from
 * e2e/fixtures/3d-tiles, the basemap is the suite's local style; any other
 * off-origin request fails the test. Below maplibre-gl 5.24 (the 4.7.1 leg)
 * the package declares absence and core draws the fallback:
 * e2e/3d-tiles-core.spec.ts covers that there, so this file skips.
 */
import { test, expect, type Page, type Route } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { guard } from "./null-earth-page";

const MAPLIBRE_DIR = process.env.VERIFY_MAPLIBRE_DIR ?? join(process.cwd(), "node_modules/maplibre-gl");
const VERSION: string = JSON.parse(readFileSync(join(MAPLIBRE_DIR, "package.json"), "utf8")).version;
const [MAJOR, MINOR] = VERSION.split(".").map(Number) as [number, number];
const DRAWS = MAJOR > 5 || (MAJOR === 5 && MINOR >= 24);

const BELOW_FLOOR = `maplibre-gl ${VERSION} is below the 3D Tiles floor (5.24.0): the package declares absence there (the floor test below), and e2e/3d-tiles-core.spec.ts asserts the fallback and its notice without it`;
test.use({ viewport: { width: 1000, height: 700 } });

const PAGE = "/examples/verification/3d-tiles/package.html";
const FIXTURE = join(__dirname, "fixtures", "3d-tiles");
const LNG = 139.6917;
const LAT = 35.6895;
const KEY = "AIza_e2e_google_key";

type Stats = Record<string, any>;
type Rgb = [number, number, number];

async function open(page: Page, query: string): Promise<string[]> {
  const errors = await guard(page);
  await page.goto(`${PAGE}?hud=0&${query}`);
  await page.waitForFunction(() => !!(window as any).__tilesPkg?.ready);
  await page.evaluate(() => (window as any).__tilesPkg.ready);
  return errors;
}

/** The custom layer's stats once its tiles show (`null` until the scene is built). */
async function drawn(page: Page, id: string, min = 1): Promise<Stats> {
  await expect
    .poll(() => page.evaluate((i) => (window as any).__tilesPkg.layer(i)?.stats?.()?.tilesVisible ?? 0, id), { timeout: 30_000 })
    .toBeGreaterThanOrEqual(min);
  await settle(page);
  return page.evaluate((i) => (window as any).__tilesPkg.layer(i).stats(), id);
}

/** One more frame after the map goes idle. */
async function settle(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const map = (window as any).__tilesPkg.map();
        map.once("idle", () => resolve());
        map.triggerRepaint();
      })
  );
}

/** Pixels of the map's canvas matching `pred` (the notice hidden: it is not the map). */
async function count(page: Page, pred: (rgb: Rgb) => boolean): Promise<number> {
  await settle(page);
  const png = PNG.sync.read(await page.locator("ml-map canvas.maplibregl-canvas").screenshot({ style: ".ml-map-notice { visibility: hidden !important; }" }));
  let n = 0;
  for (let i = 0; i < png.data.length; i += 4) if (pred([png.data[i]!, png.data[i + 1]!, png.data[i + 2]!])) n++;
  return n;
}

// The fixture's orange (0.85, 0.42, 0.18, lit), the depth probes, the fallback's amber, the local style's green.
const ORANGE = ([r, g, b]: Rgb) => r > 150 && g > 70 && g < 200 && b < 140 && r - b > 70;
const RED = ([r, g, b]: Rgb) => r > 150 && g < 60 && b < 60;
const BLUE = ([r, g, b]: Rgb) => b > 150 && r < 60 && g < 60;
const GREEN = ([r, g, b]: Rgb) => g > 90 && r < 60 && b < 60;
const AMBER = ([r, g, b]: Rgb) => r > 180 && g > 120 && g < 210 && b < 40;
const BACKGROUND = ([r, g, b]: Rgb) => Math.abs(r - 0xcf) < 6 && Math.abs(g - 0xe8) < 6 && Math.abs(b - 0xc9) < 6;

const setVisible = (page: Page, id: string, on: boolean) =>
  page.evaluate(([i, v]) => (window as any).__tilesPkg.map().setLayoutProperty(i, "visibility", v ? "visible" : "none"), [id, on] as const);

/** Screen distance between where the layer's last frame put a lng/lat (at `h`, ellipsoidal) and where MapLibre puts it at its ground. */
const offsetPx = (page: Page, id: string, lng: number, lat: number, h?: number) =>
  page.evaluate(
    ([i, x, y, z]) => {
      const map = (window as any).__tilesPkg.map();
      const ours = (window as any).__tilesPkg.layer(i).debugProject(x, y, z ?? undefined);
      const theirs = map.project([x, y]);
      return ours ? Math.hypot(ours[0] - theirs.x, ours[1] - theirs.y) : Infinity;
    },
    [id, lng, lat, h ?? null] as const
  );

test("below the floor, with the package on the page: the fallback and the floor notice, no three.js fetched", async ({ page }) => {
  test.skip(DRAWS, `maplibre-gl ${VERSION} meets the 3D Tiles floor: the rest of this file runs instead`);
  const fetched: string[] = [];
  page.on("request", (r) => fetched.push(new URL(r.url()).pathname));
  const errors = await open(page, "doc=fixture&fallback=1");
  await expect.poll(() => page.evaluate(() => (window as any).__tilesPkg.notices.length)).toBe(1);
  const [notice] = await page.evaluate(() => (window as any).__tilesPkg.notices as Array<{ message: string; fatal: boolean }>);
  expect(notice!.fatal).toBe(false);
  expect(notice!.message).toMatch(new RegExp(`^The 3d-tiles layer "city" is not drawn: it needs maplibre-gl 5\\.24\\.0 or later \\(running ${VERSION.replace(/\./g, "\\.")}\\)`));
  expect(await page.evaluate(() => (window as any).__tilesPkg.hosted)).toBe(true);
  await expect.poll(() => page.evaluate(() => (window as any).__tilesPkg.map().getLayer("city")?.type)).toBe("fill-extrusion");
  expect(await count(page, AMBER)).toBeGreaterThan(1000);
  // The package's lazy scene (and so three.js) is never asked for.
  expect(fetched.filter((p) => /\/vendor\/three\/|\/vendor\/3d-tiles-renderer\/|scene\.browser\.js/.test(p))).toEqual([]);
  expect(errors.filter((e) => !/The 3d-tiles layer "city" is not drawn/.test(e))).toEqual([]);
});

test.describe("the fixture tileset", () => {
  test.skip(!DRAWS, BELOW_FLOOR);
  test(`draws its mesh on Mercator, with its attribution in MapLibre's control (maplibre-gl ${VERSION})`, async ({ page }) => {
    const errors = await open(page, "doc=fixture");
    const stats = await drawn(page, "city");
    expect(stats.variant).toBe("mercator");
    expect(stats.triangles).toBeGreaterThanOrEqual(30); // three boxes, five faces each
    const type = await page.evaluate(() => (window as any).__tilesPkg.map().getLayer("city").type);
    expect(type).toBe("custom");
    const orange = await count(page, ORANGE);
    console.log(`[3d-tiles] fixture orange pixels on ${VERSION}: ${orange}`);
    expect(orange).toBeGreaterThan(3000);
    await expect(page.locator(".maplibregl-ctrl-attrib")).toContainText("3D: maplibre-yaml test fixture");
    expect(await page.evaluate(() => (window as any).__tilesPkg.notices)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("shares MapLibre's depth buffer with fill-extrusions, both ways", async ({ page }) => {
    const errors = await open(page, "doc=fixture&depth=1");
    await drawn(page, "city");
    const red = await count(page, RED);
    const blue = await count(page, BLUE);
    await setVisible(page, "city", false);
    const redAlone = await count(page, RED);
    const blueAlone = await count(page, BLUE);
    console.log(`[3d-tiles] depth on ${VERSION}: red ${red}/${redAlone}, blue ${blue}/${blueAlone}`);
    // Red is ordered BEFORE the tiles and stands in front of the tall tower: the tower's later fragments fail the depth test.
    expect(redAlone).toBeGreaterThan(400);
    expect(red).toBeGreaterThan(0.9 * redAlone);
    // Blue is ordered AFTER the tiles and stands behind the tower: its fragments fail against the tower's depth.
    expect(blueAlone).toBeGreaterThan(200);
    expect(blue).toBeLessThan(0.1 * blueAlone);
    expect(errors).toEqual([]);
  });

  test("visible: false draws nothing; MapLibre's visibility setter (core's toggles) shows and hides it, and its credit", async ({ page }) => {
    const errors = await open(page, "doc=fixture&visible=0");
    await page.waitForTimeout(1500);
    expect(await count(page, ORANGE)).toBeLessThan(50);
    await expect(page.locator(".maplibregl-ctrl-attrib")).not.toContainText("maplibre-yaml test fixture");
    await setVisible(page, "city", true);
    await drawn(page, "city");
    expect(await count(page, ORANGE)).toBeGreaterThan(3000);
    await expect(page.locator(".maplibregl-ctrl-attrib")).toContainText("3D: maplibre-yaml test fixture");
    await setVisible(page, "city", false);
    expect(await count(page, ORANGE)).toBeLessThan(50);
    expect(errors).toEqual([]);
  });

  test("3d-tiles-opacity blends the mesh with what is under it; 3d-tiles-color multiplies it; a live paint change applies", async ({ page }) => {
    let errors = await open(page, "doc=fixture&opacity=0.4");
    let stats = await drawn(page, "city");
    expect(stats.opacity).toBe(0.4);
    const shown = await count(page, (rgb) => !BACKGROUND(rgb));
    expect(shown).toBeGreaterThan(3000);
    expect(await count(page, ORANGE)).toBeLessThan(600);
    // The layer's own setter (the host handle's setPaint) back to opaque.
    await page.evaluate(() => (window as any).__tilesPkg.layer("city").setPaint({ "3d-tiles-opacity": 1 }));
    expect(await count(page, ORANGE)).toBeGreaterThan(3000);
    expect(errors).toEqual([]);

    errors = await open(page, "doc=fixture&color=%2300ff00");
    stats = await drawn(page, "city");
    expect(stats.color).toBe("#00ff00");
    const green = await count(page, GREEN);
    console.log(`[3d-tiles] tinted green pixels on ${VERSION}: ${green}`);
    expect(green).toBeGreaterThan(3000);
    expect(await count(page, ORANGE)).toBeLessThan(600);
    expect(errors).toEqual([]);
  });

  test("ground: auto draws the tileset's lowest bound at MapLibre's 0; a number is the height drawn there", async ({ page }) => {
    let errors = await open(page, "doc=fixture&tileset=high");
    let stats = await drawn(page, "city");
    expect(stats.groundFrom).toBe("bounds");
    expect(stats.ground).toBeCloseTo(40, 0);
    // The towers' base (40 m ellipsoidal) sits where MapLibre draws its ground.
    expect(await offsetPx(page, "city", LNG, LAT, 40)).toBeLessThan(1.5);
    expect(await offsetPx(page, "city", LNG + 0.0008, LAT + 0.0003, 40)).toBeLessThan(1.5);
    expect(await count(page, ORANGE)).toBeGreaterThan(3000);
    expect(errors).toEqual([]);

    errors = await open(page, "doc=fixture&tileset=high&ground=12");
    stats = await drawn(page, "city");
    expect(stats.groundFrom).toBe("metres");
    expect(stats.ground).toBe(12);
    expect(await offsetPx(page, "city", LNG, LAT, 12)).toBeLessThan(1.5);
    expect(errors).toEqual([]);
  });

  test("on the globe: the sphere path draws the mesh and projects within a couple of pixels of MapLibre", async ({ page }) => {
    const errors = await open(page, "doc=fixture&tileset=large&projection=globe&z=10.5");
    const stats = await drawn(page, "city");
    console.log(`[3d-tiles] globe on ${VERSION}: variant ${stats.variant}, transition ${stats.transition}`);
    expect(stats.variant).not.toBe("mercator");
    expect(stats.transition).toBeGreaterThan(0.99);
    expect(await count(page, ORANGE)).toBeGreaterThan(2000);
    expect(await offsetPx(page, "city", LNG, LAT)).toBeLessThan(2);
    expect(await offsetPx(page, "city", LNG + 0.05, LAT + 0.03)).toBeLessThan(3);
    expect(errors).toEqual([]);
  });

  test("after a lost WebGL context the mesh comes back, in its place", async ({ page }) => {
    const errors = await open(page, "doc=fixture&depth=1");
    await drawn(page, "city");
    const order = () => page.evaluate(() => (window as any).__tilesPkg.map().getLayersOrder().filter((id: string) => /^(red-front|city|blue-behind)$/.test(id)));
    expect(await order()).toEqual(["red-front", "city", "blue-behind"]);
    await page.evaluate(async () => {
      const map = (window as any).__tilesPkg.map();
      const lose = map.painter.context.gl.getExtension("WEBGL_lose_context");
      lose.loseContext();
      await new Promise((r) => setTimeout(r, 300));
      lose.restoreContext();
    });
    await expect.poll(() => page.evaluate(() => (window as any).__tilesPkg.map().getLayer("city")?.type), { timeout: 15_000 }).toBe("custom");
    await drawn(page, "city");
    expect(await order()).toEqual(["red-front", "city", "blue-behind"]);
    expect(await count(page, ORANGE)).toBeGreaterThan(3000);
    expect(await count(page, BLUE)).toBeLessThan(100);
    expect(errors).toEqual([]);
  });

  test("a package imported after the map is ready takes the fallback's place, and the 'not drawn' line leaves the notice", async ({ page }) => {
    const errors = await open(page, "doc=fixture&fallback=1&host=late");
    // First the fallback (amber extrusions under the layer's id) and core's no-host line.
    expect(await page.evaluate(() => (window as any).__tilesPkg.map().getLayer("city")?.type)).toBe("fill-extrusion");
    await expect(page.locator(".ml-map-notice")).toContainText("load @maplibre-yaml/3d-tiles");
    expect(await count(page, AMBER)).toBeGreaterThan(1000);
    // Then the package: the mesh in the same place, and no line left.
    await expect.poll(() => page.evaluate(() => (window as any).__tilesPkg.map().getLayer("city")?.type), { timeout: 15_000 }).toBe("custom");
    await drawn(page, "city");
    await expect(page.locator(".ml-map-notice")).toHaveCount(0);
    expect(await count(page, AMBER)).toBeLessThan(50);
    expect(await count(page, ORANGE)).toBeGreaterThan(3000);
    const notices = await page.evaluate(() => (window as any).__tilesPkg.notices as Array<{ message: string }>);
    expect(notices.map((n) => n.message)).toEqual([expect.stringMatching(/^The 3d-tiles layer "city" is not drawn: load @maplibre-yaml\/3d-tiles/)]);
    expect(errors.filter((e) => !/The 3d-tiles layer "city" is not drawn/.test(e))).toEqual([]);
  });
});

test.describe("effects on the mesh (PR C, U6)", () => {
  test.skip(!DRAWS, BELOW_FLOOR);

  // contract-shade's inks at full strength (its stripes mix them with paper): pink up, teal sideways
  const TEAL = ([r, g, b]: Rgb) => g - r > 80 && b - r > 70;
  const PINK = ([r, g, b]: Rgb) => r - g > 100 && b - g > 30;

  /** The attached effects: type, backend, active, reason. */
  const attached = (page: Page) =>
    page.evaluate(() => (window as any).__tilesPkg.effects().map((e: any) => ({ layerId: e.layerId, backend: e.backend, active: e.active, reason: e.reason })));

  /** Every effect's ready(): the mesh drawn with it. */
  const effectsReady = (page: Page) => page.evaluate(() => Promise.all((window as any).__tilesPkg.effects().map((e: any) => e.handle?.ready())));

  /** The map canvas, decoded (the notice hidden). */
  async function png(page: Page): Promise<PNG> {
    await settle(page);
    return PNG.sync.read(await page.locator("ml-map canvas.maplibregl-canvas").screenshot({ style: ".ml-map-notice { visibility: hidden !important; }" }));
  }

  async function shaded(page: Page, query: string): Promise<string[]> {
    const errors = await open(page, query);
    await drawn(page, "city");
    await effectsReady(page);
    return errors;
  }

  test("one effect shades the mesh through the tiles backend: its inks where the static mesh is orange; detached, the mesh is three's again", async ({ page }) => {
    const errors = await shaded(page, "doc=fixture&effect=contract-shade");
    expect(await attached(page)).toEqual([{ layerId: "city", backend: "tiles", active: true }]);
    const stats = await page.evaluate(() => (window as any).__tilesPkg.layer("city").stats());
    expect(stats.effect).toMatch(/^contract-shade:/);
    expect(stats.effectMaterials).toBeGreaterThan(0);
    const [teal, pink, orange] = [await count(page, TEAL), await count(page, PINK), await count(page, ORANGE)];
    console.log(`[3d-tiles] contract-shade on the mesh on ${VERSION}: teal ${teal}, pink ${pink}, orange ${orange}`);
    expect(teal, "the walls: the effect's teal").toBeGreaterThan(2000);
    expect(pink, "the tops: its pink").toBeGreaterThan(300);
    // (a few hundred anti-aliased stripe edges between pink and paper read as orange; the static mesh is thousands)
    expect(orange, "none of the static mesh's orange").toBeLessThan(400);
    // the effect off: three's own material, unchanged
    await page.evaluate(() => (window as any).__tilesPkg.effects().forEach((e: any) => e.detach()));
    expect(await count(page, TEAL)).toBeLessThan(50);
    expect(await count(page, ORANGE)).toBeGreaterThan(3000);
    expect((await page.evaluate(() => (window as any).__tilesPkg.layer("city").stats())).effect).toBeNull();
    expect(errors).toEqual([]);
  });

  test("a tileset without normals (as Google's) reads each triangle's faceted normal: the same picture as the mesh's own normals", async ({ page }) => {
    // normal-probe: i.normal * 0.5 + 0.5 — south walls (0, -1, 0) purple, tops (0, 0, 1) lavender, east walls pink, west walls teal
    const classes: Array<[string, (rgb: Rgb) => boolean]> = [
      ["south", ([r, g, b]) => Math.abs(r - 128) < 12 && g < 20 && Math.abs(b - 128) < 12],
      ["up", ([r, g, b]) => Math.abs(r - 128) < 12 && Math.abs(g - 128) < 12 && b > 240],
      ["east", ([r, g, b]) => r > 240 && Math.abs(g - 128) < 12 && Math.abs(b - 128) < 12],
      ["west", ([r, g, b]) => r < 20 && Math.abs(g - 128) < 12 && Math.abs(b - 128) < 12],
    ];
    const tally = async () => {
      const img = await png(page);
      const n = classes.map(() => 0);
      for (let i = 0; i < img.data.length; i += 4) {
        const rgb: Rgb = [img.data[i]!, img.data[i + 1]!, img.data[i + 2]!];
        classes.forEach(([, f], k) => f(rgb) && n[k]!++);
      }
      return n;
    };
    const errors = await shaded(page, "doc=fixture&effect=normal-probe");
    const own = await tally();
    await shaded(page, "doc=fixture&tileset=facets&effect=normal-probe");
    const facets = await tally();
    console.log(`[3d-tiles] normal-probe on ${VERSION}: own normals ${own.join("/")}, faceted ${facets.join("/")} (${classes.map((c) => c[0]).join("/")})`);
    for (const [k, [name]] of classes.entries()) {
      expect(own[k], `${name} faces, own normals`).toBeGreaterThan(name === "west" ? 100 : 1000);
      expect(Math.abs(facets[k]! - own[k]!), `${name} faces: faceted as the mesh's own`).toBeLessThan(0.05 * own[k]! + 50);
    }
    expect(errors).toEqual([]);
  });

  test("i.feature hashes a feature's property (gml_id): each tower the same colour whichever way the tileset numbers its features; without properties, one colour per feature ID", async ({ page }) => {
    const errors = await shaded(page, "doc=fixture&tileset=meta&effect=feature-probe");
    const meta = await png(page);
    await shaded(page, "doc=fixture&tileset=meta-swapped&effect=feature-probe");
    const swapped = await png(page);
    await shaded(page, "doc=fixture&effect=feature-probe");
    const ids = await png(page);
    const diff = (a: PNG, b: PNG) => {
      let n = 0;
      for (let i = 0; i < a.data.length; i += 4) {
        if (Math.abs(a.data[i]! - b.data[i]!) + Math.abs(a.data[i + 1]! - b.data[i + 1]!) + Math.abs(a.data[i + 2]! - b.data[i + 2]!) > 24) n++;
      }
      return n;
    };
    /** The colours covering more than 500 pixels, background aside. */
    const colours = (img: PNG) => {
      const bins = new Map<string, number>();
      for (let i = 0; i < img.data.length; i += 4) {
        const rgb: Rgb = [img.data[i]!, img.data[i + 1]!, img.data[i + 2]!];
        if (BACKGROUND(rgb)) continue;
        const key = rgb.map((v) => v >> 4).join(",");
        bins.set(key, (bins.get(key) ?? 0) + 1);
      }
      return [...bins].filter(([, n]) => n > 500).map(([k]) => k);
    };
    const [same, byId] = [diff(meta, swapped), diff(meta, ids)];
    console.log(`[3d-tiles] feature-probe on ${VERSION}: gml_id vs swapped IDs ${same} px differ, vs IDs only ${byId}; colours ${colours(meta).length} / ${colours(ids).length}`);
    expect(same, "the same towers, the same colours: the hash is the property's").toBeLessThan(100);
    expect(byId, "IDs alone hash otherwise").toBeGreaterThan(2000);
    expect(colours(meta).length, "one colour per tower").toBeGreaterThanOrEqual(3);
    expect(colours(ids).length, "one colour per feature ID").toBeGreaterThanOrEqual(3);
    expect(errors).toEqual([]);
  });

  test("on the globe: the effect shades the mesh on the sphere", async ({ page }) => {
    const errors = await shaded(page, `doc=fixture&tileset=large&projection=globe&z=10.5&effect=contract-shade&params=${encodeURIComponent('{"period":300}')}`);
    const stats = await page.evaluate(() => (window as any).__tilesPkg.layer("city").stats());
    expect(stats.variant).not.toBe("mercator");
    expect(await attached(page)).toEqual([{ layerId: "city", backend: "tiles", active: true }]);
    const program = await page.evaluate(() => (window as any).__tilesPkg.effects()[0].handle.debug.program());
    expect(program.variant, "the effect's last frame was on the sphere").toBe("sphere");
    const [teal, orange] = [await count(page, TEAL), await count(page, ORANGE)];
    console.log(`[3d-tiles] contract-shade on the sphere on ${VERSION}: teal ${teal}, orange ${orange}`);
    expect(teal).toBeGreaterThan(1500);
    expect(orange).toBeLessThan(400);
    expect(errors).toEqual([]);
  });

  test("write once: without the package the same effect shades the fallback (an extrusion); the package, loaded late, moves it to the mesh", async ({ page }) => {
    const errors = await open(page, "doc=fixture&fallback=1&host=late&effect=contract-shade");
    expect(await page.evaluate(() => (window as any).__tilesPkg.map().getLayer("city")?.type)).toBe("fill-extrusion");
    await effectsReady(page);
    expect(await attached(page)).toEqual([{ layerId: "city", backend: "extrusions", active: true }]);
    expect(await count(page, TEAL), "the fallback's walls, shaded").toBeGreaterThan(1500);
    await expect.poll(() => page.evaluate(() => (window as any).__tilesPkg.map().getLayer("city")?.type), { timeout: 15_000 }).toBe("custom");
    await expect.poll(() => page.evaluate(() => (window as any).__tilesPkg.effects().map((e: any) => e.backend)), { timeout: 15_000 }).toEqual(["tiles"]);
    await drawn(page, "city");
    await effectsReady(page);
    expect(await attached(page)).toEqual([{ layerId: "city", backend: "tiles", active: true }]);
    expect(await count(page, TEAL), "the mesh's walls, shaded").toBeGreaterThan(2000);
    expect(await count(page, AMBER)).toBeLessThan(50);
    expect(await count(page, ORANGE)).toBeLessThan(400);
    expect(errors.filter((e) => !/The 3d-tiles layer "city" is not drawn/.test(e))).toEqual([]);
  });
});

/** What the Google stand-in saw: every request's path, key and session. */
interface GoogleLog {
  requests: Array<{ path: string; key: string | null; session: string | null }>;
}

/**
 * Answer tile.googleapis.com from e2e/fixtures/3d-tiles/google (Google's
 * shape: an ECEF root, a nested tileset named with the session, a coarse
 * tile refined to fine ones). `fineMs` holds the fine tiles back that long,
 * as Google's deeper levels arrive after the coarse ones (ml-d0gv).
 */
async function routeGoogle(page: Page, log: GoogleLog, refuse = false, fineMs = 0): Promise<void> {
  const cors = { "access-control-allow-origin": "*" };
  await page.route("https://tile.googleapis.com/**", async (route: Route) => {
    const url = new URL(route.request().url());
    log.requests.push({ path: url.pathname, key: url.searchParams.get("key"), session: url.searchParams.get("session") });
    if (refuse) return route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: { code: 403, message: "API key not valid." } }), headers: cors });
    const file = url.pathname === "/v1/3dtiles/root.json" ? "root.json" : /\/files\/([\w-]+\.(?:glb|json))$/.exec(url.pathname)?.[1];
    if (!file) return route.fulfill({ status: 404, body: "not found", headers: cors });
    if (fineMs > 0 && /^[ab]\.glb$/.test(file)) await new Promise((r) => setTimeout(r, fineMs));
    return route.fulfill({
      status: 200,
      body: readFileSync(join(FIXTURE, "google", file)),
      contentType: file.endsWith(".json") ? "application/json" : "model/gltf-binary",
      headers: cors,
    });
  });
}

test.describe("Google Photorealistic 3D Tiles (a stand-in API)", () => {
  test.skip(!DRAWS, BELOW_FLOOR);
  test("the key on every request and the session carried on; the credits sorted in the Google block; no basemap; ground from a raycast", async ({ page }) => {
    const log: GoogleLog = { requests: [] };
    const errors = await guard(page);
    await routeGoogle(page, log);
    const logged: string[] = [];
    page.on("console", (m) => logged.push(m.text()));
    await page.goto(`${PAGE}?hud=0&doc=google&google=${KEY}`);
    await page.waitForFunction(() => !!(window as any).__tilesPkg?.ready);
    await page.evaluate(() => (window as any).__tilesPkg.ready);
    const stats = await drawn(page, "photoreal", 2);

    // Requests: the root first, then the tiles, every one with the key; the tiles with the root's session.
    expect(log.requests[0]!.path).toBe("/v1/3dtiles/root.json");
    expect(log.requests.every((r) => r.key === KEY)).toBe(true);
    const tiles = log.requests.filter((r) => r.path.endsWith(".glb"));
    expect(tiles.length).toBeGreaterThanOrEqual(2);
    expect(tiles.every((r) => r.session === "fixture-session-1")).toBe(true);

    // The credits: split on ";", sorted by how many visible tiles carry each.
    await expect
      .poll(() => page.evaluate(() => (window as any).__tilesPkg.layer("photoreal").stats().credits))
      .toEqual(["Google", "Data SIO, NOAA"]);
    const block = page.locator(".ml-map-chrome-bottom-left .ml-map-google-attribution");
    await expect(block).toBeVisible();
    await expect(block).toContainText("Google Maps");
    await expect(block.locator(".ml-map-google-attribution-credits")).toHaveText("Google; Data SIO, NOAA");
    // Google's credit is not in MapLibre's control (kept separate).
    expect(await page.locator(".maplibregl-ctrl-attrib").textContent()).not.toContain("Data SIO");

    // No basemap: the style draws a background and our own data, nothing else.
    const style = await page.evaluate(() => {
      const s = (window as any).__tilesPkg.map().getStyle();
      return { sources: Object.keys(s.sources), types: s.layers.map((l: { type: string }) => l.type) };
    });
    expect(style.sources).toEqual(["site"]);
    expect(style.types.filter((t: string) => t !== "background" && t !== "circle" && t !== "custom")).toEqual([]);

    // ground: auto on a planet-spanning root: the lowest hit under the centre (the slab's top, 41 m ellipsoidal), from a fine tile.
    expect(stats.groundFrom).toBe("raycast");
    expect(stats.ground).toBeCloseTo(41, 0);
    expect(stats.groundError).toBe(0);
    expect(stats.errorTarget).toBeGreaterThanOrEqual(20); // Google's recommended setting
    expect(await count(page, ORANGE)).toBeGreaterThan(2000);

    // The key is in no notice, no console line.
    expect(await page.evaluate(() => (window as any).__tilesPkg.notices)).toEqual([]);
    expect(logged.join("\n")).not.toContain(KEY);
    expect(errors).toEqual([]);
  });

  /** The Google stand-in's layer, sampled: its stats and the mesh's orange pixels. */
  async function sample(page: Page): Promise<{ stats: Stats; orange: number }> {
    const stats = await page.evaluate(() => (window as any).__tilesPkg.layer("photoreal").stats());
    return { stats, orange: await count(page, ORANGE) };
  }

  // ml-d0gv: in production Google's mesh flashed at the street-zoom first load, then was gone for good (no error):
  // `ground: auto` grounded on the first, coarse tile under the centre — a coarse level of detail of the curved
  // planet sags ~1.6 km under the true surface mid-tile — so the fine tiles that replaced it stood 1.6 km up, out
  // of the camera's view, and with no tile visible Google's credits line was empty. Zooming far out and back
  // showed them. The stand-in now has Google's shape (an ECEF root, a nested tileset, a coarse tile refined to
  // fine ones that arrive later), so this is that first load.
  test("first load at street zoom: the coarse tile never grounds the mesh; the fine mesh and its credits stay for seconds, and after a zoom out and back", async ({ page }) => {
    const log: GoogleLog = { requests: [] };
    const errors = await guard(page);
    await routeGoogle(page, log, false, 1500);
    await page.goto(`${PAGE}?hud=0&doc=google&google=${KEY}`);
    await page.waitForFunction(() => !!(window as any).__tilesPkg?.ready);
    await page.evaluate(() => (window as any).__tilesPkg.ready);

    // While only the coarse tile is in, the ground comes from the fine tiles' bounding volume, not the sagging mesh.
    await expect.poll(() => page.evaluate(() => (window as any).__tilesPkg.layer("photoreal")?.stats?.()?.tilesLoaded ?? 0), { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
    const early: Stats = await page.evaluate(() => (window as any).__tilesPkg.layer("photoreal").stats());
    if (early.ground !== null) expect(Math.abs(early.ground - 41)).toBeLessThan(100);

    await drawn(page, "photoreal", 2);
    // The credits follow the visible tiles at most every 500 ms: the coarse tile's give way to the fine ones'.
    await expect.poll(() => page.evaluate(() => (window as any).__tilesPkg.layer("photoreal").stats().credits)).toEqual(["Google", "Data SIO, NOAA"]);
    // Over three seconds the fine mesh stays drawn, grounded on itself, its credits in the Google block.
    for (let i = 0; i < 4; i++) {
      const { stats, orange } = await sample(page);
      expect(orange, `orange pixels at sample ${i}`).toBeGreaterThan(2000);
      expect(stats.tilesVisible).toBeGreaterThanOrEqual(2);
      expect(stats.groundFrom).toBe("raycast");
      expect(stats.ground).toBeCloseTo(41, 0);
      expect(stats.credits).toEqual(["Google", "Data SIO, NOAA"]);
      await page.waitForTimeout(1000);
    }
    await expect(page.locator(".ml-map-chrome-bottom-left .ml-map-google-attribution-credits")).toHaveText("Google; Data SIO, NOAA");

    // Zoomed far out and back to the street: the same mesh, at the same ground.
    await page.evaluate(() => (window as any).__tilesPkg.map().jumpTo({ zoom: 8, pitch: 0 }));
    await settle(page);
    await page.evaluate(() => (window as any).__tilesPkg.map().jumpTo({ zoom: 16.2, pitch: 55 }));
    const back = await drawn(page, "photoreal", 2);
    expect(back.ground).toBeCloseTo(41, 0);
    expect(await count(page, ORANGE)).toBeGreaterThan(2000);
    expect(errors).toEqual([]);
  });

  test("a root that refuses the key: one notice, with no key in it", async ({ page }) => {
    const log: GoogleLog = { requests: [] };
    const errors = await guard(page);
    await routeGoogle(page, log, true);
    const logged: string[] = [];
    page.on("console", (m) => logged.push(m.text()));
    await page.goto(`${PAGE}?hud=0&doc=google&google=${KEY}`);
    await page.waitForFunction(() => !!(window as any).__tilesPkg?.ready);
    await page.evaluate(() => (window as any).__tilesPkg.ready);
    await expect.poll(() => page.evaluate(() => (window as any).__tilesPkg.notices.length), { timeout: 20_000 }).toBe(1);
    const [notice] = await page.evaluate(() => (window as any).__tilesPkg.notices as Array<{ message: string; fatal: boolean }>);
    expect(notice!.fatal).toBe(false);
    expect(notice!.message).toMatch(/^The 3d-tiles layer "photoreal" could not load its tileset/);
    expect(notice!.message).not.toContain(KEY);
    expect(await page.locator("ml-map").textContent()).not.toContain(KEY);
    expect(logged.join("\n")).not.toContain(KEY);
    expect(log.requests.length).toBeGreaterThan(0);
    expect(errors.filter((e) => !/could not load its tileset|403/.test(e))).toEqual([]);
  });

  test("with a basemap that draws, the document is refused (Terms of Service 3.2.3(e)) and nothing is asked of Google", async ({ page }) => {
    const log: GoogleLog = { requests: [] };
    await guard(page);
    await routeGoogle(page, log);
    await page.goto(`${PAGE}?hud=0&doc=google&basemap=style&google=${KEY}`);
    await expect(page.locator("ml-map")).toContainText("3.2.3(e)", { timeout: 20_000 });
    await page.waitForTimeout(1000);
    expect(log.requests).toEqual([]);
    expect(await page.locator("ml-map").textContent()).not.toContain(KEY);
  });
});

test.describe("the spike page (index.html), through the same vendored peers", () => {
  test.skip(!DRAWS, BELOW_FLOOR);
  const SPIKE = "/examples/verification/3d-tiles/index.html?basemap=fixture&hud=0&tileset=/e2e/fixtures/3d-tiles/tileset.json&lng=139.6917&lat=35.6895&z=16.5&p=55&b=-20";

  async function spike(page: Page, query = ""): Promise<string[]> {
    const errors = await guard(page);
    await page.goto(SPIKE + query);
    await page.waitForFunction(() => (window as any).__tiles?.ready, undefined, { timeout: 60_000 });
    await page.waitForFunction(() => (window as any).__tiles.stats().tilesVisible > 0, undefined, { timeout: 60_000 });
    await page.evaluate(() => {
      const map = (window as any).__tiles.map;
      for (const id of ["route", "stops"]) map.setLayoutProperty(id, "visibility", "none");
    });
    await page.waitForTimeout(1500); // the spike's fade plugin
    return errors;
  }

  const shot = async (page: Page, pred: (rgb: Rgb) => boolean) => {
    const png = PNG.sync.read(await page.screenshot());
    let n = 0;
    for (let i = 0; i < png.data.length; i += 4) if (pred([png.data[i]!, png.data[i + 1]!, png.data[i + 2]!])) n++;
    return n;
  };

  test("draws the fixture's mesh", async ({ page }) => {
    const errors = await spike(page);
    expect((await page.evaluate(() => (window as any).__tiles.stats())).triangles).toBeGreaterThanOrEqual(30);
    expect(await shot(page, ORANGE)).toBeGreaterThan(2000);
    expect(errors).toEqual([]);
  });

  test("its effect prototype (blueprint through onBeforeCompile) still shades the mesh", async ({ page }) => {
    const errors = await spike(page, "&effect=blueprint");
    expect(await shot(page, ([r, g, b]) => b > 110 && b - r > 60 && g < 160)).toBeGreaterThan(2000);
    expect(await shot(page, ORANGE)).toBeLessThan(200);
    expect(errors).toEqual([]);
  });
});
