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
 */
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative, dirname, resolve, posix } from "node:path";

const root = resolve(process.argv[1], "../../../../");
const src = join(root, "packages/core/src");
const json = process.argv.includes("--json");

// ---- destination rules (first match wins; paths relative to core/src, posix) ----
const FILE_RULES = [
  // document-side files inside otherwise runtime/formats directories
  [/^components\/student-messages\.ts$/, "D"],
  [/^scrollytelling\/keys\.ts$/, "D"],
  [/^formats\/(cog-spec|columns|detect|errors|large-data|describe-failure|protomaps-style)\.ts$/, "D"],
  [/^formats\/wording\//, "D"],
  [/^formats\/build-flags\.d\.ts$/, "D"],
  // runtime-side files inside formats
  [/^formats\/(cog-runtime|decoders|host-link)\.ts$/, "R"],
  [/^formats\/lib\/flow\//, "R"],
  [/^formats\/lib\/geojson-/, "R"],
  [/^formats\/worker-source\.d\.ts$/, "R"],
  // formats-plugin files outside formats
  [/^data\/resolve-stac\.ts$/, "F"],
  // pure helpers the emitter and classify compile need (found by the first run, 2026-12-28)
  [/^interactions\/(geometry-bounds|feature-ids)\.ts$/, "D"],
  [/^data\/(property-names|stac-sites)\.ts$/, "D"],
  // the Protomaps basemap *applier* talks to a live map; the *style lowering* stays document-side
  [/^formats\/protomaps-basemap\.ts$/, "R"],
  // utils that are runtime
  [/^utils\/event-emitter\.ts$/, "R"],
  // top-level entries
  [/^(effects-host|tiles-host|tiles-words|extension-slots|extensions-eager|capabilities)\.ts$/, "D"],
  [/^(react|register|register\.browser|maplibre|index|index\.browser)\.ts$/, "R"],
];
const DIR_RULES = {
  parser: "D", schemas: "D", model: "D", classify: "D", emitter: "D", convert: "D", export: "D",
  extensions: "D", i18n: "D", sun: "D", types: "D", utils: "D",
  components: "R", renderer: "R", data: "R", interactions: "R", scrollytelling: "R", ui: "R",
  formats: "F",
};
const NAMES = { D: "document", R: "runtime", F: "formats" };

function destOf(rel) {
  for (const [re, d] of FILE_RULES) if (re.test(rel)) return d;
  const top = rel.split("/")[0];
  return DIR_RULES[top] ?? "?";
}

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

function resolveImport(fromFile, spec) {
  if (!spec.startsWith(".")) return null; // external
  const base = resolve(dirname(fromFile), spec.replace(/\.js$/, ""));
  for (const cand of [base + ".ts", base + ".d.ts", join(base, "index.ts"), base]) {
    if (existsSync(cand) && statSync(cand).isFile()) return cand;
  }
  return null;
}

const IMPORT_RE =
  /(?:^|\n)\s*(import|export)\s+(type\s+)?([^'"\n;]*?)\s*from\s*['"]([^'"]+)['"]|import\s*\(\s*(?:\/\*[^*]*\*\/\s*)*['"]([^'"]+)['"]\s*\)/g;

const edges = [];
for (const file of files) {
  const text = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  const rel = posix.normalize(relative(src, file).split("\\").join("/"));
  const from = destOf(rel);
  let m;
  while ((m = IMPORT_RE.exec(text))) {
    const dynamic = m[5] !== undefined;
    const spec = dynamic ? m[5] : m[4];
    const target = resolveImport(file, spec);
    if (!target) continue;
    const trel = posix.normalize(relative(src, target).split("\\").join("/"));
    const to = destOf(trel);
    let kind = dynamic ? "dynamic" : "static";
    if (!dynamic) {
      const clause = (m[3] || "").trim();
      const typeOnly = Boolean(m[2]) || (clause.startsWith("{") && clause.slice(1, -1).split(",").every((s) => /^\s*type\s/.test(s) || s.trim() === ""));
      if (typeOnly) kind = "type";
    }
    const line = text.slice(0, m.index).split("\n").length + (m[0].startsWith("\n") ? 1 : 0);
    edges.push({ from: rel, fromPkg: from, to: trel, toPkg: to, kind, line });
  }
}

function allowed(e) {
  if (e.fromPkg === e.toPkg) return true;
  if (e.fromPkg === "R" && e.toPkg === "D") return true;
  if (e.fromPkg === "R" && e.toPkg === "F" && e.kind === "dynamic") return true;
  return false;
}

const knots = edges.filter((e) => !allowed(e));
const unmapped = files.map((f) => posix.normalize(relative(src, f))).filter((r) => destOf(r) === "?");
const byFile = {};
for (const r of files.map((f) => posix.normalize(relative(src, f)))) (byFile[destOf(r)] ??= 0), byFile[destOf(r)]++;

if (json) {
  console.log(JSON.stringify({ files: byFile, knots, unmapped }, null, 2));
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
