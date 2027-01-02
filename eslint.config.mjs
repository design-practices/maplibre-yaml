// @ts-check
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import globals from "globals";
import adr002 from "./scripts/lib/eslint-plugin-adr-002.mjs";

export default tseslint.config(
  { ignores: ["**/dist/**", "**/node_modules/**", "**/*.d.ts"] },
  {
    linterOptions: { reportUnusedDisableDirectives: "error" },
  },
  {
    files: ["packages/*/src/**/*.ts"],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrors: "none",
          // `const { a, b, ...rest } = obj` is how this codebase strips keys
          // (e.g. layer-manager toMapLibreSourceSpec); tsc allows it too.
          ignoreRestSiblings: true,
        },
      ],
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/await-thenable": "error",
    },
  },
  {
    // ADR-002 package boundaries inside core, warn mode (bead ml-0vdf.4).
    // The rule table is scripts/lib/adr-002-package-map.mjs, shared with
    // docs/plans/assets/adr-002-import-graph.mjs; `pnpm lint:boundaries`
    // prints the count and fails when it rises above
    // scripts/boundaries-baseline.json (the ratchet; warn mode here keeps
    // the editor squiggles). Error mode comes once the knots are cut
    // (docs/plans/2026-12-28-002-package-map-and-upstream.md §7, step 7).
    files: ["packages/core/src/**/*.ts"],
    plugins: { "adr-002": adr002 },
    rules: { "adr-002/boundaries": "warn" },
  },
);
