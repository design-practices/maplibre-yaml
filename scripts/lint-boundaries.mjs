#!/usr/bin/env node
/**
 * Count the ADR-002 boundary warnings in packages/core/src, and hold the
 * count to a ratchet (bead ml-0vdf.4).
 *
 *   pnpm lint:boundaries                    # table, total, and the ratchet
 *   pnpm lint:boundaries --list             # also every warning, file:line
 *   pnpm lint:boundaries --json             # machine-readable, no ratchet
 *   pnpm lint:boundaries --update-baseline  # rewrite the baseline to today
 *
 * Runs only the `adr-002/boundaries` rule, with a syntax-only TypeScript
 * parse (no type information), so it finishes in seconds. The rule is the
 * same object `pnpm lint` runs in warn mode (eslint.config.mjs), so the two
 * agree; eslint itself stays in warn mode so editors still show each crossing.
 *
 * The ratchet: scripts/boundaries-baseline.json records, per crossing, the
 * static, type-only and dynamic counts, and the edges themselves (file →
 * target, no line numbers, so moving a line does not churn it). The run exits
 * 1 when any crossing's count of any kind exceeds its baseline, and prints the
 * edges that are not in the baseline. A PR that lowers the count runs
 * `--update-baseline` in the same PR so the lower number becomes the ceiling.
 * The rule goes to error mode once the knots are cut (companion §7 step 7).
 */
import { ESLint } from "eslint";
import tseslint from "typescript-eslint";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve, relative } from "node:path";
import plugin from "./lib/eslint-plugin-adr-002.mjs";
import { CORE_SRC } from "./lib/adr-002-package-map.mjs";

const root = resolve(import.meta.dirname, "..");
const list = process.argv.includes("--list");
const json = process.argv.includes("--json");
const updateBaseline = process.argv.includes("--update-baseline");
const baselinePath = resolve(root, "scripts/boundaries-baseline.json");
const baselineName = relative(root, baselinePath);

const eslint = new ESLint({
  cwd: root,
  overrideConfigFile: true,
  overrideConfig: [
    { ignores: ["**/dist/**", "**/node_modules/**", "**/*.d.ts"] },
    {
      files: [`${CORE_SRC}/**/*.ts`],
      languageOptions: { parser: tseslint.parser, sourceType: "module" },
      plugins: { "adr-002": plugin },
      rules: { "adr-002/boundaries": "warn" },
    },
  ],
});

const results = await eslint.lintFiles([CORE_SRC]);
const warnings = [];
for (const r of results) {
  for (const m of r.messages) {
    if (m.ruleId !== "adr-002/boundaries") continue;
    const match = /a (\w+) file imports the (\w+) file `([^`]+)`( \((\w+)\))?/.exec(m.message);
    if (!match && /has no destination/.test(m.message)) {
      const file = relative(root, r.filePath).split("\\").join("/");
      warnings.push({ file, line: m.line, from: "unmapped", to: "(no rule)", target: file, kind: "static" });
      continue;
    }
    warnings.push({
      file: relative(root, r.filePath).split("\\").join("/"),
      line: m.line,
      from: match?.[1] ?? "?",
      to: match?.[2] ?? "?",
      target: match?.[3] ?? "?",
      kind: match?.[5] ?? "static",
    });
  }
}

if (json) {
  console.log(JSON.stringify({ total: warnings.length, warnings }, null, 2));
  process.exit(0);
}

const KINDS = ["static", "type", "dynamic"];
const crossingOf = (w) => `${w.from} → ${w.to}`;
const kindSuffix = (w) => (w.kind === "static" ? "" : ` (${w.kind})`);
const edgeOf = (w) => `${w.file} → ${w.target}${kindSuffix(w)}  [${crossingOf(w)}]`;
const sum = (g) => KINDS.reduce((n, k) => n + g[k], 0);

const groups = {};
for (const w of warnings) {
  (groups[crossingOf(w)] ??= { static: 0, type: 0, dynamic: 0 })[w.kind]++;
}
console.log("| Crossing | static | type-only | dynamic |\n|---|---|---|---|");
for (const [key, g] of Object.entries(groups).sort((a, b) => sum(b[1]) - sum(a[1]))) {
  console.log(`| ${key} | ${g.static} | ${g.type} | ${g.dynamic} |`);
}
if (list) {
  console.log("");
  for (const w of warnings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)) {
    console.log(`${w.file}:${w.line}  ${crossingOf(w)}  ${w.target}${kindSuffix(w)}`);
  }
}
console.log(`\nADR-002 boundary warnings: ${warnings.length}`);

const edges = warnings.map(edgeOf).sort();

if (updateBaseline) {
  const crossings = Object.fromEntries(Object.entries(groups).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(baselinePath, `${JSON.stringify({ total: warnings.length, crossings, edges }, null, 2)}\n`);
  console.log(`Baseline written to ${baselineName} (${warnings.length}).`);
  process.exit(0);
}

let baseline;
try {
  baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
} catch (error) {
  console.error(`\nNo readable baseline at ${baselineName} (${error.message}); run \`pnpm lint:boundaries --update-baseline\`.`);
  process.exit(1);
}

// Edges not in the baseline, as a multiset: one file may import one target twice.
const unmatched = new Map();
for (const e of baseline.edges) unmatched.set(e, (unmatched.get(e) ?? 0) + 1);
const added = edges.filter((e) => {
  const n = unmatched.get(e) ?? 0;
  if (n > 0) unmatched.set(e, n - 1);
  return n === 0;
});

const rises = [];
for (const [key, g] of Object.entries(groups)) {
  const base = baseline.crossings[key] ?? {};
  for (const k of KINDS) {
    if (g[k] > (base[k] ?? 0)) rises.push(`${key}, ${k}: ${base[k] ?? 0} → ${g[k]}`);
  }
}

if (rises.length > 0) {
  console.error(`\nADR-002 ratchet failed: boundary crossings rose above ${baselineName}.`);
  for (const r of rises) console.error(`  ${r}`);
  console.error("New edges (not in the baseline):");
  for (const e of added) console.error(`  ${e}`);
  console.error(
    "Put the import on its own side of the split (docs/plans/2026-12-28-002-package-map-and-upstream.md §2) rather than raising the baseline.",
  );
  process.exit(1);
}
if (warnings.length < baseline.total) {
  console.log(`Ratchet: ${baseline.total} → ${warnings.length}. Run \`pnpm lint:boundaries --update-baseline\` in this PR so the lower count becomes the ceiling.`);
} else {
  console.log(`Ratchet: no crossing above ${baselineName} (${baseline.total}).`);
}
