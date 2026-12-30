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
 * effect draws and its static fallback never does, in the part of the frame
 * where its demo draws that kind. Every built Mercator cell's demo is the
 * guide's first example, doc=contract (examples/verification/effects/contract.yaml):
 * the fill, the line and the extrusion side by side (`screen=`: without the
 * document's pass), and the frame kind with its palette pass. Every globe
 * cell's demo is doc=globe (globe.yaml): the same columns and pass at z4,
 * where MapLibre draws the sphere — a built globe cell's test also asserts
 * the projection variant MapLibre drew is not `mercator` (ml-chh.20: a
 * globe map renders flat from about z12 up, where a probe would prove
 * nothing about the sphere). A kind built later adds its probe here and
 * its demo to the matrix.
 *
 * After the matrix, "write once" (ml-3mwb.7 U5, AE1 for the built kinds):
 * one definition without `backend:` drawn on a fill, a line and an
 * extrusion by three backends on one page (doc=write-once), a circle left
 * static with one warning naming the kind, and the built-ins and one effect
 * per look, unpinned, drawing on all three kinds.
 *
 * The 3D Tiles kind (ml-3mwb.7.17 U6): its Mercator cell's demo is doc=tiles
 * (the fixture tileset beside a fill, a line and an extrusion: the towers in
 * the right-most column), its globe cell's doc=tiles-globe (the fixture 40x
 * on the sphere). A `3d-tiles` layer is a MapLibre custom layer whose
 * implementation names the document type, which is how this file (as the
 * effects package) reads its kind. Below its 5.24 floor the layer is never
 * a mesh: core draws its `fallback:`, and the floor notice is the one
 * console error those legs expect (effects-contract-page.ts `guard`).
 *
 * Then the guide's examples (ml-3mwb.7 U7): AE1 on doc=contract (one effect
 * shades the fill, the line and the extrusion, and the screen pass runs over
 * them), AE2 on doc=neutral (a fill reads i.along at its neutral value, 0),
 * and every demo the matrix names, its pending cells' included, loading
 * without a console error. AE3 (globe and terrain) and AE6 (shadows between
 * kinds) are pending cells above: they skip with their beads. Then the
 * pending globe and terrain cells' demos declare absence, in a test of their
 * own: every layer effect inactive with the guard's reason and its static
 * layer shown, one warning each, and the screen passes drawn where the
 * frame's cell is built (globe) or absent where it is not (terrain). Last,
 * the street-zoom rule (ml-chh.20): on a globe map at z16 — MapLibre's
 * `mercator` variant — every built kind draws; zoomed out to the sphere
 * every kind keeps drawing, with no warning; zoomed back in they all draw
 * again. Then fills, lines and extrusions on the sphere: mid-transition,
 * the lazy globe chunk, for lines the stroke's width and the tile edges
 * (doc=globe-lines), for extrusions the depth prepass, a block across a
 * tile edge and one on the far side.
 */
import { expect, test, type Page } from "@playwright/test";
import type { PNG } from "pngjs";
import { atLeast, EXAMPLES, fxState, guard, MATRIX, open, PAGE as PAGE_PATH, share, shot, VENDOR_MAJOR, VENDOR_VERSION, type Cell } from "./effects-contract-page";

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
  /** Where in the frame the demo draws this kind: [from, to] as shares of its width (default: all of it). */
  region?: readonly [number, number];
}

const LAYER_WARNING = /^\[effects\] .*on "[^"]+" is not drawn \(/;

// contract.yaml's columns (shares of the frame's width): the park (fill)
// ends before 3/8, the block (fill-extrusion) starts after 5/8.
const LEFT = [0, 3 / 8] as const;
const MIDDLE = [3 / 8, 5 / 8] as const;
const RIGHT = [5 / 8, 1] as const;
// contract-shade's two inks at full strength (its stripes mix them with paper):
// pink #e0457b on upward-facing surfaces, teal #2a9d8f on walls. No static
// layer has either: the park is #3a7d44, the zigzag white, the block grey.
const pink: Rgb = (r, g, b) => r - g > 100 && r - b > 50;
const teal: Rgb = (r, g, b) => g - r > 80 && b - r > 70;
const near = (c: readonly [number, number, number], tol = 2): Rgb => (r, g, b) =>
  Math.abs(r - c[0]) <= tol && Math.abs(g - c[1]) <= tol && Math.abs(b - c[2]) <= tol;
// contract.yaml's palette pass, as the colours it prints
const PALETTE = [[0x23, 0x1f, 0x3a], [0xe0, 0x45, 0x7b], [0x2a, 0x9d, 0x8f], [0xf2, 0xe8, 0xcf]] as const;

// tiles.yaml's columns: the park, the zigzag, the block, then the towers (the 3D Tiles mesh) from 0.71 on.
const TOWERS = [0.71, 1] as const;
// contract-shade's inks at full strength, strictly: the fixture's own orange (its static look) is neither
const pinkStrict: Rgb = (r, g, b) => r - g > 100 && b - g > 30;
const tilesInk: Rgb = (r, g, b) => pinkStrict(r, g, b) || teal(r, g, b);

const PROBES: Record<string, Probe> = {
  // doc=contract&screen=: the block's walls teal (right column)
  wall: { ink: teal, region: RIGHT, min: 0.003, max: 0.0002, warning: LAYER_WARNING },
  // ... its roof pink
  roof: { ink: pink, region: RIGHT, min: 0.01, max: 0.0002, warning: LAYER_WARNING },
  // ... the park pink (left column)
  fill: { ink: pink, region: LEFT, min: 0.02, max: 0.0002, warning: LAYER_WARNING },
  // ... the zigzag pink (middle column)
  line: { ink: pink, region: MIDDLE, min: 0.004, max: 0.0002, warning: LAYER_WARNING },
  // doc=contract: the palette pass prints the dark ground (#14181c) in its first ink, #231f3a
  frame: { ink: near(PALETTE[0]), min: 0.5, max: 0.001, warning: /^\[effects\] screen pass not drawn \(/ },
  // doc=tiles&screen= / doc=tiles-globe: the towers' walls teal and tops pink, where the static mesh is orange
  tiles: { ink: tilesInk, region: TOWERS, min: 0.004, max: 0.0002, warning: LAYER_WARNING },
};

const fmt = (x: number) => `${(100 * x).toFixed(2)}%`;
/** The matrix kinds a layer type's effect draws (an extrusion draws walls and roofs). */
const KINDS_OF: Record<string, readonly string[]> = { fill: ["fill"], line: ["line"], "fill-extrusion": ["wall", "roof"], circle: ["circle"], "3d-tiles": ["tiles"] };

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
  /** The layers of this cell's kind (every layer for the frame). */
  let mineIds: string[] | null = null;
  if (cell.kind === "frame") {
    expect(state.scenes, "the scene is attached").toHaveLength(1);
    expect(state.scenes[0]!.active, state.scenes[0]!.reason).toBe(true);
    expect(state.screen, "screen passes placed").toBeGreaterThan(0);
    expect(state.fxLayers.some((id) => id.startsWith("::fx-screen")), state.order.join(", ")).toBe(true);
  } else {
    // the demo's effects on this cell's kind (doc=globe also carries kinds still pending on the sphere)
    // a layer's type as the effects package reads it: a custom layer naming its document type (a 3D Tiles mesh) is that type
    const types = await page.evaluate((ids) =>
      ids.map((id) => {
        const l = (window as any).__fx.map.getLayer(id);
        return (l?.implementation?.layerType ?? l?.type) as string;
      }),
      state.effects.map((e) => e.layerId)
    );
    const mine = state.effects.filter((_, k) => (KINDS_OF[types[k]!] ?? []).includes(cell.kind));
    expect(mine.length, `an effect on a ${cell.kind} is attached`).toBeGreaterThan(0);
    mineIds = mine.map((e) => e.layerId);
    for (const fx of mine) {
      expect(fx.active, `${fx.type} on ${fx.layerId}: ${fx.reason}`).toBe(true);
      expect(state.order, `${fx.type}'s custom layer is in the style`).toContain(fx.customLayerId);
    }
  }
  if (cell.projection === "globe") {
    // the probe runs where the sphere shows, not on a globe map drawn flat
    const variant = await page.evaluate(() => (window as any).__fx.variant());
    expect(variant, "MapLibre draws the sphere").toBeTruthy();
    expect(variant, "MapLibre draws the sphere").not.toBe("mercator");
  }
  const live = await shot(page);
  await open(page, cell.demo!, "fx=0");
  const still = await shot(page);
  const [inkLive, inkStill] = [share(live, probe.ink, probe.region), share(still, probe.ink, probe.region)];
  console.log(`[contract] ${cell.kind} × ${cell.projection} on ${VENDOR_VERSION}: ink ${fmt(inkLive)} with the effect, ${fmt(inkStill)} static`);
  expect(inkLive, "the effect draws").toBeGreaterThanOrEqual(probe.min);
  expect(inkStill, "the static fallback draws no ink (the probe is the effect's)").toBeLessThanOrEqual(probe.max);
  // this kind's warnings (doc=globe's pending kinds warn, as the pending-demos test checks)
  const ours = (w: string) => mineIds === null || mineIds.some((id) => w.includes(` on "${id}" `));
  expect(warnings.filter((w) => probe.warning.test(w) && ours(w)), warnings.join("\n")).toEqual([]);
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

/** Per column (park; zigzag and dot; block — or `splits`' columns): how many of the static shape's pixels `changed` holds for. */
function columnShares(still: PNG, changed: (i: number) => boolean, splits: readonly number[] = SPLITS): number[] {
  const w = still.width;
  return splits.slice(1).map((_, c) => {
    let shape = 0, hit = 0;
    for (let y = 0; y < still.height; y++) {
      for (let x = Math.floor(splits[c]! * w); x < Math.floor(splits[c + 1]! * w); x++) {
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

/** Below the floor (maplibre-gl 4 for Mercator): one "not drawn" warning per effect or scene, nothing attached, the static fallback on screen. */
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
  // one warning for each thing that declares itself (the demo's three layer effects, or its scene)
  expect(warnings.filter((w) => probe.warning.test(w)), warnings.join("\n")).toHaveLength(attached.length);
  expect(warnings.find((w) => probe.warning.test(w))).toMatch(/not drawn/);
  const img = await shot(page);
  const ink = share(img, probe.ink, probe.region);
  console.log(`[contract] ${cell.kind} × ${cell.projection} on ${VENDOR_VERSION} (below ${cell.floor}): ink ${fmt(ink)}, the static fallback`);
  expect(ink, "the static fallback renders (no effect ink)").toBeLessThanOrEqual(probe.max);
  expect(errors, errors.join("\n")).toEqual([]);
}

// ---------------------------------------------------------------- the guide's examples

/**
 * The "Writing effects" guide's examples (ml-3mwb.7 U7, R13): each is a
 * demo in the matrix's `examples`, and each is asserted here.
 *
 * AE1 (doc=contract): `contract-shade`, registered once without `backend:`,
 * on the park (fill), the zigzag (line) and the block (fill-extrusion), in
 * contract.yaml's three columns (the write-once columns, COLUMNS), with a
 * `palette` pass over the scene. Without the pass (`screen=`) each column's
 * shape is the effect's colours; with it, every pixel is one of the
 * palette's four inks, and each is the ink nearest to what the layers drew
 * there — the pass ran over the shaded layers.
 *
 * AE2 (doc=neutral): `dash-along` reads i.along. On the line it draws
 * dashes, each darkening toward its end; on the fill, which has no
 * along-distance, i.along reads its neutral value 0, so the whole park is
 * the dash colour undimmed — and no warning says anything about it.
 */
const CONTRACT = EXAMPLES.find((e) => e.id === "write-once")!.demo;
const NEUTRAL = EXAMPLES.find((e) => e.id === "neutral-values")!.demo;
/** AE1 with a 3D Tiles mesh (ml-3mwb.7.17): tiles.yaml's four columns, the towers right-most. */
const TILES = EXAMPLES.find((e) => e.id === "tiles")!.demo;
const TILES_COLUMNS = [
  { layerId: "park", kind: "fill", backend: "fills" },
  { layerId: "zigzag", kind: "line", backend: "lines" },
  { layerId: "block", kind: "fill-extrusion", backend: "extrusions" },
  { layerId: "towers", kind: "3d-tiles", backend: "tiles" },
] as const;
const TILES_SPLITS = [0, 0.28, 0.51, TOWERS[0], 1];

/** contract-shade's colours, its stripes included (pinkish or tealish): no static layer of contract.yaml has them. */
const contractInk: Rgb = (r, g, b) => r - g > 40 || (g - r > 30 && b - r > 12);

/** The palette colour the pass prints for (r, g, b): the nearest, as palette with dither 0 picks it. */
function nearestInk(r: number, g: number, b: number): readonly [number, number, number] {
  let best: readonly [number, number, number] = PALETTE[0];
  let bestD = Infinity;
  for (const c of PALETTE) {
    const d = (r - c[0]) ** 2 + (g - c[1]) ** 2 + (b - c[2]) ** 2;
    if (d < bestD) [best, bestD] = [c, d];
  }
  return best;
}

const rgbAt = (img: PNG, i: number) => [img.data[i]!, img.data[i + 1]!, img.data[i + 2]!] as const;
const differs = (a: PNG, b: PNG) => (i: number) =>
  Math.abs(a.data[i]! - b.data[i]!) + Math.abs(a.data[i + 1]! - b.data[i + 1]!) + Math.abs(a.data[i + 2]! - b.data[i + 2]!) > 40;

/** The attached layer effects, with the backend each layer's type picked. */
const attachedWithBackend = (page: Page) =>
  page.evaluate(() =>
    (window as any).__fx.effects().map((e: any) => ({ layerId: e.layerId, type: e.type, active: e.active, reason: e.reason, backend: e.backend, customLayerId: e.handle?.customLayerId }))
  );

/** Below the floor: every effect (and the scene) declares absence with its warning, and the frame is the static one. */
async function guideExampleAbsent(
  page: Page,
  { errors, warnings }: { errors: string[]; warnings: string[] },
  demo: { page: string; query: string },
  still: PNG,
  layers: number,
  scenes: number,
  splits: readonly number[]
) {
  await open(page, demo);
  await page.evaluate(() => new Promise((r) => setTimeout(r, 500)));
  const state = await fxState(page);
  expect(state.effects).toHaveLength(layers);
  expect(state.scenes).toHaveLength(scenes);
  for (const a of [...state.effects, ...state.scenes]) {
    expect(a.active).toBe(false);
    expect(a.reason).toMatch(/maplibre-gl 5/);
  }
  expect(state.fxLayers, "no effect layer is added").toEqual([]);
  expect(warnings.filter((w) => LAYER_WARNING.test(w)), warnings.join("\n")).toHaveLength(layers);
  expect(warnings.filter((w) => w.startsWith("[effects] screen pass not drawn")), warnings.join("\n")).toHaveLength(scenes);
  expect(warnings.join("\n")).not.toMatch(/\bml-[a-z0-9]/);
  const live = await shot(page);
  const shares = columnShares(still, differs(live, still), splits);
  console.log(`[guide] ${demo.query} on ${VENDOR_VERSION} (below 5): changed ${shares.map(fmt).join(", ")}, the static fallback`);
  for (const s of shares) expect(s, "the static fallback").toBeLessThan(0.01);
  expect(errors, errors.join("\n")).toEqual([]);
}

test.describe("the guide's examples (ml-3mwb.7 U7)", () => {
  test("AE1: one effect shades a fill, a line and an extrusion, and the screen pass runs over them (doc=contract)", async ({ page }) => {
    const seen = await guard(page);
    const { errors, warnings } = seen;
    await open(page, CONTRACT, "fx=0");
    const still = await shot(page);
    if (VENDOR_MAJOR < 5) return guideExampleAbsent(page, seen, CONTRACT, still, 3, 1, SPLITS);

    // the layers as the one effect draws them: no pass
    await open(page, CONTRACT, "screen=");
    const effects = await attachedWithBackend(page);
    expect(effects).toHaveLength(3);
    for (const { layerId, backend } of COLUMNS) {
      const fx = effects.find((e: any) => e.layerId === layerId);
      expect(fx, `contract-shade attached to ${layerId}`).toBeDefined();
      expect(fx.type).toBe("contract-shade");
      expect(fx.active, `${layerId}: ${fx.reason}`).toBe(true);
      expect(fx.backend, `${layerId} is drawn by the backend its type picks`).toBe(backend);
    }
    const drawn = await shot(page);
    const shaded = columnShares(still, (i) => contractInk(...rgbAt(drawn, i)));
    console.log(`[guide] AE1 on ${VENDOR_VERSION}: contract-shade over ${COLUMNS.map((c, k) => `${c.kind} ${fmt(shaded[k]!)}`).join(", ")}`);
    for (const [k, c] of COLUMNS.entries()) expect(shaded[k], `${c.kind}: the one effect shades the shape`).toBeGreaterThan(0.8);
    expect(share(still, contractInk), "the static fallback has none of the effect's colours").toBeLessThan(0.0005);

    // the document as written: the palette pass over the scene
    await open(page, CONTRACT);
    const state = await fxState(page);
    expect(state.scenes, "the scene is attached").toHaveLength(1);
    expect(state.scenes[0]!.active, state.scenes[0]!.reason).toBe(true);
    expect(state.screen, "the pass is placed").toBe(1);
    const pass = state.order.findIndex((id) => id.startsWith("::fx-screen"));
    expect(pass, state.order.join(", ")).toBeGreaterThan(-1);
    for (const fx of state.effects) {
      expect(fx.active, `${fx.layerId}: ${fx.reason}`).toBe(true);
      expect(state.order.indexOf(fx.customLayerId!), `${fx.layerId}'s effect draws before the pass`).toBeLessThan(pass);
    }
    const printed = await shot(page);
    let inks = 0, agree = 0;
    for (let i = 0; i < printed.data.length; i += 4) {
      const [r, g, b] = rgbAt(printed, i);
      if (PALETTE.some((c) => near(c, 1)(r, g, b))) inks++;
      if (near(nearestInk(...rgbAt(drawn, i)), 2)(r, g, b)) agree++;
    }
    const n = printed.width * printed.height;
    const stripes = columnShares(still, (i) => { const [r, g, b] = rgbAt(printed, i); return near(PALETTE[1])(r, g, b) || near(PALETTE[2])(r, g, b); });
    console.log(`[guide] AE1 pass on ${VENDOR_VERSION}: ${fmt(inks / n)} of the frame in the palette's inks, ${fmt(agree / n)} the ink nearest the shaded frame; pink or teal over ${stripes.map(fmt).join(", ")}`);
    expect(inks / n, "every pixel is one of the palette's inks").toBeGreaterThan(0.99);
    expect(agree / n, "each pixel is the ink nearest what the layers drew there").toBeGreaterThan(0.95);
    for (const [k, c] of COLUMNS.entries()) expect(stripes[k], `${c.kind}: the effect's stripes survive the pass`).toBeGreaterThan(0.3);
    expect(warnings.filter((w) => LAYER_WARNING.test(w) || w.startsWith("[effects] screen pass not drawn")), warnings.join("\n")).toEqual([]);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("AE1 with a 3D Tiles mesh: one effect shades a fill, a line, an extrusion and the mesh, each through its own backend, and the screen pass runs over them (doc=tiles)", async ({ page }) => {
    const seen = await guard(page);
    const { errors, warnings } = seen;
    await open(page, TILES, "fx=0");
    const still = await shot(page);
    if (!atLeast(VENDOR_VERSION, "5.24.0")) {
      // below the 3D Tiles floor the towers are their fallback: (an extrusion) and, below 5, every effect declares absence
      expect(await page.evaluate(() => (window as any).__fx.map.getLayer("towers")?.type)).toBe("fill-extrusion");
      if (VENDOR_MAJOR < 5) return guideExampleAbsent(page, seen, TILES, still, 4, 1, TILES_SPLITS);
    }
    await open(page, TILES, "screen=");
    const effects = await attachedWithBackend(page);
    expect(effects).toHaveLength(4);
    for (const { layerId, backend } of TILES_COLUMNS) {
      const fx = effects.find((e: any) => e.layerId === layerId);
      expect(fx, `contract-shade attached to ${layerId}`).toBeDefined();
      expect(fx.type).toBe("contract-shade");
      expect(fx.active, `${layerId}: ${fx.reason}`).toBe(true);
      expect(fx.backend, `${layerId} is drawn by the backend its type picks`).toBe(backend);
    }
    const drawn = await shot(page);
    // the fill, the line and the extrusion as on doc=contract; the towers by the strict inks (the static mesh is orange)
    const shaded = columnShares(still, (i) => contractInk(...rgbAt(drawn, i)), TILES_SPLITS);
    const towers = columnShares(still, (i) => tilesInk(...rgbAt(drawn, i)), TILES_SPLITS)[3]!;
    const towersStill = columnShares(still, (i) => tilesInk(...rgbAt(still, i)), TILES_SPLITS)[3]!;
    console.log(`[guide] AE1 + 3D Tiles on ${VENDOR_VERSION}: contract-shade over ${TILES_COLUMNS.map((c, k) => `${c.kind} ${fmt(k < 3 ? shaded[k]! : towers)}`).join(", ")}; the static mesh ${fmt(towersStill)}`);
    for (const [k, c] of TILES_COLUMNS.slice(0, 3).entries()) expect(shaded[k], `${c.kind}: the one effect shades the shape`).toBeGreaterThan(0.8);
    expect(towers, "the 3D Tiles mesh: the one effect's inks over its walls and tops").toBeGreaterThan(0.35);
    expect(towersStill, "the static mesh has none of them").toBeLessThan(0.01);
    expect(share(still, contractInk, [0, TOWERS[0]]), "the static layers have none of the effect's colours").toBeLessThan(0.0005);

    // the document as written: the palette pass over the scene, the mesh included
    await open(page, TILES);
    const state = await fxState(page);
    expect(state.scenes).toHaveLength(1);
    expect(state.scenes[0]!.active, state.scenes[0]!.reason).toBe(true);
    const pass = state.order.findIndex((id) => id.startsWith("::fx-screen"));
    expect(pass, state.order.join(", ")).toBeGreaterThan(-1);
    for (const fx of state.effects) {
      expect(fx.active, `${fx.layerId}: ${fx.reason}`).toBe(true);
      expect(state.order.indexOf(fx.customLayerId!), `${fx.layerId}'s effect draws before the pass`).toBeLessThan(pass);
    }
    const printed = await shot(page);
    let inks = 0;
    for (let i = 0; i < printed.data.length; i += 4) if (PALETTE.some((c) => near(c, 1)(...rgbAt(printed, i)))) inks++;
    const stripes = columnShares(still, (i) => { const [r, g, b] = rgbAt(printed, i); return near(PALETTE[1])(r, g, b) || near(PALETTE[2])(r, g, b); }, TILES_SPLITS);
    console.log(`[guide] AE1 + 3D Tiles pass on ${VENDOR_VERSION}: ${fmt(inks / (printed.width * printed.height))} in the palette's inks; pink or teal over ${stripes.map(fmt).join(", ")}`);
    expect(inks / (printed.width * printed.height), "every pixel is one of the palette's inks").toBeGreaterThan(0.99);
    for (const [k, c] of TILES_COLUMNS.entries()) expect(stripes[k], `${c.kind}: the effect's stripes survive the pass`).toBeGreaterThan(0.3);
    expect(warnings.filter((w) => LAYER_WARNING.test(w) || w.startsWith("[effects] screen pass not drawn")), warnings.join("\n")).toEqual([]);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("AE2: an effect that reads i.along, on a fill, reads along's neutral value 0 and draws without a warning (doc=neutral)", async ({ page }) => {
    const seen = await guard(page);
    const { errors, warnings } = seen;
    await open(page, NEUTRAL, "fx=0");
    const still = await shot(page);
    const HALVES = [0, 0.5, 1];
    if (VENDOR_MAJOR < 5) return guideExampleAbsent(page, seen, NEUTRAL, still, 2, 0, HALVES);
    await open(page, NEUTRAL);
    const effects = await attachedWithBackend(page);
    expect(effects.map((e: any) => [e.layerId, e.type, e.active, e.backend])).toEqual([
      ["park", "dash-along", true, "fills"],
      ["path", "dash-along", true, "lines"],
    ]);
    const live = await shot(page);
    // dash-along's dash colour #ffb000, undimmed: what t = fract(along / dash) = 0 draws
    const undimmed = near([0xff, 0xb0, 0x00], 1);
    const [fill, line] = columnShares(still, (i) => undimmed(...rgbAt(live, i)), HALVES);
    const [, gaps] = columnShares(still, (i) => { const [r, , b] = rgbAt(live, i); return b - r > 30; }, HALVES);
    const [, dashes] = columnShares(still, (i) => { const [r, , b] = rgbAt(live, i); return r - b > 100; }, HALVES);
    console.log(`[guide] AE2 on ${VENDOR_VERSION}: the fill ${fmt(fill!)} undimmed dash colour (along = 0); the line ${fmt(dashes!)} dash, ${fmt(gaps!)} gap, ${fmt(line!)} undimmed`);
    expect(fill, "the whole fill is the dash colour at along = 0").toBeGreaterThan(0.95);
    expect(dashes, "the line shows dashes").toBeGreaterThan(0.15);
    expect(gaps, "... and the gaps between them").toBeGreaterThan(0.15);
    expect(line, "along varies on the line, so its dashes darken toward their ends").toBeLessThan(0.3);
    expect(warnings, "no warning: an absent input is not an error").toEqual([]);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  // Every demo the matrix names — built cells', pending cells' (globe,
  // terrain: the effects declare absence there) and the examples' — opens
  // without a console error, and no warning names a bead.
  const demos = new Map<string, { page: string; query: string }>();
  for (const d of [...MATRIX.flatMap((c) => (c.demo ? [c.demo] : [])), ...EXAMPLES.map((e) => e.demo)]) demos.set(`${d.page}?${d.query}`, d);
  for (const [url, demo] of demos) {
    test(`the demo ${url} loads without a console error`, async ({ page }) => {
      const { errors, warnings } = await guard(page);
      await open(page, demo);
      expect(warnings.join("\n")).not.toMatch(/\bml-[a-z0-9]/);
      // (portable=bad is the one demo meant to warn: its own test is below)
      if (!demo.query.includes("portable=bad")) {
        expect(warnings.filter((w) => PORTABLE.test(w)), "no effect the demo registers leaves the portable GLSL subset").toEqual([]);
      }
      expect(errors, errors.join("\n")).toEqual([]);
    });
  }
});

// ------------------------------------------- pending globe and terrain demos

/**
 * The demos the pending globe and terrain cells use declare absence today.
 * Terrain (doc=contract&terrain=1): decided at attach — every layer effect
 * and screen pass attached but inactive, with the shared guard's wording (a
 * pending cell names the capability it lacks, a projection below its floor
 * names the floor, maplibre-gl 4 the shared floor), no `::fx` layer. Globe
 * (doc=globe, doc=write-once at z4; the pending kinds there are the model,
 * the tiles and the circle): MapLibre draws the sphere, and every layer
 * effect of a kind whose globe cell is built — fills, lines and extrusions
 * (ml-chh.20) — draws, as do the screen passes; the circle, which no
 * backend draws, keeps its static layer. Either way each effect not drawn
 * shows its static layer and each such effect and absent scene warns
 * exactly once. Separate from
 * the matrix's cells, so those stay pure skips and the skip count stays the
 * pending count (AE5).
 */
const GUARD_REASON = new RegExp(
  "^(" +
    [
      "effects on (extrusions|fills|lines|the whole frame|3D Tiles meshes) are not available on (globe|terrain) yet",
      "terrain is not available for (extrusions|fills|lines|the whole frame|3D Tiles meshes) yet",
      "(globe|terrain) needs maplibre-gl [0-9.]+ or later \\(running [^)]+\\)",
      "maplibre-gl 5 or later is required( \\(running [^)]+\\))?",
      "effects on circle layers are not available yet",
    ].join("|") +
    ")$"
);
const SCREEN_WARNING = /^\[effects\] screen pass not drawn \(/;
const OPACITY: Record<string, string> = { fill: "fill-opacity", line: "line-opacity", "fill-extrusion": "fill-extrusion-opacity" };
/** True when every kind a layer of `type` draws is built on `projection`, at this leg's maplibre-gl. */
const builtOn = (type: string, projection: string) =>
  (KINDS_OF[type] ?? [type]).every((k) => MATRIX.some((c) => c.kind === k && c.projection === projection && c.status === "built" && atLeast(VENDOR_VERSION, c.floor)));

test.describe("pending globe and terrain demos declare absence (ml-3mwb.7 U3)", () => {
  const pending = new Map<string, { demo: { page: string; query: string }; projection: string }>();
  for (const c of MATRIX) {
    if (c.status === "pending" && c.projection !== "mercator" && c.demo) pending.set(`${c.demo.page}?${c.demo.query}`, { demo: c.demo, projection: c.projection });
  }
  test("the pending globe and terrain cells name demos", () => {
    expect(pending.size, "a globe and a terrain demo at least").toBeGreaterThanOrEqual(2);
  });
  for (const [url, { demo, projection }] of pending) {
    const frameBuilt = MATRIX.some((c) => c.kind === "frame" && c.projection === projection && c.status === "built" && atLeast(VENDOR_VERSION, c.floor));
    test(`${url}: every layer effect of a pending kind is inactive with the guard's reason and its static layer shown, a built kind's draws, the screen passes ${frameBuilt ? "drawn" : "absent"}, one warning each`, async ({ page }) => {
      const { errors, warnings } = await guard(page);
      await open(page, demo);
      await page.evaluate(() => new Promise((r) => setTimeout(r, 500)));
      const state = await fxState(page);
      const reasons = [...new Set([...state.effects, ...state.scenes].map((x) => x.reason))];
      console.log(`[contract] ${url} on ${VENDOR_VERSION}: ${state.effects.length} effects, ${state.scenes.length} scenes: ${reasons.join("; ")}`);
      expect(state.effects.length + state.scenes.length, "the demo attaches something to declare absent").toBeGreaterThan(0);
      const layers = await page.evaluate(
        ([ids, names]) => {
          const map = (window as any).__fx.map;
          return ids.map((id) => {
            const l = map.getLayer(id);
            const type = (l?.implementation?.layerType ?? l?.type) as string;
            return { type, opacity: names[type] ? map.getPaintProperty(id, names[type]) : undefined };
          });
        },
        [state.effects.map((e) => e.layerId), OPACITY] as const
      );
      // a kind whose cell is built on this projection draws (every layer kind × globe, ml-chh.20): active, its static layer hidden, no warning
      const drawn = state.effects.map((_, k) => builtOn(layers[k]!.type, projection));
      for (const [k, fx] of state.effects.entries()) {
        if (drawn[k]) {
          expect(fx.active, `${fx.type} on ${fx.layerId} draws on ${projection}: ${fx.reason}`).toBe(true);
          expect(layers[k]!.opacity, `${fx.layerId}'s static layer is hidden behind the effect`).toBe(0);
        } else {
          expect(fx.active, `${fx.type} on ${fx.layerId} is not drawn`).toBe(false);
          expect(fx.reason, `${fx.type} on ${fx.layerId}`).toMatch(GUARD_REASON);
          // its static layer as the document wrote it: not hidden behind an effect that draws nothing
          expect(layers[k]!.opacity, `${fx.layerId}'s static layer shows`).not.toBe(0);
        }
      }
      const absentFx = state.effects.filter((_, k) => !drawn[k]);
      const ownLayers = new Set(state.effects.map((e) => e.customLayerId).filter(Boolean));
      if (frameBuilt) {
        for (const scene of state.scenes) expect(scene.active, `the screen passes draw on ${projection}: ${scene.reason}`).toBe(true);
        if (state.scenes.length) expect(state.screen, "the passes are placed").toBeGreaterThan(0);
        expect(warnings.filter((w) => SCREEN_WARNING.test(w)), warnings.join("\n")).toEqual([]);
      } else {
        for (const scene of state.scenes) {
          expect(scene.active, "the screen passes are not drawn").toBe(false);
          expect(scene.reason).toMatch(GUARD_REASON);
        }
        expect(state.screen, "no screen pass is placed").toBe(0);
        expect(warnings.filter((w) => SCREEN_WARNING.test(w)), warnings.join("\n")).toHaveLength(state.scenes.length);
      }
      if (projection === "globe") {
        const variant = await page.evaluate(() => (window as any).__fx.variant());
        expect(variant, "MapLibre draws the sphere").not.toBe("mercator");
        // a layer effect suspended by the variant keeps its custom layer (drawing nothing): no other ::fx layer
        expect(state.fxLayers.filter((id) => !ownLayers.has(id) && !id.startsWith("::fx-screen")), state.order.join(", ")).toEqual([]);
      } else {
        expect(state.fxLayers, "no effect layer is in the style").toEqual([]);
      }
      // one "not drawn" warning per effect not drawn, naming its layer and reason
      const layerWarnings = warnings.filter((w) => LAYER_WARNING.test(w));
      expect(layerWarnings, warnings.join("\n")).toHaveLength(absentFx.length);
      for (const fx of absentFx) {
        const mine = layerWarnings.filter((w) => w.includes(` on "${fx.layerId}" is not drawn (${fx.reason})`));
        expect(mine, `${fx.layerId}: one warning, with its reason`).toHaveLength(1);
      }
      expect(warnings.join("\n")).not.toMatch(/\bml-[a-z0-9]/);
      expect(errors, errors.join("\n")).toEqual([]);
    });
  }
});

// ------------------------------------------------ the street-zoom rule

/**
 * The street-zoom rule (ml-chh.20, plan Finding 1): an effect decides by
 * the projection variant MapLibre draws, not the projection type. A globe
 * map draws the `mercator` variant from about z12 up, so the guide's first
 * example with `projection=globe` at z16.2 draws every built kind as on
 * Mercator (the same probes as the Mercator cells). Zoomed out to z4 the
 * sphere shows, and every kind keeps drawing — the fill, the line and the
 * extrusion effects, whose globe cells are built (U3–U5): active, their
 * static layers hidden, their tiles drawn, no warning. Zoomed back in,
 * every kind draws again, still without a warning.
 */
/** The matrix's example for R7 at street zoom: doc=contract&projection=globe&screen=. */
const STREET = EXAMPLES.find((e) => e.id === "globe-street-zoom")!.demo;
const STREET_KINDS = [
  { layerId: "park", opacity: "fill-opacity", probes: ["fill"] },
  { layerId: "zigzag", opacity: "line-opacity", probes: ["line"] },
  { layerId: "block", opacity: "fill-extrusion-opacity", probes: ["wall", "roof"] },
] as const;

test.describe("the street-zoom rule: a globe map draws where MapLibre renders flat (ml-chh.20)", () => {
  test("doc=contract&projection=globe: every built kind draws at z16.2; at z4, on the sphere, every kind still draws, no warning; back at z16.2 each draws again", async ({ page }) => {
    const GLOBE_FLOOR = MATRIX.find((c) => c.kind === "fill" && c.projection === "globe")!.floor;
    test.skip(!atLeast(VENDOR_VERSION, GLOBE_FLOOR), `a globe map needs maplibre-gl ${GLOBE_FLOOR} (running ${VENDOR_VERSION})`);
    // three camera moves, each waiting for every kind to build and draw (43 s alone on 5.24, past 90 s on a loaded box)
    test.setTimeout(180_000);
    const { errors, warnings } = await guard(page);
    await open(page, STREET);
    const variant = () => page.evaluate(() => (window as any).__fx.variant());
    const zoomTo = (zoom: number) =>
      page.evaluate(async (z) => {
        const s = (window as any).__fx;
        s.map.jumpTo({ zoom: z });
        await s.idle();
        await new Promise((r) => setTimeout(r, 300)); // the globe chunk's import, on the first sphere frame
        await s.idle();
        await s.whenEffectsReady();
        await s.idle();
      }, zoom);
    const drawsEveryKind = async (when: string) => {
      expect(await variant(), `${when}: MapLibre draws the globe flat`).toBe("mercator");
      const state = await fxState(page);
      for (const { layerId } of STREET_KINDS) {
        const fx = state.effects.find((e) => e.layerId === layerId)!;
        expect(fx.active, `${when}: ${layerId}: ${fx.reason}`).toBe(true);
        expect(fx.reason).toBeUndefined();
        expect(state.order, `${layerId}'s custom layer`).toContain(fx.customLayerId);
      }
      const live = await shot(page);
      for (const { probes } of STREET_KINDS) {
        for (const kind of probes) {
          const probe = PROBES[kind]!;
          const ink = share(live, probe.ink, probe.region);
          console.log(`[street-zoom] ${when} on ${VENDOR_VERSION}: ${kind} ink ${fmt(ink)}`);
          expect(ink, `${when}: the ${kind} effect draws`).toBeGreaterThanOrEqual(probe.min);
        }
      }
    };

    await drawsEveryKind("z16.2");
    expect(warnings.filter((w) => LAYER_WARNING.test(w)), warnings.join("\n")).toEqual([]);

    await zoomTo(4);
    expect(await variant(), "z4: MapLibre draws the sphere").not.toBe("mercator");
    const state = await fxState(page);
    const drawn = await page.evaluate(
      (kinds) => {
        const s = (window as any).__fx;
        return kinds.map(({ layerId, opacity }) => ({
          opacity: s.map.getPaintProperty(layerId, opacity),
          tiles: s.effects().find((e: any) => e.layerId === layerId)?.handle?.stats?.tilesDrawn ?? 0,
        }));
      },
      STREET_KINDS.map(({ layerId, opacity }) => ({ layerId, opacity }))
    );
    for (const [k, { layerId }] of STREET_KINDS.entries()) {
      const fx = state.effects.find((e) => e.layerId === layerId)!;
      expect(fx.active, `z4: ${layerId} draws on the sphere: ${fx.reason}`).toBe(true);
      expect(fx.reason).toBeUndefined();
      expect(drawn[k]!.opacity, `z4: ${layerId}'s static layer is hidden behind the effect`).toBe(0);
    }
    expect(warnings.filter((w) => LAYER_WARNING.test(w)), warnings.join("\n")).toEqual([]);

    await zoomTo(16.2);
    await drawsEveryKind("back at z16.2");
    expect(warnings.filter((w) => LAYER_WARNING.test(w)), "no warning at all").toEqual([]);
    expect(warnings.join("\n")).not.toMatch(/\bml-[a-z0-9]/);
    expect(errors, errors.join("\n")).toEqual([]);
  });
});

// ------------------------------------------------ no feature in view

/**
 * A GeoJSON effect with no feature in view (ml-6cc.1). MapLibre keeps no
 * bytes for a GeoJSON tile that holds none of the source's features, the
 * same as it would for every tile if `tile.latestRawTileData` went away —
 * the internal the backends guard by declaring absence after 30 frames of
 * loaded tiles without bytes. An empty tile is not that: it has nothing to
 * draw. So doc=contract opened over open water (z14 at 70°W 40°N, every
 * tile in view empty) and held there for 60 frames keeps the park, the
 * zigzag and the block effects active, with no warning; panned back to the
 * features, each draws. The same on doc=globe, on the sphere's edge of the
 * transition (z11.5 at 60.97°W 39.5°N) and back over the features at z4.
 * Below a kind's floor (maplibre-gl 4) the effects declare absence for the
 * floor, which the matrix cells cover: skipped.
 */
const EMPTY_KINDS = ["park", "zigzag", "block"] as const;

test.describe("a GeoJSON effect with no feature in view stays active (ml-6cc.1)", () => {
  /** Hold the view for `frames` rendered frames, then let the guard's deferred absence (a timeout) land. */
  const hold = (page: Page, frames: number) =>
    page.evaluate(async (n) => {
      const s = (window as any).__fx;
      for (let i = 0; i < n; i++) {
        s.map.triggerRepaint();
        await new Promise((r) => requestAnimationFrame(() => r(null)));
      }
      await new Promise((r) => setTimeout(r, 100));
      await s.idle();
    }, frames);
  const active = async (page: Page, when: string) => {
    const state = await fxState(page);
    for (const layerId of EMPTY_KINDS) {
      const fx = state.effects.find((e) => e.layerId === layerId);
      expect(fx, `${when}: an effect on ${layerId}`).toBeDefined();
      expect(fx!.active, `${when}: ${layerId}: ${fx!.reason}`).toBe(true);
    }
  };
  const moveTo = (page: Page, center: [number, number], zoom: number) =>
    page.evaluate(
      async ({ center, zoom }) => {
        const s = (window as any).__fx;
        s.map.jumpTo({ center, zoom });
        await s.idle();
        await new Promise((r) => setTimeout(r, 300)); // the globe chunk's import, on the first sphere frame
        await s.idle();
        await s.whenEffectsReady();
        await s.idle();
      },
      { center, zoom }
    );

  test("doc=contract opened where no feature is in view: every effect stays active for 60 frames, no warning; panned to the features each draws", async ({ page }) => {
    const floor = MATRIX.find((c) => c.kind === "fill" && c.projection === "mercator")!.floor;
    test.skip(!atLeast(VENDOR_VERSION, floor), `below the floor (maplibre-gl ${floor}, running ${VENDOR_VERSION}) the effects declare absence for it`);
    test.setTimeout(150_000);
    const { errors, warnings } = await guard(page);
    await open(page, { page: PAGE_PATH, query: "doc=contract&screen=" }, "z=14&lng=-70&lat=40");
    await hold(page, 60);
    await active(page, "no feature in view");
    expect(warnings.filter((w) => LAYER_WARNING.test(w)), warnings.join("\n")).toEqual([]);

    await moveTo(page, [-74.0039, 40.7056], 16.2);
    await active(page, "panned to the features");
    const live = await shot(page);
    for (const kind of ["fill", "line", "wall", "roof"]) {
      const probe = PROBES[kind]!;
      const ink = share(live, probe.ink, probe.region);
      console.log(`[empty tiles] doc=contract back over the features on ${VENDOR_VERSION}: ${kind} ink ${fmt(ink)}`);
      expect(ink, `the ${kind} effect draws`).toBeGreaterThanOrEqual(probe.min);
    }
    expect(warnings.filter((w) => w.startsWith("[effects]")), warnings.join("\n")).toEqual([]);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("doc=globe opened where no feature is in view (z11.5): every effect stays active for 60 frames, no warning; back over the features at z4 each draws its tiles", async ({ page }) => {
    const floor = MATRIX.find((c) => c.kind === "fill" && c.projection === "globe")!.floor;
    test.skip(!atLeast(VENDOR_VERSION, floor), `a globe map needs maplibre-gl ${floor} (running ${VENDOR_VERSION})`);
    test.setTimeout(150_000);
    const { errors, warnings } = await guard(page);
    await open(page, SPHERE, "z=11.5&lng=-60.97&lat=39.5");
    await hold(page, 60);
    await active(page, "no feature in view");
    expect(warnings.filter((w) => LAYER_WARNING.test(w)), warnings.join("\n")).toEqual([]);

    await moveTo(page, [-74, 40], 4);
    await active(page, "back over the features");
    const drawn = await page.evaluate(
      (ids) => ids.map((id) => (window as any).__fx.effects().find((e: any) => e.layerId === id)?.handle?.stats?.tilesDrawn ?? 0),
      [...EMPTY_KINDS]
    );
    console.log(`[empty tiles] doc=globe back over the features on ${VENDOR_VERSION}: tiles drawn ${drawn.join(", ")}`);
    for (const [k, layerId] of EMPTY_KINDS.entries()) expect(drawn[k], `${layerId} draws its tiles`).toBeGreaterThan(0);
    expect(warnings.filter((w) => LAYER_WARNING.test(w)), warnings.join("\n")).toEqual([]);
    expect(errors, errors.join("\n")).toEqual([]);
  });
});


// ------------------------------------------------ fills on the sphere

/**
 * Fills on the sphere (ml-chh.20 U3). The fill × globe cell above probes
 * doc=globe at z4. Here, on the same document without its palette pass:
 *
 * - mid-transition (z11.5, centred on the park; MapLibre's globe preset
 *   interpolates from the sphere at z11 to flat at z12): MapLibre draws
 *   neither the sphere nor the flat map but between them (its globe variant
 *   with a transition strictly between 0 and 1; on maplibre-gl 5.x a custom
 *   layer is handed the sphere, 1, until z12 — the transition pop fixed in
 *   6.4.1), and the fill effect draws there;
 * - the globe code is a lazy chunk (backends/globe.js, D5 as amended): the
 *   first sphere frame requests it once, and until it arrives the static
 *   fill shows — no warning, the effect active — then the effect draws;
 * - a Mercator map, and a globe map at street zoom (the mercator variant),
 *   never request it.
 */
const SPHERE = { page: PAGE_PATH, query: "doc=globe&screen=" };
/** The park's static green (#3a7d44), within anti-aliasing. */
const green: Rgb = (r, g, b) => Math.abs(r - 0x3a) + Math.abs(g - 0x7d) + Math.abs(b - 0x44) < 30;
const GLOBE_CHUNK = /\/backends\/globe[^/]*\.js(\?|$)/;

test.describe("fills on the sphere: the transition and the lazy globe chunk (ml-chh.20 U3)", () => {
  test.beforeEach(() => {
    const floor = MATRIX.find((c) => c.kind === "fill" && c.projection === "globe")!.floor;
    test.skip(!atLeast(VENDOR_VERSION, floor), `a globe map needs maplibre-gl ${floor} (running ${VENDOR_VERSION})`);
  });

  test("doc=globe at z11.5, mid-transition: the fill effect draws where its static fallback does not", async ({ page }) => {
    const { errors, warnings } = await guard(page);
    const at = async (extra = "") => {
      await open(page, SPHERE, extra);
      return page.evaluate(async () => {
        const s = (window as any).__fx;
        s.map.jumpTo({ center: [-85, 40], zoom: 11.5 });
        await s.idle();
        await new Promise((r) => setTimeout(r, 300));
        if (s.fx) await s.whenEffectsReady();
        await s.idle();
        return { variant: s.variant(), transition: s.transition() };
      });
    };
    const { variant, transition } = await at();
    console.log(`[sphere] z11.5 on ${VENDOR_VERSION}: variant ${variant}, transition ${transition}`);
    expect(variant, "MapLibre draws the transition, not the flat map").not.toBe("mercator");
    if (atLeast(VENDOR_VERSION, "6.4.1")) {
      expect(transition, "mid-transition").toBeGreaterThan(0.05);
      expect(transition, "mid-transition").toBeLessThan(0.95);
    } else {
      // maplibre-gl 5.x hands a custom layer the whole sphere until the map renders flat (the
      // transition pop, maplibre/maplibre-gl-js#8169, fixed in 6.4.1; the plan's Finding 8)
      expect(transition, "5.x: a custom layer is on the sphere until z12").toBe(1);
    }
    const fx = (await fxState(page)).effects.find((e) => e.layerId === "park")!;
    expect(fx.active, fx.reason).toBe(true);
    const live = await shot(page);
    await at("fx=0");
    const still = await shot(page);
    const [inkLive, inkStill] = [share(live, pink), share(still, pink)];
    console.log(`[sphere] z11.5 on ${VENDOR_VERSION}: fill ink ${fmt(inkLive)} with the effect, ${fmt(inkStill)} static`);
    expect(inkLive, "the fill effect draws mid-transition").toBeGreaterThanOrEqual(0.1);
    expect(inkStill, "the static fallback draws no ink").toBeLessThanOrEqual(0.0002);
    expect(warnings.filter((w) => w.includes(`on "park"`)), warnings.join("\n")).toEqual([]);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("the first sphere frame requests the globe chunk once and shows the static fill, without a warning, until it arrives; then the effect draws", async ({ page }) => {
    const { errors, warnings } = await guard(page);
    const requests: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    await page.route(GLOBE_CHUNK, async (route) => {
      requests.push(route.request().url());
      await held;
      await route.continue();
    });
    await page.goto(`${SPHERE.page}?${SPHERE.query}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => (window as any).__fx?.ready, undefined, { timeout: 60_000 });
    await expect.poll(() => requests.length, { timeout: 30_000 }).toBe(1);
    await page.evaluate(async () => {
      await (window as any).__fx.idle();
      await new Promise((r) => setTimeout(r, 300));
      document.getElementById("hud")?.style.setProperty("display", "none");
    });
    // held: the static fill shows, the effect is active and has said nothing
    const waiting = await page.evaluate(() => (window as any).__fx.map.getPaintProperty("park", "fill-opacity"));
    expect(waiting, "the static fill shows while the chunk loads").not.toBe(0);
    const fx = (await fxState(page)).effects.find((e) => e.layerId === "park")!;
    expect(fx.active, fx.reason).toBe(true);
    const before = await shot(page);
    console.log(`[sphere] chunk held on ${VENDOR_VERSION}: static green ${fmt(share(before, green, LEFT))}, ink ${fmt(share(before, pink, LEFT))}`);
    expect(share(before, green, LEFT), "the static fill draws").toBeGreaterThanOrEqual(0.01);
    expect(share(before, pink, LEFT), "the effect does not draw yet").toBeLessThanOrEqual(0.0002);
    expect(warnings.filter((w) => w.includes(`on "park"`)), warnings.join("\n")).toEqual([]);

    release();
    await page.evaluate(async () => {
      const s = (window as any).__fx;
      await s.whenEffectsReady();
      await s.idle();
      await new Promise((r) => setTimeout(r, 300));
      await s.idle();
    });
    expect(await page.evaluate(() => (window as any).__fx.map.getPaintProperty("park", "fill-opacity"))).toBe(0);
    const after = await shot(page);
    console.log(`[sphere] chunk loaded on ${VENDOR_VERSION}: ink ${fmt(share(after, pink, LEFT))}`);
    expect(share(after, pink, LEFT), "the effect draws once the chunk arrives").toBeGreaterThanOrEqual(PROBES.fill!.min);
    expect(requests, "requested once").toHaveLength(1);
    expect(warnings.filter((w) => w.includes(`on "park"`)), warnings.join("\n")).toEqual([]);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  // doc=lines: a Mercator page with only line effects (U4); doc=crosshatch, with only extrusion effects (U5)
  for (const demo of [{ page: PAGE_PATH, query: "doc=contract&screen=" }, STREET, { page: PAGE_PATH, query: "doc=lines" }, { page: PAGE_PATH, query: "doc=crosshatch" }]) {
    test(`${demo.query}: drawn flat (the mercator variant), the page never requests backends/globe*`, async ({ page }) => {
      const { errors } = await guard(page);
      const requests: string[] = [];
      page.on("request", (r) => {
        if (GLOBE_CHUNK.test(r.url())) requests.push(r.url());
      });
      await open(page, demo);
      const state = await fxState(page);
      expect(state.effects.length).toBeGreaterThan(0);
      for (const fx of state.effects) expect(fx.active, `${fx.layerId} draws: ${fx.reason}`).toBe(true);
      // pan and zoom about at street zoom: still flat
      await page.evaluate(async () => {
        const s = (window as any).__fx;
        for (const zoom of [15, 17, 16.2]) {
          s.map.jumpTo({ zoom });
          await s.idle();
        }
        await new Promise((r) => setTimeout(r, 300));
      });
      if (demo === STREET) expect(await page.evaluate(() => (window as any).__fx.variant())).toBe("mercator");
      expect(requests, requests.join("\n")).toEqual([]);
      expect(errors, errors.join("\n")).toEqual([]);
    });
  }
});

// ------------------------------------------------ lines on the sphere

/**
 * Lines on the sphere (ml-chh.20 U4). The line × globe cell above probes
 * doc=globe at z4. Here:
 *
 * - mid-transition (doc=globe at z11.5 on the zigzag), the line effect
 *   draws;
 * - doc=globe-lines (globe-lines.yaml: line effects alone, z4 around 58°N):
 *   the stroke along 60°N is as wide with the effect as the static line
 *   (fx=0) within ±1 px — on the sphere MapLibre widens a line by
 *   projectLineThickness and the effect's outset follows it; a translucent
 *   line across tile edges is never brighter than one coat (each tile draws
 *   only its own square, its segments cut on the grid sharing their
 *   corners); and the page, whose only effects are line effects, requests
 *   the lazy globe chunk once on its first sphere frame, showing the static
 *   lines without a warning until it arrives.
 */
/** The matrix's example for line effects alone on the sphere: doc=globe-lines. */
const LINES_SPHERE = EXAMPLES.find((e) => e.id === "globe-lines")!.demo;
/** A pixel's coverage by a white line over the ground (#14181c): 0 ground … 1 white. */
const coverage = (img: PNG, x: number, y: number) => {
  const i = (y * img.width + x) * 4;
  const l = (img.data[i]! + img.data[i + 1]! + img.data[i + 2]!) / 3;
  return Math.max(0, Math.min(1, (l - 24) / (255 - 24)));
};
const white: Rgb = (r, g, b) => r > 200 && g > 200 && b > 200;

test.describe("lines on the sphere: the transition, the stroke's width, tile edges and the lazy chunk (ml-chh.20 U4)", () => {
  test.beforeEach(() => {
    const floor = MATRIX.find((c) => c.kind === "line" && c.projection === "globe")!.floor;
    test.skip(!atLeast(VENDOR_VERSION, floor), `a globe map needs maplibre-gl ${floor} (running ${VENDOR_VERSION})`);
  });

  test("doc=globe at z11.5, mid-transition: the line effect draws where its static fallback does not", async ({ page }) => {
    const { errors, warnings } = await guard(page);
    const at = async (extra = "") => {
      await open(page, SPHERE, extra);
      return page.evaluate(async () => {
        const s = (window as any).__fx;
        s.map.jumpTo({ center: [-74, 40], zoom: 11.5 });
        await s.idle();
        await new Promise((r) => setTimeout(r, 300));
        if (s.fx) await s.whenEffectsReady();
        await s.idle();
        return { variant: s.variant(), transition: s.transition() };
      });
    };
    const { variant, transition } = await at();
    console.log(`[sphere] lines z11.5 on ${VENDOR_VERSION}: variant ${variant}, transition ${transition}`);
    expect(variant, "MapLibre draws the transition, not the flat map").not.toBe("mercator");
    if (atLeast(VENDOR_VERSION, "6.4.1")) {
      expect(transition, "mid-transition").toBeGreaterThan(0.05);
      expect(transition, "mid-transition").toBeLessThan(0.95);
    } else {
      expect(transition, "5.x: a custom layer is on the sphere until z12").toBe(1);
    }
    const fx = (await fxState(page)).effects.find((e) => e.layerId === "zigzag")!;
    expect(fx.active, fx.reason).toBe(true);
    const live = await shot(page);
    await at("fx=0");
    const still = await shot(page);
    const [inkLive, inkStill] = [share(live, pink), share(still, pink)];
    console.log(`[sphere] lines z11.5 on ${VENDOR_VERSION}: line ink ${fmt(inkLive)} with the effect, ${fmt(inkStill)} static`);
    expect(inkLive, "the line effect draws mid-transition").toBeGreaterThanOrEqual(PROBES.line!.min);
    expect(inkStill, "the static fallback draws no ink").toBeLessThanOrEqual(0.0002);
    expect(warnings.filter((w) => w.includes(`on "zigzag"`)), warnings.join("\n")).toEqual([]);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  /** doc=globe-lines drawn (or `fx=0`), with where its lines are on screen. */
  async function linesAt(page: Page, extra = "") {
    await open(page, LINES_SPHERE, extra);
    const at = await page.evaluate(() => {
      const s = (window as any).__fx;
      const p = (lng: number, lat: number) => {
        const q = s.map.project([lng, lat]);
        return [Math.round(q.x), Math.round(q.y)] as [number, number];
      };
      return {
        variant: s.variant() as string,
        parallel: [p(-70, 60), p(-57, 60), p(-44, 60)],
        edges: [p(-70, 62.5), p(-44, 62.5)],
        meridian: [p(-57, 53), p(-57, 58.5)],
      };
    });
    return { img: await shot(page), ...at };
  }

  test("doc=globe-lines at z4, ~60°N: the stroke is as wide with the effect as the static line, within ±1 px", async ({ page }) => {
    const { errors, warnings } = await guard(page);
    const live = await linesAt(page);
    expect(live.variant, "MapLibre draws the sphere").not.toBe("mercator");
    const fx = (await fxState(page)).effects.find((e) => e.layerId === "parallel")!;
    expect(fx.active, fx.reason).toBe(true);
    const still = await linesAt(page, "fx=0");
    /** The stroke's width in every third column of the middle half of the parallel: its summed coverage within ±24 px of the centre line there. */
    const widths = (img: PNG, [[x0, y0], [xm, ym], [x1, y1]]: Array<[number, number]>) => {
      const out: number[] = [];
      for (let x = Math.round((x0! + xm!) / 2); x <= Math.round((xm! + x1!) / 2); x += 3) {
        // the parallel bows on the sphere: its centre between the three points, by a parabola
        const t = (x - x0!) / (x1! - x0!);
        const yc = Math.round((1 - t) * (1 - 2 * t) * y0! + 4 * t * (1 - t) * ym! + t * (2 * t - 1) * y1!);
        let w = 0;
        for (let y = yc - 24; y <= yc + 24; y++) w += coverage(img, x, y);
        out.push(w);
      }
      return out;
    };
    const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1]!;
    const [wLive, wStill] = [widths(live.img, live.parallel), widths(still.img, still.parallel)];
    console.log(`[sphere] stroke at 60°N on ${VENDOR_VERSION}: ${median(wLive).toFixed(2)} px with the effect, ${median(wStill).toFixed(2)} px static (${wLive.length} columns)`);
    expect(median(wStill), "the static line is about its 6 px").toBeGreaterThan(4);
    expect(Math.abs(median(wLive) - median(wStill)), "the effect's stroke is the static line's width").toBeLessThanOrEqual(1);
    // column by column, not just in the middle
    for (let k = 0; k < wLive.length; k++) expect(Math.abs(wLive[k]! - wStill[k]!), `column ${k}`).toBeLessThanOrEqual(1);
    expect(warnings.filter((w) => LAYER_WARNING.test(w)), warnings.join("\n")).toEqual([]);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("doc=globe-lines: a translucent line across tile edges is never brighter than one coat (no tile draws its buffer twice)", async ({ page }) => {
    const { errors } = await guard(page);
    const live = await linesAt(page);
    const tiles = await page.evaluate(() => (window as any).__fx.effects().find((e: any) => e.layerId === "edges").handle.debug.drawnTiles());
    console.log(`[sphere] edges drawn from ${tiles.length} tiles: ${tiles.map((t: any) => `${t.z}/${t.x}/${t.y}`).join(" ")}`);
    expect(tiles.length, "the translucent line spans several tiles").toBeGreaterThanOrEqual(2);
    const still = await linesAt(page, "fx=0");
    /** The brightest coverage along each part, within ±12 px across it. */
    const brightest = (img: PNG, { edges, meridian }: { edges: Array<[number, number]>; meridian: Array<[number, number]> }) => {
      let along = 0, down = 0;
      const [[ex0, ey0], [ex1, ey1]] = edges as [[number, number], [number, number]];
      // a parallel bows away from the pole between its ends: up to ~48 px below the chord joining them
      for (let x = ex0 + 6; x <= ex1 - 6; x++) {
        const yc = Math.round(ey0 + ((ey1 - ey0) * (x - ex0)) / (ex1 - ex0));
        for (let y = yc - 12; y <= yc + 48; y++) along = Math.max(along, coverage(img, x, y));
      }
      const [[mx, my0], [, my1]] = meridian as [[number, number], [number, number]];
      for (let y = Math.min(my0, my1) + 6; y <= Math.max(my0, my1) - 6; y++) {
        for (let x = mx - 12; x <= mx + 12; x++) down = Math.max(down, coverage(img, x, y));
      }
      return [along, down];
    };
    const [live1, live2] = brightest(live.img, live);
    const [still1, still2] = brightest(still.img, still);
    console.log(`[sphere] translucent line on ${VENDOR_VERSION}: brightest ${live1.toFixed(3)} / ${live2.toFixed(3)} with the effect, ${still1.toFixed(3)} / ${still2.toFixed(3)} static`);
    for (const b of [live1, live2]) {
      expect(b, "the translucent line draws").toBeGreaterThan(0.4);
      // one coat is 0.5; two would be 0.75
      expect(b, "no pixel drawn twice").toBeLessThan(0.58);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("doc=globe-lines, only line effects: the first sphere frame requests the globe chunk once and shows the static lines, without a warning, until it arrives; then the effect draws", async ({ page }) => {
    const { errors, warnings } = await guard(page);
    const requests: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    await page.route(GLOBE_CHUNK, async (route) => {
      requests.push(route.request().url());
      await held;
      await route.continue();
    });
    await page.goto(`${LINES_SPHERE.page}?${LINES_SPHERE.query}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => (window as any).__fx?.ready, undefined, { timeout: 60_000 });
    await expect.poll(() => requests.length, { timeout: 30_000 }).toBe(1);
    await page.evaluate(async () => {
      await (window as any).__fx.idle();
      await new Promise((r) => setTimeout(r, 300));
      document.getElementById("hud")?.style.setProperty("display", "none");
    });
    const opacity = () => page.evaluate(() => (window as any).__fx.map.getPaintProperty("parallel", "line-opacity"));
    expect(await opacity(), "the static line shows while the chunk loads").not.toBe(0);
    const state = await fxState(page);
    for (const fx of state.effects) expect(fx.active, `${fx.layerId}: ${fx.reason}`).toBe(true);
    const before = await shot(page);
    expect(share(before, white), "the static lines draw").toBeGreaterThan(0.0005);
    expect(warnings.filter((w) => LAYER_WARNING.test(w)), warnings.join("\n")).toEqual([]);

    release();
    await page.evaluate(async () => {
      const s = (window as any).__fx;
      await s.whenEffectsReady();
      await s.idle();
      await new Promise((r) => setTimeout(r, 300));
      await s.idle();
    });
    expect(await opacity(), "the effect draws in the static line's place").toBe(0);
    const after = await shot(page);
    console.log(`[sphere] lines chunk on ${VENDOR_VERSION}: white ${fmt(share(before, white))} static, ${fmt(share(after, white))} with the effect`);
    expect(share(after, white), "the effect draws the line once the chunk arrives").toBeGreaterThan(0.0005);
    expect(requests, "requested once").toHaveLength(1);
    expect(warnings.filter((w) => LAYER_WARNING.test(w)), warnings.join("\n")).toEqual([]);
    expect(errors, errors.join("\n")).toEqual([]);
  });
});

// ------------------------------------------------ extrusions on the sphere

/**
 * Extrusions on the sphere (ml-chh.20 U5). The wall × globe and the
 * roof × globe cells above probe doc=globe at z4. Here, on the same document
 * without its palette pass (the block 4° wide and 300 km tall, across the
 * z4 tile edge at 40.98°N):
 *
 * - mid-transition (z11.5 on the block), the extrusion effect draws;
 * - the depth prepass leaves no z-fighting: the frame with it is the frame
 *   without it (its `invariant gl_Position` is the colour pass's on the
 *   globe variant too);
 * - the block across the tile edge is drawn from both tiles, each wall cut
 *   at the edge stitched end to end (one parametrisation, every piece
 *   patched — its grid cuts too);
 * - a block on the far side, past the limb, draws as MapLibre's static
 *   block does (D7: `projectTileFor3D`, no far-side clip of our own): the
 *   same silhouette;
 * - doc=globe&only=block, a page whose only effects are extrusions,
 *   requests the lazy globe chunk once on its first sphere frame and shows
 *   the static block, without a warning, until it arrives; doc=crosshatch,
 *   a Mercator page with only extrusion effects, never requests it.
 *
 * Ground shadows on a globe map (D3): e2e/effects-shadows.spec.ts test 13.
 */
const BLOCK_ONLY = { page: PAGE_PATH, query: "doc=globe&screen=&only=block" };
/** The block's static grey (#9a9a9a, its lit roof), within shading. */
const grey: Rgb = (r, g, b) => Math.abs(r - g) < 8 && Math.abs(g - b) < 8 && r > 120 && r < 200;

test.describe("extrusions on the sphere: the transition, the depth prepass, tile edges, the far side and the lazy chunk (ml-chh.20 U5)", () => {
  test.beforeEach(() => {
    const floor = MATRIX.find((c) => c.kind === "wall" && c.projection === "globe")!.floor;
    test.skip(!atLeast(VENDOR_VERSION, floor), `a globe map needs maplibre-gl ${floor} (running ${VENDOR_VERSION})`);
  });

  test("doc=globe at z11.5, mid-transition: the extrusion effect draws where its static fallback does not", async ({ page }) => {
    const { errors, warnings } = await guard(page);
    const at = async (extra = "") => {
      await open(page, SPHERE, extra);
      return page.evaluate(async () => {
        const s = (window as any).__fx;
        s.map.jumpTo({ center: [-60.97, 39.5], zoom: 11.5 });
        await s.idle();
        await new Promise((r) => setTimeout(r, 300));
        if (s.fx) await s.whenEffectsReady();
        await s.idle();
        return { variant: s.variant(), transition: s.transition() };
      });
    };
    const { variant, transition } = await at();
    console.log(`[sphere] extrusions z11.5 on ${VENDOR_VERSION}: variant ${variant}, transition ${transition}`);
    expect(variant, "MapLibre draws the transition, not the flat map").not.toBe("mercator");
    if (atLeast(VENDOR_VERSION, "6.4.1")) {
      expect(transition, "mid-transition").toBeGreaterThan(0.05);
      expect(transition, "mid-transition").toBeLessThan(0.95);
    } else {
      // the 5.x transition pop (maplibre/maplibre-gl-js#8169, fixed in 6.4.1)
      expect(transition, "5.x: a custom layer is on the sphere until z12").toBe(1);
    }
    const fx = (await fxState(page)).effects.find((e) => e.layerId === "block")!;
    expect(fx.active, fx.reason).toBe(true);
    const live = await shot(page);
    await at("fx=0");
    const still = await shot(page);
    // at z11.5, 2.6 km east of the block: its east wall, seen from outside, below the camera
    const [inkLive, inkStill] = [share(live, teal), share(still, teal)];
    console.log(`[sphere] extrusions z11.5 on ${VENDOR_VERSION}: wall ink ${fmt(inkLive)} with the effect, ${fmt(inkStill)} static`);
    expect(inkLive, "the extrusion effect draws mid-transition").toBeGreaterThanOrEqual(0.1);
    expect(inkStill, "the static fallback draws no ink").toBeLessThanOrEqual(0.0002);
    expect(warnings.filter((w) => w.includes(`on "block"`)), warnings.join("\n")).toEqual([]);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("doc=globe at z4: the depth prepass leaves no z-fighting — the frame is the frame drawn without it", async ({ page }) => {
    const { errors } = await guard(page);
    await open(page, BLOCK_ONLY);
    expect(await page.evaluate(() => (window as any).__fx.variant()), "MapLibre draws the sphere").not.toBe("mercator");
    const withPrepass = await shot(page);
    await open(page, BLOCK_ONLY, "prepass=0");
    const without = await shot(page);
    const block = share(withPrepass, (r, g, b) => pink(r, g, b) || teal(r, g, b), RIGHT);
    let diff = 0;
    for (let i = 0; i < withPrepass.data.length; i += 4) {
      if (Math.abs(withPrepass.data[i]! - without.data[i]!) + Math.abs(withPrepass.data[i + 1]! - without.data[i + 1]!) + Math.abs(withPrepass.data[i + 2]! - without.data[i + 2]!) > 6) diff++;
    }
    console.log(`[sphere] prepass on ${VENDOR_VERSION}: block ink ${fmt(block)}, ${diff} px differ without the prepass`);
    expect(block, "the block draws").toBeGreaterThan(PROBES.wall!.min);
    // z-fighting would leave speckles of the ground (or the colour pass rejected) across the block
    expect(diff, "the prepass changes no pixel").toBeLessThanOrEqual(20);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("doc=globe at z4: the block across the tile edge is drawn from both tiles, each wall cut there stitched end to end", async ({ page }) => {
    const { errors, warnings } = await guard(page);
    await open(page, BLOCK_ONLY);
    const report = await page.evaluate(() => {
      const fx = (window as any).__fx.effects().find((e: any) => e.layerId === "block");
      return { tiles: fx.handle.debug.drawnTiles(), groups: fx.handle.debug.seams(), stats: { ...fx.handle.stats } };
    });
    const crossTile = report.groups.filter((g: any) => new Set(g.members.map((m: any) => m.meshKey.split("~")[0])).size > 1);
    console.log(
      `[sphere] tile edge on ${VENDOR_VERSION}: tiles ${report.tiles.map((t: any) => `${t.z}/${t.x}/${t.y}`).join(" ")}, ` +
        `${crossTile.length} walls across tiles, ${report.stats.seamWallsPatched} patched`
    );
    expect(report.tiles.length, "the block is drawn from two tiles").toBeGreaterThanOrEqual(2);
    expect(new Set(report.tiles.map((t: any) => t.y)).size, "on both sides of the edge").toBe(2);
    // the subdivided meshes of the sphere (…~g) carry the seams
    expect(report.groups.some((g: any) => g.members.some((m: any) => m.meshKey.includes("~"))), "the sphere's meshes are cut on the grid").toBe(true);
    expect(crossTile.length, "the east and west walls cross the edge").toBeGreaterThanOrEqual(2);
    for (const g of crossTile) {
      const ms = [...g.members].filter((m: any) => m.meshKey.includes("~")).sort((a: any, b: any) => a.uA - b.uA);
      for (const m of ms) {
        expect(m.patched, m.meshKey).toBe(true);
        expect(m.metres).toBeCloseTo(ms[0].metres, 0);
      }
      for (let i = 1; i < ms.length; i++) {
        if (ms[i].meshKey === ms[i - 1].meshKey) continue;
        expect(Math.abs(ms[i].uA - ms[i - 1].uB), "the pieces abut at the edge").toBeLessThan(2e-3);
      }
    }
    expect(warnings.filter((w) => LAYER_WARNING.test(w)), warnings.join("\n")).toEqual([]);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("a block on the far side, past the limb, draws as MapLibre's static block does (D7): the same silhouette", async ({ page }) => {
    const { errors } = await guard(page);
    // z1.6 centred 88° east of the block: the block stands on the limb, its foot behind the globe
    const far = "z=1.6&lng=25&lat=39.5";
    const near = (a: PNG, b: PNG, i: number) => Math.abs(a.data[i]! - b.data[i]!) + Math.abs(a.data[i + 1]! - b.data[i + 1]!) + Math.abs(a.data[i + 2]! - b.data[i + 2]!) < 12;
    const paint = (p: object) => `paint=${encodeURIComponent(JSON.stringify(p))}`;
    await open(page, BLOCK_ONLY, `${far}&fx=0&${paint({ "fill-extrusion-opacity": 0 })}`);
    const empty = await shot(page);
    // white, so that MapLibre's shaded walls stand out from the space around the globe
    await open(page, BLOCK_ONLY, `${far}&fx=0&${paint({ "fill-extrusion-color": "#ffffff" })}`);
    const still = await shot(page);
    await open(page, BLOCK_ONLY, `${far}&${paint({ "fill-extrusion-color": "#ffffff" })}`);
    const live = await shot(page);
    expect((await fxState(page)).effects[0]!.active).toBe(true);
    // the silhouette: where a frame differs from the one without the block
    let a = 0, b = 0, both = 0;
    for (let i = 0; i < live.data.length; i += 4) {
      const inLive = !near(live, empty, i), inStill = !near(still, empty, i);
      if (inLive) a++;
      if (inStill) b++;
      if (inLive && inStill) both++;
    }
    const iou = both / Math.max(1, a + b - both);
    console.log(`[sphere] far side on ${VENDOR_VERSION}: silhouette ${a} px with the effect, ${b} px static, IoU ${iou.toFixed(3)}`);
    expect(b, "MapLibre draws part of the block past the limb").toBeGreaterThan(100);
    expect(iou, "the effect's block covers what the static block covers").toBeGreaterThan(0.85);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("doc=globe&only=block, only extrusion effects: the first sphere frame requests the globe chunk once and shows the static block, without a warning, until it arrives; then the effect draws", async ({ page }) => {
    const { errors, warnings } = await guard(page);
    const requests: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    await page.route(GLOBE_CHUNK, async (route) => {
      requests.push(route.request().url());
      await held;
      await route.continue();
    });
    await page.goto(`${BLOCK_ONLY.page}?${BLOCK_ONLY.query}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => (window as any).__fx?.ready, undefined, { timeout: 60_000 });
    await expect.poll(() => requests.length, { timeout: 30_000 }).toBe(1);
    await page.evaluate(async () => {
      await (window as any).__fx.idle();
      await new Promise((r) => setTimeout(r, 300));
      document.getElementById("hud")?.style.setProperty("display", "none");
    });
    const opacity = () => page.evaluate(() => (window as any).__fx.map.getPaintProperty("block", "fill-extrusion-opacity"));
    expect(await opacity(), "the static block shows while the chunk loads").not.toBe(0);
    const fx = (await fxState(page)).effects.find((e) => e.layerId === "block")!;
    expect(fx.active, fx.reason).toBe(true);
    const before = await shot(page);
    const ink = (img: PNG) => share(img, (r, g, b) => pink(r, g, b) || teal(r, g, b), RIGHT);
    console.log(`[sphere] extrusions chunk held on ${VENDOR_VERSION}: static grey ${fmt(share(before, grey, RIGHT))}, ink ${fmt(ink(before))}`);
    expect(share(before, grey, RIGHT), "the static block draws").toBeGreaterThanOrEqual(0.01);
    expect(ink(before), "the effect does not draw yet").toBeLessThanOrEqual(0.0002);
    expect(warnings.filter((w) => LAYER_WARNING.test(w)), warnings.join("\n")).toEqual([]);

    release();
    await page.evaluate(async () => {
      const s = (window as any).__fx;
      await s.whenEffectsReady();
      await s.idle();
      await new Promise((r) => setTimeout(r, 300));
      await s.idle();
    });
    expect(await opacity(), "the effect draws in the static block's place").toBe(0);
    const after = await shot(page);
    console.log(`[sphere] extrusions chunk loaded on ${VENDOR_VERSION}: ink ${fmt(ink(after))}`);
    expect(ink(after), "the effect draws once the chunk arrives").toBeGreaterThanOrEqual(PROBES.wall!.min);
    expect(requests, "requested once").toHaveLength(1);
    expect(warnings.filter((w) => LAYER_WARNING.test(w)), warnings.join("\n")).toEqual([]);
    expect(errors, errors.join("\n")).toEqual([]);
  });
});

// ------------------------------------------------ the portable GLSL subset

/**
 * The portable GLSL subset, checked at registration: an effect outside it
 * still registers and draws, and the console names each construct once with
 * its line in the effect's own fragment (the guide's "The portable GLSL
 * subset"). The demo is portable=bad: portable-bad, with an #extension, a
 * precision statement and gl_FragCoord, on every effect layer of
 * doc=contract (without its pass). And the page's own effects — the
 * built-ins, one effect per look unpinned, every probe — warn nothing.
 */
const PORTABLE = /^\[effects\] effect "([^"]+)" leaves the portable GLSL subset: (.+?) — /;
/** The matrix's example for R5: doc=contract&portable=bad. */
const PORTABLE_BAD = EXAMPLES.find((e) => e.id === "portable-subset")!.demo;

test.describe("the portable GLSL subset (warnings at registration)", () => {
  test("portable: an effect outside the subset registers and draws; the console names #extension, precision mediump and gl_FragCoord once each, with their lines (portable=bad)", async ({ page }) => {
    const { errors, warnings } = await guard(page);
    await open(page, PORTABLE_BAD, "screen=&fx=0");
    const still = await shot(page);
    await open(page, PORTABLE_BAD, "screen=");
    await expect.poll(() => warnings.filter((w) => PORTABLE.test(w)).length).toBeGreaterThanOrEqual(3);
    await page.evaluate(() => new Promise((r) => setTimeout(r, 300)));
    const portable = warnings.filter((w) => PORTABLE.test(w)).map((w) => PORTABLE.exec(w)!.slice(1, 3));
    console.log(`[portable] portable=bad on ${VENDOR_VERSION}: ${portable.map(([, c]) => c).join("; ")}`);
    expect(portable).toEqual([
      ["portable-bad", "#extension (line 2)"],
      ["portable-bad", "precision mediump float (line 4)"],
      ["portable-bad", "gl_FragCoord (line 6)"],
    ]);
    expect(warnings.find((w) => w.includes("gl_FragCoord"))).toContain("read i.screen instead");
    expect(warnings.join("\n")).not.toMatch(/\bml-[a-z0-9]/);
    const state = await fxState(page);
    expect(state.effects.map((e) => e.type)).toEqual(["portable-bad", "portable-bad", "portable-bad"]);
    if (VENDOR_MAJOR >= 5) {
      // a warning, not a refusal: the effect draws its stripes on every layer
      for (const fx of state.effects) expect(fx.active, `${fx.layerId}: ${fx.reason}`).toBe(true);
      const live = await shot(page);
      const ink = share(live, pink);
      console.log(`[portable] portable-bad draws ${fmt(ink)} pink (the static fallback ${fmt(share(still, pink))})`);
      expect(ink, "portable-bad draws").toBeGreaterThan(0.02);
      expect(share(still, pink), "the static fallback has none of its pink").toBeLessThan(0.0005);
      expect(warnings.filter((w) => LAYER_WARNING.test(w)), warnings.join("\n")).toEqual([]);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("portable: nothing the page registers on doc=write-once — the built-ins, one effect per look unpinned, every probe — leaves the subset", async ({ page }) => {
    const { errors, warnings } = await guard(page);
    await open(page, WRITE_ONCE);
    await page.evaluate(() => new Promise((r) => setTimeout(r, 300)));
    expect(await page.evaluate(() => (window as any).__fx.map && true)).toBe(true);
    expect(warnings.filter((w) => PORTABLE.test(w)), warnings.join("\n")).toEqual([]);
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
