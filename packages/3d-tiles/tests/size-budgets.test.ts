/**
 * @file Size budgets for what the 3D Tiles package ships (ml-3mwb.7.17 U4)
 *
 * @description
 * Mirrors the effects package's tests/size-budgets.test.ts, against
 * `size-budgets.json`:
 *
 * - the CDN build: the static import closures of `dist/index.browser.js`
 *   and `dist/register.browser.js` (gzip-9 summed per file, shared chunks
 *   counted in each), and the lazy scene, `dist/scene.browser.js`;
 * - the npm (bundler) build: the same three, unminified;
 * - the published declarations: total raw bytes of `dist/**\/*.d.ts`;
 * - and that no register or index closure imports three.js or
 *   3d-tiles-renderer statically: they load with the scene, on a map's
 *   first tileset, never on a page that only registers the package.
 *
 * The peers (three, 3d-tiles-renderer) are not counted: the page's import
 * map or bundle supplies them (the spike measured three's tree-shaken
 * floor at ~191 KB gzip and 3d-tiles-renderer's plugins at ~38 KB).
 *
 * Each budget is the recorded size plus the larger of `allowance.pct`
 * percent and `allowance.minBytes`; raising one is a visible diff in
 * size-budgets.json. SIZE_BUDGETS_RECORD=1 re-records from the build.
 * Skips when `dist/` is absent outside CI.
 */

import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, dirname, relative, resolve, sep } from "node:path";
import { gzipSync } from "node:zlib";
import { execFileSync } from "node:child_process";

const PKG_ROOT = join(__dirname, "..");
const DIST = join(PKG_ROOT, "dist");
const BUDGETS_FILE = join(PKG_ROOT, "size-budgets.json");

interface Budgets {
  $comment?: string;
  recordedAt: string;
  measuredWith: string;
  allowance: { pct: number; minBytes: number };
  tightenBelowPct: number;
  /** Entry closure label → gzip-9 bytes. */
  entries: Record<string, number>;
  /** Raw bytes of every `.d.ts` under dist/. */
  dts: { total: number };
}

const budgets = (existsSync(BUDGETS_FILE) ? JSON.parse(readFileSync(BUDGETS_FILE, "utf8")) : null) as Budgets | null;
const built = existsSync(join(DIST, "register.js")) && existsSync(join(DIST, "register.browser.js")) && existsSync(join(DIST, "index.d.ts"));

if (process.env.CI && !built) {
  throw new Error("dist/ missing under CI — the build step must run before tests");
}

const gzip9 = (file: string) => gzipSync(readFileSync(join(DIST, file)), { level: 9 }).length;

/** Static import specifiers (`import … from "x"`, `import "x"`, `export … from "x"`), minified or not. */
function staticImports(code: string): string[] {
  const found = new Set<string>();
  for (const m of code.matchAll(/(?:^|[;\n}])\s*import\s*(?:[\w$*{][^'"]*?from\s*)?['"]([^'"]+)['"]/g)) found.add(m[1]!);
  for (const m of code.matchAll(/(?:^|[;\n}])\s*export\s*(?:\*|\{[^}]*\})\s*from\s*['"]([^'"]+)['"]/g)) found.add(m[1]!);
  return [...found];
}

/** `entry` and every dist module it imports statically, transitively (dist-relative), and the bare specifiers they name. */
function staticClosure(entry: string): { files: string[]; bare: string[] } {
  const seen = new Set<string>();
  const bare = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const spec of staticImports(readFileSync(join(DIST, file), "utf8"))) {
      if (spec.startsWith(".")) queue.push(relative(DIST, resolve(DIST, dirname(file), spec)).split(sep).join("/"));
      else bare.add(spec);
    }
  }
  return { files: [...seen], bare: [...bare] };
}

const ENTRIES: Record<string, string> = {
  "cdn: index.browser.js + static imports": "index.browser.js",
  "cdn: register.browser.js + static imports": "register.browser.js",
  "cdn: scene.browser.js (lazy: three.js and 3d-tiles-renderer glue)": "scene.browser.js",
  "npm: index.js + static imports": "index.js",
  "npm: register.js + static imports": "register.js",
  "npm: scene.js (lazy)": "scene.js",
};

function measure() {
  const closures = Object.fromEntries(Object.entries(ENTRIES).map(([label, entry]) => [label, staticClosure(entry)]));
  const entries = Object.fromEntries(Object.keys(ENTRIES).map((l) => [l, closures[l]!.files.reduce((n, f) => n + gzip9(f), 0)]));
  const dts = readdirSync(DIST)
    .filter((f) => f.endsWith(".d.ts"))
    .reduce((n, f) => n + statSync(join(DIST, f)).size, 0);
  return { entries, dts, closures };
}

const budgetFor = (recorded: number) => recorded + Math.max(Math.ceil((recorded * budgets!.allowance.pct) / 100), budgets!.allowance.minBytes);
const sign = (n: number) => (n >= 0 ? `+${n}` : String(n));

function report(label: string, actual: number, recorded: number, unit: string): void {
  const budget = budgetFor(recorded);
  console.log(`[size-budgets] ${label}: ${actual} ${unit} (recorded ${recorded}, ${sign(actual - recorded)}; budget ${budget}, ${budget - actual} to spare)`);
  if (actual < recorded * (1 - budgets!.tightenBelowPct / 100)) {
    console.log(`[size-budgets] TIGHTEN: ${label} is ${actual}, more than ${budgets!.tightenBelowPct}% under its record of ${recorded}; lower it in size-budgets.json (or re-record: SIZE_BUDGETS_RECORD=1).`);
  }
}

const RECORD = process.env.SIZE_BUDGETS_RECORD === "1";

describe("size-budgets.json", () => {
  it("exists and is well formed", () => {
    expect(budgets, "packages/3d-tiles/size-budgets.json is missing").not.toBeNull();
    expect(budgets!.recordedAt).toMatch(/^[0-9a-f]{7,40}$/);
    expect(budgets!.tightenBelowPct).toBeGreaterThan(budgets!.allowance.pct);
    for (const n of [...Object.values(budgets!.entries), budgets!.dts.total]) expect(Number.isInteger(n) && n > 0, String(n)).toBe(true);
    expect(Object.keys(budgets!.entries).sort()).toEqual(Object.keys(ENTRIES).sort());
  });
});

describe.skipIf(!built || !budgets)("size budgets (size-budgets.json)", () => {
  const now = built && budgets ? measure() : { entries: {} as Record<string, number>, dts: 0, closures: {} as Record<string, { files: string[]; bare: string[] }> };

  if (RECORD) {
    it("records the current build's sizes (SIZE_BUDGETS_RECORD=1)", () => {
      let sha = budgets!.recordedAt;
      try {
        sha = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: PKG_ROOT, encoding: "utf8" }).trim();
      } catch {
        // not a git checkout: keep the old stamp
      }
      writeFileSync(BUDGETS_FILE, `${JSON.stringify({ ...budgets!, recordedAt: sha, entries: now.entries, dts: { total: now.dts } }, null, 2)}\n`);
    });
    return;
  }

  it("every entry and the lazy scene stay within their gzip-9 budgets", () => {
    const over: string[] = [];
    for (const [label, actual] of Object.entries(now.entries)) {
      const recorded = budgets!.entries[label]!;
      report(label, actual, recorded, "bytes gzip-9");
      if (actual > budgetFor(recorded)) over.push(`${label}: ${actual} > ${budgetFor(recorded)} (recorded ${recorded})`);
    }
    expect(over, `Over budget (raise the record in packages/3d-tiles/size-budgets.json, reviewed):\n  ${over.join("\n  ")}`).toEqual([]);
  });

  it("the declarations stay within their budget", () => {
    report("dist/*.d.ts", now.dts, budgets!.dts.total, "bytes raw");
    expect(now.dts).toBeLessThanOrEqual(budgetFor(budgets!.dts.total));
  });

  it("registering the package imports neither three.js nor 3d-tiles-renderer: only the scene does, on a map's first tileset", () => {
    for (const label of Object.keys(ENTRIES).filter((l) => !/scene/.test(l))) {
      expect(now.closures[label]!.bare, label).toEqual([]);
      expect(now.closures[label]!.files.some((f) => /^scene/.test(f)), label).toBe(false);
    }
    for (const label of Object.keys(ENTRIES).filter((l) => /scene/.test(l))) {
      expect(now.closures[label]!.bare, label).toEqual(expect.arrayContaining(["three", "3d-tiles-renderer", "3d-tiles-renderer/plugins"]));
      // The peers stay bare: nothing of three or 3d-tiles-renderer is bundled in.
      expect(now.closures[label]!.files.every((f) => readFileSync(join(DIST, f), "utf8").length < 40_000), label).toBe(true);
    }
  });
});
