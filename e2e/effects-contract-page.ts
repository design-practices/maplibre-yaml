/**
 * The effects contract's support matrix as the matrix spec reads it, and the
 * effects demo page as it opens each built cell's demo (not a spec:
 * Playwright runs only *.spec.ts). Shared by e2e/effects-contract.spec.ts
 * (ml-3mwb.7 U3, KTD3).
 *
 * The matrix is packages/effects/src/contract-matrix.json, read by path: the
 * same file the docs test (docs/test/effects-matrix.test.mjs) and the guide's
 * support table read, so the three cannot disagree about a cell.
 */
import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";

export const PORT = Number(process.env.VERIFY_PORT ?? 4174);
export const ORIGIN = `http://localhost:${PORT}`;
/** The effects demo page every built cell's demo runs on today. */
export const PAGE = "/examples/verification/effects/index.html";
export const MATRIX_PATH = "packages/effects/src/contract-matrix.json";
// VERIFY_MAPLIBRE_DIR serves another install locally (see e2e/server.mjs); the CI matrix overrides node_modules.
const MAPLIBRE_DIR = process.env.VERIFY_MAPLIBRE_DIR ?? join(process.cwd(), "node_modules/maplibre-gl");
export const VENDOR_VERSION: string = JSON.parse(readFileSync(join(MAPLIBRE_DIR, "package.json"), "utf8")).version;
export const VENDOR_MAJOR = Number(VENDOR_VERSION.split(".")[0]);

export type Projection = "mercator" | "globe" | "terrain";

/** One kind × projection cell of the matrix. */
export interface Cell {
  kind: string;
  projection: Projection;
  status: "built" | "pending";
  /** The lowest maplibre-gl the cell runs on (semver). */
  floor: string;
  /** The bead that builds a pending cell. */
  bead?: string;
  /** A built cell's demo: the page and its query string. */
  demo?: { page: string; query: string };
  note?: string;
}

/** One of the guide's other examples: what it covers (an acceptance example or requirement) and its demo. */
export interface Example {
  id: string;
  covers: string;
  demo: { page: string; query: string };
}

const MATRIX_FILE = JSON.parse(readFileSync(join(process.cwd(), MATRIX_PATH), "utf8"));
/** Every cell, in the file's order. */
export const MATRIX: readonly Cell[] = MATRIX_FILE.cells;
/** The guide's other examples, in the file's order. */
export const EXAMPLES: readonly Example[] = MATRIX_FILE.examples;

const parts = (v: string): number[] => v.split("-")[0]!.split(".").map(Number);

/** Whether maplibre-gl `version` is at or above `floor` (both x.y.z). */
export function atLeast(version: string, floor: string): boolean {
  const a = parts(version);
  const b = parts(floor);
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return true;
}

/** Core's notice for a `3d-tiles` layer below its floor (packages/core/src/renderer/tiles-layers.ts `tilesFloorMessage`). */
const TILES_FLOOR_NOTICE = /Layer `[^`]+` isn't drawn: 3d-tiles layers need maplibre-gl 5\.24 or later \(this page runs [^)]+\)\. (Its `fallback:` layer is shown instead|Nothing is drawn in its place \(it has no `fallback:`\))\./;

/**
 * Collect page errors, console errors, `[effects]` warnings and off-origin
 * requests (each error fails the hermetic suite: every tile, style and
 * maplibre-gl itself are served by e2e/server.mjs). Registered first, so
 * routes added later win.
 */
export async function guard(page: Page): Promise<{ errors: string[]; warnings: string[] }> {
  const errors: string[] = [];
  const warnings: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    // Below the 3D Tiles floor (5.24) a `3d-tiles` layer is its fallback: and the map says so once, as an
    // error notice (core's KTD5 wording): the one console error a demo with a 3D Tiles mesh expects there.
    if (m.type() === "error" && !atLeast(VENDOR_VERSION, "5.24.0") && TILES_FLOOR_NOTICE.test(m.text())) return;
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
    if (m.type() === "warning" && m.text().startsWith("[effects]")) warnings.push(m.text());
  });
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url) || /^(data|blob):/.test(url)) return route.continue();
    errors.push(`external request (suite must stay hermetic): ${url}`);
    return route.abort();
  });
  return { errors, warnings };
}

/**
 * Open a demo and wait until it has drawn: the page's `__fx` probe is ready,
 * every attached effect and the scene (screen passes) are ready, and the map
 * is idle. `extra` is appended to the demo's query (`fx=0`: the same
 * document without the effects package, i.e. the static fallback). The HUD
 * and MapLibre's controls are hidden, out of the pixel counts.
 */
export async function open(page: Page, demo: { page: string; query: string }, extra = ""): Promise<void> {
  const query = [demo.query, extra].filter(Boolean).join("&");
  await page.goto(`${demo.page}?${query}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (window as any).__fx?.ready, undefined, { timeout: 60_000 });
  await page.evaluate(async () => {
    const s = (window as any).__fx;
    await s.whenEffectsReady();
    await s.idle();
    await new Promise((r) => setTimeout(r, 300));
    document.getElementById("hud")?.style.setProperty("display", "none");
    for (const c of document.querySelectorAll<HTMLElement>(".maplibregl-control-container")) c.style.setProperty("display", "none");
  });
}

/** What the effects package attached to the current map: layer effects, screen scenes and the `::fx-` layers in the style. */
export const fxState = (page: Page) =>
  page.evaluate(() => {
    const s = (window as any).__fx;
    const order: string[] = s.map.getLayersOrder ? s.map.getLayersOrder() : s.map.style._order;
    return {
      effects: s.effects().map((e: any) => ({
        layerId: e.layerId as string,
        type: e.type as string,
        active: e.active as boolean,
        reason: e.reason as string | undefined,
        customLayerId: e.handle?.customLayerId as string | undefined,
      })),
      scenes: s.scenes().map((x: any) => ({ active: x.active as boolean, reason: x.reason as string | undefined })),
      screen: s.screen().length as number,
      fxLayers: order.filter((id) => id.includes("::fx")),
      order,
    };
  });

/** The map canvas, decoded. */
export async function shot(page: Page): Promise<PNG> {
  return PNG.sync.read(await page.locator("canvas.maplibregl-canvas").first().screenshot());
}

/** The share of an image's pixels for which `test` holds. */
export function share(img: PNG, test: (r: number, g: number, b: number) => boolean, region: readonly [number, number] = [0, 1]): number {
  const [x0, x1] = [Math.floor(region[0] * img.width), Math.floor(region[1] * img.width)];
  let n = 0;
  for (let y = 0; y < img.height; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * img.width + x) * 4;
      if (test(img.data[i]!, img.data[i + 1]!, img.data[i + 2]!)) n++;
    }
  }
  return n / (img.width * img.height);
}
