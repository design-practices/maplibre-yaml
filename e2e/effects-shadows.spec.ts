/**
 * @maplibre-yaml/effects — ground shadows (ml-3mwb U7, R9–R12, KTD4), on the
 * demo page examples/verification/effects/shadows.html.
 *
 * @remarks
 * Hermetic: synthetic GeoJSON blocks at exact z16 tile edges (the seam
 * scene) and the vendored lower-Manhattan fixture (crosshatch); any
 * off-origin request fails the test. What only a real map proves:
 *
 *  1. AE3 + R11: a block cut by a tile edge casts one even shadow across
 *     the seam (a 6-px band within 2/255 of the interior), two blocks whose
 *     shadows overlap darken once (overlap = single shadow, ±2/255), the
 *     shadows lie where `k = −sun.xy/sun.z` puts them and nowhere else —
 *     and the additive negative control DOES darken the overlap, so the
 *     probe can tell (the S1 finding: the seam band alone can't).
 *  2. No GL state leak: shadows at opacity 0 are pixel-identical to a
 *     do-nothing custom layer in the same slot, over labels, fills and
 *     extrusions (seam and crosshatch); opacity 0.02 is not (sensitivity).
 *     (Any added layer shifts MapLibre's 3D depth range, so "no shadows" is
 *     not the comparison — S1 surprise 2.)
 *  3. R12: below the horizon nothing is drawn; at 4° the shadow is clamped
 *     to 8 × height and faded.
 *  4. AE2 + R10: a playback step is one state write that moves the shadows,
 *     and the page posts no worker message (nothing is remeshed).
 *  5. `shadows.layers`: a plain extrusion casts, its static layer drawn.
 *  6. A WebGL context loss: after restore the shadows draw again.
 *  7. A mask framebuffer that won't complete: one warning, no shadows, the
 *     effect still drawn.
 *  8. maplibre-gl 4: the effect declares absence, and so do the shadows —
 *     one warning, the static map renders.
 *
 * The perf case is in effects-perf.spec.ts (`shadows`).
 */
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const PAGE = "/examples/verification/effects/shadows.html";
// e2e/server.mjs serves VERIFY_MAPLIBRE_DIR when set (another major, locally)
const MAPLIBRE_DIR = process.env.VERIFY_MAPLIBRE_DIR ?? join(process.cwd(), "node_modules/maplibre-gl");
const VENDOR_VERSION = JSON.parse(readFileSync(join(MAPLIBRE_DIR, "package.json"), "utf8")).version as string;
const V5 = Number(VENDOR_VERSION.split(".")[0]) >= 5;

test.use({ viewport: { width: 900, height: 640 } });
test.describe.configure({ mode: "serial" });

interface Guarded {
  errors: string[];
  warnings: string[];
}

/** Fail on page errors and off-origin requests; collect warnings. */
async function guard(page: Page): Promise<Guarded> {
  const out: Guarded = { errors: [], warnings: [] };
  page.on("pageerror", (e) => out.errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") out.errors.push(`console: ${m.text()}`);
    if (m.type() === "warning") out.warnings.push(m.text());
  });
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url) || /^(data|blob):/.test(url)) return route.continue();
    out.errors.push(`external request (suite must stay hermetic): ${url}`);
    return route.abort();
  });
  return out;
}

async function open(page: Page, query: string): Promise<void> {
  await page.goto(`${PAGE}?${query}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (window as any).__sh?.ready, undefined, { timeout: 90_000 });
  await page.evaluate(() => (window as any).__sh.settle());
}

const shadowWarnings = (g: Guarded) => g.warnings.filter((w) => /ground shadows/.test(w));

/**
 * The seam scene's shadows, classified by how many blocks' shadows cover
 * each ground pixel — from the geometry and the live k, not from the
 * pixels — then read from the frame: per class, mean and range of the
 * luminance; the 6-px bands straddling the two tile seams; the largest
 * deviation of any shadowed ground pixel from the single-shadow mean.
 */
function analyse(page: Page, which: "max" | "add") {
  return page.evaluate(async (which) => {
    const s = (window as any).__sh;
    const map = s.map;
    const img = await s.capture();
    const zero = (window as any).__zero as { px: Uint8Array };
    const k = s.shadows().stats.k as [number, number];
    const r = map.getCanvas().width / map.getCanvas().clientWidth;
    const W = img.w, H = img.h;
    // pitch 0, bearing 0: lng/lat are linear in the pixel over this view
    const tl = map.unproject([0, 0]), br = map.unproject([W / r, H / r]);
    const lat0 = s.C.lat;
    const mx = 111_320 * Math.cos((lat0 * Math.PI) / 180), my = 111_132;
    const toM = (lng: number, lat: number) => [(lng - s.C.lng) * mx, (lat - s.C.lat) * my];
    const blocks = Object.values(s.BLOCKS).map((b: any) => {
      const [x0, y0] = toM(b.w, b.s), [x1, y1] = toM(b.e, b.n);
      return { x0, y0, x1, y1, h: b.h };
    });
    // exists t in [0, h]: p − t·k inside the box
    const covers = (b: any, px: number, py: number) => {
      let lo = 0, hi = b.h;
      for (const [p, a0, a1, kk] of [[px, b.x0, b.x1, k[0]], [py, b.y0, b.y1, k[1]]]) {
        if (Math.abs(kk) < 1e-9) {
          if (p < a0 || p > a1) return false;
          continue;
        }
        const t0 = (p - a1) / kk, t1 = (p - a0) / kk;
        lo = Math.max(lo, Math.min(t0, t1));
        hi = Math.min(hi, Math.max(t0, t1));
      }
      return lo <= hi;
    };
    const metresAt = (X: number, y: number) => {
      const lng = tl.lng + ((br.lng - tl.lng) * X) / W;
      const lat = tl.lat + ((br.lat - tl.lat) * y) / H;
      return toM(lng, lat);
    };
    const count = (X: number, y: number) => {
      const [px, py] = metresAt(X, y);
      let n = 0;
      for (const b of blocks) if (covers(b, px, py)) n++;
      return n;
    };
    const inside = (X: number, y: number) => blocks.some((b) => {
      const [px, py] = metresAt(X, y);
      return px >= b.x0 && px <= b.x1 && py >= b.y0 && py <= b.y1;
    });
    const seamX = ((s.E - tl.lng) / (br.lng - tl.lng)) * W;
    const seamY = ((s.LAT_E - tl.lat) / (br.lat - tl.lat)) * H;
    const lum = (a: Uint8Array, i: number) => 0.2126 * a[i]! + 0.7152 * a[i + 1]! + 0.0722 * a[i + 2]!;
    const GROUND = [232, 228, 216];
    const groups: Record<string, number[]> = { none: [], single: [], overlap: [], band: [] };
    const M = Math.round(3 * r); // classify only away from shadow and block edges
    for (let y = M; y < H - M; y += 2) {
      for (let X = M; X < W - M; X += 2) {
        const i = ((H - 1 - y) * W + X) * 4; // readPixels rows run bottom-up
        // ground only: the unshadowed frame shows the bare ground here
        if (Math.abs(zero.px[i]! - GROUND[0]!) > 1 || Math.abs(zero.px[i + 1]! - GROUND[1]!) > 1 || Math.abs(zero.px[i + 2]! - GROUND[2]!) > 1) continue;
        const c = count(X, y);
        if (c !== count(X - M, y) || c !== count(X + M, y) || c !== count(X, y - M) || c !== count(X, y + M)) continue;
        if (inside(X - M, y) || inside(X + M, y) || inside(X, y - M) || inside(X, y + M)) continue;
        const l = lum(img.px, i);
        if (c === 0) groups.none!.push(l - lum(zero.px, i));
        else if (c === 1) groups.single!.push(l);
        else groups.overlap!.push(l);
        if (c >= 1 && (Math.abs(X - seamX) < 3 * r || Math.abs(y - seamY) < 3 * r)) groups.band!.push(l);
      }
    }
    const stat = (xs: number[]) => {
      if (!xs.length) return { n: 0, mean: NaN, min: NaN, max: NaN };
      const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
      return { n: xs.length, mean: +mean.toFixed(2), min: +Math.min(...xs).toFixed(2), max: +Math.max(...xs).toFixed(2) };
    };
    const single = stat(groups.single!);
    const shaded = [...groups.single!, ...groups.overlap!];
    return {
      which,
      k,
      tiles: s.effects()[0]?.handle?.debug?.drawnTiles?.().length ?? 0,
      none: stat(groups.none!),
      single,
      overlap: stat(groups.overlap!),
      band: { ...stat(groups.band!), maxDev: +Math.max(0, ...groups.band!.map((l) => Math.abs(l - single.mean))).toFixed(2) },
      maxDevFromSingle: +Math.max(0, ...shaded.map((l) => Math.abs(l - single.mean))).toFixed(2),
      groundLum: +lum(new Uint8Array(GROUND.concat(255)), 0).toFixed(2),
    };
  }, which);
}

test.describe(`ground shadows on maplibre-gl ${VENDOR_VERSION} (ml-3mwb U7)`, () => {
  test.skip(!V5, "the extrusions backend needs maplibre-gl 5 (absence is test 8)");

  test("1. AE3 / R11: one even shadow across tile seams, overlaps darken once — and the additive control would not", async ({ page }) => {
    test.setTimeout(240_000);
    const g = await guard(page);
    await open(page, "scene=seam&opacity=0.5");
    // the unshadowed reference: opacity 0 (identical to no shadows in this slot, test 2)
    await page.evaluate(async () => {
      const s = (window as any).__sh;
      s.shadows().set({ opacity: 0 });
      await s.settle();
      (window as any).__zero = await s.capture();
      s.shadows().set({ opacity: 0.5 });
      await s.settle();
    });
    const max = await analyse(page, "max");
    await page.evaluate(async () => {
      const s = (window as any).__sh;
      s.shadows().set({}, { blend: "add" });
      await s.settle();
    });
    const add = await analyse(page, "add");
    console.log(`[shadows AE3] maplibre-gl ${VENDOR_VERSION}: ${JSON.stringify({ max, add })}`);

    // the scene really is cut into tiles
    expect(max.tiles).toBeGreaterThanOrEqual(2);
    // the sun is in the south-east: shadows run north-west
    expect(max.k[0]).toBeLessThan(0);
    expect(max.k[1]).toBeGreaterThan(0);
    // shadows lie where k puts them, and nowhere else on the ground
    expect(max.single.n).toBeGreaterThan(500);
    expect(max.overlap.n).toBeGreaterThan(100);
    expect(max.none.n).toBeGreaterThan(1000);
    expect(Math.max(Math.abs(max.none.min), Math.abs(max.none.max))).toBe(0);
    expect(max.single.mean).toBeLessThan(max.groundLum - 30);
    // AE3: the 6-px band straddling each seam matches the interior within 2/255
    expect(max.band.n).toBeGreaterThan(50);
    expect(max.band.maxDev).toBeLessThanOrEqual(2);
    // R11: overlap = single shadow, and every shadowed ground pixel is one tone
    expect(Math.abs(max.overlap.mean - max.single.mean)).toBeLessThanOrEqual(2);
    expect(max.maxDevFromSingle).toBeLessThanOrEqual(2);
    // the negative control: under additive coverage the overlap IS darker
    expect(add.overlap.mean).toBeLessThan(add.single.mean - 4);
    expect(g.errors, g.errors.join("\n")).toEqual([]);
  });

  for (const scene of ["seam", "crosshatch"] as const) {
    test(`2. ${scene}: shadows at opacity 0 leak no GL state (identical to a do-nothing layer in the slot); 0.02 is visible`, async ({ page }) => {
      test.setTimeout(240_000);
      const g = await guard(page);
      await open(page, `scene=${scene}&opacity=0`);
      const r = await page.evaluate(async () => {
        const s = (window as any).__sh;
        const order = s.layers();
        const zero = await s.capture();
        const again = await s.capture();
        const noop = await s.captureNoopInSlot();
        s.shadows().set({ opacity: 0.02 });
        await s.settle();
        const faint = await s.capture();
        return {
          order,
          determinism: s.diff(zero, again),
          zeroVsNoop: s.diff(zero, noop),
          faintVsNoop: s.diff(faint, noop),
        };
      });
      console.log(`[shadows leak] maplibre-gl ${VENDOR_VERSION} ${scene}: ${JSON.stringify({ ...r, order: undefined })}`);
      // installed at opacity 0 too, directly below the casting effect layer
      const at = r.order.indexOf("::fx-shadows");
      expect(at).toBeGreaterThan(0);
      expect(r.order[at + 1]).toMatch(/::fx-/);
      expect(r.determinism.differing).toBe(0);
      expect(r.zeroVsNoop.differing, JSON.stringify(r.zeroVsNoop)).toBe(0);
      expect(r.faintVsNoop.differing).toBeGreaterThan(1000);
      expect(g.errors, g.errors.join("\n")).toEqual([]);
    });
  }

  test("3. R12: below the horizon nothing is drawn; at 4° the shadow is clamped to 8 × height and faded", async ({ page }) => {
    test.setTimeout(180_000);
    const g = await guard(page);
    await open(page, "scene=seam&alt=-3");
    const night = await page.evaluate(async () => {
      const s = (window as any).__sh;
      const stats = s.shadows().stats;
      const before = stats.composites;
      const img = await s.capture();
      const after = { composites: stats.composites, lastMaskDraws: stats.lastMaskDraws };
      const noop = await s.captureNoopInSlot();
      return { before, after, installed: s.layers().includes("::fx-shadows"), vsNoop: s.diff(img, noop) };
    });
    expect(night.installed).toBe(true);
    expect(night.after.composites).toBe(night.before);
    expect(night.after.lastMaskDraws).toBe(0);
    expect(night.vsNoop.differing).toBe(0);

    await open(page, "scene=seam&alt=4&az=135");
    const low = await page.evaluate(() => {
      const st = (window as any).__sh.shadows().stats;
      return { k: st.k, coverage: st.coverage, lastMaskDraws: st.lastMaskDraws };
    });
    console.log(`[shadows R12] maplibre-gl ${VENDOR_VERSION}: ${JSON.stringify({ night, low })}`);
    expect(Math.hypot(low.k[0], low.k[1])).toBeCloseTo(8, 3);
    const t = 4 / (1 / Math.tan((4 * Math.PI) / 180));
    expect(low.coverage).toBeCloseTo(t * t * (3 - 2 * t), 4);
    expect(low.lastMaskDraws).toBeGreaterThan(0);
    expect(g.errors, g.errors.join("\n")).toEqual([]);
  });

  test("4. AE2 / R10: a playback step is one state write that moves the shadows, and nothing is remeshed", async ({ page }) => {
    test.setTimeout(180_000);
    const g = await guard(page);
    await open(page, "scene=seam&time=1&opacity=0.5");
    const before = await page.evaluate(async () => {
      const s = (window as any).__sh;
      const w = window as any;
      w.__changes = [];
      s.el.addEventListener("ml-map:state-change", (e: CustomEvent<{ changed: string[] }>) => w.__changes.push(e.detail.changed));
      w.__morning = await s.capture();
      return { posted: s.posted.count, workers: s.posted.workers, builds: s.effects()[0].handle.stats.builds, k: [...s.shadows().stats.k] };
    });
    await page.locator(".ml-map-playback").getByRole("button", { name: "Step forward" }).click();
    await expect.poll(() => page.evaluate(() => (document.getElementById("map") as any).getState().hour)).toBe("10:00");
    const after = await page.evaluate(async () => {
      const s = (window as any).__sh;
      await s.settle();
      await new Promise((r) => setTimeout(r, 400)); // past MapLibre's light transition
      await s.settle();
      const img = await s.capture();
      return {
        posted: s.posted.count,
        builds: s.effects()[0].handle.stats.builds,
        k: [...s.shadows().stats.k],
        changes: (window as any).__changes,
        moved: s.diff((window as any).__morning, img, 8),
      };
    });
    console.log(`[shadows AE2] maplibre-gl ${VENDOR_VERSION}: ${JSON.stringify({ before, after })}`);
    expect(after.changes).toEqual([["hour"]]);
    expect(after.k).not.toEqual(before.k);
    expect(after.moved.differing).toBeGreaterThan(500);
    // no remeshing: no mesh-worker message, no build (the counter is live: the tiles were meshed through it)
    expect(before.workers).toBeGreaterThan(0);
    expect(before.posted).toBeGreaterThan(0);
    expect(after.posted).toBe(before.posted);
    expect(after.builds).toBe(before.builds);
    expect(g.errors, g.errors.join("\n")).toEqual([]);
  });

  test("5. shadows.layers: a plain extrusion casts a shadow, and its static layer stays drawn", async ({ page }) => {
    test.setTimeout(180_000);
    const g = await guard(page);
    await open(page, "scene=seam&layers=1&opacity=0.5");
    const r = await page.evaluate(async () => {
      const s = (window as any).__sh;
      const map = s.map;
      const k = s.shadows().stats.k;
      const P = s.PLAIN;
      const img = await s.capture();
      const rr = map.getCanvas().width / map.getCanvas().clientWidth;
      const px = (lng: number, lat: number) => {
        const p = map.project([lng, lat]);
        const i = ((img.h - 1 - Math.round(p.y * rr)) * img.w + Math.round(p.x * rr)) * 4;
        return [img.px[i], img.px[i + 1], img.px[i + 2]];
      };
      // 20 m along the shadow from the block's north-west corner
      const mx = 111_320 * Math.cos((P.n * Math.PI) / 180);
      const len = Math.hypot(k[0], k[1]);
      const shadowAt = px(P.w + (20 * k[0]) / len / mx, P.n + (20 * k[1]) / len / 111_132);
      const roof = px((P.w + P.e) / 2, (P.s + P.n) / 2);
      return { order: s.layers(), shadowAt, roof, opacity: map.getPaintProperty("plain", "fill-extrusion-opacity") };
    });
    console.log(`[shadows layers:] maplibre-gl ${VENDOR_VERSION}: ${JSON.stringify({ ...r, order: undefined })}`);
    // the lowest caster is the plain layer: the shadows sit directly below it
    expect(r.order[r.order.indexOf("::fx-shadows") + 1]).toBe("plain");
    expect(r.order.some((id: string) => id.startsWith("plain::fx-"))).toBe(false);
    expect(r.opacity).toBeUndefined(); // untouched
    // the shadow darkens the warm ground (232, 228, 216)
    expect(r.shadowAt[0]).toBeLessThan(180);
    // the roof is the static layer's own brown, not ground and not shadow
    expect(r.roof[0]).toBeGreaterThan(r.roof[2] + 30);
    expect(g.errors, g.errors.join("\n")).toEqual([]);
  });

  test("6. WebGL context loss: after restore the shadows draw again and the frame matches", async ({ page }) => {
    test.setTimeout(180_000);
    const g = await guard(page);
    await open(page, "scene=seam&opacity=0.5");
    const r = await page.evaluate(async () => {
      const s = (window as any).__sh;
      const before = await s.capture();
      const composites = s.shadows().stats.composites;
      await s.loseAndRestore();
      await s.settle();
      await new Promise((res) => setTimeout(res, 300));
      await s.settle();
      const after = await s.capture();
      return {
        losses: s.contextLosses,
        order: s.layers(),
        active: s.shadows().active,
        drewAgain: s.shadows().stats.composites > composites,
        diff: s.diff(before, after, 2),
      };
    });
    console.log(`[shadows context] maplibre-gl ${VENDOR_VERSION}: ${JSON.stringify({ ...r, order: undefined })}`);
    expect(r.losses).toBe(1);
    expect(r.active).toBe(true);
    expect(r.drewAgain).toBe(true);
    const at = r.order.indexOf("::fx-shadows");
    expect(at).toBeGreaterThan(0);
    expect(r.order[at + 1]).toMatch(/^blocks::fx-/);
    expect(r.diff.differing, JSON.stringify(r.diff)).toBeLessThanOrEqual(r.diff.of * 0.002);
    expect(g.errors, g.errors.join("\n")).toEqual([]);
  });

  test("7. a mask framebuffer that won't complete: one warning, no shadows, the effect still drawn", async ({ page }) => {
    test.setTimeout(120_000);
    const g = await guard(page);
    await open(page, "scene=seam&failfb=1");
    await page.evaluate(() => new Promise((r) => setTimeout(r, 200)));
    const r = await page.evaluate(() => {
      const s = (window as any).__sh;
      return { order: s.layers(), active: s.shadows().active, effect: s.effects()[0].active };
    });
    const lines = shadowWarnings(g);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^\[effects\] ground shadows are not drawn \(the shadow mask framebuffer is incomplete/);
    expect(r.order).not.toContain("::fx-shadows");
    expect(r.active).toBe(false);
    expect(r.effect).toBe(true);
    expect(r.order.some((id: string) => id.startsWith("blocks::fx-"))).toBe(true);
    expect(g.errors, g.errors.join("\n")).toEqual([]);
  });
});

test(`8. maplibre-gl 4 (${VENDOR_VERSION}): the effect and the shadows declare absence, the static map renders`, async ({ page }) => {
  test.skip(V5, "absence is the maplibre-gl 4 posture");
  test.setTimeout(120_000);
  const g = await guard(page);
  await open(page, "scene=seam&opacity=0.5");
  await page.evaluate(() => new Promise((r) => setTimeout(r, 500)));
  const r = await page.evaluate(() => {
    const s = (window as any).__sh;
    return { order: s.layers(), effect: s.effects()[0]?.active, opacity: s.map.getPaintProperty("blocks", "fill-extrusion-opacity") };
  });
  expect(r.effect).toBe(false);
  expect(r.order).not.toContain("::fx-shadows");
  expect(r.opacity).toBeUndefined(); // the static layer is back as authored
  const lines = shadowWarnings(g);
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatch(/^\[effects\] ground shadows are not drawn \(no layer can cast them: /);
  expect(g.errors, g.errors.join("\n")).toEqual([]);
});
