/**
 * @file Size budgets for what the effects package ships (ml-3mwb U4, D5)
 *
 * @description
 * Mirrors core's tests/size-budgets.test.ts (ml-7qa.1), against
 * `size-budgets.json`:
 *
 * - the CDN build: the static import closures of `dist/index.browser.js` and
 *   `dist/register.browser.js` (gzip-9 summed per file — the browser chunks
 *   they share are counted in each, as a page loading either fetches them);
 * - the npm (bundler) build: the closures of `dist/index.js` and
 *   `dist/register.js`;
 * - the tile-mesh worker every backend shares, `dist/mesh-worker.js`
 *   (`dist/extrusions-worker.js`, its pre-U10 alias, is the same build and
 *   is checked to stay identical rather than budgeted twice);
 * - the portable GLSL subset check, `dist/portable.js`: one lazy file both
 *   builds import after an effect registers (it imports nothing);
 * - every lazy backend entry, `dist/backends/*.js` (KTD14's stable-named
 *   entries) — a new one without a budget fails, naming it;
 * - the published declarations: total raw bytes of `dist/**\/*.d.ts`;
 * - and that no entry or backend closure reaches the contract's docs part
 *   (`dist/contract-inputs-doc.js`, its own subpath: prose a page never
 *   needs);
 * - and that no shipped `.js` carries a bead id (`ml-…`) or the contract
 *   matrix's demo pages and notes (the guard reads only status and floor).
 *
 * Each budget is the recorded size plus the larger of `allowance.pct`
 * percent and `allowance.minBytes`. Raising one means editing a recorded
 * number — a visible diff, approved by the same reviewers as core's (D5). A
 * file more than `tightenBelowPct` percent under its record passes with a
 * printed "tighten" hint. SIZE_BUDGETS_RECORD=1 re-records from the build.
 *
 * Skips when `dist/` is absent outside CI.
 */

import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { execFileSync } from "node:child_process";
import { CONTRACT_KINDS, EFFECT_INPUT_DOCS } from "../src/contract-inputs-doc";
import { LINE_FRAGMENT } from "../src/backends/lines/shader";

const PKG_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(PKG_ROOT, "dist");
const BUDGETS_FILE = join(PKG_ROOT, "size-budgets.json");

interface Budgets {
  $comment?: string;
  recordedAt: string;
  measuredWith: string;
  allowance: { pct: number; minBytes: number };
  tightenBelowPct: number;
  /** Entry closure or file label → gzip-9 bytes. */
  entries: Record<string, number>;
  /** `backends/<name>.js` → gzip-9 bytes (each with its static imports). */
  backends: Record<string, number>;
  /** Raw bytes of every `.d.ts` under dist/. */
  dts: { total: number };
}

const budgets = (existsSync(BUDGETS_FILE) ? JSON.parse(readFileSync(BUDGETS_FILE, "utf8")) : null) as Budgets | null;
const built =
  existsSync(join(DIST, "index.js")) && existsSync(join(DIST, "index.browser.js")) && existsSync(join(DIST, "index.d.ts"));

if (process.env.CI && !built) {
  throw new Error("dist/ missing under CI — the build step must run before tests");
}

const gzip9 = (file: string) => gzipSync(readFileSync(join(DIST, file)), { level: 9 }).length;

/** Static import specifiers (`import … from "x"`, `import "x"`, `export … from "x"`), minified or not. */
function staticImports(code: string): string[] {
  const found = new Set<string>();
  for (const m of code.matchAll(/(?:^|[;\n])import\s*(?:[\w$*{][^'"]*?from\s*)?['"]([^'"]+)['"]/g)) found.add(m[1]!);
  for (const m of code.matchAll(/(?:^|[;\n])export\s*(?:\*|\{[^}]*\})\s*from\s*['"]([^'"]+)['"]/g)) found.add(m[1]!);
  return [...found];
}

/** `entry` and every dist module it imports statically, transitively (dist-relative). */
function staticClosure(entry: string): string[] {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const spec of staticImports(readFileSync(join(DIST, file), "utf8"))) {
      if (spec.startsWith(".")) queue.push(relative(DIST, resolve(DIST, dirname(file), spec)).split(sep).join("/"));
    }
  }
  return [...seen];
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]
  );
}

const ENTRIES: Record<string, string> = {
  "cdn: index.browser.js + static imports": "index.browser.js",
  "cdn: register.browser.js + static imports": "register.browser.js",
  "npm: index.js + static imports": "index.js",
  "npm: register.js + static imports": "register.js",
  "mesh-worker.js": "mesh-worker.js",
  "portable.js (lazy: the portable GLSL subset check)": "portable.js",
};

/** What each budgeted item measures, from the current build. */
function measure() {
  const files: Record<string, string[]> = {};
  for (const [label, entry] of Object.entries(ENTRIES)) files[label] = staticClosure(entry);
  const backendDir = join(DIST, "backends");
  const backendFiles = existsSync(backendDir)
    ? readdirSync(backendDir).filter((f) => f.endsWith(".js")).sort().map((f) => `backends/${f}`)
    : [];
  for (const b of backendFiles) files[b] = staticClosure(b);
  const sum = (label: string) => files[label]!.reduce((n, f) => n + gzip9(f), 0);
  const entries = Object.fromEntries(Object.keys(ENTRIES).map((l) => [l, sum(l)]));
  const backends = Object.fromEntries(backendFiles.map((b) => [b, sum(b)]));
  const dts = walk(DIST)
    .filter((f) => f.endsWith(".d.ts"))
    .reduce((n, f) => n + statSync(f).size, 0);
  return { entries, backends, dts, files };
}

const budgetFor = (recorded: number) =>
  recorded + Math.max(Math.ceil((recorded * budgets!.allowance.pct) / 100), budgets!.allowance.minBytes);

const sign = (n: number) => (n >= 0 ? `+${n}` : String(n));

function report(label: string, actual: number, recorded: number, unit: string): void {
  const budget = budgetFor(recorded);
  console.log(
    `[size-budgets] ${label}: ${actual} ${unit} (recorded ${recorded}, ${sign(actual - recorded)}; budget ${budget}, ${budget - actual} to spare)`
  );
  if (actual < recorded * (1 - budgets!.tightenBelowPct / 100)) {
    console.log(
      `[size-budgets] TIGHTEN: ${label} is ${actual}, more than ${budgets!.tightenBelowPct}% under its record of ${recorded}; ` +
        "lower it in size-budgets.json (or re-record: SIZE_BUDGETS_RECORD=1) so the headroom isn't spent unseen."
    );
  }
}

const RECORD = process.env.SIZE_BUDGETS_RECORD === "1";

describe("size-budgets.json", () => {
  it("exists and is well formed", () => {
    expect(budgets, "packages/effects/size-budgets.json is missing (D5)").not.toBeNull();
    expect(budgets!.recordedAt).toMatch(/^[0-9a-f]{7,40}$/);
    expect(budgets!.allowance.pct).toBeGreaterThan(0);
    expect(budgets!.allowance.minBytes).toBeGreaterThan(0);
    expect(budgets!.tightenBelowPct).toBeGreaterThan(budgets!.allowance.pct);
    for (const n of [...Object.values(budgets!.entries), ...Object.values(budgets!.backends), budgets!.dts.total]) {
      expect(Number.isInteger(n) && n > 0, String(n)).toBe(true);
    }
    expect(Object.keys(budgets!.entries).sort()).toEqual(Object.keys(ENTRIES).sort());
    expect(Object.keys(budgets!.backends).every((b) => /^backends\/[^/]+\.js$/.test(b))).toBe(true);
  });
});

describe.skipIf(!built || !budgets)("size budgets (size-budgets.json, D5)", () => {
  const now = built && budgets ? measure() : { entries: {}, backends: {}, dts: 0, files: {} as Record<string, string[]> };

  if (RECORD) {
    it("records the current build's sizes (SIZE_BUDGETS_RECORD=1)", () => {
      let sha = budgets!.recordedAt;
      try {
        sha = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: PKG_ROOT, encoding: "utf8" }).trim();
      } catch {
        // not a git checkout: keep the old stamp
      }
      const next: Budgets = { ...budgets!, recordedAt: sha, entries: now.entries, backends: now.backends, dts: { total: now.dts } };
      writeFileSync(BUDGETS_FILE, `${JSON.stringify(next, null, 2)}\n`);
      console.log(`[size-budgets] recorded the effects build's sizes at ${sha}`);
    });
    return;
  }

  it("the CDN and npm entries and the mesh worker stay within their gzip-9 budgets", () => {
    const over: string[] = [];
    for (const [label, actual] of Object.entries(now.entries)) {
      const recorded = budgets!.entries[label]!;
      report(`${label} (${now.files[label]!.length} files)`, actual, recorded, "bytes gzip-9");
      if (actual > budgetFor(recorded)) over.push(`${label}: ${actual} > ${budgetFor(recorded)} (recorded ${recorded}, ${sign(actual - recorded)})`);
    }
    expect(
      over,
      `Over budget: move the addition into a lazy entry, or raise the recorded size in packages/effects/size-budgets.json (reviewed):\n  ${over.join("\n  ")}`
    ).toEqual([]);
  });

  it("every lazy backend entry has a budget, every budget an entry, and each stays within it", () => {
    const unbudgeted = Object.keys(now.backends).filter((b) => !(b in budgets!.backends));
    const stale = Object.keys(budgets!.backends).filter((b) => !(b in now.backends));
    expect(
      unbudgeted,
      `New backend entr(ies) without a size budget: ${unbudgeted.map((b) => `${b} (${now.backends[b]} bytes gzip-9)`).join(", ")}. ` +
        `Add each to "backends" in packages/effects/size-budgets.json with its size as printed.`
    ).toEqual([]);
    expect(stale, `Budgets for backend entries the build no longer emits: ${stale.join(", ")}.`).toEqual([]);
    const over: string[] = [];
    for (const [b, actual] of Object.entries(now.backends)) {
      const recorded = budgets!.backends[b]!;
      report(b, actual, recorded, "bytes gzip-9");
      if (actual > budgetFor(recorded)) over.push(`${b}: ${actual} > ${budgetFor(recorded)}`);
    }
    expect(over).toEqual([]);
  });

  it("extrusions-worker.js is the same build as mesh-worker.js (an alias, not a second budget)", () => {
    const strip = (f: string) => readFileSync(join(DIST, f), "utf8").replace(/\/\/# sourceMappingURL=.*$/gm, "");
    expect(existsSync(join(DIST, "extrusions-worker.js"))).toBe(true);
    expect(strip("extrusions-worker.js")).toBe(strip("mesh-worker.js"));
  });

  it("no main entry or lazy backend reaches the contract's docs part (contract-inputs-doc, ml-3mwb.7 U1)", () => {
    // Its prose, as plain strings a bundle would carry verbatim.
    const prose = [
      ...EFFECT_INPUT_DOCS.flatMap((d) => [d.summary, d.frame, ...Object.values(d.kinds).map((k) => k.meaning)]),
      ...CONTRACT_KINDS.map((k) => k.label),
    ].filter((p) => p.length >= 20 && !/[`'"\\]/.test(p));
    // (the ones composed from shared phrases at load time are in no file verbatim)
    const doc = readFileSync(join(DIST, "contract-inputs-doc.js"), "utf8");
    const unique = [...new Set(prose)].filter((p) => doc.includes(p));
    expect(unique.length, "the docs entry carries its prose verbatim").toBeGreaterThan(30);
    const leaks: string[] = [];
    for (const [label, files] of Object.entries(now.files)) {
      for (const file of files) {
        if (file === "contract-inputs-doc.js") leaks.push(`${label} imports ${file}`);
        const code = readFileSync(join(DIST, file), "utf8");
        const hit = unique.find((p) => code.includes(p));
        if (hit) leaks.push(`${label}: ${file} carries ${JSON.stringify(hit)}`);
      }
    }
    expect(leaks).toEqual([]);
  });

  it("no main entry carries line shader code: the line descriptor stays in the lazy lines chunk (ml-3mwb.7 U4)", () => {
    // The line kind's GLSL, line by line, as a bundle carries it verbatim —
    // less the lines the shared assembly's own source has too (glsl.ts
    // ships in the main entries: `in vec3 fx_v_world;`, the frame's uniforms).
    const shared = readFileSync(join(PKG_ROOT, "src/glsl.ts"), "utf8");
    const glsl = [LINE_FRAGMENT.varyings, LINE_FRAGMENT.uniforms ?? "", LINE_FRAGMENT.preamble ?? "", LINE_FRAGMENT.epilogue ?? ""]
      .join("\n")
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length >= 16 && !l.startsWith("//") && !/[`'"\\]/.test(l) && !shared.includes(l));
    const inLines = (label: string) =>
      now.files[label]!.some((f) => glsl.every((l) => readFileSync(join(DIST, f), "utf8").includes(l)));
    expect(glsl.length).toBeGreaterThan(20);
    expect(inLines("backends/lines.js"), "the npm lines chunk carries the line descriptor").toBe(true);
    expect(inLines("backends/lines.browser.js"), "the CDN lines chunk carries the line descriptor").toBe(true);
    const leaks: string[] = [];
    for (const label of Object.keys(ENTRIES)) {
      for (const file of now.files[label]!) {
        const code = readFileSync(join(DIST, file), "utf8");
        const hit = glsl.find((l) => code.includes(l));
        if (hit) leaks.push(`${label}: ${file} carries ${JSON.stringify(hit)}`);
      }
    }
    expect(leaks).toEqual([]);
  });

  it("no bundle carries a bead id, or the matrix's demo pages and notes (ml-3mwb.7 U6, KTD3)", () => {
    // The shared guard reads only status and floor from contract-matrix.json
    // (contract-matrix-runtime.ts); its beads, demos and notes stay out of
    // every shipped file, so no console warning can name a bead either.
    const matrix = JSON.parse(readFileSync(join(PKG_ROOT, "src", "contract-matrix.json"), "utf8")) as {
      cells: Array<{ demo?: { page: string; query: string }; note?: string }>;
      examples: Array<{ demo: { page: string; query: string } }>;
    };
    const fromMatrix = [
      ...new Set(
        [...matrix.cells, ...matrix.examples].flatMap((c) =>
          [c.demo?.page, c.demo?.query, "note" in c ? c.note : undefined].filter((s): s is string => !!s)
        )
      ),
    ];
    expect(fromMatrix.length).toBeGreaterThan(3);
    const leaks: string[] = [];
    for (const file of walk(DIST).filter((f) => f.endsWith(".js"))) {
      const code = readFileSync(file, "utf8");
      const name = relative(DIST, file);
      const bead = code.match(/\bml-[a-z0-9]{3,}(?:\.\d+)*/);
      if (bead) leaks.push(`${name} carries the bead id ${bead[0]}`);
      const hit = fromMatrix.find((s) => code.includes(s));
      if (hit) leaks.push(`${name} carries the matrix's ${JSON.stringify(hit)}`);
    }
    expect(leaks).toEqual([]);
  });

  it("the published .d.ts files stay within their total-size budget", () => {
    report("dist/**/*.d.ts total", now.dts, budgets!.dts.total, "bytes raw");
    expect(now.dts).toBeLessThanOrEqual(budgetFor(budgets!.dts.total));
  });
});
