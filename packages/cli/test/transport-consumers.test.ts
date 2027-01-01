/**
 * The three modules that had their own `fetch` now read through the CLI's
 * transport (lib/transport.ts; ml-0vdf.9 U2). What they tell the user is
 * unchanged: the data loader's failure words, the COG header read from a
 * server that ignores ranges, the STAC read's scheme refusal. Against a
 * local fixture server (which answers every request whole, as
 * `python -m http.server` does) and local files — no network.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { serveFixtures, GALLERY_ASSETS, type FixtureServer } from './helpers/fixture-server';
import { createDataLoader } from '../src/lib/data-loader';
import { defaultHeadReader } from '../src/lib/cog-refs';
import { fetchJsonNode } from '../src/lib/stac';

let server: FixtureServer;
let dir: string;

beforeAll(async () => {
  server = await serveFixtures();
  dir = await mkdtemp(join(tmpdir(), 'mlym-transport-'));
  await writeFile(join(dir, 'broken.geojson'), '{ not json');
  await writeFile(join(dir, 'ok.geojson'), '{"type":"FeatureCollection","features":[]}');
});

afterAll(async () => {
  await server.close();
  await rm(dir, { recursive: true, force: true });
});

describe('the data loader, through the transport', () => {
  const load: ReturnType<typeof createDataLoader> = (url, options) => createDataLoader(join(dir, 'map.yaml'))(url, options);

  it('loads JSON from http and from a path beside the document', async () => {
    await expect(load(`${server.origin}/cloud-native/aleutians.geojson`)).resolves.toMatchObject({ type: 'FeatureCollection' });
    await expect(load('ok.geojson')).resolves.toEqual({ type: 'FeatureCollection', features: [] });
  });

  it('decodes a FlatGeobuf file fetched whole', async () => {
    await expect(load(`${server.origin}/cloud-native/districts.fgb`)).resolves.toMatchObject({ type: 'FeatureCollection' });
  });

  it('keeps its failure words', async () => {
    await expect(load(`${server.origin}/missing.geojson`)).rejects.toThrow(/^the server answered 404 Not Found$/);
    await expect(load(`${server.origin}/cloud-native/global-0360.cog.tif`)).rejects.toThrow(/^the response is not JSON$/);
    await expect(load('broken.geojson')).rejects.toThrow(/broken\.geojson is not valid JSON \(/);
    await expect(load('nowhere.geojson')).rejects.toThrow(/^no file found \(looked for /);
    await expect(load('http://127.0.0.1:1/x.geojson')).rejects.toThrow(/^the request failed \(/);
  });
});

describe('the COG header read, through the transport', () => {
  const cog = 'cloud-native/elevation.cog.tif';
  const want = new Uint8Array(readFileSync(join(GALLERY_ASSETS, cog)));

  it('reads the first bytes of a local file', async () => {
    const head = await defaultHeadReader(pathToFileURL(join(GALLERY_ASSETS, cog)).href, 1024);
    expect(head).toEqual(want.slice(0, 1024));
  });

  it('reads the first bytes from a server that ignores ranges (the whole file, cut)', async () => {
    const head = await defaultHeadReader(`${server.origin}/${cog}`, 1024);
    expect(head).toEqual(want.slice(0, 1024));
  });

  it('reads a file shorter than the head whole', async () => {
    const small = 'cloud-native/global-0360.cog.tif';
    const head = await defaultHeadReader(pathToFileURL(join(GALLERY_ASSETS, small)).href, 64 * 1024);
    expect(head).toEqual(new Uint8Array(readFileSync(join(GALLERY_ASSETS, small))));
  });
});

describe('the STAC JSON read, through the transport', () => {
  it('reads http and file:, and refuses any other scheme in its own words', async () => {
    await expect(fetchJsonNode(`${server.origin}/stac/catalog.json`, {})).resolves.toMatchObject({ type: 'Catalog' });
    await expect(fetchJsonNode(pathToFileURL(join(GALLERY_ASSETS, 'stac/catalog.json')).href, {})).resolves.toMatchObject({ type: 'Catalog' });
    await expect(fetchJsonNode(`${server.origin}/stac/catalog.json`, { maxBytes: 10 })).rejects.toMatchObject({ name: 'BodyTooLarge' });
    await expect(fetchJsonNode('s3://bucket/catalog.json', {})).rejects.toThrow(
      'only http(s) URLs (or a file beside the document) can be read, not `s3://bucket/catalog.json`'
    );
  });
});
