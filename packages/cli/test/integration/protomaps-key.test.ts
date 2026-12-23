/**
 * `mlym validate` and `mlym emit` with Protomaps' hosted basemap (ml-wvt.3).
 *
 * - validate: `key:` validates; neither key: nor pmtiles: is valid with the
 *   worded warning (the page may supply the key); both is an error.
 * - emit: the key stays out of style.json (a placeholder and a warning)
 *   unless `--include-key`; nothing printed ever carries the key.
 *
 * Requires the CLI and @maplibre-yaml/core to be built.
 */
import { describe, it, expect, afterAll } from 'vitest';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'pathe';

const execAsync = promisify(exec);
const CLI = join(process.cwd(), 'dist/cli.js');
const KEY = 'pk_secret_0123456789abcdef';
const HOSTED = 'https://api.protomaps.com/tiles/v4.json';

const doc = (mapStyle: string) => `type: map
id: hosted
config:
  center: [-73.99, 40.70]
  zoom: 12
  mapStyle: ${mapStyle}
layers: []
`;

/** Run the CLI; a non-zero exit resolves too, with its code. */
async function run(args: string): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execAsync(`node "${CLI}" ${args}`);
    return { code: 0, stdout, stderr };
  } catch (error) {
    const e = error as { code?: number; stdout?: string; stderr?: string };
    return { code: e.code ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

describe('Protomaps hosted basemap (key:) at the command line', () => {
  const tmpDirs: string[] = [];
  const write = async (text: string) => {
    const dir = await mkdtemp(join(tmpdir(), 'pm-key-'));
    tmpDirs.push(dir);
    const file = join(dir, 'map.yaml');
    await writeFile(file, text);
    return file;
  };
  afterAll(async () => {
    await Promise.all(tmpDirs.map((d) => rm(d, { recursive: true, force: true })));
  });

  it('validate: key: is valid; the key is not echoed', async () => {
    const r = await run(`validate "${await write(doc(`{ key: ${KEY}, flavor: dark }`))}"`);
    expect(r.code).toBe(0);
    expect(r.stdout + r.stderr).not.toContain(KEY);
  });

  it('validate: neither key: nor pmtiles: is valid with a warning that names key:, pmtiles: and the page attribute', async () => {
    const r = await run(`validate "${await write(doc('{ flavor: dark }'))}"`);
    expect(r.code).toBe(0);
    const out = r.stdout + r.stderr;
    expect(out).toMatch(/neither key: nor pmtiles:/);
    expect(out).toMatch(/protomaps-key/);
    // Not promoted under --strict (CI): leaving the key to the page is deliberate.
    expect((await run(`validate --strict "${await write(doc('{ flavor: dark }'))}"`)).code).toBe(0);
  });

  it('validate: both key: and pmtiles: is an error, without the key', async () => {
    const r = await run(`validate "${await write(doc(`{ key: ${KEY}, pmtiles: data/x.pmtiles }`))}"`);
    expect(r.code).not.toBe(0);
    const out = r.stdout + r.stderr;
    expect(out).toMatch(/both key: and pmtiles:/);
    expect(out).not.toContain(KEY);
  });

  it('emit: the key stays out of style.json — a placeholder, and a warning on stderr', async () => {
    const r = await run(`emit "${await write(doc(`{ key: ${KEY} }`))}"`);
    expect(r.code).toBe(0);
    const style = JSON.parse(r.stdout);
    expect(style.sources.protomaps.url).toBe(`${HOSTED}?key=YOUR_PROTOMAPS_KEY`);
    expect(r.stdout).not.toContain(KEY);
    expect(r.stderr).toMatch(/YOUR_PROTOMAPS_KEY/);
    expect(r.stderr).toMatch(/--include-key/);
    expect(r.stderr).not.toContain(KEY);
  });

  it('emit --include-key writes the document key, and says the style carries it', async () => {
    const r = await run(`emit --include-key "${await write(doc(`{ key: ${KEY} }`))}"`);
    expect(r.code).toBe(0);
    const style = JSON.parse(r.stdout);
    expect(style.sources.protomaps.url).toBe(`${HOSTED}?key=${KEY}`);
    expect(r.stderr).toMatch(/carries the document's Protomaps key/);
    expect(r.stderr).not.toContain(KEY);
  });

  it('validate --strict: an empty shorthand ({}, or only x- keys) is an error naming key:, pmtiles: and the page key; { flavor } alone stays a note', async () => {
    for (const value of ['{}', '{ x-note: hi }']) {
      const r = await run(`validate --strict "${await write(doc(value))}"`);
      expect(r.code, value).not.toBe(0);
      const out = r.stdout + r.stderr;
      expect(out, value).toMatch(/key:/);
      expect(out, value).toMatch(/pmtiles:/);
      expect(out, value).toMatch(/protomaps-key/);
      // An error, not the note a { flavor: … } shorthand gets.
      expect(out, value).not.toMatch(/neither key: nor pmtiles:, so it needs the page's key/);
    }
    const note = await run(`validate --strict "${await write(doc('{ flavor: dark }'))}"`);
    expect(note.code).toBe(0);
    expect(note.stdout + note.stderr).toMatch(/neither key: nor pmtiles:/);
  });

  it('preview --protomaps-key gives the page the key: the <ml-map> (or <ml-scrollytelling>) itself carries protomaps-key', async () => {
    const { createPreviewHTML } = await import('../../src/preview/server.js');
    const base = {
      config: { type: 'map' },
      error: null,
      configPath: 'map.yaml',
      coreUrl: '/core.js',
      maplibre: { moduleUrl: '/m.js', cssUrl: '/m.css' },
    };
    // The element reads only its own key (no ancestor's): set on it before it connects.
    const map = createPreviewHTML({ ...base, protomapsKey: 'pk_"x' });
    expect(map).toContain('<div id="map"></div>');
    expect(map).toContain('const protomapsKey = "pk_\\"x";');
    expect(map).toMatch(/if \(protomapsKey\) mapEl\.setAttribute\('protomaps-key', protomapsKey\);[^]*appendChild\(mapEl\)/);
    const story = createPreviewHTML({ ...base, kind: 'scrollytelling', protomapsKey: KEY });
    expect(story).toContain('<div id="story"></div>');
    expect(story).toMatch(/if \(protomapsKey\) el\.setAttribute\('protomaps-key', protomapsKey\);[^]*appendChild\(el\)/);
    expect(createPreviewHTML(base)).toContain('const protomapsKey = null;');
    // citty prints help through consola, silent under a test runner: run it as a user would.
    const env = { ...process.env };
    for (const name of ['VITEST', 'VITEST_POOL_ID', 'VITEST_WORKER_ID', 'TEST', 'NODE_ENV']) delete env[name];
    const help = await execAsync(`node "${CLI}" preview --help`, { env });
    expect(help.stdout).toMatch(/--protomaps-key/);
  });

  it('preview reads PROTOMAPS_KEY from the environment when --protomaps-key is not given; the flag wins', async () => {
    const { protomapsKeyFor } = await import('../../src/commands/preview.js');
    expect(protomapsKeyFor({}, { PROTOMAPS_KEY: KEY })).toBe(KEY);
    expect(protomapsKeyFor({ 'protomaps-key': 'pk_flag' }, { PROTOMAPS_KEY: KEY })).toBe('pk_flag');
    expect(protomapsKeyFor({}, {})).toBeUndefined();
    expect(protomapsKeyFor({}, { PROTOMAPS_KEY: '  ' })).toBeUndefined();
    const env = { ...process.env };
    for (const name of ['VITEST', 'VITEST_POOL_ID', 'VITEST_WORKER_ID', 'TEST', 'NODE_ENV']) delete env[name];
    const help = await execAsync(`node "${CLI}" preview --help`, { env });
    expect(help.stdout).toMatch(/PROTOMAPS_KEY/);
  });

  it('emit --include-key on a document whose key the page supplies is a worded error', async () => {
    const r = await run(`emit --include-key "${await write(doc('{ flavor: dark }'))}"`);
    expect(r.code).not.toBe(0);
    expect(r.stdout + r.stderr).toMatch(/no key: to include/);
  });
});
