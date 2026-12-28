/**
 * The screen backend (ml-3mwb U8) — browser verification, which is also the
 * demo (examples/verification/effects/index.html?doc=screen&screen=bloom,grain).
 *
 * @remarks
 * What only a real map proves (KTD6, R13–R15, S2):
 *
 * - **The copy is exact.** An identity pass equals a do-nothing custom layer
 *   in the same slot, pixel for pixel, with `antialias` off and on: the
 *   frame is read from the (multisampled) default framebuffer with no
 *   resolve. (Against "no layer at all" any added layer moves MapLibre's
 *   3D depth range, S2.)
 * - **Each built-in does what it says**, probed against the identity frame:
 *   bloom brightens around the one bright patch and nowhere else; grain is
 *   bounded zero-mean noise; vignette matches its formula on the CPU;
 *   palette leaves only palette colors (the nearest, with dither off);
 *   edges outlines the patches' edges and leaves their interiors alone.
 * - **Ping-pong in document order:** `[invert, half]`, `[half, invert]`
 *   and `[invert, half, invert]` equal their CPU compositions; `[bloom,
 *   invert]` is `invert` of bloom's own frame. Two placements in one frame
 *   share the context's targets and both draw.
 * - **`before:` keeps labels crisp:** label-centre pixels within 5/255 of a
 *   do-nothing-layer baseline (antialiased glyph edges blend over the
 *   processed ground by design). Opaque fills above `before:` and below the
 *   first 3D layer are processed anyway (MapLibre's opaque pass): one
 *   warning names them.
 * - **Placement upkeep:** a top-of-stack pass stays above an extrusion
 *   effect's layer that installs later; a missing `before:` layer warns and
 *   runs over the whole frame; a resized canvas is followed.
 * - **Animation (R19, AE6):** animated grain repaints while visible and is
 *   still (but grained) under reduced motion.
 * - **`alpha: false`** (forced by a spec hook: MapLibre forces alpha on):
 *   the RGB8 copy target is exact, and bloom glows.
 * - **Context loss:** after WEBGL_lose_context lose + restore the pass is
 *   back on top and the bloom ring is drawn again.
 * - **Pixelate and params that follow the zoom (ml-5ya9):** every block is
 *   the identity frame's pixel at its centre (a CPU reference, sizes 1–7);
 *   the passes after it work per block (a dithered palette is one colour
 *   per block); a `size` written as `interpolate` or `step` over
 *   `["zoom"]` changes the block as the map zooms, measured from the frame
 *   (the greatest common divisor of its runs of one colour); and a layer
 *   effect under it reads the block as `i.block`.
 * - **One struct (ml-3mwb.7.10):** a pass reads the contract's
 *   `EffectInput` (`i.color`, `i.frameUv`, `i.screen`, `i.frameSize`,
 *   `i.time`); the same pass written as the deprecated
 *   `screen_color(ScreenInput s)` still registers, draws exactly the same
 *   pixels, on the pixel grid and under pixelate, and warns once
 *   (`?doc=screen&legacy=1&screen=legacy-probe`, against `screen=frame-probe`).
 *   A page whose passes are all on the contract warns no deprecation.
 * - **Stories:** a story's root `screen:` runs over the story's map
 *   (examples/verification/effects/story.html).
 * - **Lazy:** only a page with screen passes fetches `backends/screen*.js`.
 * - **Absence (R15, AE4):** on maplibre-gl 4.7.1, with the WebGL2 check
 *   forced to fail (a spec hook), and on a real WebGL1 context (maplibre-gl
 *   5's `contextType: webgl`), the map draws unprocessed with exactly one
 *   warning naming every pass, and the chunk is never fetched.
 */
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { differingPixels } from "./pixels";
import { callers, countRepaints, counts, settle } from "./repaints";

const MAPLIBRE_DIR = process.env.VERIFY_MAPLIBRE_DIR ?? join(process.cwd(), "node_modules/maplibre-gl");
const VENDOR_VERSION: string = JSON.parse(readFileSync(join(MAPLIBRE_DIR, "package.json"), "utf8")).version;
const MAJOR = Number(VENDOR_VERSION.split(".")[0]);
const V5 = MAJOR >= 5;
const PAGE = "/examples/verification/effects/index.html";
const W = 800;
const H = 600;

test.use({ viewport: { width: W, height: H } });
test.describe.configure({ mode: "serial" });

const NOT_DRAWN = /^\[effects\] screen pass not drawn \(/;

/** Fail the test on any page error or off-origin request (hermeticity); collect warnings and screen-chunk requests. */
async function guard(page: Page) {
  const errors: string[] = [];
  const warnings: string[] = [];
  const chunks: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
    if (m.type() === "warning") warnings.push(m.text());
  });
  page.on("request", (r) => {
    if (/\/backends\/screen[^/]*\.js(\?|$)/.test(r.url())) chunks.push(r.url());
  });
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url) || /^(data|blob):/.test(url)) return route.continue();
    errors.push(`external request (suite must stay hermetic): ${url}`);
    return route.abort();
  });
  return { errors, warnings, chunks };
}

async function open(page: Page, query: string): Promise<void> {
  await page.goto(`${PAGE}?doc=screen&${query}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (window as any).__fx?.ready, undefined, { timeout: 60_000 });
  await page.evaluate(async () => {
    const s = (window as any).__fx;
    await s.whenEffectsReady();
    await s.idle();
    await new Promise((r) => setTimeout(r, 200));
    // The HUD and MapLibre's controls (the attribution) overlay the canvas
    // in a screenshot: out of the whole-frame comparisons.
    document.getElementById("hud")?.style.setProperty("display", "none");
    for (const c of document.querySelectorAll<HTMLElement>(".maplibregl-control-container")) c.style.setProperty("display", "none");
  });
}

async function shot(page: Page): Promise<PNG> {
  return PNG.sync.read(await page.locator("canvas.maplibregl-canvas").screenshot());
}

const setScreen = (page: Page, passes: unknown[]) =>
  page.evaluate((p) => (window as any).__fx.setScreen(p), passes);
const noop = (page: Page, before?: string) => page.evaluate((b) => (window as any).__fx.noop(b), before);

/** The CSS-pixel rectangle of a lng/lat box, inset by `inset` px. */
async function rect(page: Page, [w, s, e, n]: number[], inset = 0) {
  const [a, b] = await page.evaluate(
    ([sw, ne]) => {
      const m = (window as any).__fx.map;
      const p = m.project(sw);
      const q = m.project(ne);
      return [
        [p.x, p.y],
        [q.x, q.y],
      ];
    },
    [
      [w, s],
      [e, n],
    ]
  );
  return { x0: Math.ceil(a![0]! + inset), x1: Math.floor(b![0]! - inset), y0: Math.ceil(b![1]! + inset), y1: Math.floor(a![1]! - inset) };
}

/** In-page: the live layer order, custom layers included (getStyle() leaves them out). */
const ORDER = () =>
  (window as any).__fx.map.getLayersOrder ? (window as any).__fx.map.getLayersOrder() : (window as any).__fx.map.style._order;

const PATCH_LOWER = [-74.004, 40.6985, -74.0025, 40.6995];
const PATCH_UPPER = [-74.0015, 40.6985, -74.0, 40.6995];
const LAMP = [-73.999, 40.7005, -73.9985, 40.701];
const BLOCKS = [-74.0035, 40.7008, -74.0028, 40.7015];

const px = (png: PNG, x: number, y: number) => {
  const i = (y * png.width + x) * 4;
  return [png.data[i]!, png.data[i + 1]!, png.data[i + 2]!];
};
const maxDev = (a: number[], b: number[]) => Math.max(...a.map((v, k) => Math.abs(v - b[k]!)));

/** Max channel deviation between two shots over a rectangle. */
function regionDev(a: PNG, b: PNG, r: { x0: number; x1: number; y0: number; y1: number }): number {
  let m = 0;
  for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) m = Math.max(m, maxDev(px(a, x, y), px(b, x, y)));
  return m;
}

/** Max channel deviation of `out` from `f(base)` over the whole frame. */
function cpuDev(base: PNG, out: PNG, f: (c: number[]) => number[]): number {
  let m = 0;
  for (let y = 0; y < base.height; y++) for (let x = 0; x < base.width; x++) m = Math.max(m, maxDev(px(out, x, y), f(px(base, x, y))));
  return m;
}

/**
 * The pixel (image coordinates) whose colour a block of `b` frame pixels
 * takes: floor(b / 2) into the block, the grid anchored at the frame's
 * bottom-left (GL's origin).
 */
function blockSource(x: number, y: number, b: number, w: number, h: number): [number, number] {
  const yg = h - 1 - y;
  const ax = Math.min(Math.floor(x / b) * b + Math.floor(b / 2), w - 1);
  const ay = Math.min(Math.floor(yg / b) * b + Math.floor(b / 2), h - 1);
  return [ax, h - 1 - ay];
}

/** Max channel deviation of `out` from the CPU's pixelate of `base` at block `b`. */
function pixelateDev(base: PNG, out: PNG, b: number): number {
  let m = 0;
  for (let y = 0; y < base.height; y++) {
    for (let x = 0; x < base.width; x++) {
      const [sx, sy] = blockSource(x, y, b, base.width, base.height);
      m = Math.max(m, maxDev(px(out, x, y), px(base, sx, sy)));
    }
  }
  return m;
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/**
 * The block a frame is drawn in, measured from it: the greatest common
 * divisor of every run of one colour along its rows and columns, the first
 * and last run of each line left out (cut by the frame's edge). 1 for an
 * unpixelated frame with any detail.
 */
function runBlock(png: PNG): number {
  let g = 0;
  const line = (n: number, at: (k: number) => string) => {
    const runs: number[] = [];
    let run = 1;
    for (let k = 1; k < n; k++) {
      if (at(k) === at(k - 1)) run++;
      else {
        runs.push(run);
        run = 1;
      }
    }
    for (const r of runs.slice(1)) g = gcd(g, r);
  };
  for (let y = 0; y < png.height; y++) line(png.width, (x) => px(png, x, y).join());
  for (let x = 0; x < png.width; x++) line(png.height, (y) => px(png, x, y).join());
  return g;
}

/** Zoom the map in place (same centre) and wait for the frame. */
const zoomTo = (page: Page, zoom: number) =>
  page.evaluate(async (z) => {
    const s = (window as any).__fx;
    s.map.jumpTo({ zoom: z });
    await s.idle();
  }, zoom);

const invert = (c: number[]) => c.map((v) => 255 - v);
const half = (c: number[]) => c.map((v) => Math.round(v * 0.5));

test.describe("the screen backend on maplibre-gl ≥ 5", () => {
  test.skip(!V5, `the screen backend needs maplibre-gl 5 (vendor is ${VENDOR_VERSION}); the absence test covers v4`);

  for (const aa of [0, 1]) {
    test(`the copy is exact: an identity pass equals a do-nothing layer in the same slot (antialias ${aa ? "on" : "off"})`, async ({ page }) => {
      const g = await guard(page);
      await open(page, `aa=${aa}`);
      for (const before of [undefined, "labels"]) {
        await noop(page, before);
        const base = await shot(page);
        await setScreen(page, [{ type: "identity", ...(before ? { before } : {}) }]);
        const errors = await page.evaluate(async () => {
          const s = (window as any).__fx;
          const layer = s.screen()[0];
          layer.debug.checkErrors(true);
          s.map.triggerRepaint();
          await s.idle();
          layer.debug.checkErrors(false);
          return { errors: layer.debug.errors(), stats: { ...layer.stats } };
        });
        expect(errors.errors, "GL errors inside the pass").toEqual([]);
        expect(errors.stats.copies).toBeGreaterThan(0);
        expect(differingPixels(base, await shot(page)), `identity ${before ? `before ${before}` : "on top"}`).toBe(0);
      }
      expect(g.errors, g.errors.join("\n")).toEqual([]);
    });
  }

  test("each built-in against its expectation (R14)", async ({ page }) => {
    const g = await guard(page);
    await open(page, "");
    await setScreen(page, [{ type: "identity" }]);
    const base = await shot(page);
    const lamp = await rect(page, LAMP);
    const lower = await rect(page, PATCH_LOWER, 4);
    const upper = await rect(page, PATCH_UPPER, 4);
    const ground = { x0: 10, x1: 120, y0: H - 120, y1: H - 10 }; // bottom-left: far from the lamp and the label

    // bloom: the lamp (the only thing above the threshold) glows; dim things don't.
    await setScreen(page, [{ type: "bloom", intensity: 1.5 }]);
    const bloom = await shot(page);
    let ring = 0;
    let ringN = 0;
    for (let x = lamp.x0 - 8; x <= lamp.x1 + 8; x++) {
      for (const y of [lamp.y0 - 6, lamp.y1 + 6]) {
        ring += px(bloom, x, y)[0]! - px(base, x, y)[0]!;
        ringN++;
      }
    }
    console.log(`[screen] bloom: ring +${(ring / ringN).toFixed(1)} red`);
    expect(ring / ringN, "bloom brightens around the lamp").toBeGreaterThan(8);
    expect(regionDev(base, bloom, ground), "bloom leaves dark ground alone").toBeLessThanOrEqual(1);
    expect(regionDev(base, bloom, lower), "bloom leaves a dim patch alone").toBeLessThanOrEqual(1);

    // grain: bounded, zero-mean, nearly everywhere.
    await setScreen(page, [{ type: "grain", amount: 0.1, animate: false }]);
    const grain = await shot(page);
    let sum = 0;
    let abs = 0;
    let changed = 0;
    let worst = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const d = px(grain, x, y)[1]! - px(base, x, y)[1]!;
        const b = px(base, x, y)[1]!;
        if (b > 20 && b < 235) worst = Math.max(worst, Math.abs(d));
        sum += d;
        abs += Math.abs(d);
        if (d !== 0) changed++;
      }
    }
    const n = W * H;
    console.log(`[screen] grain: mean ${(sum / n).toFixed(2)}, mean |d| ${(abs / n).toFixed(2)}, max ${worst}, changed ${(changed / n).toFixed(2)}`);
    expect(worst).toBeLessThanOrEqual(Math.ceil(0.05 * 255) + 1);
    expect(Math.abs(sum / n)).toBeLessThan(1.5);
    expect(abs / n).toBeGreaterThan(3);
    expect(changed / n).toBeGreaterThan(0.8);

    // vignette: the formula, on the CPU, from the identity frame.
    const v = { strength: 0.8, radius: 0.3, softness: 0.5 };
    await setScreen(page, [{ type: "vignette", ...v }]);
    const vig = await shot(page);
    let vdev = 0;
    for (let y = 2; y < H; y += 23) {
      for (let x = 3; x < W; x += 29) {
        const u = (x + 0.5) / W - 0.5;
        const w = 1 - (y + 0.5) / H - 0.5;
        const r = Math.hypot(u, w) * Math.SQRT2;
        const t = Math.min(Math.max((r - v.radius) / v.softness, 0), 1);
        const k = t * t * (3 - 2 * t) * v.strength;
        vdev = Math.max(vdev, maxDev(px(vig, x, y), px(base, x, y).map((c) => c * (1 - k))));
      }
    }
    console.log(`[screen] vignette: max deviation from the formula ${vdev.toFixed(2)}`);
    expect(vdev).toBeLessThanOrEqual(2);
    expect(maxDev(px(vig, W / 2, H / 2 + 40), px(base, W / 2, H / 2 + 40))).toBeLessThanOrEqual(1);

    // palette: only palette colors; with dither off, the nearest one.
    const colors = [
      [0, 0, 0],
      [255, 255, 255],
      [58, 143, 90],
      [47, 95, 176],
    ];
    const hexes = ["#000000", "#ffffff", "#3a8f5a", "#2f5fb0"];
    const nearest = (c: number[]) =>
      colors.reduce((best, p) => (p.reduce((s, v, k) => s + (v - c[k]!) ** 2, 0) < best.reduce((s, v, k) => s + (v - c[k]!) ** 2, 0) ? p : best));
    await setScreen(page, [{ type: "palette", colors: hexes, dither: 0 }]);
    const pal = await shot(page);
    let exact = 0;
    let inPalette = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const c = px(pal, x, y);
        if (maxDev(c, nearest(px(base, x, y))) <= 1) exact++;
        if (colors.some((p) => maxDev(c, p) <= 1)) inPalette++;
      }
    }
    console.log(`[screen] palette (no dither): nearest ${(exact / n).toFixed(4)}, in palette ${(inPalette / n).toFixed(4)}`);
    expect(inPalette).toBe(n);
    expect(exact / n).toBeGreaterThan(0.995);
    await setScreen(page, [{ type: "palette", colors: hexes, dither: 4, spread: 0.5 }]);
    const dith = await shot(page);
    const seen = new Set<string>();
    let dithIn = 0;
    for (let y = ground.y0; y <= ground.y1; y++) {
      for (let x = ground.x0; x <= ground.x1; x++) {
        const c = px(dith, x, y);
        if (colors.some((p) => maxDev(c, p) <= 1)) dithIn++;
        seen.add(c.join(","));
      }
    }
    expect(dithIn).toBe((ground.x1 - ground.x0 + 1) * (ground.y1 - ground.y0 + 1));
    expect(seen.size, "ordered dither mixes palette colors over a flat ground").toBeGreaterThanOrEqual(2);

    // edges: outlines on the patches' edges, interiors untouched.
    await setScreen(page, [{ type: "edges", color: "#ff00ff", threshold: 0.2 }]);
    const edge = await shot(page);
    expect(regionDev(base, edge, lower)).toBeLessThanOrEqual(1);
    expect(regionDev(base, edge, upper)).toBeLessThanOrEqual(1);
    expect(regionDev(base, edge, ground)).toBeLessThanOrEqual(1);
    const outer = await rect(page, PATCH_UPPER);
    let rows = 0;
    let hits = 0;
    for (let y = outer.y0 + 4; y <= outer.y1 - 4; y++) {
      rows++;
      for (let x = outer.x0 - 2; x <= outer.x0 + 2; x++) {
        const [r, gg, b] = px(edge, x, y);
        if (r! > 200 && gg! < 60 && b! > 200) {
          hits++;
          break;
        }
      }
    }
    expect(hits, "every row along patch-upper's west edge is outlined").toBe(rows);
    expect(g.errors, g.errors.join("\n")).toEqual([]);
  });

  test("two passes ping-pong in document order", async ({ page }) => {
    const g = await guard(page);
    await open(page, "");
    await setScreen(page, [{ type: "identity" }, { type: "identity" }]);
    const base = await shot(page);
    await setScreen(page, [{ type: "invert" }, { type: "half" }]);
    const ih = await shot(page);
    await setScreen(page, [{ type: "half" }, { type: "invert" }]);
    const hi = await shot(page);
    const d1 = cpuDev(base, ih, (c) => half(invert(c)));
    const d2 = cpuDev(base, hi, (c) => invert(half(c)));
    console.log(`[screen] ping-pong: [invert, half] dev ${d1}, [half, invert] dev ${d2}`);
    expect(d1).toBeLessThanOrEqual(1);
    expect(d2).toBeLessThanOrEqual(1);
    expect(differingPixels(ih, hi)).toBeGreaterThan(W * H * 0.9);

    // Three passes: the copy target is written as well as read (a -> b -> a -> frame).
    await setScreen(page, [{ type: "invert" }, { type: "half" }, { type: "invert" }]);
    const ihi = await shot(page);
    const d3 = cpuDev(base, ihi, (c) => invert(half(invert(c))));
    // A glow pass followed by another: the glow reads the pass's own input, then the next pass reads its output.
    await setScreen(page, [{ type: "bloom", intensity: 1.5 }]);
    const bloomed = await shot(page);
    await setScreen(page, [{ type: "bloom", intensity: 1.5 }, { type: "invert" }]);
    const bi = await shot(page);
    const d4 = cpuDev(bloomed, bi, invert);
    console.log(`[screen] ping-pong: [invert, half, invert] dev ${d3}, [bloom, invert] vs invert(bloom) dev ${d4}`);
    expect(d3).toBeLessThanOrEqual(1);
    expect(d4).toBeLessThanOrEqual(1);
    expect(differingPixels(bloomed, base), "bloom did something to compose").toBeGreaterThan(100);
    expect(g.errors, g.errors.join("\n")).toEqual([]);
  });

  test("two placements in one frame share the targets and both draw", async ({ page }) => {
    const g = await guard(page);
    await open(page, "");
    await noop(page, "labels");
    const base = await shot(page);
    await setScreen(page, [{ type: "invert", before: "labels" }, { type: "invert" }]);
    const out = await shot(page);
    const layers = await page.evaluate(() => (window as any).__fx.screen().map((l: any) => ({ before: l.before ?? null, frames: l.stats.frames })));
    expect(layers.map((l: any) => l.before).sort()).toEqual(["labels", null].sort());
    for (const l of layers) expect(l.frames).toBeGreaterThan(0);
    // the ground went through both (inverted twice: itself); the label through the top one only
    expect(maxDev(px(out, 20, 20), px(base, 20, 20))).toBeLessThanOrEqual(1);
    const [lx, ly] = await page.evaluate(() => {
      const p = (window as any).__fx.map.project([-74.0012, 40.702]);
      return [Math.round(p.x), Math.round(p.y)];
    });
    let core = 0;
    let flipped = 0;
    for (let y = ly! - 28; y <= ly! + 28; y++) {
      for (let x = lx! - 170; x <= lx! + 170; x++) {
        const c = px(base, x, y);
        if (maxDev(c, [17, 17, 17]) > 3 && maxDev(c, [255, 255, 255]) > 3) continue;
        core++;
        if (maxDev(px(out, x, y), invert(c)) <= 3) flipped++;
      }
    }
    console.log(`[screen] two placements: ${flipped}/${core} label core px inverted once`);
    expect(core).toBeGreaterThan(200);
    expect(flipped / core).toBeGreaterThan(0.95);
    expect(g.errors, g.errors.join("\n")).toEqual([]);
  });

  test("pixelate: each block is the frame's pixel at its centre, at every size (CPU reference, ml-5ya9)", async ({ page }) => {
    const g = await guard(page);
    await open(page, "");
    await setScreen(page, [{ type: "identity" }]);
    const base = await shot(page);
    const report: string[] = [];
    for (const size of [1, 2, 3, 4, 7]) {
      await setScreen(page, [{ type: "pixelate", size }]);
      const out = await shot(page);
      const dev = pixelateDev(base, out, size);
      const measured = runBlock(out);
      report.push(`size ${size}: dev ${dev}, runs gcd ${measured}`);
      expect(dev, `size ${size} vs the CPU's nearest-neighbour blocks`).toBeLessThanOrEqual(1);
      expect(measured, `size ${size}: the frame's runs`).toBe(size);
    }
    console.log(`[screen] pixelate: ${report.join("; ")}`);
    expect(g.errors, g.errors.join("\n")).toEqual([]);
  });

  test("pixelate: the passes after it work per block (a dithered palette is one colour per block)", async ({ page }) => {
    const g = await guard(page);
    await open(page, "");
    const hexes = ["#000000", "#ffffff", "#3a8f5a", "#2f5fb0"];
    await setScreen(page, [{ type: "palette", colors: hexes, dither: 4, spread: 0.5 }]);
    const perPixel = runBlock(await shot(page));
    await setScreen(page, [{ type: "pixelate", size: 3 }, { type: "palette", colors: hexes, dither: 4, spread: 0.5 }]);
    const out = await shot(page);
    const perBlock = runBlock(out);
    // the dither still mixes colours over the flat ground: per block, not per pixel
    const ground = new Set<string>();
    for (let y = H - 120; y < H - 10; y++) for (let x = 10; x < 120; x++) ground.add(px(out, x, y).join());
    console.log(`[screen] pixelate+palette: runs gcd ${perPixel} alone, ${perBlock} after pixelate 3; ${ground.size} colours on the ground`);
    expect(perPixel).toBe(1);
    expect(perBlock).toBe(3);
    expect(ground.size).toBeGreaterThanOrEqual(2);
    expect(g.errors, g.errors.join("\n")).toEqual([]);
  });

  test("params that follow the zoom: pixelate's size as interpolate and as step, re-read as the map zooms", async ({ page }) => {
    const g = await guard(page);
    await open(page, "");
    // attached once, at z16; then only the camera moves
    await setScreen(page, [{ type: "pixelate", size: ["interpolate", ["linear"], ["zoom"], 15, 1, 17, 5] }]);
    const seen: Array<[number, number]> = [];
    for (const zoom of [15, 16, 16.5, 17, 17.5, 14]) {
      await zoomTo(page, zoom);
      seen.push([zoom, runBlock(await shot(page))]);
    }
    console.log(`[screen] interpolate 15→1, 17→5: ${seen.map(([z, b]) => `z${z} ${b}`).join(", ")}`);
    // 16.5: 1 + 4 × 0.75 = 4; outside the stops it clamps
    expect(seen).toEqual([[15, 1], [16, 3], [16.5, 4], [17, 5], [17.5, 5], [14, 1]]);

    await zoomTo(page, 16);
    await setScreen(page, [{ type: "pixelate", size: ["step", ["zoom"], 2, 16.5, 6] }]);
    const step: Array<[number, number]> = [];
    for (const zoom of [16, 16.49, 16.5, 17.5, 15]) {
      await zoomTo(page, zoom);
      step.push([zoom, runBlock(await shot(page))]);
    }
    console.log(`[screen] step 2, 16.5→6: ${step.map(([z, b]) => `z${z} ${b}`).join(", ")}`);
    expect(step).toEqual([[16, 2], [16.49, 2], [16.5, 6], [17.5, 6], [15, 2]]);
    expect(g.errors, g.errors.join("\n")).toEqual([]);
  });

  test("a layer effect under pixelate reads its block as i.block, at the zoom it draws at", async ({ page }) => {
    const g = await guard(page);
    await open(page, "");
    await page.evaluate(async () => {
      const s = (window as any).__fx;
      await s.fx.attachEffects(s.map, [{ layerId: "patch-lower", effect: { type: "block-probe" } }]).ready();
      await s.idle();
    });
    /** The probe's grey at the patch's centre, as i.block (grey = block / 8). */
    const probe = async () => {
      const r = await rect(page, PATCH_LOWER, 4);
      const c = px(await shot(page), Math.round((r.x0 + r.x1) / 2), Math.round((r.y0 + r.y1) / 2));
      return Math.round((c[0]! / 255) * 8 * 10) / 10;
    };
    await setScreen(page, []);
    const none = await probe();
    await setScreen(page, [{ type: "pixelate", size: 3 }]);
    const three = await probe();
    await setScreen(page, [{ type: "pixelate", size: ["step", ["zoom"], 2, 16.5, 5] }]);
    const two = await probe();
    await zoomTo(page, 17);
    const five = await probe();
    console.log(`[screen] i.block: none ${none}, size 3 → ${three}, step at z16 → ${two}, at z17 → ${five}`);
    expect([none, three, two, five]).toEqual([1, 3, 2, 5]);
    expect(g.errors, g.errors.join("\n")).toEqual([]);
  });

  test("a pass written as the deprecated screen_color draws the same pixels as on EffectInput, with one warning (ml-3mwb.7.10)", async ({ page }) => {
    const deprecated = (w: string[]) => w.filter((m) => /deprecated/.test(m) && /screen_color/.test(m));
    // the built-ins and the page's probes are all on the contract: no deprecation
    const plain = await guard(page);
    await open(page, "");
    expect(deprecated(plain.warnings), plain.warnings.join("\n")).toEqual([]);

    const g = await guard(page);
    await open(page, "legacy=1");
    const lines = deprecated(g.warnings);
    expect(lines, g.warnings.join("\n")).toHaveLength(1);
    expect(lines[0]).toMatch(/screen effect "legacy-probe" defines vec4 screen_color\(ScreenInput s\), which is deprecated/);
    await setScreen(page, [{ type: "identity" }]);
    const base = await shot(page);
    for (const before of [[], [{ type: "pixelate", size: 3 }]]) {
      await setScreen(page, [...before, { type: "frame-probe" }]);
      const now = await shot(page);
      await setScreen(page, [...before, { type: "legacy-probe" }]);
      const legacy = await shot(page);
      const n = differingPixels(now, legacy);
      const changed = differingPixels(base, now);
      console.log(`[screen] legacy-probe vs frame-probe${before.length ? " after pixelate 3" : ""}: ${n} px differ; frame-probe changed ${changed} px of the frame`);
      expect(changed, "the probe draws something").toBeGreaterThan(W * H * 0.5);
      expect(n, "the bridge reads what the struct does").toBe(0);
    }
    // still one warning: registering is where it is said, not each frame or attach
    expect(deprecated(g.warnings)).toHaveLength(1);
    expect(g.warnings.filter((w) => NOT_DRAWN.test(w))).toEqual([]);
    expect(g.errors, g.errors.join("\n")).toEqual([]);
  });

  test("before: labels keeps label centres crisp (within 5/255 of a do-nothing layer)", async ({ page }) => {
    const g = await guard(page);
    await open(page, "");
    await noop(page, "labels");
    const base = await shot(page);
    const [lx, ly] = await page.evaluate(() => {
      const p = (window as any).__fx.map.project([-74.0012, 40.702]);
      return [Math.round(p.x), Math.round(p.y)];
    });
    const box = { x0: lx! - 170, x1: lx! + 170, y0: ly! - 28, y1: ly! + 28 };
    const core: Array<[number, number]> = [];
    for (let y = box.y0; y <= box.y1; y++) {
      for (let x = box.x0; x <= box.x1; x++) {
        const c = px(base, x, y);
        if (maxDev(c, [17, 17, 17]) <= 3 || maxDev(c, [255, 255, 255]) <= 3) core.push([x, y]);
      }
    }
    expect(core.length, "label core pixels found").toBeGreaterThan(200);

    await setScreen(page, [{ type: "invert", before: "labels" }]);
    const kept = await shot(page);
    const worst = Math.max(...core.map(([x, y]) => maxDev(px(kept, x, y), px(base, x, y))));
    await setScreen(page, [{ type: "invert" }]);
    const top = await shot(page);
    const flipped = core.filter(([x, y]) => maxDev(px(top, x, y), px(base, x, y)) > 100).length;
    console.log(`[screen] before: labels: ${core.length} core px, worst ${worst}; control (on top) ${flipped} flipped`);
    expect(worst).toBeLessThanOrEqual(5);
    expect(flipped / core.length, "control: a pass on top inverts the label").toBeGreaterThan(0.95);
    // the ground around the label was processed
    expect(maxDev(px(kept, 20, 20), invert(px(base, 20, 20)))).toBeLessThanOrEqual(1);
    expect(g.warnings.filter((w) => /opaque fill/.test(w))).toEqual([]);
    expect(g.errors, g.errors.join("\n")).toEqual([]);
  });

  test("an opaque fill above before: is processed anyway, and one warning says so (S2)", async ({ page }) => {
    const g = await guard(page);
    await open(page, "");
    await noop(page, "patch-upper");
    const base = await shot(page);
    await setScreen(page, [{ type: "invert", before: "patch-upper" }]);
    const out = await shot(page);
    const upper = await rect(page, PATCH_UPPER, 4);
    const c = [(upper.x0 + upper.x1) >> 1, (upper.y0 + upper.y1) >> 1] as const;
    expect(maxDev(px(out, c[0], c[1]), invert(px(base, c[0], c[1])))).toBeLessThanOrEqual(1);
    const opaque = await page.evaluate(() => (window as any).__fx.screen()[0].opaqueAbove);
    expect(opaque).toEqual(["patch-upper", "lamp"]);
    const lines = g.warnings.filter((w) => /screen pass before "patch-upper"/.test(w));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/"patch-upper", "lamp" are opaque fills or backgrounds below the first 3D layer/);
    expect(g.errors, g.errors.join("\n")).toEqual([]);
  });

  test("placement: a top pass stays above an extrusion effect's layer; a missing before: warns and runs on top", async ({ page }) => {
    const g = await guard(page);
    await open(page, "screen=identity");
    const order = await page.evaluate(ORDER);
    expect(order[order.length - 1]).toMatch(/^::fx-screen-/);
    expect(order).toContain("blocks::fx-flat-ink");
    expect(await page.evaluate(() => (window as any).__fx.screen()[0].stats.placementOk)).toBe(1);

    await setScreen(page, [{ type: "identity", before: "nope" }]);
    const after = await page.evaluate(ORDER);
    expect(after[after.length - 1]).toMatch(/^::fx-screen-/);
    expect(g.warnings).toContain(
      '[effects] screen pass "identity": before layer "nope" is not in the map; the pass runs over the whole frame.'
    );
    expect(g.errors, g.errors.join("\n")).toEqual([]);
  });

  test("a resized canvas is followed", async ({ page }) => {
    const g = await guard(page);
    await open(page, "");
    await page.setViewportSize({ width: 640, height: 420 });
    await page.evaluate(() => (window as any).__fx.idle());
    await noop(page);
    const base = await shot(page);
    await setScreen(page, [{ type: "identity" }, { type: "identity" }]);
    expect(differingPixels(base, await shot(page))).toBe(0);
    const stats = await page.evaluate(() => (window as any).__fx.screen()[0].stats);
    expect([stats.width, stats.height]).toEqual([640, 420]);
    expect(g.errors, g.errors.join("\n")).toEqual([]);
  });

  test("animated grain repaints while visible (R19)", async ({ page }) => {
    const g = await guard(page);
    await open(page, "screen=grain");
    expect((await countRepaints(page, 1000)).effects).toBeGreaterThan(3);
    const a = await shot(page);
    await page.waitForTimeout(300);
    expect(differingPixels(a, await shot(page))).toBeGreaterThan(1000);
    expect(g.errors, g.errors.join("\n")).toEqual([]);
  });

  test("under reduced motion animated grain is a still frame (AE6)", async ({ page }) => {
    const g = await guard(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "screen=grain");
    await settle(page);
    const repaints = await countRepaints(page, 1000);
    const animation = await page.evaluate(() => (window as any).__fx.screen()[0].debug.animation());
    console.log(`[screen] reduced motion 1 s: ${counts(repaints)}`);
    // the pass asks for nothing; MapLibre's own late calls are logged, not failed
    expect(repaints.effects, callers(repaints)).toBe(0);
    expect(animation.reducedMotion).toBe(true);
    const a = await shot(page);
    await page.waitForTimeout(1000);
    expect(differingPixels(a, await shot(page))).toBe(0);
    // still, not off: the frame is grained (it differs from the identity frame nearly everywhere)
    await setScreen(page, [{ type: "identity" }]);
    const grained = differingPixels(a, await shot(page));
    console.log(`[screen] reduced motion: the still grain frame differs from identity at ${grained} px`);
    expect(grained).toBeGreaterThan(W * H * 0.5);
    expect(g.errors, g.errors.join("\n")).toEqual([]);
  });

  /** Mean red gain on a ring 6–8 px outside the lamp, `out` over `base`. */
  async function bloomRing(page: Page, out: PNG, base: PNG): Promise<number> {
    const lamp = await rect(page, LAMP);
    let ring = 0;
    let n = 0;
    for (let x = lamp.x0 - 8; x <= lamp.x1 + 8; x++) {
      for (const y of [lamp.y0 - 6, lamp.y1 + 6]) {
        ring += px(out, x, y)[0]! - px(base, x, y)[0]!;
        n++;
      }
    }
    return ring / n;
  }

  test("alpha: false (an RGB drawing buffer): the copy is exact and bloom glows", async ({ page }) => {
    const g = await guard(page);
    // Spec hook: maplibre-gl 5 and 6 force `alpha: true` on the context they
    // create, whatever canvasContextAttributes says; the backend still copes
    // with an RGB drawing buffer (a page that created the context first, a
    // future MapLibre). Force it here so the RGB8 copy path runs on a real map.
    await page.addInitScript(() => {
      const orig = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, attrs?: object, ...rest: unknown[]) {
        if (type === "webgl2" && this.classList.contains("maplibregl-canvas") && attrs) attrs = { ...attrs, alpha: false };
        return (orig as (...a: unknown[]) => unknown).call(this, type, attrs, ...rest);
      } as typeof orig;
    });
    await open(page, "");
    const attrs = await page.evaluate(() => (window as any).__fx.map.painter?.context?.gl?.getContextAttributes?.() ?? null);
    expect(attrs?.alpha).toBe(false);
    await noop(page);
    const base = await shot(page);
    await setScreen(page, [{ type: "identity" }, { type: "identity" }, { type: "identity" }]);
    const errors = await page.evaluate(async () => {
      const s = (window as any).__fx;
      const layer = s.screen()[0];
      layer.debug.checkErrors(true);
      s.map.triggerRepaint();
      await s.idle();
      layer.debug.checkErrors(false);
      return { active: layer.active, errors: layer.debug.errors(), copies: layer.stats.copies };
    });
    expect(errors.errors, "GL errors inside the pass").toEqual([]);
    expect(errors.active).toBe(true);
    expect(errors.copies).toBeGreaterThan(0);
    expect(differingPixels(base, await shot(page)), "identity x3 over an RGB buffer").toBe(0);
    await setScreen(page, [{ type: "bloom", intensity: 1.5 }]);
    const ring = await bloomRing(page, await shot(page), base);
    console.log(`[screen] alpha: false: bloom ring +${ring.toFixed(1)} red`);
    expect(ring).toBeGreaterThan(8);
    expect(g.warnings.filter((w) => NOT_DRAWN.test(w))).toEqual([]);
    expect(g.errors, g.errors.join("\n")).toEqual([]);
  });

  test("WebGL context loss: after restore the pass draws again (the bloom ring is back)", async ({ page }) => {
    const g = await guard(page);
    await open(page, "");
    await setScreen(page, [{ type: "identity" }]);
    const base = await shot(page);
    await setScreen(page, [{ type: "bloom", intensity: 1.5 }]);
    const pre = await shot(page);
    expect(await bloomRing(page, pre, base), "bloom before the loss").toBeGreaterThan(8);

    // MapLibre drops custom layers on loss and rebuilds its style on restore; the pass must come back.
    const state = await page.evaluate(async () => {
      const s = (window as any).__fx;
      const map = s.map;
      const ext = map.getCanvas().getContext("webgl2").getExtension("WEBGL_lose_context");
      const lost = new Promise((r) => map.once("webglcontextlost", r));
      ext.loseContext();
      await lost;
      await new Promise((r) => setTimeout(r, 200));
      const restored = new Promise((r) => map.once("webglcontextrestored", r));
      ext.restoreContext();
      await restored;
      const order = (): string[] => (map.getLayersOrder ? map.getLayersOrder() : map.style._order);
      const screenLayer = () => order().find((id) => id.startsWith("::fx-screen"));
      const framesAt = s.screen()[0]?.stats.frames ?? 0;
      const deadline = performance.now() + 30_000;
      while (performance.now() < deadline) {
        if (screenLayer() && (s.screen()[0]?.stats.frames ?? 0) > framesAt && map.loaded()) break;
        await s.idle();
        await new Promise((r) => setTimeout(r, 100));
      }
      await s.idle();
      await new Promise((r) => setTimeout(r, 300));
      const l = s.screen()[0];
      return { losses: s.contextLosses, layer: screenLayer() ?? null, top: order()[order().length - 1], active: l?.active, frames: l?.stats.frames - framesAt };
    });
    console.log(`[screen] after context restore: ${JSON.stringify(state)}`);
    expect(state.losses).toBe(1);
    expect(state.active).toBe(true);
    expect(state.layer).toMatch(/^::fx-screen-/);
    expect(state.top).toBe(state.layer);
    expect(state.frames).toBeGreaterThan(0);
    const post = await shot(page);
    const ring = await bloomRing(page, post, base);
    // Outside the extrusion effect's block: the extrusions backend's own
    // restore is ml-o6il (mariogiampieri/effects-context-restore), not on
    // this branch, so the block may not come back here.
    const block = await rect(page, BLOCKS, -48); // and its glow
    let changed = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (x >= block.x0 && x <= block.x1 && y >= block.y0 && y <= block.y1) continue;
        if (maxDev(px(pre, x, y), px(post, x, y)) > 2) changed++;
      }
    }
    console.log(`[screen] context restore: bloom ring +${ring.toFixed(1)} red, ${changed} px (outside the block) differ from the pre-loss frame`);
    expect(ring, "bloom after the restore").toBeGreaterThan(8);
    expect(changed).toBeLessThan(W * H * 0.001);
    expect(g.warnings.filter((w) => NOT_DRAWN.test(w))).toEqual([]);
    expect(g.errors, g.errors.join("\n")).toEqual([]);
  });

  test("a story's screen: passes run over the story's map", async ({ page }) => {
    const g = await guard(page);
    await page.goto("/examples/verification/effects/story.html?screen=invert", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => (window as any).__story?.ready, undefined, { timeout: 60_000 });
    const state = await page.evaluate(async () => {
      const s = (window as any).__story;
      await Promise.all(s.scenes().map((x: any) => x.ready()));
      await s.idle();
      const scenes = s.scenes();
      return { scenes: scenes.length, active: scenes[0]?.active ?? null, types: scenes.flatMap((x: any) => x.screen.flatMap((l: any) => l.types)) };
    });
    expect(state).toEqual({ scenes: 1, active: true, types: ["invert"] });
    const png = PNG.sync.read(await page.locator("#story canvas.maplibregl-canvas").screenshot());
    // the ground, inverted: #20242c -> #dfdbd3
    expect(maxDev(px(png, 20, 20), [0xdf, 0xdb, 0xd3])).toBeLessThanOrEqual(2);
    expect(g.warnings.filter((w) => /Screen passes are not loaded|Unknown key|not drawn/.test(w))).toEqual([]);
    expect(g.errors, g.errors.join("\n")).toEqual([]);
  });
});

test("only a page with screen passes fetches the screen chunk", async ({ page }) => {
  const g = await guard(page);
  await open(page, "");
  expect(g.chunks).toEqual([]);
  if (!V5) return; // on v4 the chunk is never fetched at all (the absence test)
  await open(page, "screen=vignette");
  expect(g.chunks.map((u) => new URL(u).pathname)).toEqual(["/packages/effects/dist/backends/screen.browser.js"]);
  expect(g.errors, g.errors.join("\n")).toEqual([]);
});

test(`absence: ${V5 ? "the WebGL2 check forced to fail" : `maplibre-gl ${VENDOR_VERSION}`} draws the map unprocessed with one warning (AE4)`, async ({ page }) => {
  const g = await guard(page);
  if (V5) {
    // Spec hook: MapLibre's own getContext("webgl2") on the map canvas
    // succeeds; every later one on that canvas (the backend's check)
    // returns null, as a WebGL1-only canvas would.
    await page.addInitScript(() => {
      const seen = new WeakSet<object>();
      const orig = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
        if (type === "webgl2" && this.classList.contains("maplibregl-canvas")) {
          if (seen.has(this)) return null;
          seen.add(this);
        }
        return (orig as (...a: unknown[]) => unknown).call(this, type, ...rest);
      } as typeof orig;
    });
  }
  await open(page, "screen=bloom,grain");
  const state = await page.evaluate(() => {
    const s = (window as any).__fx;
    return {
      scenes: s.scenes().map((x: any) => ({ active: x.active, reason: x.reason })),
      layers: (s.map.getLayersOrder ? s.map.getLayersOrder() : s.map.style._order).filter((id: string) => id.startsWith("::fx-screen")),
    };
  });
  expect(state.layers).toEqual([]);
  expect(state.scenes).toHaveLength(1);
  expect(state.scenes[0].active).toBe(false);
  const lines = g.warnings.filter((w) => NOT_DRAWN.test(w));
  expect(lines).toEqual([
    V5
      ? "[effects] screen pass not drawn (the map is not rendering with WebGL2); the map draws without bloom, grain."
      : `[effects] screen pass not drawn (maplibre-gl 5 or later is required (running ${VENDOR_VERSION})); the map draws without bloom, grain.`,
  ]);
  expect(g.chunks).toEqual([]);
  // the map itself drew: the ground's color in the corner
  const png = await shot(page);
  expect(maxDev(px(png, 20, 20), [0x20, 0x24, 0x2c])).toBeLessThanOrEqual(2);
  expect(g.errors, g.errors.join("\n")).toEqual([]);
});

test("absence on a real WebGL1 context (maplibre-gl 5 contextType: webgl, AE4)", async ({ page }) => {
  test.skip(MAJOR !== 5, "maplibre-gl 5 only: 4 is covered above, 6 is WebGL2-only");
  const g = await guard(page);
  await open(page, "screen=bloom,grain&webgl=1");
  const isGl2 = await page.evaluate(() => {
    const gl = (window as any).__fx.map.painter?.context?.gl;
    return gl ? gl instanceof WebGL2RenderingContext : null;
  });
  expect(isGl2).not.toBe(true);
  expect(g.warnings.filter((w) => NOT_DRAWN.test(w))).toEqual([
    "[effects] screen pass not drawn (the map is not rendering with WebGL2); the map draws without bloom, grain.",
  ]);
  expect(g.chunks).toEqual([]);
  expect(g.errors, g.errors.join("\n")).toEqual([]);
});
