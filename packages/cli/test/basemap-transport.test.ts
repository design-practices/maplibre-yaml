/**
 * `resolveBasemap` through the CLI's real transport (ml-0vdf.9 U6): the
 * `BasemapTransport` form the changeset advertises, end to end, rather than
 * a `{ fetchJson }` stub. `mlym emit` still passes no transport (pinned by
 * emit-basemap-consumers.test.ts); this is what a build that passes one gets.
 */

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EmitError, resolveBasemap } from '@maplibre-yaml/core';
import { createNodeTransport } from '../src/lib/transport';

const STYLE = { version: 8, name: 'Base', sources: {}, layers: [{ id: 'bg', type: 'background' }] };

let server: Server;
let base = '';
let seen: { url: string | undefined; accept: string | undefined }[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    seen.push({ url: req.url, accept: req.headers['accept'] });
    if (req.url === '/style.json') res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(STYLE));
    else res.writeHead(404, 'Not Found').end();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((done) => server.close(() => done())));

describe('resolveBasemap through the CLI transport', () => {
  it('reads the style whole, in one JSON request', async () => {
    seen = [];
    await expect(resolveBasemap(`${base}/style.json`, createNodeTransport({ timeoutMs: 5000 }))).resolves.toEqual(STYLE);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe('/style.json');
    expect(seen[0]!.accept).toMatch(/application\/json/);
  });

  it("names the URL and the transport's reason when the read fails", async () => {
    const failure = resolveBasemap(`${base}/gone.json`, createNodeTransport({ timeoutMs: 5000 }));
    await expect(failure).rejects.toBeInstanceOf(EmitError);
    await expect(failure).rejects.toThrow(new RegExp(`Could not fetch the basemap at ${base}/gone\\.json: .*404`));
  });

  it('refuses a scheme the transport does not read, before any request', async () => {
    seen = [];
    await expect(resolveBasemap('ftp://tiles.test/style.json', createNodeTransport())).rejects.toBeInstanceOf(EmitError);
    expect(seen).toEqual([]);
  });
});
