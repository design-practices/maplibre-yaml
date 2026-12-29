/**
 * 3D Tiles spike (ml-u5np) — smoke test for examples/verification/3d-tiles.
 *
 * @remarks
 * SKIPPED BY DEFAULT. The spike page loads three.js and 3d-tiles-renderer
 * from cdn.jsdelivr.net through its import map (the spike adds no
 * dependency to package.json), so the suite's hermetic rule (every request
 * served by e2e/server.mjs or a route; ml-19r) cannot hold without a local
 * copy of those modules. Two ways to run it:
 *
 *   SPIKE_3D_TILES=1 pnpm verify:browser e2e/spike-3d-tiles.spec.ts
 *     the CDN modules from the network; everything else stays local.
 *
 *   SPIKE_3D_TILES_VENDOR=/path/with/node_modules pnpm verify:browser e2e/spike-3d-tiles.spec.ts
 *     fully hermetic: cdn.jsdelivr.net/npm/<pkg>@<version>/<file> is
 *     fulfilled from <dir>/node_modules/<pkg>/<file> (an `npm install
 *     three@0.188.0 3d-tiles-renderer@0.5.5` anywhere outside the repo).
 *
 * Either way the tileset is routed: the page asks for
 * https://tiles.spike.invalid/tileset.json and the route answers with the
 * committed fixture (e2e/fixtures/3d-tiles: three boxes, a few KB, no
 * Draco), and the basemap is the suite's local background-only style. The
 * assertions are the spike's claims: the custom layer draws the mesh's
 * pixels, and one effect body (blueprint) shades it.
 */
import { test, expect, type Page } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { join, extname } from "node:path";

const VENDOR = process.env.SPIKE_3D_TILES_VENDOR;
const ENABLED = process.env.SPIKE_3D_TILES === "1" || !!VENDOR;
const FIXTURE = join(__dirname, "fixtures", "3d-tiles");
const PAGE = "/examples/verification/3d-tiles/index.html?basemap=fixture&hud=0&tileset=https://tiles.spike.invalid/tileset.json&lng=139.6917&lat=35.6895&z=16.5&p=55&b=-20";

test.skip(!ENABLED, "spike: needs three.js and 3d-tiles-renderer from a CDN (set SPIKE_3D_TILES=1, or SPIKE_3D_TILES_VENDOR for a hermetic run)");

const TYPES: Record<string, string> = { ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".json": "application/json", ".glb": "model/gltf-binary" };

async function routes(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.protocol === "data:") return route.continue();
    if (url.hostname === "tiles.spike.invalid") {
      const file = join(FIXTURE, url.pathname.replace(/^\//, ""));
      if (!existsSync(file)) return route.fulfill({ status: 404, body: "" });
      return route.fulfill({ body: readFileSync(file), contentType: TYPES[extname(file)] ?? "application/octet-stream", headers: { "access-control-allow-origin": "*" } });
    }
    if (url.hostname === "cdn.jsdelivr.net") {
      if (!VENDOR) return route.continue();
      const m = /^\/npm\/((?:@[^/]+\/)?[^@/]+)@[^/]+\/(.*)$/.exec(url.pathname);
      const file = m ? join(VENDOR, "node_modules", m[1]!, m[2]!) : "";
      if (!m || !existsSync(file)) {
        errors.push(`vendor miss: ${url.href}`);
        return route.abort();
      }
      return route.fulfill({ body: readFileSync(file), contentType: TYPES[extname(file)] ?? "application/octet-stream", headers: { "access-control-allow-origin": "*" } });
    }
    errors.push(`external request: ${url.href}`);
    return route.abort();
  });
  return errors;
}

/** Pixels of the fixture's orange boxes (base colour 0.85/0.42/0.18, lit) in a screenshot. */
async function countPixels(page: Page, pred: (r: number, g: number, b: number) => boolean): Promise<number> {
  const png = await page.screenshot();
  return page.evaluate(
    async ({ data, src }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const c = new OffscreenCanvas(img.width, img.height);
      const g = c.getContext("2d")!;
      g.drawImage(img, 0, 0);
      const px = g.getImageData(0, 0, img.width, img.height).data;
      const fn = new Function("r", "g", "b", `return (${src})(r, g, b);`) as (r: number, g: number, b: number) => boolean;
      let n = 0;
      for (let i = 0; i < px.length; i += 4) if (fn(px[i]!, px[i + 1]!, px[i + 2]!)) n++;
      return n;
    },
    { data: png.toString("base64"), src: pred.toString() }
  );
}

async function ready(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as any).__tiles?.ready, undefined, { timeout: 60_000 });
  await page.waitForFunction(() => (window as any).__tiles.stats().tilesVisible > 0, undefined, { timeout: 60_000 });
  // the route and stops are blue and white: hide them so only the mesh is counted
  await page.evaluate(() => {
    const map = (window as any).__tiles.map;
    for (const id of ["route", "stops"]) map.setLayoutProperty(id, "visibility", "none");
  });
  await page.waitForTimeout(1500); // the fade plugin's fade-in
}

test("the 3D Tiles custom layer draws the fixture tileset's mesh", async ({ page }) => {
  const errors = await routes(page);
  await page.goto(PAGE);
  await ready(page);
  const stats = await page.evaluate(() => (window as any).__tiles.stats());
  expect(stats.triangles).toBeGreaterThanOrEqual(30); // three boxes, five faces each
  expect(stats.variant).toBe("mercator");
  const orange = await countPixels(page, (r, g, b) => r > 150 && g > 70 && g < 200 && b < 140 && r - b > 70);
  expect(orange, "orange box pixels").toBeGreaterThan(2000);
  expect(errors, errors.join("\n")).toEqual([]);
});

test("one effect body (blueprint) shades the mesh through the contract's i.*", async ({ page }) => {
  const errors = await routes(page);
  await page.goto(`${PAGE}&effect=blueprint`);
  await ready(page);
  // blueprint's face colour is #1a56b0 shaded by i.diffuse: blue, where the orange boxes were
  const blue = await countPixels(page, (r, g, b) => b > 110 && b - r > 60 && g < 160);
  const orange = await countPixels(page, (r, g, b) => r > 150 && g > 70 && g < 200 && b < 140 && r - b > 70);
  expect(blue, "blueprint pixels").toBeGreaterThan(2000);
  expect(orange, "orange pixels left").toBeLessThan(200);
  expect(errors, errors.join("\n")).toEqual([]);
});
