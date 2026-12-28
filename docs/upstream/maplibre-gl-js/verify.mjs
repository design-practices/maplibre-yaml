// Runs the four reproduction pages headless on the maplibre-gl versions that matter and prints
// what each reported (window.__result). From the repository root:
//
//   node docs/upstream/maplibre-gl-js/verify.mjs
//
// Needs the network (maplibre-gl from unpkg, the small helpers from esm.sh). Exit 1 when a page
// does not reproduce where it should, or reproduces where it should not.

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const here = dirname(fileURLToPath(import.meta.url));
const TYPES = { ".html": "text/html; charset=utf-8", ".mjs": "text/javascript" };

// page, query, what the page should say. `reproduced: null` means "measure only".
const RUNS = [
  { page: "ml-aot.140.html", query: "?v=6.23.1", expect: true },
  { page: "ml-aot.140.html", query: "?v=5.24.2", expect: true },
  { page: "ml-lzu.html", query: "?v=6.23.1", expect: true },
  { page: "ml-lzu.html", query: "?v=5.24.2", expect: null }, // 5.x: slicing is opt-in and its reach differs; measure only
  { page: "ml-6dv.html", query: "?v=6.23.1", expect: true },
  { page: "ml-6dv.html", query: "?v=6.17.0", expect: false },
  { page: "ml-07fu.html", query: "?v=6.23.1&n=300000", expect: null },
];

const server = createServer(async (req, res) => {
  const target = resolve(here, "." + decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!target.startsWith(here)) return res.writeHead(403).end();
  try { res.writeHead(200, { "content-type": TYPES[extname(target)] ?? "application/octet-stream" }).end(await readFile(target)); }
  catch { res.writeHead(404).end(); }
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const base = `http://127.0.0.1:${server.address().port}`;

// ONLY=<substring of the page name> runs a subset; TIMEOUT=<ms> bounds each page (default 180000).
const only = process.env.ONLY ?? "";
const timeout = +(process.env.TIMEOUT ?? 180_000);
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--ignore-gpu-blocklist"] });
const out = [];
let failed = false;
for (const run of RUNS.filter((r) => r.page.includes(only))) {
  const page = await browser.newPage({ viewport: { width: 800, height: 700 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const t0 = Date.now();
  let result;
  try {
    await page.goto(`${base}/${run.page}${run.query}`);
    await page.waitForFunction(() => window.__result !== undefined, undefined, { timeout });
    result = await page.evaluate(() => window.__result);
  } catch (e) {
    errors.push(`timeout or crash: ${e.message.split("\n")[0]}`);
  }
  const ok = run.expect === null ? Boolean(result) && errors.length === 0 : result?.reproduced === run.expect && errors.length === 0;
  failed ||= !ok;
  out.push({ page: run.page, query: run.query, ok, expectReproduced: run.expect, seconds: +((Date.now() - t0) / 1000).toFixed(1), result, errors });
  await page.close();
}
await browser.close();
server.close();
console.log(JSON.stringify(out, null, 2));
process.exit(failed ? 1 : 0);
