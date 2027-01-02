/**
 * @file The reader contract's failure codes are the ones the wording already distinguishes (RFC §4b; ml-0vdf.9 U1)
 *
 * @description
 * `FORMAT_FAILURE_CODES` (formats/reader.ts) is the `FormatFailureCode`
 * union as a value. The type test pins it to the union; this test pins
 * both to the wording: every code that `describeFormatFailure` or a
 * reader's `describeFailure` (formats/wording/*) branches on is in the
 * list, and every code in the list is branched on somewhere — except
 * `read`, the catch-all the entry's last sentence words. So the contract
 * invents no code and drops none.
 *
 * The first direction the compiler also enforces (a `case` label that is
 * no `FormatFailureCode` is a type error on the discriminant); the second
 * is this test's own. The branches are found with the TypeScript AST, not
 * a regex: a `case` inside `switch (failure.code)` (or `f.code`), and a
 * string compared to `.code` with `===` or `!==`. The `blocker` switch in
 * wording/large-data.ts and the other `code` fields in the tree (HTTP
 * statuses, worker messages) are not codes and are not picked up. A
 * wording that branched some other way (a lookup table, `.includes`, a
 * prefix test) would not be seen either, and would fail the second
 * direction loudly rather than pass it; the synthetic-source test below
 * says exactly which shapes the walker reads.
 */

import { beforeAll, describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { FORMAT_FAILURE_CODES, READER_NOTE_CODES } from "../../src/formats/reader";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "formats");

/** The notes' wording (reader U5): its `switch (note.code)` branches on note codes, not failure codes. */
const NOTES = join(SRC, "wording", "notes.ts");

/** The failure wording sources: the entry's own and every reader's (the notes' apart). */
function wordingFiles(): string[] {
  const dir = join(SRC, "wording");
  return [
    join(SRC, "describe-failure.ts"),
    ...readdirSync(dir)
      .filter((f) => f.endsWith(".ts"))
      .map((f) => join(dir, f))
      .filter((f) => f !== NOTES),
  ];
}

/** Whether `node` is `<something>.code`. */
function isCodeAccess(node: ts.Node): boolean {
  return ts.isPropertyAccessExpression(node) && node.name.text === "code";
}

/** Every string literal `text` branches on as a failure code: `case` labels under `switch (x.code)`, and `x.code === "…"` / `!==`. */
function codesBranchedOn(text: string, fileName = "wording.ts"): Set<string> {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
  const codes = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isSwitchStatement(node) && isCodeAccess(node.expression)) {
      for (const clause of node.caseBlock.clauses) {
        if (ts.isCaseClause(clause) && ts.isStringLiteral(clause.expression)) codes.add(clause.expression.text);
      }
    } else if (
      ts.isBinaryExpression(node) &&
      (node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
        node.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken)
    ) {
      const [a, b] = [node.left, node.right];
      if (isCodeAccess(a) && ts.isStringLiteral(b)) codes.add(b.text);
      else if (isCodeAccess(b) && ts.isStringLiteral(a)) codes.add(a.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return codes;
}

describe("the walker", () => {
  it("reads `switch (x.code)` cases and `x.code ===` / `!==` literals, either operand order", () => {
    const seen = codesBranchedOn(`
      switch (failure.code) { case "no-range": case "http": return a; default: return b; }
      if (f.code === "crs") return c;
      if ("chunk" !== failure.code) return d;
    `);
    expect([...seen].sort()).toEqual(["chunk", "crs", "http", "no-range"]);
  });

  it("does not read other fields, other comparisons, or other ways of branching on a code", () => {
    const seen = codesBranchedOn(`
      switch (failure.blocker) { case "no-bbox": return a; }
      if (error.status === 404) return b;
      if (failure.code.startsWith("stac-")) return c;
      if (["too-large", "no-index"].includes(failure.code)) return d;
      const table = { compressed: e };
    `);
    expect(seen.size).toBe(0);
  });
});

describe("FORMAT_FAILURE_CODES and the wording agree", () => {
  // Parsed once the block runs (not at collection, so a filtered run skips it).
  let byFile: Map<string, Set<string>>;
  let branched: Set<string>;
  beforeAll(() => {
    byFile = new Map(wordingFiles().map((f) => [f, codesBranchedOn(readFileSync(f, "utf8"), f)] as const));
    branched = new Set([...byFile.values()].flatMap((s) => [...s]));
  });

  it("finds the branches in the real wording (the walker is live on the tree)", () => {
    const withBranches = [...byFile].filter(([, s]) => s.size > 0).map(([f]) => f.slice(SRC.length + 1));
    expect(withBranches).toEqual(
      expect.arrayContaining(["describe-failure.ts", "wording/reader.ts", "wording/stac.ts", "wording/grid.ts", "wording/cog.ts", "wording/large-data.ts"])
    );
    // The `blocker` switch's values are not codes.
    expect(branched.has("no-bbox")).toBe(false);
    expect(branched.has("no-size")).toBe(false);
  });

  it("every code the wording branches on is in the list", () => {
    const list: ReadonlySet<string> = new Set(FORMAT_FAILURE_CODES);
    const missing = [...branched].filter((c) => !list.has(c)).sort();
    expect(missing).toEqual([]);
  });

  it("every code in the list is branched on, except `read`, the catch-all", () => {
    const unworded = FORMAT_FAILURE_CODES.filter((c) => c !== "read" && !branched.has(c));
    expect(unworded).toEqual([]);
  });

  it("lists each code once", () => {
    expect(new Set(FORMAT_FAILURE_CODES).size).toBe(FORMAT_FAILURE_CODES.length);
  });
});

describe("READER_NOTE_CODES and the notes' wording agree (reader U5)", () => {
  let branched: Set<string>;
  beforeAll(() => {
    branched = codesBranchedOn(readFileSync(NOTES, "utf8"), NOTES);
  });

  it("every note code the wording branches on is in the list, and every listed code is worded", () => {
    expect([...branched].sort()).toEqual([...READER_NOTE_CODES].sort());
  });

  it("lists each code once", () => {
    expect(new Set(READER_NOTE_CODES).size).toBe(READER_NOTE_CODES.length);
  });
});
