/**
 * @file Registration through core's plugin slot (RFC 2026-12-28-003 §3; ml-0vdf.6)
 *
 * @description
 * This package imports nothing from core at runtime, so it writes the slot's
 * shape itself (src/host.ts). Two things keep that honest: the copied
 * `Registered` declaration is diffed against core's here, and the install
 * is checked against the slot's behaviour (one entry per kind, listeners
 * woken, the pre-slot key still written for one minor).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { EFFECTS_PLUGIN_PROTOCOL, type RegisteredV1, type EffectsHostV1 } from "../src/host";

const PLUGINS = Symbol.for("@maplibre-yaml/plugins");
const LEGACY = Symbol.for("@maplibre-yaml/effects-host");

const coreSource = readFileSync(new URL("../../core/src/plugins.ts", import.meta.url), "utf8");
const ownSource = readFileSync(new URL("../src/host.ts", import.meta.url), "utf8");
/** The registration's version is package.json's (the build's define, ml-0vdf.12). */
const OWN_VERSION = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version;

/** The body of the `{ ... }` block that follows `head`, without comments, whitespace-normalised. */
function block(source: string, head: string): string {
  const start = source.indexOf(head);
  expect(start, `${head} in source`).toBeGreaterThanOrEqual(0);
  const open = source.indexOf("{", start);
  let depth = 0;
  let i = open;
  for (; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}" && --depth === 0) break;
  }
  return source
    .slice(open + 1, i)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

describe("the copied slot declarations match core's (plugins.ts)", () => {
  it("Registered", () => {
    expect(block(ownSource, "export interface RegisteredV1<I = unknown>")).toBe(block(coreSource, "export interface Registered<I = unknown>"));
  });

  it("DocumentVersions and PluginKind", () => {
    expect(block(ownSource, "interface DocumentVersions")).toBe(block(coreSource, "export interface DocumentVersions"));
    const kind = (s: string) => s.match(/type PluginKind = ([^;]+);/)?.[1]?.replace(/\s+/g, " ");
    expect(kind(ownSource)).toBeDefined();
    expect(kind(ownSource)).toBe(kind(coreSource));
  });

  it("the effects protocol", () => {
    expect(EFFECTS_PLUGIN_PROTOCOL).toBe(Number(coreSource.match(/export const EFFECTS_PROTOCOL = (\d+);/)![1]));
  });
});

describe("installEffectsHost registers through the slot", () => {
  type RawSlot = { protocol: 1; kinds: Map<string, RegisteredV1[]>; listeners: Map<string, Set<(p: RegisteredV1) => void>> };
  type Legacy = { host?: EffectsHostV1; listeners: Set<(h: EffectsHostV1) => void> };
  const g = globalThis as unknown as Record<symbol, unknown>;
  let warn: ReturnType<typeof vi.spyOn>;

  /** The module keeps the host it installed, so each test gets a fresh instance of it (as a fresh page would). */
  const fresh = async () => {
    vi.resetModules();
    return (await import("../src/host")).installEffectsHost;
  };

  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
    delete g[PLUGINS];
    delete g[LEGACY];
  });

  it("one 'effects' entry at protocol 1 with the document versions it understands, the kind's listeners woken; the pre-slot key is core's business, not written here", async () => {
    const installEffectsHost = await fresh();
    const fromCore = vi.fn();
    const fromOldCore = vi.fn();
    g[PLUGINS] = { protocol: 1, kinds: new Map(), listeners: new Map([["effects", new Set([fromCore])]]) };
    g[LEGACY] = { listeners: new Set([fromOldCore]) };
    const host = installEffectsHost();
    const slot = g[PLUGINS] as RawSlot;
    const entries = slot.kinds.get("effects")!;
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      kind: "effects",
      protocol: 1,
      name: "@maplibre-yaml/effects",
      documentVersions: { min: 1, max: 2 },
      impl: host,
    });
    expect(entries[0]!.version).toBe(OWN_VERSION);
    expect(fromCore).toHaveBeenCalledWith(entries[0]);
    expect((g[LEGACY] as Legacy).host).toBeUndefined();
    expect(fromOldCore).not.toHaveBeenCalled();
    expect(host.apiVersion).toBe(1);
    expect(warn).not.toHaveBeenCalled();
    // Installing again is a no-op (the module keeps the host it made).
    expect(installEffectsHost()).toBe(host);
    expect(slot.kinds.get("effects")).toHaveLength(1);
  });

  it("makes the slot object when the page has none yet, in the shape core upgrades in place", async () => {
    const installEffectsHost = await fresh();
    installEffectsHost();
    const slot = g[PLUGINS] as RawSlot;
    expect(slot.protocol).toBe(1);
    expect(slot.kinds).toBeInstanceOf(Map);
    expect(slot.listeners).toBeInstanceOf(Map);
    expect(slot.kinds.get("effects")).toHaveLength(1);
  });

  it("a second copy of the package finds the first's entry, uses its host and says so once", async () => {
    const first = (await fresh())();
    const second = (await fresh())();
    expect(second).toBe(first);
    expect((g[PLUGINS] as RawSlot).kinds.get("effects")).toHaveLength(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/another copy of @maplibre-yaml\/effects/);
  });
});
