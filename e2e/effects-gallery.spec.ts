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
 *  5. the built docs page: each look is one live map running its effects
 *     (the page has no exported pane: export is proven on the demo, 4, 7d,
 *     8e, 9e, 10e), a missing effect.js turns its badge into the
 *     static-fallback notice, and a look whose effect.js 404s or throws, or
 *     whose register() throws, falls back alone — every other look keeps its
 *     effects, and the page never holds more than two maps (5g, ml-e1o3);
 *  7. the Night look, both presets — Metropolis (black and white) and
 *     Kodachrome (deep blue): its two layer effects and its screen passes
 *     attach, and each preset reads as itself (a near-black, colourless
 *     frame with bright lights; a dark blue frame with warm lights); with
 *     fx=0 the static map draws with no effect layer; the streaks and the
 *     grain move while visible, schedule nothing in a hidden tab, and hold
 *     still under reduced motion; export ships the static layers.
 *
 *  8. the Watercolour look: its wash, facade and paper effects and the
 *     library's ground shadows attach; ochre and mauve trade faces between
 *     10:00 and 17:00 (they follow the sun, i.lit); the shadows darken the
 *     ground and move when the playback control steps the hour, one state
 *     write per step; fx=0 is the static map lit by the same sun; nothing
 *     moves, so an idle map schedules no frames; export ships the static
 *     layers lit by the default hour's sun.
 *
 *  9. the Ink look: its elevation, ruling and paper effects and the built-in
 *     edges pass attach (the parks' and water's fill effects draw after the
 *     edges pass, and nothing is reported as processed by it); the frame is
 *     near-monochrome, ink on cream, with outlines the static map lacks; the
 *     hatching follows the light (lit from the opposite side, the ink's tone
 *     changes the way MapLibre's own shading does); fx=0 is the static map;
 *     an idle map schedules no frames; export ships the static layers.
 *
 * 10. the Isometric look: its block, canopy and water effects and the
 *     built-in pixelate and palette passes attach, on the document's narrow
 *     field of view (`config.verticalFieldOfView: 10`, ml-7w4k — the page
 *     sets none) at the screen's own pixel ratio; every pixel of the
 *     frame is one of the palette's sixteen colours (the static map's are
 *     not); the faces take three tones — roof, lit side, shaded side — and
 *     turning the light behind the visible walls turns their lit tone to the
 *     shaded one while the roofs keep theirs; fx=0 is the static map; an
 *     idle map schedules no frames; export ships the static layers; and the
 *     pixel follows the zoom (ml-5ya9): blocks of two CSS pixels from z13,
 *     one at z12 (measured from the frame), palette-exact at both, with more
 *     detail at z12 than the old fixed two-pixel pitch drew there; and a
 *     building keeps its skin across tile levels (ml-3mwb.5): on
 *     probe=feature, its i.feature does not jump at z15, z16 or z17, where
 *     maplibre-gl 6 cuts new overzoom slices.
 *
 * 11. binding profiles (U11, KTD10): every look, with each effect binding
 *     removed, still attaches and reads as itself (screenshots of the
 *     bound, bare and static frames in the test output); every look attaches
 *     on its Protomaps and Overture profiles over hermetic fixtures
 *     (examples/verification/looks/fixtures/); and probes read the bound
 *     values back — Gridrunner's `arterial` from Protomaps' kind and
 *     kind_detail and Overture's class, Isometric's `tone` and `tall` from
 *     Protomaps' height and Overture's colours, materials, floors and parts.
 *
 * 12. no doubled buildings: OpenStreetMap maps many large buildings as an
 *     outline AND its parts, and OpenMapTiles ships both, flagging the
 *     outline `hide_3d`. Every look's building layer filters the outline
 *     out: on the fixture (which has such buildings: a 248 m tower's outline
 *     among them) no rendered building is an outline, and at the tower the
 *     only buildings are its parts — the outline does come back there with
 *     the filter removed.
 *
 * Effects reach a map that is already showing (ml-wyxo): the demo page
 * loads the map first and the effects after, as the docs page may.
 *
 * The frame counts (2, 7c, 8d, 9d, 10d) are the demo page's counters, read
 * through e2e/repaints.ts (ml-x94p): a quiet window (hidden, reduced motion,
 * idle) settles first and asserts the effects' own repaints — calls whose
 * stack passes through the effects package or the look's effect.js — are 0,
 * with the callers' stacks as the failure message, and its frames (raf) at
 * most 2; the total, MapLibre's late calls included, is logged. A visible
 * window asserts the effects' repaints are > 3, so a stack match that broke
 * (and would count 0 everywhere) fails there rather than passing quietly.
 *
 * Hermetic: the demo runs on the vendored lower-Manhattan fixture
 * (OpenStreetMap, ODbL) and the e2e server's empty glyphs; the docs page's
 * OpenFreeMap requests are answered from the same fixture. Any other
 * off-origin request fails the test. On a maplibre-gl 4 leg the effect
 * backends declare absence and the static map renders (test 6), and
 * Isometric's field of view keeps MapLibre's default with one warning (the
 * setter is maplibre-gl 5's; tests 5f, 6b). Test 5 needs the docs build
 * (`pnpm --filter @maplibre-yaml/docs build`).
 */
import { test, expect, type Page, type Route } from "@playwright/test";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { callers, countRepaints, counts, settle } from "./repaints";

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
/** MapLibre's default vertical field of view, degrees (0.6435011087932844 rad, its transform's default; `getVerticalFieldOfView()` on 5+, `transform.fov` on 4). */
const MAPLIBRE_DEFAULT_FOV = (0.6435011087932844 * 180) / Math.PI;

test.use({ viewport: { width: 1000, height: 700 } });

/** The registry's warning for an effect outside the portable GLSL subset: no look draws one. */
const PORTABLE = /leaves the portable GLSL subset/;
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

/**
 * The pixels two frames of a still look disagree on, for the failure
 * message: the first few with their coordinates and both colours. With any,
 * both frames are attached to the test (and land in e2e/results), so a
 * difference can be looked at rather than guessed at (ml-x2si: 5 pixels of
 * a wall's ink at a maplibre-gl 6 slice seam, where the stitched wall
 * depended on which tile's mesh arrived first).
 */
async function explainStill(a: PNG, b: PNG, what: string): Promise<string> {
  const out: string[] = [];
  let n = 0;
  for (let p = 0; p < a.width * a.height; p++) {
    const i = p * 4;
    const d = Math.abs(a.data[i]! - b.data[i]!) + Math.abs(a.data[i + 1]! - b.data[i + 1]!) + Math.abs(a.data[i + 2]! - b.data[i + 2]!);
    if (d <= 30) continue;
    if (n++ < 20) out.push(`(${p % a.width}, ${Math.floor(p / a.width)}) ${[...a.data.subarray(i, i + 3)]} vs ${[...b.data.subarray(i, i + 3)]}`);
  }
  if (n === 0) return "";
  await test.info().attach(`${what}-a.png`, { body: PNG.sync.write(a), contentType: "image/png" });
  await test.info().attach(`${what}-b.png`, { body: PNG.sync.write(b), contentType: "image/png" });
  return `${n} px differ between the frames (x, y) rgb vs rgb:\n${out.join("\n")}`;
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
    const { errors, warnings } = await guard(page);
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
    expect(warnings.filter((w) => PORTABLE.test(w)), "gridrunner stays within the portable GLSL subset").toEqual([]);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("2. the datastreams move: frames while visible, none in a hidden tab, and none at all under reduced motion", async ({ page }) => {
    const { errors } = await guard(page);
    const quiet = async (ms: number) => {
      await settle(page, "__look");
      return countRepaints(page, ms, "__look");
    };
    await open(page, "look=gridrunner");
    // 2 s, not 1: SwiftShader on a loaded runner can draw 3 frames a second
    const moving = await countRepaints(page, 2000, "__look");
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
    const hidden = await quiet(2000);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "look=gridrunner");
    const still = await quiet(2000);
    const c = await shot(page);
    await page.evaluate(() => new Promise((r) => setTimeout(r, 400)));
    const d = await shot(page);
    console.log(
      `[looks] gridrunner datastreams: visible 2 s ${JSON.stringify({ triggerRepaint: moving.triggerRepaint, effects: moving.effects, raf: moving.raf })}, ${moved} px moved in 0.4 s; hidden 2 s ${counts(hidden)}; reduced motion 2 s ${counts(still)}, ${differingPixels(c, d)} px moved`
    );
    // the look's own frames: a stack match that broke would count 0 here too
    expect(moving.effects, callers(moving)).toBeGreaterThan(3);
    expect(moved).toBeGreaterThan(200);
    // the effects ask for nothing; MapLibre's own late calls are logged, not failed
    expect(hidden.effects, callers(hidden)).toBe(0);
    expect(hidden.raf).toBeLessThanOrEqual(2);
    expect(still.effects, callers(still)).toBe(0);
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


/**
 * Shares of a frame's pixels: near-black, coloured (any chroma), bright,
 * blue-dominant and warm-lit. The bottom strip, where the attribution
 * control's white box sits, is left out.
 */
function nightPalette(img: PNG): { dark: number; chroma: number; bright: number; blue: number; warm: number } {
  let dark = 0, chroma = 0, bright = 0, blue = 0, warm = 0;
  const rows = img.height - 40;
  const n = img.width * rows;
  for (let i = 0; i < img.width * rows * 4; i += 4) {
    const r = img.data[i]!, g = img.data[i + 1]!, b = img.data[i + 2]!;
    if (r + g + b < 120) dark++;
    if (Math.max(r, g, b) - Math.min(r, g, b) > 16) chroma++;
    if (0.2126 * r + 0.7152 * g + 0.0722 * b > 170) bright++;
    if (b > r + 12 && b > g + 4) blue++;
    if (r > 140 && r > 1.4 * b && r >= g) warm++;
  }
  return { dark: dark / n, chroma: chroma / n, bright: bright / n, blue: blue / n, warm: warm / n };
}

const nightState = (page: Page) =>
  page.evaluate(() => {
    const s = (window as any).__look;
    const scene = s.fxOn ? s.scene() : undefined;
    return {
      order: s.map.getLayersOrder() as string[],
      buildings: s.map.queryRenderedFeatures(undefined, { layers: ["buildings"] }).length as number,
      effects: s.effects().map((e: any) => ({
        layerId: e.layerId,
        type: e.type,
        active: e.active,
        reason: e.reason,
        customLayerId: e.handle?.customLayerId,
        tilesDrawn: e.handle?.stats?.tilesDrawn ?? 0,
      })),
      screen: (scene?.screen ?? []).map((l: any) => ({ types: l.types, active: l.active, reason: l.reason })),
    };
  });

test.describe("the Night look on the hermetic demo (maplibre-gl 5+)", () => {
  test.skip(!V5, `the effect backends need maplibre-gl 5 (vendor is ${VENDOR_MAJOR}); test 6 covers the v4 posture`);

  for (const preset of ["night", "night-kodachrome"] as const) {
    test(`7a. ${preset}: the windows, the streaks and the film attach, and the frame reads as its preset`, async ({ page }) => {
      const { errors, warnings } = await guard(page);
      await open(page, `look=${preset}`);
      const s = await nightState(page);
      const any = { customLayerId: expect.any(String), tilesDrawn: expect.any(Number) };
      expect(s.effects).toEqual([
        { layerId: "avenues-glow", type: "night-streaks", active: true, reason: undefined, ...any },
        { layerId: "buildings", type: "night-windows", active: true, reason: undefined, ...any },
      ]);
      for (const fx of s.effects) {
        expect(fx.tilesDrawn, fx.layerId).toBeGreaterThan(0);
        expect(s.order[s.order.indexOf(fx.customLayerId) - 1]).toBe(fx.layerId);
      }
      expect(s.screen).toEqual([{ types: ["night-film", "grain", "vignette"], active: true, reason: undefined }]);
      // every effect was registered by the time the task ended: nothing reported unknown
      expect(warnings.filter((w) => /Unknown (screen )?effect/.test(w)), warnings.join("\n")).toEqual([]);
      expect(warnings.filter((w) => PORTABLE.test(w)), "no portable GLSL subset warning").toEqual([]);
      const effect = await shot(page);

      await open(page, `look=${preset}&fx=0`);
      const fallback = await shot(page);
      const changed = differingPixels(effect, fallback) / (effect.width * effect.height);
      const look = nightPalette(effect), plain = nightPalette(fallback);
      console.log(`[looks] ${preset}: ${(changed * 100).toFixed(1)}% px differ from the fallback; effect ${JSON.stringify(look)} vs static ${JSON.stringify(plain)}`);
      expect(changed).toBeGreaterThan(0.1);
      // a dark city with lights in it: the effects add the lights
      expect(look.dark).toBeGreaterThan(0.45);
      expect(look.bright).toBeGreaterThan(0.004);
      expect(look.bright).toBeGreaterThan(1.4 * plain.bright);
      if (preset === "night") {
        // Metropolis: a black-and-white still — no colour anywhere in the frame
        expect(look.chroma).toBeLessThan(0.005);
      } else {
        // Kodachrome: a deep-blue night with warm lights
        expect(look.blue).toBeGreaterThan(0.25);
        expect(look.warm).toBeGreaterThan(0.002);
        expect(look.warm).toBeGreaterThan(2 * plain.warm);
      }
      expect(errors, errors.join("\n")).toEqual([]);
    });
  }

  test("7b. night with fx=0: the static map, no effect layer and no screen pass", async ({ page }) => {
    const { errors } = await guard(page);
    await open(page, "look=night-kodachrome&fx=0");
    const s = await nightState(page);
    expect(s.effects).toEqual([]);
    expect(s.order.some((id) => id.includes("::fx-"))).toBe(false);
    expect(s.buildings).toBeGreaterThan(100);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("7c. night moves while visible, schedules nothing in a hidden tab, and holds still under reduced motion", async ({ page }) => {
    const { errors } = await guard(page);
    const quiet = async (ms: number) => {
      await settle(page, "__look");
      return countRepaints(page, ms, "__look");
    };
    await open(page, "look=night-kodachrome");
    // 2 s, not 1: SwiftShader on a loaded runner can draw 3 frames a second
    const moving = await countRepaints(page, 2000, "__look");
    const a = await shot(page);
    await page.evaluate(() => new Promise((r) => setTimeout(r, 400)));
    const b = await shot(page);
    const moved = differingPixels(a, b);
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.evaluate(() => new Promise((r) => setTimeout(r, 200)));
    const hidden = await quiet(2000);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "look=night-kodachrome");
    const still = await quiet(2000);
    const c = await shot(page);
    await page.evaluate(() => new Promise((r) => setTimeout(r, 400)));
    const d = await shot(page);
    console.log(
      `[looks] night: visible 2 s ${JSON.stringify({ triggerRepaint: moving.triggerRepaint, effects: moving.effects, raf: moving.raf })}, ${moved} px moved in 0.4 s; hidden 2 s ${counts(hidden)}; reduced motion 2 s ${counts(still)}, ${differingPixels(c, d)} px moved`
    );
    // the look's own frames: a stack match that broke would count 0 here too
    expect(moving.effects, callers(moving)).toBeGreaterThan(3);
    expect(moved).toBeGreaterThan(200);
    // the effects ask for nothing; MapLibre's own late calls are logged, not failed
    expect(hidden.effects, callers(hidden)).toBe(0);
    expect(hidden.raf).toBeLessThanOrEqual(2);
    expect(still.effects, callers(still)).toBe(0);
    expect(still.raf).toBeLessThanOrEqual(2);
    expect(differingPixels(c, d)).toBe(0);
    expect(errors, errors.join("\n")).toEqual([]);
  });
});

for (const preset of ["night", "night-kodachrome"] as const) {
  test(`7d. ${preset} export: --strict refuses, --with-fallbacks ships the static layers, and they render in plain maplibre-gl`, async ({ page }) => {
    const { errors } = await guard(page);
    const out = join(ROOT, `e2e/generated/looks/${preset}`);
    mkdirSync(out, { recursive: true });
    const doc = join(out, `${preset}.yaml`);
    writeFileSync(doc, readFileSync(join(ROOT, `examples/verification/looks/${preset}.yaml`), "utf8").replaceAll("{{origin}}", ORIGIN));
    const strict = spawnSync(process.execPath, [CLI, "emit", doc, "--strict", "--out", join(out, "strict.json")], { encoding: "utf8" });
    expect(strict.status, `${strict.stdout}${strict.stderr}`).not.toBe(0);
    expect(`${strict.stdout}${strict.stderr}`).toContain('layers.buildings.effect: effect "night-windows"');
    execFileSync(process.execPath, [CLI, "emit", doc, "--with-fallbacks", "--out", join(out, "style.json")], { stdio: "pipe" });
    const style = JSON.parse(readFileSync(join(out, "style.json"), "utf8"));
    expect(JSON.stringify(style)).not.toContain('"effect"');
    expect(JSON.stringify(style)).not.toContain("night-film");
    expect(style.sky).toBeDefined();
    expect(style.layers.find((l: any) => l.id === "avenues-glow")).toMatchObject({ type: "line" });

    await open(page, `style=/e2e/generated/looks/${preset}/style.json`);
    const rendered = await page.evaluate(
      () => (window as any).__look.map.queryRenderedFeatures(undefined, { layers: ["buildings"] }).length
    );
    console.log(`[looks] ${preset} exported style renders ${rendered} buildings`);
    expect(rendered).toBeGreaterThan(300);
    expect(errors, errors.join("\n")).toEqual([]);
  });
}

/**
 * Watercolour's palette, over the frame minus the bottom strip (the playback
 * control and the attribution): warm ochre / sienna washes (lit faces) and
 * cool mauve (shaded faces; also the lilac air and sky, which don't change
 * with the hour). Per pixel: 1 ochre, 2 mauve, 0 neither.
 */
function watercolourClasses(img: PNG): Uint8Array {
  const out = new Uint8Array(img.width * img.height);
  for (let p = 0; p < img.width * (img.height - 60); p++) {
    const r = img.data[p * 4]!, g = img.data[p * 4 + 1]!, b = img.data[p * 4 + 2]!;
    if (r > 140 && r > g + 8 && g > b + 12 && r - b > 45) out[p] = 1;
    else if (b > g + 6 && r > g + 4 && Math.abs(r - b) < 45) out[p] = 2;
  }
  return out;
}
const share = (c: Uint8Array, k: number) => c.filter((v) => v === k).length / c.length;

/** Pixels where two frames differ by more than 30 (sum of channels), as a mask. */
function diffMask(a: PNG, b: PNG): Uint8Array {
  const m = new Uint8Array(a.width * a.height);
  for (let p = 0; p < m.length; p++) {
    const i = p * 4;
    m[p] = Math.abs(a.data[i]! - b.data[i]!) + Math.abs(a.data[i + 1]! - b.data[i + 1]!) + Math.abs(a.data[i + 2]! - b.data[i + 2]!) > 30 ? 1 : 0;
  }
  return m;
}

/** Step the playback control forward `n` times; record each step's state writes and setLight calls. */
async function stepHours(page: Page, n: number): Promise<{ changes: string[][]; lights: number; hour: string }> {
  await page.evaluate(() => {
    const s = (window as any).__look;
    const w = window as any;
    w.__steps = { changes: [] as string[][], lights: 0 };
    s.el.addEventListener("ml-map:state-change", (e: CustomEvent<{ changed: string[] }>) => w.__steps.changes.push(e.detail.changed));
    const setLight = s.map.setLight.bind(s.map);
    s.map.setLight = (...a: unknown[]) => {
      w.__steps.lights++;
      return setLight(...a);
    };
  });
  const forward = page.locator(".ml-map-playback").getByRole("button", { name: "Step forward" });
  for (let i = 1; i <= n; i++) {
    await forward.click();
    await expect.poll(() => page.evaluate(() => (window as any).__steps.lights)).toBe(i);
  }
  return page.evaluate(async () => {
    const s = (window as any).__look;
    await s.idle();
    await new Promise((r) => setTimeout(r, 500)); // MapLibre eases the light; the effects read its target
    await s.idle();
    return { ...(window as any).__steps, hour: s.el.getState().hour };
  });
}

test.describe("the Watercolour look on the hermetic demo (maplibre-gl 5+)", () => {
  test.skip(!V5, `the effect backends need maplibre-gl 5 (vendor is ${VENDOR_MAJOR}); test 6 covers the v4 posture`);

  test("8a. watercolour: the washes, the facades, the paper and the shadows attach; ochre and mauve trade faces with the hour", async ({ page }) => {
    test.setTimeout(180_000);
    const { errors, warnings } = await guard(page);
    await open(page, "look=watercolour&hour=10:00");
    const s = await nightState(page);
    const any = { customLayerId: expect.any(String), tilesDrawn: expect.any(Number) };
    expect(s.effects).toEqual([
      { layerId: "parks", type: "watercolour-wash", active: true, reason: undefined, ...any },
      { layerId: "water", type: "watercolour-wash", active: true, reason: undefined, ...any },
      { layerId: "buildings", type: "watercolour-facade", active: true, reason: undefined, ...any },
    ]);
    // each effect sits above its static layer; the shadows just below the lowest caster, the buildings' effect
    const order = s.order.filter((id) => id !== "::fx-shadows");
    for (const fx of s.effects) {
      expect(fx.tilesDrawn, fx.layerId).toBeGreaterThan(0);
      expect(order[order.indexOf(fx.customLayerId) - 1]).toBe(fx.layerId);
    }
    const buildingsFx = s.effects.find((e: any) => e.layerId === "buildings")!.customLayerId;
    expect(s.order[s.order.indexOf(buildingsFx) - 1]).toBe("::fx-shadows");
    expect(s.screen).toEqual([{ types: ["watercolour-paper", "grain"], active: true, reason: undefined }]);
    expect(warnings.filter((w) => /Unknown (screen )?effect/.test(w)), warnings.join("\n")).toEqual([]);
    expect(warnings.filter((w) => PORTABLE.test(w)), "no portable GLSL subset warning").toEqual([]);
    // the light is the document's sun: 21 June, 10:00 New York (NOAA: azimuth ~101°, ~41° up)
    const light = await page.evaluate(() => (window as any).__look.map.getLight());
    expect(light.anchor).toBe("map");
    expect(Math.abs(light.position[1] - 101)).toBeLessThan(1.5);
    const morning = await shot(page);

    await open(page, "look=watercolour&hour=17:00");
    const evening = await shot(page);
    await open(page, "look=watercolour&hour=10:00&fx=0");
    const fallback = await shot(page);

    const m = watercolourClasses(morning), e = watercolourClasses(evening);
    const changed = differingPixels(morning, fallback) / (morning.width * morning.height);
    // faces that were in the sun at 10:00 and in shade at 17:00, and the other way round
    let toShade = 0, toSun = 0;
    for (let p = 0; p < m.length; p++) {
      if (m[p] === 1 && e[p] === 2) toShade++;
      if (m[p] === 2 && e[p] === 1) toSun++;
    }
    const summary = {
      changed: +changed.toFixed(3),
      morning: { ochre: +share(m, 1).toFixed(3), mauve: +share(m, 2).toFixed(3) },
      evening: { ochre: +share(e, 1).toFixed(3), mauve: +share(e, 2).toFixed(3) },
      toShade: +(toShade / m.length).toFixed(4),
      toSun: +(toSun / m.length).toFixed(4),
    };
    console.log(`[looks] watercolour: ${JSON.stringify(summary)}`);
    expect(changed).toBeGreaterThan(0.15);
    for (const frame of [summary.morning, summary.evening]) {
      expect(frame.ochre).toBeGreaterThan(0.02);
      expect(frame.mauve).toBeGreaterThan(0.05);
    }
    // the warm and the cool follow the sun: both ways, faces trade them between the hours
    expect(summary.toShade).toBeGreaterThan(0.01);
    expect(summary.toSun).toBeGreaterThan(0.01);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("8b. watercolour: the buildings cast shadows, and a playback step (one state write each) moves them", async ({ page }) => {
    test.setTimeout(240_000);
    const { errors } = await guard(page);
    await open(page, "look=watercolour&hour=10:00");
    expect(await page.evaluate(() => Boolean((window as any).__look.scene()?.shadows))).toBe(true);
    const lit10 = await shot(page);
    // 10:00 → 17:00: seven steps of the library's playback control
    const steps = await stepHours(page, 7);
    expect(steps.hour).toBe("17:00");
    expect(steps.changes).toEqual(Array.from({ length: 7 }, () => ["hour"]));
    expect(steps.lights).toBe(7);
    const lit17 = await shot(page);
    // the document keeps its template: the hour is state, not an edit
    expect(await page.evaluate(() => JSON.stringify((window as any).__look.el.getDocument()))).toContain('"time":"{hour}"');

    await open(page, "look=watercolour&hour=10:00&shadows=0");
    const bare10 = await shot(page);
    await open(page, "look=watercolour&hour=17:00&shadows=0");
    const bare17 = await shot(page);

    // the shadows: where the same frame differs with and without `lighting:`
    const s10 = diffMask(lit10, bare10), s17 = diffMask(lit17, bare17);
    let moved = 0;
    for (let p = 0; p < s10.length; p++) if (s10[p] !== s17[p]) moved++;
    const n = s10.length;
    const sum = (m: Uint8Array) => m.reduce((a, v) => a + v, 0);
    console.log(`[looks] watercolour shadows: 10:00 ${(sum(s10) / n).toFixed(3)}, 17:00 ${(sum(s17) / n).toFixed(3)} of the frame; ${(moved / n).toFixed(3)} moved`);
    expect(sum(s10) / n).toBeGreaterThan(0.01);
    expect(sum(s17) / n).toBeGreaterThan(0.01);
    expect(moved / n).toBeGreaterThan(0.01);
    // ... and they are shadows: the ground they fall on is darker
    let darker = 0, lighter = 0;
    for (let p = 0; p < n; p++) {
      if (!s10[p]) continue;
      const i = p * 4;
      const d = lit10.data[i]! + lit10.data[i + 1]! + lit10.data[i + 2]! - (bare10.data[i]! + bare10.data[i + 1]! + bare10.data[i + 2]!);
      if (d < 0) darker++;
      else lighter++;
    }
    expect(darker).toBeGreaterThan(4 * lighter);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("8c. watercolour with fx=0: the static map lit by the same sun, no effect layer, no shadows, no screen pass", async ({ page }) => {
    const { errors } = await guard(page);
    await open(page, "look=watercolour&fx=0");
    const s = await nightState(page);
    expect(s.effects).toEqual([]);
    expect(s.screen).toEqual([]);
    expect(s.order.some((id) => id.includes("::fx-"))).toBe(false);
    // Queried below the horizon: at this pitch the frame's top is sky, where
    // MapLibre's whole-viewport query finds nothing.
    const buildings = await page.evaluate(
      () => (window as any).__look.map.queryRenderedFeatures([[0, 250], [1000, 640]], { layers: ["buildings"] }).length
    );
    expect(buildings).toBeGreaterThan(100);
    const light = await page.evaluate(() => (window as any).__look.map.getLight());
    expect(Math.abs(light.position[1] - 101)).toBeLessThan(1.5);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("8d. watercolour is still: an idle map schedules no frames, and reduced motion changes nothing", async ({ page }) => {
    const { errors } = await guard(page);
    const quiet = async (ms: number) => {
      await settle(page, "__look");
      return countRepaints(page, ms, "__look");
    };
    await open(page, "look=watercolour");
    const idle = await quiet(1500);
    const a = await shot(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "look=watercolour");
    const still = await quiet(1500);
    const b = await shot(page);
    console.log(`[looks] watercolour: idle 1.5 s ${counts(idle)}; reduced motion 1.5 s ${counts(still)}; ${differingPixels(a, b)} px differ`);
    for (const c of [idle, still]) {
      // the effects ask for nothing; MapLibre's own late calls are logged, not failed
      expect(c.effects, callers(c)).toBe(0);
      expect(c.raf).toBeLessThanOrEqual(2);
    }
    // nothing in the look moves, so reduced motion draws the same frame
    expect(differingPixels(a, b), await explainStill(a, b, "watercolour")).toBe(0);
    expect(errors, errors.join("\n")).toEqual([]);
  });
});

test("8e. watercolour export: --strict refuses, --with-fallbacks ships the static layers lit by the 10:00 sun, and they render in plain maplibre-gl", async ({ page }) => {
  const { errors } = await guard(page);
  const out = join(ROOT, "e2e/generated/looks/watercolour");
  mkdirSync(out, { recursive: true });
  const doc = join(out, "watercolour.yaml");
  writeFileSync(doc, readFileSync(join(ROOT, "examples/verification/looks/watercolour.yaml"), "utf8").replaceAll("{{origin}}", ORIGIN));
  const strict = spawnSync(process.execPath, [CLI, "emit", doc, "--strict", "--out", join(out, "strict.json")], { encoding: "utf8" });
  // (the CLI colours its report when the environment forces colour, and its logger prints `code` spans
  // literally on CI and as formatting in a terminal, so compare without ANSI codes or backticks)
  const said = `${strict.stdout}${strict.stderr}`.replace(/\x1b\[[0-9;]*m/g, "").replace(/`/g, "");
  expect(strict.status, said).not.toBe(0);
  expect(said).toContain('layers.buildings.effect: effect "watercolour-facade"');
  expect(said).toContain("lighting: lighting");
  expect(said).toContain("light.sun follows time parameter hour");
  execFileSync(process.execPath, [CLI, "emit", doc, "--with-fallbacks", "--out", join(out, "style.json")], { stdio: "pipe" });
  const style = JSON.parse(readFileSync(join(out, "style.json"), "utf8"));
  const text = JSON.stringify(style);
  expect(text).not.toContain('"effect"');
  expect(text).not.toContain("watercolour-paper");
  expect(text).not.toContain('"sun"');
  expect(style.sky).toBeDefined();
  // the sun of the `hour` default, as MapLibre's own light
  expect(style.light.anchor).toBe("map");
  expect(Math.abs(style.light.position[1] - 101)).toBeLessThan(1.5);
  expect(style.layers.find((l: any) => l.id === "parks")).toMatchObject({ type: "fill", paint: { "fill-color": "#b4c79a" } });

  await open(page, `style=/e2e/generated/looks/watercolour/style.json`);
  const rendered = await page.evaluate(
    () => (window as any).__look.map.queryRenderedFeatures(undefined, { layers: ["buildings"] }).length
  );
  console.log(`[looks] watercolour exported style renders ${rendered} buildings`);
  expect(rendered).toBeGreaterThan(300);
  expect(errors, errors.join("\n")).toEqual([]);
});

/** Ink's ink and paper (the document's), and the line between them every colour should sit on. */
const INK = [0x1b, 0x18, 0x15] as const;
const PAPER = [0xf4, 0xec, 0xd8] as const;

/**
 * Ink's palette over the frame minus the bottom strip (the attribution):
 * `off` is the share of pixels farther than 12 (RGB units) from the line
 * between the ink and the paper — any colour that isn't ink, paper or a
 * tone between them; `dark` the share of near-ink pixels (lines, hatching).
 */
function inkPalette(img: PNG): { off: number; dark: number; luma: number } {
  const d = [PAPER[0] - INK[0], PAPER[1] - INK[1], PAPER[2] - INK[2]] as const;
  const dd = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
  let off = 0, dark = 0, luma = 0;
  const n = img.width * (img.height - 40);
  for (let p = 0; p < n; p++) {
    const r = img.data[p * 4]!, g = img.data[p * 4 + 1]!, b = img.data[p * 4 + 2]!;
    const v = [r - INK[0], g - INK[1], b - INK[2]] as const;
    const t = Math.min(1, Math.max(0, (v[0] * d[0] + v[1] * d[1] + v[2] * d[2]) / dd));
    if (Math.hypot(v[0] - t * d[0], v[1] - t * d[1], v[2] - t * d[2]) > 12) off++;
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (l < 70) dark++;
    luma += l;
  }
  return { off: off / n, dark: dark / n, luma: luma / n };
}

/** Mean luma of each `size`-pixel block (the frame minus the bottom strip): the drawing's tone, its hatching averaged out. */
function blockLuma(img: PNG, size = 10): number[] {
  const out: number[] = [];
  for (let by = 0; by + size <= img.height - 40; by += size) {
    for (let bx = 0; bx + size <= img.width; bx += size) {
      let s = 0;
      for (let y = by; y < by + size; y++) {
        for (let x = bx; x < bx + size; x++) {
          const i = (y * img.width + x) * 4;
          s += 0.2126 * img.data[i]! + 0.7152 * img.data[i + 1]! + 0.0722 * img.data[i + 2]!;
        }
      }
      out.push(s / (size * size));
    }
  }
  return out;
}

function correlation(a: number[], b: number[]): number {
  const n = a.length;
  const ma = a.reduce((s, v) => s + v, 0) / n, mb = b.reduce((s, v) => s + v, 0) / n;
  let sab = 0, saa = 0, sbb = 0;
  for (let k = 0; k < n; k++) {
    sab += (a[k]! - ma) * (b[k]! - mb);
    saa += (a[k]! - ma) ** 2;
    sbb += (b[k]! - mb) ** 2;
  }
  return sab / Math.sqrt(saa * sbb || 1);
}

/** Turn the document's light to an azimuth (degrees), and wait until the map has drawn it. */
async function lightFrom(page: Page, azimuth: number): Promise<PNG> {
  await page.evaluate(async (az) => {
    const s = (window as any).__look;
    const light = s.map.getLight();
    s.map.setLight({ ...light, position: [light.position[0], az, light.position[2]] });
    await s.idle();
    await new Promise((r) => setTimeout(r, 500)); // MapLibre eases the light; the effects read its target
    await s.idle();
  }, azimuth);
  return shot(page);
}

test.describe("the Ink look on the hermetic demo (maplibre-gl 5+)", () => {
  test.skip(!V5, `the effect backends need maplibre-gl 5 (vendor is ${VENDOR_MAJOR}); test 6 covers the v4 posture`);

  test("9a. ink: the elevation, the rulings, the street edges and the paper attach; the frame is ink on cream, with outlines", async ({ page }) => {
    test.setTimeout(150_000);
    const { errors, warnings } = await guard(page);
    await open(page, "look=ink");
    const s = await nightState(page);
    const any = { customLayerId: expect.any(String), tilesDrawn: expect.any(Number) };
    expect(s.effects).toEqual([
      { layerId: "parks", type: "ink-ruling", active: true, reason: undefined, ...any },
      { layerId: "water", type: "ink-ruling", active: true, reason: undefined, ...any },
      { layerId: "buildings", type: "ink-elevation", active: true, reason: undefined, ...any },
    ]);
    for (const fx of s.effects) {
      expect(fx.tilesDrawn, fx.layerId).toBeGreaterThan(0);
      expect(s.order[s.order.indexOf(fx.customLayerId) - 1]).toBe(fx.layerId);
    }
    // two placements: the built-in edges below the parks, the paper below the labels
    expect(s.screen).toEqual([
      { types: ["edges"], active: true, reason: undefined },
      { types: ["ink-paper"], active: true, reason: undefined },
    ]);
    const placed = await page.evaluate(() => {
      const look = (window as any).__look;
      const order = look.map.getLayersOrder() as string[];
      return look.scene().screen.map((l: any) => ({ before: l.before, next: order[order.indexOf(l.id) + 1], opaqueAbove: l.opaqueAbove }));
    });
    // the parks and the water carry fill effects, drawn in order after the edges pass: nothing to report
    expect(placed).toEqual([
      { before: "parks", next: "parks", opaqueAbove: [] },
      { before: "place-labels", next: "place-labels", opaqueAbove: [] },
    ]);
    expect(warnings.filter((w) => /Unknown (screen )?effect|opaque fill/.test(w)), warnings.join("\n")).toEqual([]);
    expect(warnings.filter((w) => PORTABLE.test(w)), "no portable GLSL subset warning").toEqual([]);
    const effect = await shot(page);

    await open(page, "look=ink&fx=0");
    const fallback = await shot(page);
    const changed = differingPixels(effect, fallback) / (effect.width * effect.height);
    const look = inkPalette(effect), plain = inkPalette(fallback);
    console.log(`[looks] ink: ${(changed * 100).toFixed(1)}% px differ from the fallback; effect ${JSON.stringify(look)} vs static ${JSON.stringify(plain)}`);
    expect(changed).toBeGreaterThan(0.2);
    // near-monochrome: every colour is ink, paper or a tone between them (the paper's tint is the only hue)
    expect(look.off).toBeLessThan(0.003);
    // ink lines, hatching and outlines, which the static map lacks
    expect(look.dark).toBeGreaterThan(0.06);
    expect(plain.dark).toBeLessThan(0.01);
    // ... and it is a drawing on paper: mostly light
    expect(look.luma).toBeGreaterThan(120);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("9b. ink: the hatching follows the light — faces it falls on are drawn lighter, faces in shade denser", async ({ page }) => {
    test.setTimeout(240_000);
    const { errors } = await guard(page);
    // The same frame lit from the south-south-east, then from the opposite
    // side. MapLibre's own static shading (fx=0: one flat colour, no
    // vertical gradient) is the reference: what lightens a face there must
    // lighten its ink.
    await open(page, "look=ink");
    const inkA = blockLuma(await lightFrom(page, 150));
    const inkB = blockLuma(await lightFrom(page, 330));
    await open(page, "look=ink&fx=0");
    const plainA = blockLuma(await lightFrom(page, 150));
    const plainB = blockLuma(await lightFrom(page, 330));
    const dInk = inkA.map((v, k) => v - inkB[k]!);
    const dPlain = plainA.map((v, k) => v - plainB[k]!);
    // only the blocks the light changes: the buildings' faces
    const keep = dPlain.map((v) => Math.abs(v) > 4);
    const lit = keep.filter(Boolean).length;
    const r = correlation(dInk.filter((_, k) => keep[k]), dPlain.filter((_, k) => keep[k]));
    let agree = 0, moved = 0;
    for (let k = 0; k < dInk.length; k++) {
      if (!keep[k] || Math.abs(dInk[k]!) < 4) continue;
      moved++;
      if (Math.sign(dInk[k]!) === Math.sign(dPlain[k]!)) agree++;
    }
    console.log(`[looks] ink hatching vs light: r=${r.toFixed(3)} over ${lit} blocks; ${agree}/${moved} change the same way`);
    expect(lit).toBeGreaterThan(200);
    expect(r).toBeGreaterThan(0.5);
    expect(agree / moved).toBeGreaterThan(0.8);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("9c. ink with fx=0: the static map, no effect layer and no screen pass", async ({ page }) => {
    const { errors } = await guard(page);
    await open(page, "look=ink&fx=0");
    const s = await nightState(page);
    expect(s.effects).toEqual([]);
    expect(s.screen).toEqual([]);
    expect(s.order.some((id) => id.includes("::fx-"))).toBe(false);
    // queried below the horizon: at this pitch the frame's top is sky
    const buildings = await page.evaluate(
      () => (window as any).__look.map.queryRenderedFeatures([[0, 150], [1000, 640]], { layers: ["buildings"] }).length
    );
    expect(buildings).toBeGreaterThan(100);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("9d. ink is still: an idle map schedules no frames, and reduced motion changes nothing", async ({ page }) => {
    const { errors } = await guard(page);
    const quiet = async (ms: number) => {
      await settle(page, "__look");
      return countRepaints(page, ms, "__look");
    };
    await open(page, "look=ink");
    const idle = await quiet(1500);
    const a = await shot(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "look=ink");
    const still = await quiet(1500);
    const b = await shot(page);
    console.log(`[looks] ink: idle 1.5 s ${counts(idle)}; reduced motion 1.5 s ${counts(still)}; ${differingPixels(a, b)} px differ`);
    for (const c of [idle, still]) {
      // the effects ask for nothing; MapLibre's own late calls are logged, not failed
      expect(c.effects, callers(c)).toBe(0);
      expect(c.raf).toBeLessThanOrEqual(2);
    }
    // nothing in the look moves, so reduced motion draws the same frame
    expect(differingPixels(a, b), await explainStill(a, b, "ink")).toBe(0);
    expect(errors, errors.join("\n")).toEqual([]);
  });
});

test("9e. ink export: --strict refuses, --with-fallbacks ships the static layers, and they render in plain maplibre-gl", async ({ page }) => {
  const { errors } = await guard(page);
  const out = join(ROOT, "e2e/generated/looks/ink");
  mkdirSync(out, { recursive: true });
  const doc = join(out, "ink.yaml");
  writeFileSync(doc, readFileSync(join(ROOT, "examples/verification/looks/ink.yaml"), "utf8").replaceAll("{{origin}}", ORIGIN));
  const strict = spawnSync(process.execPath, [CLI, "emit", doc, "--strict", "--out", join(out, "strict.json")], { encoding: "utf8" });
  // (the CLI colours its report when the environment forces colour)
  const said = `${strict.stdout}${strict.stderr}`.replace(/\x1b\[[0-9;]*m/g, "");
  expect(strict.status, said).not.toBe(0);
  expect(said).toContain('layers.buildings.effect: effect "ink-elevation"');
  execFileSync(process.execPath, [CLI, "emit", doc, "--with-fallbacks", "--out", join(out, "style.json")], { stdio: "pipe" });
  const style = JSON.parse(readFileSync(join(out, "style.json"), "utf8"));
  const text = JSON.stringify(style);
  expect(text).not.toContain('"effect"');
  expect(text).not.toContain("ink-paper");
  expect(style.sky).toBeDefined();
  expect(style.layers.find((l: any) => l.id === "water")).toMatchObject({ type: "fill", paint: { "fill-color": "#dcd3bb" } });
  // the labels keep their spaced capitals: plain style spec
  expect(style.layers.find((l: any) => l.id === "place-labels").layout).toMatchObject({ "text-transform": "uppercase", "text-letter-spacing": 0.45 });

  await open(page, `style=/e2e/generated/looks/ink/style.json`);
  const rendered = await page.evaluate(
    () => (window as any).__look.map.queryRenderedFeatures([[0, 150], [1000, 640]], { layers: ["buildings"] }).length
  );
  console.log(`[looks] ink exported style renders ${rendered} buildings`);
  expect(rendered).toBeGreaterThan(100);
  expect(errors, errors.join("\n")).toEqual([]);
});

/** Isometric's fixed palette (the document's `palette` pass), as RGB triples. */
const ISO_PALETTE = [
  "#14141e", "#2e3450", "#4c5672", "#7a869e", "#b4bccb", "#e8e6dc", "#5c2a26", "#93412f",
  "#c4674a", "#7d6345", "#b89a6c", "#e0c99a", "#1f4a37", "#3d7a3f", "#79b04d", "#3a6e9c",
].map((h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)] as const);

/**
 * Isometric's frame against its palette, minus the bottom strip (the
 * attribution): `off` is the share of pixels farther than 3 (RGB units,
 * per channel) from every palette colour; `shares[k]` the share of
 * palette colour k (exact to within 3).
 */
function isoPalette(img: PNG): { off: number; shares: number[] } {
  const n = img.width * (img.height - 40);
  const counts = ISO_PALETTE.map(() => 0);
  let off = 0;
  for (let p = 0; p < n; p++) {
    const r = img.data[p * 4]!, g = img.data[p * 4 + 1]!, b = img.data[p * 4 + 2]!;
    const k = ISO_PALETTE.findIndex(([pr, pg, pb]) => Math.abs(r - pr) <= 3 && Math.abs(g - pg) <= 3 && Math.abs(b - pb) <= 3);
    if (k < 0) off++;
    else counts[k]!++;
  }
  return { off: off / n, shares: counts.map((c) => c / n) };
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/**
 * The pixel size Isometric's frame is drawn in, measured from it, minus the
 * bottom strip (the attribution): the greatest common divisor of every run
 * of one colour along its rows and columns, the first and last run of each
 * line left out (cut by an edge). 2 for two-CSS-pixel blocks, 1 for none.
 */
function isoRunBlock(img: PNG): number {
  const h = img.height - 40;
  const at = (x: number, y: number) => {
    const i = (y * img.width + x) * 4;
    return (img.data[i]! << 16) | (img.data[i + 1]! << 8) | img.data[i + 2]!;
  };
  let g = 0;
  const line = (n: number, get: (k: number) => number) => {
    let run = 1;
    let first = true;
    for (let k = 1; k < n; k++) {
      if (get(k) === get(k - 1)) run++;
      else {
        if (!first) g = gcd(g, run);
        first = false;
        run = 1;
      }
    }
  };
  for (let y = 0; y < h; y++) line(img.width, (x) => at(x, y));
  for (let x = 0; x < img.width; x++) line(h, (y) => at(x, y));
  return g;
}

/** Colour changes between neighbouring pixels per 1,000 pixels (rows and columns), minus the bottom strip: how much detail a frame draws. */
function isoEdges(img: PNG): number {
  const h = img.height - 40;
  const at = (x: number, y: number) => {
    const i = (y * img.width + x) * 4;
    return (img.data[i]! << 16) | (img.data[i + 1]! << 8) | img.data[i + 2]!;
  };
  let n = 0;
  for (let y = 0; y < h; y++) for (let x = 1; x < img.width; x++) if (at(x, y) !== at(x - 1, y)) n++;
  for (let x = 0; x < img.width; x++) for (let y = 1; y < h; y++) if (at(x, y) !== at(x, y - 1)) n++;
  return (n / (img.width * h)) * 1000;
}

/** Isometric's limestone and brick tones, by palette index: shaded side, lit side, roof. */
const ISO_TONES = { limestone: [9, 10, 11], brick: [6, 7, 8] } as const;

test.describe("the Isometric look on the hermetic demo (maplibre-gl 5+)", () => {
  test.skip(!V5, `the effect backends need maplibre-gl 5 (vendor is ${VENDOR_MAJOR}); test 6 covers the v4 posture`);

  test("10a. isometric: the blocks, the canopies, the water and the palette attach; every pixel is one of the palette's sixteen", async ({ page }) => {
    test.setTimeout(150_000);
    const { errors, warnings } = await guard(page);
    await open(page, "look=isometric");
    const s = await nightState(page);
    const any = { customLayerId: expect.any(String), tilesDrawn: expect.any(Number) };
    expect(s.effects).toEqual([
      { layerId: "lawns", type: "iso-canopy", active: true, reason: undefined, ...any },
      { layerId: "woods", type: "iso-canopy", active: true, reason: undefined, ...any },
      { layerId: "water", type: "iso-water", active: true, reason: undefined, ...any },
      { layerId: "buildings", type: "iso-block", active: true, reason: undefined, ...any },
    ]);
    for (const fx of s.effects) {
      expect(fx.tilesDrawn, fx.layerId).toBeGreaterThan(0);
      expect(s.order[s.order.indexOf(fx.customLayerId) - 1]).toBe(fx.layerId);
    }
    // one placement over everything, the labels included: square pixels, then the palette
    expect(s.screen).toEqual([{ types: ["pixelate", "palette"], active: true, reason: undefined }]);
    expect(warnings.filter((w) => /Unknown (screen )?effect|opaque fill|Could not parse/.test(w)), warnings.join("\n")).toEqual([]);
    expect(warnings.filter((w) => PORTABLE.test(w)), "no portable GLSL subset warning").toEqual([]);
    // the map draws at the screen's own pixel ratio (the pixels are the pass's), on the document's
    // narrow field of view (config.verticalFieldOfView: the page sets none, ml-7w4k), with no notice
    expect(warnings.filter((w) => /verticalFieldOfView/.test(w)), warnings.join("\n")).toEqual([]);
    const host = await page.evaluate(() => {
      const map = (window as any).__look.map;
      const canvas = map.getCanvas() as HTMLCanvasElement;
      return {
        pixelRatio: map.getPixelRatio(),
        fov: map.getVerticalFieldOfView(),
        pitch: map.getPitch(),
        rendering: getComputedStyle(canvas).imageRendering,
        buffer: canvas.width / canvas.clientWidth,
      };
    });
    expect(host).toEqual({ pixelRatio: 1, fov: 10, pitch: 60, rendering: "auto", buffer: 1 });
    // at z16.2 the pixel is two CSS pixels
    expect(isoRunBlock(await shot(page))).toBe(2);
    const effect = await shot(page);

    await open(page, "look=isometric&fx=0");
    const fallback = await shot(page);
    const changed = differingPixels(effect, fallback) / (effect.width * effect.height);
    const look = isoPalette(effect), plain = isoPalette(fallback);
    const used = look.shares.filter((v) => v > 0.002).length;
    console.log(`[looks] isometric: ${(changed * 100).toFixed(1)}% px differ from the fallback; off-palette ${(look.off * 100).toFixed(3)}% vs static ${(plain.off * 100).toFixed(1)}%; ${used} colours in use`);
    expect(changed).toBeGreaterThan(0.2);
    // every pixel is one of the sixteen (the static map's mostly aren't)
    expect(look.off).toBeLessThan(0.0005);
    expect(plain.off).toBeGreaterThan(0.2);
    // ... and the frame uses most of them: materials, greens, water, ink
    expect(used).toBeGreaterThanOrEqual(12);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("10b. isometric: three-tone faces — roof, lit side, shaded side — and the lit side follows the light", async ({ page }) => {
    test.setTimeout(240_000);
    const { errors } = await guard(page);
    // Lit from the south-west, the south-west walls the camera sees take
    // their material's lit tone and the south-east walls its shaded tone.
    // Lit from the north-north-west, straight behind the city as the camera
    // sees it (bearing -16), every wall it sees takes the shaded tone; the
    // roofs keep theirs.
    await open(page, "look=isometric");
    const a = isoPalette(await lightFrom(page, 215)).shares;
    const b = isoPalette(await lightFrom(page, 344)).shares;
    const pc = (v: number) => (v * 100).toFixed(2);
    const report = Object.entries(ISO_TONES).map(
      ([material, [dark, lit, roof]]) =>
        `${material}: shaded ${pc(a[dark]!)}→${pc(b[dark]!)}%, lit ${pc(a[lit]!)}→${pc(b[lit]!)}%, roof ${pc(a[roof]!)}→${pc(b[roof]!)}%`
    );
    console.log(`[looks] isometric faces vs light (215° → 344°): ${report.join("; ")}`);
    for (const [material, [dark, lit, roof]] of Object.entries(ISO_TONES)) {
      // three tones, each a real share of the frame
      for (const k of [dark, lit, roof]) expect(a[k], `${material} tone ${k}`).toBeGreaterThan(0.003);
      // the light behind the walls: the lit side goes to the shaded tone
      // (what is left is the roofs' parapet shadows, drawn in the lit tone:
      // about a quarter of brick's lit share, at the old fixed pitch too —
      // 2.59 → 0.64% then, 2.57 → 0.66% with pixelate, ml-5ya9) ...
      expect(b[lit]!).toBeLessThan(a[lit]! * 0.3);
      expect(b[dark]!).toBeGreaterThan(a[dark]! + 0.5 * a[lit]!);
      // ... and the roofs keep theirs
      expect(Math.abs(b[roof]! - a[roof]!)).toBeLessThan(0.15 * a[roof]! + 0.002);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("10c. isometric with fx=0: the static map, no effect layer and no screen pass", async ({ page }) => {
    const { errors } = await guard(page);
    await open(page, "look=isometric&fx=0");
    const s = await nightState(page);
    expect(s.effects).toEqual([]);
    expect(s.screen).toEqual([]);
    expect(s.order.some((id) => id.includes("::fx-"))).toBe(false);
    // no pixelate pass, no pixel art: the screen's own pixels
    expect(await page.evaluate(() => (window as any).__look.map.getPixelRatio())).toBe(1);
    expect(isoRunBlock(await shot(page))).toBe(1);
    expect(s.buildings).toBeGreaterThan(100);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("10f. isometric: the pixel follows the zoom — two CSS pixels from z13, one at z12 — palette-exact at both, and z12 keeps its detail (ml-5ya9)", async ({ page }) => {
    test.setTimeout(240_000);
    const { errors } = await guard(page);
    const at = async (z: number) => {
      await page.evaluate(async (zoom) => {
        const s = (window as any).__look;
        s.map.jumpTo({ zoom });
        await s.whenEffectsReady();
        await s.idle();
      }, z);
      return shot(page);
    };
    await open(page, "look=isometric&z=14");
    const frames: Record<string, PNG> = {};
    for (const z of [14, 13, 12.4, 12]) frames[z] = await at(z);
    const report = Object.entries(frames).map(([z, img]) => {
      const p = isoPalette(img);
      return `z${z}: block ${isoRunBlock(img)}, off-palette ${(p.off * 100).toFixed(3)}%, ${isoEdges(img).toFixed(0)} edges/1000 px`;
    });
    console.log(`[looks] isometric by zoom: ${report.join("; ")}`);
    // the stops: 1 CSS pixel at z12, 2 from z13 (1.4 at z12.4 rounds to 1 at DPR 1)
    expect(isoRunBlock(frames[14]!)).toBe(2);
    expect(isoRunBlock(frames[13]!)).toBe(2);
    expect(isoRunBlock(frames[12.4]!)).toBe(1);
    expect(isoRunBlock(frames[12]!)).toBe(1);
    for (const img of Object.values(frames)) expect(isoPalette(img).off).toBeLessThan(0.0005);

    // Before ml-5ya9 the look drew every zoom at a fixed two-CSS-pixel pitch
    // (config.pixelRatio 0.5, the canvas scaled up square): the same frame at
    // z12 that way has far fewer edges — the streets and parks melt.
    const old = await page.evaluate(async () => {
      const s = (window as any).__look;
      const passes = s.doc.screen ?? s.doc.runtime?.screen;
      const palette = passes.find((p: any) => p.type === "palette");
      s.map.setPixelRatio(0.5);
      s.map.getCanvas().style.imageRendering = "pixelated";
      await s.fx.attachScene(s.map, { screen: [palette] }).ready();
      await s.idle();
      return { ratio: s.map.getPixelRatio() };
    });
    expect(old.ratio).toBe(0.5);
    const before = await shot(page);
    const now = isoEdges(frames[12]!), then = isoEdges(before);
    console.log(`[looks] isometric z12 detail: ${now.toFixed(0)} edges/1000 px now vs ${then.toFixed(0)} at the old fixed pitch (block ${isoRunBlock(before)})`);
    expect(isoRunBlock(before)).toBe(2);
    expect(now).toBeGreaterThan(then * 1.3);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("10g. isometric: the water reads as water zoomed out — solid palette blue with sparse glints at z12, the full glints from z15 (ml-5ya9)", async ({ page }) => {
    test.setTimeout(240_000);
    const { errors } = await guard(page);
    const WATER = [0x3a, 0x6e, 0x9c];
    const GLINT = [0xb4, 0xbc, 0xcb];
    const is = (img: PNG, i: number, c: number[]) => img.data[i]! === c[0] && img.data[i + 1]! === c[1] && img.data[i + 2]! === c[2];
    const report: string[] = [];
    const shares: Record<number, { water: number; glint: number; n: number }> = {};
    for (const z of [12, 15]) {
      // the water's pixels: the static map's flat water fill, away from its edges (2 px), above the attribution
      await open(page, `look=isometric&fx=0&z=${z}`);
      const plain = await shot(page);
      await open(page, `look=isometric&z=${z}`);
      const look = await shot(page);
      let n = 0, water = 0, glint = 0;
      for (let y = 2; y < plain.height - 42; y++) {
        for (let x = 2; x < plain.width - 2; x++) {
          let inside = true;
          for (let dy = -2; dy <= 2 && inside; dy++) for (let dx = -2; dx <= 2 && inside; dx++) inside = is(plain, ((y + dy) * plain.width + x + dx) * 4, WATER);
          if (!inside) continue;
          const i = (y * look.width + x) * 4;
          n++;
          if (is(look, i, WATER)) water++;
          else if (is(look, i, GLINT)) glint++;
        }
      }
      shares[z] = { water: water / n, glint: glint / n, n };
      report.push(`z${z}: ${n} water px, ${((water / n) * 100).toFixed(1)}% water blue, ${((glint / n) * 100).toFixed(1)}% glint`);
    }
    console.log(`[looks] isometric water: ${report.join("; ")}`);
    expect(shares[12]!.n).toBeGreaterThan(20_000);
    expect(shares[15]!.n).toBeGreaterThan(20_000);
    // zoomed out: the water is the palette's water blue, the glints a sprinkle
    expect(shares[12]!.water).toBeGreaterThan(0.95);
    expect(shares[12]!.glint).toBeLessThan(0.04);
    // from z15 the glints keep their character: several times as many
    expect(shares[15]!.glint).toBeGreaterThan(Math.max(0.06, 3 * shares[12]!.glint));
    // and the water is nothing but water and glints
    for (const z of [12, 15]) expect(shares[z]!.water + shares[z]!.glint).toBeGreaterThan(0.995);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("10h. isometric: a building keeps its skin across tile levels — its i.feature does not jump at z15, z16 or z17 (ml-3mwb.5)", async ({ page }) => {
    test.setTimeout(300_000);
    const { errors } = await guard(page);
    // A building's material, lit windows, water tank and roof clutter all
    // come from its i.feature. Past the source's maxzoom (14) maplibre-gl 6
    // draws a new set of overzoom slices at every whole zoom, and a
    // building's identity used to depend on where their edges cut it (and
    // on a multipolygon's other buildings): at z16 and z17 about a fifth of
    // this frame changed colour in one 0.05 zoom step, a tall building drew
    // two materials. Measured on probe=feature (each building flat in its
    // hash's colour, no screen passes): the frame just past a tile level,
    // scaled back to the zoom just before it, differs no more than over the
    // same step within one level. (z14 is the source's own level change:
    // OpenMapTiles' z13 tile is one merged building feature without
    // attributes, so the city does change there, in MapLibre's own fill too.)
    const W = 1000, H = 700;
    const frame = async (zoom: number) => {
      const levels = await page.evaluate(async (z) => {
        const s = (window as any).__look;
        s.map.jumpTo({ zoom: z });
        await s.whenEffectsReady();
        await s.idle();
        const fx = s.effects().find((e: any) => e.layerId === "buildings");
        return [...new Set((fx.handle.debug.drawnTiles() as Array<{ overscaledZ: number }>).map((t) => t.overscaledZ))];
      }, zoom);
      return { img: await shot(page), levels };
    };
    /** Share of pixels (canvas minus a 60 px margin and the attribution) that differ between b and a scaled about the centre to b's zoom. */
    const jump = (a: PNG, b: PNG, dz: number) => {
      const k = 2 ** dz;
      let n = 0, d = 0;
      for (let y = 60; y < H - 100; y++) {
        for (let x = 60; x < W - 60; x++) {
          const ax = Math.round(W / 2 + (x - W / 2) / k), ay = Math.round(H / 2 + (y - H / 2) / k);
          const i = (y * W + x) * 4, j = (ay * W + ax) * 4;
          n++;
          if (Math.abs(a.data[j]! - b.data[i]!) + Math.abs(a.data[j + 1]! - b.data[i + 1]!) + Math.abs(a.data[j + 2]! - b.data[i + 2]!) > 30) d++;
        }
      }
      return d / n;
    };
    await open(page, "look=isometric&probe=feature&z=14.9");
    const report: string[] = [];
    const STEP = 0.03;
    for (const level of [15, 16, 17]) {
      const before2 = await frame(level - 1.5 * STEP);
      const before = await frame(level - STEP / 2);
      const after = await frame(level + STEP / 2);
      // the frames straddle a change of tile level
      expect(Math.max(...before.levels)).toBe(level - 1);
      expect(Math.max(...after.levels)).toBe(level);
      const within = jump(before2.img, before.img, STEP);
      const across = jump(before.img, after.img, STEP);
      report.push(`z${level}: across ${(across * 100).toFixed(1)}% vs within ${(within * 100).toFixed(1)}%`);
      await test.info().attach(`iso-feature-z${level}-before.png`, { body: PNG.sync.write(before.img), contentType: "image/png" });
      await test.info().attach(`iso-feature-z${level}-after.png`, { body: PNG.sync.write(after.img), contentType: "image/png" });
      expect.soft(across, `z${level}: the frame changes more across the tile level than within one`).toBeLessThan(within * 1.25 + 0.005);
    }
    console.log(`[looks] isometric i.feature across tile levels: ${report.join("; ")}`);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("10d. isometric is still: an idle map schedules no frames, and reduced motion changes nothing", async ({ page }) => {
    const { errors } = await guard(page);
    const quiet = async (ms: number) => {
      await settle(page, "__look");
      return countRepaints(page, ms, "__look");
    };
    await open(page, "look=isometric");
    const idle = await quiet(1500);
    const a = await shot(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "look=isometric");
    const still = await quiet(1500);
    const b = await shot(page);
    console.log(`[looks] isometric: idle 1.5 s ${counts(idle)}; reduced motion 1.5 s ${counts(still)}; ${differingPixels(a, b)} px differ`);
    for (const c of [idle, still]) {
      // the effects ask for nothing; MapLibre's own late calls are logged, not failed
      expect(c.effects, callers(c)).toBe(0);
      expect(c.raf).toBeLessThanOrEqual(2);
    }
    // nothing in the look moves, so reduced motion draws the same frame
    expect(differingPixels(a, b), await explainStill(a, b, "isometric")).toBe(0);
    expect(errors, errors.join("\n")).toEqual([]);
  });
});

test("10e. isometric export: --strict refuses, --with-fallbacks ships the static layers, and they render in plain maplibre-gl", async ({ page }) => {
  const { errors } = await guard(page);
  const out = join(ROOT, "e2e/generated/looks/isometric");
  mkdirSync(out, { recursive: true });
  const doc = join(out, "isometric.yaml");
  writeFileSync(doc, readFileSync(join(ROOT, "examples/verification/looks/isometric.yaml"), "utf8").replaceAll("{{origin}}", ORIGIN));
  const strict = spawnSync(process.execPath, [CLI, "emit", doc, "--strict", "--out", join(out, "strict.json")], { encoding: "utf8" });
  // (the CLI colours its report when the environment forces colour)
  const said = `${strict.stdout}${strict.stderr}`.replace(/\x1b\[[0-9;]*m/g, "");
  expect(strict.status, said).not.toBe(0);
  expect(said).toContain('layers.buildings.effect: effect "iso-block"');
  const emitted = spawnSync(process.execPath, [CLI, "emit", doc, "--with-fallbacks", "--out", join(out, "style.json")], { encoding: "utf8" });
  const report = `${emitted.stdout}${emitted.stderr}`.replace(/\x1b\[[0-9;]*m/g, "");
  expect(emitted.status, report).toBe(0);
  // the map options are host decisions: reported, not shipped (no pixel ratio any more: the pixels are the passes'),
  // the field of view among them — a style.json has no key for it (ml-7w4k)
  expect(report).toMatch(/runtime\.map: Map options \([^)]*maxPitch/);
  expect(report).toMatch(/runtime\.map: Map options \([^)]*verticalFieldOfView/);
  expect(report).not.toMatch(/runtime\.map: Map options \([^)]*pixelRatio/);
  const style = JSON.parse(readFileSync(join(out, "style.json"), "utf8"));
  const text = JSON.stringify(style);
  expect(text).not.toContain('"effect"');
  expect(text).not.toContain('"screen"');
  expect(text).not.toContain("pixelRatio");
  expect(text).not.toContain("verticalFieldOfView");
  expect(style.layers.find((l: any) => l.id === "water")).toMatchObject({ type: "fill", paint: { "fill-color": "#3a6e9c" } });
  expect(style.layers.find((l: any) => l.id === "buildings").paint["fill-extrusion-color"]).toEqual(["to-color", ["get", "colour"], "#b89a6c"]);

  // plain maplibre-gl over the emitted style: no pixel art without the passes, and — as the report
  // says — MapLibre's default field of view (the page sets none; maplibre-gl 4 keeps it in its transform)
  await open(page, `look=isometric&style=/e2e/generated/looks/isometric/style.json`);
  const rendered = await page.evaluate(() => {
    const map = (window as any).__look.map;
    return {
      n: map.queryRenderedFeatures(undefined, { layers: ["buildings"] }).length,
      pixelRatio: map.getPixelRatio(),
      fov: map.getVerticalFieldOfView?.() ?? map.transform.fov,
    };
  });
  console.log(`[looks] isometric exported style renders ${rendered.n} buildings`);
  expect(rendered.n).toBeGreaterThan(100);
  expect(rendered.pixelRatio).toBe(1);
  expect(rendered.fov).toBeCloseTo(MAPLIBRE_DEFAULT_FOV, 6);
  expect(errors, errors.join("\n")).toEqual([]);
});

/*
 * 11. Binding profiles (ml-3mwb U11, KTD10). Each look binds the data
 * through a profile (docs/public/looks/<look>/profiles/<schema>.yaml); the
 * demo applies one with `profile=`, swaps its sources for a hermetic
 * Protomaps- or Overture-shaped fixture with `fixture=1`, removes every
 * effect binding with `bind=0`, and with `probe=<attr>` has each effect
 * that declares the attribute draw its value (magenta where absent).
 */
const LOOK_NAMES = ["gridrunner", "night", "night-kodachrome", "watercolour", "ink", "isometric"] as const;
/** Straight down on the fixtures' frame. */
const FIXTURE_CAMERA = "lng=-74.0015&lat=40.706&z=14.7&p=0&b=0";
const MAGENTA = [255, 0, 255] as const;
const hexRGB = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)] as const;
const near = (c: readonly number[], e: readonly number[], tol = 3) => c.every((v, k) => Math.abs(v - e[k]!) <= tol);
const pixelAt = (img: PNG, x: number, y: number) => {
  const i = (Math.round(y) * img.width + Math.round(x)) * 4;
  return [img.data[i]!, img.data[i + 1]!, img.data[i + 2]!] as const;
};
/** A probe's colour for a number attribute: rgb(v / scale, 1, 0). */
const probeNumber = (v: number, scale: number) => [Math.round(Math.min(1, v / scale) * 255), 255, 0] as const;
const project = (page: Page, points: Array<[number, number]>) =>
  page.evaluate((pts) => pts.map((p) => (window as any).__look.map.project(p)), points) as Promise<Array<{ x: number; y: number }>>;
const renderedAt = (page: Page, point: [number, number], layers: string[]) =>
  page.evaluate(
    ([p, ls]) => {
      const map = (window as any).__look.map;
      const xy = map.project(p);
      return map.queryRenderedFeatures([xy.x, xy.y], { layers: ls.filter((l: string) => map.getLayer(l)) }).map((f: any) => f.properties);
    },
    [point, layers] as const
  ) as Promise<Array<Record<string, unknown>>>;
/** A box's centre: [west, south, east, north]. */
const centre = (b: readonly number[]): [number, number] => [(b[0]! + b[2]!) / 2, (b[1]! + b[3]!) / 2];

/** A building OpenMapTiles ships as an outline (hide_3d, render_height 248) and as its parts: tile 14/4823/6160 of the fixture. */
const OUTLINE_WITH_PARTS = [-74.008984, 40.707854] as const;

test.describe("12. no doubled buildings: every look skips OpenMapTiles outlines that have parts (hide_3d)", () => {
  for (const name of LOOK_NAMES) {
    test(`12. ${name}: no rendered building is a hide_3d outline; the outline-with-parts building draws as its parts, once`, async ({ page }) => {
      test.setTimeout(150_000);
      const { errors } = await guard(page);
      // the static map (the effects evaluate the same layer's filter), on the tower, pitched below the horizon (Isometric pins 60)
      await open(page, `look=${name}&fx=0&lng=${OUTLINE_WITH_PARTS[0]}&lat=${OUTLINE_WITH_PARTS[1]}&z=16.5&p=50`);
      const at = async () =>
        page.evaluate((lngLat) => {
          const map = (window as any).__look.map;
          const p = map.project(lngLat);
          const here = map.queryRenderedFeatures([p.x, p.y], { layers: ["buildings"] });
          return {
            filter: map.getFilter("buildings"),
            source: map.querySourceFeatures("omt", { sourceLayer: "building" }).filter((f: any) => f.properties.hide_3d === true).length,
            // below the horizon: MapLibre's whole-viewport query finds nothing where the frame shows sky
            rendered: map.queryRenderedFeatures([[0, 300], [1000, 690]], { layers: ["buildings"] }).map((f: any) => f.properties.hide_3d === true),
            here: here.map((f: any) => ({ hide: f.properties.hide_3d === true, h: f.properties.render_height })),
          };
        }, OUTLINE_WITH_PARTS as unknown as [number, number]);
      const now = await at();
      // and without the filter: the outline is back, over its parts
      await page.evaluate(async () => {
        const s = (window as any).__look;
        s.map.setFilter("buildings", null);
        await s.idle();
      });
      const unfiltered = await at();
      console.log(
        `[hide_3d] ${name}: ${now.source} outlines with parts in the loaded tiles; rendered ${now.rendered.length} buildings, ` +
          `${now.rendered.filter(Boolean).length} outlines; at the tower ${JSON.stringify(now.here)} (unfiltered ${JSON.stringify(unfiltered.here)})`
      );
      expect(now.filter).toEqual(["!=", ["get", "hide_3d"], true]);
      expect(now.source, "the fixture has outline+parts buildings here").toBeGreaterThan(0);
      expect(now.rendered.length).toBeGreaterThan(0);
      expect(now.rendered.filter(Boolean), "no rendered building is a hide_3d outline").toEqual([]);
      expect(now.here.length, "the tower draws, as its parts").toBeGreaterThan(0);
      expect(now.here.some((f) => f.hide)).toBe(false);
      expect(unfiltered.here.some((f) => f.hide), "unfiltered, the outline is drawn over its parts too").toBe(true);
      expect(unfiltered.here.length).toBeGreaterThan(now.here.length);
      expect(errors, errors.join("\n")).toEqual([]);
    });
  }
});

test.describe("binding profiles on the hermetic demo (maplibre-gl 5+)", () => {
  test.skip(!V5, `the effect backends need maplibre-gl 5 (vendor is ${VENDOR_MAJOR}); test 6 covers the v4 posture`);

  for (const name of LOOK_NAMES) {
    test(`11a. ${name} with every effect binding absent still reads as itself`, async ({ page }, info) => {
      test.setTimeout(150_000);
      const { errors } = await guard(page);
      // still frames, so the three can be compared pixel for pixel
      await page.emulateMedia({ reducedMotion: "reduce" });
      await open(page, `look=${name}`);
      const bound = await shot(page);
      const withBindings = await nightState(page);
      await open(page, `look=${name}&bind=0`);
      const bare = await shot(page);
      const s = await nightState(page);
      await open(page, `look=${name}&fx=0`);
      const plain = await shot(page);
      for (const [what, img] of [["bound", bound], ["bare", bare], ["static", plain]] as const) {
        writeFileSync(info.outputPath(`${name}-${what}.png`), PNG.sync.write(img));
      }
      // the same effects attach and draw, with or without their bindings
      const kinds = (st: typeof s) => st.effects.map((e: any) => [e.layerId, e.type, e.active]);
      expect(kinds(s)).toEqual(kinds(withBindings));
      for (const fx of s.effects) expect(fx.tilesDrawn, fx.layerId).toBeGreaterThan(0);
      expect(s.screen).toEqual(withBindings.screen);
      const n = bare.width * bare.height;
      const fromStatic = differingPixels(bare, plain) / n;
      const fromBound = differingPixels(bound, bare) / n;
      console.log(`[profiles] ${name} bindings absent: ${(fromBound * 100).toFixed(2)}% px differ from the bound look, ${(fromStatic * 100).toFixed(1)}% from the static map`);
      // still the look, not the static map, and nearer the bound look than the static map is
      expect(fromStatic).toBeGreaterThan(0.1);
      expect(fromBound).toBeLessThan(fromStatic / 2);
      if (name === "ink") expect(fromBound).toBe(0); // Ink binds no attribute: nothing to lose
      else expect(fromBound).toBeGreaterThan(0); // the bindings matter where the data has the tags
      if (name === "gridrunner") {
        const p = palette(bare);
        expect(p.dark).toBeGreaterThan(0.25);
        expect(p.cyan).toBeGreaterThan(0.08);
      }
      if (name === "night" || name === "night-kodachrome") {
        const p = nightPalette(bare), q = nightPalette(bound);
        console.log(`[profiles] ${name} bright ${p.bright.toFixed(4)} (bound ${q.bright.toFixed(4)})`);
        expect(p.dark).toBeGreaterThan(0.45);
        // the lit windows and a share of bright trails (roads picked by their hash, not by class)
        expect(p.bright).toBeGreaterThan(0.35 * q.bright);
        if (name === "night") expect(p.chroma).toBeLessThan(0.005);
        else expect(p.blue).toBeGreaterThan(0.25);
      }
      if (name === "watercolour") {
        // ochre lit faces and mauve shaded ones, as with the bindings
        const a = watercolourClasses(bare), b = watercolourClasses(bound);
        console.log(`[profiles] watercolour ochre ${share(a, 1).toFixed(3)} (bound ${share(b, 1).toFixed(3)}), mauve ${share(a, 2).toFixed(3)} (bound ${share(b, 2).toFixed(3)})`);
        expect(Math.abs(share(a, 1) - share(b, 1))).toBeLessThan(0.05);
        expect(Math.abs(share(a, 2) - share(b, 2))).toBeLessThan(0.05);
      }
      if (name === "ink") {
        const p = inkPalette(bare);
        expect(p.off).toBeLessThan(0.003);
        expect(p.dark).toBeGreaterThan(0.06);
      }
      if (name === "isometric") expect(isoPalette(bare).off).toBeLessThan(0.0005);
      expect(errors, errors.join("\n")).toEqual([]);
    });
  }

  for (const schema of ["protomaps", "overture"] as const) {
    test(`11b. every look attaches on the ${schema} profile's fixture`, async ({ page }, info) => {
      test.setTimeout(240_000);
      const { errors } = await guard(page);
      for (const name of LOOK_NAMES) {
        await open(page, `look=${name}&profile=${schema}&fixture=1&${FIXTURE_CAMERA}`);
        writeFileSync(info.outputPath(`${name}-${schema}.png`), PNG.sync.write(await shot(page)));
        const s = await nightState(page);
        const sources = await page.evaluate(() => Object.keys((window as any).__look.map.getStyle().sources));
        console.log(`[profiles] ${name} on ${schema}: ${s.effects.map((e: any) => `${e.layerId}:${e.tilesDrawn}`).join(" ")}; sources ${sources.join(", ")}`);
        const buildings = s.effects.find((e: any) => e.layerId === "buildings")!;
        expect(buildings.active).toBe(true);
        expect(buildings.tilesDrawn).toBeGreaterThan(0);
        if (schema === "overture") expect(s.effects.find((e: any) => e.layerId === "buildings-parts")?.tilesDrawn).toBeGreaterThan(0);
        // the buildings are the fixture's, on the profile's sources
        expect(sources).toContain(`${schema === "protomaps" ? "protomaps--buildings" : "overture-buildings--building"}`);
        expect(sources.some((src: string) => src === "protomaps" || (src.startsWith("overture-") && !src.includes("--")))).toBe(false);
      }
      expect(errors, errors.join("\n")).toEqual([]);
    });
  }

  test("11c. Gridrunner: the arterials resolve from Protomaps' kind and kind_detail, and from Overture's class", async ({ page }) => {
    test.setTimeout(120_000);
    const { errors } = await guard(page);
    const roads = {
      // lat of each road; expected arterial (null: filtered out)
      protomaps: [[40.706, 1], [40.705, 1], [40.704, 0], [40.703, 0], [40.702, null]],
      overture: [[40.7045, 1], [40.7035, 0], [40.7025, null], [40.7015, null]],
    } as const;
    for (const schema of ["protomaps", "overture"] as const) {
      await open(page, `look=gridrunner&profile=${schema}&fixture=1&probe=arterial:1&${FIXTURE_CAMERA}`);
      const img = await shot(page);
      const lng = -74.003;
      const pts = await project(page, roads[schema].map(([lat]) => [lng, lat] as [number, number]));
      const got: Array<string> = [];
      for (const [k, [lat, want]] of roads[schema].entries()) {
        const { x, y } = pts[k]!;
        const column = Array.from({ length: 11 }, (_, d) => pixelAt(img, x, y - 5 + d));
        const drawn = await renderedAt(page, [lng, lat], ["roads-glow"]);
        got.push(`${lat}: ${JSON.stringify(column.map((c) => c.join(",")))}`);
        if (want === null) {
          expect(drawn, `${schema} road at ${lat} is filtered out`).toEqual([]);
          continue;
        }
        // The line backend fades the stroke by the layer's blur, so the probe
        // reads by hue: rgb(v, 1, 0) scaled. The brightest probe pixel across
        // the road (blue-free: not the static core line drawn over it, not
        // the ground) has r ≈ g for an arterial, r ≈ 0 for another road.
        const probed = column.filter((c) => c[2] < 20).sort((a, b) => b[1] - a[1])[0]!;
        const ratio = probed[0] / probed[1];
        expect(probed[1], `${schema} road at ${lat}: no probe\n${got.at(-1)}`).toBeGreaterThan(30);
        if (want === 1) expect(ratio, `${schema} road at ${lat}: arterial 1\n${got.at(-1)}`).toBeGreaterThan(0.85);
        else expect(ratio, `${schema} road at ${lat}: arterial 0\n${got.at(-1)}`).toBeLessThan(0.15);
        // never magenta (absent)
        expect(column.some((c) => c[0] > 40 && c[1] < 0.3 * c[0] && c[2] > 0.6 * c[0]), `${schema} road at ${lat}: absent`).toBe(false);
      }
      console.log(`[profiles] gridrunner ${schema} arterial probe columns:\n${got.join("\n")}`);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("11d. Isometric: the material and the height band resolve from Protomaps' height and from Overture's colours, materials, floors and parts", async ({ page }) => {
    test.setTimeout(180_000);
    const { errors } = await guard(page);
    // [box, tone (null: absent), tall (null: absent)]
    const row = (west: number, east: number, south: number, north: number) => [west, south, east, north] as const;
    const cases = {
      protomaps: [
        [row(-74.0095, -74.0078, 40.7085, 40.71), null, 30],
        [row(-74.006, -74.0043, 40.7085, 40.71), null, 64],
        [row(-74.0025, -74.0008, 40.7085, 40.71), null, 45],
        [row(-73.999, -73.9973, 40.7085, 40.71), null, null],
      ],
      overture: [
        [row(-74.0095, -74.00772, 40.7085, 40.70985), "#c4674a", 20],
        [row(-74.00619, -74.00434, 40.70887, 40.71022), "#4c5672", 27],
        [row(-74.0031, -74.00118, 40.70924, 40.71059), "#e8e6dc", 34],
        [row(-73.99979, -73.9978, 40.7085, 40.70985), null, 41],
        [row(-73.9967, -73.99464, 40.70887, 40.71022), "#7a869e", 48],
        [row(-73.99339, -73.99126, 40.70924, 40.71059), null, 55],
        // the parts: 10 floors of stone on a 20 m base; 18 m, untagged
        [row(-74.009, -74.0075, 40.706, 40.7072), "#b89a6c", 32],
        [row(-74.006, -74.0045, 40.706, 40.7072), null, 18],
      ],
    } as const;
    for (const schema of ["protomaps", "overture"] as const) {
      for (const [attr, scale] of [["tone", 1], ["tall", 100]] as const) {
        await open(page, `look=isometric&profile=${schema}&fixture=1&probe=${attr}:${scale}&${FIXTURE_CAMERA}`);
        const img = await shot(page);
        const pts = await project(page, cases[schema].map(([box]) => centre(box)));
        const seen = cases[schema].map((_, k) => pixelAt(img, pts[k]!.x, pts[k]!.y).join(","));
        console.log(`[profiles] isometric ${schema} ${attr}: ${seen.join(" | ")}`);
        for (const [k, [, tone, tall]] of cases[schema].entries()) {
          const want = attr === "tone" ? tone : tall;
          const expected = want === null ? MAGENTA : typeof want === "string" ? hexRGB(want) : probeNumber(want, scale);
          expect(near(pixelAt(img, pts[k]!.x, pts[k]!.y), expected), `${schema} building ${k} ${attr}: ${seen[k]} vs ${expected}`).toBe(true);
        }
      }
      if (schema === "overture") {
        // the building drawn as its parts is not drawn itself, and the underground one not at all
        const overParts = await renderedAt(page, centre(row(-74.006, -74.0045, 40.706, 40.7072)), ["buildings", "buildings-parts"]);
        expect(overParts.map((p) => p.height)).toEqual([18]);
        expect(await renderedAt(page, centre(row(-74.003, -74.0015, 40.706, 40.7072)), ["buildings", "buildings-parts"])).toEqual([]);
      }
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});

/**
 * The built docs page: a look's maps exist only while it is near the screen
 * (ml-06fe): bring it to the middle of the screen, then wait for them.
 */
const showLook = async (page: Page, sel: string) => {
  await page.locator(sel).evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.waitForFunction((s) => document.querySelector(s)?.getAttribute("data-ready") === "true", sel, { timeout: 60_000 });
};

test.describe("the built effects gallery page", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  const openDocs = async (page: Page) => {
    expect(
      existsSync(join(DIST, "examples", "effects-gallery", "index.html")),
      "docs/dist/examples/effects-gallery/index.html is missing — build the docs first (pnpm --filter @maplibre-yaml/docs build)"
    ).toBe(true);
    await page.goto("/examples/effects-gallery/", { waitUntil: "domcontentloaded" });
    await showLook(page, 'section.classic[data-classic="gridrunner"]');
  };
  const status = (page: Page) => page.locator('section.classic[data-classic="gridrunner"] [data-fx-status]');

  test("5a. the live pane runs gridrunner, alone: no exported pane, no exported download", async ({ page }) => {
    const { errors } = await guard(page);
    await openDocs(page);
    const section = 'section.classic[data-classic="gridrunner"]';
    await page.waitForFunction(
      (sel) => {
        const { live } = (document.querySelector(sel) as any).__maps;
        const n = (id: string) => live.queryRenderedFeatures(undefined, { layers: [id] }).length;
        return n("roads") > 0 && n("buildings") > 0;
      },
      section,
      { timeout: 60_000 }
    );
    // One map per look: the exported pane, its tap-to-show button and its
    // download are the classics page's, not the gallery's (export is proven
    // on the hermetic demo: tests 4, 7d, 8e, 9e, 10e).
    const panes = await page.evaluate((sel) => {
      const s = document.querySelector(sel) as any;
      return {
        exported: s.__maps.exported,
        insideMlMap: Boolean(s.__maps.live.getContainer().closest("ml-map")),
        figures: s.querySelectorAll("figure.classic-pane").length,
        canvases: s.querySelectorAll("canvas.maplibregl-canvas").length,
      };
    }, section);
    expect(panes).toEqual({ exported: null, insideMlMap: true, figures: 1, canvases: 1 });
    await expect(page.locator(`${section} [data-pane="exported"]`)).toHaveCount(0);
    await expect(page.locator(`${section} [data-show-exported]`)).toHaveCount(0);
    await expect(page.locator('section.classic [data-download="exported"]')).toHaveCount(0);
    await expect(page.getByText("Show the exported map")).toHaveCount(0);
    // The playground runs only built-in effects, so a look (its effect is
    // registered by this page) offers its document but no playground link.
    const links = page.locator(`${section} .classic-links`);
    await expect(links.locator('[data-download="document"]')).toHaveAttribute("href", "/looks/gridrunner.yaml");
    await expect(links.locator("[data-playground]")).toHaveCount(0);
    if (DOCS_V5) {
      await expect(status(page)).toHaveAttribute("data-state", "on", { timeout: 60_000 });
      await expect(status(page)).toContainText("gridrunner");
      await expect(status(page)).toContainText("datastream");
    } else {
      await expect(status(page)).toHaveAttribute("data-state", "static", { timeout: 60_000 });
      await expect(page.locator(`${section} [data-fx-notice]`)).toContainText("maplibre-gl 5");
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("5c. the Night presets' live panes run the look's effects", async ({ page }) => {
    const { errors } = await guard(page);
    await openDocs(page);
    for (const preset of ["night", "night-kodachrome"]) {
      const section = `section.classic[data-classic="${preset}"]`;
      await showLook(page, section);
      const badge = page.locator(`${section} [data-fx-status]`);
      if (DOCS_V5) {
        await expect(badge).toHaveAttribute("data-state", "on", { timeout: 60_000 });
        await expect(badge).toContainText("night-windows");
        await expect(badge).toContainText("night-streaks");
      } else {
        await expect(badge).toHaveAttribute("data-state", "static", { timeout: 60_000 });
      }
      expect(await page.evaluate((sel) => (document.querySelector(sel) as any).__maps.exported, section)).toBeNull();
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("5d. Watercolour's live pane runs its effects and the library's playback control", async ({ page }) => {
    const { errors } = await guard(page);
    await openDocs(page);
    const section = 'section.classic[data-classic="watercolour"]';
    await showLook(page, section);
    const badge = page.locator(`${section} [data-fx-status]`);
    if (DOCS_V5) {
      await expect(badge).toHaveAttribute("data-state", "on", { timeout: 60_000 });
      await expect(badge).toContainText("watercolour-facade");
      await expect(badge).toContainText("watercolour-wash");
    } else {
      await expect(badge).toHaveAttribute("data-state", "static", { timeout: 60_000 });
    }
    // the hour is the library's chrome, inside the live pane: no UI of the look's own
    await expect(page.locator(`${section} ml-map .ml-map-playback`)).toHaveCount(1);
    // the document's maxPitch lets the camera past MapLibre's default 60
    const pitch = await page.evaluate((sel) => (document.querySelector(sel) as any).__maps.live.getPitch(), section);
    expect(pitch).toBeGreaterThan(60);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("5e. Ink's live pane runs its effects and its paper", async ({ page }) => {
    const { errors } = await guard(page);
    await openDocs(page);
    const section = 'section.classic[data-classic="ink"]';
    await showLook(page, section);
    const badge = page.locator(`${section} [data-fx-status]`);
    if (DOCS_V5) {
      await expect(badge).toHaveAttribute("data-state", "on", { timeout: 60_000 });
      await expect(badge).toContainText("ink-elevation");
      await expect(badge).toContainText("ink-ruling");
    } else {
      await expect(badge).toHaveAttribute("data-state", "static", { timeout: 60_000 });
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("5f. Isometric's live pane runs its effects on its document's field of view", async ({ page }) => {
    const { errors, warnings } = await guard(page);
    await openDocs(page);
    const section = 'section.classic[data-classic="isometric"]';
    await showLook(page, section);
    const badge = page.locator(`${section} [data-fx-status]`);
    if (DOCS_V5) {
      await expect(badge).toHaveAttribute("data-state", "on", { timeout: 60_000 });
      await expect(badge).toContainText("iso-block");
      await expect(badge).toContainText("iso-canopy");
    } else {
      await expect(badge).toHaveAttribute("data-state", "static", { timeout: 60_000 });
    }
    const live = await page.evaluate((sel) => {
      const m = (document.querySelector(sel) as any).__maps.live;
      return {
        pixelRatio: m.getPixelRatio(),
        // maplibre-gl 4 has no getter: its transform holds the field of view
        fov: m.getVerticalFieldOfView?.() ?? m.transform.fov,
        pitch: m.getPitch(),
        rendering: getComputedStyle(m.getCanvas()).imageRendering,
      };
    }, section);
    // the screen's own pixels: the pixel art is the pixelate pass (ml-5ya9)
    expect({ ...live, fov: undefined }).toEqual({ pixelRatio: 1, fov: undefined, pitch: 60, rendering: "auto" });
    // the document's `verticalFieldOfView: 10` (the viewer sets none, ml-7w4k); maplibre-gl 4 has no
    // setter, so there the map keeps MapLibre's default and the renderer says so once
    const notices = warnings.filter((w) => /verticalFieldOfView/.test(w));
    if (DOCS_V5) {
      expect(live.fov).toBe(10);
      expect(notices, warnings.join("\n")).toEqual([]);
    } else {
      expect(live.fov).toBeCloseTo(MAPLIBRE_DEFAULT_FOV, 6);
      expect(notices, warnings.join("\n")).toHaveLength(1);
      expect(notices[0]).toMatch(/needs maplibre-gl 5\.0\.0 or later/);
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

  await open(page, "look=night-kodachrome");
  const n = await nightState(page);
  expect(n.effects.map((e: any) => e.layerId)).toEqual(["avenues-glow", "buildings"]);
  for (const e of n.effects) expect(e.active, e.layerId).toBe(false);
  expect(n.order.some((id) => id.includes("::fx-"))).toBe(false);
  expect(errors, errors.join("\n")).toEqual([]);
});

test("6b. maplibre-gl 4: Isometric's field of view keeps MapLibre's default, with one warning (ml-7w4k)", async ({ page }) => {
  test.skip(V5, "v4-leg-only: on maplibre-gl 5 the document's field of view applies (10a)");
  const { errors, warnings } = await guard(page);
  await open(page, "look=isometric");
  // maplibre-gl 4 has no getVerticalFieldOfView(): its transform holds the field of view
  const fov = await page.evaluate(() => {
    const map = (window as any).__look.map;
    return { getter: typeof map.getVerticalFieldOfView, fov: map.transform.fov, pitch: map.getPitch() };
  });
  expect(fov.getter).toBe("undefined");
  expect(fov.fov).toBeCloseTo(MAPLIBRE_DEFAULT_FOV, 6);
  expect(fov.pitch).toBe(60);
  const notices = warnings.filter((w) => /verticalFieldOfView/.test(w));
  expect(notices, warnings.join("\n")).toHaveLength(1);
  expect(notices[0]).toMatch(/`verticalFieldOfView: 10`, but that needs maplibre-gl 5\.0\.0 or later \(running 4\./);
  expect(errors, errors.join("\n")).toEqual([]);
});

// Its own describe, last in this serial file: a failure here hides no other test.
test.describe("the built effects gallery page: a look that fails falls back alone (ml-e1o3)", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  /** How each broken look's effect.js fails (no body: a 404), and the reason its pane gives. */
  const BROKEN: Record<string, { body?: string; reason: string }> = {
    gridrunner: { reason: "failed to load" },
    ink: { body: 'throw new Error("ink: this effect.js throws as it loads");', reason: "failed to load" },
    watercolour: {
      body: 'export function register() { throw new Error("watercolour: this register() throws"); }',
      reason: "failed to register",
    },
  };

  test("5g. a 404, a throwing effect.js and a throwing register(): those looks show the static fallback and why; every other look runs its effects", async ({ page }) => {
    const { errors, warnings } = await guard(page);
    // (routed after guard's catch-all, so these answer first)
    for (const [look, { body }] of Object.entries(BROKEN)) {
      await page.route(`**/looks/${look}/effect.js`, (route) =>
        body === undefined
          ? route.fulfill({ status: 404, body: "not found" })
          : route.fulfill({ status: 200, contentType: "text/javascript", body })
      );
    }
    expect(
      existsSync(join(DIST, "examples", "effects-gallery", "index.html")),
      "docs/dist/examples/effects-gallery/index.html is missing — build the docs first (pnpm --filter @maplibre-yaml/docs build)"
    ).toBe(true);
    await page.goto("/examples/effects-gallery/", { waitUntil: "domcontentloaded" });

    for (const look of LOOK_NAMES) {
      const section = `section.classic[data-classic="${look}"]`;
      await showLook(page, section);
      // Two looks' maps at most on a wide screen, one map each (ml-06fe; no exported pane).
      expect(await page.locator("canvas.maplibregl-canvas").count(), `${look}: maps on the page`).toBeLessThanOrEqual(2);
      const badge = page.locator(`${section} [data-fx-status]`);
      const notice = page.locator(`${section} [data-fx-notice]`);
      const broken = BROKEN[look];
      if (broken) {
        await expect(badge, look).toHaveAttribute("data-state", "static", { timeout: 60_000 });
        await expect(badge, look).toHaveAttribute("title", `the look's effect (/looks/${look}/effect.js) ${broken.reason}`);
        await expect(notice, look).toBeVisible();
        await expect(notice, look).toContainText(`(the look's effect (/looks/${look}/effect.js) ${broken.reason})`);
        // ... and its pane draws the static map: the document's buildings, no effect, no error card.
        // (Buildings' tiles loaded, not queryRenderedFeatures: at Watercolour's pitch of 72 it finds
        // no extrusion in the pane.)
        await page.waitForFunction(
          (sel) => {
            const live = (document.querySelector(sel) as any).__maps.live;
            return live.getLayer("buildings") && live.querySourceFeatures("omt", { sourceLayer: "building" }).length > 0;
          },
          section,
          { timeout: 60_000 }
        );
        const pane = await page.evaluate((sel) => {
          const s = document.querySelector(sel) as any;
          return {
            effects: s.__effects().length,
            fxLayers: s.__maps.live.getStyle().layers.filter((l: any) => l.id.includes("::fx-")).length,
            errorCards: s.querySelectorAll("ml-map .ml-map-error").length,
          };
        }, section);
        expect(pane, look).toEqual({ effects: 0, fxLayers: 0, errorCards: 0 });
      } else if (DOCS_V5) {
        // Every other look runs its own effects.
        await expect(badge, look).toHaveAttribute("data-state", "on", { timeout: 60_000 });
        await expect(notice, look).toBeHidden();
        const effects = await page.evaluate((sel) => (document.querySelector(sel) as any).__effects().map((e: any) => e.active), section);
        expect(effects.length, look).toBeGreaterThan(0);
        expect(effects.every(Boolean), look).toBe(true);
      } else {
        // maplibre-gl 4: static for its own reason, not a neighbour's failure.
        await expect(badge, look).toHaveAttribute("data-state", "static", { timeout: 60_000 });
        await expect(notice, look).toContainText("maplibre-gl 5");
        await expect(notice, look).not.toContainText("failed to");
      }
    }
    // One warning from the page per broken look; no look's document named an unregistered effect.
    const pageWarnings = warnings.filter((w) => w.startsWith("[classics]"));
    expect(pageWarnings.length, pageWarnings.join("\n")).toBe(Object.keys(BROKEN).length);
    expect(warnings.filter((w) => /Unknown (screen )?effect/.test(w)), warnings.join("\n")).toEqual([]);
    expect(warnings.filter((w) => PORTABLE.test(w)), "no portable GLSL subset warning").toEqual([]);
    expect(
      errors.filter((e) => !/Failed to load resource.*404/.test(e) && !/effect\.js/.test(e)),
      errors.join("\n")
    ).toEqual([]);
  });
});
