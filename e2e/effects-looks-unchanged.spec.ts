/**
 * The looks and the built-in effects draw as they did before the effects
 * contract (ml-3mwb.7 U4, R17; KTD5, KTD6) — browser verification, which is
 * also the demo (examples/verification/looks/index.html,
 * examples/verification/effects/index.html).
 *
 * U4 moved extrusions, fills and lines onto one `i.*` assembly with per-kind
 * neutral values that are today's values, so nothing may draw differently.
 * Each case renders the same page twice in one browser session: first with
 * the effects package as it was built before the contract (the vendored
 * base build, e2e/fixtures/effects-base/, see its README), then with the
 * working tree's build (packages/effects/dist). The base run swaps only the
 * two entry modules the pages import for one-line shims that re-export the
 * vendored ones, so every chunk, lazy backend and the mesh worker the base
 * run loads resolve inside the fixture; the spec asserts that, and that the
 * working-tree run loads nothing from it.
 *
 * The cases: the six looks pages — Gridrunner, Night (Metropolis and
 * Kodachrome), Watercolour, Ink and Isometric — and, on the effects page,
 * the two built-ins (tonal-hatch on `doc=crosshatch`, blueprint on
 * `doc=blueprint`) plus the page-registered fill, line and attribute effects
 * (`doc=fills`, `doc=lines`, `doc=attributes`), the kinds and the
 * attribute path whose assembly U4 rewrote. Everything runs under reduced
 * motion, so the animated looks (Gridrunner's datastreams, Night's streaks
 * and grain) draw their still frame (`i.time` frozen, animation.ts).
 *
 * Tolerance: {@link TOLERANCE} differing pixels (exact RGB inequality,
 * e2e/pixels.ts `differingPixels`) per 1000 × 700 frame. Measured on
 * unchanged code (the working tree identical to the base build): 0 on every
 * case on maplibre-gl 6.12, so the tolerance is 0 — any pixel that moves is
 * a change. A case that differs attaches both frames and lists the first
 * pixels that differ.
 *
 * maplibre-gl 5+: below it every effect declares absence and both runs draw
 * the same static map, which proves nothing about the assembly.
 */
import { expect, test, type Page, type Request } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { differingPixels } from "./pixels";

const PORT = Number(process.env.VERIFY_PORT ?? 4174);
const ORIGIN = `http://localhost:${PORT}`;
// e2e/server.mjs serves VERIFY_MAPLIBRE_DIR when set (another major, locally)
const MAPLIBRE_DIR = process.env.VERIFY_MAPLIBRE_DIR ?? join(process.cwd(), "node_modules/maplibre-gl");
const VENDOR_MAJOR = Number(JSON.parse(readFileSync(join(MAPLIBRE_DIR, "package.json"), "utf8")).version.split(".")[0]);

/** Differing pixels allowed per frame: measured 0 on unchanged code (see the header). */
const TOLERANCE = 0;

/** The vendored base build, served from the repo root by e2e/server.mjs. */
const BASE = "/e2e/fixtures/effects-base";
/** The entry modules the demo pages import, each answered in the base run by a shim over the vendored one. */
const ENTRIES = /\/packages\/effects\/dist\/(register|index)\.browser\.js(?:\?.*)?$/;

const LOOKS = "/examples/verification/looks/index.html";
const EFFECTS = "/examples/verification/effects/index.html";

interface Case {
  name: string;
  page: string;
  query: string;
  /** The page's probe global. */
  probe: "__look" | "__fx";
}

const CASES: Case[] = [
  ...["gridrunner", "night", "night-kodachrome", "watercolour", "ink", "isometric"].map(
    (look): Case => ({ name: `look ${look}`, page: LOOKS, query: `look=${look}`, probe: "__look" })
  ),
  { name: "built-in tonal-hatch (doc=crosshatch)", page: EFFECTS, query: "doc=crosshatch", probe: "__fx" },
  { name: "built-in blueprint (doc=blueprint)", page: EFFECTS, query: "doc=blueprint", probe: "__fx" },
  { name: "fill effects (doc=fills)", page: EFFECTS, query: "doc=fills", probe: "__fx" },
  { name: "line effect (doc=lines)", page: EFFECTS, query: "doc=lines", probe: "__fx" },
  { name: "attribute effect (doc=attributes)", page: EFFECTS, query: "doc=attributes", probe: "__fx" },
];

test.use({ viewport: { width: 1000, height: 700 } });
test.describe.configure({ mode: "serial" });

/** Page errors, console errors and off-origin requests (the suite is hermetic), and every request's path. */
async function guard(page: Page): Promise<{ errors: string[]; paths: string[] }> {
  const errors: string[] = [];
  const paths: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  page.context().on("request", (r: Request) => paths.push(new URL(r.url()).pathname));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url) || /^(data|blob):/.test(url)) return route.continue();
    errors.push(`external request (suite must stay hermetic): ${url}`);
    return route.abort();
  });
  return { errors, paths };
}

/** The base run: each entry module re-exports the vendored one, so its imports resolve inside the fixture. */
async function useBase(page: Page): Promise<void> {
  await page.route(ENTRIES, (route) => {
    const entry = new URL(route.request().url()).pathname.split("/").pop()!;
    return route.fulfill({
      status: 200,
      headers: { "content-type": "text/javascript", "cache-control": "no-store" },
      body: `export * from "${BASE}/${entry}";\n`,
    });
  });
}

/** Open a case and wait until it has drawn: effects and screen passes ready, the map idle, page chrome hidden. */
async function render(page: Page, c: Case): Promise<{ png: PNG; effects: { layerId: string; type: string; active: boolean }[] }> {
  await page.goto(`${c.page}?${c.query}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction((g) => (window as any)[g]?.ready, c.probe, { timeout: 60_000 });
  const effects = await page.evaluate(async (g) => {
    const s = (window as any)[g];
    await s.whenEffectsReady();
    await s.idle();
    await new Promise((r) => setTimeout(r, 300));
    // the effects page's HUD carries a live frame rate; MapLibre's controls are chrome
    document.getElementById("hud")?.style.setProperty("display", "none");
    for (const el of document.querySelectorAll<HTMLElement>(".maplibregl-control-container")) el.style.setProperty("display", "none");
    await s.idle();
    return s.effects().map((e: any) => ({ layerId: e.layerId, type: e.type, active: e.active, tiles: e.handle?.stats?.tilesDrawn ?? 0 }));
  }, c.probe);
  for (const e of effects) expect(e.tiles, `${e.type} on ${e.layerId} drew no tile`).toBeGreaterThan(0);
  const png = PNG.sync.read(await page.locator("canvas.maplibregl-canvas").first().screenshot());
  return { png, effects: effects.map(({ layerId, type, active }: any) => ({ layerId, type, active })) };
}

/** The first pixels two frames disagree on, for the failure message; both frames are attached. */
async function explain(a: PNG, b: PNG, what: string): Promise<string> {
  const out: string[] = [];
  for (let p = 0, n = 0; p < a.width * a.height && n < 20; p++) {
    const i = p * 4;
    if (a.data[i] === b.data[i] && a.data[i + 1] === b.data[i + 1] && a.data[i + 2] === b.data[i + 2]) continue;
    n++;
    out.push(`(${p % a.width}, ${Math.floor(p / a.width)}) ${[...a.data.subarray(i, i + 3)]} vs ${[...b.data.subarray(i, i + 3)]}`);
  }
  await test.info().attach(`${what}-base.png`, { body: PNG.sync.write(a), contentType: "image/png" });
  await test.info().attach(`${what}-now.png`, { body: PNG.sync.write(b), contentType: "image/png" });
  return `the base build and the working tree differ at (x, y) rgb vs rgb:\n${out.join("\n")}`;
}

test.describe("the looks and the built-in effects draw as before the effects contract (maplibre-gl 5+)", () => {
  test.skip(VENDOR_MAJOR < 5, `every effect declares absence below maplibre-gl 5 (vendor is ${VENDOR_MAJOR}): both runs draw the static map`);

  for (const c of CASES) {
    test(`${c.name}: the base build and the working tree draw the same pixels`, async ({ page }) => {
      test.setTimeout(240_000);
      const { errors, paths } = await guard(page);
      await page.emulateMedia({ reducedMotion: "reduce" });

      await useBase(page);
      const base = await render(page, c);
      const baseLoads = paths.splice(0);
      await page.unroute(ENTRIES);
      const now = await render(page, c);
      const nowLoads = paths.splice(0);

      // the base run drew with the vendored build alone, and the working tree's run never touched it
      expect(baseLoads, "the base run loaded the vendored entry").toContain(`${BASE}/register.browser.js`);
      expect(baseLoads.some((p) => p.startsWith(`${BASE}/backends/`)), "the base run loaded a vendored backend").toBe(true);
      expect(baseLoads.filter((p) => /^\/packages\/effects\/dist\/(?!(register|index)\.browser\.js$)/.test(p))).toEqual([]);
      expect(nowLoads.filter((p) => p.startsWith(`${BASE}/`))).toEqual([]);
      expect(nowLoads.some((p) => p.startsWith("/packages/effects/dist/backends/")), "the working tree's run loaded its backends").toBe(true);

      // both drew the same effects, every one active (not two static fallbacks)
      expect(base.effects.length, "effects attached").toBeGreaterThan(0);
      expect(base.effects.every((e) => e.active), JSON.stringify(base.effects)).toBe(true);
      expect(now.effects).toEqual(base.effects);

      const n = differingPixels(base.png, now.png);
      console.log(`[looks-unchanged] ${c.name}: ${n} px differ (tolerance ${TOLERANCE}) on ${ORIGIN}`);
      expect(n, n > TOLERANCE ? await explain(base.png, now.png, c.query.replace(/[^a-z0-9]+/gi, "-")) : "").toBeLessThanOrEqual(TOLERANCE);
      expect(errors, errors.join("\n")).toEqual([]);
    });
  }
});
