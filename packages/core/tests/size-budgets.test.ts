/**
 * @file Size budgets for everything the build ships besides the CDN entry (ml-7qa.1)
 *
 * @description
 * bundle-size.test.ts gates `dist/register.browser.js` and the story page
 * (size-baseline.json). This gates the rest, against `size-budgets.json`:
 *
 * - every lazy chunk in `dist/chunks/` (gzip-9 each), so a chunk can't
 *   balloon unnoticed — and a new chunk without a budget fails, naming it;
 * - the npm (bundler) build: the static import closure of `dist/index.js`
 *   and of `dist/register.js` (gzip-9 summed per file, as a bundler pulls
 *   them in eagerly), and the one-file tooling bundle `dist/index.browser.js`;
 * - the published declarations: total raw bytes of `dist/**\/*.d.ts`
 *   (catches a type that explodes when inlined, as LayerSourceField once did).
 *
 * Each budget is the recorded size plus the allowance: the larger of
 * `allowance.pct` percent and `allowance.minBytes` (small chunks move by a
 * few hundred bytes on any edit; big ones by a percentage). Raising a budget
 * means editing a recorded number — a visible diff in review. A file more
 * than `tightenBelowPct` percent under its record passes with a printed
 * "tighten" hint.
 *
 * Measured with Node's zlib at level 9 (not GNU gzip, which
 * bundle-size.test.ts prefers): ~30 files, no process per file, and the
 * same tool on every machine. Brotli-11 is reported, never gated, with
 * SIZE_BUDGETS_BROTLI=1 (it takes seconds). SIZE_BUDGETS_RECORD=1 rewrites
 * the recorded numbers from the current build, for a deliberate re-baseline.
 *
 * Skips when `dist/` is absent outside CI, as bundle-size.test.ts does.
 */

import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { execFileSync } from "node:child_process";

const PKG_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(PKG_ROOT, "dist");
const BUDGETS_FILE = join(PKG_ROOT, "size-budgets.json");

interface Budgets {
  $comment?: string;
  /** false while the ADR-002 split is open: over-budget is reported, not failed (ml-0vdf.21 re-enables). */
  enforce?: boolean;
  enforceNote?: string;
  recordedAt: string;
  measuredWith: string;
  allowance: { pct: number; minBytes: number };
  tightenBelowPct: number;
  /** `chunks/<name>.js` → gzip-9 bytes. */
  chunks: Record<string, number>;
  /** npm/tooling build: closure or file label → gzip-9 bytes. */
  tooling: Record<string, number>;
  /** Raw bytes of every `.d.ts` under dist/. */
  dts: { total: number };
}

const budgets = JSON.parse(readFileSync(BUDGETS_FILE, "utf8")) as Budgets;

/** Enforce unless the file says report-only (the ADR-002 split, 2027-01-02). */
const ENFORCE = budgets.enforce !== false;

/** Fail on `over` when enforcing; otherwise print it and pass. Bookkeeping checks (unbudgeted or stale chunks) always fail. */
function assertNoneOver(over: string[], message: string): void {
  if (ENFORCE) {
    expect(over, message).toEqual([]);
    return;
  }
  if (over.length > 0) console.warn(`[size-budgets] OVER BUDGET, reported not enforced (ADR-002 split, ml-0vdf.21): ${message}`);
}

const built = existsSync(join(DIST, "chunks")) && existsSync(join(DIST, "index.js")) && existsSync(join(DIST, "index.d.ts"));

if (process.env.CI && !built) {
  throw new Error("dist/ missing under CI — the build step must run before tests");
}

const gzip9 = (file: string) => gzipSync(readFileSync(join(DIST, file)), { level: 9 }).length;
const brotli11 = (file: string) => {
  const bytes = readFileSync(join(DIST, file));
  return brotliCompressSync(bytes, {
    params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length },
  }).length;
};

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

/** What each budgeted item measures, from the current build. */
function measure(): { chunks: Record<string, number>; tooling: Record<string, number>; dts: number; files: Record<string, string[]> } {
  const chunks = Object.fromEntries(
    readdirSync(join(DIST, "chunks"))
      .filter((f) => f.endsWith(".js"))
      .sort()
      .map((f) => [`chunks/${f}`, gzip9(`chunks/${f}`)])
  );
  const files: Record<string, string[]> = {
    "npm: index.js + static imports": staticClosure("index.js"),
    "npm: register.js + static imports": staticClosure("register.js"),
    "index.browser.js": ["index.browser.js"],
  };
  const tooling = Object.fromEntries(
    Object.entries(files).map(([label, fs]) => [label, fs.reduce((sum, f) => sum + gzip9(f), 0)])
  );
  const dts = walk(DIST)
    .filter((f) => f.endsWith(".d.ts"))
    .reduce((sum, f) => sum + statSync(f).size, 0);
  return { chunks, tooling, dts, files };
}

const budgetFor = (recorded: number) =>
  recorded + Math.max(Math.ceil((recorded * budgets.allowance.pct) / 100), budgets.allowance.minBytes);

const sign = (n: number) => (n >= 0 ? `+${n}` : String(n));

/** One line for the log; a tighten hint when well under the record. */
function report(label: string, actual: number, recorded: number, unit: string, brotli?: number): void {
  const budget = budgetFor(recorded);
  const br = brotli === undefined ? "" : `, brotli-11 ${brotli}`;
  console.log(
    `[size-budgets] ${label}: ${actual} ${unit}${br} (recorded ${recorded}, ${sign(actual - recorded)}; budget ${budget}, ${budget - actual} to spare)`
  );
  if (actual < recorded * (1 - budgets.tightenBelowPct / 100)) {
    console.log(
      `[size-budgets] TIGHTEN: ${label} is ${actual}, more than ${budgets.tightenBelowPct}% under its record of ${recorded}; ` +
        `lower it in size-budgets.json (or re-record: SIZE_BUDGETS_RECORD=1) so the headroom isn't spent unseen.`
    );
  }
}

const RECORD = process.env.SIZE_BUDGETS_RECORD === "1";
const BROTLI = process.env.SIZE_BUDGETS_BROTLI === "1";

describe.skipIf(!built)("size budgets (size-budgets.json, ml-7qa.1)", () => {
  // Measured once; each test reads it.
  const now = built ? measure() : { chunks: {}, tooling: {}, dts: 0, files: {} };

  if (RECORD) {
    it("records the current build's sizes (SIZE_BUDGETS_RECORD=1)", () => {
      let sha = budgets.recordedAt;
      try {
        sha = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: PKG_ROOT, encoding: "utf8" }).trim();
      } catch {
        // not a git checkout: keep the old stamp
      }
      const next: Budgets = { ...budgets, recordedAt: sha, chunks: now.chunks, tooling: now.tooling, dts: { total: now.dts } };
      writeFileSync(BUDGETS_FILE, `${JSON.stringify(next, null, 2)}\n`);
      console.log(`[size-budgets] recorded ${Object.keys(now.chunks).length} chunks, the tooling sizes and the .d.ts total at ${sha}`);
    });
    return;
  }

  it("every chunk in dist/chunks/ has a budget, and every budget a chunk", () => {
    const unbudgeted = Object.keys(now.chunks).filter((c) => !(c in budgets.chunks));
    const stale = Object.keys(budgets.chunks).filter((c) => !(c in now.chunks));
    expect(
      unbudgeted,
      `New chunk(s) without a size budget: ${unbudgeted.map((c) => `${c} (${now.chunks[c]} bytes gzip-9)`).join(", ")}. ` +
        `Add each to "chunks" in packages/core/size-budgets.json with its gzip-9 size as printed.`
    ).toEqual([]);
    expect(stale, `Budgets for chunks the build no longer emits: ${stale.join(", ")}. Remove them from size-budgets.json.`).toEqual([]);
  });

  it("each lazy chunk stays within its gzip-9 budget", () => {
    const over: string[] = [];
    for (const [chunk, actual] of Object.entries(now.chunks)) {
      const recorded = budgets.chunks[chunk];
      if (recorded === undefined) continue; // reported by the test above
      report(chunk, actual, recorded, "bytes gzip-9", BROTLI ? brotli11(chunk) : undefined);
      if (actual > budgetFor(recorded)) over.push(`${chunk}: ${actual} > ${budgetFor(recorded)} (recorded ${recorded}, ${sign(actual - recorded)})`);
    }
    assertNoneOver(
      over,
      `Chunk(s) over budget. Move the addition out of the chunk, or raise its recorded size in size-budgets.json (reviewed):\n  ${over.join("\n  ")}`
    );
  });

  it("the npm build's entry closures and the tooling bundle stay within their gzip-9 budgets", () => {
    expect(Object.keys(budgets.tooling).sort()).toEqual(Object.keys(now.tooling).sort());
    const over: string[] = [];
    for (const [label, actual] of Object.entries(now.tooling)) {
      const recorded = budgets.tooling[label]!;
      const brotli = BROTLI ? now.files[label]!.reduce((sum, f) => sum + brotli11(f), 0) : undefined;
      report(`${label} (${now.files[label]!.length} files)`, actual, recorded, "bytes gzip-9", brotli);
      if (actual > budgetFor(recorded)) over.push(`${label}: ${actual} > ${budgetFor(recorded)} (recorded ${recorded}, ${sign(actual - recorded)})`);
    }
    assertNoneOver(
      over,
      `Over budget: a static import pulled more into the bundler build (look in dist/shared/), or raise the recorded size in size-budgets.json (reviewed):\n  ${over.join("\n  ")}`
    );
  });

  it("the published .d.ts files stay within their total-size budget", () => {
    report("dist/**/*.d.ts total", now.dts, budgets.dts.total, "bytes raw");
    assertNoneOver(
      now.dts > budgetFor(budgets.dts.total) ? [`.d.ts total ${now.dts} > ${budgetFor(budgets.dts.total)}`] : [],
      `The declarations total ${now.dts} bytes, over the budget of ${budgetFor(budgets.dts.total)} (recorded ${budgets.dts.total}). ` +
        `A type is likely being inlined where it used to be referenced (a z.infer of a big schema, a re-exported union): find the .d.ts that grew, ` +
        `or raise the record in size-budgets.json (reviewed).`
    );
  });
});

describe("size-budgets.json", () => {
  it("is well formed", () => {
    expect(budgets.recordedAt).toMatch(/^[0-9a-f]{7,40}$/);
    expect(budgets.allowance.pct).toBeGreaterThan(0);
    expect(budgets.allowance.minBytes).toBeGreaterThan(0);
    expect(budgets.tightenBelowPct).toBeGreaterThan(budgets.allowance.pct);
    for (const n of [...Object.values(budgets.chunks), ...Object.values(budgets.tooling), budgets.dts.total]) {
      expect(Number.isInteger(n) && n > 0, String(n)).toBe(true);
    }
    // The CDN entry has its own gate (size-baseline.json, bundle-size.test.ts): one source of truth for it.
    expect(Object.keys(budgets.chunks).every((c) => c.startsWith("chunks/"))).toBe(true);
  });
});
