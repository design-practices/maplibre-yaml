/**
 * `mlym validate` with `stac:` sources (ml-37r.10 U4, R19): offline by
 * default — the document is checked, the catalog is not read — and with
 * `--resolve` each `stac:` is resolved, a failure reported as an error in
 * the resolver's words, and an asset the source type cannot read as an
 * error too.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateFile } from '../src/lib/validator';
import { serveFixtures, GALLERY_ASSETS, type FixtureServer } from './helpers/fixture-server';

const execRaw = promisify(exec);
const execAsync = (command: string) =>
  execRaw(command, { env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '', CI: '' } });
const CLI = join(process.cwd(), 'dist/cli.js');

const doc = (stac: string) => `
type: map
id: stac
config:
  center: [10.2, 42.15]
  zoom: 10
  mapStyle: https://demotiles.maplibre.org/style.json
sources:
  districts:
    type: geojson
    stac: ${stac}
layers:
  - { id: d, type: fill, source: districts }
`;

describe('validate: stac: sources', () => {
  let server: FixtureServer;
  let dir: string;
  let n = 0;
  const write = async (text: string) => {
    const file = join(dir, `doc-${n++}.yaml`);
    await writeFile(file, text);
    return file;
  };
  beforeAll(async () => {
    server = await serveFixtures();
    dir = await mkdtemp(join(tmpdir(), 'mlym-validate-stac-'));
  });
  afterAll(async () => {
    await server.close();
    await rm(dir, { recursive: true, force: true });
  });
  const collection = () => `${server.origin}/stac/boundaries/districts/collection.json`;

  it('without --resolve the document passes and nothing is fetched', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      const result = await validateFile(await write(doc(collection())));
      expect(result.valid).toBe(true);
      expect(result.errors).toEqual([]);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(server.requests).toEqual([]);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('--resolve reads the catalog and passes when the asset resolves', async () => {
    const result = await validateFile(await write(doc(collection())), { resolve: true });
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
    expect(server.requests).toContain('/stac/boundaries/districts/collection.json');
  });

  it('--resolve: a missing asset is an error with the listing, at the stac key', async () => {
    const result = await validateFile(
      await write(doc(`{ href: ${collection()}, asset: nope }`)),
      { resolve: true }
    );
    expect(result.valid).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ path: 'sources.districts.stac', severity: 'error', kind: 'resolve' });
    expect(result.errors[0]!.message).toContain('has no asset `nope`');
    expect(result.errors[0]!.message).toContain('data (geoparquet, data)');
  });

  it('--resolve: an asset the source type cannot read is an error', async () => {
    const result = await validateFile(
      await write(doc(`{ href: ${collection()}, asset: visual }`)),
      { resolve: true }
    );
    expect(result.valid).toBe(false);
    // The resolver refuses it (the chunk checks an explicit asset: against the type), with the listing.
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]!.message).toContain('asset `visual` is pmtiles, which a geojson source cannot read');
    expect(result.errors[0]!.message).toContain('it has: data (geoparquet, data)');
    expect(result.errors[0]!.path).toBe('sources.districts.stac');
  });

  it('--resolve: an inline layer source is reported at its layer path', async () => {
    const inline = await validateFile(
      await write(`
type: map
id: stac
config: { center: [10.2, 42.15], zoom: 10 }
layers:
  - id: d
    type: fill
    source: { type: geojson, stac: { href: ${collection()}, asset: nope } }
`),
      { resolve: true }
    );
    expect(inline.valid).toBe(false);
    expect(inline.errors[0]!.path).toBe('layers.0.source.stac');
    expect(inline.errors[0]!.message).toContain('has no asset `nope`');
  });

  // Core's resolver scans `style.sources` / `style.layers` for a format v2
  // document, with `stac` under the source's `runtime` (U3).
  it('--resolve: a format v2 runtime.stac is resolved and reported at style.sources.<id>.runtime.stac', async () => {
    const v2 = await validateFile(
      await write(`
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
      runtime: { stac: { href: ${collection()}, asset: nope } }
  layers:
    - { id: d, type: fill, source: districts }
`),
      { resolve: true }
    );
    expect(v2.valid).toBe(false);
    expect(v2.errors[0]!.path).toBe('style.sources.districts.runtime.stac');
  });

  it('--resolve with the host down: an error in the resolver\'s words', async () => {
    const offline = await serveFixtures();
    await offline.close();
    const result = await validateFile(
      await write(doc(`${offline.origin}/stac/boundaries/districts/collection.json`)),
      { resolve: true }
    );
    expect(result.valid).toBe(false);
    expect(result.errors[0]!.kind).toBe('resolve');
    expect(result.errors[0]!.message).toMatch(/couldn't be reached|couldn't read|fetch failed/i);
  });

  // A story keeps its sources and layers at its root (chapters name layer ids only): --resolve reads them too.
  it('--resolve: a scrollytelling story\'s stac sources are resolved', async () => {
    const story = (stac: string) => `
type: scrollytelling
id: story
config: { center: [10.2, 42.15], zoom: 10, mapStyle: https://demotiles.maplibre.org/style.json }
sources:
  districts: { type: geojson, stac: ${stac} }
layers:
  - { id: d, type: fill, source: districts }
  - id: i
    type: raster
    source: { type: raster, stac: { href: ${server.origin}/stac/raster/imagery/collection.json, item: r9 } }
chapters:
  - { id: one, title: One, center: [10.2, 42.15], zoom: 10 }
`;
    const before = server.requests.length;
    const bad = await validateFile(await write(story(`{ href: ${collection()}, asset: nope }`)), { resolve: true });
    expect(server.requests.length).toBeGreaterThan(before);
    expect(bad.valid).toBe(false);
    expect(bad.errors.map((e) => [e.path, e.kind])).toEqual([
      ['sources.districts.stac', 'resolve'],
      ['layers.1.source.stac', 'resolve'],
    ]);
    expect(bad.errors[1]!.message).toContain('has no item `r9`');
  });

  it('--resolve over a local catalog (a path beside the document): its children and file: assets resolve', async () => {
    const result = await validateFile(await write(doc(`${GALLERY_ASSETS}/stac/boundaries/districts/collection.json`)), { resolve: true });
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
  });

  describe('through the CLI (needs dist/cli.js)', () => {
    it('AE6: validate passes offline; validate --resolve against a missing asset exits 1 with the listing', async () => {
      const offline = await serveFixtures();
      await offline.close();
      const file = await write(doc(`{ href: ${offline.origin}/stac/x/collection.json, asset: nope }`));
      const { stdout } = await execAsync(`node "${CLI}" validate "${file}"`);
      expect(stdout).toContain('✓');

      const missing = await write(doc(`{ href: ${collection()}, asset: nope }`));
      try {
        await execAsync(`node "${CLI}" validate --resolve "${missing}"`);
        expect.unreachable('should have exited non-zero');
      } catch (error: any) {
        expect(error.code).toBe(1);
        expect(error.stdout).toContain('sources.districts.stac');
        expect(error.stdout).toContain('has no asset `nope`');
        expect(error.stdout).toContain('it has: data (geoparquet, data)');
      }
    });

    it('--help documents the flag', async () => {
      // citty prints help through consola, which goes silent when it detects
      // a test runner: run the CLI as a user would (as emit-command.test.ts does).
      const env = { ...process.env, NO_COLOR: '1' };
      for (const key of ['VITEST', 'VITEST_POOL_ID', 'VITEST_WORKER_ID', 'TEST', 'NODE_ENV']) delete env[key];
      const { stdout } = await execRaw(`node "${CLI}" validate --help`, { env });
      expect(stdout).toContain('--resolve');
      expect(stdout).toMatch(/offline/);
    });
  });
});
