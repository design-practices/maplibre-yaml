/**
 * What `mlym validate --resolve` reports, pinned as a consumer sees it
 * (ml-0vdf.9 U4): for each document, the whole `ValidationResult` (valid,
 * errors with their paths, kinds and words, warnings) and the requests the
 * fixture servers saw, in order.
 *
 * U4 moved the STAC walk behind `checkRemote(document, reader)`. This file
 * was written against the old wiring (`resolveDocumentStac` in
 * `lib/validator.ts`) and its snapshot recorded there; it passes unchanged
 * on the new one, which is what "behaviour-neutral" means for this unit
 * (docs/solutions/transport-collapse-prove-neutral-on-old-code-with-a-strict-mock.md).
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateFile } from '../src/lib/validator';
import type { ValidationResult } from '../src/types';
import { serveFixtures, GALLERY_ASSETS, type FixtureServer } from './helpers/fixture-server';

const map = (sources: string, layers = '  - { id: d, type: fill, source: districts }') => `
type: map
id: stac
config:
  center: [10.2, 42.15]
  zoom: 10
  mapStyle: https://demotiles.maplibre.org/style.json
sources:
${sources}
layers:
${layers}
`;

describe('validate --resolve, as a consumer sees it', () => {
  let gallery: FixtureServer;
  let other: FixtureServer;
  let dir: string;
  let n = 0;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mlym-resolve-pin-'));
    // A second origin whose catalogs misbehave: one links a local file, one isn't JSON.
    const served = join(dir, 'served');
    await mkdir(served);
    await writeFile(
      join(served, 'sneaky.json'),
      JSON.stringify({
        type: 'Catalog',
        stac_version: '1.0.0',
        id: 'sneaky',
        description: 'links a local file',
        links: [{ rel: 'child', href: 'file:///etc/hostname', type: 'application/json' }],
      })
    );
    await writeFile(join(served, 'broken.json'), '{ not json');
    // A local item beside the documents, whose asset is a relative file.
    await writeFile(
      join(dir, 'item.json'),
      JSON.stringify({
        type: 'Feature',
        stac_version: '1.0.0',
        id: 'local',
        geometry: null,
        bbox: [10, 42, 11, 43],
        properties: { datetime: '2024-01-01T00:00:00Z' },
        links: [],
        assets: { data: { href: './data.parquet', type: 'application/vnd.apache.parquet', roles: ['data'] } },
      })
    );
    gallery = await serveFixtures();
    other = await serveFixtures(served);
  });
  afterAll(async () => {
    await gallery.close();
    await other.close();
    await rm(dir, { recursive: true, force: true });
  });

  /** Validate `text` with `--resolve`; the result and the requests, with the ports and the temp folder made stable. */
  const pin = async (text: string, options: Parameters<typeof validateFile>[1] = {}, concurrent = false) => {
    const file = join(dir, `doc-${n++}.yaml`);
    await writeFile(file, text);
    const seen = [gallery.requests.length, other.requests.length] as const;
    const result: ValidationResult = await validateFile(file, { resolve: true, ...options });
    const stable = (s: string) =>
      s
        .split(gallery.origin).join('<gallery>')
        .split(other.origin).join('<other>')
        .split(GALLERY_ASSETS).join('<assets>')
        .split(dir).join('<dir>');
    return JSON.parse(
      stable(
        JSON.stringify({
          result: { ...result, file: '<file>' },
          // Two sources' walks run side by side: their requests interleave in any order.
          requests: Object.fromEntries(
            ([['gallery', gallery, seen[0]], ['other', other, seen[1]]] as const).map(([name, server, from]) => {
              const paths = server.requests.slice(from);
              return [name, concurrent ? paths.sort() : paths];
            })
          ),
        })
      )
    );
  };
  const districts = () => `${gallery.origin}/stac/boundaries/districts/collection.json`;

  it('a document without stac: sources: no request, no diagnostic', async () => {
    expect(await pin(map('  districts: { type: geojson, data: { type: FeatureCollection, features: [] } }'))).toMatchSnapshot();
  });

  it('a collection whose asset resolves', async () => {
    expect(await pin(map(`  districts: { type: geojson, stac: ${districts()} }`))).toMatchSnapshot();
  });

  it('a missing asset', async () => {
    expect(await pin(map(`  districts: { type: geojson, stac: { href: ${districts()}, asset: nope } }`))).toMatchSnapshot();
  });

  it('an asset the source type cannot read', async () => {
    expect(await pin(map(`  districts: { type: geojson, stac: { href: ${districts()}, asset: visual } }`))).toMatchSnapshot();
  });

  it('a catalog that is not there (404)', async () => {
    expect(await pin(map(`  districts: { type: geojson, stac: ${gallery.origin}/stac/nope/collection.json }`))).toMatchSnapshot();
  });

  it('an inline layer source and a named one, both failing', async () => {
    expect(
      await pin(
        map(
          `  districts: { type: geojson, stac: { href: ${districts()}, asset: nope } }`,
          `  - { id: d, type: fill, source: districts }
  - id: i
    type: raster
    source: { type: raster, stac: { href: ${gallery.origin}/stac/raster/imagery/collection.json, item: r9 } }`
        ),
        {},
        true
      )
    ).toMatchSnapshot();
  });

  it('a format v2 runtime.stac', async () => {
    expect(
      await pin(`
type: map
version: 2
id: stac
runtime:
  map: { center: [10.2, 42.15], zoom: 10 }
style:
  basemap: https://example.com/style.json
  sources:
    districts:
      type: geojson
      runtime: { stac: { href: ${districts()}, asset: nope } }
  layers:
    - { id: d, type: fill, source: districts }
`)
    ).toMatchSnapshot();
  });

  it('a local catalog named by its path, and a relative local item', async () => {
    expect(await pin(map(`  districts: { type: geojson, stac: ${GALLERY_ASSETS}/stac/boundaries/districts/collection.json }`))).toMatchSnapshot();
    expect(await pin(map('  districts: { type: geojson, stac: ./item.json }'))).toMatchSnapshot();
  });

  it('a catalog on the web that links a local file', async () => {
    expect(await pin(map(`  districts: { type: geojson, stac: { href: ${other.origin}/sneaky.json, collection: x } }`))).toMatchSnapshot();
  });

  it('a catalog that is not JSON', async () => {
    expect(await pin(map(`  districts: { type: geojson, stac: ${other.origin}/broken.json }`))).toMatchSnapshot();
  });

  it('an injected fetchJson that rejects with a status', async () => {
    const calls: string[] = [];
    const fetchJson = async (url: string) => {
      calls.push(url);
      throw Object.assign(new Error('HTTP 503 Service Unavailable'), { status: 503, statusText: 'Service Unavailable' });
    };
    expect(await pin(map('  districts: { type: geojson, stac: https://stac.example.org/collection.json }'), { fetchJson })).toMatchSnapshot();
    expect(calls).toEqual(['https://stac.example.org/collection.json']);
  });

  it('without --resolve, a stac: source is not read', async () => {
    expect(await pin(map(`  districts: { type: geojson, stac: ${districts()} }`), { resolve: false })).toMatchSnapshot();
  });
});
