/**
 * Protomaps' hosted basemap, answered locally — shared by the specs that
 * draw `mapStyle: { key }` or a page's `protomaps-key` (e2e/protomaps-key.spec.ts,
 * e2e/docs-core-examples.spec.ts).
 *
 * @remarks
 * api.protomaps.com is answered from a local Protomaps extract
 * (docs/public/gallery-assets/protomaps/brooklyn.pmtiles): its TileJSON
 * (`/tiles/v4.json?key=…`, built from the archive's own header and
 * metadata) and its tiles (`/tiles/v4/{z}/{x}/{y}.mvt?key=…`). Protomaps'
 * asset host (fonts and sprites) is answered from the base-path site's
 * copies. Every API request records the key it carried, so a spec sees
 * which key the map used. Register these after a catch-all `**\/*` route:
 * Playwright runs the most recently registered matching route first.
 */
import type { Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";

const ROOT = join(__dirname, "..");
const ARCHIVE = join(ROOT, "docs/public/gallery-assets/protomaps/brooklyn.pmtiles");
const ASSETS = join(ROOT, "examples/verification/base-path/site/protomaps-assets");
export const ASSET_HOST = "https://protomaps.github.io/basemaps-assets/";
export const API = "https://api.protomaps.com/tiles/";

/** The keys api.protomaps.com saw, by kind of request. */
export interface HostedKeys {
  tilejson: string[];
  tiles: string[];
}

/** Keys to answer 403 for, at the TileJSON or at the tiles. */
export interface Refuse {
  tilejson?: string[];
  tiles?: string[];
}

/** Answer api.protomaps.com and Protomaps' asset host from local files, recording each key into `keys`. */
export async function routeProtomapsHosted(page: Page, keys: HostedKeys, refuse: Refuse = {}): Promise<void> {
  await page.route(`${ASSET_HOST}**`, async (route) => {
    const url = route.request().url();
    const file = join(ASSETS, decodeURIComponent(url.slice(ASSET_HOST.length)));
    try {
      const body = await readFile(file);
      const type = file.endsWith(".json") ? "application/json" : file.endsWith(".png") ? "image/png" : "application/x-protobuf";
      return route.fulfill({ status: 200, body, contentType: type, headers: { "access-control-allow-origin": "*" } });
    } catch {
      // A glyph range the local copy doesn't have: an empty protobuf is a
      // valid, empty range (as e2e/server.mjs answers /glyphs/), so a label
      // in another script draws nothing rather than failing the load.
      if (/\/fonts\/.+\/\d+-\d+\.pbf$/.test(url)) {
        return route.fulfill({ status: 200, body: Buffer.alloc(0), headers: { "access-control-allow-origin": "*", "content-type": "application/x-protobuf" } });
      }
      return route.fulfill({ status: 404, body: "not found" });
    }
  });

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
      keys.tilejson.push(key);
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
    keys.tiles.push(key);
    if (refuse.tiles?.includes(key)) return route.fulfill({ status: 403, body: "Forbidden", headers: cors });
    const tile = await archive.getZxy(Number(m[1]), Number(m[2]), Number(m[3]));
    if (!tile) return route.fulfill({ status: 204, headers: cors });
    const data = new Uint8Array(tile.data);
    const body = data[0] === 0x1f && data[1] === 0x8b ? gunzipSync(data) : Buffer.from(data);
    return route.fulfill({ status: 200, body, headers: { ...cors, "content-type": "application/x-protobuf" } });
  });
}
