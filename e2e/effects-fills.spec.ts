/**
 * The fills backend (ml-3mwb U10, R17) — browser verification, which is
 * also the demo (examples/verification/effects/index.html?doc=park|fills).
 *
 * @remarks
 * Hermetic: park.yaml is inline GeoJSON over the local background style,
 * fills.yaml the vendored lower-Manhattan OpenMapTiles fixture
 * (OpenStreetMap, ODbL). park.yaml's park lies over the north-west corner of
 * tile 16/19296/24642, so at zoom 16.5 a vertical and a horizontal tile seam
 * cross it at the map's centre. What only a real map proves:
 *
 *  1. a canopy effect draws inside the polygon and nowhere else: the hole
 *     (the pond), the car park the static filter leaves out and the ground
 *     outside all stay the background; the static fill is hidden and the
 *     `::fx-` layer sits in its slot;
 *  2. the effect's silhouette is the static fill's (`unmatchedPixels`
 *     within 1 px ≤ 1% of the fill's pixels);
 *  3. `i.world` is continuous across both tile seams: a texture made of it
 *     has no step at either seam;
 *  4. a translucent fill shows no seam line (polygons are clipped to the
 *     tile square, so the buffer is never drawn twice);
 *  5. the shared animation policy (R19): an animated fill effect repaints
 *     while visible and schedules nothing in a hidden tab;
 *  6. the backend is a lazy entry: a page without a fill effect never
 *     fetches `backends/fills.browser.js`;
 *  7. on the OpenMapTiles fixture both fill effects attach and draw, and
 *     detaching restores the static layers — the parks' authored
 *     `fill-opacity: 0.7` exactly;
 *  8. maplibre-gl 4: the effect declares absence with one warning and the
 *     static fill renders (KTD16);
 *  9. WebGL context loss (ml-o6il): after restore both fill effects draw
 *     again, the frame matches the pre-loss frame, and detach still gives
 *     the parks their authored 0.7 (not the 0 the rebuilt style was
 *     serialized with);
 * 10. the page edits the static fill while the effect draws: hidden
 *     (`visibility: none`) the effect stops drawing, shown it draws again;
 *     a new filter is followed; a new opacity keeps the static fill hidden
 *     and is what detach restores;
 * 11. per-feature values (ml-3mwb.2): an effect binding `tint` draws Seam
 *     Park in its tint and Pier Lawn (no tint) in a colour from its
 *     `i.feature` hash — each one colour in every tile it crosses, one hash
 *     per park across all their pieces, the two parks told apart;
 * 12. `i.camera` on a fill (ml-k0vg) is MapLibre's camera: its altitude
 *     matches MapLibre's flat and pitched, and pitched the park's near
 *     (south) side is nearer the eye than its far side.
 */
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";

// e2e/server.mjs serves VERIFY_MAPLIBRE_DIR when set (another major, locally)
const MAPLIBRE_DIR = process.env.VERIFY_MAPLIBRE_DIR ?? join(process.cwd(), "node_modules/maplibre-gl");
const VENDOR_VERSION: string = JSON.parse(readFileSync(join(MAPLIBRE_DIR, "package.json"), "utf8")).version;
const V5 = Number(VENDOR_VERSION.split(".")[0]) >= 5;
const PAGE = "/examples/verification/effects/index.html";

/** park.yaml's geometry: the corner both seams pass through, and probe points. */
const SEAM = { lng: -74.00390625, lat: 40.7056279382059 };
const PROBES = {
  insideSW: [-74.0050, 40.7050],
  insideSE: [-74.0028, 40.7049],
  insideNW: [-74.0052, 40.7063],
  pond: [-74.0030718, 40.7062317],
  carPark: [-74.0066372, 40.7040179],
  outside: [-74.0068, 40.7058],
} as const;
const STATIC_GREEN = [0x5a, 0x8f, 0x4e];
const GROUND = [0x1c, 0x1c, 0x1c];

test.use({ viewport: { width: 800, height: 600 } });
test.describe.configure({ mode: "serial" });

/** Fail the test on any page error or off-origin request (hermeticity). */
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

const withEffect = (block: Record<string, unknown>) => `doc=park&effect=${encodeURIComponent(JSON.stringify(block))}`;

async function shot(page: Page): Promise<PNG> {
  return PNG.sync.read(await page.locator("canvas.maplibregl-canvas").screenshot());
}

/** Canvas pixel of a [lng, lat] (CSS px = device px at the default scale factor). */
async function project(page: Page, points: Record<string, readonly [number, number]>) {
  return page.evaluate((pts) => {
    const map = (window as any).__fx.map;
    return Object.fromEntries(
      Object.entries(pts).map(([k, ll]) => {
        const p = map.project(ll as [number, number]);
        return [k, [Math.round(p.x), Math.round(p.y)]];
      })
    ) as Record<string, [number, number]>;
  }, points as Record<string, [number, number]>);
}

const px = (img: PNG, x: number, y: number): [number, number, number] => {
  const i = (y * img.width + x) * 4;
  return [img.data[i]!, img.data[i + 1]!, img.data[i + 2]!];
};
const near = (a: readonly number[], b: readonly number[], tol: number) => a.every((v, i) => Math.abs(v - b[i]!) <= tol);

/** Per-channel standard deviation, summed, over a square patch. */
function patchSpread(img: PNG, cx: number, cy: number, r = 20): number {
  const sums = [0, 0, 0], sq = [0, 0, 0];
  let n = 0;
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      const c = px(img, x, y);
      for (let k = 0; k < 3; k++) {
        sums[k]! += c[k]!;
        sq[k]! += c[k]! * c[k]!;
      }
      n++;
    }
  }
  return [0, 1, 2].reduce((s, k) => s + Math.sqrt(Math.max(0, sq[k]! / n - (sums[k]! / n) ** 2)), 0);
}

/** Pixels where `inA` holds with no `inB` pixel within `radius`, and vice versa. */
function unmatchedPixels(a: PNG, b: PNG, test: (c: [number, number, number]) => boolean, radius = 1) {
  const W = a.width, H = a.height;
  const ma = new Uint8Array(W * H), mb = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    ma[y * W + x] = test(px(a, x, y)) ? 1 : 0;
    mb[y * W + x] = test(px(b, x, y)) ? 1 : 0;
  }
  const lonely = (m: Uint8Array, other: Uint8Array) => {
    let n = 0;
    for (let y = radius; y < H - radius; y++) for (let x = radius; x < W - radius; x++) {
      if (!m[y * W + x]) continue;
      let found = false;
      for (let dy = -radius; dy <= radius && !found; dy++) for (let dx = -radius; dx <= radius && !found; dx++) {
        if (other[(y + dy) * W + x + dx]) found = true;
      }
      if (!found) n++;
    }
    return n;
  };
  const count = (m: Uint8Array) => m.reduce((s, v) => s + v, 0);
  return { unmatched: lonely(ma, mb) + lonely(mb, ma), pixels: Math.max(count(ma), count(mb)) };
}

const fillState = (page: Page) =>
  page.evaluate(() => {
    const s = (window as any).__fx;
    return {
      order: s.map.getLayersOrder() as string[],
      opacity: s.map.getPaintProperty("park", "fill-opacity"),
      effects: s.effects().map((e: any) => ({
        layerId: e.layerId,
        type: e.type,
        active: e.active,
        reason: e.reason,
        customLayerId: e.handle?.customLayerId,
        stats: { ...e.handle?.stats },
        drawn: e.handle?.debug?.drawnTiles?.() ?? [],
      })),
    };
  });

test.describe(`fills backend on maplibre-gl ${VENDOR_VERSION}`, () => {
  test.skip(!V5, `the fills backend needs maplibre-gl 5 (vendor is ${VENDOR_VERSION}); test 8 covers the v4 posture`);

  test("1. a canopy draws inside the park, in the static layer's slot — never in the pond, the filtered car park or outside", async ({ page }) => {
    const { errors } = await guard(page);
    await open(page, "doc=park");
    const state = await fillState(page);
    const [fx] = state.effects;
    expect(fx).toMatchObject({ layerId: "park", type: "canopy", active: true, customLayerId: "park::fx-canopy" });
    expect(fx.stats.placementOk).toBe(1);
    expect(fx.stats.polygons).toBeGreaterThan(0);
    const at = state.order.indexOf("park::fx-canopy");
    expect(state.order[at - 1]).toBe("park");
    expect(state.order[at + 1]).toBe("park-edge");
    expect(state.opacity).toBe(0);
    // the corner of four tiles: the park crosses both seams
    expect(new Set(fx.drawn.map((t: any) => `${t.z}/${t.x}/${t.y}`)).size).toBeGreaterThanOrEqual(4);

    const live = await shot(page);
    const p = await project(page, PROBES);
    await open(page, "doc=park&fx=0");
    const still = await shot(page);

    for (const k of ["insideSW", "insideSE", "insideNW"] as const) {
      const [x, y] = p[k]!;
      // the static fill is flat; the canopy is a texture, and green
      expect(patchSpread(still, x, y), `${k} static`).toBeLessThan(2);
      expect(patchSpread(live, x, y), `${k} canopy`).toBeGreaterThan(12);
      const c = px(live, x, y);
      expect(near(c, GROUND, 6), `${k} is not the ground`).toBe(false);
    }
    for (const k of ["pond", "carPark", "outside"] as const) {
      const [x, y] = p[k]!;
      expect(near(px(live, x, y), GROUND, 3), `${k} ${px(live, x, y)} with the effect`).toBe(true);
      expect(near(px(still, x, y), GROUND, 3), `${k} ${px(still, x, y)} static`).toBe(true);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("2. the effect's silhouette is the static fill's", async ({ page }) => {
    const { errors } = await guard(page);
    await open(page, withEffect({ type: "fill-solid", color: "#5a8f4e" }));
    const live = await shot(page);
    await open(page, "doc=park&fx=0");
    const still = await shot(page);
    const r = unmatchedPixels(live, still, (c) => near(c, STATIC_GREEN, 40));
    console.log(`[fills] silhouette: ${r.unmatched} unmatched of ${r.pixels} fill pixels`);
    expect(r.pixels).toBeGreaterThan(50_000);
    expect(r.unmatched / r.pixels).toBeLessThanOrEqual(0.01);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("3. an i.world texture is continuous across both tile seams", async ({ page }) => {
    const { errors } = await guard(page);
    const PERIOD = 100; // metres: ~3 levels per pixel at z16.5
    await open(page, withEffect({ type: "fill-world", period: PERIOD }));
    const img = await shot(page);
    const { seam, pond } = await project(page, { seam: [SEAM.lng, SEAM.lat], pond: PROBES.pond as unknown as [number, number] });
    const [sx, sy] = seam!;

    /**
     * Worst residual of a straight-line fit to an unwrapped channel along a
     * line of pixels: a seam offset in i.world shows as a step.
     */
    const worst = (values: number[]): number => {
      const u = [values[0]!];
      for (let i = 1; i < values.length; i++) {
        let d = values[i]! - values[i - 1]!;
        if (d < -128) d += 256;
        if (d > 128) d -= 256;
        u.push(u[i - 1]! + d);
      }
      const n = u.length, xs = u.map((_, i) => i);
      const mx = xs.reduce((a, b) => a + b, 0) / n, my = u.reduce((a, b) => a + b, 0) / n;
      const slope = xs.reduce((a, x, i) => a + (x - mx) * (u[i]! - my), 0) / xs.reduce((a, x) => a + (x - mx) ** 2, 0);
      return Math.max(...u.map((v, i) => Math.abs(v - (my + slope * (i - mx)))));
    };
    const rows: number[] = [], cols: number[] = [];
    // rows across the vertical seam (red = east), clear of the pond and the corner
    for (const y of [sy + 40, sy + 80, sy + 120, sy - 60]) {
      if (Math.abs(y - pond![1]) < 50) continue;
      rows.push(worst(Array.from({ length: 61 }, (_, i) => px(img, sx - 30 + i, y)[0])));
    }
    // columns across the horizontal seam (green = north)
    for (const x of [sx - 40, sx - 80, sx - 120, sx + 40]) {
      if (Math.abs(x - pond![0]) < 60) continue;
      cols.push(worst(Array.from({ length: 61 }, (_, i) => px(img, x, sy - 30 + i)[1])));
    }
    console.log(`[fills] i.world residuals across the seams: rows ${rows.join(", ")}; columns ${cols.join(", ")} (/255)`);
    expect(rows.length).toBeGreaterThanOrEqual(3);
    expect(cols.length).toBeGreaterThanOrEqual(3);
    // 8-bit quantisation of a ~3 level/px ramp: ≤ 1.5 levels; a 1 m seam offset would be ≥ 2.5
    for (const r of [...rows, ...cols]) expect(r).toBeLessThanOrEqual(1.6);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("4. a translucent fill shows no seam line", async ({ page }) => {
    const { errors } = await guard(page);
    await open(page, withEffect({ type: "fill-solid", color: "#ffffff", alpha: 0.5 }));
    const img = await shot(page);
    const { seam } = await project(page, { seam: [SEAM.lng, SEAM.lat] });
    const [sx, sy] = seam!;
    const interior = px(img, sx - 60, sy + 60);
    expect(near(interior, GROUND, 20)).toBe(false); // the fill is there
    let worst = 0;
    for (let d = 20; d < 140; d += 4) {
      for (let k = -2; k <= 2; k++) {
        for (const c of [px(img, sx + k, sy + d), px(img, sx - d, sy + k)]) {
          worst = Math.max(worst, ...c.map((v, i) => Math.abs(v - interior[i]!)));
        }
      }
    }
    console.log(`[fills] translucent seam: worst difference from the interior ${worst}/255`);
    expect(worst).toBeLessThanOrEqual(2);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("5. R19: an animated fill effect repaints while visible and schedules nothing in a hidden tab", async ({ page }) => {
    const { errors } = await guard(page);
    await open(page, withEffect({ type: "fill-pulse" }));
    const countFor = (ms: number) =>
      page.evaluate(async (d) => {
        const s = (window as any).__fx;
        s.counters.reset();
        await new Promise((r) => setTimeout(r, d));
        return { triggerRepaint: s.counters.triggerRepaint, raf: s.counters.raf };
      }, ms);
    expect((await countFor(1000)).triggerRepaint).toBeGreaterThan(3);
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.evaluate(() => new Promise((r) => setTimeout(r, 200)));
    const hidden = await countFor(2000);
    console.log(`[fills] hidden 2 s: ${JSON.stringify(hidden)}`);
    expect(hidden.triggerRepaint).toBe(0);
    expect(hidden.raf).toBeLessThanOrEqual(2);
    expect(await page.evaluate(() => (window as any).__fx.effects()[0].handle.debug.animation())).toMatchObject({
      running: false,
      hidden: true,
    });
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("6. the backend is a lazy entry: fetched once by a page with a fill effect, never by one without", async ({ page }) => {
    const { errors } = await guard(page);
    const fetched: string[] = [];
    page.on("request", (r) => {
      if (/\/backends\/fills/.test(r.url())) fetched.push(r.url());
    });
    await open(page, "doc=crosshatch");
    expect(fetched).toEqual([]);
    await open(page, "doc=fills");
    expect(fetched.filter((u) => u.endsWith("/packages/effects/dist/backends/fills.browser.js"))).toHaveLength(1);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("7. OpenMapTiles parks and water: both fill effects draw; detaching restores the static layers", async ({ page }) => {
    const { errors } = await guard(page);
    await open(page, "doc=fills");
    const state = await page.evaluate(() =>
      (window as any).__fx.effects().map((e: any) => ({ layerId: e.layerId, active: e.active, stats: { ...e.handle.stats } }))
    );
    expect(state.map((e: any) => e.layerId).sort()).toEqual(["parks", "water"]);
    for (const e of state) {
      expect(e.active, e.layerId).toBe(true);
      expect(e.stats.placementOk, e.layerId).toBe(1);
      expect(e.stats.tilesDrawn, e.layerId).toBeGreaterThan(0);
      expect(e.stats.polygons, e.layerId).toBeGreaterThan(0);
    }
    const live = await shot(page);
    const after = await page.evaluate(async () => {
      const s = (window as any).__fx;
      for (const e of s.effects()) e.detach();
      await s.idle();
      return {
        fxLayers: (s.map.getStyle().layers as Array<{ id: string }>).filter((l) => l.id.includes("::fx-")).length,
        parks: s.map.getPaintProperty("parks", "fill-opacity"),
        water: s.map.getPaintProperty("water", "fill-opacity"),
      };
    });
    expect(after).toEqual({ fxLayers: 0, parks: 0.7, water: undefined });
    const restored = await shot(page);
    let differ = 0;
    for (let i = 0; i < live.data.length; i += 4) {
      if (Math.abs(live.data[i]! - restored.data[i]!) + Math.abs(live.data[i + 1]! - restored.data[i + 1]!) > 30) differ++;
    }
    console.log(`[fills] OMT: effects vs static ${differ} px differ`);
    expect(differ).toBeGreaterThan(5000);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("9. WebGL context loss: both fill effects draw again, the frame matches, and detach restores the parks' authored opacity (ml-o6il)", async ({
    page,
  }) => {
    const { errors } = await guard(page);
    // the water ripples: reduced motion freezes i.time, so frames compare
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "doc=fills");
    const before = await shot(page);
    const state = await page.evaluate(async () => {
      const s = (window as any).__fx;
      const map = s.map;
      const light = map.getLight();
      const ext = map.getCanvas().getContext("webgl2").getExtension("WEBGL_lose_context");
      const lost = new Promise((r) => map.once("webglcontextlost", r));
      ext.loseContext();
      await lost;
      await new Promise((r) => setTimeout(r, 200));
      const restored = new Promise((r) => map.once("webglcontextrestored", r));
      ext.restoreContext();
      await restored;
      const fxLayers = () => (map.getLayersOrder() as string[]).filter((id) => id.includes("::fx-"));
      const deadline = performance.now() + 30_000;
      while (performance.now() < deadline) {
        const all = s.effects();
        if (fxLayers().length === 2 && all.every((e: any) => e.handle?.stats.tilesDrawn > 0) && map.loaded()) break;
        await s.idle();
        await new Promise((r) => setTimeout(r, 100));
      }
      await s.whenEffectsReady();
      // maplibre-gl's rebuilt style drops the document's `light` (getLight()
      // is {} after restore; the static buildings relight too): put it back,
      // so the frame compares the effects alone.
      const lightLost = JSON.stringify(map.getLight()) !== JSON.stringify(light);
      map.setLight(light);
      await s.idle();
      await new Promise((r) => setTimeout(r, 300));
      const order: string[] = map.getLayersOrder();
      return {
        losses: s.contextLosses,
        lightLost,
        effects: s.effects().map((e: any) => ({
          layerId: e.layerId,
          active: e.active,
          reason: e.reason,
          below: order[order.indexOf(e.handle.customLayerId) - 1],
          drawing: e.handle.stats.tilesDrawn > 0,
          placementOk: e.handle.stats.placementOk,
        })),
        parks: map.getPaintProperty("parks", "fill-opacity"),
        water: map.getPaintProperty("water", "fill-opacity"),
      };
    });
    console.log(`[fills] after context restore: ${JSON.stringify(state)}`);
    expect(state.losses).toBe(1);
    expect(state.effects.sort((a: any, b: any) => a.layerId.localeCompare(b.layerId))).toEqual([
      { layerId: "parks", active: true, below: "parks", drawing: true, placementOk: 1 },
      { layerId: "water", active: true, below: "water", drawing: true, placementOk: 1 },
    ]);
    expect(state).toMatchObject({ parks: 0, water: 0 });

    const after = await shot(page);
    let changed = 0, max = 0;
    for (let y = 0; y < before.height; y++) {
      for (let x = 0; x < before.width; x++) {
        if (y >= before.height - 120 && x < 640) continue; // the HUD's fps text
        const i = (y * before.width + x) * 4;
        const d = Math.max(
          Math.abs(before.data[i]! - after.data[i]!),
          Math.abs(before.data[i + 1]! - after.data[i + 1]!),
          Math.abs(before.data[i + 2]! - after.data[i + 2]!)
        );
        if (d > 2) changed++;
        max = Math.max(max, d);
      }
    }
    console.log(`[fills] context restore: ${changed} px differ by > 2 (max ${max}/255)`);
    expect(changed).toBeLessThan(before.width * before.height * 0.001);

    const detached = await page.evaluate(async () => {
      const s = (window as any).__fx;
      for (const e of s.effects()) e.detach();
      await s.idle();
      return {
        parks: s.map.getPaintProperty("parks", "fill-opacity"),
        water: s.map.getPaintProperty("water", "fill-opacity") ?? null,
        fxLayers: (s.map.getLayersOrder() as string[]).filter((id) => id.includes("::fx-")),
      };
    });
    expect(detached).toEqual({ parks: 0.7, water: null, fxLayers: [] });
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("10. the page edits the static fill: hidden, the effect stops drawing; a new filter is followed; a new opacity is what detach restores", async ({
    page,
  }) => {
    const { errors } = await guard(page);
    await open(page, withEffect({ type: "fill-solid", color: "#ffffff" }));
    const p = await project(page, PROBES);
    const WHITE = [0xff, 0xff, 0xff];
    const edit = (fn: string) =>
      page.evaluate(async (body) => {
        const s = (window as any).__fx;
        new Function("map", body)(s.map);
        await s.whenEffectsReady();
        await s.idle();
        await new Promise((r) => setTimeout(r, 200));
        const e = s.effects()[0];
        return {
          active: e.active,
          tilesDrawn: e.handle.stats.tilesDrawn,
          opacity: s.map.getPaintProperty("park", "fill-opacity"),
          fxLayers: (s.map.getLayersOrder() as string[]).filter((id) => id.includes("::fx-")).length,
        };
      }, fn);

    let img = await shot(page);
    expect(near(px(img, ...p.insideSW!), WHITE, 3), "drawn").toBe(true);

    // hidden: the effect stops drawing (the static fill is hidden by the page)
    expect(await edit(`map.setLayoutProperty("park", "visibility", "none")`)).toMatchObject({ active: true, tilesDrawn: 0, fxLayers: 1 });
    img = await shot(page);
    expect(near(px(img, ...p.insideSW!), GROUND, 3), `hidden: ${px(img, ...p.insideSW!)}`).toBe(true);
    expect((await edit(`map.setLayoutProperty("park", "visibility", "visible")`)).tilesDrawn).toBeGreaterThan(0);
    img = await shot(page);
    expect(near(px(img, ...p.insideSW!), WHITE, 3), "shown again").toBe(true);

    // a new filter: the effect draws the car park, and the park no more
    expect((await edit(`map.setFilter("park", ["==", ["get", "kind"], "parking"])`)).tilesDrawn).toBeGreaterThan(0);
    img = await shot(page);
    expect(near(px(img, ...p.carPark!), WHITE, 3), `car park: ${px(img, ...p.carPark!)}`).toBe(true);
    expect(near(px(img, ...p.insideSW!), GROUND, 3), `park: ${px(img, ...p.insideSW!)}`).toBe(true);
    await edit(`map.setFilter("park", ["==", ["get", "kind"], "park"])`);
    img = await shot(page);
    expect(near(px(img, ...p.insideSW!), WHITE, 3), "park again").toBe(true);
    expect(near(px(img, ...p.carPark!), GROUND, 3), "car park again").toBe(true);

    // a new opacity: the static fill stays hidden, detach gives back the page's value
    const edited = await edit(`map.setPaintProperty("park", "fill-opacity", 0.4)`);
    expect(edited.opacity).toBe(0);
    expect(edited.tilesDrawn).toBeGreaterThan(0);
    const detached = await page.evaluate(async () => {
      const s = (window as any).__fx;
      for (const e of s.effects()) e.detach();
      await s.idle();
      return s.map.getPaintProperty("park", "fill-opacity");
    });
    expect(detached).toBe(0.4);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("11. i.attr and i.feature: each park one colour on every side of the seams it crosses — its bound tint, else its hash's", async ({
    page,
  }) => {
    const { errors, warnings } = await guard(page);
    const TINT = [0xc8, 0x55, 0x3d];
    const pier = { pierN: [-74.00135, 40.706], pierS: [-74.00135, 40.7051] } as const;
    const read = async (block: Record<string, unknown>) => {
      await open(page, withEffect(block));
      const img = await shot(page);
      const p = await project(page, { ...PROBES, ...pier });
      const state = await page.evaluate(() => {
        const e = (window as any).__fx.effects()[0];
        const features = e.handle.debug.features() as Array<{ meshKey: string; hashes: number[] }>;
        return {
          active: e.active,
          stats: { ...e.handle.stats },
          meshes: features.length,
          hashes: [...new Set(features.flatMap((f) => f.hashes))].sort(),
        };
      });
      const at = (k: keyof typeof p) => px(img, ...p[k]!);
      return { state, at, img, p };
    };

    // bound: Seam Park draws its tint in all three tiles it covers; Pier Lawn (no tint) its hash's colour
    const bound = await read({ type: "fill-attr", tint: ["get", "tint"] });
    console.log(`[fills] i.attr: ${JSON.stringify(bound.state)}`);
    expect(bound.state.active).toBe(true);
    expect(bound.state.stats.featureRows).toBeGreaterThan(0);
    // every piece of both parks, in every tile: exactly one hash per park
    expect(bound.state.meshes).toBeGreaterThanOrEqual(4);
    expect(bound.state.hashes).toHaveLength(2);
    for (const k of ["insideSW", "insideSE", "insideNW"] as const) {
      expect(near(bound.at(k), TINT, 2), `${k} ${bound.at(k)}`).toBe(true);
    }
    const pierN = bound.at("pierN"), pierS = bound.at("pierS");
    expect(near(pierN, pierS, 1), `Pier Lawn across the seam: ${pierN} vs ${pierS}`).toBe(true);
    expect(near(pierN, TINT, 20)).toBe(false);
    expect(near(pierN, GROUND, 20)).toBe(false);
    for (const k of ["pond", "carPark", "outside"] as const) expect(near(bound.at(k), GROUND, 3), k).toBe(true);

    // unbound: both parks fall back to their hashes — two colours, each uniform across its seams
    const unbound = await read({ type: "fill-attr" });
    const sw = unbound.at("insideSW");
    for (const k of ["insideSE", "insideNW"] as const) {
      expect(near(unbound.at(k), sw, 1), `Seam Park ${k} ${unbound.at(k)} vs SW ${sw}`).toBe(true);
    }
    expect(near(sw, TINT, 20)).toBe(false);
    expect(near(unbound.at("pierN"), unbound.at("pierS"), 1)).toBe(true);
    expect(near(unbound.at("pierN"), sw, 6), "the two parks are told apart").toBe(false);
    // the same hash as the bound run: the binding doesn't move i.feature
    expect(near(unbound.at("pierN"), pierN, 1)).toBe(true);
    expect(warnings).toEqual([]);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("12. R6 on a fill: i.camera is MapLibre's camera, in i.world's frame", async ({ page }) => {
    const { errors } = await guard(page);
    const altitude = () =>
      page.evaluate(() => {
        const s = (window as any).__fx;
        // MapLibre's own camera altitude (as e2e/effects-attributes.spec.ts R6): its transform's getCameraAltitude()
        // where the map has one, else MercatorCameraMath's formula over the map's projected camera
        const tr = s.map._camera?.transform ?? s.map.transform;
        const pc = tr ? null : s.map._camera.projectedCamera;
        const alt = tr ? tr.getCameraAltitude() : (Math.cos(pc.pitchInRadians) * pc.cameraToCenterDistance) / pc.pixelsPerMeter + pc.elevation;
        return { uploaded: s.effects()[0].handle.debug.camera() as number[], alt };
      });
    const grey = (c: readonly number[]) => (c[0]! + c[1]! + c[2]!) / 3;

    await open(page, withEffect({ type: "fill-camera" }));
    const top = await altitude();
    expect(top.uploaded[2]).toBeGreaterThan(0);
    expect(Math.abs(top.uploaded[2]! - top.alt) / top.alt).toBeLessThan(0.02);
    let img = await shot(page);
    let p = await project(page, PROBES);
    // straight down, the camera is above the centre: the park's corners are about as far
    const flat = [grey(px(img, ...p.insideSW!)), grey(px(img, ...p.insideNW!))];
    // at 3 km to white, the eye ~0.6 km up: a dark grey, never black
    expect(flat[0]).toBeGreaterThan(30);
    expect(flat[0]).toBeLessThan(120);
    expect(Math.abs(flat[0]! - flat[1]!)).toBeLessThanOrEqual(3);

    // pitched 60°: the camera moves south and down; the park's south is nearer than its north
    await open(page, `${withEffect({ type: "fill-camera" })}&p=60`);
    const tilted = await altitude();
    expect(Math.abs(tilted.uploaded[2]! - tilted.alt) / tilted.alt).toBeLessThan(0.02);
    expect(tilted.uploaded[1]).toBeLessThan(top.uploaded[1]! - 300); // ~0.6 km × sin 60° south
    img = await shot(page);
    p = await project(page, PROBES);
    const south = grey(px(img, ...p.insideSW!)), north = grey(px(img, ...p.insideNW!));
    console.log(
      `[fills] i.camera: z ${top.uploaded[2]!.toFixed(0)} m (MapLibre ${top.alt.toFixed(0)}), ` +
        `pitched z ${tilted.uploaded[2]!.toFixed(0)} m (MapLibre ${tilted.alt.toFixed(0)}); grey flat ${flat.join("/")}, pitched S ${south} N ${north}`
    );
    expect(south).toBeLessThan(north - 4);
    expect(errors, errors.join("\n")).toEqual([]);
  });
});

test(`8. maplibre-gl 4 (${VENDOR_VERSION}): the fill effect declares absence with one warning and the static fill renders`, async ({ page }) => {
  test.skip(V5, "v4-leg-only: on maplibre-gl 5 the fill effects draw (tests 1–7)");
  const { errors, warnings } = await guard(page);
  await open(page, "doc=park");
  await page.evaluate(() => new Promise((r) => setTimeout(r, 500)));
  const state = await fillState(page);
  expect(state.effects[0].active).toBe(false);
  expect(state.effects[0].reason).toMatch(/maplibre-gl 5/);
  expect(state.opacity).toBeUndefined();
  expect(state.order.filter((l) => l.includes("::fx-"))).toEqual([]);
  expect(warnings).toHaveLength(1);
  const img = await shot(page);
  const p = await project(page, PROBES);
  expect(near(px(img, ...p.insideSW!), STATIC_GREEN, 3)).toBe(true);
  expect(near(px(img, ...p.pond!), GROUND, 3)).toBe(true);
  expect(errors, errors.join("\n")).toEqual([]);
});
