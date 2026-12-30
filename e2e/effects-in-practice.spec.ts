/**
 * Effects in practice (/examples/effects-in-practice/, ml-z0h7) — the BUILT
 * docs page, driven in a browser.
 *
 * @remarks
 * e2e/server.mjs mounts docs/dist at the paths the site serves the page
 * from, so this is the page as deployed: four examples of the effects
 * contract on real OpenMapTiles data, each a `ClassicViewer` live pane
 * (`<ml-map>` + `@maplibre-yaml/effects`, bundled by the docs build). Build
 * the docs first: `pnpm build`.
 *
 * Hermetic, as e2e/classics.spec.ts: the documents name their real hosts,
 * and every off-origin request is answered here or fails the test —
 * OpenFreeMap's TileJSON points at the vendored lower-Manhattan fixture
 * (OpenStreetMap, ODbL), its glyph ranges are empty, and a request to
 * refused.example (the texture the page's allowedOrigins refuses) is
 * recorded and aborted.
 *
 * Asserted, one test per example:
 *  - per-feature fills: `feature-tint` draws the water and the parks; two
 *    parks differ, a park a tile seam crosses is one tint on both sides, a
 *    bound attribute pales the historic districts, and the far water is
 *    hazier than the near water;
 *  - one effect, three layer types: `blueprint` is attached and drawing on
 *    a fill, a line and an extrusion of one map, each static layer hidden;
 *  - on the globe (ml-chh.20): one globe document at two cameras — at street
 *    zoom, where MapLibre renders the globe flat, `blueprint` draws the
 *    buildings and the region with no warning; zoomed out to the sphere
 *    (the far map leaves out the buildings, rules the region with the
 *    example `graticule` effect, dashes a great-circle route with its line
 *    companion `route` and stripes six population towers with its
 *    extrusion companion `bands`), every effect draws, with no warning;
 *    zooming the near map out to the sphere keeps the region and the
 *    buildings' effect drawing, still without a warning;
 *  - texture origins: a refused atlas is never requested, the buildings draw
 *    static with one warning naming the origin; the allowed atlas is
 *    requested and the buildings hatch.
 */
import { test, expect, type Page, type Route } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";

const ROOT = join(__dirname, "..");
const DIST = join(ROOT, "docs", "dist");
/** The maplibre-gl the docs build bundled (the CI matrix overrides it). */
const V5 =
  Number(JSON.parse(readFileSync(join(ROOT, "docs/node_modules/maplibre-gl/package.json"), "utf8")).version.split(".")[0]) >= 5;
const PORT = Number(process.env.VERIFY_PORT ?? 4174);
const ORIGIN = `http://localhost:${PORT}`;
const PAGE = "/examples/effects-in-practice/";

const TILEJSON = {
  tilejson: "3.0.0",
  tiles: [`${ORIGIN}/examples/gallery/fixtures/omt/{z}/{x}/{y}.pbf`],
  minzoom: 13,
  maxzoom: 14,
  bounds: [-74.035, 40.695, -73.985, 40.735],
};

type Log = { errors: string[]; warnings: string[]; refused: string[]; requested: string[] };

/** Route every request; record page errors, warnings and refused.example requests. */
async function guard(page: Page): Promise<Log> {
  const log: Log = { errors: [], warnings: [], refused: [], requested: [] };
  page.on("pageerror", (e) => log.errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") log.errors.push(`console: ${m.text()}`);
    if (m.type() === "warning") log.warnings.push(m.text());
  });
  await page.route("**/*", async (route: Route) => {
    const url = new URL(route.request().url());
    log.requested.push(url.href);
    const cors = { "access-control-allow-origin": "*" };
    if (/^(localhost|127\.0\.0\.1)$/.test(url.hostname) || /^(data|blob):/.test(url.protocol)) return route.continue();
    if (url.href === "https://tiles.openfreemap.org/planet") {
      return route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(TILEJSON) });
    }
    if (url.origin === "https://tiles.openfreemap.org" && url.pathname.startsWith("/fonts/")) {
      return route.fulfill({ status: 200, headers: { ...cors, "content-type": "application/x-protobuf" }, body: Buffer.alloc(0) });
    }
    // The site-wide <head> stylesheet (astro.config.mjs); the page bundles its own.
    if (url.href === "https://unpkg.com/maplibre-gl@4.1.0/dist/maplibre-gl.css") {
      return route.fulfill({ status: 200, headers: cors, contentType: "text/css", body: "" });
    }
    if (url.hostname === "refused.example") {
      log.refused.push(url.href);
      return route.abort();
    }
    log.errors.push(`external request (suite must stay hermetic): ${url.href}`);
    return route.abort();
  });
  return log;
}

type Attached = { type: string; layerId: string; active: boolean; reason?: string };
type Section = HTMLElement & { __maps?: { live: any }; __effects?: () => any[] };

/** Bring one example to the middle of the screen; wait for its map, its effects' final word, and an idle frame. */
async function show(page: Page, name: string): Promise<void> {
  const sel = `section.classic[data-classic="${name}"]`;
  await page.locator(sel).evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.waitForFunction((s) => document.querySelector(s)?.getAttribute("data-ready") === "true", sel, { timeout: 60_000 });
  await page.waitForFunction(
    (s) => {
      const st = document.querySelector(`${s} [data-fx-status]`) as HTMLElement | null;
      return st?.dataset.state === "on" || st?.dataset.state === "static";
    },
    sel,
    { timeout: 60_000 }
  );
  await page.evaluate(
    (s) =>
      new Promise<void>((resolve) => {
        const map = (document.querySelector(s) as Section).__maps!.live;
        const done = () => (map.loaded() ? resolve() : map.once("idle", () => resolve()));
        map.once("idle", () => resolve());
        map.triggerRepaint();
        setTimeout(done, 3000);
      }),
    sel
  );
}

/** What the example's live map has attached, and its badge. */
const stateOf = (page: Page, name: string) =>
  page.evaluate((n) => {
    const section = document.querySelector(`section.classic[data-classic="${n}"]`) as Section;
    const status = section.querySelector("[data-fx-status]") as HTMLElement;
    const notice = section.querySelector("[data-fx-notice]") as HTMLElement;
    const map = section.__maps!.live;
    const attached = (section.__effects?.() ?? []).map((e: any) => ({
      type: e.type,
      layerId: e.layerId,
      active: e.active,
      ...(e.reason ? { reason: e.reason } : {}),
    })) as Attached[];
    const opacity = (id: string) => {
      const type = map.getLayer(id)?.type;
      const prop = type === "fill-extrusion" ? "fill-extrusion-opacity" : type === "line" ? "line-opacity" : "fill-opacity";
      return map.getPaintProperty(id, prop);
    };
    return {
      badge: status.dataset.state,
      badgeText: status.textContent,
      notice: notice.hidden ? null : notice.textContent,
      attached,
      opacity: Object.fromEntries(attached.map((e) => [e.layerId, opacity(e.layerId)])),
      fxLayers: (map.getLayersOrder() as string[]).filter((id) => id.includes("::fx-")),
      projection: map.getProjection?.()?.type ?? "mercator",
    };
  }, name);

/** The example's live canvas as pixels. */
async function shot(page: Page, name: string): Promise<PNG> {
  return PNG.sync.read(await page.locator(`section.classic[data-classic="${name}"] canvas.maplibregl-canvas`).screenshot());
}

/** A lon/lat's CSS-pixel position on the example's live canvas. */
const project = (page: Page, name: string, lngLat: [number, number]) =>
  page.evaluate(
    ({ n, ll }) => {
      const map = (document.querySelector(`section.classic[data-classic="${n}"]`) as Section).__maps!.live;
      const p = map.project(ll);
      return { x: p.x, y: p.y };
    },
    { n: name, ll: lngLat }
  );

/** The colour at a CSS-pixel position of a screenshot (the screenshot is at device scale 1). */
function at(img: PNG, p: { x: number; y: number }): [number, number, number] {
  const x = Math.round(p.x);
  const y = Math.round(p.y);
  expect(x >= 0 && y >= 0 && x < img.width && y < img.height, `(${x}, ${y}) is on the canvas`).toBe(true);
  const i = (y * img.width + x) * 4;
  return [img.data[i]!, img.data[i + 1]!, img.data[i + 2]!];
}

const dist = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

test.describe("effects in practice (/examples/effects-in-practice/)", () => {
  test.skip(!V5, "effects need maplibre-gl 5 or later");

  test.beforeEach(() => {
    expect(
      existsSync(join(DIST, "examples", "effects-in-practice", "index.html")),
      "docs/dist/examples/effects-in-practice/index.html is missing — build the docs first (pnpm build)"
    ).toBe(true);
  });

  test("per-feature fills: i.feature tints each polygon (one tint across a tile seam), i.camera hazes the far side, a bound attribute pales", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const log = await guard(page);
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    const name = "feature-tint";
    await show(page, name);

    const state = await stateOf(page, name);
    expect(state.badge).toBe("on");
    expect(state.badgeText).toBe("effect on: feature-tint, feature-tint, feature-tint");
    expect(state.attached).toEqual([
      { type: "feature-tint", layerId: "water", active: true },
      { type: "feature-tint", layerId: "parks", active: true },
      { type: "feature-tint", layerId: "buildings", active: true },
    ]);
    // Each static layer is hidden while its effect draws.
    expect(state.opacity).toEqual({ water: 0, parks: 0, buildings: 0 });
    expect(state.fxLayers).toHaveLength(3);

    const img = await shot(page, name);
    const probe = await page.evaluate((n) => {
      const map = (document.querySelector(`section.classic[data-classic="${n}"]`) as Section).__maps!.live;
      const canvas = map.getCanvas();
      const W = canvas.clientWidth;
      const H = canvas.clientHeight;
      type Pt = { x: number; y: number };
      const on = (p: Pt) => p.x >= 2 && p.y >= 2 && p.x < W - 2 && p.y < H - 2;
      const waterAt = (p: Pt) => {
        // Only a point on bare water: no footprint, park or road (antialiased
        // a pixel or two wide) drawn within 4 px of it. OpenMapTiles' river
        // polygons lie over the bay's ocean pieces; the topmost (first) is
        // the one drawn.
        const box: [[number, number], [number, number]] = [
          [p.x - 4, p.y - 4],
          [p.x + 4, p.y + 4],
        ];
        if (map.queryRenderedFeatures(box, { layers: ["buildings", "parks", "roads"] }).length > 0) return null;
        const f = map.queryRenderedFeatures([p.x, p.y], { layers: ["water"] });
        if (f.length === 0) return null;
        return f[0].properties.id ?? f[0].properties.class;
      };
      const lonOf = (x: number) => (x / 16384) * 360 - 180;
      const latOf = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 16384))) * 180) / Math.PI;
      // Two points ~40 m either side of a z14 tile seam, both on the same
      // water polygon: up to three pairs per seam and polygon.
      const seams: Array<{ a: Pt; b: Pt; id: unknown; seam: string }> = [];
      const add = (a: Pt, b: Pt, seam: string) => {
        if (!on(a) || !on(b)) return;
        const id = waterAt(a);
        if (id === null || id !== waterAt(b)) return;
        if (seams.filter((s) => s.seam === seam && s.id === id).length < 3) seams.push({ a, b, id, seam });
      };
      const d = 0.0005;
      for (const tx of [4823, 4824]) {
        const lon = lonOf(tx);
        for (let lat = 40.685; lat < 40.715; lat += 0.0004) add(map.project([lon - d, lat]), map.project([lon + d, lat]), `x=${tx}`);
      }
      for (const ty of [6160, 6161]) {
        const lat = latOf(ty);
        for (let lon = -74.03; lon < -73.99; lon += 0.0005) add(map.project([lon, lat + d]), map.project([lon, lat - d]), `y=${ty}`);
      }
      // Two neighbouring points on different water polygons (the East River
      // and the bay, say), on one screen row: about the same distance from the eye.
      const borders: Array<{ a: Pt; b: Pt; ids: unknown[] }> = [];
      for (let y = Math.round(H * 0.3); y < H * 0.95 && borders.length < 4; y += 23) {
        let last: { x: number; id: unknown } | null = null;
        for (let x = 4; x < W - 4; x += 3) {
          const id = waterAt({ x, y });
          if (id === null) {
            last = null;
            continue;
          }
          if (last && last.id !== id) {
            borders.push({ a: { x: Math.max(2, last.x - 6), y }, b: { x: Math.min(W - 3, x + 6), y }, ids: [last.id, id] });
            break;
          }
          last = { x, id };
        }
      }
      // Water across the frame, near the eye and far from it.
      const column: Array<Pt & { id: unknown }> = [];
      for (let y = 4; y < H - 4; y += 6) {
        for (let x = 8; x < W - 8; x += 25) {
          const id = waterAt({ x, y });
          if (id !== null) column.push({ x, y, id });
        }
      }
      // Footprints, tall and low, at their outline's mean vertex.
      const buildings = map.queryRenderedFeatures({ layers: ["buildings"] }).flatMap((f: any) => {
        const ring = f.geometry.type === "Polygon" ? f.geometry.coordinates[0] : null;
        if (!ring) return [];
        const k = ring.length - 1;
        const c = ring.slice(0, k).reduce((s: number[], p: number[]) => [s[0]! + p[0]! / k, s[1]! + p[1]! / k], [0, 0]);
        const p = map.project(c as [number, number]);
        if (!on(p)) return [];
        const hit = map.queryRenderedFeatures([p.x, p.y], { layers: ["buildings", "roads", "parks"] });
        if (hit.length !== 1 || hit[0].layer.id !== "buildings") return [];
        return [{ x: p.x, y: p.y, height: Number(f.properties.render_height ?? 0) }];
      });
      return { seams, borders, column, buildings };
    }, name);

    // A polygon a tile seam cuts is one tint on both sides.
    // At least one is a polygon with its own OSM id (the East River), not
    // only the bay's `{class: ocean}` pieces, which share a tint anyway.
    expect(
      probe.seams.filter((s) => typeof s.id === "number").length,
      "an OSM water polygon cut by a z14 tile seam"
    ).toBeGreaterThanOrEqual(1);
    for (const { a, b, id, seam } of probe.seams) {
      expect(dist(at(img, a), at(img, b)), `${String(id)} across the ${seam} seam`).toBeLessThan(8);
    }
    // Different polygons, different tints.
    expect(probe.borders.length, "borders between water polygons").toBeGreaterThan(0);
    const steps = probe.borders.map(({ a, b }) => dist(at(img, a), at(img, b)));
    expect(Math.max(...steps), `tints across ${JSON.stringify(probe.borders.map((x) => x.ids))}`).toBeGreaterThan(10);

    // Haze from i.camera: one polygon's far pixels are nearer the haze colour than its near ones.
    const HAZE = [0xdf, 0xe7, 0xee];
    const byId = new Map<unknown, typeof probe.column>();
    for (const p of probe.column) byId.set(p.id, [...(byId.get(p.id) ?? []), p]);
    const [, widest] = [...byId.entries()].sort((x, y) => y[1].length - x[1].length)[0]!;
    const ys = widest.map((p) => p.y).sort((m, n) => m - n);
    expect(ys[ys.length - 1]! - ys[0]!, "the largest water polygon spans the frame's depth").toBeGreaterThan(150);
    const far = widest.filter((p) => p.y <= ys[0]! + 20);
    const near = widest.filter((p) => p.y >= ys[ys.length - 1]! - 20);
    const toHaze = (ps: typeof widest) => ps.reduce((s, p) => s + dist(at(img, p), HAZE), 0) / ps.length;
    expect(toHaze(far)).toBeLessThan(toHaze(near) - 10);

    // The bound attribute: tall footprints (pale up to 0.8) sit nearer the paper than low ones (pale ~0).
    const PAPER = [0xf4, 0xef, 0xe2];
    const tall = probe.buildings.filter((b) => b.height >= 120);
    const low = probe.buildings.filter((b) => b.height > 0 && b.height <= 20);
    expect(tall.length, "tall footprints in view").toBeGreaterThanOrEqual(3);
    expect(low.length, "low footprints in view").toBeGreaterThanOrEqual(10);
    const median = (v: number[]) => v.sort((m, n) => m - n)[Math.floor(v.length / 2)]!;
    const paperTall = median(tall.map((b) => dist(at(img, b), PAPER)));
    const paperLow = median(low.map((b) => dist(at(img, b), PAPER)));
    expect(paperTall).toBeLessThan(paperLow - 20);

    expect(log.warnings.filter((w) => w.includes("[effects]"))).toEqual([]);
    expect(log.errors).toEqual([]);
  });

  test("one effect, three layer types: blueprint draws a fill, a line and an extrusion of one map", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const log = await guard(page);
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    const name = "one-effect";
    await show(page, name);

    const state = await stateOf(page, name);
    expect(state.badge).toBe("on");
    expect(state.badgeText).toBe("effect on: blueprint, blueprint, blueprint");
    expect(state.attached).toEqual([
      { type: "blueprint", layerId: "water", active: true },
      { type: "blueprint", layerId: "roads", active: true },
      { type: "blueprint", layerId: "buildings", active: true },
    ]);
    expect(state.opacity).toEqual({ water: 0, roads: 0, buildings: 0 });
    expect([...state.fxLayers].sort()).toEqual(["buildings::fx-blueprint", "roads::fx-blueprint", "water::fx-blueprint"]);
    const types = await page.evaluate(
      (n) =>
        ["water", "roads", "buildings"].map(
          (id) => (document.querySelector(`section.classic[data-classic="${n}"]`) as Section).__maps!.live.getLayer(id).type
        ),
      name
    );
    expect(types).toEqual(["fill", "line", "fill-extrusion"]);

    // The water is gridded, not the static layer's one flat colour: along
    // rows of bare water, the grid lines are much brighter than the ground.
    const img = await shot(page, name);
    const water = await page.evaluate((n) => {
      const map = (document.querySelector(`section.classic[data-classic="${n}"]`) as Section).__maps!.live;
      const canvas = map.getCanvas();
      const out: Array<{ x: number; y: number }> = [];
      for (let y = Math.round(canvas.clientHeight * 0.4); y < canvas.clientHeight - 30; y += 7) {
        for (let x = 4; x < canvas.clientWidth - 4; x += 2) {
          const f = map.queryRenderedFeatures([x, y], { layers: ["water", "roads", "buildings"] });
          if (f.length === 1 && f[0].layer.id === "water") out.push({ x, y });
        }
      }
      return out;
    }, name);
    expect(water.length, "bare water in view").toBeGreaterThan(100);
    const lum = water.map((p) => at(img, p).reduce((s, c) => s + c, 0) / 3).sort((m, n) => m - n);
    const p10 = lum[Math.floor(lum.length * 0.1)]!;
    const p99 = lum[Math.floor(lum.length * 0.99)]!;
    expect(p99 - p10, "grid lines over the water's ground").toBeGreaterThan(30);

    expect(log.warnings.filter((w) => w.includes("[effects]"))).toEqual([]);
    expect(log.errors).toEqual([]);
  });

  test("on the globe: at street zoom the effects draw as on Mercator; on the sphere the fill, line and extrusion effects draw, with no warning", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const log = await guard(page);
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    const variant = (name: string) =>
      page.evaluate((n) => {
        const map = (document.querySelector(`section.classic[data-classic="${n}"]`) as Section).__maps!.live;
        // what MapLibre draws: a custom layer's render arguments name the projection variant
        return new Promise<string | null>((resolve) => {
          const id = `variant-probe-${n}`;
          map.addLayer({ id, type: "custom", renderingMode: "2d", render: (_gl: unknown, args: any) => {
            resolve(args?.shaderData?.variantName ?? null);
            setTimeout(() => map.getLayer(id) && map.removeLayer(id));
          } });
          map.triggerRepaint();
        });
      }, name);

    // street zoom: MapLibre renders the globe flat, and both effects draw
    await show(page, "on-globe");
    const near = await stateOf(page, "on-globe");
    expect(near.projection).toBe("globe");
    expect(await variant("on-globe")).toBe("mercator");
    expect(near.badge).toBe("on");
    expect(near.badgeText).toBe("effect on: blueprint, blueprint");
    expect(near.attached).toEqual([
      { type: "blueprint", layerId: "region", active: true },
      { type: "blueprint", layerId: "buildings", active: true },
    ]);
    expect(near.opacity).toEqual({ region: 0, buildings: 0 });
    expect(near.fxLayers).toEqual(["region::fx-blueprint", "buildings::fx-blueprint"]);

    // zoomed out: the sphere, where the fill, line and extrusion effects draw (ml-chh.20 U3–U5)
    await show(page, "on-globe-far");
    const far = await stateOf(page, "on-globe-far");
    expect(far.projection).toBe("globe");
    expect(await variant("on-globe-far")).not.toBe("mercator");
    expect(far.badge).toBe("on");
    expect(far.badgeText).toBe("effect on: graticule, route, bands");
    expect(far.attached).toEqual([
      { type: "graticule", layerId: "region", active: true },
      { type: "route", layerId: "route", active: true },
      { type: "bands", layerId: "metros", active: true },
    ]);
    expect(far.opacity).toEqual({ region: 0, route: 0, metros: 0 });
    expect(far.fxLayers).toEqual(["region::fx-graticule", "route::fx-route", "metros::fx-bands"]);
    // the region is the graticule (lines every 250 km), not the static layer's flat light blue (#3a78c9)
    /** The far map at another camera, settled. */
    const look = (camera: object) =>
      page.evaluate(async (c) => {
        const map = (document.querySelector('section.classic[data-classic="on-globe-far"]') as Section).__maps!.live;
        map.jumpTo(c);
        await new Promise((r) => map.once("idle", r));
        await new Promise((r) => setTimeout(r, 300));
        await new Promise((r) => { map.once("idle", r); map.triggerRepaint(); });
      }, camera);
    const tilted = await page.evaluate(() => {
      const map = (document.querySelector('section.classic[data-classic="on-globe-far"]') as Section).__maps!.live;
      return { center: map.getCenter().toArray(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
    });
    // the region and the route seen from straight above (the document tilts to show its towers)
    await look({ center: [-74, 40], zoom: 2, pitch: 0, bearing: 0 });
    const img = await shot(page, "on-globe-far");
    const pts = await page.evaluate(() => {
      const map = (document.querySelector('section.classic[data-classic="on-globe-far"]') as Section).__maps!.live;
      const canvas = map.getCanvas();
      const out: Array<{ x: number; y: number }> = [];
      for (let y = 4; y < canvas.clientHeight - 4; y += 6) {
        for (let x = 4; x < canvas.clientWidth - 4; x += 6) {
          const f = map.queryRenderedFeatures([x, y], { layers: ["region", "water", "roads"] });
          if (f.length === 1 && f[0].layer.id === "region") out.push({ x, y });
        }
      }
      return out;
    });
    expect(pts.length, "the region in view").toBeGreaterThan(200);
    const flat = pts.filter((p) => dist(at(img, p), [0x3a, 0x78, 0xc9]) < 12).length / pts.length;
    const lum = pts.map((p) => at(img, p).reduce((a, c) => a + c, 0) / 3).sort((m, n) => m - n);
    const spread = lum[Math.floor(lum.length * 0.99)]! - lum[Math.floor(lum.length * 0.1)]!;
    console.log(`[in-practice] on-globe-far: ${pts.length} region samples, ${(100 * flat).toFixed(1)}% static blue, luminance spread ${spread.toFixed(0)}`);
    expect(flat, "the static light blue does not show through").toBeLessThan(0.05);
    expect(spread, "graticule lines over the ground").toBeGreaterThan(40);
    // the route: dashes along i.along (bright amber and its dim quarter), not the static line's one plain amber
    const route = await page.evaluate(() => {
      const map = (document.querySelector('section.classic[data-classic="on-globe-far"]') as Section).__maps!.live;
      const line = (map.getSource("route") as any).serialize().data.geometry.coordinates as Array<[number, number]>;
      const canvas = map.getCanvas();
      const out: Array<{ x: number; y: number }> = [];
      // along each segment as it is drawn: straight in Mercator (its tile units), so latitude by its Mercator y
      const my = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
      const lat = (y: number) => ((2 * Math.atan(Math.exp(y)) - Math.PI / 2) * 180) / Math.PI;
      for (let k = 0; k + 1 < line.length; k++) {
        for (let t = 0; t < 1; t += 0.1) {
          const y = my(line[k]![1]) + t * (my(line[k + 1]![1]) - my(line[k]![1]));
          const at = [line[k]![0] + t * (line[k + 1]![0] - line[k]![0]), lat(y)];
          const p = map.project(at);
          if (p.x > 4 && p.y > 4 && p.x < canvas.clientWidth - 4 && p.y < canvas.clientHeight - 4) {
            // not behind a tower
            if (!map.queryRenderedFeatures([p.x, p.y], { layers: ["metros"] }).length) out.push({ x: p.x, y: p.y });
          }
        }
      }
      return out;
    });
    expect(route.length, "the route in view").toBeGreaterThan(60);
    // a dash: amber (#ffd166, dimmer off the stroke's centre); a gap: its quarter, red over blue, darker than any dash
    const bright = route.filter((p) => at(img, p)[0] > 170).length / route.length;
    const dim = route.filter((p) => {
      const [r, , b] = at(img, p);
      return r > 30 && r < 100 && r > b;
    }).length / route.length;
    console.log(`[in-practice] on-globe-far: ${route.length} route samples, ${(100 * bright).toFixed(1)}% bright dashes, ${(100 * dim).toFixed(1)}% dim gaps`);
    expect(bright, "the route's dashes").toBeGreaterThan(0.25);
    expect(dim, "the gaps between them: the effect, not the static amber line").toBeGreaterThan(0.15);
    // the towers, at the document's own tilted camera: bands (orange #ff8a3d and purple #7a2e8f, shaded) and a pale-yellow roof, not the static grey
    await look(tilted);
    const tall = await shot(page, "on-globe-far");
    const towers = await page.evaluate(() => {
      const map = (document.querySelector('section.classic[data-classic="on-globe-far"]') as Section).__maps!.live;
      const canvas = map.getCanvas();
      const out: Array<{ x: number; y: number }> = [];
      for (let y = 2; y < canvas.clientHeight - 2; y += 2) {
        for (let x = 2; x < canvas.clientWidth - 2; x += 2) {
          if (map.queryRenderedFeatures([x, y], { layers: ["metros"] }).length) out.push({ x, y });
        }
      }
      return out;
    });
    const grey = towers.filter((p) => {
      const [r, g, b] = at(tall, p);
      return Math.abs(r - g) < 10 && Math.abs(g - b) < 10 && r > 60;
    }).length / Math.max(1, towers.length);
    const orange = towers.filter((p) => {
      const [r, g, b] = at(tall, p);
      return r > g + 40 && g > b;
    }).length / Math.max(1, towers.length);
    const purple = towers.filter((p) => {
      const [r, g, b] = at(tall, p);
      return b > g + 20 && r > g + 20;
    }).length / Math.max(1, towers.length);
    console.log(`[in-practice] on-globe-far: ${towers.length} tower samples, ${(100 * grey).toFixed(1)}% static grey, ${(100 * orange).toFixed(1)}% orange, ${(100 * purple).toFixed(1)}% purple bands`);
    expect(towers.length, "the towers in view").toBeGreaterThan(40);
    expect(grey, "the static grey does not show").toBeLessThan(0.05);
    expect(orange, "the bands' orange").toBeGreaterThan(0.05);
    expect(purple, "... and purple: bands up the walls").toBeGreaterThan(0.05);
    expect(log.warnings.filter((w) => w.includes("[effects]")), "neither map warns").toEqual([]);

    // the near map zoomed out to the sphere: the region and the buildings' effect keep drawing, without a warning
    await page.evaluate(async () => {
      const map = (document.querySelector('section.classic[data-classic="on-globe"]') as Section).__maps!.live;
      map.jumpTo({ zoom: 3, pitch: 0 });
      await new Promise((r) => map.once("idle", r));
      await new Promise((r) => setTimeout(r, 500));
      await new Promise((r) => { map.once("idle", r); map.triggerRepaint(); });
    });
    expect(await variant("on-globe")).not.toBe("mercator");
    const out = await stateOf(page, "on-globe");
    expect(out.attached).toEqual([
      { type: "blueprint", layerId: "region", active: true },
      { type: "blueprint", layerId: "buildings", active: true },
    ]);
    expect(out.opacity).toEqual({ region: 0, buildings: 0 });
    expect(log.warnings.filter((w) => w.includes("[effects]")), "no warning on the sphere").toEqual([]);
    expect(log.errors).toEqual([]);
  });

  test("texture origins: a refused atlas is never requested and the buildings draw static with one warning; an allowed one draws", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const log = await guard(page);
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });

    await show(page, "texture-refused");
    const live = page.locator('section.classic[data-classic="texture-refused"] ml-map');
    expect(await live.getAttribute("allowed-origins")).toBe("https://tiles.openfreemap.org");
    const reason =
      "texture \"u_atlas\": `https://refused.example/hatch-atlas.png` wasn't requested: " +
      "its origin, https://refused.example, isn't in the page's allowed origins (`allowed-origins` on <ml-map>, `allowedOrigins` on the Astro components).";
    const refused = await stateOf(page, "texture-refused");
    expect(refused.badge).toBe("static");
    expect(refused.attached).toEqual([{ type: "tonal-hatch", layerId: "buildings", active: false, reason }]);
    expect(refused.notice).toContain(reason);
    expect(refused.opacity).toEqual({ buildings: undefined });
    expect(refused.fxLayers).toEqual([]);
    expect(log.warnings.filter((w) => w.includes(reason))).toHaveLength(1);
    await page.waitForTimeout(500);
    expect(log.refused).toEqual([]);

    await show(page, "texture-allowed");
    const on = await stateOf(page, "texture-allowed");
    expect(on.badge).toBe("on");
    expect(on.attached).toEqual([{ type: "tonal-hatch", layerId: "buildings", active: true }]);
    expect(on.opacity).toEqual({ buildings: 0 });
    expect(on.fxLayers).toEqual(["buildings::fx-tonal-hatch"]);
    expect(log.requested.some((u) => u.endsWith("/classics/crosshatch/hatch-atlas.png"))).toBe(true);

    expect(log.refused).toEqual([]);
    expect(log.warnings.filter((w) => w.includes("[effects]"))).toHaveLength(1);
    expect(log.errors).toEqual([]);
  });
});
