#!/usr/bin/env node
/**
 * Whether each internal ADR-002 entry's transitive import graph stays inside
 * its future package (ADR-002 migration sketch step 6, bead ml-0vdf.23).
 *
 *   node scripts/adr-002-entry-graphs.mjs           # report: every crossing, with the chain that reaches it
 *   node scripts/adr-002-entry-graphs.mjs --json    # machine-readable
 *   node scripts/adr-002-entry-graphs.mjs --write   # rewrite packages/core/entries/allowlist.json
 *
 * The entries are `packages/core/entries/{document,runtime,formats}.ts` and
 * `entries/document/style.ts`. From each one the walk follows every import
 * (static, type-only and dynamic, classified exactly as the boundary lint
 * classifies them) and records a *crossing* wherever an in-package file
 * imports a file outside the entry's package:
 *
 *   document  document files only
 *   style     document files, and none on the runtime-block side (seam 5)
 *   runtime   runtime and document files; formats only through a dynamic import()
 *   formats   formats files only
 *
 * The walk does not continue past a crossing: cutting that edge is what
 * removes everything behind it. An R → F dynamic import is allowed and not
 * followed (the chunk is the plugin's graph, checked from its own entry).
 *
 * The file → package mapping is scripts/lib/adr-002-package-map.mjs, the
 * table the `adr-002/boundaries` lint rule and the import-graph report read;
 * this script only imports it. Where the lint checks one edge at a time,
 * this checks reachability from a package's public surface, so it also
 * catches a neutral document file that pulls runtime-block code into the
 * style entry.
 *
 * The allowlist is the ratchet: packages/core/tests/build/adr-002-entries.test.ts
 * fails on a crossing the allowlist lacks (a new knot) and on an allowlisted
 * crossing that no longer exists (a cut knot: shrink the list with --write).
 * Exits 0 in every mode; the test is the gate.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, posix, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import tseslint from "typescript-eslint";
import {
  CORE_SRC,
  IMPORT_NODE_TYPES,
  classifyImportNode,
  destOf,
  resolveImport,
  sideOf,
} from "./lib/adr-002-package-map.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const SRC = join(ROOT, CORE_SRC);
const ENTRIES_DIR = join(ROOT, "packages/core/entries");
export const ALLOWLIST = join(ENTRIES_DIR, "allowlist.json");

/** Each entry: its file, and which src files its package may contain. */
export const ENTRIES = {
  document: { file: "document.ts", inside: (rel) => destOf(rel) === "D" },
  style: { file: "document/style.ts", inside: (rel) => destOf(rel) === "D" && sideOf(rel) !== "B" },
  runtime: { file: "runtime.ts", inside: (rel) => destOf(rel) === "R" || destOf(rel) === "D" },
  formats: { file: "formats.ts", inside: (rel) => destOf(rel) === "F" },
};

/** A crossing's label: the package (and for the style entry, the side) of the file it reaches. */
function where(rel) {
  const d = destOf(rel);
  const name = { D: "document", R: "runtime", F: "formats" }[d] ?? "unmapped";
  return d === "D" && sideOf(rel) === "B" ? "document (runtime-block side)" : name;
}

/** The import edges out of one file: `{ to, kind }`, `to` an absolute path. */
const edgeCache = new Map();
function edgesOf(file) {
  if (edgeCache.has(file)) return edgeCache.get(file);
  const text = readFileSync(file, "utf8");
  const { ast, visitorKeys } = tseslint.parser.parseForESLint(text, { sourceType: "module", loc: true, range: true, filePath: file });
  const types = new Set(IMPORT_NODE_TYPES);
  const out = [];
  (function visit(node) {
    if (!node || typeof node.type !== "string") return;
    if (types.has(node.type)) {
      // The shared classifier reads TSImportType's `argument`, which this
      // typescript-eslint deprecates (with a warning per read) for `source`.
      const c = classifyImportNode(node.type === "TSImportType" && node.source ? { type: node.type, argument: node.source } : node);
      const to = c && resolveImport(file, c.spec);
      if (to) out.push({ to, kind: c.kind });
    }
    for (const key of visitorKeys[node.type] ?? []) {
      const child = node[key];
      if (Array.isArray(child)) child.forEach(visit);
      else visit(child);
    }
  })(ast);
  edgeCache.set(file, out);
  return out;
}

/** A display path: src-relative for core files, `entries/...` for the entry files. */
const show = (abs) => {
  const rel = relative(SRC, abs);
  return (rel.startsWith("..") ? relative(join(ROOT, "packages/core"), abs) : rel).split("\\").join("/");
};
const srcRel = (abs) => {
  const rel = relative(SRC, abs);
  return rel.startsWith("..") ? null : posix.normalize(rel.split("\\").join("/"));
};

/**
 * Walk one entry. Returns its crossings, sorted, each
 * `{ from, to, kind, reaches, chain }`, and the number of files reached.
 */
export function walkEntry(name) {
  const { file, inside } = ENTRIES[name];
  const start = join(ENTRIES_DIR, file);
  const parent = new Map([[start, null]]);
  const queue = [start];
  const crossings = new Map();
  while (queue.length) {
    const at = queue.shift();
    const atRel = srcRel(at);
    for (const { to, kind } of edgesOf(at)) {
      const rel = srcRel(to);
      // Another entry file (runtime may import ./document): follow it as part of this graph.
      if (rel === null) {
        if (!parent.has(to)) parent.set(to, at), queue.push(to);
        continue;
      }
      if (inside(rel)) {
        if (!parent.has(to)) parent.set(to, at), queue.push(to);
        continue;
      }
      // The on-demand rule: a runtime file may import() a formats file; that chunk is the plugin's graph.
      if (name === "runtime" && kind === "dynamic" && atRel && destOf(atRel) === "R" && destOf(rel) === "F") continue;
      const key = `${show(at)} -> ${rel} (${kind})`;
      if (crossings.has(key)) continue;
      const chain = [];
      for (let p = at; p; p = parent.get(p)) chain.unshift(show(p));
      crossings.set(key, { key, from: show(at), to: rel, kind, reaches: where(rel), chain: [...chain, rel] });
    }
  }
  return {
    reached: parent.size,
    crossings: [...crossings.values()].sort((a, b) => a.key.localeCompare(b.key)),
  };
}

/** Every entry's walk. */
export function walkAll() {
  return Object.fromEntries(Object.keys(ENTRIES).map((name) => [name, walkEntry(name)]));
}

/** The allowlist as committed: `{ [entry]: string[] }` of crossing keys. */
export function readAllowlist() {
  const data = JSON.parse(readFileSync(ALLOWLIST, "utf8"));
  return Object.fromEntries(Object.keys(ENTRIES).map((name) => [name, data.entries?.[name] ?? []]));
}

function writeAllowlist(walks) {
  const data = {
    $comment:
      "ADR-002 entry graphs (bead ml-0vdf.23): the crossings each internal entry's transitive import graph makes today. " +
      "A ratchet: packages/core/tests/build/adr-002-entries.test.ts fails on a crossing not listed here and on a listed one that is gone. " +
      "Regenerate with `node scripts/adr-002-entry-graphs.mjs --write` after cutting a knot; never add lines by hand to hide a new one.",
    entries: Object.fromEntries(Object.entries(walks).map(([name, w]) => [name, w.crossings.map((c) => c.key)])),
  };
  writeFileSync(ALLOWLIST, JSON.stringify(data, null, 2) + "\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const walks = walkAll();
  if (process.argv.includes("--write")) {
    writeAllowlist(walks);
    console.log(`wrote ${relative(ROOT, ALLOWLIST)}`);
  } else if (process.argv.includes("--json")) {
    console.log(JSON.stringify(walks, null, 2));
  } else {
    for (const [name, w] of Object.entries(walks)) {
      const byKind = { static: 0, type: 0, dynamic: 0 };
      for (const c of w.crossings) byKind[c.kind]++;
      console.log(`\n## ${name} (entries/${ENTRIES[name].file}): ${w.reached} files reached, ${w.crossings.length} crossings (static ${byKind.static}, type-only ${byKind.type}, dynamic ${byKind.dynamic})\n`);
      for (const c of w.crossings) console.log(`- \`${c.from}\` → \`${c.to}\`${c.kind === "static" ? "" : ` (${c.kind})`}: ${c.reaches}`);
    }
  }
}
