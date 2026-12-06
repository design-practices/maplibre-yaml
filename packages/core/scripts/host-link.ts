/**
 * @file The host link: core-code chunks run on the CDN entry's own modules (ml-7qa.5 U0, ml-7qa.8)
 * @module @maplibre-yaml/core/scripts/host-link
 *
 * @description
 * The CDN build makes every on-demand chunk a self-contained file, so a
 * chunk that value-imports a core module would carry a second copy of it:
 * a second `MLMap` class, a second decoder cache. Format chunks avoid that
 * with hand-written hosts (renderer/cloud-host.ts). A **core-code chunk**
 * (`CORE_LOADERS` in src/formats/decoders.ts) keeps ordinary imports
 * instead, and these two esbuild plugins link it to the entry at build time:
 *
 * - **Chunk build** (`chunkPlugin`): every import that resolves to a module
 *   the CDN entry already bundles ("entry-owned") becomes a virtual module
 *   that reads the names the chunk uses from
 *   `globalThis[Symbol.for("maplibre-yaml/core@<version>")]["<module>"]`.
 *   Chunk-only modules are bundled into the chunk as usual. When the key is
 *   missing (a `chunks/` folder from another version next to this entry),
 *   the chunk throws an error named `HOST_LINK_ERROR` as it evaluates, and
 *   the seam reports the "copy the whole dist/" notice (`foreignChunk`).
 * - **Entry build** (`entryPlugin`): the entry (`src/register.ts`) gets one
 *   more import, last, of a generated registry module that imports exactly
 *   those names from those modules and publishes them under the key — at
 *   startup, before any chunk can be requested. Named imports, not
 *   `import * as`, so the entry's tree-shaking is unchanged.
 *
 * The values are the entry's own (the same functions, classes and objects),
 * so `instanceof` and module state are shared. They are read once, after the
 * entry has evaluated: an export the chunk uses must not be a `let`/`var`
 * binding the module reassigns later, and the build refuses one.
 *
 * What the chunks use is measured, not declared: an analysis pass bundles
 * the entry (its module set) and then the chunks with every entry-owned
 * import left external, and reads the names each external import kept after
 * tree-shaking. Both builds share that one analysis.
 *
 * The npm build does not use this: esbuild's code splitting already shares
 * modules between `dist/register.js` and `dist/formats/<name>.js`.
 */

import { readFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { HOST_LINK_ERROR, hostLinkKey } from "../src/formats/host-link";

/** The slice of esbuild's plugin API used here (esbuild is tsup's dependency, not core's, so no types). */
interface ResolveArgs {
  path: string;
  importer: string;
  kind: string;
  resolveDir: string;
  namespace: string;
  pluginData?: unknown;
}
interface ResolveResult {
  path: string;
  namespace: string;
  external: boolean;
  errors: unknown[];
}
interface PluginBuild {
  esbuild: { build(options: Record<string, unknown>): Promise<{ metafile?: { inputs: Record<string, unknown> }; outputFiles?: { path: string; text: string }[] }> };
  initialOptions: { absWorkingDir?: string };
  resolve(path: string, options: Record<string, unknown>): Promise<ResolveResult>;
  onResolve(o: { filter: RegExp; namespace?: string }, cb: (args: ResolveArgs) => unknown): void;
  onLoad(o: { filter: RegExp; namespace?: string }, cb: (args: { path: string; pluginData?: unknown }) => unknown): void;
}
export interface EsbuildPlugin {
  name: string;
  setup(build: PluginBuild): void | Promise<void>;
}

export interface HostLinkOptions {
  /** The package root (`packages/core`), absolute. Registry keys are relative to it. */
  root: string;
  /** The package version: the registry key carries it. */
  version: string;
  /** The CDN entry's source file, absolute. */
  entry: string;
  /** The core-code chunks: name → source file, absolute. */
  chunks: Record<string, string>;
  /** Plugins that change what an import resolves to in the real builds (the seam, aliases' stand-ins). */
  resolvePlugins: EsbuildPlugin[];
  /** The real builds' `alias` and `external`. */
  alias?: Record<string, string>;
  external?: string[];
}

/** What the analysis found. */
export interface HostLinkPlan {
  /** The registry's `Symbol.for` key. */
  key: string;
  /** Every module the entry bundles (absolute paths). */
  entryOwned: Set<string>;
  /** Entry-owned module → the names the chunks import from it (`default` for a default import). */
  linked: Map<string, Set<string>>;
}

const NS = "ml-host-link";
const REGISTRY = `${NS}:registry`;
const ACCESSOR = `${NS}:host`;
const EXTERNAL = "ml-host-link-probe:";

/** The registry key of a module: `components/ml-map` for src/, `npm:<package path>` for a dependency. */
export function moduleKey(root: string, file: string): string {
  const nm = file.lastIndexOf(`${sep}node_modules${sep}`);
  if (nm >= 0) return `npm:${file.slice(nm + 14).split(sep).join("/")}`;
  return relative(resolve(root, "src"), file).split(sep).join("/").replace(/\.[cm]?[jt]sx?$/, "");
}

/** Names imported from `spec` in esbuild's unminified ESM output (`import a, { b, c as d } from "spec"`). */
function importsOf(code: string, onModule: (file: string, names: string[], star: boolean) => void): void {
  const prefix = EXTERNAL.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  for (const m of code.matchAll(new RegExp(`import\\s*([^;"']*?)\\s*from\\s*"${prefix}([^"]+)"`, "g"))) {
    const clause = m[1]!;
    const names: string[] = [];
    const star = /\*\s*as\s/.test(clause);
    const braces = /\{([^}]*)\}/.exec(clause);
    const head = clause.replace(/\{[^}]*\}/, "").replace(/\*\s*as\s+[\w$]+/, "").replace(/,/g, " ").trim();
    if (head) names.push("default");
    for (const part of braces?.[1]?.split(",") ?? []) {
      const name = part.trim().split(/\s+as\s+/)[0]!.trim();
      if (name) names.push(name);
    }
    onModule(m[2]!, names, star);
  }
  for (const m of code.matchAll(new RegExp(`import\\s*"${prefix}([^"]+)"`, "g"))) onModule(m[1]!, [], false);
}

/**
 * The two plugins and the analysis they share (run once, on first use).
 */
export function createHostLink(options: HostLinkOptions): {
  plan(build: PluginBuild): Promise<HostLinkPlan>;
  entryPlugin: EsbuildPlugin;
  chunkPlugin: EsbuildPlugin;
} {
  const key = hostLinkKey(options.version);
  let pending: Promise<HostLinkPlan> | undefined;

  const common = (cwd: string) => ({
    absWorkingDir: cwd,
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    outdir: resolve(cwd, ".host-link-analysis"),
    logLevel: "silent",
    alias: options.alias,
    external: options.external,
  });

  async function analyse(build: PluginBuild): Promise<HostLinkPlan> {
    const cwd = build.initialOptions.absWorkingDir ?? process.cwd();
    const entryOwned = new Set<string>();
    const linked = new Map<string, Set<string>>();
    if (Object.keys(options.chunks).length === 0) return { key, entryOwned, linked };
    // 1. The entry's modules, as the real entry build resolves them (the seam's chunks stay out).
    const entry = await build.esbuild.build({
      ...common(cwd),
      entryPoints: [options.entry],
      metafile: true,
      plugins: options.resolvePlugins,
    });
    for (const input of Object.keys(entry.metafile!.inputs)) {
      if (/^[\w-]+:/.test(input)) continue; // a plugin's virtual module
      entryOwned.add(resolve(cwd, input));
    }
    // 2. The chunks, every entry-owned import external: what survives tree-shaking is what they use.
    const probe: EsbuildPlugin = {
      name: "maplibre-yaml-host-link-probe",
      setup(b) {
        b.onResolve({ filter: /.*/ }, async (args) => {
          if (args.pluginData === NS || args.namespace !== "file") return undefined;
          const r = await b.resolve(args.path, { kind: args.kind, importer: args.importer, resolveDir: args.resolveDir, pluginData: NS });
          if (r.errors.length > 0 || r.external || r.namespace !== "file" || !entryOwned.has(r.path)) return undefined;
          return { path: `${EXTERNAL}${r.path}`, external: true };
        });
      },
    };
    const chunks = await build.esbuild.build({
      ...common(cwd),
      entryPoints: options.chunks,
      plugins: [probe, ...options.resolvePlugins],
    });
    for (const out of chunks.outputFiles ?? []) {
      if (!out.path.endsWith(".js")) continue;
      importsOf(out.text, (file, names, star) => {
        if (star) {
          throw new Error(
            `host-link: a core-code chunk imports ${relative(cwd, file)} as a namespace (import * as). ` +
              "Import the names it uses instead, so the entry publishes only those."
          );
        }
        const set = linked.get(file) ?? new Set<string>();
        for (const n of names) set.add(n);
        linked.set(file, set);
      });
    }
    // 3. Values are read once: a binding the module reassigns would go stale in the chunk.
    for (const [file, names] of linked) {
      const source = readFileSync(file, "utf8");
      for (const name of names) {
        if (new RegExp(`export\\s+(?:let|var)\\s+(?:[^;=]*[\\s,{])?${name.replace(/\$/g, "\\$")}\\b`).test(source)) {
          throw new Error(
            `host-link: a core-code chunk uses \`${name}\` from ${relative(cwd, file)}, a let/var export: ` +
              "the chunk would keep the value it had at startup. Export a function that reads it."
          );
        }
      }
    }
    return { key, entryOwned, linked };
  }

  const plan = (build: PluginBuild) => (pending ??= analyse(build));

  /** The CDN entry build: register.ts also imports the registry, last. */
  const entryPlugin: EsbuildPlugin = {
    name: "maplibre-yaml-host-link-entry",
    setup(build) {
      const entryFile = resolve(options.entry);
      const escaped = entryFile.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
      build.onLoad({ filter: new RegExp(`^${escaped}$`) }, async (args) => {
        const { linked } = await plan(build);
        if (linked.size === 0) return undefined;
        // Appended: every module it names is already imported above, so the
        // entry's evaluation order is unchanged; it runs before register.ts's body.
        return { contents: `${readFileSync(args.path, "utf8")}\nimport "${REGISTRY}";\n`, loader: "ts", resolveDir: dirname(args.path) };
      });
      build.onResolve({ filter: new RegExp(`^${REGISTRY}$`) }, () => ({ path: "registry", namespace: NS }));
      build.onLoad({ filter: /^registry$/, namespace: NS }, async () => {
        const { linked } = await plan(build);
        const imports: string[] = [];
        const entries: string[] = [];
        let n = 0;
        for (const [file, names] of [...linked].sort(([a], [b]) => a.localeCompare(b))) {
          const pairs = [...names].sort().map((name) => [name, `$${n++}`] as const);
          imports.push(`import { ${pairs.map(([name, local]) => `${name} as ${local}`).join(", ")} } from ${JSON.stringify(file)};`);
          entries.push(`${JSON.stringify(moduleKey(options.root, file))}: { ${pairs.map(([name, local]) => `${JSON.stringify(name)}: ${local}`).join(", ")} }`);
        }
        const contents =
          `${imports.join("\n")}\n` +
          `const key = Symbol.for(${JSON.stringify(key)});\n` +
          // The first copy of this version on a page wins, as customElements.define does.
          `if (!globalThis[key]) globalThis[key] = { ${entries.join(", ")} };\n`;
        return { contents, loader: "js", resolveDir: options.root };
      });
    },
  };

  /** A core-code chunk's build: entry-owned imports read the registry. */
  const chunkPlugin: EsbuildPlugin = {
    name: "maplibre-yaml-host-link-chunk",
    setup(build) {
      build.onResolve({ filter: new RegExp(`^${ACCESSOR}$`) }, () => ({ path: "host", namespace: NS }));
      build.onResolve({ filter: /.*/ }, async (args) => {
        if (args.pluginData === NS || args.namespace !== "file") return undefined;
        const { entryOwned } = await plan(build);
        const r = await build.resolve(args.path, { kind: args.kind, importer: args.importer, resolveDir: args.resolveDir, pluginData: NS });
        if (r.errors.length > 0 || r.external || r.namespace !== "file" || !entryOwned.has(r.path)) return undefined;
        // Named by its key (no machine path in the source map), the file in pluginData.
        return { path: `module:${moduleKey(options.root, r.path)}`, namespace: NS, pluginData: r.path };
      });
      build.onLoad({ filter: /.*/, namespace: NS }, async (args) => {
        if (args.path === "host") {
          const contents =
            `const registry = globalThis[Symbol.for(${JSON.stringify(key)})];\n` +
            "export function host(module) {\n" +
            "  const found = registry && registry[module];\n" +
            "  if (found) return found;\n" +
            `  const error = new Error(${JSON.stringify(`This chunk is from maplibre-yaml ${options.version}, and the page's maplibre-yaml is another version (no `)} + module + ")");\n` +
            `  error.name = ${JSON.stringify(HOST_LINK_ERROR)};\n` +
            "  throw error;\n" +
            "}\n";
          return { contents, loader: "js" };
        }
        const { linked } = await plan(build);
        const file = args.pluginData as string;
        const names = linked.get(file);
        if (!names) {
          throw new Error(`host-link: ${relative(options.root, file)} is imported by a core-code chunk, but the analysis did not see it`);
        }
        const id = moduleKey(options.root, file);
        const lines = [`import { host } from "${ACCESSOR}";`, `const m = host(${JSON.stringify(id)});`];
        let n = 0;
        for (const name of [...names].sort()) {
          const local = `$${n++}`;
          lines.push(`const ${local} = m[${JSON.stringify(name)}];`, `export { ${local} as ${name} };`);
        }
        return { contents: `${lines.join("\n")}\n`, loader: "js", resolveDir: options.root };
      });
    },
  };

  return { plan, entryPlugin, chunkPlugin };
}
