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
 *
 * After the matrix, "write once" (ml-3mwb.7 U5, AE1 for the built kinds):
 * one definition without `backend:` drawn on a fill, a line and an
 * extrusion by three backends on one page (doc=write-once), a circle left
 * static with one warning naming the kind, and the built-ins and one effect
 * per look, unpinned, drawing on all three kinds.
 */
import { expect, test, type Page } from "@playwright/test";
import type { PNG } from "pngjs";
import { atLeast, fxState, guard, MATRIX, open, PAGE as PAGE_PATH, share, shot, VENDOR_MAJOR, VENDOR_VERSION, type Cell } from "./effects-contract-page";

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

// ---------------------------------------------------------------- write once

/**
 * Write once (ml-3mwb.7 U5, R1, AE1 for the built kinds): one definition
 * without `backend:` on a fill, a line and an extrusion, each drawn by the
 * backend its layer's type picks, and on a circle, a kind no backend draws
 * yet, which shows its static layer with one warning naming the kind.
 * The demo is doc=write-once (examples/verification/effects/write-once.yaml):
 * the park (fill) on the left of the frame, the zigzag (line) and the dot
 * (circle) in the middle, the block (fill-extrusion) on the right.
 *
 * Then the built-ins and one effect from each of the five looks, unchanged
 * and unpinned (the page registers each look's effect again as wo-<type>,
 * without its backend), must draw something their static fallback does not
 * on all three kinds: in each column, most of the shape's pixels change.
 */
const WRITE_ONCE = { page: PAGE_PATH, query: "doc=write-once" };
const COLUMNS = [
  { layerId: "park", kind: "fill", backend: "fills" },
  { layerId: "zigzag", kind: "line", backend: "lines" },
  { layerId: "block", kind: "fill-extrusion", backend: "extrusions" },
] as const;
const CIRCLE_WARNING = (type: string) =>
  `[effects] ${type} on "dot" is not drawn (effects on circle layers are not available yet); ` +
  "the static layer renders instead — its declared fallback.";
/** The dot's yellow (static, in every frame). */
const yellow: Rgb = (r, g, b) => r > 200 && g > 170 && b < 90;
/** The ground (#14181c), within anti-aliasing. */
const ground: Rgb = (r, g, b) => Math.abs(r - 0x14) + Math.abs(g - 0x18) + Math.abs(b - 0x1c) < 40;

/** Where the columns split, as a share of the frame's width: the park ends before 3/8, the block starts after 5/8. */
const SPLITS = [0, 3 / 8, 5 / 8, 1];

/** Per column (park; zigzag and dot; block): how many of the static shape's pixels `changed` holds for. */
function columnShares(still: PNG, changed: (i: number) => boolean): number[] {
  const w = still.width;
  return [0, 1, 2].map((c) => {
    let shape = 0, hit = 0;
    for (let y = 0; y < still.height; y++) {
      for (let x = Math.floor(SPLITS[c]! * w); x < Math.floor(SPLITS[c + 1]! * w); x++) {
        const i = (y * w + x) * 4;
        const [r, g, b] = [still.data[i]!, still.data[i + 1]!, still.data[i + 2]!];
        if (ground(r, g, b) || yellow(r, g, b)) continue;
        shape++;
        if (changed(i)) hit++;
      }
    }
    expect(shape, `column ${c} has a static shape`).toBeGreaterThan(0.002 * w * still.height);
    return hit / shape;
  });
}

let writeOnceStill: PNG | undefined;
/** The write-once document without the effects package: every layer static (computed once). */
async function staticWriteOnce(page: Page): Promise<PNG> {
  if (!writeOnceStill) {
    await open(page, WRITE_ONCE, "fx=0");
    writeOnceStill = await shot(page);
  }
  return writeOnceStill;
}

/** Open doc=write-once with `type` on every layer; assert the three built kinds draw through their backends and the circle is static with one warning. */
async function drawsEverywhere(page: Page, type: string): Promise<{ live: PNG; still: PNG; warnings: string[] }> {
  await page.emulateMedia({ reducedMotion: "reduce" }); // animated looks draw their still frame
  const still = await staticWriteOnce(page);
  const { errors, warnings } = await guard(page);
  await open(page, { ...WRITE_ONCE, query: `${WRITE_ONCE.query}&effect=${encodeURIComponent(JSON.stringify({ type }))}` });
  const state = await page.evaluate(() =>
    (window as any).__fx.effects().map((e: any) => ({ layerId: e.layerId, type: e.type, active: e.active, reason: e.reason, backend: e.backend, customLayerId: e.handle?.customLayerId }))
  );
  for (const { layerId, backend } of COLUMNS) {
    const fx = state.find((e: any) => e.layerId === layerId);
    expect(fx, `${type} attached to ${layerId}`).toBeDefined();
    expect(fx.active, `${type} on ${layerId}: ${fx.reason}`).toBe(true);
    expect(fx.backend, `${layerId} is drawn by the backend its type picks`).toBe(backend);
    expect(fx.type).toBe(type);
  }
  const dot = state.find((e: any) => e.layerId === "dot");
  expect(dot).toMatchObject({ active: false, reason: "effects on circle layers are not available yet" });
  expect(dot.backend).toBeUndefined();
  const layerWarnings = warnings.filter((w) => LAYER_WARNING.test(w));
  expect(layerWarnings, warnings.join("\n")).toEqual([CIRCLE_WARNING(type)]);
  expect(warnings.join("\n")).not.toMatch(/\bml-[a-z0-9]/);
  expect(errors, errors.join("\n")).toEqual([]);
  const live = await shot(page);
  // the circle is its static self in both frames
  expect(share(live, yellow)).toBeCloseTo(share(still, yellow), 3);
  return { live, still, warnings };
}

/** Below the floor (maplibre-gl 4): every built kind declares the uniform absence and the circle its own; the frame is the static one. */
async function absentEverywhere(page: Page, type: string): Promise<void> {
  const still = await staticWriteOnce(page);
  const { errors, warnings } = await guard(page);
  await open(page, { ...WRITE_ONCE, query: `${WRITE_ONCE.query}&effect=${encodeURIComponent(JSON.stringify({ type }))}` });
  await page.evaluate(() => new Promise((r) => setTimeout(r, 500)));
  const state = await fxState(page);
  expect(state.effects).toHaveLength(4);
  for (const fx of state.effects) {
    expect(fx.active).toBe(false);
    expect(fx.reason).toMatch(fx.layerId === "dot" ? /^effects on circle layers are not available yet$/ : /maplibre-gl 5/);
  }
  expect(state.fxLayers, "no effect layer is added").toEqual([]);
  expect(warnings.filter((w) => LAYER_WARNING.test(w)), warnings.join("\n")).toHaveLength(4);
  expect(warnings.join("\n")).not.toMatch(/\bml-[a-z0-9]/);
  const live = await shot(page);
  const changed = (i: number) =>
    Math.abs(live.data[i]! - still.data[i]!) + Math.abs(live.data[i + 1]! - still.data[i + 1]!) + Math.abs(live.data[i + 2]! - still.data[i + 2]!) > 40;
  const shares = columnShares(still, changed);
  console.log(`[write-once] ${type} on ${VENDOR_VERSION} (below 5): changed ${COLUMNS.map((c, k) => `${c.kind} ${fmt(shares[k]!)}`).join(", ")}, the static fallback`);
  for (const [k, c] of COLUMNS.entries()) expect(shares[k], `${c.kind}: the static fallback`).toBeLessThan(0.01);
  expect(errors, errors.join("\n")).toEqual([]);
}

test.describe("write once (ml-3mwb.7 U5)", () => {
  test("AE1: one definition without backend: shades a fill, a line and an extrusion, each through its own backend; a circle stays static", async ({ page }) => {
    if (VENDOR_MAJOR < 5) return absentEverywhere(page, "wo-probe");
    const { live, still } = await drawsEverywhere(page, "wo-probe");
    const magenta = (i: number) => live.data[i]! > 120 && live.data[i + 2]! > 120 && live.data[i + 1]! < 60;
    const shares = columnShares(still, magenta);
    console.log(`[write-once] AE1 wo-probe on ${VENDOR_VERSION}: magenta over ${COLUMNS.map((c, k) => `${c.kind} ${fmt(shares[k]!)}`).join(", ")}`);
    for (const [k, c] of COLUMNS.entries()) expect(shares[k], `${c.kind}: the probe's magenta covers the shape`).toBeGreaterThan(0.6);
    expect(share(still, (r, g, b) => r > 120 && b > 120 && g < 60), "the static fallback has no magenta").toBeLessThanOrEqual(0.0005);
  });

  // The built-ins (unpinned since U5) and one effect per look, registered again without its backend.
  for (const type of ["tonal-hatch", "blueprint", "wo-datastream", "wo-ink-ruling", "wo-iso-block", "wo-night-windows", "wo-watercolour-wash"]) {
    test(`${type}, unchanged and without backend:, draws on a fill, a line and an extrusion`, async ({ page }) => {
      // below the floor: the uniform absence, not a skip (the skipped count stays the pending count)
      if (VENDOR_MAJOR < 5) return absentEverywhere(page, type);
      const { live, still } = await drawsEverywhere(page, type);
      const changed = (i: number) =>
        Math.abs(live.data[i]! - still.data[i]!) + Math.abs(live.data[i + 1]! - still.data[i + 1]!) + Math.abs(live.data[i + 2]! - still.data[i + 2]!) > 40;
      const shares = columnShares(still, changed);
      console.log(`[write-once] ${type} on ${VENDOR_VERSION}: changed ${COLUMNS.map((c, k) => `${c.kind} ${fmt(shares[k]!)}`).join(", ")}`);
      for (const [k, c] of COLUMNS.entries()) {
        expect(shares[k], `${type} on the ${c.kind}: most of the shape differs from its static fallback`).toBeGreaterThan(0.3);
      }
    });
  }
});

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
