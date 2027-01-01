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
 * The branches are found with the TypeScript AST, not a regex: a `case`
 * inside `switch (failure.code)` (or `f.code`), and a string compared to
 * `.code` with `===` or `!==`. The `blocker` switch in wording/large-data.ts
 * and the other `code` fields in the tree (HTTP statuses, worker messages)
 * are not codes and are not picked up.
 */

import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { FORMAT_FAILURE_CODES } from "../../src/formats/reader";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "formats");

/** The wording sources: the entry's own and every reader's. */
function wordingFiles(): string[] {
  const dir = join(SRC, "wording");
  return [join(SRC, "describe-failure.ts"), ...readdirSync(dir).filter((f) => f.endsWith(".ts")).map((f) => join(dir, f))];
}

/** Whether `node` is `<something>.code`. */
function isCodeAccess(node: ts.Node): boolean {
  return ts.isPropertyAccessExpression(node) && node.name.text === "code";
}

/** Every string literal a file's wording branches on as a failure code. */
function codesBranchedOn(file: string): Set<string> {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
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

describe("FORMAT_FAILURE_CODES and the wording agree", () => {
  const byFile = new Map(wordingFiles().map((f) => [f, codesBranchedOn(f)] as const));
  const branched = new Set([...byFile.values()].flatMap((s) => [...s]));

  it("finds the branches (the walker is live)", () => {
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
