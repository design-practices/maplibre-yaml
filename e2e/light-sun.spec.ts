/**
 * `light.sun` (ml-3mwb U3) — browser verification, which is also the demo
 * (examples/verification/light-sun.html, examples/verification/light-azimuth.html).
 *
 * @remarks
 * Two questions only a real map answers:
 *
 * - **S6, MapLibre's azimuth convention** (light-azimuth.html, no
 *   maplibre-yaml on the page): a 40 m block lit by `light: { anchor: map,
 *   position: [1.15, A, 60] }`. Each face is read from the camera that faces
 *   it (bearing 0 sees the south face, 90 the west, 180 the north, 270 the
 *   east); the light is fixed to the map, so turning the camera never moves
 *   it. The brightest face is the compass direction the light comes from.
 *   The answer is what `sunToLightPosition` (packages/core/src/sun/light.ts)
 *   encodes, on every leg of the matrix. **Result (2026-12-24, 4.7.1,
 *   5.24.1, 6.12.0, 6.23.1, all alike):** A = 0 lights the north face, 90
 *   the east, 180 the south, 270 the west — the azimuth is the compass
 *   bearing the light comes from, as the style spec says, not `A + 180°`.
 * - **AE9's static half**: the sun document (light-sun.html, NOAA's sun for
 *   21 June 2026 15:00 New York, azimuth 245.3°) lights the block's faces in
 *   the order the sun's direction says (west, south, then north and east),
 *   and the exported style's `light` (what `mlym emit` writes) lights them
 *   identically.
 *
 * The vendor version comes from VERIFY_MAPLIBRE_DIR (another install served
 * locally, see e2e/server.mjs) or the repo's node_modules.
 */
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PNG } from "pngjs";

const MAPLIBRE_DIR = process.env.VERIFY_MAPLIBRE_DIR ?? join(process.cwd(), "node_modules/maplibre-gl");
const VENDOR_VERSION: string = JSON.parse(readFileSync(join(MAPLIBRE_DIR, "package.json"), "utf8")).version;

test.use({ viewport: { width: 800, height: 700 } });

/** The block's corners: 40 m square around [-74.011, 40.7069]. */
const WEST = -74.011237;
const EAST = -74.010763;
const SOUTH = 40.70672;
const NORTH = 40.70708;
const MID_LNG = (WEST + EAST) / 2;
const MID_LAT = (SOUTH + NORTH) / 2;

type Face = "north" | "east" | "south" | "west";
/** The camera bearing that faces each face, and the face's ground midpoint. */
const FACES: Record<Face, { bearing: number; ground: [number, number] }> = {
  south: { bearing: 0, ground: [MID_LNG, SOUTH] },
  west: { bearing: 90, ground: [WEST, MID_LAT] },
  north: { bearing: 180, ground: [MID_LNG, NORTH] },
  east: { bearing: 270, ground: [EAST, MID_LAT] },
};

/** Fail the test on any page error or off-origin request (hermeticity). */
function guard(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  void page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url) || /^(data|blob):/.test(url)) return route.continue();
    errors.push(`external request (suite must stay hermetic): ${url}`);
    return route.abort();
  });
  return errors;
}

/**
 * The page's map: `<ml-map id="map">`'s, or the raw page's `window.map` (a
 * MapLibre map, which has no `getMap`; on the `<ml-map>` page `window.map`
 * is the element itself, by its id).
 */
const MAP = `(window.map?.getMap?.() ?? window.map)`;

/** Wait until the block is drawn and the map idle. */
async function settled(page: Page): Promise<void> {
  await page.waitForFunction(
    (expr) => {
      const map = eval(expr);
      return Boolean(map?.loaded?.() && map.isStyleLoaded?.() && map.getLayer?.("block") && map.queryRenderedFeatures(undefined, { layers: ["block"] }).length > 0);
    },
    MAP,
    { timeout: 60_000 }
  );
  await page.evaluate(
    (expr) =>
      new Promise<void>((done) => {
        const map = eval(expr);
        map.once("idle", () => done());
        map.triggerRepaint();
      }),
    MAP
  );
}

/** Luminance (0–255) of each face, read from the camera that faces it. */
async function faces(page: Page): Promise<Record<Face, number>> {
  const out = {} as Record<Face, number>;
  for (const [face, { bearing, ground }] of Object.entries(FACES) as [Face, (typeof FACES)[Face]][]) {
    await page.evaluate(
      ([expr, b]) =>
        new Promise<void>((done) => {
          const map = eval(expr as string);
          map.once("idle", () => done());
          map.jumpTo({ bearing: b, center: [-74.011, 40.7069], zoom: 18, pitch: 60 });
          map.triggerRepaint();
        }),
      [MAP, bearing] as const
    );
    const [x, y] = await page.evaluate(([expr, p]) => {
      const xy = eval(expr as string).project(p);
      return [xy.x, xy.y];
    }, [MAP, ground] as const);
    const canvas = page.locator("#map canvas.maplibregl-canvas");
    const png = PNG.sync.read(await canvas.screenshot());
    const box = (await canvas.boundingBox())!;
    const scale = png.width / box.width;
    // 30 CSS px above the face's ground midpoint: on the wall (it rises ~90 px at z18, pitch 60), mean of a 5×5 patch.
    let sum = 0;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const i = (Math.round((y - 30 + dy) * scale) * png.width + Math.round((x + dx) * scale)) * 4;
        sum += 0.2126 * png.data[i]! + 0.7152 * png.data[i + 1]! + 0.0722 * png.data[i + 2]!;
      }
    }
    out[face] = sum / 25;
  }
  return out;
}

/** The faces, brightest first. */
const order = (lum: Record<Face, number>): Face[] => (Object.keys(lum) as Face[]).sort((a, b) => lum[b] - lum[a]);

/** What `mlym emit` writes for the demo document: core's own projection, from the built package. */
async function emittedLight(): Promise<Record<string, unknown>> {
  const core = (await import(pathToFileURL(join(process.cwd(), "packages/core/dist/index.js")).href)) as {
    YAMLParser: { safeParseMapBlock(text: string): { success: boolean; data?: unknown; errors: unknown[] } };
    toModel(block: unknown): unknown;
    projectStyle(model: unknown, mode: string): { style: Record<string, unknown>; warnings: unknown[] };
  };
  const parsed = core.YAMLParser.safeParseMapBlock(readFileSync(join(process.cwd(), "examples/verification/configs/light-sun.yaml"), "utf8"));
  expect(parsed.errors).toEqual([]);
  const { style, warnings } = core.projectStyle(core.toModel(parsed.data), "strict");
  expect(warnings).toEqual([]);
  return style["light"] as Record<string, unknown>;
}

test.describe(`light.sun on maplibre-gl ${VENDOR_VERSION}`, () => {
  test("AE9: the sun document lights the faces in the sun's order, and the exported light lights them identically", async ({ page }) => {
    const errors = guard(page);
    const chunks: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/chunks/")) chunks.push(new URL(r.url()).pathname.replace(/^.*\/chunks\//, ""));
    });
    await page.goto("/examples/verification/light-sun.html", { waitUntil: "domcontentloaded" });
    await settled(page);
    // The solar code is its own chunk, fetched for this document (a plain map fetches none: lazy-chunks.spec.ts).
    expect(chunks).toContain("sun.js");
    // The live map got a spec light: anchor map, NOAA's sun for 21 June 2026 15:00 New York (azimuth 245.33°, altitude 59.17°).
    const live = await page.evaluate((expr) => eval(expr).getLight(), MAP);
    expect(live.anchor).toBe("map");
    const lum = await faces(page);
    console.log(`[AE9] maplibre-gl ${VENDOR_VERSION} live sun ${JSON.stringify(live.position)}: ${JSON.stringify(lum)}`);
    // West-south-west: the west face most, the south face next, the two turned away least.
    expect(order(lum).slice(0, 2), JSON.stringify(lum)).toEqual(["west", "south"]);
    expect(lum.west - lum.south, JSON.stringify(lum)).toBeGreaterThan(8);
    expect(lum.south - Math.max(lum.north, lum.east), JSON.stringify(lum)).toBeGreaterThan(8);

    // The exported style's light (what `mlym emit` writes), set on the same map: the same light, the same faces.
    const exported = await emittedLight();
    expect(exported).toEqual(live);
    await page.evaluate(([expr, light]) => eval(expr as string).setLight(light), [MAP, exported] as const);
    expect(await faces(page)).toEqual(lum);
    expect(errors).toEqual([]);
  });

  test("the document light survives a WebGL context loss: the restored style is lit by the sun, not the stylesheet's light", async ({ page }) => {
    // maplibre-gl 5 and 6 rebuild the style on a context restore (the case the fix is for); 4.x keeps
    // its style and relights the restored extrusions differently from a fresh load, whatever light: says.
    test.skip(Number(VENDOR_VERSION.split(".")[0]) < 5, `a context restore rebuilds the style from maplibre-gl 5 (vendor is ${VENDOR_VERSION})`);
    const errors = guard(page);
    await page.goto("/examples/verification/light-sun.html", { waitUntil: "domcontentloaded" });
    await settled(page);
    const before = await page.evaluate((expr) => eval(expr).getLight(), MAP);
    await page.evaluate(
      (expr) =>
        new Promise<void>((done) => {
          const map = eval(expr);
          const lose = map.getCanvas().getContext("webgl2").getExtension("WEBGL_lose_context");
          map.once("webglcontextrestored", () => done());
          lose.loseContext();
          setTimeout(() => lose.restoreContext(), 300);
        }),
      MAP
    );
    await settled(page);
    expect(await page.evaluate((expr) => eval(expr).getLight(), MAP)).toEqual(before);
    expect(order(await faces(page)).slice(0, 2)).toEqual(["west", "south"]);
    expect(errors).toEqual([]);
  });

  test("a new style is lit by the document's light again, over a light the page set before it", async ({ page }) => {
    const errors = guard(page);
    await page.goto("/examples/verification/light-sun.html", { waitUntil: "domcontentloaded" });
    await settled(page);
    const doc = await page.evaluate((expr) => eval(expr).getLight(), MAP);
    // The page relights the map from the east, then swaps in a style that carries no light (a basemap switch).
    const after = await page.evaluate(
      (expr) =>
        new Promise<unknown>((done) => {
          const map = eval(expr);
          map.setLight({ anchor: "map", position: [1.15, 90, 60] });
          const style = map.getStyle();
          delete style.light;
          map.once("idle", () => done(map.getLight()));
          map.setStyle(style, { diff: false });
        }),
      MAP
    );
    expect(after).toEqual(doc);
    await settled(page);
    expect(order(await faces(page)).slice(0, 2)).toEqual(["west", "south"]);
    expect(errors).toEqual([]);
  });
});

test.describe(`light azimuth on maplibre-gl ${VENDOR_VERSION}`, () => {
  for (const [azimuth, from] of [[0, "north"], [90, "east"], [180, "south"], [270, "west"]] as const) {
    test(`S6: light.position [1.15, ${azimuth}, 60] (anchor map) lights the ${from} face brightest`, async ({ page }) => {
      const errors = guard(page);
      await page.goto(`/examples/verification/light-azimuth.html?a=${azimuth}`, { waitUntil: "domcontentloaded" });
      await settled(page);
      const lum = await faces(page);
      console.log(`[S6] maplibre-gl ${VENDOR_VERSION} a=${azimuth}: ${JSON.stringify(lum)}`);
      expect(order(lum)[0], JSON.stringify(lum)).toBe(from);
      expect(errors).toEqual([]);
    });
  }
});

/** The hours of examples/verification/configs/light-sun-time.yaml, in order. */
const HOURS = ["06:00", "07:00", "08:00", "09:00", "10:00", "11:00", "12:00", "13:00", "14:00", "15:00", "16:00", "17:00", "18:00", "19:00", "20:00"];

/** The live light's azimuth. */
const azimuth = (page: Page, expr = MAP) => page.evaluate((e) => eval(e).getLight().position[1] as number, expr);

test.describe(`light.sun follows a time parameter on maplibre-gl ${VENDOR_VERSION} (ml-3mwb U6)`, () => {
  test("AE2: each playback step is one state write that moves the lit face, with no document update", async ({ page }) => {
    const errors = guard(page);
    await page.goto("/examples/verification/light-sun-time.html", { waitUntil: "domcontentloaded" });
    await settled(page);
    // 09:00, the state default: the sun due east (NOAA 90.2°), the east face lit.
    expect(Math.abs((await azimuth(page)) - 90.18)).toBeLessThanOrEqual(0.5);
    const morning = await faces(page);
    console.log(`[AE2] maplibre-gl ${VENDOR_VERSION} 09:00: ${JSON.stringify(morning)}`);
    expect(order(morning)[0], JSON.stringify(morning)).toBe("east");

    // Count what a step does: state:change events, document updates, setLight calls.
    await page.evaluate(() => {
      const el = document.getElementById("map") as any;
      const w = window as any;
      w.__steps = { changes: [] as string[][], updates: 0, lights: [] as unknown[] };
      el.addEventListener("ml-map:state-change", (e: CustomEvent<{ changed: string[] }>) => w.__steps.changes.push(e.detail.changed));
      el.addEventListener("ml-map:update-applied", () => w.__steps.updates++);
      const map = el.getMap();
      const setLight = map.setLight.bind(map);
      map.setLight = (light: unknown, ...rest: unknown[]) => {
        w.__steps.lights.push(light);
        return setLight(light, ...rest);
      };
    });
    const forward = page.locator(".ml-map-playback").getByRole("button", { name: "Step forward" });
    const hour = () => page.evaluate(() => (document.getElementById("map") as any).getState().hour);
    // 09:00 → 17:00, eight steps.
    for (let i = 4; i <= 11; i++) {
      await forward.click();
      await expect.poll(hour).toBe(HOURS[i]);
      await expect.poll(() => page.evaluate(() => (window as any).__steps.lights.length)).toBe(i - 3);
    }
    const steps = await page.evaluate(() => (window as any).__steps);
    // One state write per step, each naming the key; one setLight per step, each a new sun; no document diff.
    expect(steps.changes).toEqual(Array.from({ length: 8 }, () => ["hour"]));
    expect(steps.updates).toBe(0);
    const azimuths = steps.lights.map((l: { position: number[] }) => l.position[1]);
    expect(new Set(azimuths).size).toBe(8);
    // The document keeps its template: the hour is state, not an edit.
    const doc = await page.evaluate(() => JSON.stringify((document.getElementById("map") as any).getDocument()));
    expect(doc).toContain('"time":"{hour}"');

    // 17:00: the sun due west (270.5°), the west face lit.
    expect(Math.abs((await azimuth(page)) - 270.5)).toBeLessThanOrEqual(0.5);
    const evening = await faces(page);
    console.log(`[AE2] maplibre-gl ${VENDOR_VERSION} 17:00: ${JSON.stringify(evening)}`);
    expect(order(evening)[0], JSON.stringify(evening)).toBe("west");
    expect(evening.west - evening.east, JSON.stringify(evening)).toBeGreaterThan(8);
    expect(errors).toEqual([]);
  });

  test("AE7: a story chapter's setGlobalStateProperty sets the hour: the map relights and the panel follows", async ({ page }) => {
    const errors = guard(page);
    await page.goto("/examples/verification/light-sun-story.html", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => typeof (document.querySelector("ml-scrollytelling") as any)?.mapReady === "function");
    await page.evaluate(() => (document.querySelector("ml-scrollytelling") as any).mapReady().then(() => null));
    const STORY = `document.querySelector("ml-scrollytelling").getMap()`;
    await page.waitForFunction((e) => Boolean(eval(e)?.getLight?.()?.position), STORY);
    const story = () => page.evaluate(() => (document.querySelector("ml-scrollytelling") as any).querySelector("ml-map").getState().hour);
    const active = () => page.evaluate(() => (document.querySelector("ml-scrollytelling") as HTMLElement).dataset.activeChapter ?? null);
    const scrollTo = async (id: string) => {
      for (let i = 0; i < 80; i++) {
        const d = await page.evaluate((chapterId) => {
          const s = document.querySelector(`.scrolly-chapter[data-chapter-id="${chapterId}"]`)!;
          const c = (s.querySelector(".chapter-content") ?? s).getBoundingClientRect();
          return c.top + c.height / 2 - innerHeight / 2;
        }, id);
        if (Math.abs(d) < 40) break;
        await page.evaluate((y) => scrollBy(0, y), Math.max(-400, Math.min(400, d)));
        await page.waitForTimeout(60);
      }
      await expect.poll(active, { message: `chapter ${id} active` }).toBe(id);
    };
    const panel = page.locator(".ml-map-params select");
    await scrollTo("morning");
    expect(await story()).toBe("09:00");
    expect(Math.abs((await azimuth(page, STORY)) - 90.18)).toBeLessThanOrEqual(0.5);
    await scrollTo("evening");
    await expect.poll(story).toBe("17:00");
    await expect.poll(async () => Math.abs((await azimuth(page, STORY)) - 270.5) <= 0.5).toBe(true);
    await expect(panel.locator("option:checked")).toHaveText("17:00");
    // Leaving the chapter runs its exit action: back to the morning sun.
    await scrollTo("after");
    await expect.poll(story).toBe("09:00");
    await expect.poll(async () => Math.abs((await azimuth(page, STORY)) - 90.18) <= 0.5).toBe(true);
    await expect(panel.locator("option:checked")).toHaveText("09:00");
    expect(errors).toEqual([]);
  });
});
