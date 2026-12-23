/**
 * The null.earth page as the flow and field specs open it (not a spec:
 * Playwright runs only *.spec.ts). Shared by e2e/null-earth.spec.ts,
 * e2e/flow-field-absence.spec.ts and e2e/flow-perf.spec.ts.
 */
import { expect, type Page, type TestInfo } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";

export const PORT = Number(process.env.VERIFY_PORT ?? 4174);
export const ORIGIN = `http://localhost:${PORT}`;
export const PAGE = "/examples/verification/null-earth/index.html";
export const YAML = "examples/verification/null-earth/null-earth.yaml";
// VERIFY_MAPLIBRE_DIR serves another install locally (see e2e/server.mjs); the CI matrix overrides node_modules.
const MAPLIBRE_DIR = process.env.VERIFY_MAPLIBRE_DIR ?? join(process.cwd(), "node_modules/maplibre-gl");
export const VENDOR_VERSION: string = JSON.parse(readFileSync(join(MAPLIBRE_DIR, "package.json"), "utf8")).version;
export const VENDOR_MAJOR = Number(VENDOR_VERSION.split(".")[0]);

/**
 * Collect page errors, console errors and off-origin requests (each fails
 * the hermetic suite: GFS frames, coastlines and maplibre-gl are all served
 * by e2e/server.mjs). Registered first, so routes added later win.
 */
export async function guard(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url) || /^(data|blob):/.test(url)) {
      return route.continue();
    }
    errors.push(`external request (suite must stay hermetic): ${url}`);
    return route.abort();
  });
  return errors;
}

/**
 * Serve the page's document with `edit` applied to its text: the specs'
 * one way to tune it (a lower `flow-count` under SwiftShader, say) without
 * page code. Each replaced needle must be in the file.
 */
export async function editDocument(page: Page, edits: Array<[string | RegExp, string]>): Promise<void> {
  let text = readFileSync(join(process.cwd(), YAML), "utf8");
  for (const [needle, value] of edits) {
    const next = text.replace(needle, value);
    if (next === text) throw new Error(`editDocument: ${String(needle)} is not in ${YAML}`);
    text = next;
  }
  await page.route("**/null-earth/null-earth.yaml", (route) =>
    route.fulfill({ status: 200, contentType: "text/yaml; charset=utf-8", body: text })
  );
}

/** The document's `flow-count` set to `n` (the page's 3000 is for a GPU). */
export const flowCount = (n: number): [RegExp, string] => [/flow-count: \d+/, `flow-count: ${n}`];

/** Wait for the page's readout script (it runs after `mapReady()`). */
export async function waitReady(page: Page): Promise<void> {
  await page.waitForSelector("html[data-ready='1']", { timeout: 60_000 });
}

/**
 * Wait until both grid fields are decoded and both grid layers are on the
 * map (maplibre-gl ≥ 5), then let the particles draw a few frames.
 */
export async function waitLayers(page: Page, settleMs = 1500): Promise<void> {
  await page.evaluate(async () => {
    const { el } = (window as any).__nullEarth;
    await Promise.all([el.gridReady("wind"), el.gridReady("temp")]);
  });
  await page.waitForFunction(() => {
    const m = (window as any).__nullEarth.map;
    return !!(m.getLayer("wind-flow") && m.getLayer("temp-field"));
  });
  await page.waitForTimeout(settleMs);
}

/**
 * Wait until the map has drawn everything it was asked to and stopped:
 * MapLibre's `idle` after a repaint. Only while nothing animates — the flow
 * layer hidden or absent (a drawing flow layer asks for every frame, so the
 * map is never idle); otherwise {@link waitFrame}.
 */
export async function waitIdle(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const { map } = (window as any).__nullEarth;
        map.once("idle", () => resolve());
        map.triggerRepaint();
      })
  );
}

/** Wait until the map has drawn a frame after this call (the camera or a layer change is on screen). */
export async function waitFrame(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const { map } = (window as any).__nullEarth;
        map.once("render", () => resolve());
        map.triggerRepaint();
      })
  );
}

/** The map canvas, as a PNG. */
export const shot = (page: Page): Promise<Buffer> => page.locator("ml-map canvas.maplibregl-canvas").first().screenshot();

/** Count pixels that differ between two PNG captures by more than `tol` in any channel. */
export function diffPixels(a: Buffer, b: Buffer, tol = 24): number {
  const pa = PNG.sync.read(a);
  const pb = PNG.sync.read(b);
  expect(pa.width).toBe(pb.width);
  let n = 0;
  for (let i = 0; i < pa.data.length; i += 4) {
    if (
      Math.abs(pa.data[i]! - pb.data[i]!) > tol ||
      Math.abs(pa.data[i + 1]! - pb.data[i + 1]!) > tol ||
      Math.abs(pa.data[i + 2]! - pb.data[i + 2]!) > tol
    )
      n++;
  }
  return n;
}

/** Show or hide a document layer through the element (the panel's checkbox does the same). */
export async function setVisible(page: Page, layerId: string, visible: boolean): Promise<void> {
  await page.evaluate(([id, v]) => (window as any).__nullEarth.el.setLayerVisibility(id, v), [layerId, visible] as const);
}

/**
 * Attach a capture to the report; with `E2E_SHOTS_DIR` set, also write it
 * there (to look at a run's pictures without opening the report).
 */
export async function keep(info: TestInfo, name: string, body: Buffer): Promise<void> {
  await info.attach(name, { body, contentType: "image/png" });
  const dir = process.env.E2E_SHOTS_DIR;
  if (dir) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${VENDOR_VERSION}-${name}`), body);
  }
}
