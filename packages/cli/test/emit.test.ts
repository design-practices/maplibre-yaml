/**
 * @file Unit tests for the emit command's compile step
 * @module @maplibre-yaml/cli/test
 *
 * @description
 * `emitStyle` is the exit-free core of `mlym emit`, so it can be exercised
 * without spawning a process. The end-to-end command behavior (arg parsing,
 * exit codes, stdout/stderr split) is covered by the integration test, which
 * needs a built CLI.
 */

import { describe, it, expect } from 'vitest';
import { YAMLParser } from '@maplibre-yaml/core';
import { emitStyle, trustFlagNote } from '../src/commands/emit';

const parse = (yaml: string) => {
  const result = YAMLParser.safeParseMapBlock(yaml);
  if (!result.success) throw new Error(JSON.stringify(result.errors));
  return result.data;
};

const DOC = `
type: map
id: parcels
config:
  center: [-73.98, 40.75]
  zoom: 12
sources:
  parcels:
    type: geojson
    data: { type: FeatureCollection, features: [] }
    refresh:
      refreshInterval: 5000
layers:
  - id: fill
    type: fill
    source: parcels
    paint: { fill-color: "#8899aa" }
    interactive:
      hover: { highlight: true }
`;

describe('emitStyle', () => {
  it('compiles a document to a spec-valid style, dropping the runtime half', async () => {
    const { style, warnings } = await emitStyle(parse(DOC), 'with-fallbacks', {
      trust: 'untrusted',
    });

    expect(style['version']).toBe(8);
    // The runtime half is gone: no interactive on the layer, no refresh on the source.
    const layers = style['layers'] as Record<string, unknown>[];
    expect(layers[0]).not.toHaveProperty('interactive');
    const sources = style['sources'] as Record<string, Record<string, unknown>>;
    expect(sources['parcels']).not.toHaveProperty('refresh');
    // The source had compile-time data, so its live-data loss is a contract
    // warning — per construct since the export-class registry (U3), with the
    // machine-readable construct field.
    expect(
      warnings.some(
        (w) =>
          w.path === 'sources.parcels.refresh' &&
          w.kind === 'contract' &&
          w.construct === 'source.refresh',
      ),
    ).toBe(true);
  });

  it('merges an inline basemap so the output is self-contained', async () => {
    const withBase = DOC.replace(
      'config:\n  center',
      `config:
  mapStyle:
    version: 8
    name: Base
    sources: { base: { type: vector, url: "https://t.test/v.json" } }
    layers: [{ id: bg, type: background, paint: { background-color: "#eee" } }]
  center`,
    );
    const { style } = await emitStyle(parse(withBase), 'with-fallbacks', { trust: 'untrusted' });

    expect(Object.keys(style['sources'] as object).sort()).toEqual(['base', 'parcels']);
    const ids = (style['layers'] as Record<string, unknown>[]).map((l) => l['id']);
    expect(ids).toEqual(['bg', 'fill']);
  });

  it('inlines state below the target floor', async () => {
    const stateDoc = `
type: map
id: s
config:
  center: [0, 0]
  zoom: 5
state:
  scenario:
    default: built
sources:
  s: { type: geojson, data: { type: FeatureCollection, features: [] } }
layers:
  - id: a
    type: fill
    source: s
    paint:
      fill-opacity: ["case", ["==", ["global-state", "scenario"], "built"], 1, 0.3]
`;
    const { style } = await emitStyle(parse(stateDoc), 'with-fallbacks', {
      trust: 'trusted',
      target: '5.4.0',
    });
    expect(style).not.toHaveProperty('state');
    expect(style['version']).toBe(8);
  });
});

describe('CLI config-loader merge parity (ml-he2.4)', () => {
  it('resolves merge keys in project config', async () => {
    const { parse } = await import('yaml');
    // The loader now passes { merge: true }; assert the option itself resolves.
    const parsed = parse('base: &b { a: 1 }\ncfg:\n  <<: *b\n  c: 2\n', { merge: true });
    expect(parsed.cfg).toEqual({ a: 1, c: 2 });
  });

  it('strict means strict over the whole pipeline — merge-added lossy warnings refuse too', async () => {
    // An images: document whose INLINE basemap already claims the "mlym"
    // sprite id: the merge orphans one of them (lossy) after projectStyle's
    // own strict gate has already passed.
    const doc = parse(`
type: map
id: shadowed
config:
  center: [0, 0]
  zoom: 2
  mapStyle:
    version: 8
    sources: {}
    layers: []
    sprite:
      - { id: mlym, url: "https://tiles.example/own-mlym" }
images:
  poi: https://x.example/poi.png
sources:
  pts:
    type: geojson
    data: { type: FeatureCollection, features: [] }
layers:
  - id: spots
    type: symbol
    source: pts
    layout: { icon-image: poi }
`);
    await expect(emitStyle(doc, 'strict', { trust: 'untrusted' })).rejects.toThrow(
      /strict/,
    );
    // with-fallbacks still emits, carrying the collision warning.
    const { warnings } = await emitStyle(doc, 'with-fallbacks', { trust: 'untrusted' });
    expect(warnings.some((w) => w.kind === 'lossy' && w.path.startsWith('sprite'))).toBe(
      true,
    );
  });
});

describe('emitStyle — light.sun (ml-3mwb U3)', () => {
  it('is pure sugar: --strict emits a spec-valid light.position with zero warnings', async () => {
    const { style, warnings } = await emitStyle(
      parse(`
type: map
id: lit
config: { center: [-74.011, 40.7069], zoom: 15 }
light:
  sun: { date: 2026-06-21, time: "15:00", timezone: America/New_York }
  intensity: 0.4
layers: []
`),
      'strict',
      { trust: 'untrusted' },
    );
    expect(warnings).toEqual([]);
    const light = style['light'] as { anchor: string; position: number[]; intensity: number };
    expect(light.anchor).toBe('map');
    expect(light.intensity).toBe(0.4);
    // NOAA: azimuth 245.33°, altitude 59.17° (core's tests/fixtures/sun/noaa-reference.json).
    expect(Math.abs(light.position[1]! - 245.33)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(90 - light.position[2]! - 59.17)).toBeLessThanOrEqual(0.5);
    expect(light).not.toHaveProperty('sun');
  });
});

describe('emitStyle — classify (0.9)', () => {
  const doc = (source: string) => `
type: map
id: classed
config: { center: [0, 0], zoom: 5 }
sources:
  grid: ${source}
layers:
  - id: grid
    type: fill
    source: grid
    classify: { field: v, method: equal, classes: 2 }
`;
  const data = {
    type: 'FeatureCollection',
    features: [0, 10].map((v) => ({ type: 'Feature', properties: { v }, geometry: null })),
  };

  it('bakes breaks through the loader it is given', async () => {
    const urls: string[] = [];
    const { style } = await emitStyle(
      parse(doc('{ type: geojson, url: "https://example.com/g.geojson" }')),
      'with-fallbacks',
      { trust: 'untrusted' },
      {
        loadData: async (url) => {
          urls.push(url);
          return data;
        },
      },
    );
    expect(urls).toEqual(['https://example.com/g.geojson']);
    const layer = (style['layers'] as Array<Record<string, any>>)[0]!;
    expect(layer['metadata']['maplibre-yaml:classify'].breaks).toEqual([5]);
  });

  it('needs no loader when the data is inline', async () => {
    const { style } = await emitStyle(
      parse(doc(`{ type: geojson, data: ${JSON.stringify(data)} }`)),
      'strict',
      { trust: 'untrusted' },
      {
        loadData: async () => {
          throw new Error('not called');
        },
      },
    );
    const layer = (style['layers'] as Array<Record<string, any>>)[0]!;
    expect(layer['metadata']['maplibre-yaml:classify'].breaks).toEqual([5]);
  });

  it('throws an EmitError naming the layer when the loader fails', async () => {
    await expect(
      emitStyle(parse(doc('{ type: geojson, url: "https://example.com/g.geojson" }')), 'with-fallbacks', {
        trust: 'untrusted',
      }, {
        loadData: async () => {
          throw new Error('HTTP 503');
        },
      }),
    ).rejects.toThrow(/layers\.grid\.classify.*HTTP 503/s);
  });
});

describe('trustFlagNote (ml-aot.144)', () => {
  it('notes a deprecated --trust in any form, and nothing without it', () => {
    expect(trustFlagNote(['map.yaml'])).toBeNull();
    expect(trustFlagNote(['map.yaml', '--trust', 'trusted'])).toMatch(/deprecated and has no effect/);
    expect(trustFlagNote(['--trust=untrusted', 'map.yaml'])).toMatch(/deprecated/);
    expect(trustFlagNote(['map.yaml', '--trust'])).toMatch(/deprecated/);
    // Not a flag after `--`, and not a different flag that starts the same.
    expect(trustFlagNote(['map.yaml', '--', '--trust'])).toBeNull();
    expect(trustFlagNote(['map.yaml', '--trusted'])).toBeNull();
  });
});
