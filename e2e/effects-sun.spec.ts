/**
 * `i.sun`, `i.lit` and the animation policy (ml-3mwb U4) — browser
 * verification, which is also the demo
 * (examples/verification/effects/index.html?doc=sun, ?doc=pulse).
 *
 * @remarks
 * What only a real map proves:
 *
 * - **R3, `i.sun` from the live light.** The `lit-probe` effect paints each
 *   face of a 40 m block with its `i.lit` as grey. Each face is read from
 *   the camera that faces it (light-sun.spec.ts's method). Under the
 *   document's `light.sun` the faces carry exactly `max(dot(n, sun), 0)` for
 *   NOAA's sun, ordered as MapLibre orders the static layer's faces (AE9);
 *   a `map.setLight` moves the lit face to the light's azimuth; a viewport
 *   light turns with the camera; a light MapLibre rejects changes nothing.
 * - **R3 back-compat.** tonal-hatch and blueprint don't read `i.sun`: their
 *   pixels are identical under any light.
 * - **R19 / AE6, the animation policy** (`pulse`, an animated effect): it
 *   repaints while visible; a hidden tab or a map scrolled off screen
 *   schedules no frame for 2 s; under reduced motion `i.time` freezes and two
 *   screenshots 1 s apart are identical; each resumes without a jump.
 *
 * Needs maplibre-gl 5 (the extrusions backend's floor); effects.spec.ts
 * test 8 covers the v4 posture.
 */
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { callers, countRepaints, counts, settle } from "./repaints";

const MAPLIBRE_DIR = process.env.VERIFY_MAPLIBRE_DIR ?? join(process.cwd(), "node_modules/maplibre-gl");
const VENDOR_VERSION: string = JSON.parse(readFileSync(join(MAPLIBRE_DIR, "package.json"), "utf8")).version;
const V5 = Number(VENDOR_VERSION.split(".")[0]) >= 5;
const PAGE = "/examples/verification/effects/index.html";

test.use({ viewport: { width: 800, height: 700 } });
test.describe.configure({ mode: "serial" });

/** Fail the test on any page error or off-origin request (hermeticity). */
async function guard(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url) || /^(data|blob):/.test(url)) return route.continue();
    errors.push(`external request (suite must stay hermetic): ${url}`);
    return route.abort();
  });
  return errors;
}

async function open(page: Page, query: string): Promise<void> {
  await page.goto(`${PAGE}?${query}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (window as any).__fx?.ready, undefined, { timeout: 60_000 });
  await page.evaluate(async () => {
    const s = (window as any).__fx;
    await s.whenEffectsReady();
    await s.idle();
    await new Promise((r) => setTimeout(r, 300));
    // The HUD's fps counter overlays the canvas and changes every second: out of the screenshots.
    document.getElementById("hud")?.style.setProperty("display", "none");
  });
}

async function shot(page: Page): Promise<PNG> {
  return PNG.sync.read(await page.locator("canvas.maplibregl-canvas").screenshot());
}

/** Pixels whose RGB differs at all. */
function changedPixels(a: PNG, b: PNG): number {
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (a.data[i] !== b.data[i] || a.data[i + 1] !== b.data[i + 1] || a.data[i + 2] !== b.data[i + 2]) n++;
  }
  return n;
}

/** Set the map's light and wait out MapLibre's 300 ms light transition. */
async function setLight(page: Page, light: Record<string, unknown>): Promise<void> {
  await page.evaluate(async (l) => {
    const s = (window as any).__fx;
    s.map.setLight(l);
    await new Promise((r) => setTimeout(r, 400));
    await s.idle();
  }, light);
}

const debug = (page: Page, what: "sun" | "animation") =>
  page.evaluate((w) => (window as any).__fx.effects()[0].handle.debug[w](), what);

// --------------------------------------------------------------- the block

/** The block's corners: 40 m square around [-74.011, 40.7069] (light-sun.spec.ts's block). */
const WEST = -74.011237;
const EAST = -74.010763;
const SOUTH = 40.70672;
const NORTH = 40.70708;
const MID_LNG = (WEST + EAST) / 2;
const MID_LAT = (SOUTH + NORTH) / 2;

type Face = "north" | "east" | "south" | "west";
/** The camera bearing that faces each face, its ground midpoint and its outward normal (east, north). */
const FACES: Record<Face, { bearing: number; ground: [number, number]; normal: [number, number] }> = {
  south: { bearing: 0, ground: [MID_LNG, SOUTH], normal: [0, -1] },
  west: { bearing: 90, ground: [WEST, MID_LAT], normal: [-1, 0] },
  north: { bearing: 180, ground: [MID_LNG, NORTH], normal: [0, 1] },
  east: { bearing: 270, ground: [EAST, MID_LAT], normal: [1, 0] },
};

/** Luminance (0–255) of each face, read from the camera that faces it. */
async function faces(page: Page): Promise<Record<Face, number>> {
  const out = {} as Record<Face, number>;
  for (const [face, { bearing, ground }] of Object.entries(FACES) as [Face, (typeof FACES)[Face]][]) {
    await page.evaluate(
      (b) =>
        new Promise<void>((done) => {
          const map = (window as any).__fx.map;
          map.once("idle", () => done());
          map.jumpTo({ bearing: b, center: [-74.011, 40.7069], zoom: 18, pitch: 60 });
          map.triggerRepaint();
        }),
      bearing
    );
    const [x, y] = await page.evaluate((p) => {
      const xy = (window as any).__fx.map.project(p);
      return [xy.x, xy.y];
    }, ground);
    const canvas = page.locator("canvas.maplibregl-canvas");
    const png = PNG.sync.read(await canvas.screenshot());
    const box = (await canvas.boundingBox())!;
    const scale = png.width / box.width;
    // 30 CSS px above the face's ground midpoint: on the wall; mean of a 5×5 patch.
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

const order = (lum: Record<Face, number>): Face[] => (Object.keys(lum) as Face[]).sort((a, b) => lum[b] - lum[a]);

/** The unit vector toward a light at `position` (compass azimuth, polar from up): east, north, up. */
function toward([, azimuth, polar]: number[]): [number, number, number] {
  const a = (azimuth! * Math.PI) / 180, p = (polar! * Math.PI) / 180;
  return [Math.sin(p) * Math.sin(a), Math.sin(p) * Math.cos(a), Math.cos(p)];
}

/** What lit-probe should paint on each face: 255 · max(dot(n, sun), 0). */
function expectedFaces(sun: [number, number, number]): Record<Face, number> {
  const out = {} as Record<Face, number>;
  for (const [face, { normal }] of Object.entries(FACES) as [Face, (typeof FACES)[Face]][]) {
    out[face] = 255 * Math.max(normal[0] * sun[0] + normal[1] * sun[1], 0);
  }
  return out;
}

function expectFaces(lum: Record<Face, number>, want: Record<Face, number>, label: string): void {
  for (const face of Object.keys(want) as Face[]) {
    expect(Math.abs(lum[face] - want[face]), `${label} ${face}: ${JSON.stringify(lum)} vs ${JSON.stringify(want)}`).toBeLessThanOrEqual(4);
  }
}

function expectVector(got: number[], want: number[], label: string): void {
  got.forEach((v, i) => expect(Math.abs(v - want[i]!), `${label}: ${JSON.stringify(got)} vs ${JSON.stringify(want)}`).toBeLessThan(1e-5));
}

test.describe(`i.sun and i.lit on maplibre-gl ${VENDOR_VERSION}`, () => {
  test.skip(!V5, `the extrusions backend needs maplibre-gl 5 (vendor is ${VENDOR_VERSION})`);

  test("R3/AE9: i.lit paints each face by the document's light.sun, in the order MapLibre lights the static layer", async ({ page }) => {
    const errors = await guard(page);
    await open(page, "doc=sun");
    const live = await page.evaluate(() => (window as any).__fx.map.getLight());
    expect(live.anchor).toBe("map");
    const sun = toward(live.position);
    expectVector(await debug(page, "sun"), sun, "i.sun");
    const lit = await faces(page);
    console.log(`[i.lit] maplibre-gl ${VENDOR_VERSION} light ${JSON.stringify(live.position)}: ${JSON.stringify(lit)}`);
    expectFaces(lit, expectedFaces(sun), "light.sun");
    expect(order(lit).slice(0, 2)).toEqual(["west", "south"]);

    // The static layer (no effects package), lit by MapLibre from the same light: the same order (AE9).
    await open(page, "doc=sun&fx=0");
    const statik = await faces(page);
    console.log(`[AE9] static: ${JSON.stringify(statik)}`);
    expect(order(statik).slice(0, 2)).toEqual(order(lit).slice(0, 2));
    expect(statik.west - statik.south).toBeGreaterThan(8);
    expect(statik.south - Math.max(statik.north, statik.east)).toBeGreaterThan(8);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("R3: i.sun follows map.setLight — the lit face moves with the light's azimuth", async ({ page }) => {
    const errors = await guard(page);
    await open(page, "doc=sun");
    for (const [azimuth, from] of [[0, "north"], [90, "east"], [180, "south"], [270, "west"]] as const) {
      const position = [1.15, azimuth, 60];
      await setLight(page, { anchor: "map", position });
      expectVector(await debug(page, "sun"), toward(position), `A=${azimuth}`);
      const lit = await faces(page);
      console.log(`[i.sun] A=${azimuth}: ${JSON.stringify(lit)}`);
      expect(order(lit)[0]).toBe(from);
      expectFaces(lit, expectedFaces(toward(position)), `A=${azimuth}`);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("R3: a viewport light turns with the bearing; a light MapLibre rejects leaves i.sun as it was", async ({ page }) => {
    const errors = await guard(page);
    await open(page, "doc=sun");
    // anchor viewport, azimuth 180: the light comes from behind the camera, so whichever face the camera faces is lit.
    await setLight(page, { anchor: "viewport", position: [1.15, 180, 60] });
    const lit = await faces(page);
    console.log(`[i.sun] viewport A=180: ${JSON.stringify(lit)}`);
    for (const face of Object.keys(lit) as Face[]) expect(Math.abs(lit[face] - 255 * Math.sin(Math.PI / 3)), JSON.stringify(lit)).toBeLessThanOrEqual(4);
    // The last camera of faces() is bearing 270: compass 180 + 270 = 90, east.
    expectVector(await debug(page, "sun"), toward([1.15, 90, 60]), "viewport @ 270");

    await setLight(page, { anchor: "map", position: [1.15, 90, 60] });
    const before = await debug(page, "sun");
    const rejected = await page.evaluate(async () => {
      const s = (window as any).__fx;
      s.map.setLight({ anchor: "map", position: [1.15, "east", 60] });
      await new Promise((r) => setTimeout(r, 400));
      await s.idle();
      return s.map.getLight();
    });
    // MapLibre validates and refuses it (logging its validation error): the light is unchanged, and so is i.sun.
    const refusal = /position\[1\]: number expected/;
    expect(errors.some((e) => refusal.test(e)), errors.join("\n")).toBe(true);
    expect(rejected.position).toEqual([1.15, 90, 60]);
    expect(await debug(page, "sun")).toEqual(before);
    const others = errors.filter((e) => !refusal.test(e));
    expect(others, others.join("\n")).toEqual([]);
  });

  for (const doc of ["crosshatch", "blueprint"]) {
    test(`R3 back-compat: ${doc}'s effect doesn't read i.sun — its pixels are identical under any light`, async ({ page }) => {
      const errors = await guard(page);
      await page.setViewportSize({ width: 1000, height: 700 });
      await open(page, `doc=${doc}`);
      const before = await shot(page);
      await setLight(page, { anchor: "map", position: [1.15, 45, 80], intensity: 1, color: "#ff0000" });
      await page.evaluate(() => new Promise((r) => setTimeout(r, 300)));
      const after = await shot(page);
      expect(changedPixels(before, after)).toBe(0);
      expect(errors, errors.join("\n")).toEqual([]);
    });
  }
});

// --------------------------------------------------------------- R19 / AE6

/**
 * Counters over `ms` (the demo page instruments triggerRepaint and
 * requestAnimationFrame): the policy is asserted on `effects`, the calls the
 * effects package made; MapLibre's own are logged (e2e/repaints.ts).
 */
const countFor = countRepaints;

test.describe(`the animation policy on maplibre-gl ${VENDOR_VERSION} (R19, AE6)`, () => {
  test.skip(!V5, `the extrusions backend needs maplibre-gl 5 (vendor is ${VENDOR_VERSION})`);

  test("visible: an animated effect repaints; a hidden tab schedules no frame for 2 s and resumes without a jump", async ({ page }) => {
    const errors = await guard(page);
    await open(page, "doc=pulse");
    const running = await countFor(page, 1000);
    console.log(`[R19] visible 1 s: ${counts(running)}`);
    expect(running.effects).toBeGreaterThan(3);
    expect((await debug(page, "animation")).running).toBe(true);

    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.evaluate(() => new Promise((r) => setTimeout(r, 200)));
    await settle(page);
    const t0 = (await debug(page, "animation")).time as number;
    const hidden = await countFor(page, 2000);
    console.log(`[R19] hidden 2 s: ${counts(hidden)}`);
    expect(hidden.effects, callers(hidden)).toBe(0);
    expect(hidden.raf).toBeLessThanOrEqual(2);
    const held = await debug(page, "animation");
    expect(held).toMatchObject({ running: false, hidden: true });
    expect(held.time).toBe(t0);

    await page.evaluate(() => {
      delete (document as any).hidden;
      delete (document as any).visibilityState;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    const resumed = await countFor(page, 1000);
    expect(resumed.effects).toBeGreaterThan(3);
    const after = (await debug(page, "animation")).time as number;
    // ~1 s of animation since t0, not the 2.2 s the tab was hidden on top.
    expect(after - t0).toBeGreaterThan(0.2);
    expect(after - t0).toBeLessThan(1.6);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("off screen: a map scrolled out of view schedules no frame; back in view it resumes", async ({ page }) => {
    const errors = await guard(page);
    await open(page, "doc=pulse");
    await page.evaluate(() => {
      (window as any).__fx.el.style.transform = "translateY(250vh)";
    });
    await page.evaluate(() => new Promise((r) => setTimeout(r, 400)));
    await settle(page);
    const off = await countFor(page, 2000);
    console.log(`[R19] off screen 2 s: ${counts(off)}`);
    expect(off.effects, callers(off)).toBe(0);
    expect(off.raf).toBeLessThanOrEqual(2);
    expect(await debug(page, "animation")).toMatchObject({ running: false, offscreen: true });

    await page.evaluate(() => {
      (window as any).__fx.el.style.transform = "";
    });
    await page.evaluate(() => new Promise((r) => setTimeout(r, 400)));
    const back = await countFor(page, 1000);
    expect(back.effects).toBeGreaterThan(3);
    expect(await debug(page, "animation")).toMatchObject({ running: true, offscreen: false });
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("reduced motion: i.time freezes, two screenshots 1 s apart are identical, and the preference change applies on the next frame", async ({ page }) => {
    const errors = await guard(page);
    await open(page, "doc=pulse");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.evaluate(() => new Promise((r) => setTimeout(r, 400)));
    const frozen = await debug(page, "animation");
    expect(frozen).toMatchObject({ running: false, reducedMotion: true });
    await settle(page);
    const a = await shot(page);
    const still = await countFor(page, 1000);
    const b = await shot(page);
    console.log(`[R19] reduced motion 1 s: ${counts(still)}`);
    expect(still.effects, callers(still)).toBe(0);
    expect(changedPixels(a, b)).toBe(0);
    // A frame MapLibre draws anyway (a pan) draws the effect at the frozen time.
    await page.evaluate(async () => {
      const s = (window as any).__fx;
      s.map.panBy([0, 0], { duration: 0 });
      s.map.triggerRepaint();
      await s.idle();
    });
    expect((await debug(page, "animation")).time).toBe(frozen.time);

    await page.emulateMedia({ reducedMotion: "no-preference" });
    const resumed = await countFor(page, 1000);
    expect(resumed.effects).toBeGreaterThan(3);
    expect((await debug(page, "animation")).time).toBeGreaterThan(frozen.time);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("reduced motion from the first frame: a still frame at i.time 0", async ({ page }) => {
    const errors = await guard(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "doc=pulse");
    await settle(page);
    const a = await shot(page);
    const still = await countFor(page, 1000);
    const b = await shot(page);
    expect(still.effects, callers(still)).toBe(0);
    expect(changedPixels(a, b)).toBe(0);
    expect(await debug(page, "animation")).toMatchObject({ running: false, reducedMotion: true, time: 0 });
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
