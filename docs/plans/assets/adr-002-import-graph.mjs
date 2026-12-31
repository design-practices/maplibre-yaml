#!/usr/bin/env node
/**
 * Read-only import-graph check for ADR-002 (bead ml-0vdf.5).
 *
 * Maps every non-test source file under packages/core/src to the package it
 * goes to after the split (D document, R runtime, F formats plugin), using the
 * rules in docs/plans/2026-12-28-002-package-map-and-upstream.md §2, then lists
 * every import that crosses a boundary the ADR forbids. It changes nothing.
 *
 *   node docs/plans/assets/adr-002-import-graph.mjs            # markdown report
 *   node docs/plans/assets/adr-002-import-graph.mjs --json     # machine-readable
 *
 * Allowed edges: D→D, R→D, R→R, F→F, and R→F only through a dynamic import()
 * (the "on demand" rule). Everything else is a knot. Type-only imports are
 * reported separately: they still cross the boundary in the type graph, but
 * they erase at build time and are cheap to move.
 *
 * A second class, reported separately and not linted yet: seam 5 of the
 * companion §3, the style side of the document package (the style block's
 * schema, sugar lowering and emitter) importing its runtime-block side
 * (chapters, popups, legends, live, effects params, state). The file sets
 * are a draft classification.
 *
 * The destination rules, the seam 5 sides and the edge classifier live in
 * scripts/lib/adr-002-package-map.mjs, shared with the boundary lint rule
 * (`pnpm lint:boundaries`, bead ml-0vdf.4). Run from a checkout with
 * node_modules installed: parsing uses the repo's typescript-eslint.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, posix } from "node:path";
import tseslint from "typescript-eslint";
import {
  CORE_SRC,
  IMPORT_NODE_TYPES,
  NAMES,
  SIDE_NAMES,
  destOf,
  sideOf,
  allowedEdge,
  allowedSeam5,
  classifyImportNode,
  resolveImport,
} from "../../../scripts/lib/adr-002-package-map.mjs";

const root = resolve(process.argv[1], "../../../../");
const src = join(root, CORE_SRC);
const json = process.argv.includes("--json");

// ---- destination rules: the shared table (scripts/lib/adr-002-package-map.mjs) ----
// The boundary lint rule (scripts/lib/eslint-plugin-adr-002.mjs) reads the same
// table, so `pnpm lint:boundaries` and this report agree by construction.

// ---- walk ----
const files = [];
(function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (/^(__tests__|fixtures|test|tests)$/.test(entry)) continue;
      walk(full);
    } else if (/\.ts$/.test(entry) && !/\.test\.ts$/.test(entry) && !/\.spec\.ts$/.test(entry)) {
      files.push(full);
    }
  }
})(src);

// ---- imports, from the real parser (the repo's typescript-eslint), not a regex ----
// The lint rule sees ESLint's AST of the same shape and classifies each node
// with the same `classifyImportNode`, so the two counts match.
const IMPORT_TYPES = new Set(IMPORT_NODE_TYPES);
function* importNodes(node, visitorKeys) {
  if (!node || typeof node.type !== "string") return;
  if (IMPORT_TYPES.has(node.type)) yield node;
  for (const key of visitorKeys[node.type] ?? []) {
    const child = node[key];
    if (Array.isArray(child)) for (const c of child) yield* importNodes(c, visitorKeys);
    else if (child && typeof child.type === "string") yield* importNodes(child, visitorKeys);
  }
}

const edges = [];
for (const file of files) {
  const text = readFileSync(file, "utf8");
  const rel = posix.normalize(relative(src, file).split("\\").join("/"));
  const from = destOf(rel);
  const { ast, visitorKeys } = tseslint.parser.parseForESLint(text, { sourceType: "module", loc: true, range: true, filePath: file });
  for (const node of importNodes(ast, visitorKeys)) {
    const classified = classifyImportNode(node);
    if (!classified) continue;
    const target = resolveImport(file, classified.spec);
    if (!target) continue;
    const trel = posix.normalize(relative(src, target).split("\\").join("/"));
    const to = destOf(trel);
    edges.push({
      from: rel, fromPkg: from, fromSide: sideOf(rel),
      to: trel, toPkg: to, toSide: sideOf(trel),
      kind: classified.kind, line: node.loc.start.line,
    });
  }
}

const allowed = (e) => allowedEdge(e.fromPkg, e.toPkg, e.kind);

const knots = edges.filter((e) => !allowed(e));
// Seam 5 (companion §3): style → runtime-block edges inside the document package. Draft classification.
const seam5 = edges.filter((e) => e.fromPkg === "D" && e.toPkg === "D" && !allowedSeam5(e.fromSide, e.toSide));
const unmapped = files.map((f) => posix.normalize(relative(src, f))).filter((r) => destOf(r) === "?");
const byFile = {};
for (const r of files.map((f) => posix.normalize(relative(src, f)))) (byFile[destOf(r)] ??= 0), byFile[destOf(r)]++;
const bySide = {};
for (const r of files.map((f) => posix.normalize(relative(src, f)))) if (destOf(r) === "D") (bySide[sideOf(r)] ??= 0), bySide[sideOf(r)]++;

if (json) {
  console.log(JSON.stringify({ files: byFile, documentSides: bySide, knots, seam5, unmapped }, null, 2));
  process.exit(0);
}

// ---- markdown ----
const groups = {};
for (const k of knots) {
  const key = `${NAMES[k.fromPkg] ?? k.fromPkg} → ${NAMES[k.toPkg] ?? k.toPkg}`;
  (groups[key] ??= { static: 0, type: 0, dynamic: 0, items: [] });
  groups[key][k.kind]++;
  groups[key].items.push(k);
}
console.log(`Files by destination: ${Object.entries(byFile).map(([k, v]) => `${NAMES[k] ?? k} ${v}`).join(", ")}; edges ${edges.length}; knots ${knots.length}${unmapped.length ? `; unmapped ${unmapped.length}` : ""}\n`);
console.log("| Crossing | static | type-only | dynamic | files involved |\n|---|---|---|---|---|");
for (const [key, g] of Object.entries(groups).sort((a, b) => b[1].items.length - a[1].items.length)) {
  console.log(`| ${key} | ${g.static} | ${g.type} | ${g.dynamic} | ${new Set(g.items.map((i) => i.from)).size} |`);
}
for (const [key, g] of Object.entries(groups).sort((a, b) => b[1].items.length - a[1].items.length)) {
  console.log(`\n### ${key}\n`);
  const byFrom = {};
  for (const i of g.items) (byFrom[i.from] ??= []).push(i);
  for (const [from, items] of Object.entries(byFrom).sort()) {
    const targets = items.map((i) => `${i.to}${i.kind === "static" ? "" : ` (${i.kind})`}`);
    console.log(`- \`${from}\` → ${[...new Set(targets)].map((t) => `\`${t}\``).join(", ")}`);
  }
}
if (unmapped.length) console.log(`\n### Unmapped files\n\n${unmapped.map((u) => `- \`${u}\``).join("\n")}`);

// ---- seam 5 ----
const seamCounts = { static: 0, type: 0, dynamic: 0 };
for (const e of seam5) seamCounts[e.kind]++;
console.log(`\n## Seam 5: style → runtime-block inside the document package (draft classification)\n`);
console.log(`Document files by side: ${Object.entries(bySide).map(([k, v]) => `${SIDE_NAMES[k] ?? k} ${v}`).join(", ")}; style → runtime-block edges ${seam5.length} (static ${seamCounts.static}, type-only ${seamCounts.type}, dynamic ${seamCounts.dynamic}; files involved ${new Set(seam5.map((e) => e.from)).size})\n`);
{
  const byFrom = {};
  for (const e of seam5) (byFrom[e.from] ??= []).push(e);
  for (const [from, items] of Object.entries(byFrom).sort()) {
    const targets = items.map((i) => `${i.to}${i.kind === "static" ? "" : ` (${i.kind})`}`);
    console.log(`- \`${from}\` → ${[...new Set(targets)].map((t) => `\`${t}\``).join(", ")}`);
  }
}
