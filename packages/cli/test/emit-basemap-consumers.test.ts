/**
 * What `mlym emit` does with a basemap URL, pinned as a consumer sees it
 * (ml-0vdf.9 U6): the emitted style and its warnings, or the error's class
 * and words, and the requests the fixture server saw.
 *
 * U6 folded core's `BasemapFetcher` into a `Transport`'s `fetchJson`; the
 * CLI still passes no transport, so its plain `fetch` must be unchanged.
 * The snapshot was recorded on the old wiring and is byte-identical on the
 * new (docs/solutions/transport-collapse-prove-neutral-on-old-code-with-a-strict-mock.md).
 */

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { YAMLParser } from '@maplibre-yaml/core';
import { emitStyle } from '../src/commands/emit';

const BASE = {
  version: 8,
  name: 'Base',
  glyphs: 'https://t.test/{fontstack}/{range}.pbf',
  sources: { base: { type: 'vector', url: 'https://t.test/v.json' } },
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#eee' } }],
};

let server: Server;
let base = '';
let requests: string[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    if (req.url === '/style.json') res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(BASE));
    else res.writeHead(404, 'Not Found').end();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((done) => server.close(() => done())));

const doc = (mapStyle: string) => `
type: map
id: parcels
config:
  center: [-73.98, 40.75]
  zoom: 12
  mapStyle: ${mapStyle}
sources:
  parcels:
    type: geojson
    data: { type: FeatureCollection, features: [] }
layers:
  - id: fill
    type: fill
    source: parcels
    paint: { fill-color: "#8899aa" }
`;

async function emitted(mapStyle: string, mode: 'with-fallbacks' | 'strict' = 'with-fallbacks') {
  requests = [];
  const parsed = YAMLParser.safeParseMapBlock(doc(mapStyle));
  if (!parsed.success) throw new Error(JSON.stringify(parsed.errors));
  try {
    const { style, warnings } = await emitStyle(parsed.data, mode, { trust: 'untrusted' });
    return { style, warnings, requests: [...requests] };
  } catch (e) {
    const name = e instanceof Error ? e.constructor.name : typeof e;
    const message = e instanceof Error ? e.message : String(e);
    return { error: `${name}: ${message.split(base).join('<server>')}`, requests: [...requests] };
  }
}

describe('mlym emit with a basemap URL (U6 neutrality pin)', () => {
  it('records the same style, warnings, errors and requests on the old and the new wiring', async () => {
    const recorded = {
      'basemap URL, merged': await emitted(`${base}/style.json`),
      'basemap URL, strict': await emitted(`${base}/style.json`, 'strict'),
      'basemap URL, 404': await emitted(`${base}/gone.json`),
    };
    const stable = JSON.stringify(recorded, null, 2).split(base).join('<server>');
    await expect(`${stable}\n`).toMatchFileSnapshot('./__snapshots__/emit-basemap-consumers.json');
  });
});
