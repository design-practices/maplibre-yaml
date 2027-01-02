/**
 * Build each internal ADR-002 entry alone (bead ml-0vdf.23): "can it build
 * without the other packages?"
 *
 *   pnpm --filter @maplibre-yaml/core build:entries
 *
 * One tsup config per entry (`entries/document.ts`, `document/style.ts`,
 * `runtime.ts`, `formats.ts`), to `node_modules/.cache/adr-002-entries/`:
 * scratch output, not published, not the published build, not in any size
 * record. In each build every core file outside the entry's package is
 * external (the package map, scripts/lib/adr-002-package-map.mjs, decides),
 * as are `maplibre-gl`, every npm dependency and every dynamic `import()`, so
 * the size line is the entry's own eager code, minified, gzip -9.
 *
 * A foreign file stays in the output as an `import … from "adr-002:<pkg>/<file>"`
 * only if a value (not a type) still crosses after tree shaking. Those lines
 * are the value-level knots: a runtime build importing document files is the
 * allowed direction and is counted apart; anything else is a knot that
 * scripts/adr-002-entry-graphs.mjs (types included) already lists.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build, type Options } from "tsup";
// @ts-expect-error: a plain .mjs module shared with the boundary lint; no declarations.
import { destOf, resolveImport, sideOf } from "../../../scripts/lib/adr-002-package-map.mjs";
import { workerSourcePlugin } from "./worker-source";

const CORE = resolve(import.meta.dirname, "..");
const SRC = resolve(CORE, "src");
const OUT = resolve(CORE, "node_modules/.cache/adr-002-entries");

type Pkg = "D" | "R" | "F";
interface Entry {
  name: string;
  file: string;
  /** Whether a src-relative file is built into this entry. */
  owns: (rel: string) => boolean;
  /** Packages this entry may import from (their files stay external). */
  depends: Pkg[];
}

const ENTRIES: Entry[] = [
  { name: "document", file: "entries/document.ts", owns: (r) => destOf(r) === "D", depends: [] },
  { name: "style", file: "entries/document/style.ts", owns: (r) => destOf(r) === "D" && sideOf(r) !== "B", depends: [] },
  { name: "runtime", file: "entries/runtime.ts", owns: (r) => destOf(r) === "R", depends: ["D"] },
  { name: "formats", file: "entries/formats.ts", owns: (r) => destOf(r) === "F", depends: [] },
];

/** The esbuild plugin that leaves every file outside the entry's package external. */
function packageExternal(entry: Entry) {
  return {
    name: "adr-002-package-external",
    setup(b: {
      onResolve: (
        o: { filter: RegExp },
        cb: (args: { path: string; importer: string; kind: string }) => { path: string; external: true } | undefined
      ) => void;
    }) {
      // Every dynamic import(): a chunk loaded on demand is not the entry's eager code.
      b.onResolve({ filter: /.*/ }, (args) => (args.kind === "dynamic-import" ? { path: args.path, external: true } : undefined));
      b.onResolve({ filter: /^\./ }, (args) => {
        const target = resolveImport(args.importer, args.path);
        if (!target) return undefined;
        const rel = relative(SRC, target).split("\\").join("/");
        if (rel.startsWith("..") || entry.owns(rel)) return undefined;
        const d = destOf(rel);
        const tag = d === "D" && sideOf(rel) === "B" ? "D-runtime-block" : d;
        return { path: `adr-002:${tag}/${rel}`, external: true };
      });
    },
  };
}

function config(entry: Entry): Options {
  return {
    entry: { [entry.name]: resolve(CORE, entry.file) },
    outDir: OUT,
    format: ["esm"],
    platform: "browser",
    target: "es2022",
    dts: false,
    clean: false,
    sourcemap: false,
    splitting: false,
    treeshake: true,
    minify: true,
    silent: true,
    // Bare specifiers: maplibre-gl and every npm dependency stay external.
    external: [/^[^./]/],
    esbuildPlugins: [packageExternal(entry) as never, workerSourcePlugin as never],
    esbuildOptions(options) {
      options.define = { ...(options.define ?? {}), __MAPLIBRE_YAML_NPM__: "true" };
    },
  };
}

/** gzip -9 as the size tests measure: GNU gzip when present, else zlib level 9. */
function gzip9(bytes: Buffer): number {
  try {
    return execFileSync("gzip", ["-9", "-c"], { input: bytes, maxBuffer: 64 * 1024 * 1024 }).length;
  } catch {
    return gzipSync(bytes, { level: 9 }).length;
  }
}

const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;

for (const entry of ENTRIES) await build(config(entry));

console.log("ADR-002 entries, built alone (scratch output, not published):");
for (const entry of ENTRIES) {
  const bytes = readFileSync(resolve(OUT, `${entry.name}.js`));
  const text = bytes.toString("utf8");
  const foreign = [...new Set([...text.matchAll(/["']adr-002:([\w-]+)\/([^"']+)["']/g)].map((m) => `${m[1]}/${m[2]}`))];
  // The tag's first letter is the package (`D-runtime-block` is a document file too).
  const allowed = foreign.filter((f) => entry.depends.includes(f[0] as Pkg));
  const knots = foreign.filter((f) => !allowed.includes(f));
  const packages = new Set([...text.matchAll(/from\s*["']([^"'./][^"']*)["']/g)].map((m) => m[1]!).filter((s) => !s.startsWith("adr-002:")));
  console.log(
    `  ${entry.name.padEnd(9)} ${String(bytes.length).padStart(8)} B min  ${String(gzip9(bytes)).padStart(7)} B gzip-9 (${kb(gzip9(bytes))})` +
      `  | npm imports ${packages.size}` +
      (entry.depends.length ? `  | ${allowed.length} ${entry.depends.join("/")} files (allowed)` : "") +
      `  | ${knots.length} value knots${knots.length ? `: ${knots.join(", ")}` : ""}`
  );
}
