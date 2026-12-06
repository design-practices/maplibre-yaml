/**
 * A static file server over `docs/public/gallery-assets/` for the STAC CLI
 * tests: the fixture catalog (`stac/**`) links its assets with relative
 * hrefs into `cloud-native/**`, so both must be served from one origin for
 * the hrefs to resolve. Ephemeral port, the right Content-Type per
 * extension (the resolver reads media types), and a log of the paths
 * requested so a test can assert that nothing was fetched.
 */

import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
export const GALLERY_ASSETS = join(REPO, 'docs/public/gallery-assets');

const CONTENT_TYPES: Record<string, string> = {
  '.json': 'application/json',
  '.geojson': 'application/geo+json',
  '.parquet': 'application/vnd.apache.parquet',
  '.pmtiles': 'application/vnd.pmtiles',
  '.tif': 'image/tiff',
  '.fgb': 'application/vnd.flatgeobuf',
};

export interface FixtureServer {
  /** `http://127.0.0.1:<port>` — no trailing slash. */
  origin: string;
  /** The request paths served so far, in order. */
  requests: string[];
  close(): Promise<void>;
}

/** Serve `root` (default: the gallery assets folder) on an ephemeral port. */
export async function serveFixtures(root = GALLERY_ASSETS): Promise<FixtureServer> {
  const requests: string[] = [];
  const server: Server = createServer(async (req, res) => {
    const path = decodeURIComponent((req.url ?? '/').replace(/[?#].*$/, ''));
    requests.push(path);
    const file = join(root, normalize(path));
    if (!file.startsWith(root)) {
      res.writeHead(403).end();
      return;
    }
    try {
      const body = await readFile(file);
      res.writeHead(200, {
        'content-type': CONTENT_TYPES[extname(file)] ?? 'application/octet-stream',
        'content-length': body.byteLength,
      });
      res.end(body);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as { port: number };
  return {
    origin: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
