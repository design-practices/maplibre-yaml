/**
 * `mlym emit` with `stac:` sources (ml-37r.10 U4, R20): the catalog is read
 * before projection and the asset it names becomes the source's URL, after
 * which the cloud-native lowering runs as for a plain `url:` (GeoParquet
 * inlined, PMTiles → `pmtiles://`, COG → `cog://`). A `fitTo` on a resolved
 * source frames the catalog bbox (KTD6). Without the catalog host the
 * export fails with the resolver's message — there is no fallback for a
 * source with no data URL — and `--strict` refuses too.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { YAMLParser, EmitError } from '@maplibre-yaml/core';
import { emitStyle } from '../src/commands/emit';
import { serveFixtures, type FixtureServer } from './helpers/fixture-server';

const execAsync = promisify(exec);
const CLI = join(process.cwd(), 'dist/cli.js');

const parse = (yaml: string) => {
  const result = YAMLParser.safeParseMapBlock(yaml);
  if (!result.success) throw new Error(JSON.stringify(result.errors));
  return result.data;
};

type Sources = Record<string, Record<string, unknown>>;

/** The three acceptance maps (AE1, AE2, AE3) in one document, plus `extra` under config. */
const doc = (origin: string, extra = '') => `
type: map
id: stac
config:
  center: [0, 0]
  zoom: 1
  ${extra}
sources:
  districts:
    type: geojson
    stac: ${origin}/stac/boundaries/districts/collection.json
  tiles:
    type: vector
    stac: ${origin}/stac/boundaries/districts/collection.json
  scene:
    type: raster
    stac:
      href: ${origin}/stac/catalog.json
      collection: raster/imagery
      item: r1
layers:
  - { id: d, type: fill, source: districts }
  - { id: t, type: line, source: tiles, source-layer: districts }
  - { id: s, type: raster, source: scene }
`;

describe('emit: stac: sources are resolved before projection', () => {
  let server: FixtureServer;
  let dir: string;
  beforeAll(async () => {
    server = await serveFixtures();
    dir = await mkdtemp(join(tmpdir(), 'mlym-stac-'));
  });
  afterAll(async () => {
    await server.close();
    await rm(dir, { recursive: true, force: true });
  });
  const docPath = () => join(dir, 'map.yaml');

  it('geojson → the GeoParquet data asset, inlined; vector → pmtiles://; raster item → cog:// (strict passes)', async () => {
    const { style, warnings } = await emitStyle(parse(doc(server.origin)), 'strict', { trust: 'untrusted' }, {
      documentPath: docPath(),
    });
    const sources = style.sources as Sources;

    // AE1: the `data` GeoParquet asset, read and inlined like a url: source.
    const data = sources.districts!.data as { features: unknown[] };
    expect(data.features.length).toBeGreaterThan(0);
    expect(sources.districts!.url).toBeUndefined();
    expect(sources.districts!.stac).toBeUndefined();
    // R16: providers with producer/licensor roles and the SPDX license.
    expect(sources.districts!.attribution).toBe('maplibre-yaml fixtures · CC0-1.0');

    // AE2 / AE6: the rel: pmtiles link, as a pmtiles:// URL — with the same
    // contract warning a plain .pmtiles url: gets.
    expect(sources.tiles!.url).toBe(`pmtiles://${server.origin}/cloud-native/districts.pmtiles`);
    expect(warnings).toContainEqual(
      expect.objectContaining({ kind: 'contract', construct: 'format.pmtiles', path: 'sources.tiles.url' })
    );

    // AE3: two child hops to the item, its COG data asset as cog://.
    expect(String(sources.scene!.url)).toMatch(/^cog:\/\//);
    expect(String(sources.scene!.url)).toContain('/cloud-native/imagery.cog.tif');
    expect(sources.scene!.attribution).toBe('maplibre-yaml fixtures · CC-BY-4.0');

    // Nothing lossy: the stac key is gone, the sources are complete.
    expect(warnings.filter((w) => w.kind === 'lossy')).toEqual([]);
    expect(JSON.stringify(style)).not.toContain('"stac"');
  });

  it('fitTo on a resolved source frames the catalog bbox — for GeoJSON and for PMTiles alike (KTD6)', async () => {
    for (const source of ['districts', 'tiles']) {
      const { style, warnings } = await emitStyle(
        parse(doc(server.origin, `fitTo: ${source}`)),
        'with-fallbacks',
        { trust: 'untrusted' },
        { documentPath: docPath() }
      );
      // The collection extent is [10, 42, 10.4, 42.3]: centered on it, zoomed in.
      const center = style.center as [number, number];
      expect(center[0]).toBeCloseTo(10.2, 3);
      expect(center[1]).toBeCloseTo(42.15, 1);
      expect(style.zoom as number).toBeGreaterThan(9);
      expect(warnings.find((w) => w.construct === 'fitTo')?.message).toMatch(/lowered to center/);
    }
  });

  it('the catalog host down: the export fails with the resolver\'s message, in both modes', async () => {
    const offline = await serveFixtures();
    const block = parse(doc(offline.origin));
    await offline.close();
    for (const mode of ['with-fallbacks', 'strict'] as const) {
      const failure = await emitStyle(block, mode, { trust: 'untrusted' }, { documentPath: docPath() }).then(
        () => undefined,
        (e: unknown) => e as Error
      );
      expect(failure).toBeInstanceOf(EmitError);
      expect(failure!.message).toContain('could not resolve source "districts"');
      expect(failure!.message).toContain('could not resolve source "scene"');
      // The resolver's own sentence for a host that doesn't answer.
      expect(failure!.message).toMatch(/couldn't be reached|couldn't read|fetch failed/i);
    }
  });

  describe('through the CLI (needs dist/cli.js)', () => {
    it('AE6: writes a style whose vector source has the resolved pmtiles:// URL', async () => {
      const file = join(dir, 'cli.yaml');
      await writeFile(file, doc(server.origin));
      const { stdout } = await execAsync(`node "${CLI}" emit "${file}"`);
      const style = JSON.parse(stdout);
      expect(style.sources.tiles.url).toBe(`pmtiles://${server.origin}/cloud-native/districts.pmtiles`);
      expect(style.sources.districts.data.features.length).toBeGreaterThan(0);
    });

    it('offline: exit 1 and the resolver\'s message on stderr; --strict refuses too', async () => {
      const offline = await serveFixtures();
      await offline.close();
      const file = join(dir, 'offline.yaml');
      await writeFile(file, doc(offline.origin));
      for (const flags of ['', '--strict']) {
        try {
          await execAsync(`node "${CLI}" emit "${file}" ${flags}`);
          expect.unreachable('should have exited non-zero');
        } catch (error: any) {
          expect(error.code).toBe(1);
          expect(error.stderr).toContain('could not resolve source "tiles"');
          expect(error.stdout).toBe('');
        }
      }
    });
  });
});
