/**
 * The ADR-002 package map as data: which future package every file under
 * `packages/core/src` belongs to (D document, R runtime, F formats plugin),
 * and which import edges the ADR allows between them.
 *
 * One table, two readers, so they cannot drift:
 *   - docs/plans/assets/adr-002-import-graph.mjs   (the read-only report, bead ml-0vdf.5)
 *   - scripts/lib/eslint-plugin-adr-002.mjs        (the boundary lint rule, bead ml-0vdf.4)
 *
 * The rules transcribe docs/plans/2026-12-28-002-package-map-and-upstream.md
 * §2, with the corrections recorded in 2026-12-28-004-import-graph-baseline.md.
 * Paths are relative to `packages/core/src`, posix-separated. First match
 * wins; a file no rule names falls back to its top-level directory.
 *
 * Allowed edges (ADR-002 "Dependency rules"): within one package; runtime →
 * document; runtime → formats only through a dynamic `import()` (the
 * on-demand rule). Everything else is a knot. Type-only imports count as
 * knots too: they cross in the type graph, even though they erase at build.
 */
import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/** Where the mapped tree lives, relative to the repository root. */
export const CORE_SRC = "packages/core/src";

/** Package codes to names. */
export const NAMES = { D: "document", R: "runtime", F: "formats" };

/** File-level rules: `[regex over the src-relative path, destination]`. First match wins. */
export const FILE_RULES = [
  // document-side files inside otherwise runtime/formats directories
  [/^components\/student-messages\.ts$/, "D"],
  [/^formats\/(cog-spec|columns|detect|errors|large-data|describe-failure|protomaps-style)\.ts$/, "D"],
  [/^formats\/wording\//, "D"],
  [/^formats\/build-flags\.d\.ts$/, "D"],
  // the on-demand seam's loading machinery (decoders split step 2, ml-0vdf.13), and the host
  // link's contract strings it reads: formats/host-link.ts is a leaf of constants (the key, the
  // error name, the foreign-chunk detail); the CDN-build mechanism itself is scripts/host-link.ts
  [/^formats\/(seam|host-link)\.ts$/, "D"],
  // the document side's own seam table (decoders split step 3): `toml` and `convert`; in formats/
  // because the build resolves a chunk spec relative to that directory
  [/^formats\/document-loaders\.ts$/, "D"],
  // the runtime's extension slots (`extras`, `messages`; decoders split step 4): their loader over
  // the runtime seam and their eager registration, split from extension-slots/extensions-eager
  [/^runtime-extensions(-eager)?\.ts$/, "R"],
  // runtime-side files inside formats
  [/^formats\/(cog-runtime|decoders)\.ts$/, "R"],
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
  // added after 0.12 (#338, #339, 2026-12-31; ml-0vdf.19): the brand constants, the plugin
  // slot (companion §3 seam 1: the document package declares it) and the slot's wording
  [/^(brand|plugins|plugin-messages)\.ts$/, "D"],
  [/^(react|register|register\.browser|maplibre|index|index\.browser)\.ts$/, "R"],
  // the reader interface (RFC 2026-12-28-003 §4; ml-0vdf.9 U1, 2027-01-01): Transport, Reader,
  // Probe and the failure codes, declared by the document package; the formats plugin implements them
  [/^formats\/reader\.ts$/, "D"],
  // the runtime's Transport (ml-0vdf.9 U2, 2027-01-01): fetch plus the capabilities policy; the
  // host's half of the reader interface, so it stays with the runtime when the formats plugin leaves
  [/^renderer\/transport\.ts$/, "R"],
  // the formats reader (ml-0vdf.9 U3, 2027-01-01): core's `reader` plugin and its registration, and
  // the cloud reader chunks' host, loader, size guards and first requests, moved out of the renderer
  [/^formats\/(reader-plugin|cloud-readers|document-side)\.ts$/, "F"],
  // core's reader registration (ml-0vdf.9 U3): the formats side's one file with value imports from
  // the document side (the slot's registerPlugin, and the values bundle it hands the rest of the
  // formats side through formats/document-side.ts); at extraction the plugin keeps a copy of that contract
  [/^formats\/register-reader\.ts$/, "F"],
  // the document-side values the formats side is handed (ml-0vdf.9 U3): failure factory, detection,
  // the URL check, console wording, the property-name record; document code gathered in one object
  [/^formats\/document-side-values\.ts$/, "D"],
  // the checked phase of validation (ml-0vdf.9 U4, 2027-01-01): `checkRemote(document, reader)`
  // compares the document with what a Reader reads; it knows the document and the words, not the network
  [/^parser\/check-remote\.ts$/, "D"],
  // the reader-chunk contract every reader chunk declares to the seam (ml-0vdf.9 U5, 2027-01-01): the
  // formats plugin's copy of host-link.ts's READER_CHUNK_PROTOCOL. (U5's other new files, the readers'
  // words formats/wording/notes.ts and formats/wording/reader-words.ts, are document-side by the
  // formats/wording/ rule above.)
  [/^formats\/lib\/chunk-protocol\.ts$/, "F"],
];

/** Directory-level fallback: top-level directory under src → destination. */
export const DIR_RULES = {
  parser: "D", schemas: "D", model: "D", classify: "D", emitter: "D", convert: "D", export: "D",
  extensions: "D", i18n: "D", sun: "D", types: "D", utils: "D",
  components: "R", renderer: "R", data: "R", interactions: "R", scrollytelling: "R", ui: "R",
  formats: "F",
};

/**
 * The destination package of a src-relative, posix path: `"D"`, `"R"`, `"F"`,
 * or `"?"` when no rule names it.
 */
export function destOf(rel) {
  for (const [re, d] of FILE_RULES) if (re.test(rel)) return d;
  const top = rel.split("/")[0];
  return DIR_RULES[top] ?? "?";
}

/**
 * Whether an edge from package `from` to package `to` is one the ADR allows.
 * `kind` is `"static"`, `"type"` or `"dynamic"`. Unmapped files (`"?"`) are
 * never reported here; the report lists them separately.
 */
export function allowedEdge(from, to, kind) {
  if (from === "?" || to === "?") return true;
  if (from === to) return true;
  if (from === "R" && to === "D") return true;
  if (from === "R" && to === "F" && kind === "dynamic") return true;
  return false;
}

/**
 * Resolve a relative import specifier from `fromFile` (absolute) to an
 * existing source file, the way the TypeScript build does for this tree:
 * `.ts`, `.d.ts`, a directory `index.ts`, or the literal path. External
 * specifiers resolve to `null`.
 */
export function resolveImport(fromFile, spec) {
  if (!spec.startsWith(".")) return null;
  const base = resolve(dirname(fromFile), spec.replace(/\.js$/, ""));
  for (const cand of [base + ".ts", base + ".d.ts", join(base, "index.ts"), base]) {
    if (existsSync(cand) && statSync(cand).isFile()) return cand;
  }
  return null;
}

// ---- seam 5: the style side and the runtime-block side inside the document package ----
// Companion §3 seam 5: the style block's schema, sugar lowering and emitter
// must import nothing from the runtime-block code (chapters, popups, legends,
// live, effects params, state). DRAFT classification (2026-12-31, ml-0vdf.5):
// the style set is kept small and certain, the runtime-block set is exactly
// the families the seam names, and every other document file is neutral
// (shared by both sides: the document front door, the whole-document
// schemas, the model, the checks, wording, utils). Only style → runtime-block
// edges are reported; neutral files may import either side. The report
// script prints this class; the lint rule does not warn on it yet.

/** Style side: what lowers to `style.json` and nothing else. */
export const STYLE_RULES = [
  /^schemas\/(base|layer|source|basemap|geojson|classify)\.schema\.ts$/,
  /^schemas\/css-colors\.ts$/,
  /^schemas\/sources\//,
  /^model\/sugar\.ts$/,
  /^parser\/(expand-sugar|reserved-prefix)\.ts$/,
  /^emitter\/(index|project|basemap|assets|lower-formats|lower-grid|lower-light|lower-3d-tiles)\.ts$/,
  /^classify\//,
  /^sun\//,
  /^formats\/(protomaps-style|cog-spec)\.ts$/,
  /^utils\/(tile-url|image-refs|attribution)\.ts$/,
];

/** Runtime-block side: chapters, popups, legends, live, effects params, state, on-page words. */
export const RUNTIME_BLOCK_RULES = [
  /^schemas\/(content|scrollytelling)\.schema\.ts$/,
  /^schemas\/story-map-keys\.ts$/,
  /^emitter\/(lower-effects|modes)\.ts$/,
  /^parser\/(effect-checks|time-checks)\.ts$/,
  /^(effects-host|extension-slots|extensions-eager)\.ts$/,
  /^components\/student-messages\.ts$/,
  /^i18n\//,
  /^interactions\/feature-ids\.ts$/,
  /^formats\/columns\.ts$/,
];

/** Side names. */
export const SIDE_NAMES = { S: "style", B: "runtime-block", N: "neutral" };

/**
 * The side of a document-package file: `"S"` style, `"B"` runtime block, or
 * `"N"` neutral. Files outside the document package are `"N"` too.
 */
export function sideOf(rel) {
  if (destOf(rel) !== "D") return "N";
  for (const re of STYLE_RULES) if (re.test(rel)) return "S";
  for (const re of RUNTIME_BLOCK_RULES) if (re.test(rel)) return "B";
  return "N";
}

/** Whether a document-internal edge respects seam 5: only style → runtime-block is a knot. */
export function allowedSeam5(fromSide, toSide) {
  return !(fromSide === "S" && toSide === "B");
}

/** The ESTree node types that bring a module in; the two walkers visit exactly these. */
export const IMPORT_NODE_TYPES = [
  "ImportDeclaration",
  "ExportNamedDeclaration",
  "ExportAllDeclaration",
  "ImportExpression",
  "TSImportType",
];

/**
 * Classify an import-bearing AST node (typescript-estree shape) as
 * `{ spec, kind }`, where `kind` is `"static"` (a value import),
 * `"type"` (erases at build: `import type`, all-`type` specifiers,
 * `typeof import("x")`) or `"dynamic"` (`import("x")` at runtime). `null`
 * for a node that imports nothing resolvable (an `export {}` without a
 * source, a computed `import(expr)`).
 */
export function classifyImportNode(node) {
  switch (node.type) {
    case "ImportDeclaration":
    case "ExportNamedDeclaration":
    case "ExportAllDeclaration": {
      if (!node.source || typeof node.source.value !== "string") return null;
      if (node.importKind === "type" || node.exportKind === "type") return { spec: node.source.value, kind: "type" };
      const specs = node.specifiers ?? [];
      const allType = specs.length > 0 && specs.every((s) => s.importKind === "type" || s.exportKind === "type");
      return { spec: node.source.value, kind: allType ? "type" : "static" };
    }
    case "ImportExpression": {
      const arg = node.source;
      if (!arg || arg.type !== "Literal" || typeof arg.value !== "string") return null;
      return { spec: arg.value, kind: "dynamic" };
    }
    case "TSImportType": {
      // `typeof import("./x")` or `import("./x").T`: a type position, erases at build.
      const arg = node.argument;
      const lit = arg?.type === "TSLiteralType" ? arg.literal : arg;
      if (!lit || lit.type !== "Literal" || typeof lit.value !== "string") return null;
      return { spec: lit.value, kind: "type" };
    }
    default:
      return null;
  }
}
