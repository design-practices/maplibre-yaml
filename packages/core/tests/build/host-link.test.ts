// @vitest-environment node
// (esbuild's API refuses jsdom's TextEncoder.)
/**
 * @file The host link (ml-7qa.5 U0, ml-7qa.8): core-code chunks run on the entry's own modules
 *
 * @description
 * scripts/host-link.ts's two plugins, run with esbuild (tsup's own copy, as
 * strip-describe.test.ts does) on a fixture (tests/fixtures/host-link): an
 * entry that owns `shared.ts` and reaches `chunk.ts` by `import()`, the chunk
 * importing `shared.ts` and a module of its own. Both outputs are then
 * imported in Node, in page order (entry first), which proves:
 *
 * - **No second copy.** The chunk carries none of `shared.ts`'s code, and all
 *   of its own module's.
 * - **One module instance.** A class from the chunk is the entry's class
 *   (`instanceof`), module state is shared, and a default import works.
 * - **The version handshake.** The registry key names the version; a chunk
 *   built for another version throws the host-link error as it loads, and
 *   the seam turns that into the "copy the whole dist/" notice
 *   (`foreignChunk`).
 * - **The guard.** A chunk that reads a `let` export the module reassigns is
 *   refused at build time (it would keep a stale copy).
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createRequire } from "node:module";
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createHostLink, type EsbuildPlugin } from "../../scripts/host-link";
import { HOST_LINK_ERROR, hostLinkKey } from "../../src/formats/host-link";
import { chunkFailure, foreignChunk } from "../../src/formats/decoders";

const PKG_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const FIXTURE = join(PKG_ROOT, "tests/fixtures/host-link");

interface Esbuild {
  build(options: Record<string, unknown>): Promise<unknown>;
}
const esbuild = createRequire(join(realpathSync(join(PKG_ROOT, "node_modules/tsup")), "package.json"))("esbuild") as Esbuild;

/** The fixture's seam: the entry's `import("./chunk")` is the chunk file next to it, as the CDN build's is. */
const seam: EsbuildPlugin = {
  name: "fixture-seam",
  setup(build) {
    build.onResolve({ filter: /^\.\/chunk$/ }, (args) =>
      args.kind === "dynamic-import" ? { path: "./chunk.js", external: true } : undefined
    );
  },
};

/** Build the fixture's entry and the given chunks into `dir` with a host link for `version`. */
async function buildFixture(dir: string, version: string, chunks: Record<string, string>, entry = true): Promise<void> {
  const link = createHostLink({
    root: PKG_ROOT,
    version,
    entry: join(FIXTURE, "entry.ts"),
    chunks,
    resolvePlugins: [seam],
  });
  const common = { absWorkingDir: PKG_ROOT, bundle: true, format: "esm", platform: "neutral", outdir: dir, logLevel: "silent" };
  if (entry) await esbuild.build({ ...common, entryPoints: { entry: join(FIXTURE, "entry.ts") }, plugins: [link.entryPlugin, seam] });
  await esbuild.build({ ...common, entryPoints: chunks, plugins: [link.chunkPlugin, seam] });
}

const registryKey = (version: string) => Symbol.for(hostLinkKey(version));

describe("the host link (fixture build)", () => {
  let dir = "";
  let foreign = "";

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "ml-host-link-"));
    foreign = mkdtempSync(join(tmpdir(), "ml-host-link-foreign-"));
    await buildFixture(dir, "1.2.3", { chunk: join(FIXTURE, "chunk.ts") });
    // The same chunk, built by another version: next to an entry of 1.2.3.
    await buildFixture(foreign, "9.9.9", { chunk: join(FIXTURE, "chunk.ts") }, false);
    // And by another build of the same version (it links a different set of names).
    await buildFixture(join(foreign, "other-build"), "1.2.3", { chunk: join(FIXTURE, "chunk-let-free.ts") }, false);
  }, 60_000);

  afterAll(() => {
    delete (globalThis as Record<symbol, unknown>)[registryKey("1.2.3")];
    for (const d of [dir, foreign]) if (d) rmSync(d, { recursive: true, force: true });
  });

  it("the chunk carries its own module's code and none of the entry-owned module's", () => {
    const chunk = readFileSync(join(dir, "chunk.js"), "utf8");
    expect(chunk).toContain("host-link fixture: chunk-only code");
    expect(chunk).not.toContain("host-link fixture: shared module code");
    // It reads the registry under the versioned key; the entry publishes it there.
    expect(chunk).toContain(JSON.stringify(hostLinkKey("1.2.3")));
    expect(readFileSync(join(dir, "entry.js"), "utf8")).toContain(JSON.stringify(hostLinkKey("1.2.3")));
    expect(hostLinkKey("1.2.3")).toBe("maplibre-yaml/core@1.2.3");
  });

  it("entry and chunk share one module instance: instanceof, state, and the default export", async () => {
    const entry = (await import(/* @vite-ignore */ pathToFileURL(join(dir, "entry.js")).href)) as {
      Thing: new () => unknown;
      bump: () => number;
      loadChunk: () => Promise<{ make: () => unknown; tick: () => number; viaDefault: () => string; own: string }>;
    };
    // The entry published its registry as it loaded, before any chunk was asked for.
    expect((globalThis as Record<symbol, unknown>)[registryKey("1.2.3")]).toBeTruthy();
    const chunk = await entry.loadChunk();
    expect(chunk.make()).toBeInstanceOf(entry.Thing);
    expect(entry.bump()).toBe(1);
    expect(chunk.tick()).toBe(2);
    expect(entry.bump()).toBe(3);
    expect(chunk.viaDefault()).toBe("default export");
    expect(chunk.own).toBe("host-link fixture: chunk-only code");
  });

  it("a chunk from another version throws the host-link error as it loads; the seam says to copy the whole dist/", async () => {
    // An entry of 1.2.3 is on the page (the test above loaded it); the chunk is 9.9.9's.
    expect((globalThis as Record<symbol, unknown>)[registryKey("1.2.3")]).toBeTruthy();
    const error = await import(/* @vite-ignore */ pathToFileURL(join(foreign, "chunk.js")).href).then(
      () => null,
      (e: unknown) => e as Error
    );
    expect(error?.name).toBe(HOST_LINK_ERROR);
    const notice = chunkFailure("story" as never, error);
    expect(notice.message).toBe(foreignChunk("story" as never).message);
    expect(notice.message).toContain("copy the whole");
    // Same version, another build: its registry layout differs, and the chunk says so the same way.
    const otherBuild = await import(/* @vite-ignore */ pathToFileURL(join(foreign, "other-build", "chunk.js")).href).then(
      () => null,
      (e: unknown) => e as Error
    );
    expect(otherBuild?.name).toBe(HOST_LINK_ERROR);
    // Any other download failure stays the plain chunk error, naming the file.
    const offline = chunkFailure("story" as never, new TypeError("Failed to fetch dynamically imported module"), "https://x.test/chunks/story.js");
    expect(offline.message).not.toBe(foreignChunk("story" as never).message);
    expect(offline.url).toBe("https://x.test/chunks/story.js");
  });

  it.each([
    ["an `export let`", "chunk-let.ts", "reassigned"],
    ["`let x; export { x }`", "chunk-let-local.ts", "hidden"],
    ["a let renamed through a barrel's re-export", "chunk-let-barrel.ts", "viaBarrel"],
    ["a let through a barrel's `export *`", "chunk-let-star.ts", "hidden"],
  ])("refuses a chunk that reads %s (it would keep the value it had at startup)", async (_what, file, name) => {
    const out = mkdtempSync(join(tmpdir(), "ml-host-link-let-"));
    try {
      await expect(buildFixture(out, "1.2.3", { chunk: join(FIXTURE, file) })).rejects.toThrow(new RegExp(`\`${name}\`.*let\\/var export`));
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });

  it("refuses a chunk that imports the entry module itself (its names are published only after its imports run)", async () => {
    const out = mkdtempSync(join(tmpdir(), "ml-host-link-entry-"));
    try {
      await expect(buildFixture(out, "1.2.3", { chunk: join(FIXTURE, "chunk-entry.ts") })).rejects.toThrow(/imports the entry/);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });

  it("two builds of one version that differ inside a linked function don't mix (review: the fingerprint covers the source)", async () => {
    const copies = ["a", "b"].map((n) => {
      const dir = mkdtempSync(join(tmpdir(), `ml-host-link-src-${n}-`));
      cpSync(FIXTURE, join(dir, "src"), { recursive: true });
      return dir;
    });
    // Build b changes what bump() does, not its name or place.
    const shared = join(copies[1]!, "src/shared.ts");
    writeFileSync(shared, readFileSync(shared, "utf8").replace("return ++count;", "return (count += 2);"));
    const outs = copies.map((dir) => join(dir, "out"));
    try {
      for (const [i, dir] of copies.entries()) {
        const link = createHostLink({ root: dir, version: "3.3.3", entry: join(dir, "src/entry.ts"), chunks: { chunk: join(dir, "src/chunk.ts") }, resolvePlugins: [seam] });
        const common = { absWorkingDir: dir, bundle: true, format: "esm", platform: "neutral", outdir: outs[i], logLevel: "silent" };
        await esbuild.build({ ...common, entryPoints: { entry: join(dir, "src/entry.ts") }, plugins: [link.entryPlugin, seam] });
        await esbuild.build({ ...common, entryPoints: { chunk: join(dir, "src/chunk.ts") }, plugins: [link.chunkPlugin, seam] });
      }
      expect(readFileSync(join(outs[0]!, "chunk.js"), "utf8")).not.toBe(readFileSync(join(outs[1]!, "chunk.js"), "utf8"));
      await import(/* @vite-ignore */ pathToFileURL(join(outs[0]!, "entry.js")).href);
      const error = await import(/* @vite-ignore */ pathToFileURL(join(outs[1]!, "chunk.js")).href).then(
        () => null,
        (e: unknown) => e as Error
      );
      expect(error?.name).toBe(HOST_LINK_ERROR);
      // Its own build's chunk links fine.
      const own = (await import(/* @vite-ignore */ pathToFileURL(join(outs[0]!, "chunk.js")).href)) as { tick: () => number };
      expect(own.tick()).toBe(1);
    } finally {
      delete (globalThis as Record<symbol, unknown>)[registryKey("3.3.3")];
      for (const d of copies) rmSync(d, { recursive: true, force: true });
    }
  });
});

describe("tsup.config.ts wires the host link into the CDN build only", () => {
  const config = readFileSync(resolve(PKG_ROOT, "tsup.config.ts"), "utf8");

  it("the entry build publishes, the core-code chunks build reads, the npm build has neither", () => {
    expect(config).toMatch(/kind === "entry" \? \[hostLink\.entryPlugin/);
    expect(config).toMatch(/kind === "core-chunks" \? \[hostLink\.chunkPlugin/);
    // The npm build (the first config) uses no host-link plugin.
    const npm = config.slice(config.indexOf("export default defineConfig(["), config.indexOf('browserBuild({ "register.browser"'));
    expect(npm).not.toContain("hostLink");
  });
});
