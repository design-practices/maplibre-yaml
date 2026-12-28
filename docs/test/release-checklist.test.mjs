/**
 * The release acceptance checklist (examples/verification/release-0.12/):
 * checklist.json holds one row per pending changeset, naming the demo that
 * shows the change and the checks that cover it. This suite keeps it
 * honest, so a change cannot reach the release without a way to check it:
 *
 *  - until the release is cut (core's version is below the checklist's),
 *    every changeset in .changeset/ has a row (a changeset bundling several
 *    fixes has one row per fix, `<name>#<fix>`), and the row's packages are
 *    the changeset's own;
 *  - every row is well-formed: a known theme, a pass condition, and a gap
 *    note whenever the row says it has no demo or no spec;
 *  - every row is tried on the docs site's public examples: it names a docs
 *    page (`docs`, a source under docs/src/content/docs or docs/public) and
 *    what to look for there, or says why not (`docsGap`: `no-docs-example`,
 *    a gap to close with a real example, or `non-visual`, a change no page
 *    can show) with a note;
 *  - every docs page, demo page, spec file and test title a row names exists.
 *
 * The browser half — the page renders every row and its docs links,
 * and every demo it links is served — is e2e/release-checklist.spec.ts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CHECKLIST_PATH = "examples/verification/release-0.12/checklist.json";
const checklist = JSON.parse(readFileSync(join(ROOT, CHECKLIST_PATH), "utf8"));
const { rows, themes, release } = checklist;
const GAPS = new Set(["none", "no-demo", "no-spec", "no-demo-no-spec"]);
const DOCS_GAPS = new Set(["none", "no-docs-example", "non-visual"]);

/** The source a docs-site path is built from: a content page, or a static file under docs/public. */
function docsSource(path) {
  const p = path.split(/[?#]/)[0].replace(/^\/|\/$/g, "");
  return [
    `docs/src/content/docs/${p}.mdx`, `docs/src/content/docs/${p}.md`,
    `docs/src/content/docs/${p}/index.mdx`, `docs/src/content/docs/${p}/index.md`,
    `docs/src/pages/${p}.astro`, `docs/public/${p}/index.html`, `docs/public/${p}`,
  ].find((c) => existsSync(join(ROOT, c)) && statSync(join(ROOT, c)).isFile());
}

const semver = (v) => v.split(/[.-]/).slice(0, 3).map(Number);
const below = (a, b) => {
  const [x, y] = [semver(a), semver(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i];
  return false;
};

/** The packages a changeset bumps, as `"<name>: <level>"`, from its front matter. */
function changesetPackages(file) {
  const text = readFileSync(join(ROOT, ".changeset", file), "utf8");
  const front = text.split(/^---$/m)[1] ?? "";
  return front
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => l.replace(/"/g, "").replace(/\s*:\s*/, ": "))
    .sort();
}

const corePkg = JSON.parse(readFileSync(join(ROOT, "packages/core/package.json"), "utf8"));
const changesets = readdirSync(join(ROOT, ".changeset")).filter((f) => f.endsWith(".md") && f !== "README.md");

test("every pending changeset has a row with its own packages", { skip: !below(corePkg.version, release) && `core is ${corePkg.version}: ${release} is released` }, () => {
  for (const file of changesets) {
    const name = file.replace(/\.md$/, "");
    const own = rows.filter((r) => r.id === name || r.id.startsWith(`${name}#`));
    assert.ok(own.length, `.changeset/${file} has no row in ${CHECKLIST_PATH}`);
    for (const r of own) assert.deepEqual([...r.packages].sort(), changesetPackages(file), `${r.id}: packages differ from .changeset/${file}`);
  }
});

test("rows are well-formed", () => {
  const themeIds = new Set(themes.map((t) => t.id));
  const ids = new Set();
  for (const r of rows) {
    assert.ok(!ids.has(r.id), `${r.id}: duplicate row`);
    ids.add(r.id);
    assert.ok(themeIds.has(r.theme), `${r.id}: unknown theme ${r.theme}`);
    assert.ok(r.summary?.trim(), `${r.id}: no summary`);
    assert.ok(r.see?.trim(), `${r.id}: no pass condition (see)`);
    assert.ok(GAPS.has(r.gap), `${r.id}: gap is ${r.gap}`);
    if (r.gap !== "none") assert.ok(r.gapNote?.trim(), `${r.id}: gap ${r.gap} without a gapNote`);
    if (!r.demo) assert.match(r.gap, /no-demo/, `${r.id}: no demo but gap is ${r.gap}`);
    if (!r.specs?.length) assert.match(r.gap, /no-spec/, `${r.id}: no specs but gap is ${r.gap}`);
    assert.ok(DOCS_GAPS.has(r.docsGap), `${r.id}: docsGap is ${r.docsGap}`);
    if (r.docsGap === "none") {
      assert.ok(r.docs, `${r.id}: no docs page to try it on`);
      assert.ok(r.docsSee?.trim(), `${r.id}: no docsSee (what to look for on the docs page)`);
    } else {
      assert.ok(r.docsGapNote?.trim(), `${r.id}: docsGap ${r.docsGap} without a docsGapNote`);
    }
  }
});

/**
 * The file e2e/server.mjs serves for a path: `/my-repo/*` is the base-path
 * site, and the docs build's folders (`/looks/`, `/schema/`, …) are
 * docs/dist; everything else is the repo root.
 */
function servedFile(path) {
  const p = path.split(/[?#]/)[0];
  if (p.startsWith("/my-repo/")) return join("examples/verification/base-path/site", p.slice("/my-repo/".length));
  if (/^\/(looks|schema|classics|playground|configs|data\/classify)\//.test(p)) return join("docs/dist", p.slice(1));
  return p.slice(1);
}

/** A gitignored path is build output (docs/dist, an example's dist/): it exists once `pnpm build` has run. */
const ignored = (file) => spawnSync("git", ["check-ignore", "-q", file], { cwd: ROOT }).status === 0;

test("every docs page, demo, spec and test title a row names exists", () => {
  for (const r of rows) {
    for (const page of [r.docs, ...(r.docsAlt ?? [])].filter(Boolean)) {
      assert.ok(page.startsWith("/"), `${r.id}: docs ${page} is not a site path`);
      assert.ok(docsSource(page), `${r.id}: docs ${page} has no source under docs/src/content/docs or docs/public`);
    }
    for (const page of [r.demo, ...(r.demoAlt ?? [])].filter(Boolean)) {
      assert.ok(page.startsWith("/"), `${r.id}: demo ${page} is not a server path`);
      const file = servedFile(page);
      if (ignored(file)) continue;
      assert.ok(existsSync(join(ROOT, file)), `${r.id}: demo ${page} — ${file} does not exist`);
    }
    for (const s of r.specs ?? []) {
      assert.ok(existsSync(join(ROOT, s.file)), `${r.id}: spec ${s.file} does not exist`);
      if (s.grep) assert.ok(readFileSync(join(ROOT, s.file), "utf8").includes(s.grep), `${r.id}: "${s.grep}" is not in ${s.file}`);
    }
  }
});
