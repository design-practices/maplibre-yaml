/**
 * The null.earth page (examples/verification/null-earth) — the demo of flow
 * and field layers and the time dimension, which is also their browser
 * verification (ml-nb1.3, ml-nb1.4 U9).
 *
 * @remarks
 * The map is `null-earth.yaml`, all of it: two `type: grid` sources whose
 * URLs carry `{time}`, a `field` layer, a `flow` layer, a `type: time`
 * parameter and `controls.playback`. The page's JavaScript is the readout
 * and the colour bar only (R19). Hermetic: GFS frames, Natural Earth
 * coastlines and maplibre-gl are served by e2e/server.mjs; any off-origin
 * request, page error or console error fails the test. What only a real map
 * proves:
 *
 *  1. the page is the document: a globe, the field and flow layers as custom
 *     layers in document order (ocean < temp-field < coastline < wind-flow),
 *     the playback control (bottom-left) and the panel (top-left), each
 *     where the document keys it, with one control for the forecast hour
 *     on the page (playback's); the page source has no layer, frame-stepping
 *     or engine code;
 *  2. the particles move, and the overlay paints (each measured with the
 *     other hidden, so the animated layer can't flake the overlay's diff);
 *  3. AE1: looking at the north pole on the globe, the cap above 85° is
 *     coloured by the field;
 *  4. the field draws in the middle of the globe-to-mercator transition and
 *     in Mercator;
 *  5. a two-second main-thread stall (a frame gap) doesn't break the flow
 *     layer: it keeps moving, without errors;
 *  6. AE4: one `setState({ time })` retargets both sources from the template
 *     (one `state:change`, the document keeps `{time}`), the old fields
 *     answer until `source-loaded`, then both swap and both layers draw the
 *     new frame;
 *  7. AE2: a step that lands while the previous step's frame is still
 *     loading keeps the old field until the newest frame arrives; the
 *     intermediate frame, arriving first, never shows;
 *  8. the playback control: named buttons, a menu of the values by label
 *     that jumps (pausing), Play advances and loops;
 *  9. the readout reads core's fields (plausible values, number vs vector,
 *     the date-line wrap).
 *
 * The flow and field layers need maplibre-gl ≥ 5; on a 4.x leg this file is
 * skipped and e2e/flow-field-absence.spec.ts proves the declared absence.
 */
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ORIGIN,
  PAGE,
  VENDOR_MAJOR,
  guard,
  editDocument,
  flowCount,
  waitReady,
  waitLayers,
  shot,
  diffPixels,
  setVisible,
  keep,
  waitIdle,
  waitFrame,
} from "./null-earth-page";

test.use({ viewport: { width: 1000, height: 700 } });
test.describe.configure({ mode: "serial" });
test.skip(VENDOR_MAJOR < 5, "flow and field layers need maplibre-gl >= 5 (the 4.x leg runs flow-field-absence.spec.ts)");

/**
 * Particles under SwiftShader: software GL pays per particle, so the spec
 * runs a fifth of the document's count. Nothing asserted depends on it.
 */
const SPEC_COUNT = 600;

async function open(page: Page, edits: Array<[string | RegExp, string]> = []): Promise<string[]> {
  const errors = await guard(page);
  await editDocument(page, [flowCount(SPEC_COUNT), ...edits]);
  await page.goto(`${ORIGIN}${PAGE}`);
  await waitReady(page);
  await waitLayers(page);
  return errors;
}

/** Freeze the camera at `center`/`zoom` and wait until a frame at it is drawn. */
async function jump(page: Page, center: [number, number], zoom: number): Promise<void> {
  await page.evaluate(([c, z]) => (window as any).__nullEarth.map.jumpTo({ center: c, zoom: z, bearing: 0, pitch: 0 }), [center, zoom] as const);
  await waitFrame(page);
}

test("1 the page is the document: globe, field and flow layers in order, playback and panel, no page layer code", async ({ page }, info) => {
  const errors = await open(page);
  const s = await page.evaluate(() => {
    const { map } = (window as any).__nullEarth;
    return {
      projection: map.getProjection()?.type,
      order: map.getLayersOrder() as string[],
      flowType: map.getLayer("wind-flow")?.type,
      fieldType: map.getLayer("temp-field")?.type,
    };
  });
  expect(s.projection).toBe("globe");
  expect(s.flowType).toBe("custom");
  expect(s.fieldType).toBe("custom");
  const i = (id: string) => s.order.indexOf(id);
  expect(i("ocean")).toBeGreaterThanOrEqual(0);
  expect(i("temp-field")).toBeGreaterThan(i("ocean"));
  expect(i("coastline")).toBeGreaterThan(i("temp-field"));
  expect(i("wind-flow")).toBeGreaterThan(i("coastline"));
  // The chrome the document declares, each in the corner it keys: the
  // playback control bottom-left and the panel (a checkbox per labelled
  // layer) top-left.
  await expect(page.locator(".ml-map-playback")).toBeVisible();
  await expect(page.locator(".ml-map-chrome-bottom-left > .ml-map-playback")).toHaveCount(1);
  const panel = page.locator(".ml-map-chrome-top-left .ml-map-params");
  await expect(panel).toHaveCount(1);
  await expect(panel.getByRole("checkbox", { name: "Wind" })).toBeChecked();
  await expect(panel.getByRole("checkbox", { name: "Temperature" })).toBeChecked();
  // No duplicated UI: the forecast hour has one control on the whole page,
  // playback's jump menu; the panel holds no select at all.
  await expect(panel.locator("select")).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Forecast hour" })).toHaveCount(0);
  const hourMenus = await page.evaluate(() =>
    [...document.querySelectorAll("select")].filter((s) => [...s.options].some((o) => o.textContent === "14 Nov 03:00Z (+3 h)")).length
  );
  expect(hourMenus).toBe(1);
  // The occupied corners never overlap (the readout, page chrome in the bottom-left slot, stacks above playback).
  const boxes = await page.evaluate(() =>
    [".ml-map-chrome-top-left", ".ml-map-chrome-bottom-left", ".maplibregl-ctrl-top-right", ".maplibregl-ctrl-bottom-right"].map((q) => {
      const r = document.querySelector(q)!.getBoundingClientRect();
      return { q, l: r.left, t: r.top, r: r.right, b: r.bottom };
    })
  );
  const [tl, bl, tr, br] = boxes;
  for (const [a, b] of [[tl, bl], [tl, tr], [bl, br], [tr, br]] as const) {
    const overlap = a!.l < b!.r && b!.l < a!.r && a!.t < b!.b && b!.t < a!.b;
    expect(overlap, `${a!.q} overlaps ${b!.q}`).toBe(false);
  }
  // R19: nothing in the page draws, steps or decodes — the import map is
  // maplibre-gl alone, the only script loaded is core's register script, and
  // the one inline module (readout, colour bar) adds no layer or source,
  // writes no document, state or tiles, and runs no frame loop or WebGL.
  const html = readFileSync(join(process.cwd(), "examples/verification/null-earth/index.html"), "utf8");
  const script = html.replace(/<!--[\s\S]*?-->/g, "");
  const importMaps = [...script.matchAll(/<script\s+type="importmap">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]!));
  expect(importMaps).toEqual([{ imports: { "maplibre-gl": "/vendor/maplibre-gl.esm.js" } }]);
  const tags = [...script.matchAll(/<script\b([^>]*)>/g)].map((m) => m[1]!.trim());
  expect(tags.filter((a) => /\bsrc=/.test(a))).toEqual(['type="module" src="/packages/core/register.js"']);
  expect(tags.filter((a) => !/\bsrc=/.test(a) && a !== 'type="importmap"')).toEqual(['type="module"']);
  for (const forbidden of [
    /addLayer\(/,
    /addSource\(/,
    /\.update\(/,
    /setState\(/,
    /setUrl\(/,
    /setTiles\(/,
    /updateImage\(/,
    /setGlobalStateProperty/,
    /triggerRepaint/,
    /requestAnimationFrame/,
    /getContext\(\s*["']webgl/,
    /render\(gl/,
    /deltares|exif|\/vendor\/dsv/i,
  ]) {
    expect(script, `index.html must not contain ${forbidden}`).not.toMatch(forbidden);
  }
  await keep(info, "null-earth-globe.png", await shot(page));
  expect(errors).toEqual([]);
});

test("2 the particles move and the overlay paints", async ({ page }) => {
  const errors = await open(page);
  // Particles alone: the overlay hidden, two captures a moment apart.
  await setVisible(page, "temp-field", false);
  await waitFrame(page);
  const a = await shot(page);
  await page.waitForTimeout(700);
  const b = await shot(page);
  const moved = diffPixels(a, b);
  console.log(`[null-earth] particle pixels changed between captures: ${moved}`);
  expect(moved).toBeGreaterThan(300);
  // The overlay alone: the particles hidden (so nothing animates), the
  // overlay on and off.
  await setVisible(page, "wind-flow", false);
  await setVisible(page, "temp-field", true);
  await waitIdle(page);
  const on = await shot(page);
  await page.getByRole("checkbox", { name: "Temperature" }).uncheck();
  await waitIdle(page);
  const off = await shot(page);
  const painted = diffPixels(on, off);
  console.log(`[null-earth] overlay pixels: ${painted}`);
  expect(painted).toBeGreaterThan(20_000);
  expect(errors).toEqual([]);
});

/** Pixels of `points` (lng/lat) that differ between the field shown and hidden, the particles hidden throughout. */
async function fieldPaints(page: Page, points: Array<[number, number]>): Promise<{ coloured: number; of: number; total: number }> {
  await setVisible(page, "wind-flow", false);
  await setVisible(page, "temp-field", true);
  await waitIdle(page);
  const on = await shot(page);
  await setVisible(page, "temp-field", false);
  await waitIdle(page);
  const off = await shot(page);
  await setVisible(page, "temp-field", true);
  const px = await page.evaluate((pts) => {
    const { map } = (window as any).__nullEarth;
    const dpr = window.devicePixelRatio;
    return pts.map((p) => {
      const { x, y } = map.project(p);
      return [Math.round(x * dpr), Math.round(y * dpr)];
    });
  }, points);
  const { PNG } = await import("pngjs");
  const a = PNG.sync.read(on);
  const b = PNG.sync.read(off);
  let coloured = 0;
  let of = 0;
  for (const [x, y] of px) {
    if (x! < 0 || y! < 0 || x! >= a.width || y! >= a.height) continue;
    of++;
    const i = (y! * a.width + x!) * 4;
    if (Math.abs(a.data[i]! - b.data[i]!) + Math.abs(a.data[i + 1]! - b.data[i + 1]!) + Math.abs(a.data[i + 2]! - b.data[i + 2]!) > 12) coloured++;
  }
  expect(of, "probes in view").toBeGreaterThan(points.length / 2);
  return { coloured, of, total: diffPixels(on, off) };
}

test("3 AE1: on the globe, looking at the north pole, the cap above 85° is coloured", async ({ page }, info) => {
  const errors = await open(page);
  await jump(page, [0, 80], 1.3);
  const cap: Array<[number, number]> = [];
  for (let lng = -180; lng < 180; lng += 30) for (const lat of [86, 88, 89.5]) cap.push([lng, lat]);
  cap.push([0, 90]);
  const r = await fieldPaints(page, cap);
  console.log(`[null-earth] AE1 pole cap: ${r.coloured}/${r.of} probes coloured, ${r.total} px in all`);
  expect(r.coloured).toBeGreaterThanOrEqual(Math.ceil(r.of * 0.9));
  await keep(info, "null-earth-pole.png", await shot(page));
  expect(errors).toEqual([]);
});

test("4 the field draws in the middle of the globe-to-mercator transition and in Mercator", async ({ page }, info) => {
  const errors = await open(page);
  const probes: Array<[number, number]> = [];
  for (let lng = -60; lng <= 0; lng += 10) for (let lat = -10; lat <= 50; lat += 10) probes.push([lng, lat]);
  // Halfway: the globe eases into Mercator between zoom 2 and 4 here (the
  // `globe` default does it between 10 and 12), drawn at zoom 3. On 5.x the
  // transition pops instead of easing (MapLibre #8169), so this is the
  // globe or Mercator there; either must draw.
  await page.evaluate(() =>
    (window as any).__nullEarth.map.setProjection({ type: ["interpolate", ["linear"], ["zoom"], 2, "vertical-perspective", 4, "mercator"] })
  );
  await jump(page, [-30, 20], 3);
  const mid = await fieldPaints(page, probes);
  console.log(`[null-earth] mid-transition: ${mid.coloured}/${mid.of} probes, ${mid.total} px`);
  expect(mid.coloured).toBeGreaterThanOrEqual(Math.ceil(mid.of * 0.8));
  await keep(info, "null-earth-transition.png", await shot(page));
  await page.evaluate(() => (window as any).__nullEarth.map.setProjection({ type: "mercator" }));
  await jump(page, [-30, 20], 1.6);
  const merc = await fieldPaints(page, probes);
  console.log(`[null-earth] mercator: ${merc.coloured}/${merc.of} probes, ${merc.total} px`);
  expect(merc.coloured).toBeGreaterThanOrEqual(Math.ceil(merc.of * 0.8));
  await setVisible(page, "wind-flow", true);
  await page.waitForTimeout(1200);
  await keep(info, "null-earth-mercator.png", await shot(page));
  expect(errors).toEqual([]);
});

test("5 a two-second frame gap doesn't break the flow layer", async ({ page }) => {
  const errors = await open(page);
  await setVisible(page, "temp-field", false);
  // Block the main thread for 2 s: no frame is drawn, then the next one
  // sees a 2 s gap (a background tab, a GC pause, a slow decode).
  await page.evaluate(() => {
    const until = performance.now() + 2000;
    while (performance.now() < until) {
      /* busy */
    }
  });
  await page.waitForTimeout(800);
  const a = await shot(page);
  await page.waitForTimeout(700);
  const b = await shot(page);
  const moved = diffPixels(a, b);
  console.log(`[null-earth] after a 2 s gap: ${moved} particle pixels changed`);
  expect(moved).toBeGreaterThan(300);
  // Still drawn as particles, not a smear: most of the globe is the ocean.
  const { PNG } = await import("pngjs");
  const png = PNG.sync.read(b);
  let bright = 0;
  for (let i = 0; i < png.data.length; i += 4) if (png.data[i]! + png.data[i + 1]! + png.data[i + 2]! > 450) bright++;
  expect(bright / (png.width * png.height)).toBeLessThan(0.2);
  expect(errors).toEqual([]);
});

test("6 AE4: one time write retargets both sources, one state:change, the old fields answer until source-loaded", async ({ page }) => {
  // Every frame file fetched, the prefetch's among them (the step may land on it).
  const requested: string[] = [];
  page.on("request", (r) => {
    if (/-f00\d-/.test(r.url())) requested.push(new URL(r.url()).pathname.split("/").pop()!);
  });
  const errors = await open(page);
  await setVisible(page, "wind-flow", false);
  await waitIdle(page);
  const overlayBefore = await shot(page);
  // The f003 frame may already be in: the next frame is fetched ahead once
  // f000 shows. Requests from here on are the step's own.
  const beforeStep = requested.length;
  const point = { lng: -30, lat: 25 }; // mid-Atlantic, where the wind changes between the hours
  // Everything that must be read BEFORE the swap lands is read in the same
  // task that starts it: nothing can land in between.
  const r = await page.evaluate(async (pt) => {
    const ne = (window as any).__nullEarth;
    const el = ne.el;
    const hud = () => el.querySelector("#wind").textContent;
    ne.pin(pt);
    const before = ne.fields();
    const hudBefore = hud();
    const speedBefore = before.wind.sample(pt).speed;
    const stateChanges: unknown[] = [];
    const loaded: string[] = [];
    el.addEventListener("ml-map:state-change", (e: CustomEvent) => stateChanges.push(e.detail));
    el.addEventListener("ml-map:source-loaded", (e: CustomEvent<{ sourceId: string }>) => loaded.push(e.detail.sourceId));
    const both = Promise.all(
      ["wind", "temp"].map(
        (id) =>
          new Promise<void>((resolve) => {
            const on = (e: CustomEvent<{ sourceId: string }>) => {
              if (e.detail.sourceId !== id) return;
              el.removeEventListener("ml-map:source-loaded", on);
              resolve();
            };
            el.addEventListener("ml-map:source-loaded", on);
          })
      )
    );
    el.setState({ time: "f003" });
    // Synchronously after the write: the old fields, the old readout.
    const during = {
      sameWind: ne.fields().wind === before.wind,
      sameTemp: ne.fields().temp === before.temp,
      hud: hud(),
      loaded: [...loaded],
      state: el.getState().time,
    };
    await both;
    await new Promise((r) => setTimeout(r, 300));
    const after = ne.fields();
    return {
      hudBefore,
      speedBefore,
      during,
      after: {
        newWind: after.wind !== before.wind,
        newTemp: after.temp !== before.temp,
        hud: hud(),
        speed: after.wind.sample(pt).speed,
        oldStillAnswers: before.wind.sample(pt).speed,
      },
      loaded,
      stateChanges,
      templates: [el.getDocument().sources.wind.url, el.getDocument().sources.temp.url],
    };
  }, point);
  // While the frame is in flight: nothing changed, and the readout still answers.
  expect(r.during).toEqual({ sameWind: true, sameTemp: true, hud: r.hudBefore, loaded: [], state: "f003" });
  // One write, one state:change, naming the key.
  expect(r.stateChanges).toHaveLength(1);
  expect((r.stateChanges[0] as { changed: string[] }).changed).toEqual(["time"]);
  // Both sources swapped once each, to new field objects with new values.
  expect([...r.loaded].sort()).toEqual(["temp", "wind"]);
  expect(r.after.newWind).toBe(true);
  expect(r.after.newTemp).toBe(true);
  expect(r.after.speed).not.toBe(r.speedBefore);
  expect(r.after.hud).not.toBe(r.hudBefore);
  expect(r.after.oldStillAnswers).toBe(r.speedBefore);
  // The document keeps its template; the filled URLs were fetched — f003's
  // by the step or, already, by the prefetch (the step then shares the
  // decoded frame) — and the step fetches the frame after it ahead.
  expect(r.templates.every((u) => u.includes("{time}"))).toBe(true);
  expect(requested).toEqual(expect.arrayContaining(["2026111400-f003-wind-10m.png", "2026111400-f003-temp-2m.png"]));
  await expect
    .poll(() => requested.slice(beforeStep))
    .toEqual(expect.arrayContaining(["2026111400-f006-wind-10m.png", "2026111400-f006-temp-2m.png"]));
  console.log(`[null-earth] AE4 frames requested by the step: ${JSON.stringify(requested.slice(beforeStep))}`);
  // The overlay draws the new frame.
  await waitIdle(page);
  const overlayAfter = await shot(page);
  const swapped = diffPixels(overlayBefore, overlayAfter, 8);
  console.log(`[null-earth] overlay pixels changed by the step: ${swapped}`);
  expect(swapped).toBeGreaterThan(500);
  expect(errors).toEqual([]);
});

test("7 AE2: a step that lands while the previous frame loads keeps the old field until the newest frame; the intermediate one never shows", async ({ page }) => {
  // Hold the f003 and f006 frames on the network until released (the
  // prefetches of each wait too), so the order they arrive in is the
  // spec's: the intermediate frame first, the newest last.
  const held = { f003: [] as Array<() => Promise<void>>, f006: [] as Array<() => Promise<void>> };
  const errors = await guard(page);
  await editDocument(page, [flowCount(SPEC_COUNT)]);
  await page.route(/-f00[36]-.*\.png$/, (route) => {
    held[/-f003-/.test(route.request().url()) ? "f003" : "f006"].push(() => route.continue());
  });
  await page.goto(`${ORIGIN}${PAGE}`);
  await waitReady(page);
  await waitLayers(page);
  // A field's fingerprint: its values at a few places, as `getGrid` answers now.
  await page.evaluate(() => {
    const ne = (window as any).__nullEarth;
    const w = window as any;
    const pts = [{ lng: -30, lat: 25 }, { lng: 100, lat: 40 }, { lng: -100, lat: 40 }, { lng: 20, lat: -20 }];
    w.__fp = (id: "wind" | "temp") => {
      const field = ne.fields()[id];
      return JSON.stringify(pts.map((p) => (id === "wind" ? field.sample(p).speed : field.sample(p))));
    };
    w.__seen = [];
    ne.el.addEventListener("ml-map:source-loaded", (e: CustomEvent<{ sourceId: "wind" | "temp" }>) =>
      w.__seen.push([e.detail.sourceId, w.__fp(e.detail.sourceId)])
    );
  });
  const fp = () =>
    page.evaluate(() => ({ wind: (window as any).__fp("wind") as string, temp: (window as any).__fp("temp") as string, seen: (window as any).__seen as Array<[string, string]> }));
  const f000 = await fp();
  // f003 is already held before any step: the next frame is fetched ahead
  // once f000 shows, and the step to it shares that download rather than
  // asking again. So the step's own request may never come; what's polled
  // for is that f003's files are held (by the prefetch or by the step).
  const prefetched = { f003: held.f003.length, f006: held.f006.length };
  // Step to f003: its frames are stuck, the old fields keep answering.
  await page.evaluate(() => (window as any).__nullEarth.el.setState({ time: "f003" }));
  await expect.poll(() => held.f003.length).toBeGreaterThanOrEqual(2);
  // The next step lands while f003 is still loading (the f003 step's
  // prefetch of f006 may already hold f006's files, as above).
  await page.evaluate(() => (window as any).__nullEarth.el.setState({ time: "f006" }));
  await expect.poll(() => held.f006.length).toBeGreaterThanOrEqual(2);
  console.log(`[null-earth] AE2 held before the steps: ${JSON.stringify(prefetched)}; after: ${JSON.stringify({ f003: held.f003.length, f006: held.f006.length })}`);
  // The intermediate frame arrives first: it must not show. Waited for: each
  // source's superseded f003 load settled — downloaded, decoded and dropped —
  // counted by the grid manager per source and file as each is dropped, so
  // no other drop can stand in for it (ml-v308; internal, read through the
  // renderer for this spec).
  const droppedF003 = () =>
    page.evaluate(() => {
      const dropped = (window as any).__nullEarth.el.getRenderer().layerManager.grids.dropped as Map<string, number>;
      const of = (id: string) => [...dropped].filter(([key]) => key.startsWith(`${id} `) && /-f003-/.test(key)).reduce((n, [, count]) => n + count, 0);
      return { wind: of("wind"), temp: of("temp") };
    });
  const droppedBefore = await droppedF003();
  for (const release of held.f003.splice(0)) await release();
  await expect.poll(droppedF003).toEqual({ wind: droppedBefore.wind + 1, temp: droppedBefore.temp + 1 });
  const between = await fp();
  expect(between).toEqual({ ...f000, seen: [] });
  // The newest frame arrives: both fields swap to it, once each.
  const settled = page.evaluate(() => (window as any).__nullEarth.el.getRenderer().timeSettled());
  for (const release of held.f006.splice(0)) await release();
  await settled;
  await page.waitForTimeout(500);
  // Anything requested since (a prefetch) goes through too.
  for (const release of [...held.f003.splice(0), ...held.f006.splice(0)]) await release();
  await page.waitForTimeout(300);
  const end = await fp();
  console.log(`[null-earth] AE2 source-loaded after the writes: ${JSON.stringify(end.seen.map(([id]) => id))}`);
  expect(await page.evaluate(() => (window as any).__nullEarth.el.getState().time)).toBe("f006");
  expect(end.wind).not.toBe(f000.wind);
  expect(end.temp).not.toBe(f000.temp);
  expect([...end.seen.map(([id]) => id)].sort()).toEqual(["temp", "wind"]);
  for (const [id, seen] of end.seen) expect(seen, `${id}: only the newest frame shows`).toBe(end[id as "wind" | "temp"]);
  expect(errors).toEqual([]);
});

test("8 the playback control: named buttons, a menu of the values that jumps, Play advances and loops", async ({ page }, info) => {
  const errors = await open(page);
  const control = page.locator(".ml-map-playback");
  // The current value is a menu of every value, by label: the control, named for assistive tech.
  const menu = control.getByRole("combobox", { name: "Jump to" });
  const label = { textContent: () => menu.evaluate((s: HTMLSelectElement) => s.selectedOptions[0]?.textContent ?? null) };
  await expect(menu.locator("option")).toHaveText(["14 Nov 00:00Z (+0 h)", "14 Nov 03:00Z (+3 h)", "14 Nov 06:00Z (+6 h)"]);
  await expect.poll(label.textContent).toBe("14 Nov 00:00Z (+0 h)");
  const play = control.getByRole("button", { name: "Play" });
  await expect(play).toBeEnabled();
  await expect(control.getByRole("button", { name: "Step back" })).toBeVisible();
  await expect(control.getByRole("button", { name: "Step forward" })).toBeVisible();
  await expect(control.getByRole("combobox", { name: "Speed" })).toBeVisible();
  // A step forward: the menu, the live region and the state move together.
  await control.getByRole("button", { name: "Step forward" }).click();
  await expect.poll(label.textContent).toBe("14 Nov 03:00Z (+3 h)");
  await expect(control.getByRole("status")).toHaveText("14 Nov 03:00Z (+3 h)");
  expect(await page.evaluate(() => (window as any).__nullEarth.el.getState().time)).toBe("f003");
  await keep(info, "null-earth-playback.png", await page.screenshot());
  // A jump while playing pauses, and lands on the chosen hour once its frame is in.
  await control.getByRole("button", { name: "Play" }).click();
  await expect(control.getByRole("button", { name: "Pause" })).toBeVisible();
  await menu.selectOption({ label: "14 Nov 00:00Z (+0 h)" });
  await expect(control.getByRole("button", { name: "Play" })).toBeVisible();
  expect(await page.evaluate(() => (window as any).__nullEarth.el.getState().time)).toBe("f000");
  await expect(control.getByRole("button", { name: "Play" })).toBeEnabled();
  await expect.poll(label.textContent).toBe("14 Nov 00:00Z (+0 h)");
  // Play: +3 h, +6 h, then (loop: true) back to +0 h, each after its frame
  // is in. Every step is recorded as it lands — the value from the
  // `state:change` the step writes, the menu and the live region as the
  // control renders them in that same dispatch — so a step shown for less
  // than one round trip is still seen. (Sampling the menu from the test
  // missed +6 h for 20 s on a loaded CI runner, where one sample took ~2 s
  // and a loop about as long: ml-7xst.)
  await control.getByRole("combobox", { name: "Speed" }).selectOption({ label: "4×" });
  await page.evaluate(() => {
    const ne = (window as any).__nullEarth;
    const menu = ne.el.querySelector('.ml-map-playback [data-playback="jump"]') as HTMLSelectElement;
    const status = ne.el.querySelector('.ml-map-playback [data-playback="value"]') as HTMLElement;
    const steps: Array<{ time: string; menu: string | null; status: string | null }> = (ne.playbackSteps = []);
    ne.el.addEventListener("ml-map:state-change", (e: CustomEvent<{ changed: string[] }>) => {
      if (!e.detail.changed.includes("time")) return;
      const time = String(ne.el.getState().time);
      // The control renders from its own state:change listener, after this one, in the same dispatch.
      queueMicrotask(() => steps.push({ time, menu: menu.selectedOptions[0]?.textContent ?? null, status: status.textContent }));
    });
  });
  await play.click();
  await expect(control.getByRole("button", { name: "Pause" })).toBeVisible();
  const steps = () => page.evaluate(() => (window as any).__nullEarth.playbackSteps.slice(0, 3));
  await expect.poll(async () => (await steps()).length, { timeout: 30_000 }).toBe(3);
  const step = (time: string, label: string) => ({ time, menu: label, status: label });
  expect(await steps()).toEqual([
    step("f003", "14 Nov 03:00Z (+3 h)"),
    step("f006", "14 Nov 06:00Z (+6 h)"),
    step("f000", "14 Nov 00:00Z (+0 h)"),
  ]);
  await control.getByRole("button", { name: "Pause" }).click();
  await expect(control.getByRole("button", { name: "Play" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("9 the readout reads core's fields (plausible values, number vs vector, date-line wrap)", async ({ page }) => {
  const errors = await open(page);
  const r = await page.evaluate(async () => {
    const ne = (window as any).__nullEarth;
    const { wind, temp } = ne.fields();
    const at = (p: { lng: number; lat: number }) => ({ kelvin: temp.sample(p), wind: wind.sample(p), readout: ne.readout(p) });
    return {
      fields: { wind: { kind: wind.kind, units: wind.units, wraps: wind.wraps, range: [...wind.range] }, temp: { kind: temp.kind, units: temp.units, wraps: temp.wraps, range: [...temp.range] } },
      sahara: at({ lng: 10, lat: 25 }),
      antarctica: at({ lng: 90, lat: -80 }),
      westOfLine: at({ lng: 179.9, lat: 0 }),
      eastOfLine: at({ lng: -179.9, lat: 0 }),
    };
  });
  expect(r.fields).toEqual({
    wind: { kind: "vector", units: "m/s", wraps: true, range: [-40, 40] },
    temp: { kind: "scalar", units: "K", wraps: true, range: [193, 328] },
  });
  // Mid-November, the Sahara is warmer than the Antarctic plateau by a wide margin.
  expect(r.sahara.kelvin).toBeGreaterThan(280);
  expect(r.antarctica.kelvin).toBeLessThan(265);
  for (const v of [r.sahara, r.antarctica, r.westOfLine, r.eastOfLine]) {
    expect(Object.keys(v.wind).sort()).toEqual(["speed", "u", "v"]);
    expect(v.wind.speed).toBeCloseTo(Math.hypot(v.wind.u, v.wind.v), 9);
    expect(v.readout.kelvin).toBe(v.kelvin);
    expect(v.readout.speed).toBe(v.wind.speed);
  }
  // 0.2° apart across the date line, the grid wraps: within a byte step.
  expect(Math.abs(r.westOfLine.wind.speed - r.eastOfLine.wind.speed)).toBeLessThan(80 / 255);
  expect(Math.abs(r.westOfLine.kelvin - r.eastOfLine.kelvin)).toBeLessThan(135 / 255);
  // Hovering fills the readout.
  const box = (await page.locator("ml-map canvas.maplibregl-canvas").first().boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator("#wind")).toContainText("m/s");
  await expect(page.locator("#temp")).toContainText("°C");
  expect(errors).toEqual([]);
});
