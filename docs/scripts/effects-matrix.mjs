/**
 * @file Build-time tables for the "Writing effects" guide (ml-3mwb.7 U8).
 *
 * The guide's input table, its per-kind neutral values and its support
 * matrix are rendered from the effects contract's data on every docs dev
 * start and build, so they can never drift from what the package emits and
 * what the browser tests run (KTD1, KTD3):
 *
 *  - the inputs come from `@maplibre-yaml/effects/contract-inputs-doc` (the
 *    built package: the docs build builds it first, `ensure-core-built.mjs`,
 *    and the workspace build orders it before the docs);
 *  - the support matrix comes from `packages/effects/src/contract-matrix.json`,
 *    the file `e2e/effects-contract.spec.ts` runs cell by cell.
 *
 * Output: Markdown partials in `docs/src/generated/effects/` (git-ignored,
 * generate-on-build like the agent assets and the classics export), which
 * `guides/writing-effects.mdx` imports:
 *
 *   inputs.md     one row per input: type, units, frame, what it is
 *   neutrals.md   per kind: the neutral value of each input it doesn't supply
 *   kinds.md      per input, per kind: what it reads there (collapsed)
 *   matrix.md     kind × projection: built or pending (with its bead), floor,
 *                 demo (its path in code, its document on GitHub)
 *
 * The render functions are pure, so docs/test/effects-matrix.test.mjs renders
 * the same tables and checks them against the data, field for field.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
// A static import: Astro loads its config through Vite's module runner,
// which is closed by the time a hook could import() it.
import { CONTRACT_KINDS, EFFECT_INPUT_DOCS } from "@maplibre-yaml/effects/contract-inputs-doc";

const SCRIPTS = dirname(fileURLToPath(import.meta.url));
export const DOCS_ROOT = join(SCRIPTS, "..");
export const REPO_ROOT = join(DOCS_ROOT, "..");
export const MATRIX_PATH = join(REPO_ROOT, "packages", "effects", "src", "contract-matrix.json");
export const OUT_DIR = join(DOCS_ROOT, "src", "generated", "effects");

/** Where a demo's document is published: the repository on GitHub, at main. */
export const SOURCE_BASE = "https://github.com/design-practices/maplibre-yaml/blob/main";

export const PROJECTIONS = [
  { id: "mercator", label: "Mercator" },
  { id: "globe", label: "Globe" },
  { id: "terrain", label: "Terrain" },
];

/** The committed matrix: `{ cells, examples }`. */
export function readMatrix() {
  return JSON.parse(readFileSync(MATRIX_PATH, "utf8"));
}

/**
 * A demo's path and query on the verification server (`pnpm verify:serve`,
 * http://localhost:4174 by default), as the reader types it: shown in code,
 * never linked, since the published docs can't reach a reader's localhost.
 */
export function demoPath(demo) {
  return `${demo.page}?${demo.query}`;
}

/** The demo's document (its `doc=`) on GitHub. */
export function demoSource(demo) {
  const doc = new URLSearchParams(demo.query).get("doc");
  if (!doc) throw new Error(`demo ${demoPath(demo)} names no doc=`);
  return `${SOURCE_BASE}${demo.page.slice(0, demo.page.lastIndexOf("/"))}/${doc}.yaml`;
}

/** A demo as the guide shows it: its path and query in code, then its document's source. */
export function demoText(demo) {
  return `\`${demoPath(demo)}\` ([source](${demoSource(demo)}))`;
}

/** Text for one table cell: pipes escaped, newlines folded. */
const cell = (s) => String(s).replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ");
const code = (s) => `\`${s}\``;
const row = (cells) => `| ${cells.join(" | ")} |`;
const table = (head, rows) => [row(head), row(head.map(() => "---")), ...rows.map(row)].join("\n");
/** A kind's column or row label: its name, marked pending until it is built. */
export const kindLabel = (k) => (k.status === "built" ? k.label : `${k.label}, pending`);
/** `5.24.0` → `5.24`. */
const minor = (v) => v.split(".").slice(0, 2).join(".");

/** One row per input: the struct's field, its type, units, frame and what it is. */
export function renderInputTable(inputs) {
  return table(
    ["Input", "Type", "Units", "Frame", "What it is"],
    inputs.map((d) => [code(`i.${d.name}`), code(d.type), cell(d.units), cell(d.frame), cell(d.summary)])
  );
}

/**
 * Inputs by kinds: the neutral value an input reads on each kind that
 * doesn't supply it, "supplied" where the kind writes it. One table for the
 * built kinds, one for the pending ones.
 */
export function renderNeutralTable(inputs, kinds) {
  const part = (ks) =>
    table(
      ["Input", ...ks.map(kindLabel)],
      inputs.map((d) => [code(`i.${d.name}`), ...ks.map((k) => (d.kinds[k.id].reads === "supplied" ? "supplied" : code(d.kinds[k.id].neutral)))])
    );
  return [part(kinds.filter((k) => k.status === "built")), part(kinds.filter((k) => k.status !== "built"))].join("\n\n");
}

/** Per input, collapsed: on each kind, whether it is supplied, what it reads there and its neutral value. */
export function renderInputKinds(inputs, kinds) {
  return inputs
    .map((d) =>
      [
        "<details>",
        `<summary><code>i.${d.name}</code> on each kind</summary>`,
        "",
        table(
          ["Kind", "Reads", "On this kind", "Neutral value"],
          kinds.map((k) => [cell(kindLabel(k)), d.kinds[k.id].reads, cell(d.kinds[k.id].meaning), code(d.kinds[k.id].neutral)])
        ),
        "",
        "</details>",
      ].join("\n")
    )
    .join("\n\n");
}

/** The text of one matrix cell: built or `pending: <bead>`, its floor, its note and its demo. */
export function matrixCellText(c) {
  const parts = [c.status === "built" ? `built, maplibre-gl ${minor(c.floor)}+` : `pending: ${c.bead}, maplibre-gl ${minor(c.floor)}+`];
  if (c.note) parts.push(cell(c.note));
  if (c.demo) parts.push(`demo ${demoText(c.demo)}`);
  return parts.join("; ");
}

/** Kinds by projections, from the committed matrix. */
export function renderSupportMatrix(cells, kinds) {
  return table(
    ["Kind", ...PROJECTIONS.map((p) => p.label)],
    kinds.map((k) => [
      cell(k.label),
      ...PROJECTIONS.map((p) => {
        const c = cells.find((x) => x.kind === k.id && x.projection === p.id);
        if (!c) throw new Error(`contract-matrix.json has no ${k.id} × ${p.id} cell`);
        return matrixCellText(c);
      }),
    ])
  );
}

const HEADER = "<!-- Generated by docs/scripts/effects-matrix.mjs on every docs build: do not edit. -->";

/** Every partial, by file name, rendered from the data. */
export function renderAll({ inputs, kinds, matrix }) {
  const md = (body) => `${HEADER}\n\n${body}\n`;
  return {
    "inputs.md": md(renderInputTable(inputs)),
    "neutrals.md": md(renderNeutralTable(inputs, kinds)),
    "kinds.md": md(renderInputKinds(inputs, kinds)),
    "matrix.md": md(renderSupportMatrix(matrix.cells, kinds)),
  };
}

/** Render the partials into docs/src/generated/effects/ (the Astro build hook). */
export function generateEffectsMatrix() {
  const files = renderAll({ inputs: EFFECT_INPUT_DOCS, kinds: CONTRACT_KINDS, matrix: readMatrix() });
  mkdirSync(OUT_DIR, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(OUT_DIR, name), text);
  console.log(`[docs] effects contract: rendered ${Object.keys(files).join(", ")} into src/generated/effects/`);
}
