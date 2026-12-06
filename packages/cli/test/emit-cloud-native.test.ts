/**
 * `mlym emit` with cloud-native sources (0.9, ml-cnv): a FlatGeobuf or GeoParquet file is
 * read and inlined as GeoJSON (style.json can't carry a decoder); a file
 * that can't be read leaves the source empty, reported lossy, so --strict
 * refuses. PMTiles export as pmtiles:// URLs.
 */

import { describe, it, expect } from 'vitest';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { YAMLParser, EmitError } from '@maplibre-yaml/core';
import { emitStyle } from '../src/commands/emit';
import { resolveDataRefs } from '../src/lib/data-refs';
import { createDataLoader } from '../src/lib/data-loader';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const FIXTURES = join(REPO, 'docs/public/gallery-assets/cloud-native');
/** A document path in the fixtures folder (the file need not exist). */
const DOC_PATH = join(FIXTURES, 'map.yaml');

const parse = (yaml: string) => {
  const result = YAMLParser.safeParseMapBlock(yaml);
  if (!result.success) throw new Error(JSON.stringify(result.errors));
  return result.data;
};

const doc = (url: string) => `
type: map
id: cn
config:
  center: [10.2, 42.15]
  zoom: 10
sources:
  districts:
    type: geojson
    url: ${url}
  tiles:
    type: vector
    url: districts.pmtiles
layers:
  - { id: d, type: fill, source: districts }
  - { id: t, type: line, source: tiles, source-layer: districts }
`;

describe('emit: FlatGeobuf → inline GeoJSON', () => {
  it('reads the file beside the document and inlines every feature', async () => {
    const { style, warnings } = await emitStyle(parse(doc('districts.fgb')), 'strict', { trust: 'untrusted' }, {
      documentPath: DOC_PATH,
    });
    const sources = style.sources as Record<string, Record<string, unknown>>;
    const data = sources.districts.data as { features: unknown[] };
    expect(data.features).toHaveLength(48);
    expect(sources.districts.url).toBeUndefined();
    expect(sources.tiles.url).toBe('pmtiles://districts.pmtiles');
    expect(warnings.some((w) => w.kind === 'lossy')).toBe(false);
  });

  it('an unreadable file: empty source, lossy — and --strict refuses', async () => {
    const block = parse(doc('missing.fgb'));
    const { style, warnings } = await emitStyle(block, 'with-fallbacks', { trust: 'untrusted' }, {
      documentPath: DOC_PATH,
    });
    const sources = style.sources as Record<string, Record<string, unknown>>;
    expect((sources.districts.data as { features: unknown[] }).features).toEqual([]);
    expect(warnings).toContainEqual(
      expect.objectContaining({ kind: 'lossy', construct: 'format.flatgeobuf', path: 'sources.districts.data' })
    );
    await expect(
      emitStyle(block, 'strict', { trust: 'untrusted' }, { documentPath: DOC_PATH })
    ).rejects.toThrow(EmitError);
  });

  it('http(s) URLs are fetched (reader injectable)', async () => {
    const seen: string[] = [];
    const { readFileSync } = await import('node:fs');
    const { resolved, warnings } = await resolveDataRefs(
      [{ source: 's', url: 'https://example.org/d.fgb', format: 'flatgeobuf' }],
      {
        reader: async (url) => {
          seen.push(url);
          return new Uint8Array(readFileSync(join(FIXTURES, 'districts.fgb')));
        },
      }
    );
    expect(seen).toEqual(['https://example.org/d.fgb']);
    expect((resolved[0]!.data as { features: unknown[] }).features).toHaveLength(48);
    expect(warnings).toEqual([]);
  });

  it('a projected file (EPSG:3857, a WKT-only header) is inlined reprojected to longitude/latitude (ml-cnv.8)', async () => {
    type Data = { features: { properties: { name: string }; geometry: { coordinates: [number, number][][] } }[] };
    const emitted = async (name: string) => {
      const { style, warnings } = await emitStyle(parse(doc(name)), 'strict', { trust: 'untrusted' }, {
        documentPath: DOC_PATH,
      });
      expect(warnings.some((w) => w.kind === 'lossy'), name).toBe(false);
      const data = (style.sources as Record<string, Record<string, unknown>>).districts.data as Data;
      return new Map(data.features.map((f) => [f.properties.name, f.geometry.coordinates.flat()]));
    };
    const twin = await emitted('districts.fgb');
    for (const name of ['districts-3857.fgb', 'districts-tmerc-wkt.fgb']) {
      const got = await emitted(name);
      expect(got.size, name).toBe(48);
      for (const [district, points] of got) {
        points.forEach(([x, y], i) => {
          const [tx, ty] = twin.get(district)![i]!;
          expect(Math.abs(x - tx) < 1e-6 && Math.abs(y - ty) < 1e-6, `${name} ${district}`).toBe(true);
        });
      }
    }
  });

  it('a UTM file (EPSG:32632) is inlined in longitude/latitude, matching its twin by id (ml-cnv.8)', async () => {
    type Data = { features: { properties: { id: number }; geometry: { coordinates: [number, number] } }[] };
    const points = async (name: string) => {
      const { style, warnings } = await emitStyle(parse(doc(name)), 'strict', { trust: 'untrusted' }, {
        documentPath: DOC_PATH,
      });
      expect(warnings.some((w) => w.kind === 'lossy'), name).toBe(false);
      const data = (style.sources as Record<string, Record<string, unknown>>).districts.data as Data;
      return new Map(data.features.map((f) => [f.properties.id, f.geometry.coordinates]));
    };
    const twin = await points('points.fgb');
    const got = await points('points-32632.fgb');
    expect(got.size).toBe(400);
    for (const [id, [x, y]] of got) {
      const [tx, ty] = twin.get(id)!;
      expect(Math.abs(x - tx) < 1e-6 && Math.abs(y - ty) < 1e-6, `point ${id}`).toBe(true);
    }
  });

  it('a CRS with no definition: empty source, lossy, naming the code', async () => {
    const { warnings } = await resolveDataRefs(
      [{ source: 's', url: 'districts-unknown-crs.fgb', format: 'flatgeobuf' }],
      { documentPath: DOC_PATH }
    );
    expect(warnings[0]!.kind).toBe('lossy');
    expect(warnings[0]!.message).toContain('is in EPSG:3400, and maplibre-yaml has no definition for it');
  });

  it('classify: data loading decodes a FlatGeobuf file too (same path rules)', async () => {
    const data = (await createDataLoader(DOC_PATH)('districts.fgb')) as { features: unknown[] };
    expect(data.features).toHaveLength(48);
  });

  it('a FlatGeobuf source with classify: emits (breaks baked from the decoded features)', async () => {
    const yaml = `
type: map
id: cn
config:
  center: [10.2, 42.15]
  zoom: 10
sources:
  districts:
    type: geojson
    url: districts.fgb
layers:
  - id: d
    type: fill
    source: districts
    classify:
      field: population
      method: quantile
      classes: 3
      palette: Blues
`;
    const { style } = await emitStyle(parse(yaml), 'with-fallbacks', { trust: 'untrusted' }, {
      loadData: createDataLoader(DOC_PATH),
      documentPath: DOC_PATH,
    });
    const layer = (style.layers as Record<string, unknown>[]).find((l) => l.id === 'd')!;
    expect(JSON.stringify(layer.paint)).toContain('population');
  });

  it('classify: format: flatgeobuf on an extensionless URL is decoded, not read as JSON (ml-aot.79)', async () => {
    const { mkdtempSync, copyFileSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const dir = mkdtempSync(join(tmpdir(), 'mlym-fgb-'));
    try {
      copyFileSync(join(FIXTURES, 'districts.fgb'), join(dir, 'districts'));
      const yaml = `
type: map
id: cn
config:
  center: [10.2, 42.15]
  zoom: 10
sources:
  districts:
    type: geojson
    url: districts
    format: flatgeobuf
layers:
  - id: d
    type: fill
    source: districts
    classify: { field: population, method: quantile, classes: 3, palette: Blues }
`;
      const docPath = join(dir, 'map.yaml');
      const { style } = await emitStyle(parse(yaml), 'with-fallbacks', { trust: 'untrusted' }, {
        loadData: createDataLoader(docPath),
        documentPath: docPath,
      });
      const layer = (style.layers as Record<string, unknown>[]).find((l) => l.id === 'd')!;
      expect(JSON.stringify(layer.paint)).toContain('"step"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('emit: a Protomaps basemap from a .pmtiles file (ml-cnv.7)', () => {
  const yaml = `
type: map
id: pm
config:
  center: [-73.99, 40.70]
  zoom: 14
  mapStyle:
    pmtiles: data/nyc.pmtiles
    flavor: dark
    lang: es
layers:
  - id: dot
    type: circle
    source: { type: geojson, data: { type: Point, coordinates: [-73.99, 40.7] } }
`;

  it('writes the generated style: layers expanded, the file as pmtiles://, the document on top', async () => {
    const { validateStyleMin } = await import('@maplibre/maplibre-gl-style-spec');
    const { style, warnings } = await emitStyle(parse(yaml), 'strict', { trust: 'untrusted' }, {
      documentPath: DOC_PATH,
    });
    const sources = style.sources as Record<string, Record<string, unknown>>;
    expect(sources.protomaps).toMatchObject({ type: 'vector', url: 'pmtiles://data/nyc.pmtiles' });
    expect(String(sources.protomaps.attribution)).toMatch(/OpenStreetMap/);
    expect(style.sprite).toBe('https://protomaps.github.io/basemaps-assets/sprites/v4/dark');
    expect(style.glyphs).toBe('https://protomaps.github.io/basemaps-assets/fonts/{fontstack}/{range}.pbf');
    const ids = (style.layers as Array<{ id: string }>).map((l) => l.id);
    expect(ids[0]).toBe('background');
    expect(ids.length).toBeGreaterThan(50);
    expect(ids[ids.length - 1]).toBe('dot');
    expect(JSON.stringify(style.layers)).toContain('name:es');
    // Same note as any exported PMTiles source, plus the relative-path caveat.
    const note = warnings.find((w) => w.path === 'basemap.pmtiles');
    expect(note).toMatchObject({ kind: 'contract', construct: 'format.pmtiles' });
    expect(note!.message).toContain('register it with addProtocol');
    expect(note!.message).toContain('resolves against the page that loads the style');
    expect(validateStyleMin(style as never)).toEqual([]);
  });
});

describe('emit: GeoParquet → inline GeoJSON', () => {
  it('reads the file beside the document and inlines every feature, every column', async () => {
    const { style, warnings } = await emitStyle(parse(doc('districts.parquet')), 'strict', { trust: 'untrusted' }, {
      documentPath: DOC_PATH,
    });
    const sources = style.sources as Record<string, Record<string, unknown>>;
    const data = sources.districts.data as { features: { properties: Record<string, unknown> }[] };
    expect(data.features).toHaveLength(48);
    expect(Object.keys(data.features[0]!.properties).sort()).toEqual(['category', 'name', 'population']);
    expect(sources.districts.url).toBeUndefined();
    expect(warnings.some((w) => w.kind === 'lossy')).toBe(false);
    expect(warnings).toContainEqual(
      expect.objectContaining({ kind: 'contract', construct: 'format.geoparquet' })
    );
  });

  it("an author's columns: is what the snapshot carries", async () => {
    const yaml = `
type: map
id: cn
config:
  center: [10.2, 42.15]
  zoom: 10
sources:
  districts:
    type: geojson
    url: districts.parquet
    columns: [name]
layers:
  - { id: d, type: fill, source: districts }
`;
    const { style } = await emitStyle(parse(yaml), 'strict', { trust: 'untrusted' }, { documentPath: DOC_PATH });
    const data = (style.sources as Record<string, Record<string, unknown>>).districts.data as {
      features: { properties: Record<string, unknown> }[];
    };
    expect(Object.keys(data.features[0]!.properties)).toEqual(['name']);
    expect(JSON.stringify(style)).not.toContain('"columns"');
  });

  it('a projected file (EPSG:2272, EPSG:3857) is inlined reprojected to longitude/latitude (ml-cnv.8)', async () => {
    type Data = { features: { properties: { name: string }; geometry: { coordinates: [number, number][][] } }[] };
    const emitted = async (name: string) => {
      const { style, warnings } = await emitStyle(parse(doc(name)), 'strict', { trust: 'untrusted' }, {
        documentPath: DOC_PATH,
      });
      expect(warnings.some((w) => w.kind === 'lossy'), name).toBe(false);
      const data = (style.sources as Record<string, Record<string, unknown>>).districts.data as Data;
      return new Map(data.features.map((f) => [f.properties.name, f.geometry.coordinates.flat()]));
    };
    const twin = await emitted('districts.parquet');
    for (const name of ['districts-2272.parquet', 'districts-3857.parquet', 'districts-native-2272.parquet']) {
      const got = await emitted(name);
      expect(got.size, name).toBe(48);
      for (const [district, points] of got) {
        points.forEach(([x, y], i) => {
          const [tx, ty] = twin.get(district)![i]!;
          expect(Math.abs(x - tx) < 1e-6 && Math.abs(y - ty) < 1e-6, `${name} ${district}`).toBe(true);
        });
      }
    }
  });

  it('a CRS with no definition: empty source, lossy, naming the code', async () => {
    const { warnings } = await resolveDataRefs(
      [{ source: 's', url: 'districts-9999.parquet', format: 'geoparquet' }],
      { documentPath: DOC_PATH }
    );
    expect(warnings[0]!.kind).toBe('lossy');
    expect(warnings[0]!.message).toContain('is in EPSG:9999, and maplibre-yaml has no definition for it');
  });

  it('an unreadable file (GeoArrow geometry): empty source, lossy with the plain reason — --strict refuses', async () => {
    const block = parse(doc('points-geoarrow.parquet'));
    const { warnings } = await emitStyle(block, 'with-fallbacks', { trust: 'untrusted' }, {
      documentPath: DOC_PATH,
    });
    const lossy = warnings.find((w) => w.kind === 'lossy' && w.construct === 'format.geoparquet');
    expect(lossy?.message).toContain('stores its geometry as GeoArrow');
    await expect(
      emitStyle(block, 'strict', { trust: 'untrusted' }, { documentPath: DOC_PATH })
    ).rejects.toThrow(EmitError);
  });

  it('classify: data loading decodes a GeoParquet file too (same path rules)', async () => {
    const data = (await createDataLoader(DOC_PATH)('districts.parquet')) as { features: unknown[] };
    expect(data.features).toHaveLength(48);
    const zstd = (await createDataLoader(DOC_PATH)('points-zstd.parquet')) as { features: unknown[] };
    expect(zstd.features).toHaveLength(400);
  });

  it('a GeoParquet source with classify: emits (breaks baked from the decoded features)', async () => {
    const yaml = `
type: map
id: cn
config:
  center: [10.2, 42.15]
  zoom: 10
sources:
  districts:
    type: geojson
    url: districts.parquet
layers:
  - id: d
    type: fill
    source: districts
    classify: { field: population, method: quantile, classes: 3, palette: Blues }
`;
    const { style } = await emitStyle(parse(yaml), 'with-fallbacks', { trust: 'untrusted' }, {
      loadData: createDataLoader(DOC_PATH),
      documentPath: DOC_PATH,
    });
    const layer = (style.layers as Record<string, unknown>[]).find((l) => l.id === 'd')!;
    expect(JSON.stringify(layer.paint)).toContain('"step"');
  });
});

describe('emit: a COG the stock plugin cannot draw is lossy (reprojection U5, R15)', () => {
  const cogDoc = (url: string, type = 'raster') => `
type: map
id: cog
config:
  center: [10.2, 42.15]
  zoom: 10
sources:
  img:
    type: ${type}
    url: ${url}
layers:
  - { id: img, type: ${type === 'raster-dem' ? 'hillshade' : 'raster'}, source: img }
`;

  it('a Web Mercator COG exports with the contract note only', async () => {
    const { style, warnings } = await emitStyle(parse(cogDoc('imagery.cog.tif')), 'strict', { trust: 'untrusted' }, {
      documentPath: DOC_PATH,
    });
    expect((style.sources as Record<string, Record<string, unknown>>).img.url).toBe('cog://imagery.cog.tif');
    expect(warnings.some((w) => w.kind === 'lossy')).toBe(false);
    expect(warnings).toContainEqual(expect.objectContaining({ kind: 'contract', construct: 'format.cog' }));
  });

  it('an EPSG:4326 COG: lossy, naming the CRS and the stock plugin — and --strict refuses', async () => {
    for (const [name, type] of [['imagery-4326.cog.tif', 'raster'], ['elevation-4326.cog.tif', 'raster-dem']] as const) {
      const block = parse(cogDoc(name, type));
      const { style, warnings } = await emitStyle(block, 'with-fallbacks', { trust: 'untrusted' }, { documentPath: DOC_PATH });
      // The style still names the file: it draws with maplibre-yaml's runtime.
      expect(String((style.sources as Record<string, Record<string, unknown>>).img.url)).toMatch(new RegExp(`^cog://${name}`));
      const lossy = warnings.filter((w) => w.kind === 'lossy');
      expect(lossy, name).toHaveLength(1);
      expect(lossy[0]).toMatchObject({ path: 'sources.img.url', construct: 'format.cog' });
      expect(lossy[0]!.message).toContain(
        `\`${name}\` is in EPSG:4326; the style draws it only with maplibre-yaml's runtime, not the stock maplibre-cog-protocol`
      );
      await expect(emitStyle(block, 'strict', { trust: 'untrusted' }, { documentPath: DOC_PATH })).rejects.toThrow(EmitError);
    }
  });

  it('a projected COG (EPSG:32632, or Mollweide by parameters): lossy, drawn only by maplibre-yaml\'s runtime (reprojection U7)', async () => {
    for (const [name, crs] of [
      ['imagery-32632.cog.tif', 'EPSG:32632'],
      ['imagery-moll.cog.tif', 'a projection described by parameters'],
    ] as const) {
      const block = parse(cogDoc(name));
      const { warnings } = await emitStyle(block, 'with-fallbacks', { trust: 'untrusted' }, { documentPath: DOC_PATH });
      const lossy = warnings.filter((w) => w.kind === 'lossy');
      expect(lossy, name).toHaveLength(1);
      expect(lossy[0]!.message).toContain(
        `\`${name}\` is in ${crs}; the style draws it only with maplibre-yaml's runtime, not the stock maplibre-cog-protocol`
      );
      await expect(emitStyle(block, 'strict', { trust: 'untrusted' }, { documentPath: DOC_PATH })).rejects.toThrow(EmitError);
    }
  });

  it('a projected COG in a method the runtime doesn\'t include (Cassini-Soldner): lossy, drawn blank or misplaced by the stock plugin', async () => {
    const { warnings } = await emitStyle(parse(cogDoc('imagery-cass.cog.tif')), 'with-fallbacks', { trust: 'untrusted' }, {
      documentPath: DOC_PATH,
    });
    const lossy = warnings.find((w) => w.kind === 'lossy');
    expect(lossy?.message).toContain(
      '`imagery-cass.cog.tif` is in a projection described by parameters; the stock maplibre-cog-protocol draws Web Mercator'
    );
  });

  it('a projected COG whose code has no definition (EPSG:3400): the runtime refuses it too, so it is not said to draw there', async () => {
    const { readFileSync } = await import('node:fs');
    // imagery-32632.cog.tif with its ProjectedCSTypeGeoKey (3072, inline) rewritten to 3400.
    const bytes = new Uint8Array(readFileSync(join(FIXTURES, 'imagery-32632.cog.tif'))).slice(0, 65536);
    const view = new DataView(bytes.buffer);
    let patched = 0;
    for (let i = 0; i + 8 <= bytes.length; i += 2) {
      if (view.getUint16(i, true) === 3072 && view.getUint16(i + 2, true) === 0 && view.getUint16(i + 6, true) === 32632) {
        view.setUint16(i + 6, 3400, true);
        patched++;
      }
    }
    expect(patched).toBe(1);
    const { warnings } = await emitStyle(parse(cogDoc('https://example.org/alberta.tif')), 'with-fallbacks', { trust: 'untrusted' }, {
      documentPath: DOC_PATH,
      headReader: async (_, length) => bytes.subarray(0, length),
    });
    const lossy = warnings.find((w) => w.kind === 'lossy');
    expect(lossy?.message).toContain(
      '`https://example.org/alberta.tif` is in EPSG:3400; the stock maplibre-cog-protocol draws Web Mercator'
    );
  });

  it('an http(s) COG: one header read of its first 64 KB (reader injectable); an unreadable header is not reported', async () => {
    const { readFileSync } = await import('node:fs');
    const seen: [string, number][] = [];
    const { warnings } = await emitStyle(
      parse(cogDoc('https://example.org/data/imagery-4326.cog.tif')),
      'with-fallbacks',
      { trust: 'untrusted' },
      {
        documentPath: DOC_PATH,
        headReader: async (url, length) => {
          seen.push([url, length]);
          return new Uint8Array(readFileSync(join(FIXTURES, 'imagery-4326.cog.tif'))).subarray(0, length);
        },
      }
    );
    expect(seen).toEqual([['https://example.org/data/imagery-4326.cog.tif', 65536]]);
    expect(warnings.filter((w) => w.kind === 'lossy')).toHaveLength(1);

    const missing = await emitStyle(parse(cogDoc('missing.cog.tif')), 'strict', { trust: 'untrusted' }, { documentPath: DOC_PATH });
    expect(missing.warnings.some((w) => w.kind === 'lossy')).toBe(false);
  });
});
