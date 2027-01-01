// Renders demo/index.html headless and saves screenshots beside it.
//
// Run from the repository root, after building the two packages the right pane imports
// (Playwright comes from the root devDependencies; `pnpm exec playwright install chromium`):
//
//   pnpm --filter @maplibre-yaml/core build && pnpm --filter @maplibre-yaml/3d-tiles build
//   node docs/upstream/maplibre-gl-three/demo/verify.mjs
//
// It serves the repository root (the page imports ../../../../packages/*/dist), opens each
// scenario, lets both maps settle, and reads what the page records in window.__demo:
// on the left, maplibre-gl-three's TilesRenderer (visible tiles, and how many frames it was
// updated in); on the right, the 3d-tiles layer's stats() (visible tiles, MapLibre's projection
// variant and projectionTransition, the ground). Each scenario states which side should draw.
// Exit code 1 on any failure. Needs the network: maplibre-gl, three, 3d-tiles-renderer and
// maplibre-gl-three come from jsDelivr, the basemap from OpenFreeMap, the tilesets from their hosts.
//
// WebGL is SwiftShader (CPU) in headless Chromium: the screenshots show placement, not speed.

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../../..");
const PAGE = "/docs/upstream/maplibre-gl-three/demo/index.html";
const TYPES = { ".html": "text/html; charset=utf-8", ".mjs": "text/javascript", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".png": "image/png", ".map": "application/json" };

const SCENARIOS = [
  { name: "agi-globe-z11.5", query: "", file: "screenshot-agi-z11.5.png", left: false, right: true },
  { name: "agi-globe-z11.9", query: "?z=11.9", file: "screenshot-agi-z11.9.png", left: false, right: true },
  { name: "plateau-globe-z11.8", query: "?tileset=plateau", file: "screenshot-plateau-z11.8.png", left: false, right: true },
  { name: "agi-globe-z16", query: "?z=16", file: "screenshot-agi-z16.png", left: true, right: true },
];

const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const target = resolve(root, "." + path);
  if (!target.startsWith(root)) return res.writeHead(403).end();
  try {
    const body = await readFile(target);
    res.writeHead(200, { "content-type": TYPES[extname(target)] ?? "application/octet-stream" }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const results = [];
let failed = false;
for (const s of SCENARIOS) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 760 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error") errors.push(`console: ${m.text().slice(0, 300)}`); });
  const t0 = Date.now();
  await page.goto(`${base}${PAGE}${s.query}`);
  let state;
  try {
    // Both sides loaded (or failed), then the right side drawing or 60 s, then time for the left
    // to draw if it is going to: it is updated on every frame it renders.
    await page.waitForFunction(() => (window.__demo?.left?.loaded || window.__demo?.left?.error) && (window.__demo?.right?.ready || window.__demo?.right?.error), undefined, { timeout: 90_000 });
    await page.waitForFunction(() => (window.__demo.right.stats?.tilesVisible ?? 0) > 0, undefined, { timeout: 60_000 }).catch(() => {});
    await page.waitForTimeout(15_000);
    state = await page.evaluate(() => {
      const d = window.__demo;
      const m = d.rightMap() ?? d.leftMap;
      const r = d.right.stats;
      return {
        camera: { zoom: +m.getZoom().toFixed(2), center: m.getCenter().toArray().map((v) => +v.toFixed(4)), leftZoom: +d.leftMap.getZoom().toFixed(2) },
        left: { loaded: d.left.loaded, error: d.left.error, visibleTiles: d.left.visible, tilesetUpdates: d.left.updates },
        right: r && { visibleTiles: r.tilesVisible, variant: r.variant, transition: +r.transition.toFixed(3), ground: r.ground == null ? null : +r.ground.toFixed(1), groundFrom: r.groundFrom, errorTarget: r.errorTarget, triangles: r.triangles },
        rightError: d.right.error,
      };
    });
  } catch (e) {
    errors.push(`timeout: ${e.message.split("\n")[0]}`);
    state = await page.evaluate(() => ({ left: window.__demo?.left && { ...window.__demo.left, tiles: undefined }, rightError: window.__demo?.right?.error })).catch(() => undefined);
  }
  await page.screenshot({ path: join(here, s.file) });
  const leftDraws = (state?.left?.visibleTiles ?? 0) > 0;
  const rightDraws = (state?.right?.visibleTiles ?? 0) > 0;
  const checks = {
    leftAsExpected: leftDraws === s.left,
    rightAsExpected: rightDraws === s.right,
    noPageErrors: !errors.some((e) => e.startsWith("pageerror") || e.startsWith("timeout")),
  };
  const ok = Object.values(checks).every(Boolean);
  failed ||= !ok;
  results.push({ scenario: s.name, ok, seconds: +((Date.now() - t0) / 1000).toFixed(1), screenshot: s.file, expected: { left: s.left, right: s.right }, ...state, checks, errors });
  await page.close();
}
// Projection probe (the spike's check, on the package as built): on the globe at z6, z11 and
// z11.9, where maplibre-gl-three skips the frame, where does the 3d-tiles layer's last frame put
// a geodetic point at its ground height (debugProject), against map.project() for the same lng/lat?
// At the map centre, and at a point about 5 km north-east of it. CSS px.
{
  const page = await browser.newPage({ viewport: { width: 1400, height: 760 } });
  await page.goto(`${base}${PAGE}`);
  await page.waitForFunction(() => window.__demo?.right?.ready && (window.__demo.right.stats?.tilesVisible ?? 0) > 0, undefined, { timeout: 90_000 });
  const probe = [];
  for (const zoom of [6, 11, 11.9]) {
    const row = await page.evaluate(async (zoom) => {
      const map = window.__demo.rightMap();
      const layer = map.getLayer("tiles").implementation;
      map.jumpTo({ zoom, pitch: 40 });
      for (let i = 0; i < 3; i++) await new Promise((ok) => { map.once("render", ok); map.triggerRepaint(); });
      const c = map.getCenter();
      const points = { centre: [c.lng, c.lat], "5 km NE": [c.lng + 0.042, c.lat + 0.032] };
      const out = { zoom, transition: +layer.stats().transition.toFixed(3), variant: layer.stats().variant };
      for (const [name, [lng, lat]] of Object.entries(points)) {
        const ours = layer.debugProject(lng, lat);
        const ml = map.project([lng, lat]);
        out[name] = ours ? +Math.hypot(ours[0] - ml.x, ours[1] - ml.y).toFixed(2) : null;
      }
      return out;
    }, zoom);
    probe.push(row);
  }
  const ok = probe.every((r) => r.centre !== null && r.centre <= 1);
  failed ||= !ok;
  results.push({ scenario: "globe-projection-probe (px from map.project)", ok, probe });
  await page.close();
}

await browser.close();
server.close();
console.log(JSON.stringify(results, null, 2));
process.exit(failed ? 1 : 0);
