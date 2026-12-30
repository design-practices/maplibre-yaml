// Keeps the upgrading guide (getting-started/upgrading.mdx) presenting the
// current release as the latest. A release bumps core's minor (changesets'
// `version-packages`) and scripts/sync-cdn-pins.mjs moves the CDN pins, but
// nothing moves the guide's prose: it once read as if 0.10 were current two
// releases later. These checks pass both before and after `changeset version`
// bumps core, so the release notes for X.Y can land ahead of the release PR.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const docsRoot = fileURLToPath(new URL("..", import.meta.url));
const repoRoot = join(docsRoot, "..");
const guidePath = join(docsRoot, "src/content/docs/getting-started/upgrading.mdx");
const guide = readFileSync(guidePath, "utf8");

const coreVersion = JSON.parse(
  readFileSync(join(repoRoot, "packages/core/package.json"), "utf8"),
).version;
const [major, minor] = coreVersion.split(".").map(Number);
const current = `${major}.${minor}`;
const next = `${major}.${minor + 1}`;

/** The text between a `## heading` line and the next `## ` heading. */
function section(text, heading) {
  const start = text.indexOf(`\n## ${heading}\n`);
  assert.ok(start >= 0, `the guide has a "## ${heading}" section`);
  const rest = text.slice(start + heading.length + 5);
  const end = rest.search(/\n## /);
  return end < 0 ? rest : rest.slice(0, end);
}

/** Every `## X.Y` release-line heading, in page order. */
const versionSections = [...guide.matchAll(/^## (\d+)\.(\d+)\s*$/gm)].map((m) => ({
  name: `${m[1]}.${m[2]}`,
  major: Number(m[1]),
  minor: Number(m[2]),
}));

const byVersion = (a, b) => a.major - b.major || a.minor - b.minor;

test("the guide has a section for core's current or next minor", () => {
  const names = versionSections.map((s) => s.name);
  assert.ok(
    names.includes(current) || names.includes(next),
    `upgrading.mdx needs a "## ${current}" or "## ${next}" section (core is ${coreVersion}); it has ${names.join(", ")}`,
  );
});

test("the newest section is the highest version, and they run newest first", () => {
  assert.ok(versionSections.length > 0, "the guide has release-line sections");
  const sorted = [...versionSections].sort(byVersion).reverse();
  assert.deepEqual(
    versionSections.map((s) => s.name),
    sorted.map((s) => s.name),
    "release-line sections are newest first",
  );
  const newest = versionSections[0].name;
  assert.ok(
    newest === current || newest === next,
    `the newest section (## ${newest}) is core's current (${current}) or next (${next}) minor`,
  );
});

test("the intro's current line is the newest section", () => {
  const m = guide.match(/The current line is (\d+\.\d+)/);
  assert.ok(m, 'the intro says "The current line is X.Y"');
  assert.equal(m[1], versionSections[0].name);
});

test("the title and description name no release line", () => {
  const frontmatter = guide.split("\n---\n")[0];
  assert.doesNotMatch(frontmatter, /\b\d+\.\d+\b/, "upgrading.mdx frontmatter names a version");
});

test("the How to upgrade steps name no specific minor", () => {
  const steps = section(guide, "How to upgrade")
    // CDN pins are kept on the current line by scripts/sync-cdn-pins.mjs.
    .replace(/@maplibre-yaml\/(core|astro|cli)@\d+\.\d+(?![\d.])/g, "@maplibre-yaml/$1@PIN")
    // "Before 1.0" is the semver rule for caret ranges, not a release line.
    .replace(/\b1\.0\b/g, "ONE");
  const stale = steps.match(/\b\d+\.\d+(\.\d+)?\b/g);
  assert.equal(stale, null, `"How to upgrade" names ${stale?.join(", ")}; keep it version-agnostic`);
});

test("no page links the guide as 'Upgrading to X.Y'", () => {
  const files = [join(docsRoot, "astro.config.mjs")];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        if (path.endsWith(join("content", "docs", "reference", "api"))) continue;
        walk(path);
      } else if (/\.(mdx?|astro|mjs|ts)$/.test(name)) files.push(path);
    }
  };
  walk(join(docsRoot, "src"));
  const offenders = files.filter((f) => {
    const text = readFileSync(f, "utf8");
    // The guide's own "### Upgrading to 0.8"-style headings under "Older
    // releases" are history; a link or label naming a line goes stale.
    return /\[Upgrading to \d+\.\d+\]|label: "Upgrading to \d+\.\d+"/.test(text);
  });
  assert.deepEqual(
    offenders.map((f) => relative(repoRoot, f)),
    [],
    'link the guide as "Upgrading", not "Upgrading to X.Y"',
  );
});
