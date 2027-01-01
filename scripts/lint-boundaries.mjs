#!/usr/bin/env node
/**
 * Count the ADR-002 boundary warnings in packages/core/src (bead ml-0vdf.4).
 *
 *   pnpm lint:boundaries            # per-crossing table and the total
 *   pnpm lint:boundaries --list     # every warning, file:line
 *   pnpm lint:boundaries --json     # machine-readable
 *
 * Runs only the `adr-002/boundaries` rule, with a syntax-only TypeScript
 * parse (no type information), so it finishes in seconds. The rule is the
 * same object `pnpm lint` runs in warn mode (eslint.config.mjs), so the two
 * agree. Exits 0 in every case: the count is the knot list, not a gate, until
 * the rule goes to error mode (companion §7 step 7).
 */
import { ESLint } from "eslint";
import tseslint from "typescript-eslint";
import { resolve, relative } from "node:path";
import plugin from "./lib/eslint-plugin-adr-002.mjs";
import { CORE_SRC } from "./lib/adr-002-package-map.mjs";

const root = resolve(import.meta.dirname, "..");
const list = process.argv.includes("--list");
const json = process.argv.includes("--json");

const eslint = new ESLint({
  cwd: root,
  overrideConfigFile: true,
  overrideConfig: [
    { ignores: ["**/dist/**", "**/node_modules/**", "**/*.d.ts"] },
    {
      files: [`${CORE_SRC}/**/*.ts`],
      languageOptions: { parser: tseslint.parser, sourceType: "module" },
      plugins: { "adr-002": plugin },
      rules: { "adr-002/boundaries": "warn" },
    },
  ],
});

const results = await eslint.lintFiles([CORE_SRC]);
const warnings = [];
for (const r of results) {
  for (const m of r.messages) {
    if (m.ruleId !== "adr-002/boundaries") continue;
    const match = /a (\w+) file imports the (\w+) file `([^`]+)`( \((\w+)\))?/.exec(m.message);
    if (!match && /has no destination/.test(m.message)) {
      const file = relative(root, r.filePath).split("\\").join("/");
      warnings.push({ file, line: m.line, from: "unmapped", to: "(no rule)", target: file, kind: "static" });
      continue;
    }
    warnings.push({
      file: relative(root, r.filePath).split("\\").join("/"),
      line: m.line,
      from: match?.[1] ?? "?",
      to: match?.[2] ?? "?",
      target: match?.[3] ?? "?",
      kind: match?.[5] ?? "static",
    });
  }
}

if (json) {
  console.log(JSON.stringify({ total: warnings.length, warnings }, null, 2));
  process.exit(0);
}

const groups = {};
for (const w of warnings) {
  const key = `${w.from} → ${w.to}`;
  (groups[key] ??= { static: 0, type: 0, dynamic: 0 })[w.kind]++;
}
console.log("| Crossing | static | type-only | dynamic |\n|---|---|---|---|");
for (const [key, g] of Object.entries(groups).sort((a, b) => (b[1].static + b[1].type + b[1].dynamic) - (a[1].static + a[1].type + a[1].dynamic))) {
  console.log(`| ${key} | ${g.static} | ${g.type} | ${g.dynamic} |`);
}
if (list) {
  console.log("");
  for (const w of warnings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)) {
    console.log(`${w.file}:${w.line}  ${w.from} → ${w.to}  ${w.target}${w.kind === "static" ? "" : ` (${w.kind})`}`);
  }
}
console.log(`\nADR-002 boundary warnings: ${warnings.length}`);
