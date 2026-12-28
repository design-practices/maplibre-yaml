/**
 * The effects contract's support matrix (ml-3mwb.7 U3, R14, R15, KTD3):
 * packages/effects/src/contract-matrix.json is one committed declaration
 * that e2e/effects-contract.spec.ts runs cell by cell and the guide's
 * support table renders. This suite keeps the file well-formed and in step
 * with the contract's kinds:
 *
 *  - every kind × projection cell is present exactly once, for exactly the
 *    kinds the contract covers (CONTRACT_KINDS, from the built
 *    `@maplibre-yaml/effects/contract-inputs-doc`) and the three projections;
 *  - every cell has a status and a maplibre-gl floor at or above its
 *    projection's (KTD9: 5.0.0 Mercator, 5.24.0 globe, 6.23.0 terrain);
 *  - a pending cell names a well-formed bead; a built cell names a demo
 *    (a page that exists, and a query) and no bead, and a built cell of a
 *    kind the contract still calls pending says why in a note naming its bead;
 *  - the spec reads this file and skips pending cells by their bead;
 *  - the guide (guides/writing-effects.mdx, ml-3mwb.7 U8): its generated
 *    support matrix shows each pending cell's bead as the spec skips with
 *    it, its generated input tables match the inputs' data field for field,
 *    every demo it shows is in this file (its path in code, its document
 *    linked on GitHub, never a localhost link), every bead its prose names
 *    is one the matrix names, its samples are its demos, and
 *    every YAML sample validates.
 *
 * The browser half — built cells drawing, pending cells skipping, absence
 * below the floor — is e2e/effects-contract.spec.ts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CONTRACT_KINDS } from "@maplibre-yaml/effects/contract-inputs-doc";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const MATRIX_PATH = "packages/effects/src/contract-matrix.json";
const SPEC_PATH = "e2e/effects-contract.spec.ts";
const HELPER_PATH = "e2e/effects-contract-page.ts";
const { cells } = JSON.parse(readFileSync(join(ROOT, MATRIX_PATH), "utf8"));

const PROJECTIONS = ["mercator", "globe", "terrain"];
const FLOORS = { mercator: "5.0.0", globe: "5.24.0", terrain: "6.23.0" };
const BEAD = /^ml-[a-z0-9]+(\.[0-9]+)*$/;
const SEMVER = /^\d+\.\d+\.\d+$/;
const FIELDS = new Set(["kind", "projection", "status", "floor", "bead", "demo", "note"]);

const cmp = (a, b) => {
  const [x, y] = [a.split(".").map(Number), b.split(".").map(Number)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
};
const name = (c) => `${c.kind} × ${c.projection}`;

test("the matrix's kinds are CONTRACT_KINDS' ids, each on every projection, no cell twice", () => {
  const kinds = CONTRACT_KINDS.map((k) => k.id);
  assert.deepEqual([...new Set(cells.map((c) => c.kind))].sort(), [...kinds].sort(), "kinds ≠ CONTRACT_KINDS ids");
  const seen = new Map();
  for (const c of cells) {
    assert.ok(PROJECTIONS.includes(c.projection), `${name(c)}: projection is one of ${PROJECTIONS.join(", ")}`);
    seen.set(name(c), (seen.get(name(c)) ?? 0) + 1);
  }
  for (const k of kinds)
    for (const p of PROJECTIONS) assert.equal(seen.get(`${k} × ${p}`), 1, `${k} × ${p}: one cell (found ${seen.get(`${k} × ${p}`) ?? 0})`);
  assert.equal(cells.length, kinds.length * PROJECTIONS.length);
});

test("every cell has a status and a floor at or above its projection's", () => {
  for (const c of cells) {
    for (const f of Object.keys(c)) assert.ok(FIELDS.has(f), `${name(c)}: unknown field ${f}`);
    assert.ok(c.status === "built" || c.status === "pending", `${name(c)}: status is built or pending (got ${c.status})`);
    assert.match(String(c.floor ?? ""), SEMVER, `${name(c)}: floor is a maplibre-gl version (x.y.z)`);
    assert.ok(cmp(c.floor, FLOORS[c.projection]) >= 0, `${name(c)}: floor ${c.floor} is below ${c.projection}'s ${FLOORS[c.projection]} (KTD9)`);
  }
});

test("a pending cell names a well-formed bead; a built cell names a demo that exists, and no bead", () => {
  for (const c of cells) {
    if (c.status === "pending") {
      assert.equal(typeof c.bead, "string", `${name(c)}: a pending cell names its bead`);
      assert.match(c.bead, BEAD, `${name(c)}: bead id ${c.bead} is malformed`);
    } else {
      assert.equal(c.bead, undefined, `${name(c)}: a built cell has no bead (put a follow-up in note)`);
      assert.equal(typeof c.demo?.page, "string", `${name(c)}: a built cell names its demo page`);
      assert.equal(typeof c.demo?.query, "string", `${name(c)}: a built cell names its demo query`);
      assert.ok(c.demo.page.startsWith("/"), `${name(c)}: the demo page is a server path`);
      assert.ok(existsSync(join(ROOT, c.demo.page)), `${name(c)}: demo page ${c.demo.page} exists`);
      const doc = new URLSearchParams(c.demo.query).get("doc");
      if (doc) assert.ok(existsSync(join(ROOT, dirname(c.demo.page), `${doc}.yaml`)), `${name(c)}: the demo's doc=${doc} exists`);
    }
    if (c.demo !== undefined) assert.equal(typeof c.demo.page, "string", `${name(c)}: demo is { page, query }`);
    for (const id of String(c.note ?? "").match(/ml-[\w.]+/g) ?? []) assert.match(id, BEAD, `${name(c)}: note's bead id ${id} is malformed`);
  }
});

test("a built cell of a kind the contract still calls pending says why, naming its bead", () => {
  const pendingKinds = new Set(CONTRACT_KINDS.filter((k) => k.status === "pending").map((k) => k.id));
  for (const c of cells.filter((c) => c.status === "built" && pendingKinds.has(c.kind))) {
    assert.match(String(c.note ?? ""), /ml-[a-z0-9]+(\.[0-9]+)*/, `${name(c)}: built, but ${c.kind} is pending in CONTRACT_KINDS — the note names the bead`);
  }
});

test("the spec reads this file and skips a pending cell by its bead", () => {
  const helper = readFileSync(join(ROOT, HELPER_PATH), "utf8");
  const spec = readFileSync(join(ROOT, SPEC_PATH), "utf8");
  assert.ok(helper.includes(`"${MATRIX_PATH}"`), `${HELPER_PATH} reads ${MATRIX_PATH}`);
  assert.ok(spec.includes("test.skip(true, `pending: ${cell.bead}`)"), `${SPEC_PATH} skips pending cells as pending: <bead>`);
});

// ------------------------------------------------- the guide (ml-3mwb.7 U8)
//
// guides/writing-effects.mdx states the contract; its input table, per-kind
// neutral values and support matrix are rendered at build by
// docs/scripts/effects-matrix.mjs (an astro:config:setup hook) from the same
// data this file checks. Each example names a demo, which must be in the
// matrix (a cell's or an example's), and the guide's samples are its demos.

const GUIDE_PATH = "docs/src/content/docs/guides/writing-effects.mdx";
const GUIDE = readFileSync(join(ROOT, GUIDE_PATH), "utf8");
const DEMO_PAGE = "/examples/verification/effects/index.html";
const { examples } = JSON.parse(readFileSync(join(ROOT, MATRIX_PATH), "utf8"));

/** Rows of every Markdown table in `md`: cells unescaped and trimmed, header and rule rows dropped. */
function tableRows(md) {
  const rows = [];
  for (const block of md.split(/\n\s*\n/)) {
    const lines = block.split("\n").filter((l) => l.startsWith("|"));
    for (const line of lines.slice(2)) {
      rows.push(
        line
          .slice(1, -1)
          .split(/(?<!\\)\|/)
          .map((c) => c.trim().replace(/\\\|/g, "|"))
      );
    }
  }
  return rows;
}
const uncode = (s) => s.replace(/^`(.*)`$/, "$1");
/** A demo, decoded: its page and its query's entries. */
const demoKey = (page, query) => `${page}?${[...new URLSearchParams(query)].map(([k, v]) => `${k}=${v}`).join("&")}`;
const matrixDemos = new Set(
  [...cells.flatMap((c) => (c.demo ? [c.demo] : [])), ...examples.map((e) => e.demo)].map((d) => demoKey(d.page, d.query))
);
/** Where the guide links a demo's document: the repository on GitHub, at main. */
const SOURCE_BASE = "https://github.com/design-practices/maplibre-yaml/blob/main";
/**
 * Every demo in `text`, as the guide shows one: its path and query in code
 * (the published docs can't link a reader's localhost), then `([source](…))`,
 * its document on GitHub. Decoded; `source` is null when the link is missing.
 */
const linkedDemos = (text) =>
  [...text.matchAll(/`(\/examples\/[^`?\s]+)\?([^`\s]*)`(\s*\(\[source\]\(([^)\s]+)\)\))?/g)].map((m) => ({
    url: `${m[1]}?${m[2]}`,
    key: demoKey(m[1], m[2]),
    source: m[4] ?? null,
    expectedSource: `${SOURCE_BASE}${dirname(m[1])}/${new URLSearchParams(m[2]).get("doc")}.yaml`,
  }));
/** The demos of a sentence such as "Demos: `a` and `b` ([source](…))": one source link may follow the last. */
const sourced = (demos) => demos.map((d, k) => ({ ...d, source: d.source ?? demos.slice(k + 1).find((n) => n.source)?.source ?? null }));

const { EFFECT_INPUT_DOCS } = await import("@maplibre-yaml/effects/contract-inputs-doc");
const render = await import("../scripts/effects-matrix.mjs");

test("the matrix's examples: well-formed, each covering an acceptance example or requirement, with a demo that exists", () => {
  assert.ok(Array.isArray(examples) && examples.length >= 2, "examples lists the guide's examples");
  const ids = new Set();
  for (const e of examples) {
    assert.deepEqual(Object.keys(e).sort(), ["covers", "demo", "id"], `${e.id}: fields`);
    assert.ok(!ids.has(e.id), `${e.id}: one example per id`);
    ids.add(e.id);
    assert.match(e.covers, /^(AE|R)\d+$/, `${e.id}: covers an AE or R`);
    assert.ok(existsSync(join(ROOT, e.demo.page)), `${e.id}: demo page ${e.demo.page} exists`);
    const doc = new URLSearchParams(e.demo.query).get("doc");
    assert.ok(doc && existsSync(join(ROOT, dirname(e.demo.page), `${doc}.yaml`)), `${e.id}: the demo's doc=${doc} exists`);
  }
  // a pending cell's demo (the one it will use) exists too
  for (const c of cells.filter((c) => c.status === "pending" && c.demo)) {
    const doc = new URLSearchParams(c.demo.query).get("doc");
    assert.ok(existsSync(join(ROOT, c.demo.page)) && existsSync(join(ROOT, dirname(c.demo.page), `${doc}.yaml`)), `${name(c)}: its demo exists`);
  }
});

test("AE5: the rendered support matrix shows every pending cell with the bead its test skips with, every built cell as built", () => {
  const md = render.renderSupportMatrix(cells, CONTRACT_KINDS);
  const rows = tableRows(md);
  assert.equal(rows.length, CONTRACT_KINDS.length, "one row per kind");
  for (const [k, kind] of CONTRACT_KINDS.entries()) {
    assert.equal(rows[k][0], kind.label, `row ${k} is ${kind.id}`);
    for (const [p, proj] of render.PROJECTIONS.entries()) {
      const c = cells.find((x) => x.kind === kind.id && x.projection === proj.id);
      const text = rows[k][p + 1];
      // the spec's skip reason, `pending: ${cell.bead}`, character for character
      if (c.status === "pending") assert.ok(text.startsWith(`pending: ${c.bead},`), `${name(c)}: "${text}" shows pending: ${c.bead}`);
      else assert.ok(text.startsWith("built,"), `${name(c)}: "${text}" shows built`);
      assert.ok(text.includes(`maplibre-gl ${c.floor.split(".").slice(0, 2).join(".")}+`), `${name(c)}: shows its floor`);
      if (c.note) assert.ok(text.includes(c.note), `${name(c)}: shows its note`);
      if (c.demo) {
        assert.ok(text.includes(`\`${render.demoPath(c.demo)}\``), `${name(c)}: shows its demo's path and query`);
        assert.ok(text.includes(`([source](${render.demoSource(c.demo)}))`), `${name(c)}: links its demo's document`);
      }
    }
  }
  // every bead the matrix names appears in the rendered table, and no other
  const beads = new Set(cells.flatMap((c) => [c.bead, ...(String(c.note ?? "").match(/ml-[a-z0-9]+(?:\.[0-9]+)*/g) ?? [])]).filter(Boolean));
  assert.deepEqual(new Set(md.match(/ml-[a-z0-9]+(?:\.[0-9]+)*/g)), beads);
});

test("the rendered input table matches the inputs' data field for field", () => {
  const rows = tableRows(render.renderInputTable(EFFECT_INPUT_DOCS));
  assert.deepEqual(
    rows.map(([n, type, units, frame, summary]) => ({ name: uncode(n).replace(/^i\./, ""), type: uncode(type), units, frame, summary })),
    EFFECT_INPUT_DOCS.map((d) => ({ name: d.name, type: d.type, units: d.units, frame: d.frame, summary: d.summary }))
  );
});

test("the rendered per-kind tables match the inputs' data field for field: reads, meaning and neutral value on every kind", () => {
  // each input's details block: one row per kind
  const blocks = render.renderInputKinds(EFFECT_INPUT_DOCS, CONTRACT_KINDS).split("</details>").slice(0, -1);
  assert.equal(blocks.length, EFFECT_INPUT_DOCS.length);
  for (const [n, d] of EFFECT_INPUT_DOCS.entries()) {
    assert.ok(blocks[n].includes(`<code>i.${d.name}</code>`), `block ${n} is i.${d.name}`);
    assert.deepEqual(
      tableRows(blocks[n]).map(([label, reads, meaning, neutral]) => [label, reads, meaning, uncode(neutral)]),
      CONTRACT_KINDS.map((k) => [render.kindLabel(k), d.kinds[k.id].reads, d.kinds[k.id].meaning, d.kinds[k.id].neutral]),
      `i.${d.name}`
    );
  }
  // the neutral-value tables, built kinds then pending ones: "supplied" or the neutral literal
  const [built, pending] = render.renderNeutralTable(EFFECT_INPUT_DOCS, CONTRACT_KINDS).split(/\n\s*\n/);
  for (const [md, ks] of [
    [built, CONTRACT_KINDS.filter((k) => k.status === "built")],
    [pending, CONTRACT_KINDS.filter((k) => k.status !== "built")],
  ]) {
    assert.ok(md.split("\n")[0].includes(ks.map(render.kindLabel).join(" | ")), "columns are the kinds, in order");
    assert.deepEqual(
      tableRows(md),
      EFFECT_INPUT_DOCS.map((d) => [`\`i.${d.name}\``, ...ks.map((k) => (d.kinds[k.id].reads === "supplied" ? "supplied" : `\`${d.kinds[k.id].neutral}\``))])
    );
  }
});

test("the guide renders the generated tables, and the docs build generates them (astro:config:setup)", () => {
  for (const part of ["inputs", "kinds", "neutrals", "matrix"]) {
    assert.ok(GUIDE.includes(`from "../../../generated/effects/${part}.md"`), `the guide imports ${part}.md`);
  }
  for (const tag of ["<InputTable />", "<InputKinds />", "<NeutralTable />", "<SupportMatrix />"]) assert.ok(GUIDE.includes(tag), `the guide renders ${tag}`);
  const config = readFileSync(join(ROOT, "docs/astro.config.mjs"), "utf8");
  assert.match(config, /"astro:config:setup": \(\) => \{\s*generateEffectsMatrix\(\);/, "the build hook renders them");
  assert.ok(config.includes('link: "/guides/writing-effects/"'), "the guide is in the sidebar");
  const files = render.renderAll({ inputs: EFFECT_INPUT_DOCS, kinds: CONTRACT_KINDS, matrix: { cells, examples } });
  assert.deepEqual(Object.keys(files).sort(), ["inputs.md", "kinds.md", "matrix.md", "neutrals.md"]);
});

test("every demo the guide shows is in the matrix, as its path in code with its document on GitHub, and the guide shows every example's demo", () => {
  const matrixMd = render.renderSupportMatrix(cells, CONTRACT_KINDS);
  // no link to a reader's localhost: the published docs can't reach it
  for (const [where, text] of [["the guide", GUIDE], ["the rendered matrix", matrixMd]]) {
    assert.doesNotMatch(text, /\]\(\s*https?:\/\/(localhost|127\.0\.0\.1)/, `${where} links no localhost address`);
  }
  assert.ok(GUIDE.includes("pnpm verify:serve"), "the guide says how to serve the demos");
  const shown = sourced(linkedDemos(GUIDE));
  assert.ok(shown.length >= 3, "the guide shows its demos");
  for (const demos of [shown, linkedDemos(matrixMd)]) {
    for (const { url, key, source, expectedSource } of demos) {
      assert.ok(url.startsWith(`${DEMO_PAGE}?`), `${url}: on the verification page`);
      assert.ok(matrixDemos.has(key), `${url}: a demo in ${MATRIX_PATH} (a cell's or an example's)`);
      assert.equal(source, expectedSource, `${url}: links its document on GitHub`);
      assert.ok(existsSync(join(ROOT, source.slice(SOURCE_BASE.length))), `${url}: ${source} is a file in the repository`);
    }
  }
  for (const e of examples) assert.ok(shown.some((l) => l.key === demoKey(e.demo.page, e.demo.query)), `the guide shows ${e.id}'s demo`);
});

// The guide's prose names issues (beads) next to pending parts; the
// generated matrix is the record, so every one the prose names must be a
// bead the matrix gives a pending cell or a note — a prose id can't drift
// from the cells the tests skip.
test("every bead the guide's prose names is one the matrix names on a pending cell or in a note", () => {
  const matrixBeads = new Set(
    cells.flatMap((c) => [c.status === "pending" ? c.bead : undefined, ...(String(c.note ?? "").match(/ml-[a-z0-9]+(?:\.[0-9]+)*/g) ?? [])]).filter(Boolean)
  );
  const prose = GUIDE.replace(/```[\s\S]*?```/g, "");
  const named = [...new Set(prose.match(/\bml-[a-z0-9]+(?:\.[0-9]+)*/g) ?? [])];
  for (const id of named) assert.ok(matrixBeads.has(id), `the guide names ${id}, which no pending cell or note of ${MATRIX_PATH} names`);
  // "pending for every kind" on globe and terrain holds only while every such cell is
  if (/Both are pending for every kind/.test(prose)) {
    for (const c of cells.filter((c) => c.projection !== "mercator")) assert.equal(c.status, "pending", `${name(c)}: the guide says globe and terrain are pending for every kind`);
  }
});

/** The guide's fences of `lang`, in order. */
const fences = (lang) => [...GUIDE.matchAll(new RegExp("```" + lang + "\\n([\\s\\S]*?)```", "g"))].map((m) => m[1]);

test("the guide's samples are its demos: each YAML is the demo's document, each GLSL body the demo page's", () => {
  const yaml = fences("yaml");
  const page = readFileSync(join(ROOT, DEMO_PAGE), "utf8");
  for (const doc of ["contract", "neutral"]) {
    // the demo file without its header comment, on the guide's basemap instead of the local one
    const demo = readFileSync(join(ROOT, dirname(DEMO_PAGE), `${doc}.yaml`), "utf8")
      .replace(/^(#.*\n)+/, "")
      .replace('"{{origin}}/examples/verification/configs/local-style.json"', '"https://tiles.openfreemap.org/styles/liberty"');
    assert.ok(yaml.includes(demo), `the guide shows ${doc}.yaml as its demo draws it`);
  }
  const bodies = fences("js").map((js) => js.match(/fragment: `([\s\S]*?)`,/)?.[1]).filter(Boolean);
  assert.equal(bodies.length, 2, "two effect definitions");
  for (const body of bodies) assert.ok(page.includes(body), `the demo page registers the guide's body:\n${body}`);
});

test("every YAML sample in the guide passes pnpm docs:validate-snippets", { skip: !existsSync(join(ROOT, "packages/core/dist/index.js")) && "core is not built" }, () => {
  const run = spawnSync(process.execPath, [join(ROOT, "scripts/validate-doc-snippets.mjs"), join(ROOT, GUIDE_PATH)], { cwd: ROOT, encoding: "utf8" });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const checked = Number(run.stdout.match(/(\d+) snippet\(s\) validated/)?.[1]);
  assert.equal(checked, fences("yaml").length, "every YAML fence is checked (none skipped)");
});

test("effects.mdx and effect-attributes.mdx carry no per-kind input tables: they link the guide", () => {
  for (const page of ["effects", "effect-attributes"]) {
    const text = readFileSync(join(ROOT, `docs/src/content/docs/guides/${page}.mdx`), "utf8");
    assert.ok(!/struct EffectInput \{/.test(text), `${page}: no hand-written EffectInput struct`);
    assert.ok(!/^\| Field \| On a (fill|line) \|/m.test(text), `${page}: no per-backend input table`);
    assert.ok(!/^\| `ScreenInput` field \|/m.test(text), `${page}: no ScreenInput table (a pass reads EffectInput)`);
    assert.ok(!/screen_color\(ScreenInput s\) \{/.test(text), `${page}: no sample written as the deprecated screen_color`);
    assert.ok(text.includes("](/guides/writing-effects/"), `${page} links the guide`);
  }
});

test("the whole frame is a built kind (ml-3mwb.7.10): the guide writes a pass as effect_color, and ScreenInput only in its migration table", () => {
  assert.equal(CONTRACT_KINDS.find((k) => k.id === "frame")?.status, "built", "frame is built in CONTRACT_KINDS");
  assert.equal(cells.find((c) => c.kind === "frame" && c.projection === "mercator")?.status, "built", "frame × mercator is built");
  for (const c of cells) assert.doesNotMatch(String(c.note ?? ""), /struct merge/, `${name(c)}: no struct-merge note`);
  const section = GUIDE.slice(GUIDE.indexOf("## The whole frame"), GUIDE.indexOf("## Support matrix"));
  assert.match(section, /vec4 effect_color\(EffectInput i\)/, "the whole frame's pass is written as effect_color");
  assert.ok(!/^\| `ScreenInput` field \|/m.test(GUIDE), "no ScreenInput field table: a pass reads EffectInput");
  // the migration table: every ScreenInput field once, each to inputs the contract's data has
  const rows = tableRows(section).filter((r) => /^`s\./.test(r[0]));
  assert.deepEqual(rows.map((r) => r[0]), ["`s.color`", "`s.uv`", "`s.pixel`", "`s.texel`", "`s.size`", "`s.time`"]);
  const inputs = new Set(EFFECT_INPUT_DOCS.map((d) => d.name));
  for (const [from, to] of rows) {
    const named = [...to.matchAll(/\bi\.(\w+)/g)].map((m) => m[1]);
    assert.ok(named.length > 0 && named.every((n) => inputs.has(n)), `${from} → ${to}: names contract inputs`);
  }
  // the frame's own inputs are in the data, each supplied only on the frame
  for (const n of ["color", "frameUv", "frameSize"]) {
    const d = EFFECT_INPUT_DOCS.find((x) => x.name === n);
    assert.ok(d, `i.${n} is a contract input`);
    for (const k of CONTRACT_KINDS) assert.equal(d.kinds[k.id].reads, k.id === "frame" ? "supplied" : "neutral", `i.${n} on ${k.id}`);
  }
});
