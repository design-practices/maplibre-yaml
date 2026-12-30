/**
 * Flow and field layers below their floor (ml-nb1.3 R9, AE3) — on the
 * null.earth page (examples/verification/null-earth), which is the demo.
 *
 * @remarks
 * `flow` and `field` layers need maplibre-gl 5.0.0 (custom-layer projection
 * data for the globe; `FLOW_RUNTIME_FLOOR`). Below it, each such layer is
 * skipped with one warning naming the layer and the floor, and the rest of
 * the document renders. On the 4.7.1 matrix leg this spec proves that on the
 * real page: one warning per layer (console and `ml-map:error`, non-fatal),
 * the coastlines draw, `mapReady()` resolves, the grid sources still decode
 * and the time control still steps them. Every wait is on a signal (the
 * warning events, `mapReady`, `gridReady`), never on a render not happening.
 *
 * On the ≥ 5 legs the same page has both layers, as custom layers, and no
 * floor warning: the spec runs (and passes) on every leg.
 */
import { test, expect } from "@playwright/test";
import { ORIGIN, PAGE, VENDOR_MAJOR, VENDOR_VERSION, guard, editDocument, flowCount, waitReady, waitIdle, shot, diffPixels, setVisible } from "./null-earth-page";

test.use({ viewport: { width: 900, height: 600 } });

// The notice (`ml-map:error`) carries backticks; the console quotes them (ui-review W3, W12).
const FLOOR = /Layer [`"]([\w-]+)[`"] isn't drawn: (flow|field) layers need maplibre-gl 5\.0 or later \(this page runs ([\d.]+)\)/;

test(`flow and field layers on maplibre-gl ${VENDOR_VERSION}: ${VENDOR_MAJOR < 5 ? "one warning per layer naming the floor; the rest renders (AE3)" : "drawn, no floor warning"}`, async ({ page }) => {
  const errors = await guard(page);
  const warnings: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "warning" && FLOOR.test(m.text())) warnings.push(m.text());
  });
  // The layer notices as the element reports them (bubbling, non-fatal).
  await page.addInitScript(() => {
    const w = window as any;
    w.__mapErrors = [];
    document.addEventListener("ml-map:error", (e: Event) => {
      const { error, fatal } = (e as CustomEvent<{ error: Error; fatal: boolean }>).detail;
      w.__mapErrors.push({ message: error.message, fatal });
    });
  });
  await editDocument(page, [flowCount(400)]);
  await page.goto(`${ORIGIN}${PAGE}`);
  // mapReady() resolves: the page's script runs after it.
  await waitReady(page);
  await page.evaluate(async () => {
    const { el } = (window as any).__nullEarth;
    await Promise.all([el.gridReady("wind"), el.gridReady("temp")]);
  });

  if (VENDOR_MAJOR >= 5) {
    await page.waitForFunction(() => {
      const m = (window as any).__nullEarth.map;
      return !!(m.getLayer("wind-flow") && m.getLayer("temp-field"));
    });
    const types = await page.evaluate(() => {
      const m = (window as any).__nullEarth.map;
      return [m.getLayer("temp-field").type, m.getLayer("wind-flow").type];
    });
    expect(types).toEqual(["custom", "custom"]);
    expect(warnings).toEqual([]);
    expect(await page.evaluate(() => (window as any).__mapErrors)).toEqual([]);
    expect(errors).toEqual([]);
    return;
  }

  // One notice per layer, naming it and the floor — waited for, not timed.
  await page.waitForFunction(() => (window as any).__mapErrors.length >= 2);
  const notices = await page.evaluate(() => (window as any).__mapErrors as Array<{ message: string; fatal: boolean }>);
  const named = notices.map((n) => FLOOR.exec(n.message)).filter(Boolean) as RegExpExecArray[];
  expect(named.map((m) => `${m[2]} ${m[1]}`).sort()).toEqual(["field temp-field", "flow wind-flow"]);
  expect(named.every((m) => m[3] === VENDOR_VERSION)).toBe(true);
  expect(notices.every((n) => n.fatal === false)).toBe(true);
  expect(warnings).toHaveLength(2);

  const s = await page.evaluate(() => {
    const m = (window as any).__nullEarth.map;
    return { order: m.getStyle().layers.map((l: { id: string }) => l.id) as string[], flow: !!m.getLayer("wind-flow"), field: !!m.getLayer("temp-field") };
  });
  expect(s.flow).toBe(false);
  expect(s.field).toBe(false);
  expect(s.order).toEqual(expect.arrayContaining(["ocean", "coastline", "lakes"]));

  // The coastlines draw: hiding them changes the picture.
  await waitIdle(page);
  const on = await shot(page);
  await setVisible(page, "coastline", false);
  await waitIdle(page);
  const off = await shot(page);
  const coast = diffPixels(on, off);
  console.log(`[flow-absence] coastline pixels on ${VENDOR_VERSION}: ${coast}`);
  expect(coast).toBeGreaterThan(1500);
  await setVisible(page, "coastline", true);

  // The grids still decode, and the time control still steps them (a time
  // parameter fills source URLs; it needs no flow layer and no 5.x).
  const step = await page.evaluate(async () => {
    const { el, fields } = (window as any).__nullEarth;
    const before = fields().temp;
    const loaded = new Promise<void>((resolve) =>
      el.addEventListener("ml-map:source-loaded", (e: CustomEvent<{ sourceId: string }>) => e.detail.sourceId === "temp" && resolve())
    );
    el.setState({ time: "f003" });
    await loaded;
    return { swapped: fields().temp !== before, kelvin: fields().temp.sample({ lng: 10, lat: 25 }) };
  });
  expect(step.swapped).toBe(true);
  expect(step.kelvin).toBeGreaterThan(280);
  // Playback's jump menu follows the write (and its hidden live region says it).
  await expect
    .poll(() => page.locator('.ml-map-playback [data-playback="jump"]').evaluate((s: HTMLSelectElement) => s.selectedOptions[0]?.textContent))
    .toBe("14 Nov 03:00Z (+3 h)");
  await expect(page.locator('.ml-map-playback [data-playback="value"]')).toHaveText("14 Nov 03:00Z (+3 h)");

  // Still one warning per layer after all that.
  expect(warnings).toHaveLength(2);
  // The element's own loud line for each notice ("map error: …") is the
  // expected console error here; anything else fails the test.
  expect(errors.filter((e) => !FLOOR.test(e))).toEqual([]);
});
