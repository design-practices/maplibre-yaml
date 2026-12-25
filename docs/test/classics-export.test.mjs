/**
 * The classics launch page's exported panes are fresh `mlym emit` output
 * (U11 build-time freshness).
 *
 * The docs build writes public/classics/<name>/exported/ with
 * `mlym emit --with-fallbacks` (scripts/classics-export.mjs, an Astro
 * config hook). This suite compiles each launch document again, from
 * scratch, with the CLI invoked independently of the hook, and requires
 * the shipped files — style.json and every sprite file — to be
 * byte-identical. It fails when a document changed and the docs were not
 * rebuilt, or when the hook stops being a plain emit (a hand-edit, a
 * post-process, a different flag).
 *
 * It also pins what the exported pane claims to be:
 *  - the honest fallback: the emitted layers are exactly the strict emit
 *    of the gallery's static preset — the effect exports to its static
 *    layer and nothing else changes;
 *  - lossy, and said so: exactly one warning, on the effect, and `--strict`
 *    refuses the document;
 *  - the same classic: each launch document is its gallery preset plus the
 *    `effect:` block (and, for crosshatch, the atlas the effect samples).
 *
 * Needs the docs build output (pnpm build) and the CLI build.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const DOCS = join(dirname(fileURLToPath(import.meta.url)), "..");
const MLYM = join(DOCS, "scripts", "mlym-offline.mjs");
const PUBLIC = join(DOCS, "public");
const DIST = join(DOCS, "dist");
const SITE = "https://docs.maplibre-yaml.org";
const CLASSICS = [
  { name: "crosshatch", effect: "tonal-hatch", effectOnlyImages: ["hatch-atlas"] },
  { name: "blueprint", effect: "blueprint", effectOnlyImages: [] },
];

// `yaml` lives in core's dependency tree, not the docs package's.
const { parse: parseYAML } = createRequire(join(DOCS, "..", "packages/core/package.json"))("yaml");

function mlym(args) {
  const run = spawnSync(process.execPath, [MLYM, ...args], { encoding: "utf8" });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

function files(dir) {
  return readdirSync(dir).sort();
}

for (const { name, effect, effectOnlyImages } of CLASSICS) {
  const doc = join(PUBLIC, "classics", `${name}.yaml`);
  const shipped = join(PUBLIC, "classics", name, "exported");

  test(`${name}: the shipped exported pane is byte-identical to a fresh mlym emit`, (t) => {
    assert.ok(
      existsSync(join(shipped, "style.json")),
      `${shipped}/style.json is missing — run the docs build (pnpm --filter @maplibre-yaml/docs build)`
    );
    const fresh = mkdtempSync(join(tmpdir(), `classics-${name}-`));
    t.after(() => rmSync(fresh, { recursive: true, force: true }));

    const run = mlym([
      "emit", doc, "--with-fallbacks",
      "--out", join(fresh, "style.json"),
      "--sprite-base", `${SITE}/classics/${name}/exported`,
    ]);
    assert.equal(run.status, 0, run.output);

    const targets = [shipped];
    if (existsSync(join(DIST, "classics", name, "exported"))) targets.push(join(DIST, "classics", name, "exported"));
    for (const target of targets) {
      assert.deepEqual(files(target), files(fresh), `${target}: different files than a fresh emit`);
      for (const file of files(fresh)) {
        assert.ok(
          readFileSync(join(target, file)).equals(readFileSync(join(fresh, file))),
          `${target}/${file} is stale: ${name}.yaml changed without regenerating — rebuild the docs`
        );
      }
    }
  });

  test(`${name}: lossy exactly once, on the effect; --strict refuses`, (t) => {
    const fresh = mkdtempSync(join(tmpdir(), `classics-${name}-`));
    t.after(() => rmSync(fresh, { recursive: true, force: true }));
    const run = mlym([
      "emit", doc, "--with-fallbacks",
      "--out", join(fresh, "style.json"),
      "--sprite-base", `${SITE}/classics/${name}/exported`,
    ]);
    assert.equal(run.status, 0, run.output);
    // The CLI prints `WARN` on a terminal and `[warn]` in CI (its CI logger).
    const warnings = run.output.split("\n").filter((l) => /\bwarn\b/i.test(l));
    assert.equal(warnings.length, 1, run.output);
    assert.match(warnings[0], new RegExp(`layers\\.buildings\\.effect: effect "${effect}"`));
    assert.match(warnings[0], /lossy/);
    assert.ok(!readFileSync(join(fresh, "style.json"), "utf8").includes('"effect"'));

    const strict = mlym(["emit", doc, "--strict"]);
    assert.notEqual(strict.status, 0, "--strict must refuse a document whose effect cannot export");
  });

  test(`${name}: the exported layers are the gallery static preset's own export`, (t) => {
    const fresh = mkdtempSync(join(tmpdir(), `classics-${name}-`));
    t.after(() => rmSync(fresh, { recursive: true, force: true }));
    const out = (n) => join(fresh, n, "style.json");
    const launch = mlym(["emit", doc, "--out", out("launch"), "--sprite-base", `${SITE}/x`]);
    const preset = mlym([
      "emit", join(PUBLIC, "configs", "gallery", `${name}.yaml`), "--strict",
      "--out", out("preset"), "--sprite-base", `${SITE}/x`,
    ]);
    assert.equal(launch.status, 0, launch.output);
    assert.equal(preset.status, 0, preset.output);
    const a = JSON.parse(readFileSync(out("launch"), "utf8"));
    const b = JSON.parse(readFileSync(out("preset"), "utf8"));
    assert.deepEqual(a.layers, b.layers);
    assert.deepEqual(a.sources, b.sources);
    assert.deepEqual(a.light, b.light);
    assert.equal(a.glyphs, b.glyphs);
  });

  test(`${name}: the launch document is its gallery preset plus the effect`, () => {
    const launch = parseYAML(readFileSync(doc, "utf8"));
    const preset = parseYAML(readFileSync(join(PUBLIC, "configs", "gallery", `${name}.yaml`), "utf8"));
    const withEffect = launch.layers.filter((l) => l.effect);
    assert.deepEqual(withEffect.map((l) => [l.id, l.effect.type]), [["buildings", effect]]);
    const stripped = {
      ...launch,
      layers: launch.layers.map(({ effect: _e, ...l }) => l),
      images: Object.fromEntries(Object.entries(launch.images).filter(([k]) => !effectOnlyImages.includes(k))),
    };
    assert.deepEqual(stripped, preset);
  });
}


/*
 * The effects gallery's looks (ml-3mwb U1, U9) ship the same way: an
 * exported pane that is fresh `mlym emit --with-fallbacks` output, lossy
 * exactly once per effect, refused by `--strict`. A look has no gallery
 * preset; its hermetic twin (examples/verification/looks/<name>.yaml, the
 * browser fixture) is pinned to it instead, and its effect.js carries the
 * licence credit of the style it follows. `effects` maps each effect layer
 * to the effect it carries, in document order; `screen` lists the
 * document's screen passes (each look's own, or built-ins); `script` names
 * the effect.js the look's documents share; `check` pins what each look's
 * effects promise (still or animated, blend, backend).
 */
const LOOKS = [
  {
    name: "gridrunner",
    effects: [
      ["roads-glow", "datastream"],
      ["buildings", "gridrunner"],
    ],
    credit: /tangrams\/tron-style.*MIT.*Mapzen/s,
    check(registered, lines) {
      // the buildings are still; the datastreams move, additively, on the line backend
      assert.equal(registered.find((d) => d.type === "gridrunner").animated, false);
      const stream = registered.find((d) => d.type === "datastream");
      assert.equal(stream.animated, true);
      assert.equal(stream.blend, "additive");
      assert.equal(stream.backend, lines);
    },
  },
  // The Night look's two presets: one effect.js, two documents that differ
  // only in colours and params.
  ...["night", "night-kodachrome"].map((name) => ({
    name,
    script: "night",
    effects: [
      ["avenues-glow", "night-streaks"],
      ["buildings", "night-windows"],
    ],
    screen: ["night-film", "grain", "vignette"],
    credit: /Night.*maplibre-yaml.*MIT/s,
    check(registered, lines, screen) {
      assert.equal(registered.find((d) => d.type === "night-windows").animated, false);
      const streaks = registered.find((d) => d.type === "night-streaks");
      assert.equal(streaks.animated, true);
      assert.equal(streaks.blend, "additive");
      assert.equal(streaks.backend, lines);
      assert.equal(registered.find((d) => d.type === "night-film").backend, screen);
    },
  })),
  // Watercolour: the sun of any hour (light.sun from the `hour` parameter,
  // played by controls.playback) and ground shadows. Besides its effects and
  // passes, its export reports the sun held at one hour, the map option
  // (maxPitch), the parameters panel, the controls, the shadows and the
  // state key — each once.
  {
    name: "watercolour",
    effects: [
      ["parks", "watercolour-wash"],
      ["water", "watercolour-wash"],
      ["buildings", "watercolour-facade"],
    ],
    screen: ["watercolour-paper", "grain"],
    extra: ["light.sun: light.sun follows time parameter hour", "runtime.map:", "parameters:", "controls:", "lighting:", "state:"],
    credit: /Watercolour.*maplibre-yaml.*MIT/s,
    check(registered, lines, screen, fills) {
      assert.equal(registered.find((d) => d.type === "watercolour-facade").animated, false);
      const wash = registered.find((d) => d.type === "watercolour-wash");
      assert.equal(wash.backend, fills);
      assert.equal(wash.animated, false);
      assert.equal(registered.find((d) => d.type === "watercolour-paper").backend, screen);
    },
  },
  // Ink: a pen-and-ink elevation. Its own elevation, ruling and paper
  // effects; the built-in `edges` pass inks the streets below the parks.
  // Besides its effects and passes, its export reports the map option
  // (maxPitch) once.
  {
    name: "ink",
    effects: [
      ["parks", "ink-ruling"],
      ["water", "ink-ruling"],
      ["buildings", "ink-elevation"],
    ],
    screen: ["edges", "ink-paper"],
    extra: ["runtime.map:"],
    credit: /Ink.*maplibre-yaml.*MIT/s,
    check(registered, lines, screen, fills) {
      assert.equal(registered.find((d) => d.type === "ink-elevation").animated, false);
      const ruling = registered.find((d) => d.type === "ink-ruling");
      assert.equal(ruling.backend, fills);
      assert.equal(ruling.animated, false);
      assert.equal(registered.find((d) => d.type === "ink-paper").backend, screen);
      // edges is the library's built-in, not the look's
      assert.equal(registered.some((d) => d.type === "edges"), false);
    },
  },
  // Isometric: pixel art. Its own block, canopy and water effects; the
  // built-in `pixelate` (its size following the zoom) and `palette` passes
  // over the whole frame. Besides its effects and passes, its export reports
  // the map options (the pinned pitch, the camera's locks) once.
  {
    name: "isometric",
    effects: [
      ["lawns", "iso-canopy"],
      ["woods", "iso-canopy"],
      ["water", "iso-water"],
      ["buildings", "iso-block"],
    ],
    screen: ["pixelate", "palette"],
    extra: ["runtime.map:"],
    credit: /Isometric.*maplibre-yaml.*MIT/s,
    check(registered, lines, screen, fills) {
      const block = registered.find((d) => d.type === "iso-block");
      assert.equal(block.animated, false);
      // the material binds to the data's colour, the height band to its height
      assert.deepEqual(block.attributes, { tone: { type: "color" }, tall: { type: "number" } });
      for (const type of ["iso-canopy", "iso-water"]) {
        const def = registered.find((d) => d.type === type);
        assert.equal(def.backend, fills);
        assert.equal(def.animated, false);
      }
      // pixelate and the palette are the library's built-ins, not the look's
      assert.equal(registered.some((d) => d.type === "palette" || d.type === "pixelate"), false);
      const doc = parseYAML(readFileSync(join(PUBLIC, "looks", "isometric.yaml"), "utf8"));
      // the pixels follow the zoom: one CSS pixel up to z12, two from z13 (ml-5ya9); no map pixel ratio
      assert.deepEqual(doc.screen[0], { type: "pixelate", size: ["interpolate", ["linear"], ["zoom"], 12, 1, 13, 2] });
      assert.equal(doc.config.pixelRatio, undefined);
      // every colour the effects draw in is one of the palette's: they pass through it unchanged
      const palette = new Set(doc.screen.find((p) => p.type === "palette").colors.map((c) => c.toLowerCase()));
      for (const def of registered) {
        const defaults = def.params.parse({});
        const colours = Object.values(defaults).flat().filter((v) => typeof v === "string");
        for (const c of colours) assert.ok(palette.has(c.toLowerCase()), `${def.type}: ${c} is not in the palette`);
      }
      for (const layer of doc.layers) {
        for (const v of Object.values(layer.paint ?? {}).flat(Infinity)) {
          if (typeof v === "string" && v.startsWith("#")) assert.ok(palette.has(v.toLowerCase()), `${layer.id}: ${v} is not in the palette`);
        }
      }
    },
  },
];

for (const { name, effects, credit, check, script = name, screen: passes = [], extra = [] } of LOOKS) {
  const doc = join(PUBLIC, "looks", `${name}.yaml`);
  const shipped = join(PUBLIC, "looks", name, "exported");
  const emit = (out) =>
    mlym(["emit", doc, "--with-fallbacks", "--out", join(out, "style.json"), "--sprite-base", `${SITE}/looks/${name}/exported`]);

  test(`look ${name}: the shipped exported pane is byte-identical to a fresh mlym emit`, (t) => {
    assert.ok(
      existsSync(join(shipped, "style.json")),
      `${shipped}/style.json is missing — run the docs build (pnpm --filter @maplibre-yaml/docs build)`
    );
    const fresh = mkdtempSync(join(tmpdir(), `looks-${name}-`));
    t.after(() => rmSync(fresh, { recursive: true, force: true }));
    const run = emit(fresh);
    assert.equal(run.status, 0, run.output);
    const targets = [shipped];
    if (existsSync(join(DIST, "looks", name, "exported"))) targets.push(join(DIST, "looks", name, "exported"));
    for (const target of targets) {
      assert.deepEqual(files(target), files(fresh), `${target}: different files than a fresh emit`);
      for (const file of files(fresh)) {
        assert.ok(
          readFileSync(join(target, file)).equals(readFileSync(join(fresh, file))),
          `${target}/${file} is stale: ${name}.yaml changed without regenerating — rebuild the docs`
        );
      }
    }
  });

  test(`look ${name}: lossy exactly once per effect; --strict refuses`, (t) => {
    const fresh = mkdtempSync(join(tmpdir(), `looks-${name}-`));
    t.after(() => rmSync(fresh, { recursive: true, force: true }));
    const run = emit(fresh);
    assert.equal(run.status, 0, run.output);
    const warnings = run.output.split("\n").filter((l) => /\bwarn\b/i.test(l));
    assert.equal(warnings.length, effects.length + (passes.length ? 1 : 0) + extra.length, run.output);
    // each extra report once, by the path it starts with (after the `WARN` / `[warn]` tag)
    // the CLI logger prints `code` spans literally on CI and as formatting in a terminal, so compare without backticks
    const paths = warnings.map((w) => w.replace(/^.*?\bwarn\b\]?\s*/i, "").replace(/`/g, ""));
    for (const what of extra) assert.equal(paths.filter((w) => w.startsWith(what)).length, 1, `${what}:\n${run.output}`);
    if (passes.length) assert.ok(warnings.some((w) => w.includes(`screen: screen (${passes.join(", ")})`) && /lossy/.test(w)), run.output);
    for (const [layer, effect] of effects) {
      const warning = warnings.find((w) => w.includes(`layers.${layer}.effect: effect "${effect}"`));
      assert.ok(warning, `no lossy warning for ${layer}'s ${effect}:\n${run.output}`);
      assert.match(warning, /lossy/);
    }
    const style = JSON.parse(readFileSync(join(fresh, "style.json"), "utf8"));
    assert.ok(!JSON.stringify(style).includes('"effect"'));
    // The static layers ship as authored.
    assert.equal(style.layers.find((l) => l.id === "buildings")?.type, "fill-extrusion");
    for (const [layer] of effects) assert.ok(style.layers.find((l) => l.id === layer), `${layer} is not in the emitted style`);
    assert.notEqual(mlym(["emit", doc, "--strict"]).status, 0, "--strict must refuse a document whose effect cannot export");
  });

  test(`look ${name}: the hermetic twin is the docs document on local tiles and glyphs`, () => {
    const look = parseYAML(readFileSync(doc, "utf8"));
    const twin = parseYAML(readFileSync(join(DOCS, "..", "examples", "verification", "looks", `${name}.yaml`), "utf8"));
    const { mapStyle: a, ...configA } = look.config;
    const { mapStyle: b, ...configB } = twin.config;
    assert.deepEqual(configB, configA);
    assert.deepEqual({ ...b, glyphs: undefined }, { ...a, glyphs: undefined });
    assert.deepEqual(twin.layers, look.layers);
    assert.deepEqual(twin.light, look.light);
    assert.deepEqual(twin.sky, look.sky);
    assert.deepEqual(twin.screen, look.screen);
    for (const key of ["state", "parameters", "controls", "lighting"]) assert.deepEqual(twin[key], look[key], key);
    assert.deepEqual((look.screen ?? []).map((p) => p.type), passes);
    assert.deepEqual(Object.keys(twin.sources), Object.keys(look.sources));
    assert.deepEqual(
      look.layers.filter((l) => l.effect).map((l) => [l.id, l.effect.type]),
      effects
    );
  });

  test(`look ${name}: effect.js registers its effects and carries its licence credit`, async () => {
    const file = join(PUBLIC, "looks", script, "effect.js");
    const source = readFileSync(file, "utf8");
    assert.match(source, /^\/\*! @license/);
    assert.match(source, credit);
    const mod = await import(pathToFileURL(file).href);
    const { z } = createRequire(join(DOCS, "..", "packages/effects/package.json"))("zod/v3");
    const registered = [];
    const lines = { name: "lines" };
    const screen = { kind: "screen" };
    const fills = { name: "fills" };
    mod.register({ registerEffect: (d) => registered.push(d), backends: { extrusions: {}, lines, screen, fills }, z });
    const own = passes.filter((t) => registered.some((d) => d.type === t));
    assert.deepEqual(registered.map((d) => d.type).sort(), [...new Set(effects.map(([, e]) => e)), ...own].sort());
    const layers = parseYAML(readFileSync(doc, "utf8")).layers;
    for (const [layer, effect] of effects) {
      const def = registered.find((d) => d.type === effect);
      // The document's params are the effect's own (bindings aside): they parse, strictly.
      const { type: _t, ...block } = layers.find((l) => l.id === layer).effect;
      const params = Object.fromEntries(Object.entries(block).filter(([k]) => !(k in (def.attributes ?? {}))));
      assert.ok(def.params.safeParse(params).success, JSON.stringify(def.params.safeParse(params).error?.issues));
      assert.equal(def.fallback({}, { id: "x" }).id, "x");
    }
    // the look's own screen passes parse the document's params, strictly
    const doc_ = parseYAML(readFileSync(doc, "utf8"));
    for (const pass of doc_.screen ?? []) {
      const def = registered.find((d) => d.type === pass.type);
      if (!def) continue; // a built-in
      const { type: _t, before: _b, ...params } = pass;
      assert.ok(def.params.safeParse(params).success, JSON.stringify(def.params.safeParse(params).error?.issues));
    }
    check(registered, lines, screen, fills);
    // an effects package without the line, fill or screen backend: the buildings' effect only, the rest stays static
    const older = [];
    mod.register({ registerEffect: (d) => older.push(d), backends: { extrusions: {} }, z });
    assert.deepEqual(older.map((d) => d.type), [effects.find(([layer]) => layer === "buildings")[1]]);
  });
}

// OpenStreetMap maps many large buildings as an outline AND its parts;
// OpenMapTiles ships both and flags the outline `hide_3d`. Extruding both
// draws the building twice (the outline's flat-topped block over its parts),
// so every OpenMapTiles building layer the looks and classics extrude skips
// the outline: the documents, their hermetic twins, the looks' OpenMapTiles
// profiles and the classics' gallery presets. The exported panes carry it too.
// (Protomaps v4 has no such flag; Overture's profiles filter `has_parts`.)
test("looks and classics: every OpenMapTiles building layer skips hide_3d outlines (no doubled buildings)", () => {
  const HIDE_3D = ["!=", ["get", "hide_3d"], true];
  const ROOT = join(DOCS, "..");
  const looks = ["gridrunner", "night", "night-kodachrome", "watercolour", "ink", "isometric"];
  const docs = [
    ...looks.map((l) => join(PUBLIC, "looks", `${l}.yaml`)),
    ...looks.map((l) => join(ROOT, "examples", "verification", "looks", `${l}.yaml`)),
    ...["crosshatch", "blueprint"].flatMap((c) => [
      join(PUBLIC, "classics", `${c}.yaml`),
      join(PUBLIC, "configs", "gallery", `${c}.yaml`),
      join(ROOT, "examples", "gallery", "configs", `${c}.yaml`),
      join(ROOT, "examples", "verification", "effects", `${c}.yaml`),
    ]),
  ];
  for (const file of docs) {
    const layers = parseYAML(readFileSync(file, "utf8")).layers.filter((l) => l["source-layer"] === "building" && l.type === "fill-extrusion");
    assert.equal(layers.length, 1, file);
    assert.deepEqual(layers[0].filter, HIDE_3D, `${file}: ${layers[0].id}`);
  }
  for (const look of ["gridrunner", "night", "watercolour", "ink", "isometric"]) {
    const file = join(PUBLIC, "looks", look, "profiles", "openmaptiles.yaml");
    assert.deepEqual(parseYAML(readFileSync(file, "utf8")).layers.buildings.filter, HIDE_3D, file);
  }
  for (const [dir, name] of [...looks.map((l) => ["looks", l]), ["classics", "crosshatch"], ["classics", "blueprint"]]) {
    const exported = join(PUBLIC, dir, name, "exported", "style.json");
    if (!existsSync(exported)) continue; // built by the docs build (checked byte-for-byte above)
    const style = JSON.parse(readFileSync(exported, "utf8"));
    assert.deepEqual(style.layers.find((l) => l.id === "buildings").filter, HIDE_3D, exported);
  }
});
