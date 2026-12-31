/**
 * A local ESLint plugin with one rule, `adr-002/boundaries`: the dependency
 * rules of ADR-002 (docs/plans/2026-12-28-001-adr-002-package-split-and-naming.md)
 * applied to `packages/core/src` before any package exists (bead ml-0vdf.4).
 *
 * The rule reads the same table as the import-graph report
 * (scripts/lib/adr-002-package-map.mjs), so the lint and the report agree
 * by construction. It is a local rule rather than `eslint-plugin-boundaries`
 * because that plugin matches files by glob and would need a second,
 * hand-kept copy of the regex table; a local rule needs no dependency and
 * no translation.
 *
 * Warn mode first (the warning list is the knot list); error mode once the
 * knots are cut (companion §3 seam 4, §7 step 7).
 */
import { relative, resolve, sep } from "node:path";
import {
  CORE_SRC,
  IMPORT_NODE_TYPES,
  NAMES,
  destOf,
  allowedEdge,
  classifyImportNode,
  resolveImport,
} from "./adr-002-package-map.mjs";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const SRC_ROOT = resolve(REPO_ROOT, CORE_SRC);

function srcRelative(absolute) {
  const rel = relative(SRC_ROOT, absolute);
  if (!rel || rel.startsWith("..") || rel.includes(":")) return null;
  return rel.split(sep).join("/");
}

const boundaries = {
  meta: {
    type: "problem",
    docs: {
      description:
        "ADR-002 package boundaries inside packages/core/src: document imports nothing from runtime or formats; formats imports nothing from document or runtime; runtime imports document, and formats only through a dynamic import()",
    },
    schema: [],
    messages: {
      unmapped:
        "ADR-002: `{{file}}` has no destination in scripts/lib/adr-002-package-map.mjs (document, runtime or formats), so its imports are not checked. Add a file or directory rule.",
      knot:
        "ADR-002: a {{from}} file imports the {{to}} file `{{target}}`{{kind}}. See docs/plans/2026-12-28-002-package-map-and-upstream.md §2 and the baseline in 2026-12-28-004-import-graph-baseline.md.",
    },
  },
  create(context) {
    const file = context.filename ?? context.getFilename();
    const rel = srcRelative(file);
    if (!rel) return {};
    const from = destOf(rel);

    function check(node) {
      const classified = classifyImportNode(node);
      if (!classified) return;
      const { spec, kind } = classified;
      const target = resolveImport(file, spec);
      if (!target) return;
      const trel = srcRelative(target);
      if (!trel) return;
      const to = destOf(trel);
      if (allowedEdge(from, to, kind)) return;
      context.report({
        node,
        messageId: "knot",
        data: {
          from: NAMES[from] ?? from,
          to: NAMES[to] ?? to,
          target: trel,
          kind: kind === "static" ? "" : ` (${kind})`,
        },
      });
    }

    const visitors = Object.fromEntries(IMPORT_NODE_TYPES.map((type) => [type, check]));
    // A file no rule maps is reported once, so a new top-level file cannot slip past the
    // check (brand.ts, plugins.ts and plugin-messages.ts did, 2026-12-31; ml-0vdf.19).
    if (from === "?") {
      visitors.Program = (node) =>
        context.report({ node, loc: { line: 1, column: 0 }, messageId: "unmapped", data: { file: rel } });
    }
    return visitors;
  },
};

const plugin = {
  meta: { name: "eslint-plugin-adr-002", version: "0.1.0" },
  rules: { boundaries },
};

export default plugin;
