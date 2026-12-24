/**
 * The effects gallery's looks (ml-3mwb U1, U9) — browser verification, which is
 * also the demo (examples/verification/looks/index.html), plus the BUILT
 * docs page (/examples/effects-gallery/).
 *
 * @remarks
 * Each look is a document whose layers carry effects that are not
 * built-ins: the PAGE registers them from the look's own effect.js
 * (docs/public/looks/<look>/effect.js) with `registerEffect()`. What only a
 * real map proves, per look:
 *
 *  1. it attaches: each `::fx-` layer sits directly above its static layer,
 *     draws tiles, and the frame is not the static fallback — and, for
 *     Gridrunner, reads as its look (a near-black frame lit cyan and orange);
 *  2. Gridrunner's datastreams (a line effect on the roads' glow) move:
 *     frames while the map is visible, none in a hidden tab, and none at
 *     all under reduced motion (one animation policy, R19);
 *  3. a look whose effect.js fails to load shows the static fallback, with
 *     one warning from the page and no error;
 *  4. export: `mlym emit --strict` refuses, `--with-fallbacks` ships the
 *     static layer, and that style renders in plain maplibre-gl;
 *  5. the built docs page: the live pane runs the look's effect beside the
 *     exported pane in plain maplibre-gl, and a missing effect.js turns the
 *     live pane's badge into the static-fallback notice.
 *
 * Effects reach a map that is already showing (ml-wyxo): the demo page
 * loads the map first and the effects after, as the docs page may.
 *
 * Hermetic: the demo runs on the vendored lower-Manhattan fixture
 * (OpenStreetMap, ODbL) and the e2e server's empty glyphs; the docs page's
 * OpenFreeMap requests are answered from the same fixture. Any other
 * off-origin request fails the test. On a maplibre-gl 4 leg the effect
 * backends declare absence and the static map renders (test 6). Test 5
 * needs the docs build (`pnpm --filter @maplibre-yaml/docs build`).
 */
import { test, expect, type Page, type Route } from "@playwright/test";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";

const ROOT = join(__dirname, "..");
const DIST = join(ROOT, "docs", "dist");
const PORT = Number(process.env.VERIFY_PORT ?? 4174);
const ORIGIN = `http://localhost:${PORT}`;
const PAGE = "/examples/verification/looks/index.html";
const VENDOR_MAJOR = Number(
  // e2e/server.mjs serves VERIFY_MAPLIBRE_DIR when set (another major, locally)
  JSON.parse(readFileSync(join(process.env.VERIFY_MAPLIBRE_DIR ?? join(ROOT, "node_modules/maplibre-gl"), "package.json"), "utf8")).version.split(".")[0]
);
const V5 = VENDOR_MAJOR >= 5;
/** The maplibre-gl the docs build bundled (the CI matrix overrides it). */
const DOCS_V5 =
  Number(JSON.parse(readFileSync(join(ROOT, "docs/node_modules/maplibre-gl/package.json"), "utf8")).version.split(".")[0]) >= 5;
const CLI = join(ROOT, "packages/cli/dist/cli.js");

test.use({ viewport: { width: 1000, height: 700 } });
test.describe.configure({ mode: "serial" });

const TILEJSON = {
  tilejson: "3.0.0",
  tiles: [`${ORIGIN}/examples/gallery/fixtures/omt/{z}/{x}/{y}.pbf`],
  minzoom: 13,
  maxzoom: 14,
  bounds: [-74.035, 40.695, -73.985, 40.735],
};

/**
 * Route every request; collect page errors, console errors and warnings.
 * Localhost passes; the docs page's OpenFreeMap tiles and glyphs and its
 * site-wide stylesheet are answered locally; anything else fails the test.
 */
async function guard(page: Page): Promise<{ errors: string[]; warnings: string[] }> {
  const errors: string[] = [];
  const warnings: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
    if (m.type() === "warning") warnings.push(m.text());
  });
  await page.route("**/*", async (route: Route) => {
    const url = new URL(route.request().url());
    const cors = { "access-control-allow-origin": "*" };
    if (/^(localhost|127\.0\.0\.1)$/.test(url.hostname) || /^(data|blob):/.test(url.protocol)) return route.continue();
    if (url.href === "https://tiles.openfreemap.org/planet") {
      return route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(TILEJSON) });
    }
    if (url.origin === "https://tiles.openfreemap.org" && url.pathname.startsWith("/fonts/")) {
      return route.fulfill({ status: 200, headers: { ...cors, "content-type": "application/x-protobuf" }, body: Buffer.alloc(0) });
    }
    if (url.href === "https://unpkg.com/maplibre-gl@4.1.0/dist/maplibre-gl.css") {
      return route.fulfill({ status: 200, headers: cors, contentType: "text/css", body: "" });
    }
    errors.push(`external request (suite must stay hermetic): ${url.href}`);
    return route.abort();
  });
  return { errors, warnings };
}

/** Open the demo and wait until the map is idle and the look's effect has built. */
async function open(page: Page, query: string): Promise<void> {
  await page.goto(`${PAGE}?${query}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (window as any).__look?.ready, undefined, { timeout: 60_000 });
  await page.evaluate(async () => {
    const s = (window as any).__look;
    await s.whenEffectsReady();
    await s.idle();
    await new Promise((r) => setTimeout(r, 300));
  });
}

async function shot(page: Page): Promise<PNG> {
  return PNG.sync.read(await page.locator("canvas.maplibregl-canvas").screenshot());
}

function differingPixels(a: PNG, b: PNG): number {
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const d = Math.abs(a.data[i]! - b.data[i]!) + Math.abs(a.data[i + 1]! - b.data[i + 1]!) + Math.abs(a.data[i + 2]! - b.data[i + 2]!);
    if (d > 30) n++;
  }
  return n;
}

/** Shares of near-black, cyan-lit and orange-lit pixels. */
function palette(img: PNG): { dark: number; cyan: number; orange: number } {
  let dark = 0, cyan = 0, orange = 0;
  const n = img.width * img.height;
  for (let i = 0; i < img.data.length; i += 4) {
    const r = img.data[i]!, g = img.data[i + 1]!, b = img.data[i + 2]!;
    if (r + g + b < 90) dark++;
    else if (b > 120 && g > 120 && r < 0.7 * b) cyan++;
    else if (r > 150 && r > 1.4 * b && g < r) orange++;
  }
  return { dark: dark / n, cyan: cyan / n, orange: orange / n };
}

const state = (page: Page) =>
  page.evaluate(() => {
    const s = (window as any).__look;
    return {
      order: s.map.getLayersOrder() as string[],
      opacity: s.map.getPaintProperty("buildings", "fill-extrusion-opacity"),
      glowOpacity: s.map.getPaintProperty("roads-glow", "line-opacity"),
      buildings: s.map.queryRenderedFeatures(undefined, { layers: ["buildings"] }).length as number,
      effects: s.effects().map((e: any) => ({
        layerId: e.layerId,
        type: e.type,
        active: e.active,
        reason: e.reason,
        customLayerId: e.handle?.customLayerId,
        tilesDrawn: e.handle?.stats?.tilesDrawn ?? 0,
      })),
    };
  });

test.describe("effects gallery looks on the hermetic demo (maplibre-gl 5+)", () => {
  test.skip(!V5, `the extrusions backend needs maplibre-gl 5 (vendor is ${VENDOR_MAJOR}); test 6 covers the v4 posture`);

  test("1. gridrunner attaches above its static layers and reads as its look, not the fallback", async ({ page }) => {
    const { errors } = await guard(page);
    await open(page, "look=gridrunner");
    const s = await state(page);
    const any = { customLayerId: expect.any(String), tilesDrawn: expect.any(Number) };
    expect(s.effects).toEqual([
      { layerId: "roads-glow", type: "datastream", active: true, reason: undefined, ...any },
      { layerId: "buildings", type: "gridrunner", active: true, reason: undefined, ...any },
    ]);
    for (const fx of s.effects) {
      expect(fx.tilesDrawn, fx.layerId).toBeGreaterThan(0);
      expect(s.order[s.order.indexOf(fx.customLayerId) - 1]).toBe(fx.layerId);
    }
    expect(s.opacity).toBe(0);
    expect(s.glowOpacity).toBe(0);
    const effect = await shot(page);

    await open(page, "look=gridrunner&fx=0");
    const fallback = await shot(page);
    const changed = differingPixels(effect, fallback) / (effect.width * effect.height);
    const look = palette(effect), plain = palette(fallback);
    console.log(`[looks] gridrunner: ${(changed * 100).toFixed(1)}% px differ from the fallback; effect ${JSON.stringify(look)} vs static ${JSON.stringify(plain)}`);
    expect(changed).toBeGreaterThan(0.15);
    // A near-black city lit in cyan, with orange accents: the effects add the light.
    expect(look.dark).toBeGreaterThan(0.25);
    expect(look.cyan).toBeGreaterThan(0.08);
    expect(look.cyan).toBeGreaterThan(3 * plain.cyan);
    expect(look.orange).toBeGreaterThan(0.01);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("2. the datastreams move: frames while visible, none in a hidden tab, and none at all under reduced motion", async ({ page }) => {
    const { errors } = await guard(page);
    const countFor = (ms: number) =>
      page.evaluate(async (dt) => {
        const s = (window as any).__look;
        s.counters.reset();
        await new Promise((r) => setTimeout(r, dt));
        return { triggerRepaint: s.counters.triggerRepaint, raf: s.counters.raf };
      }, ms);
    await open(page, "look=gridrunner");
    const moving = await countFor(1000);
    // the roads' pulses at two moments differ; the buildings do not move
    const a = await shot(page);
    await page.evaluate(() => new Promise((r) => setTimeout(r, 400)));
    const b = await shot(page);
    const moved = differingPixels(a, b);
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.evaluate(() => new Promise((r) => setTimeout(r, 200)));
    const hidden = await countFor(2000);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "look=gridrunner");
    const still = await countFor(2000);
    const c = await shot(page);
    await page.evaluate(() => new Promise((r) => setTimeout(r, 400)));
    const d = await shot(page);
    console.log(
      `[looks] gridrunner datastreams: visible 1 s ${JSON.stringify(moving)}, ${moved} px moved in 0.4 s; hidden 2 s ${JSON.stringify(hidden)}; reduced motion 2 s ${JSON.stringify(still)}, ${differingPixels(c, d)} px moved`
    );
    expect(moving.triggerRepaint).toBeGreaterThan(3);
    expect(moved).toBeGreaterThan(200);
    expect(hidden.triggerRepaint).toBe(0);
    expect(hidden.raf).toBeLessThanOrEqual(2);
    expect(still.triggerRepaint).toBe(0);
    expect(still.raf).toBeLessThanOrEqual(2);
    expect(differingPixels(c, d)).toBe(0);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("3. a look whose effect.js fails to load shows the static fallback, with one warning", async ({ page }) => {
    const { errors, warnings } = await guard(page);
    await open(page, "look=gridrunner&register=/docs/public/looks/gridrunner/missing.js");
    const s = await state(page);
    expect(s.effects).toEqual([]);
    expect(s.order.some((id) => id.includes("::fx-"))).toBe(false);
    expect(s.opacity).toBeUndefined();
    expect(s.buildings).toBeGreaterThan(100);
    expect(warnings.filter((w) => w.startsWith("[looks]"))).toHaveLength(1);
    expect(warnings.find((w) => w.startsWith("[looks]"))).toContain("missing.js");
    // The 404 of the module itself is the browser's own resource error; nothing else may fail.
    expect(errors.filter((e) => !/Failed to load resource.*404/.test(e) && !/missing\.js/.test(e)), errors.join("\n")).toEqual([]);
  });
});

test("4. export: --strict refuses, --with-fallbacks ships the static layer, and it renders in plain maplibre-gl", async ({ page }) => {
  const { errors } = await guard(page);
  const out = join(ROOT, "e2e/generated/looks/gridrunner");
  mkdirSync(out, { recursive: true });
  const doc = join(out, "gridrunner.yaml");
  writeFileSync(doc, readFileSync(join(ROOT, "examples/verification/looks/gridrunner.yaml"), "utf8").replaceAll("{{origin}}", ORIGIN));

  const strict = spawnSync(process.execPath, [CLI, "emit", doc, "--strict", "--out", join(out, "strict.json")], { encoding: "utf8" });
  expect(strict.status, `${strict.stdout}${strict.stderr}`).not.toBe(0);
  expect(`${strict.stdout}${strict.stderr}`).toContain('layers.buildings.effect: effect "gridrunner"');
  execFileSync(process.execPath, [CLI, "emit", doc, "--with-fallbacks", "--out", join(out, "style.json")], { stdio: "pipe" });
  const style = JSON.parse(readFileSync(join(out, "style.json"), "utf8"));
  expect(JSON.stringify(style)).not.toContain('"effect"');
  expect(style.layers.find((l: any) => l.id === "buildings")).toMatchObject({
    type: "fill-extrusion",
    paint: { "fill-extrusion-color": "#0d2233" },
  });

  await open(page, `style=/e2e/generated/looks/gridrunner/style.json`);
  const rendered = await page.evaluate(
    () => (window as any).__look.map.queryRenderedFeatures(undefined, { layers: ["buildings"] }).length
  );
  console.log(`[looks] gridrunner exported style renders ${rendered} buildings`);
  expect(rendered).toBeGreaterThan(500);
  expect(errors, errors.join("\n")).toEqual([]);
});

test.describe("the built effects gallery page", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  const openDocs = async (page: Page) => {
    expect(
      existsSync(join(DIST, "examples", "effects-gallery", "index.html")),
      "docs/dist/examples/effects-gallery/index.html is missing — build the docs first (pnpm --filter @maplibre-yaml/docs build)"
    ).toBe(true);
    await page.goto("/examples/effects-gallery/", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.querySelector('section.classic[data-classic="gridrunner"]')?.getAttribute("data-ready") === "true", undefined, {
      timeout: 60_000,
    });
  };
  const status = (page: Page) => page.locator('section.classic[data-classic="gridrunner"] [data-fx-status]');

  test("5a. the live pane runs gridrunner; the exported pane runs the emitted style in plain maplibre-gl", async ({ page }) => {
    const { errors } = await guard(page);
    await openDocs(page);
    await page.waitForFunction(
      () => {
        const { live, exported } = (document.querySelector('section.classic[data-classic="gridrunner"]') as any).__maps;
        const n = (m: any, id: string) => m.queryRenderedFeatures(undefined, { layers: [id] }).length;
        return n(live, "roads") > 0 && n(exported, "roads") > 0 && n(exported, "buildings") > 0;
      },
      undefined,
      { timeout: 60_000 }
    );
    const exported = await page.evaluate(() => {
      const m = (document.querySelector('section.classic[data-classic="gridrunner"]') as any).__maps.exported;
      return { style: JSON.stringify(m.getStyle()), insideMlMap: Boolean(m.getContainer().closest("ml-map")), layers: m.getStyle().layers.map((l: any) => l.id) };
    });
    expect(exported.insideMlMap).toBe(false);
    expect(exported.style).not.toContain('"effect"');
    const emitted = JSON.parse(readFileSync(join(DIST, "looks", "gridrunner", "exported", "style.json"), "utf8"));
    expect(emitted.layers.map((l: any) => l.id)).toEqual(exported.layers);
    // The playground runs only built-in effects, so a look (its effect is
    // registered by this page) offers its downloads but no playground link.
    const links = page.locator('section.classic[data-classic="gridrunner"] .classic-links');
    await expect(links.locator('[data-download="document"]')).toHaveAttribute("href", "/looks/gridrunner.yaml");
    await expect(links.locator("[data-playground]")).toHaveCount(0);
    if (DOCS_V5) {
      await expect(status(page)).toHaveAttribute("data-state", "on", { timeout: 60_000 });
      await expect(status(page)).toContainText("gridrunner");
      await expect(status(page)).toContainText("datastream");
    } else {
      await expect(status(page)).toHaveAttribute("data-state", "static", { timeout: 60_000 });
      await expect(page.locator('section.classic[data-classic="gridrunner"] [data-fx-notice]')).toContainText("maplibre-gl 5");
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("5b. a missing effect.js: the live pane says it shows the static fallback, and why", async ({ page }) => {
    const { errors } = await guard(page);
    await page.route("**/looks/gridrunner/effect.js", (route) => route.fulfill({ status: 404, body: "not found" }));
    await openDocs(page);
    await expect(status(page)).toHaveAttribute("data-state", "static", { timeout: 60_000 });
    const notice = page.locator('section.classic[data-classic="gridrunner"] [data-fx-notice]');
    await expect(notice).toBeVisible();
    await expect(notice).toContainText("The gridrunner effect is not running in this browser");
    await expect(notice).toContainText("failed to load");
    // ... and the document's static buildings draw.
    await page.waitForFunction(
      () =>
        (document.querySelector('section.classic[data-classic="gridrunner"]') as any).__maps.live
          .queryRenderedFeatures(undefined, { layers: ["buildings"] }).length > 0,
      undefined,
      { timeout: 60_000 }
    );
    expect(errors.filter((e) => !/Failed to load resource.*404/.test(e) && !/effect\.js/.test(e)), errors.join("\n")).toEqual([]);
  });
});

test("6. maplibre-gl 4: the look declares absence and the static map renders", async ({ page }) => {
  test.skip(V5, "v4-leg-only: on maplibre-gl 5 the look draws (tests 1–3)");
  const { errors } = await guard(page);
  await open(page, "look=gridrunner");
  const s = await state(page);
  expect(s.effects.map((e: any) => e.layerId)).toEqual(["roads-glow", "buildings"]);
  for (const e of s.effects) {
    expect(e.active, e.layerId).toBe(false);
    expect(e.reason, e.layerId).toMatch(/maplibre-gl 5/);
  }
  expect(s.opacity).toBeUndefined();
  expect(s.glowOpacity).toBe(0.4);
  expect(s.order.some((id) => id.includes("::fx-"))).toBe(false);
  expect(s.buildings).toBeGreaterThan(100);
  expect(errors, errors.join("\n")).toEqual([]);
});
