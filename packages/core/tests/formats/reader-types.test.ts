/**
 * @file The reader contract's type-level checks (formats/reader.ts; ml-0vdf.9 U1)
 *
 * @description
 * Runs a real `tsc` over `tests/fixtures/reader-types/contract.ts`, whose
 * `expectTypeOf` lines pin the contract: the Transport's ranged reads are
 * the public `AsyncBuffer` and the CLI's buffers satisfy it without a cast;
 * the runtime code list equals the `FormatFailureCode` union; every type
 * the formats side also declares is the same type; a `reader` registration
 * fits the slot. Core's tsconfig excludes `tests/`, so a bare `expectTypeOf`
 * in a test would never be checked; this is the enforcement, as
 * framework-types.test.ts does for the built declarations.
 *
 * The fixture imports the CLI's `file-buffer.ts`, which imports
 * `@maplibre-yaml/core` through the workspace link, so it needs core's
 * `dist/index.d.ts`. Skips when `dist/` is absent (a source checkout
 * without a build), as the other dist-reading tests do; presubmit builds
 * first, so it enforces there and in CI.
 */

import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PKG_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const FIXTURE = join(PKG_ROOT, "tests", "fixtures", "reader-types");
const DIST = join(PKG_ROOT, "dist", "index.d.ts");

if (process.env.CI && !existsSync(DIST)) {
  throw new Error("dist/index.d.ts missing under CI — the build step must run before tests");
}

/**
 * `tsc -p` over the fixture: an empty string when it compiles, else its
 * diagnostics. Only the success branch may answer "": a child that died
 * without writing to stdout (killed, a crashed bin) still reports, so the
 * test cannot go green on a `tsc` that never type-checked anything.
 */
function tsc(): string {
  const bin = createRequire(join(PKG_ROOT, "package.json")).resolve("typescript/bin/tsc");
  try {
    execFileSync(process.execPath, [bin, "-p", join(FIXTURE, "tsconfig.json"), "--pretty", "false"], {
      cwd: PKG_ROOT,
      encoding: "utf8",
    });
    return "";
  } catch (error) {
    const e = error as { status?: number | null; signal?: string | null; stdout?: string; stderr?: string };
    const out = `${e.stdout ?? ""}${e.stderr ?? ""}`.trim();
    return out || `tsc exited (${e.status ?? e.signal ?? "unknown"}) with no output: ${String(error)}`;
  }
}

describe("the reader contract (formats/reader.ts)", () => {
  it.skipIf(!existsSync(DIST))(
    "AsyncBuffer is the public shape the CLI's buffers satisfy uncast; the code list is the union; the copied declarations are equal",
    () => {
      expect(tsc()).toBe("");
    },
    60_000
  );
});
