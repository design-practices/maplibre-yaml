/**
 * The effects contract's support matrix, cell by cell (ml-3mwb.7 U3, R14,
 * AE5, KTD3) — browser verification, which is also the demo
 * (examples/verification/effects/index.html: each built cell names its
 * page and query in the matrix).
 *
 * One test per kind × projection cell of packages/effects/src/contract-matrix.json,
 * titled "<kind> × <projection>":
 *
 *  - a pending cell skips with `pending: <bead>`, and skips first, before
 *    any floor check, so on every maplibre-gl leg the skipped count is the
 *    matrix's pending count (AE5: never reported as passing);
 *  - a built cell below its floor on this leg (maplibre-gl 4 for every
 *    Mercator cell) asserts the uniform absence: nothing attached, the
 *    static fallback on screen and one "not drawn" warning;
 *  - a built cell at or above its floor opens its demo, asserts the effect
 *    is attached and active, and that it draws pixels only the effect can
 *    draw — which the same document without the effects package (`fx=0`,
 *    the static fallback) does not.
 *
 * Each built kind's pixel probe is below (PROBES): a colour its demo's
 * effect draws and its static fallback never does. A kind built later adds
 * its probe here and its demo to the matrix.
 */
import { expect, test, type Page } from "@playwright/test";
import { atLeast, fxState, guard, MATRIX, open, share, shot, VENDOR_VERSION, type Cell } from "./effects-contract-page";

test.use({ viewport: { width: 800, height: 600 } });

type Rgb = (r: number, g: number, b: number) => boolean;

interface Probe {
  /** Pixels only the effect draws. */
  ink: Rgb;
  /** At least this share of the frame is ink with the effect drawing. */
  min: number;
  /** At most this share is ink in the static fallback (and on a leg below the floor). */
  max: number;
  /** The kind's "not drawn" warning. */
  warning: RegExp;
}

const LAYER_WARNING = /^\[effects\] .*on "[^"]+" is not drawn \(/;

const PROBES: Record<string, Probe> = {
  // attributes.yaml with the edge probe: walls pure green; the static buildings are #cccccc on magenta
  wall: { ink: (r, g, b) => g > 200 && r < 60 && b < 60, min: 0.1, max: 0.001, warning: LAYER_WARNING },
  // ... and roofs black inside a white outline (within 1 m of a true roof edge)
  roof: { ink: (r, g, b) => r < 30 && g < 30 && b < 30, min: 0.05, max: 0.001, warning: LAYER_WARNING },
  // park.yaml with fill-world: fract(i.world / period) in red and green, blue 0; the static park is #5a8f4e on #1c1c1c
  fill: { ink: (r, g, b) => b < 10 && Math.max(r, g) > 40, min: 0.1, max: 0.001, warning: LAYER_WARNING },
  // lines.yaml with line-along: fract(i.along / period) in red, i.across in green, blue 0; the static lines are white
  line: { ink: (_r, g, b) => g - b > 40, min: 0.01, max: 0.0002, warning: LAYER_WARNING },
  // screen.yaml with an invert pass: the dark ground comes out light
  frame: { ink: (r, g, b) => r > 180 && g > 180 && b > 180, min: 0.5, max: 0.05, warning: /^\[effects\] screen pass not drawn \(/ },
};

const fmt = (x: number) => `${(100 * x).toFixed(2)}%`;

for (const cell of MATRIX) {
  const title = `${cell.kind} × ${cell.projection}`;
  if (cell.status === "pending") {
    // first, before any floor check: the skip count is the pending count on every leg
    test(title, () => {
      test.skip(true, `pending: ${cell.bead}`);
    });
    continue;
  }
  test(title, async ({ page }) => {
    const probe = PROBES[cell.kind];
    expect(probe, `a built ${cell.kind} cell needs a pixel probe in PROBES`).toBeDefined();
    expect(cell.demo, `a built cell names its demo`).toBeDefined();
    if (atLeast(VENDOR_VERSION, cell.floor)) await draws(page, cell, probe!);
    else await absent(page, cell, probe!);
  });
}

/** At or above the floor: the effect attaches, is active, and draws what its fallback does not. */
async function draws(page: Page, cell: Cell, probe: Probe) {
  const { errors, warnings } = await guard(page);
  await open(page, cell.demo!);
  const state = await fxState(page);
  if (cell.kind === "frame") {
    expect(state.scenes, "the scene is attached").toHaveLength(1);
    expect(state.scenes[0]!.active, state.scenes[0]!.reason).toBe(true);
    expect(state.screen, "screen passes placed").toBeGreaterThan(0);
    expect(state.fxLayers.some((id) => id.startsWith("::fx-screen")), state.order.join(", ")).toBe(true);
  } else {
    expect(state.effects.length, "an effect is attached").toBeGreaterThan(0);
    for (const fx of state.effects) {
      expect(fx.active, `${fx.type} on ${fx.layerId}: ${fx.reason}`).toBe(true);
      expect(state.order, `${fx.type}'s custom layer is in the style`).toContain(fx.customLayerId);
    }
  }
  const live = await shot(page);
  await open(page, cell.demo!, "fx=0");
  const still = await shot(page);
  const [inkLive, inkStill] = [share(live, probe.ink), share(still, probe.ink)];
  console.log(`[contract] ${cell.kind} × ${cell.projection} on ${VENDOR_VERSION}: ink ${fmt(inkLive)} with the effect, ${fmt(inkStill)} static`);
  expect(inkLive, "the effect draws").toBeGreaterThanOrEqual(probe.min);
  expect(inkStill, "the static fallback draws no ink (the probe is the effect's)").toBeLessThanOrEqual(probe.max);
  expect(warnings.filter((w) => probe.warning.test(w)), warnings.join("\n")).toEqual([]);
  expect(errors, errors.join("\n")).toEqual([]);
}

/** Below the floor (maplibre-gl 4 for Mercator): one "not drawn" warning, nothing attached, the static fallback on screen. */
async function absent(page: Page, cell: Cell, probe: Probe) {
  const { errors, warnings } = await guard(page);
  await open(page, cell.demo!);
  await page.evaluate(() => new Promise((r) => setTimeout(r, 500)));
  const state = await fxState(page);
  const attached = cell.kind === "frame" ? state.scenes : state.effects;
  expect(attached.length, "the effect declares itself").toBeGreaterThan(0);
  for (const a of attached) {
    expect(a.active).toBe(false);
    expect(a.reason).toMatch(/maplibre-gl 5/);
  }
  expect(state.fxLayers, "no effect layer is added").toEqual([]);
  expect(warnings.filter((w) => probe.warning.test(w)), warnings.join("\n")).toHaveLength(1);
  expect(warnings.find((w) => probe.warning.test(w))).toMatch(/not drawn/);
  const img = await shot(page);
  const ink = share(img, probe.ink);
  console.log(`[contract] ${cell.kind} × ${cell.projection} on ${VENDOR_VERSION} (below ${cell.floor}): ink ${fmt(ink)}, the static fallback`);
  expect(ink, "the static fallback renders (no effect ink)").toBeLessThanOrEqual(probe.max);
  expect(errors, errors.join("\n")).toEqual([]);
}
