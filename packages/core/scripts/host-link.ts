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
 *   that reads the names the chunk uses from the registry at
 *   `globalThis[Symbol.for("maplibre-yaml/core@<version>")]`. Chunk-only
 *   modules are bundled into the chunk as usual. When the key is missing (a
 *   `chunks/` folder from another version next to this entry), or holds the
 *   registry of another build of the same version, the chunk throws an error
 *   named `HOST_LINK_ERROR` as it evaluates, and the seam reports the "copy
 *   the whole dist/" notice (`foreignChunk`).
 * - **Entry build** (`entryPlugin`): the entry (`src/register.ts`) gets one
 *   more import, last, of a generated registry module that imports exactly
 *   those names from those modules and publishes them under the key — at
 *   startup, before any chunk can be requested. Named imports, not
 *   `import * as`, so the entry's tree-shaking is unchanged.
 *
 * The registry is `{ id, m }`: `m` holds the values by position (one array
 * per module, in the order of the plan's `layout`), which keeps it to a few
 * bytes per name in the entry, and `id` is a hash of that layout, which the
 * chunk checks before reading a position.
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

import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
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
  onStart(cb: () => void): void;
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
  /**
   * The registry's layout, in the order both sides use: each linked module
   * (by key) with its names, sorted. The registry holds the values by
   * position, so it stays a few bytes per name.
   */
  layout: { file: string; key: string; names: string[] }[];
  /** A hash of the layout: a chunk checks the registry it finds is the one it was built against. */
  fingerprint: string;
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

const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/** `source` without comments (a crude pass: enough for import/export statements). */
const withoutComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:\\])\/\/.*$/gm, "$1");

/** The file a relative specifier in `from` names (TS sources and JS files), or undefined for a package. */
function resolveSpec(from: string, spec: string): string | undefined {
  if (!spec.startsWith(".")) return undefined;
  const base = resolve(dirname(from), spec);
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, base.replace(/\.js$/, ".ts"), join(base, "index.ts"), join(base, "index.js")]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return undefined;
}

/** Whether `source` declares `local` with let or var (anywhere: conservative). */
const declaresMutable = (source: string, local: string) =>
  new RegExp(`(?:^|[\\s;(])(?:let|var)\\s+(?:[^;=]*[\\s,{])?${escapeRe(local)}\\b`, "m").test(source);

/**
 * Whether `name`, as `file` exports it, is a let/var binding: declared so
 * (`export let x`), exported by name (`let x; export { x }`, renamed or
 * not), or re-exported from a module where it is one (`export { x } from`,
 * `export *`, an import exported again). Followed through relative files only.
 */
export function isMutableExport(file: string, name: string, seen = new Set<string>()): boolean {
  if (seen.has(`${file}#${name}`)) return false;
  seen.add(`${file}#${name}`);
  const source = withoutComments(readFileSync(file, "utf8"));
  if (new RegExp(`export\\s+(?:let|var)\\s+(?:[^;=]*[\\s,{])?${escapeRe(name)}\\b`).test(source)) return true;
  for (const m of source.matchAll(/export\s*(?:type\s*)?\{([^}]*)\}\s*(?:from\s*["']([^"']+)["'])?/g)) {
    for (const part of m[1]!.split(",")) {
      const [local, exported = local] = part.trim().replace(/^type\s+/, "").split(/\s+as\s+/).map((x) => x.trim());
      if (!local || exported !== name) continue;
      if (m[2]) {
        const target = resolveSpec(file, m[2]);
        if (target && isMutableExport(target, local, seen)) return true;
        continue;
      }
      if (declaresMutable(source, local)) return true;
      // An import, exported again under this name.
      for (const imp of source.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/g)) {
        for (const ip of imp[1]!.split(",")) {
          const [imported, as = imported] = ip.trim().split(/\s+as\s+/).map((x) => x.trim());
          if (as !== local || !imported) continue;
          const target = resolveSpec(file, imp[2]!);
          if (target && isMutableExport(target, imported, seen)) return true;
        }
      }
    }
  }
  for (const m of source.matchAll(/export\s*\*\s*from\s*["']([^"']+)["']/g)) {
    const target = resolveSpec(file, m[1]!);
    if (target && isMutableExport(target, name, seen)) return true;
  }
  return false;
}

/**
 * The two plugins and the analysis they share (run once per build, on
 * first use; `tsup --watch` analyses again on each rebuild).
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
    if (Object.keys(options.chunks).length === 0) return finish(entryOwned, linked);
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
    // 3. The entry module itself is published only once its imports have run, after any chunk could need it.
    const entryFile = resolve(options.entry);
    if (linked.has(entryFile)) {
      throw new Error(
        `host-link: a core-code chunk imports the entry (${relative(cwd, entryFile)}) itself. ` +
          "Import what it needs from the module that defines it."
      );
    }
    // 4. Values are read once: a binding the module reassigns would go stale in the chunk.
    for (const [file, names] of linked) {
      for (const name of names) {
        if (name !== "default" && isMutableExport(file, name)) {
          throw new Error(
            `host-link: a core-code chunk uses \`${name}\` from ${relative(cwd, file)}, a let/var export: ` +
              "the chunk would keep the value it had at startup. Export a function that reads it."
          );
        }
      }
    }
    return finish(entryOwned, linked);
  }

  function finish(entryOwned: Set<string>, linked: Map<string, Set<string>>): HostLinkPlan {
    const layout = [...linked]
      .map(([file, names]) => ({ file, key: moduleKey(options.root, file), names: [...names].sort() }))
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    // The layout, and the linked modules' source: two builds of one version
    // that differ inside a linked function don't mix either.
    const hash = createHash("sha256").update(JSON.stringify([options.version, layout.map(({ key, names }) => [key, names])]));
    for (const { file } of layout) hash.update(readFileSync(file));
    const fingerprint = hash.digest("hex").slice(0, 12);
    return { key, entryOwned, linked, layout, fingerprint };
  }

  let settled = false;
  const plan = (build: PluginBuild) =>
    (pending ??= analyse(build).finally(() => {
      settled = true;
    }));
  /** A new build (a `tsup --watch` rebuild) analyses the sources again; concurrent builds share one analysis. */
  const fresh = () => {
    if (settled) {
      pending = undefined;
      settled = false;
    }
  };

  /** The CDN entry build: register.ts also imports the registry, last. */
  const entryPlugin: EsbuildPlugin = {
    name: "maplibre-yaml-host-link-entry",
    setup(build) {
      build.onStart(fresh);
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
        const { layout, fingerprint } = await plan(build);
        const imports: string[] = [];
        const modules: string[] = [];
        let n = 0;
        for (const { file, key: id, names } of layout) {
          const locals = names.map((name) => [name, `$${n++}`] as const);
          imports.push(
            `import { ${locals.map(([name, local]) => `${name} as ${local}`).join(", ")} } from ${JSON.stringify(file)}; // ${id}`
          );
          modules.push(`[${locals.map(([, local]) => local).join(", ")}]`);
        }
        const contents =
          `${imports.join("\n")}\n` +
          `const key = Symbol.for(${JSON.stringify(key)});\n` +
          // The first copy of this version on a page wins, as customElements.define does.
          `if (!globalThis[key]) globalThis[key] = { id: ${JSON.stringify(fingerprint)}, m: [${modules.join(", ")}] };\n`;
        return { contents, loader: "js", resolveDir: options.root };
      });
    },
  };

  /** A core-code chunk's build: entry-owned imports read the registry. */
  const chunkPlugin: EsbuildPlugin = {
    name: "maplibre-yaml-host-link-chunk",
    setup(build) {
      build.onStart(fresh);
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
        const { layout, fingerprint } = await plan(build);
        if (args.path === "host") {
          const contents =
            `const registry = globalThis[Symbol.for(${JSON.stringify(key)})];\n` +
            `if (!registry || registry.id !== ${JSON.stringify(fingerprint)}) {\n` +
            `  const error = new Error(${JSON.stringify(
              `This chunk is from maplibre-yaml ${options.version} (${fingerprint}), and the page's maplibre-yaml is another version or build`
            )});\n` +
            `  error.name = ${JSON.stringify(HOST_LINK_ERROR)};\n` +
            "  throw error;\n" +
            "}\n" +
            "export const modules = registry.m;\n";
          return { contents, loader: "js" };
        }
        const file = args.pluginData as string;
        const index = layout.findIndex((m) => m.file === file);
        if (index < 0) {
          throw new Error(`host-link: ${relative(options.root, file)} is imported by a core-code chunk, but the analysis did not see it`);
        }
        const lines = [`import { modules } from "${ACCESSOR}";`, `const m = modules[${index}]; // ${layout[index]!.key}`];
        layout[index]!.names.forEach((name, i) => {
          lines.push(`const $${i} = m[${i}];`, `export { $${i} as ${name} };`);
        });
        return { contents: `${lines.join("\n")}\n`, loader: "js", resolveDir: options.root };
      });
    },
  };

  return { plan, entryPlugin, chunkPlugin };
}
