/**
 * Protomaps' hosted basemap, `mapStyle: { key }` (ml-wvt) — browser
 * verification, which is also the demo
 * (examples/verification/base-path/site/blog/protomaps-hosted.html, served
 * at /my-repo/ as a GitHub Pages project site).
 *
 * @remarks
 * Hermetic: api.protomaps.com is answered from a local Protomaps extract
 * (docs/public/gallery-assets/protomaps/brooklyn.pmtiles) — its TileJSON
 * (`/tiles/v4.json?key=…`, built from the archive's own header and
 * metadata) and its tiles (`/tiles/v4/{z}/{x}/{y}.mvt?key=…`) — and
 * Protomaps' asset host from the local fonts and sprites. Every request
 * records the key it carried, so the spec sees which key the map used.
 */
import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";

const PAGE = "/my-repo/blog/protomaps-hosted.html";
const ROOT = join(__dirname, "..");
const ARCHIVE = join(ROOT, "docs/public/gallery-assets/protomaps/brooklyn.pmtiles");
const ASSETS = join(ROOT, "examples/verification/base-path/site/protomaps-assets");
const ASSET_HOST = "https://protomaps.github.io/basemaps-assets/";
const API = "https://api.protomaps.com/tiles/";
const DOC_KEY = "demo-document-key";
const PAGE_KEY = "demo-page-key";

interface Seen {
  errors: string[];
  console: string[];
  /** The key each api.protomaps.com request carried, by kind. */
  keys: { tilejson: string[]; tiles: string[] };
}

/** Fail on page errors and off-origin requests; api.protomaps.com and Protomaps' asset host answered locally. */
async function guard(page: Page, refuse: { tilejson?: string[]; tiles?: string[] } = {}): Promise<Seen> {
  const seen: Seen = { errors: [], console: [], keys: { tilejson: [], tiles: [] } };
  page.on("pageerror", (e) => seen.errors.push(e.message));
  page.on("console", (m) => seen.console.push(m.text()));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url) || /^(data|blob):/.test(url)) return route.continue();
    seen.errors.push(`external request (suite must stay hermetic): ${url}`);
    return route.abort();
  });
  await page.route(`${ASSET_HOST}**`, async (route) => {
    const url = route.request().url();
    const file = join(ASSETS, decodeURIComponent(url.slice(ASSET_HOST.length)));
    try {
      const body = await readFile(file);
      const type = file.endsWith(".json") ? "application/json" : file.endsWith(".png") ? "image/png" : "application/x-protobuf";
      return route.fulfill({ status: 200, body, contentType: type, headers: { "access-control-allow-origin": "*" } });
    } catch {
      return route.fulfill({ status: 404, body: "not found" });
    }
  });

  // The hosted API, from the local extract.
  const require = createRequire(join(ROOT, "packages/core/package.json"));
  const { PMTiles } = (await import(pathToFileURL(require.resolve("pmtiles")).href)) as typeof import("pmtiles");
  const bytes = readFileSync(ARCHIVE);
  const archive = new PMTiles({
    getKey: () => "brooklyn",
    getBytes: async (offset: number, length: number) => ({
      data: bytes.buffer.slice(bytes.byteOffset + offset, bytes.byteOffset + offset + length),
    }),
  });
  const cors = { "access-control-allow-origin": "*" };
  await page.route(`${API}**`, async (route) => {
    const url = new URL(route.request().url());
    const key = url.searchParams.get("key") ?? "";
    if (url.pathname === "/tiles/v4.json") {
      seen.keys.tilejson.push(key);
      if (refuse.tilejson?.includes(key)) return route.fulfill({ status: 403, body: "Forbidden", headers: cors });
      const header = await archive.getHeader();
      const metadata = (await archive.getMetadata()) as { vector_layers?: unknown };
      const tilejson = {
        tilejson: "3.0.0",
        scheme: "xyz",
        tiles: [`${API}v4/{z}/{x}/{y}.mvt?key=${encodeURIComponent(key)}`],
        vector_layers: metadata.vector_layers ?? [],
        minzoom: header.minZoom,
        maxzoom: header.maxZoom,
        bounds: [header.minLon, header.minLat, header.maxLon, header.maxLat],
      };
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(tilejson), headers: cors });
    }
    const m = /^\/tiles\/v4\/(\d+)\/(\d+)\/(\d+)\.mvt$/.exec(url.pathname);
    if (!m) return route.fulfill({ status: 404, body: "not found", headers: cors });
    seen.keys.tiles.push(key);
    if (refuse.tiles?.includes(key)) return route.fulfill({ status: 403, body: "Forbidden", headers: cors });
    const tile = await archive.getZxy(Number(m[1]), Number(m[2]), Number(m[3]));
    if (!tile) return route.fulfill({ status: 204, headers: cors });
    const data = new Uint8Array(tile.data);
    const body = data[0] === 0x1f && data[1] === 0x8b ? gunzipSync(data) : Buffer.from(data);
    return route.fulfill({ status: 200, body, headers: { ...cors, "content-type": "application/x-protobuf" } });
  });
  return seen;
}

const ready = (page: Page, id: string) =>
  page.evaluate((id) => (document.getElementById(id) as any).mapReady().then(() => null), id);

const basemapUrl = (page: Page, id: string) =>
  page.evaluate((id) => (document.getElementById(id) as any).getMap().getStyle().sources.protomaps?.url ?? null, id);

/** Basemap features drawn: earth and roads from the hosted tiles. */
const drawn = (page: Page, id: string) =>
  page.evaluate((id) => {
    const map = (document.getElementById(id) as any).getMap();
    const layers = ["earth", "roads_minor", "roads_other"].filter((l) => map.getLayer(l));
    return map.queryRenderedFeatures(undefined, { layers }).length;
  }, id);

test.describe("Protomaps' hosted basemap with key:", () => {
  test("the document's key, the page's key, the page winning, and a map with no key at all", async ({ page }) => {
    const seen = await guard(page);
    const chunks: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/chunks/")) chunks.push(r.url().replace(/^.*\/chunks\//, ""));
    });
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => typeof (document.getElementById("doc-key") as any)?.mapReady === "function");
    await Promise.all(["doc-key", "page-key", "override"].map((id) => ready(page, id)));

    // The generated style's vector source is the hosted v4 TileJSON, with the key that applies.
    expect(await basemapUrl(page, "doc-key")).toBe(`https://api.protomaps.com/tiles/v4.json?key=${DOC_KEY}`);
    expect(await basemapUrl(page, "page-key")).toBe(`https://api.protomaps.com/tiles/v4.json?key=${PAGE_KEY}`);
    expect(await basemapUrl(page, "override")).toBe(`https://api.protomaps.com/tiles/v4.json?key=${PAGE_KEY}`);

    // The maps load and draw the basemap from the hosted tiles.
    for (const id of ["doc-key", "page-key", "override"]) {
      await expect.poll(() => drawn(page, id), { timeout: 45_000 }).toBeGreaterThan(0);
    }
    await expect
      .poll(() =>
        page.evaluate(() => (document.getElementById("doc-key") as any).getMap().queryRenderedFeatures(undefined, { layers: ["pier-dot"] }).length)
      )
      .toBe(1);
    // OpenStreetMap and Protomaps are credited.
    await expect(page.locator("#doc-key .maplibregl-ctrl-attrib")).toContainText("OpenStreetMap");
    await expect(page.locator("#doc-key .maplibregl-ctrl-attrib")).toContainText("Protomaps");
    for (const id of ["doc-key", "page-key", "override"]) await expect(page.locator(`#${id} .ml-map-notice`)).toHaveCount(0);

    // Requests carried the keys: the document's for its map, the page's
    // for the other two — the overridden document key reached no one twice.
    expect(new Set(seen.keys.tilejson)).toEqual(new Set([DOC_KEY, PAGE_KEY]));
    expect(seen.keys.tilejson.filter((k) => k === DOC_KEY)).toHaveLength(1);
    expect(seen.keys.tiles.length).toBeGreaterThan(0);
    expect(seen.keys.tiles.every((k) => k === DOC_KEY || k === PAGE_KEY)).toBe(true);

    // The map with neither key: nor pmtiles:, on a page with no key: the
    // renderer's check — a plain background under the document's layers,
    // and the map's notice saying what to add.
    await ready(page, "no-key");
    await expect(page.locator("#no-key .ml-map-notice")).toContainText("neither key: nor pmtiles:");
    await expect(page.locator("#no-key .ml-map-notice")).toContainText("protomaps-key");
    expect(await basemapUrl(page, "no-key")).toBeNull();

    // No key in the console; the keyless document's validation warning is not repeated there.
    expect(seen.console.filter((line) => line.includes(DOC_KEY) || line.includes(PAGE_KEY))).toEqual([]);
    expect(seen.console.filter((line) => line.startsWith("[ml-map]") && /neither key: nor pmtiles:/.test(line))).toEqual([]);
    // The style generator came as its chunk; the PMTiles reader didn't (no .pmtiles anywhere).
    expect(chunks).toContain("protomaps-basemap.js");
    expect(chunks).not.toContain("pmtiles.js");
    await page.locator("main").screenshot({ path: "e2e/results/protomaps_hosted.png" });
    expect(seen.errors).toEqual([]);
  });

  test("setting protomaps-key on the element builds the map again on the new key", async ({ page }) => {
    const seen = await guard(page);
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => typeof (document.getElementById("no-key") as any)?.mapReady === "function");
    await ready(page, "no-key");
    await expect(page.locator("#no-key .ml-map-notice")).toContainText("neither key: nor pmtiles:");
    await page.evaluate(() => ((document.getElementById("no-key") as any).protomapsKey = "demo-late-key"));
    await expect.poll(() => basemapUrl(page, "no-key").catch(() => null), { timeout: 30_000 }).toBe(
      "https://api.protomaps.com/tiles/v4.json?key=demo-late-key"
    );
    await ready(page, "no-key");
    await expect(page.locator("#no-key .ml-map-notice")).toHaveCount(0);
    await expect.poll(() => drawn(page, "no-key"), { timeout: 45_000 }).toBeGreaterThan(0);
    expect(seen.keys.tilejson).toContain("demo-late-key");
    expect(seen.errors).toEqual([]);
  });

  test("a refused key, on the TileJSON or on a tile: worded, and the key never printed — console, notice, ml-map:error, page", async ({ page }) => {
    // The document's key is refused at the TileJSON (the whole basemap); the page's at its tiles.
    const seen = await guard(page, { tilejson: [DOC_KEY], tiles: [PAGE_KEY] });
    await page.addInitScript(() => {
      (window as any).__mlErrors = [];
      document.addEventListener("ml-map:error", (e) => {
        const detail = (e as CustomEvent).detail ?? {};
        const error = detail.error ?? {};
        (window as any).__mlErrors.push(
          [String(error.message), String(error.stack), String(error.cause ?? ""), JSON.stringify(detail)].join("\n")
        );
      });
    });
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => typeof (document.getElementById("doc-key") as any)?.mapReady === "function");
    await Promise.all(["doc-key", "page-key"].map((id) => ready(page, id)));

    // The refused TileJSON: the map's notice, in the existing words.
    await expect(page.locator("#doc-key .ml-map-notice")).toContainText("Protomaps refused the key", { timeout: 30_000 });
    // A refused tile: off the notice, as other basemap tiles' errors are; the console says it, key redacted.
    await expect.poll(() => seen.keys.tiles.filter((k) => k === PAGE_KEY).length, { timeout: 30_000 }).toBeGreaterThan(0);
    await expect
      .poll(() => seen.console.some((line) => /v4\/\d+\/\d+\/\d+\.mvt\?key=…/.test(line) && line.includes("refused the key")), {
        timeout: 30_000,
      })
      .toBe(true);

    const errors: string[] = await page.evaluate(() => (window as any).__mlErrors);
    expect(errors.some((e) => e.includes("refused the key"))).toBe(true);
    const notices = await page.locator(".ml-map-notice").allTextContents();
    // The page itself, less where the author wrote the keys: the attribute and the inline document.
    const html = (await page.content())
      .replace(/protomaps-key="[^"]*"/g, "")
      .replace(/<script type="text\/yaml">[^]*?<\/script>/g, "");
    for (const key of [DOC_KEY, PAGE_KEY]) {
      expect(seen.console.filter((line) => line.includes(key))).toEqual([]);
      expect(notices.filter((text) => text.includes(key))).toEqual([]);
      expect(errors.filter((text) => text.includes(key))).toEqual([]);
      expect(html).not.toContain(key);
    }
    expect(seen.errors).toEqual([]);
  });
});
