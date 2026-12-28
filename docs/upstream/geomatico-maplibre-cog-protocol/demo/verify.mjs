// Renders demo/index.html headless and saves screenshots beside it.
//
// Run from the repository root (Playwright and pngjs come from its devDependencies;
// the Chromium build `pnpm exec playwright install chromium` provides):
//
//   node docs/upstream/geomatico-maplibre-cog-protocol/demo/verify.mjs
//
// For each scenario it waits until the right map (@maplibre-yaml/core) reports its
// tiles loaded and the left map (@geomatico/maplibre-cog-protocol) has either drawn,
// refused the file, or gone silent (issue #59), then screenshots the page and compares
// the two map panes pixel by pixel: in "same file" scenarios the panes must differ
// (only the right one draws the COG); in the "twin" scenario they must agree
// (GDAL's warp on the left, the browser's on the right). Exit code 1 on any failure.
// Needs the network: both libraries come from unpkg/esm.sh and the COGs from their hosts.

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { PNG } from "pngjs";

const here = dirname(fileURLToPath(import.meta.url));
const TYPES = { ".html": "text/html; charset=utf-8", ".mjs": "text/javascript", ".js": "text/javascript", ".png": "image/png" };

const SCENARIOS = [
  { name: "sentinel-2-utm36", query: "", file: "screenshot.png", expectLeft: "error", panes: "differ" },
  { name: "fixture-utm32-twin", query: "?cog=imagery-32632&left=twin", file: "screenshot-twin-32632.png", expectLeft: "loaded", panes: "agree" },
  { name: "fixture-mollweide-twin", query: "?cog=imagery-moll&left=twin", file: "screenshot-twin-moll.png", expectLeft: "loaded", panes: "agree" },
  { name: "fixture-lonlat", query: "?cog=imagery-4326", file: "screenshot-4326.png", expectLeft: "silent", panes: "differ" },
];

const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const target = resolve(here, "." + (path === "/" ? "/index.html" : path));
  if (!target.startsWith(here)) return res.writeHead(403).end();
  try {
    const body = await readFile(target);
    res.writeHead(200, { "content-type": TYPES[extname(target)] ?? "application/octet-stream" }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const base = `http://127.0.0.1:${server.address().port}`;

/** Mean absolute RGB difference and the share of pixels that differ by more than 24/255, between two equal-size crops. */
function compare(png, a, b) {
  let sum = 0, differing = 0, n = 0;
  for (let y = 0; y < a.height; y++) {
    for (let x = 0; x < a.width; x++) {
      const i = ((a.y + y) * png.width + (a.x + x)) * 4;
      const j = ((b.y + y) * png.width + (b.x + x)) * 4;
      const d = (Math.abs(png.data[i] - png.data[j]) + Math.abs(png.data[i + 1] - png.data[j + 1]) + Math.abs(png.data[i + 2] - png.data[j + 2])) / 3;
      sum += d; n++;
      if (d > 24) differing++;
    }
  }
  return { mean: +(sum / n).toFixed(2), differing: +(differing / n).toFixed(3) };
}

const browser = await chromium.launch();
const results = [];
let failed = false;
for (const s of SCENARIOS) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error") errors.push(`console: ${m.text()}`); });
  const t0 = Date.now();
  await page.goto(`${base}/${s.query}`);
  let state;
  try {
    await page.waitForFunction(
      () => window.__demo?.right?.loaded && (window.__demo.left.error || window.__demo.left.loaded || window.__demo.left.silent),
      undefined,
      { timeout: 120_000 }
    );
    // Let the last tiles paint, then read what the page recorded.
    await page.waitForTimeout(1500);
    state = await page.evaluate(() => ({ key: window.__demo.key, twin: window.__demo.twin, left: window.__demo.left, right: window.__demo.right,
      camera: { center: window.__demo.rightMap.getCenter().toArray().map((v) => +v.toFixed(4)), zoom: +window.__demo.rightMap.getZoom().toFixed(2) } }));
  } catch (e) {
    state = await page.evaluate(() => window.__demo).catch(() => undefined);
    errors.push(`timeout: ${e.message.split("\n")[0]}`);
  }
  const out = join(here, s.file);
  await page.screenshot({ path: out });
  const png = PNG.sync.read(await readFile(out));
  // The two map panes: below the header and pane titles (about 90 px), each half the width; skip the status card area at the bottom.
  const top = 100, height = png.height - top - 120, width = Math.floor(png.width / 2) - 20;
  const diff = compare(png, { x: 10, y: top, width, height }, { x: Math.floor(png.width / 2) + 10, y: top, width, height });
  const leftState = state?.left?.error ? "error" : state?.left?.silent ? "silent" : state?.left?.loaded ? "loaded" : "unknown";
  const checks = {
    rightDrew: Boolean(state?.right?.loaded) && !state?.right?.error,
    leftAsExpected: leftState === s.expectLeft,
    panes: s.panes === "differ" ? diff.differing > 0.05 : diff.mean < 12,
    noPageErrors: !errors.some((e) => e.startsWith("pageerror") || e.startsWith("timeout")),
  };
  const ok = Object.values(checks).every(Boolean);
  failed ||= !ok;
  results.push({ scenario: s.name, ok, seconds: +((Date.now() - t0) / 1000).toFixed(1), screenshot: s.file, left: leftState, leftMessage: state?.left?.error, right: state?.right, camera: state?.camera, paneDiff: diff, checks, errors });
  await page.close();
}
await browser.close();
server.close();
console.log(JSON.stringify(results, null, 2));
process.exit(failed ? 1 : 0);
