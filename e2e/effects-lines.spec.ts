/**
 * The line backend (ml-3mwb U9, R16, AE11) — browser verification, which is
 * also the demo (examples/verification/effects/index.html?doc=lines|roads).
 *
 * @remarks
 * Hermetic: lines.yaml is inline GeoJSON over the local background style
 * (two lines across the tile seams that meet at the map's centre at z16.5,
 * and a zigzag clear of both); roads.yaml the vendored lower-Manhattan
 * OpenMapTiles fixture (OpenStreetMap, ODbL), centred where four z14 tiles
 * meet. What only a real map proves:
 *
 *  1. spike S3, stroke parity: an effect painting the static line's colour
 *     covers the static line's pixels — `unmatchedPixels(radius 1, tol 24)`
 *     ≤ 1.5% of the stroke pixels at z14, z15.9 and z17 (width ramps by
 *     class, round joins and caps). The go threshold: replace mode, the
 *     static line hidden with `line-opacity: 0`;
 *  2. spike S3, additive joints: an additive effect's joints are no
 *     brighter than its segments' interior (+ 3/255): each joint is drawn by
 *     one segment;
 *  3. AE11: `i.along` is continuous across a tile seam — a straight line's
 *     phase either side of the seam agrees within 1 px;
 *  4. `i.across` runs −1 (right) … +1 (left), symmetric about the centre;
 *  5. R19: an animated line effect repaints while visible, schedules
 *     nothing in a hidden tab, and under reduced motion draws still frames;
 *  6. the backend is a lazy entry: fetched by a page with a line effect,
 *     never by one without;
 *  7. a static line with a dash is not drawn by the backend: absence, one
 *     warning, the static dash renders;
 *  8. detaching restores the static line;
 *  9. maplibre-gl 4: absence with one warning, the static line renders;
 * 10. the static line's lifecycle: hidden by the page the effect stops
 *     drawing; after a WebGL context loss it draws again, frame unchanged;
 * 11. `i.camera` on a line is MapLibre's camera (shared/pipeline.ts
 *     cameraMetres, as on extrusions and fills), not (0, 0, 0).
 *
 * Spike S3's numbers (ml-3mwb U9, the go/no-go for replace mode) print as
 * `[lines] S3 …`. maplibre-gl 6 slices tiles past a source's maxzoom and
 * re-encodes them, and those bytes drift from what MapLibre draws
 * (backends/shared/adapter.ts), so the threshold is measured with
 * `zoomLevelsToOverscale: 22` (overscaling, as maplibre-gl 5 does) and the
 * default slicing is recorded beside it as a tripwire.
 */
import { test, expect, type Page } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { unmatchedPixels } from "./pixels";

const MAPLIBRE_DIR = process.env.VERIFY_MAPLIBRE_DIR ?? join(process.cwd(), "node_modules/maplibre-gl");
const VENDOR_VERSION: string = JSON.parse(readFileSync(join(MAPLIBRE_DIR, "package.json"), "utf8")).version;
const VENDOR_MAJOR = Number(VENDOR_VERSION.split(".")[0]);
const V5 = VENDOR_MAJOR >= 5;
const PAGE = "/examples/verification/effects/index.html";

/** lines.yaml's geometry. */
const AVENUE: [[number, number], [number, number]] = [[-74.0064, 40.704], [-74.0016, 40.705]];
const ZIGZAG: Array<[number, number]> = [[-74.0064, 40.7066], [-74.0058, 40.706], [-74.0052, 40.7067], [-74.0047, 40.7061], [-74.0043, 40.7066]];
/** The vertical tile seam the avenue crosses (z16 tile x 19296's west edge). */
const SEAM_LNG = -74.00390625;
const GROUND_LINES = [0x1c, 0x1c, 0x1c];
const GROUND_ROADS = [0x10, 0x14, 0x18];

test.use({ viewport: { width: 800, height: 600 } });
test.describe.configure({ mode: "serial" });

async function guard(page: Page): Promise<{ errors: string[]; warnings: string[] }> {
  const errors: string[] = [];
  const warnings: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
    if (m.type() === "warning" && m.text().startsWith("[effects]")) warnings.push(m.text());
  });
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url) || /^(data|blob):/.test(url)) return route.continue();
    errors.push(`external request (suite must stay hermetic): ${url}`);
    return route.abort();
  });
  return { errors, warnings };
}

async function open(page: Page, query: string): Promise<void> {
  await page.goto(`${PAGE}?${query}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (window as any).__fx?.ready, undefined, { timeout: 60_000 });
  await page.evaluate(async () => {
    const s = (window as any).__fx;
    await s.whenEffectsReady();
    await s.idle();
    await new Promise((r) => setTimeout(r, 300));
  });
}

const withEffect = (doc: string, block: Record<string, unknown>, extra = "") =>
  `doc=${doc}&effect=${encodeURIComponent(JSON.stringify(block))}${extra}`;

/** The canvas without the HUD (it is hidden for the screenshot). */
async function shot(page: Page): Promise<PNG> {
  await page.evaluate(() => {
    const hud = document.getElementById("hud");
    if (hud) hud.style.visibility = "hidden";
  });
  return PNG.sync.read(await page.locator("canvas.maplibregl-canvas").screenshot());
}

async function project(page: Page, points: Array<[number, number]>): Promise<Array<[number, number]>> {
  return page.evaluate((pts) => {
    const map = (window as any).__fx.map;
    return pts.map((ll) => {
      const p = map.project(ll);
      return [p.x, p.y];
    });
  }, points);
}

const px = (img: PNG, x: number, y: number): [number, number, number] => {
  const i = (Math.round(y) * img.width + Math.round(x)) * 4;
  return [img.data[i]!, img.data[i + 1]!, img.data[i + 2]!];
};
const near = (a: readonly number[], b: readonly number[], tol: number) => a.every((v, i) => Math.abs(v - b[i]!) <= tol);

const lineState = (page: Page, layer: string) =>
  page.evaluate((id) => {
    const s = (window as any).__fx;
    const order: string[] = s.map.getLayersOrder();
    return {
      order,
      opacity: s.map.getPaintProperty(id, "line-opacity"),
      effects: s.effects().map((e: any) => ({
        layerId: e.layerId,
        type: e.type,
        active: e.active,
        reason: e.reason,
        customLayerId: e.handle?.customLayerId,
        stats: { ...e.handle?.stats },
        seams: e.handle?.debug?.seams?.() ?? null,
      })),
    };
  }, layer);

test.describe(`line backend on maplibre-gl ${VENDOR_VERSION}`, () => {
  test.skip(!V5, `the line backend needs maplibre-gl 5 (vendor is ${VENDOR_VERSION}); test 9 covers the v4 posture`);

  /** Unmatched pixels between the effect's frame and the static frame, and the static strokes' pixel count. */
  async function parity(page: Page, query: string, z: number) {
    await open(page, `doc=roads&z=${z}${query}`);
    const state = await lineState(page, "roads");
    const [fx] = state.effects;
    expect(fx).toMatchObject({ layerId: "roads", type: "line-solid", active: true, customLayerId: "roads::fx-line-solid" });
    expect(fx.stats.placementOk).toBe(1);
    expect(fx.stats.tilesDrawn).toBeGreaterThan(0);
    expect(fx.stats.segments).toBeGreaterThan(100);
    expect(state.order[state.order.indexOf("roads::fx-line-solid") - 1]).toBe("roads");
    expect(state.opacity).toBe(0); // replace mode: the static line is hidden
    const live = await shot(page);
    await open(page, `doc=roads&z=${z}&fx=0${query}`);
    const still = await shot(page);
    let stroke = 0;
    for (let i = 0; i < still.data.length; i += 4) {
      const d = Math.hypot(still.data[i]! - GROUND_ROADS[0]!, still.data[i + 1]! - GROUND_ROADS[1]!, still.data[i + 2]! - GROUND_ROADS[2]!);
      if (d > 24) stroke++;
    }
    const unmatched = unmatchedPixels(live, still, { radius: 1, tolerance: 24 });
    if (process.env.LINES_DUMP) {
      writeFileSync(join(process.env.LINES_DUMP, `live-${z}${query ? "-q" : ""}.png`), PNG.sync.write(live));
      writeFileSync(join(process.env.LINES_DUMP, `still-${z}${query ? "-q" : ""}.png`), PNG.sync.write(still));
    }
    expect(stroke).toBeGreaterThan(5000);
    return { unmatched, stroke, share: unmatched / stroke, segments: fx.stats.segments, matched: fx.seams?.matched ?? 0 };
  }

  test("1. S3: the effect's strokes are the static line's — width, joins and caps — at z14, z15.9 and z17", async ({ page }) => {
    const { errors } = await guard(page);
    const results: string[] = [];
    // Parity of the stroke itself: from the bytes MapLibre draws. maplibre-gl 6
    // by default SLICES tiles past the source's maxzoom (z14) and re-encodes
    // them, and the re-encoded raw bytes the backend reads drift a few tile
    // units from what MapLibre draws (adapter.ts) — so the threshold is
    // measured with `zoomLevelsToOverscale: 22` (overscaling, as maplibre-gl 5
    // always does), and the default slicing is recorded as a tripwire.
    const overscale = `&mapopt=${encodeURIComponent(JSON.stringify({ zoomLevelsToOverscale: 22 }))}`;
    for (const z of [14, 15.9, 17]) {
      const r = await parity(page, overscale, z);
      results.push(`z${z}: ${r.unmatched}/${r.stroke} stroke px unmatched (${(r.share * 100).toFixed(3)}%; ${r.segments} segments, ${r.matched} seam matches)`);
      if (z >= 15) expect(r.matched, "the along stitch matched pieces across the z14 seams").toBeGreaterThan(10);
      expect(r.share, `z${z}`).toBeLessThanOrEqual(0.015);
    }
    if (VENDOR_MAJOR >= 6) {
      for (const z of [15.9, 17]) {
        const r = await parity(page, "", z);
        results.push(`z${z} sliced (maplibre-gl 6 default): ${r.unmatched}/${r.stroke} (${(r.share * 100).toFixed(3)}%)`);
        // the slices' sub-pixel drift, not the stroke: a tripwire, not the S3 threshold
        expect(r.share, `z${z} sliced`).toBeLessThanOrEqual(0.04);
      }
    }
    console.log(`[lines] S3 parity: ${results.join("; ")}`);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("2. S3: an additive effect does not double at a joint", async ({ page }) => {
    const { errors } = await guard(page);
    await open(page, withEffect("lines", { type: "line-glow", level: 0.2 }));
    const img = await shot(page);
    const pts = await project(page, ZIGZAG);
    // the segments' interior: the middle of each segment, on the centre line
    const interior = pts.slice(1).map((b, k) => {
      const a = pts[k]!;
      return px(img, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2)[0];
    });
    const level = Math.max(...interior);
    expect(Math.min(...interior)).toBeGreaterThanOrEqual(level - 1);
    expect(level).toBeGreaterThan(GROUND_LINES[0]! + 40); // 0.2 added over the ground
    let worst = 0;
    for (const [jx, jy] of pts.slice(1, -1)) {
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          if (dx * dx + dy * dy > 16) continue;
          worst = Math.max(worst, px(img, jx + dx, jy + dy)[0]);
        }
      }
    }
    console.log(`[lines] S3 additive joints: interior ${level}/255, worst within 4 px of a joint ${worst}/255 (doubled would be ~${2 * level - GROUND_LINES[0]!})`);
    expect(worst).toBeLessThanOrEqual(level + 3);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("3. AE11: i.along is continuous across a tile seam (the phase either side agrees within 1 px)", async ({ page }) => {
    const { errors } = await guard(page);
    const PERIOD = 100; // metres
    await open(page, withEffect("lines", { type: "line-along", period: PERIOD }));
    const state = await lineState(page, "lines");
    expect(state.effects[0].seams.matched).toBeGreaterThan(0);
    const img = await shot(page);
    const [a, b] = await project(page, AVENUE);
    const metresPerPx = await page.evaluate(() => {
      const map = (window as any).__fx.map;
      const c = map.getCenter();
      return (40075016.68557849 * Math.cos((c.lat * Math.PI) / 180)) / (512 * 2 ** map.getZoom());
    });
    // where the avenue crosses the seam, as a parameter along it
    const u = (SEAM_LNG - AVENUE[0][0]) / (AVENUE[1][0] - AVENUE[0][0]);
    const len = Math.hypot(b![0] - a![0], b![1] - a![1]);
    const dir = [(b![0] - a![0]) / len, (b![1] - a![1]) / len];
    const seam = [a![0] + u * (b![0] - a![0]), a![1] + u * (b![1] - a![1])];
    const sample = (k: number) => px(img, seam[0]! + dir[0]! * k, seam[1]! + dir[1]! * k)[0];
    const unwrap = (vs: number[]) => {
      const out = [vs[0]!];
      for (let i = 1; i < vs.length; i++) {
        let d = vs[i]! - vs[i - 1]!;
        if (d < -128) d += 256;
        if (d > 128) d -= 256;
        out.push(out[i - 1]! + d);
      }
      return out;
    };
    const fit = (xs: number[], ys: number[]) => {
      const n = xs.length, mx = xs.reduce((s, x) => s + x, 0) / n, my = ys.reduce((s, y) => s + y, 0) / n;
      const slope = xs.reduce((s, x, i) => s + (x - mx) * (ys[i]! - my), 0) / xs.reduce((s, x) => s + (x - mx) ** 2, 0);
      return (x: number) => my + slope * (x - mx);
    };
    // 6..60 px before and after the seam (clear of the 1-px band on it)
    const before = Array.from({ length: 55 }, (_, i) => -60 + i);
    const after = Array.from({ length: 55 }, (_, i) => 6 + i);
    const all = unwrap([...before, ...after].map(sample));
    const left = fit(before, all.slice(0, before.length));
    const right = fit(after, all.slice(before.length));
    const levelsPerPx = (255 * metresPerPx) / PERIOD;
    const jumpPx = Math.abs(left(0) - right(0)) / levelsPerPx;
    console.log(
      `[lines] AE11: along phase at the seam ${left(0).toFixed(2)} vs ${right(0).toFixed(2)} (/255; ${levelsPerPx.toFixed(2)} levels per px) → ${jumpPx.toFixed(3)} px apart; ${state.effects[0].seams.matched} seam matches`
    );
    expect(jumpPx).toBeLessThanOrEqual(1);
    // and the ramp has the right slope: metres along per pixel along
    const slope = (right(50) - right(10)) / 40;
    expect(slope / levelsPerPx).toBeGreaterThan(0.95);
    expect(slope / levelsPerPx).toBeLessThan(1.05);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("4. i.across runs −1 on the right to +1 on the left, symmetric about the centre line", async ({ page }) => {
    const { errors } = await guard(page);
    await open(page, withEffect("lines", { type: "line-along", period: 100 }));
    const img = await shot(page);
    const [a, b] = await project(page, AVENUE);
    const len = Math.hypot(b![0] - a![0], b![1] - a![1]);
    const d = [(b![0] - a![0]) / len, (b![1] - a![1]) / len];
    // screen y points down: the left of the direction of travel is (d.y, -d.x)
    const left = [d[1]!, -d[0]!];
    const HW = 7; // line-width 14
    // Columns across the stroke a quarter and a third of the way along
    // (clear of the seam): each pixel's green against its centre's signed
    // distance from the line (left positive), inside the stroke's flat part.
    const samples: Array<[number, number]> = [];
    for (const at of [0.25, 0.33]) {
      const cx = Math.round(a![0] + at * (b![0] - a![0]));
      const cy = a![1] + ((cx + 0.5 - a![0]) / (b![0] - a![0])) * (b![1] - a![1]);
      for (let y = Math.floor(cy) - 9; y <= Math.ceil(cy) + 9; y++) {
        const dist = (y + 0.5 - cy) * left[1]!; // the line point above/below is (cx + 0.5, cy)
        if (Math.abs(dist) > HW - 1.5) continue;
        samples.push([dist, px(img, cx, y)[1]]);
      }
    }
    const n = samples.length;
    const mx = samples.reduce((s, [x]) => s + x, 0) / n, my = samples.reduce((s, [, y]) => s + y, 0) / n;
    const slope = samples.reduce((s, [x, y]) => s + (x - mx) * (y - my), 0) / samples.reduce((s, [x]) => s + (x - mx) ** 2, 0);
    const at0 = my - slope * mx;
    const worst = Math.max(...samples.map(([x, y]) => Math.abs(y - (at0 + slope * x))));
    console.log(
      `[lines] i.across: ${n} px across the stroke; green = ${at0.toFixed(1)} + ${slope.toFixed(2)}·d (ideal 127.5 + ${(127.5 / HW).toFixed(2)}·d), worst residual ${worst.toFixed(1)}/255`
    );
    expect(n).toBeGreaterThanOrEqual(16);
    // 0 on the centre line, ±1 at the stroke's edges (left +), linear between
    expect(Math.abs(at0 - 127.5)).toBeLessThanOrEqual(4);
    expect(slope * HW).toBeGreaterThan(127.5 * 0.92);
    expect(slope * HW).toBeLessThan(127.5 * 1.08);
    expect(worst).toBeLessThanOrEqual(4);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("5. R19: an animated line effect repaints while visible, schedules nothing hidden, and is still under reduced motion", async ({ page }) => {
    const { errors } = await guard(page);
    await open(page, withEffect("lines", { type: "line-pulse" }));
    const countFor = (ms: number) =>
      page.evaluate(async (dt) => {
        const s = (window as any).__fx;
        s.counters.reset();
        await new Promise((r) => setTimeout(r, dt));
        return { triggerRepaint: s.counters.triggerRepaint, raf: s.counters.raf };
      }, ms);
    expect((await countFor(1000)).triggerRepaint).toBeGreaterThan(3);
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.evaluate(() => new Promise((r) => setTimeout(r, 200)));
    const hidden = await countFor(2000);
    console.log(`[lines] hidden 2 s: ${JSON.stringify(hidden)}`);
    expect(hidden.triggerRepaint).toBe(0);
    expect(hidden.raf).toBeLessThanOrEqual(2);
    expect(await page.evaluate(() => (window as any).__fx.effects()[0].handle.debug.animation())).toMatchObject({ running: false, hidden: true });

    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, withEffect("lines", { type: "line-pulse" }));
    const still = await countFor(1500);
    const one = await shot(page);
    await page.evaluate(() => new Promise((r) => setTimeout(r, 1000)));
    const two = await shot(page);
    let differ = 0;
    for (let i = 0; i < one.data.length; i++) if (one.data[i] !== two.data[i]) differ++;
    console.log(`[lines] reduced motion: ${JSON.stringify(still)}, ${differ} bytes differ 1 s apart`);
    expect(still.triggerRepaint).toBe(0);
    expect(differ).toBe(0);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("6. the backend is a lazy entry: fetched once by a page with a line effect, never by one without", async ({ page }) => {
    const { errors } = await guard(page);
    const fetched: string[] = [];
    page.on("request", (r) => {
      if (/\/backends\/lines/.test(r.url())) fetched.push(r.url());
    });
    await open(page, "doc=crosshatch");
    expect(fetched).toEqual([]);
    await open(page, "doc=lines");
    expect(fetched.filter((u) => u.endsWith("/packages/effects/dist/backends/lines.browser.js"))).toHaveLength(1);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("7. a dashed static line is not the backend's to draw: absence, one warning, the static dash renders", async ({ page }) => {
    const { errors, warnings } = await guard(page);
    await open(page, `doc=lines&paint=${encodeURIComponent(JSON.stringify({ "line-dasharray": [1, 3] }))}`);
    const state = await lineState(page, "lines");
    expect(state.effects).toHaveLength(1);
    expect(state.effects[0]).toMatchObject({ active: false, reason: "line-dasharray is not drawn by the line backend; the static dash shows" });
    expect(state.order.some((id) => id.includes("::fx-"))).toBe(false);
    expect(state.opacity).toBeUndefined();
    expect(warnings.filter((w) => w.includes("line-dasharray"))).toHaveLength(1);
    // the dash: along the avenue the static stroke alternates with the ground
    const img = await shot(page);
    const [a, b] = await project(page, AVENUE);
    let on = 0, off = 0;
    for (let k = 0.3; k < 0.45; k += 0.002) {
      const c = px(img, a![0] + k * (b![0] - a![0]), a![1] + k * (b![1] - a![1]));
      if (c[0] > 200) on++;
      else if (near(c, GROUND_LINES, 8)) off++;
    }
    expect(on).toBeGreaterThan(10);
    expect(off).toBeGreaterThan(5);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("8. detaching restores the static line", async ({ page }) => {
    const { errors } = await guard(page);
    await open(page, withEffect("lines", { type: "line-solid", color: "#ff0000" }));
    const [a, b] = await project(page, AVENUE);
    let img = await shot(page);
    // the avenue's quarter point, away from the seam
    const q = [a![0] + 0.25 * (b![0] - a![0]), a![1] + 0.25 * (b![1] - a![1])];
    expect(near(px(img, q[0]!, q[1]!), [255, 0, 0], 3), `effect: ${px(img, q[0]!, q[1]!)}`).toBe(true);
    const after = await page.evaluate(async () => {
      const s = (window as any).__fx;
      for (const e of s.effects()) e.detach();
      await s.idle();
      return {
        fxLayers: (s.map.getLayersOrder() as string[]).filter((id) => id.includes("::fx-")).length,
        opacity: s.map.getPaintProperty("lines", "line-opacity") ?? null,
      };
    });
    expect(after).toEqual({ fxLayers: 0, opacity: null });
    img = await shot(page);
    expect(near(px(img, q[0]!, q[1]!), [255, 255, 255], 3), `static: ${px(img, q[0]!, q[1]!)}`).toBe(true);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("10. the static line's lifecycle: hidden by the page the effect stops; after a WebGL context loss it draws again, the frame unchanged", async ({ page }) => {
    const { errors } = await guard(page);
    await open(page, withEffect("lines", { type: "line-solid", color: "#ff0000" }));
    const [a, b] = await project(page, AVENUE);
    const q = [a![0] + 0.25 * (b![0] - a![0]), a![1] + 0.25 * (b![1] - a![1])];
    const before = await shot(page);
    expect(near(px(before, q[0]!, q[1]!), [255, 0, 0], 3)).toBe(true);
    const hidden = await page.evaluate(async () => {
      const s = (window as any).__fx;
      s.map.setLayoutProperty("lines", "visibility", "none");
      await s.idle();
      return s.effects()[0].handle.stats.tilesDrawn;
    });
    expect(hidden).toBe(0);
    expect(near(px(await shot(page), q[0]!, q[1]!), GROUND_LINES, 3)).toBe(true);
    const restored = await page.evaluate(async () => {
      const s = (window as any).__fx;
      const map = s.map;
      map.setLayoutProperty("lines", "visibility", "visible");
      await s.idle();
      const ext = map.getCanvas().getContext("webgl2").getExtension("WEBGL_lose_context");
      const lost = new Promise((r) => map.once("webglcontextlost", r));
      ext.loseContext();
      await lost;
      await new Promise((r) => setTimeout(r, 200));
      const back = new Promise((r) => map.once("webglcontextrestored", r));
      ext.restoreContext();
      await back;
      const deadline = performance.now() + 30_000;
      while (performance.now() < deadline) {
        const e = s.effects()[0];
        if ((map.getLayersOrder() as string[]).includes(e.handle.customLayerId) && e.handle.stats.tilesDrawn > 0 && map.loaded()) break;
        await s.idle();
        await new Promise((r) => setTimeout(r, 100));
      }
      await s.whenEffectsReady();
      await s.idle();
      const order: string[] = map.getLayersOrder();
      const e = s.effects()[0];
      return { active: e.active, below: order[order.indexOf(e.handle.customLayerId) - 1], opacity: map.getPaintProperty("lines", "line-opacity") };
    });
    expect(restored).toEqual({ active: true, below: "lines", opacity: 0 });
    const after = await shot(page);
    let changed = 0;
    for (let i = 0; i < before.data.length; i += 4) {
      if (Math.max(Math.abs(before.data[i]! - after.data[i]!), Math.abs(before.data[i + 1]! - after.data[i + 1]!), Math.abs(before.data[i + 2]! - after.data[i + 2]!)) > 2) changed++;
    }
    console.log(`[lines] context restore: ${changed} px differ by > 2`);
    expect(changed).toBeLessThan(before.width * before.height * 0.001);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("11. R6 on a line: i.camera is MapLibre's camera, not (0, 0, 0) as before", async ({ page }) => {
    const { errors } = await guard(page);
    await open(page, `${withEffect("lines", { type: "line-camera" })}&p=60`);
    const cam = await page.evaluate(() => {
      const s = (window as any).__fx;
      // MapLibre's own camera altitude, as e2e/effects-attributes.spec.ts R6 reads it
      const tr = s.map._camera?.transform ?? s.map.transform;
      const pc = tr ? null : s.map._camera.projectedCamera;
      const alt = tr ? tr.getCameraAltitude() : (Math.cos(pc.pitchInRadians) * pc.cameraToCenterDistance) / pc.pixelsPerMeter + pc.elevation;
      return { uploaded: s.effects()[0].handle.debug.camera() as number[], alt };
    });
    console.log(`[lines] i.camera ${cam.uploaded.map((v) => v.toFixed(0)).join(", ")} m; MapLibre's altitude ${cam.alt.toFixed(0)} m`);
    expect(cam.uploaded[2]).toBeGreaterThan(0);
    expect(Math.abs(cam.uploaded[2]! - cam.alt) / cam.alt).toBeLessThan(0.02);
    // the strokes are drawn grey by distance, not black (a zero camera at the anchor would read ~0 at the centre)
    const [a, b] = await project(page, AVENUE);
    const img = await shot(page);
    const q = px(img, Math.round(a![0] + 0.25 * (b![0] - a![0])), Math.round(a![1] + 0.25 * (b![1] - a![1])));
    expect(q[0], `stroke ${q}`).toBeGreaterThan(20);
    expect(errors, errors.join("\n")).toEqual([]);
  });
});

test("9. maplibre-gl 4: the line effect declares absence with one warning and the static line renders", async ({ page }) => {
  test.skip(V5, "v4-leg-only: on maplibre-gl 5 the line backend draws (tests 1–8)");
  const { errors, warnings } = await guard(page);
  await open(page, "doc=lines");
  const state = await lineState(page, "lines");
  expect(state.effects).toHaveLength(1);
  expect(state.effects[0].active).toBe(false);
  expect(state.effects[0].reason).toMatch(/maplibre-gl 5/);
  expect(state.opacity).toBeUndefined();
  expect(state.order.some((id) => id.includes("::fx-"))).toBe(false);
  expect(warnings.filter((w) => w.includes('on "lines" is not drawn'))).toHaveLength(1);
  const img = await shot(page);
  const [a, b] = await project(page, AVENUE);
  const q = [a![0] + 0.25 * (b![0] - a![0]), a![1] + 0.25 * (b![1] - a![1])];
  expect(near(px(img, q[0]!, q[1]!), [255, 255, 255], 3)).toBe(true);
  expect(errors, errors.join("\n")).toEqual([]);
});
