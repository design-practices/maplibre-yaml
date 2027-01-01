/**
 * @file The CDN entry's size budget (live documents, R20)
 *
 * @description
 * The update engine ships as a lazy chunk (KTD10), so what the live
 * documents work adds to `dist/register.browser.js` — the validation gate,
 * the applied-document state, the queue, the runtime-host wrappers — is
 * bounded: gzip-9 of the entry must not exceed the recorded baseline plus
 * the declared allowance in `size-baseline.json`. The baseline was measured
 * at the plan commit with `gzip -9 -c | wc -c`, so this measures with the
 * same tool when it is on the PATH (Node's zlib at level 9 reads about
 * 1 KB larger than GNU gzip on this entry, a quarter of the allowance) and
 * falls back to zlib, saying so, where it is not.
 *
 * Skips when `dist/` is absent (a source checkout without a build), as
 * install-footprint.test.ts does; presubmit builds first, so it enforces.
 */

import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { execFileSync } from "node:child_process";

const PKG_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

interface Baseline {
  /** false while the ADR-002 split is open: over-budget is reported, not failed (ml-0vdf.21 re-enables). */
  enforce?: boolean;
  enforceNote?: string;
  file: string;
  baselineGzip: number;
  allowanceGzip: number;
  recordedAt: string;
  /**
   * A page with a story (ml-7qa.5 U1): the entry plus the story element's
   * chunk, each gzipped as served. Two files compress apart (and the chunk
   * reaches core through the registry), so a story page downloads about
   * 2 KB more than the one-file entry did; the budget holds it there.
   */
  storyPage: { files: string[]; budgetGzip: number; allowanceGzip?: number; note?: string };
}

const baseline = JSON.parse(readFileSync(join(PKG_ROOT, "size-baseline.json"), "utf8")) as Baseline;

/** Enforce unless the baseline says report-only (the ADR-002 split, 2027-01-02). */
const ENFORCE = baseline.enforce !== false;

/** Fail when enforcing; otherwise print the would-be failure and pass. */
function assertWithin(actual: number, budget: number, message: string): void {
  if (ENFORCE) {
    expect(actual, message).toBeLessThanOrEqual(budget);
    return;
  }
  if (actual > budget) console.warn(`[bundle-size] OVER BUDGET, reported not enforced (ADR-002 split, ml-0vdf.21): ${message}`);
}


/** gzip-9 size of `bytes`, by GNU gzip (the baseline's tool) when present, else Node's zlib. */
function gzip9(bytes: Buffer): { size: number; tool: string } {
  try {
    return { size: execFileSync("gzip", ["-9", "-c"], { input: bytes, maxBuffer: 64 * 1024 * 1024 }).length, tool: "gzip -9 -c" };
  } catch {
    return { size: gzipSync(bytes, { level: 9 }).length, tool: "node:zlib level 9 (gzip not on PATH)" };
  }
}
const entry = join(PKG_ROOT, baseline.file);
const built = existsSync(entry);

if (process.env.CI && !built) {
  throw new Error(`${baseline.file} missing under CI — the build step must run before tests`);
}

describe.skipIf(!built)(`${baseline.file} stays within its gzip budget`, () => {
  it(`gzip-9 size <= baseline (${baseline.baselineGzip}, at ${baseline.recordedAt}) + allowance (${baseline.allowanceGzip})`, () => {
    const { size: actual, tool } = gzip9(readFileSync(entry));
    const budget = baseline.baselineGzip + baseline.allowanceGzip;
    const delta = actual - baseline.baselineGzip;
    // Always printed, so the number lands in the test log for the PR body.
    console.log(
      `[bundle-size] ${baseline.file}: ${actual} bytes gzip-9 by ${tool} (budget ${budget}; ` +
        `${delta >= 0 ? "+" : ""}${delta} over the ${baseline.recordedAt} baseline, ${budget - actual} to spare)`
    );
    assertWithin(
      actual,
      budget,
      `${baseline.file} is ${actual} bytes gzip-9, over the budget of ${budget} ` +
        `(baseline ${baseline.baselineGzip} + allowance ${baseline.allowanceGzip}). Move the addition behind the ` +
        `on-demand chunk seam (formats/decoders.ts LOADERS), or have the maintainer approve a new baseline in size-baseline.json.`
    );
  });
});

describe.skipIf(!built)("a story page (the entry + chunks/story.js) stays within its budget (ml-7qa.5 U1)", () => {
  it(`gzip-9 of ${baseline.storyPage.files.join(" + ")} <= ${baseline.storyPage.budgetGzip} + allowance (${baseline.storyPage.allowanceGzip ?? 0})`, () => {
    // The story page is re-recorded at the measured value like the entry and carries the same
    // allowance, so one merge of main that adds entry bytes does not turn every PR red (2027-01-01).
    const storyBudget = baseline.storyPage.budgetGzip + (baseline.storyPage.allowanceGzip ?? 0);
    const sizes = baseline.storyPage.files.map((f) => gzip9(readFileSync(join(PKG_ROOT, f))).size);
    const total = sizes.reduce((a, b) => a + b, 0);
    console.log(`[bundle-size] story page: ${sizes.join(" + ")} = ${total} bytes gzip-9 (recorded ${baseline.storyPage.budgetGzip}, budget ${storyBudget})`);
    assertWithin(
      total,
      storyBudget,
      `A story page downloads ${total} bytes gzip-9 of maplibre-yaml (${sizes.join(" + ")}), over its budget of ` +
        `${storyBudget} (recorded ${baseline.storyPage.budgetGzip} + allowance) in size-baseline.json. Keep story-only code in chunks/story.js and core code in the entry.`
    );
  });
});

describe("size-baseline.json", () => {
  it("names the CDN entry and a positive allowance", () => {
    expect(baseline.file).toBe("dist/register.browser.js");
    expect(baseline.baselineGzip).toBeGreaterThan(0);
    expect(baseline.allowanceGzip).toBeGreaterThan(0);
    expect(baseline.recordedAt).toMatch(/^[0-9a-f]{7,40}$/);
    expect(baseline.storyPage.files).toEqual(["dist/register.browser.js", "dist/chunks/story.js"]);
    expect(baseline.storyPage.budgetGzip).toBeGreaterThan(baseline.baselineGzip);
    // A story page never weighs more than a plain page plus the whole chunk allowance's worth of story.
    expect(baseline.storyPage.budgetGzip).toBeLessThan(baseline.baselineGzip + baseline.allowanceGzip + 20_000);
  });
});
