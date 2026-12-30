/**
 * The library's map chrome shares one look (pre-0.12 visual pass: ui-review
 * L6, L8, L9, L10, W15) — examples/verification/chrome-look.html is the demo.
 *
 * @remarks
 * The legend, the params panel and playback each wrote their own box
 * (padding 8/12, 10/12, 6/8; three backgrounds; radii 4/6/8; two shadows;
 * fonts 12/13/14), playback's buttons were grey native buttons, a corner
 * spaced its pieces 8 px apart and 20 px past MapLibre's controls (which sit
 * 10 px apart), a boolean parameter was a caption over a lone checkbox, and
 * playback's hour menu ran off a phone's screen. Only a browser shows the
 * computed result, so at four window sizes this reads it back:
 *
 * - legend, params panel and playback: the same radius, ring, background,
 *   padding and font size; the notice the same radius, ring and font size;
 * - playback's buttons 29 px tall (at least 24 × 24), the hour menu and the
 *   caption inside the panel;
 * - corner rhythm: the legend 10 px below MapLibre's controls, the params
 *   panel 10 px below the legend, playback 10 px above the map's bottom;
 * - nothing overlaps (chrome, MapLibre's controls, the notice);
 * - the boolean parameter a checkbox-and-label row, and the legend's toggle
 *   a chevron that turns, no browser triangle.
 *
 * Runs on every maplibre-gl leg (VERIFY_MAPLIBRE_DIR): below 5.6 the params
 * panel holds the declared-absence line and the layer toggles instead of the
 * boolean control, which is then not checked.
 */
import { test, expect, type Page } from "@playwright/test";

const PAGE = "/examples/verification/chrome-look.html";
const VIEWPORTS = [
  { width: 1280, height: 800 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
  { width: 844, height: 390 },
];

type Box = { left: number; top: number; right: number; bottom: number; width: number; height: number };
type Look = { radius: string; shadow: string; background: string; padding: string; font: string };

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (route) =>
    /^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(route.request().url()) ? route.continue() : route.abort()
  );
  await page.goto(PAGE, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".ml-map-playback")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(".maplibre-legend")).toBeVisible();
  await expect(page.locator(".ml-map-params:not(.ml-map-playback)")).toBeVisible();
  await expect(page.locator(".ml-map-notice")).toBeVisible();
  // Let the notice and corners settle (its placement follows ResizeObservers).
  await page.waitForTimeout(500);
  return errors;
}

/** Everything the test reads, from the page. */
function measure(page: Page) {
  return page.evaluate(() => {
    const box = (el: Element | null): Box | null => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    const look = (el: Element): Look => {
      const s = getComputedStyle(el);
      return {
        radius: s.borderTopLeftRadius,
        shadow: s.boxShadow,
        background: s.backgroundColor,
        padding: `${s.paddingTop} ${s.paddingLeft}`,
        font: s.fontSize,
      };
    };
    const legend = document.querySelector(".maplibre-legend")!;
    const params = document.querySelector(".ml-map-params:not(.ml-map-playback)")!;
    const playback = document.querySelector(".ml-map-playback")!;
    const notice = document.querySelector(".ml-map-notice")!;
    const map = document.querySelector("ml-map")!;
    const summary = legend.querySelector("summary")!;
    const chevron = summary.querySelector<HTMLElement>("span[aria-hidden]");
    const toggleRow = [...params.querySelectorAll("label.ml-map-params-row")].find((r) =>
      r.textContent?.includes("Show the dot")
    );
    const controls = [...document.querySelectorAll(".maplibregl-ctrl-top-right > .maplibregl-ctrl")];
    return {
      map: box(map)!,
      looks: { legend: look(legend), params: look(params), playback: look(playback), notice: look(notice) },
      boxes: {
        legend: box(legend)!,
        params: box(params)!,
        playback: box(playback)!,
        notice: box(notice)!,
        controls: box(controls.at(-1) ?? null),
        attribution: box(document.querySelector(".maplibregl-ctrl-attrib")),
      },
      buttons: [...playback.querySelectorAll("button")].map((b) => box(b)!),
      jump: box(playback.querySelector('[data-playback="jump"]'))!,
      caption: {
        text: playback.querySelector(".ml-map-playback-label")?.textContent ?? null,
        box: box(playback.querySelector(".ml-map-playback-label")),
      },
      summary: { display: getComputedStyle(summary).display, chevron: chevron ? getComputedStyle(chevron).transform : null },
      toggleRow: toggleRow
        ? {
            input: box(toggleRow.querySelector("input"))!,
            caption: box(toggleRow.querySelector("span"))!,
            display: getComputedStyle(toggleRow).display,
          }
        : null,
    };
  });
}

const overlaps = (a: Box, b: Box) =>
  a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
const inside = (a: Box, outer: Box) =>
  a.left >= outer.left - 0.5 && a.right <= outer.right + 0.5 && a.top >= outer.top - 0.5 && a.bottom <= outer.bottom + 0.5;

for (const viewport of VIEWPORTS) {
  test(`the map's chrome shares one look and one spacing at ${viewport.width}x${viewport.height} (ui-review L6/L8/L9/L10/W15)`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const errors = await open(page);
    const m = await measure(page);

    // L6: one look. MapLibre's control group radius and ring; one panel box.
    const { legend, params, playback, notice } = m.looks;
    expect(legend).toEqual({
      radius: "4px",
      shadow: "rgba(0, 0, 0, 0.1) 0px 0px 0px 2px",
      background: "rgba(255, 255, 255, 0.95)",
      padding: "8px 12px",
      font: "12px",
    });
    expect(params, "params panel vs legend").toEqual(legend);
    expect(playback, "playback vs legend").toEqual(legend);
    // The notice keeps its amber (and its close button's room) but shares the rest.
    expect({ radius: notice.radius, shadow: notice.shadow, font: notice.font }).toEqual({
      radius: legend.radius,
      shadow: legend.shadow,
      font: legend.font,
    });

    // L8: MapLibre-sized buttons (29 px), never under 24 × 24.
    expect(m.buttons).toHaveLength(3);
    for (const b of m.buttons) {
      expect(b.height).toBeCloseTo(29, 0);
      expect(b.width).toBeGreaterThanOrEqual(24);
    }
    // W15: the parameter's label shows, and the hour menu is never cut off.
    expect(m.caption.text).toBe("Time of day");
    expect(inside(m.caption.box!, m.boxes.playback)).toBe(true);
    expect(inside(m.jump, m.boxes.playback), "hour menu inside the playback panel").toBe(true);
    expect(m.jump.right).toBeLessThanOrEqual(m.map.right);

    // L9: one 10 px rhythm per corner.
    const { controls } = m.boxes;
    expect(controls).not.toBeNull();
    expect(m.boxes.legend.top - controls!.bottom).toBeCloseTo(10, 0);
    expect(m.boxes.params.top - m.boxes.legend.bottom).toBeCloseTo(10, 0);
    expect(m.map.right - m.boxes.legend.right).toBeCloseTo(10, 0);
    expect(m.map.bottom - m.boxes.playback.bottom).toBeCloseTo(10, 0);
    expect(m.boxes.playback.left - m.map.left).toBeCloseTo(10, 0);

    // Nothing overlaps.
    const named = Object.entries(m.boxes).filter((e): e is [string, Box] => e[1] !== null && e[1].width > 0);
    const clashes: string[] = [];
    for (let i = 0; i < named.length; i++)
      for (let j = i + 1; j < named.length; j++)
        if (overlaps(named[i]![1], named[j]![1])) clashes.push(`${named[i]![0]} × ${named[j]![0]}`);
    expect(clashes, "overlapping chrome").toEqual([]);

    // L10: the legend's disclosure is a chevron (no browser triangle) that turns.
    expect(m.summary.display).toBe("flex");
    expect(m.summary.chevron).not.toBeNull();
    const openTurn = m.summary.chevron;
    await page.locator(".maplibre-legend > summary").click();
    await expect(page.locator(".maplibre-legend")).not.toHaveAttribute("open");
    const closedTurn = await page.locator(".maplibre-legend > summary > span").evaluate((s) => getComputedStyle(s).transform);
    expect(closedTurn).not.toBe(openTurn);

    // L10: a boolean parameter is a checkbox-and-label row, as a layer toggle (5.6+: else the panel says it can't).
    if (m.toggleRow) {
      expect(m.toggleRow.display).toBe("flex");
      expect(m.toggleRow.input.right).toBeLessThanOrEqual(m.toggleRow.caption.left);
      const mid = (b: Box) => b.top + b.height / 2;
      expect(Math.abs(mid(m.toggleRow.input) - mid(m.toggleRow.caption))).toBeLessThan(4);
    }

    expect(errors).toEqual([]);
  });
}
