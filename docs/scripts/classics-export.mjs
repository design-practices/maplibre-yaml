/**
 * @file Build-time export for the classics launch page (U11).
 *
 * The page at /classics/ shows each classic twice: live in `<ml-map>` with
 * the effects package, and exported in vanilla maplibre-gl. The exported pane
 * is only an honest claim if it runs the artifact `mlym emit` actually
 * produces for the document the page links — not a hand-copied style. So
 * this runs the real CLI, `mlym emit --with-fallbacks`, on every docs dev
 * start and build, into `docs/public/classics/<name>/exported/` (git-ignored,
 * generate-on-build like the agent assets):
 *
 *   style.json                        the emitted style
 *   mlym.json, mlym.png, mlym@2x.*    its sprite (the document's images)
 *
 * The CLI runs through mlym-offline.mjs, which serves the site's own origin
 * from docs/public (the files this build deploys) so the build needs no
 * network. docs/test/classics-export.test.mjs re-runs emit from scratch and
 * fails unless the shipped files are byte-identical.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPTS = dirname(fileURLToPath(import.meta.url));
export const DOCS_ROOT = join(SCRIPTS, "..");
export const CLASSICS_DIR = join(DOCS_ROOT, "public", "classics");
export const MLYM_OFFLINE = join(SCRIPTS, "mlym-offline.mjs");
export const SITE = "https://docs.maplibre-yaml.org";

/** The launch page's classics, in page order (Amendment A1, D-A5). */
export const CLASSICS = ["crosshatch", "blueprint"];

/**
 * The effects gallery's looks (/examples/effects-gallery/), in page order:
 * public/looks/<name>.yaml, exported the same way into
 * public/looks/<name>/exported/ (ml-3mwb U1).
 */
export const LOOKS_DIR = join(DOCS_ROOT, "public", "looks");
export const LOOKS = ["gridrunner", "night", "night-kodachrome", "watercolour", "ink", "isometric"];

/** The exact `mlym` arguments that produce one classic's (or look's) exported pane. */
export function emitArgs(name, outDir, dir = "classics") {
  const root = join(DOCS_ROOT, "public", dir);
  return [
    "emit",
    join(root, `${name}.yaml`),
    "--with-fallbacks",
    "--out",
    join(outDir ?? join(root, name, "exported"), "style.json"),
    "--sprite-base",
    `${SITE}/${dir}/${name}/exported`,
  ];
}

/**
 * Run `mlym emit` for one classic (or, with `dir: "looks"`, one look).
 * Returns the CLI's combined output (its warnings included); throws with
 * that output if the CLI exits non-zero.
 */
export function emitClassic(name, outDir, dir = "classics") {
  const run = spawnSync(process.execPath, [MLYM_OFFLINE, ...emitArgs(name, outDir, dir)], {
    encoding: "utf8",
  });
  const output = `${run.stdout ?? ""}${run.stderr ?? ""}`;
  if (run.status !== 0) {
    throw new Error(`mlym emit ${name} exited ${run.status}:\n${output}`);
  }
  return output;
}

/** Regenerate every classic's exported pane (the Astro build hook). */
export function generateClassicsExport() {
  for (const [dir, names] of [["classics", CLASSICS], ["looks", LOOKS]]) {
    for (const name of names) {
      const out = join(DOCS_ROOT, "public", dir, name, "exported");
      // Start clean: a stale sprite file from an older emit must not ship.
      rmSync(out, { recursive: true, force: true });
      mkdirSync(out, { recursive: true });
      emitClassic(name, out, dir);
    }
  }
  console.log(
    `[docs] classics: emitted ${[...CLASSICS, ...LOOKS].join(", ")} with mlym emit --with-fallbacks`
  );
}
