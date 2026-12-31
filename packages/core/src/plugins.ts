/**
 * @file The plugin slot: how optional packages plug into core
 * @module @maplibre-yaml/core
 *
 * @description
 * **Experimental** (0.13; RFC `docs/plans/2026-12-28-003-rfc-plugin-slot-and-reader.md` §3).
 * Core owns the `effect:` key and the `3d-tiles` layer but never imports
 * the packages that draw them. Each such package registers a *plugin* here
 * instead: one realm-global registry under
 * `globalThis[Symbol.for("@maplibre-yaml/plugins")]`, with a list of
 * registrations per *kind* (`"effects"`, `"tiles"`; more later) and the
 * listeners waiting for each kind.
 *
 * The slot lives on `globalThis` under a `Symbol.for` key rather than in a
 * module variable. Core ships several bundles (`index.js`, the browser
 * `register.browser.js`, `index.browser.js`), and a page can easily load
 * two; a module-level slot would then exist twice and a plugin registered
 * through one copy would be invisible to the `<ml-map>` built from the
 * other. A registry-symbol slot is one slot per realm, whatever the
 * bundling. A plugin writes the slot's shape directly (it imports nothing
 * from core at runtime); the shape below is the contract.
 *
 * Protocol rules (RFC §3b): each kind has an integer protocol. Core declares
 * the one it speaks per kind ({@link EFFECTS_PROTOCOL}, {@link TILES_PROTOCOL})
 * and refuses a registration outside the range it accepts with one console
 * error naming both packages and both numbers; validation and rendering then
 * proceed as if no plugin were present, which is today's fallback (a static
 * layer and one warning), never a broken map. Additive methods stay optional
 * on a kind's interface; a new required method is a new protocol number.
 *
 * One plugin per kind is the behaviour, a list is the shape (RFC §8.1): the
 * first registration of a kind is the one core uses, a second is kept in the
 * list and reported once, so a later protocol can allow several without
 * changing the slot. A plugin also declares the document versions it
 * understands (RFC §8.3); for a document outside that range core warns once
 * and treats the plugin as absent.
 *
 * `effects-host.ts` and `tiles-host.ts` are the kind-specific wrappers over
 * this slot. Each also reads the key its kind used before the slot existed
 * (`"@maplibre-yaml/effects-host"`, `"@maplibre-yaml/3d-tiles-host"`) as a
 * fallback for one minor, so an older plugin package still attaches.
 */

import type { ZodTypeAny } from "zod/v3";

/** The slot's realm-global key. Becomes the new brand's key at the rename (RFC §8.5). */
export const PLUGINS_KEY = "@maplibre-yaml/plugins";

const SLOT = Symbol.for(PLUGINS_KEY);

/** The package name core gives in slot messages. */
const CORE_NAME = "@maplibre-yaml/core";

/** The kinds of plugin core knows, open for the ones it does not yet. */
export type PluginKind = "effects" | "tiles" | (string & {});

/** The document `version:`s a plugin understands; `max` absent means every later one too. */
export interface DocumentVersions {
  min: number;
  max?: number;
}

/**
 * One registration in the slot. `@maplibre-yaml/effects` keeps a copy of this
 * declaration (it imports nothing from core); a test there diffs the two.
 *
 * @experimental
 */
export interface Registered<I = unknown> {
  kind: PluginKind;
  /** The kind's protocol this registration speaks (an integer). */
  protocol: number;
  /** The plugin's package name, for messages. */
  name: string;
  /** The plugin's package version, for messages. */
  version: string;
  documentVersions: DocumentVersions;
  impl: I;
  /** Param schemas by type name, for parse-time validation (optional, read by a later protocol). */
  paramSchemas?: Record<string, ZodTypeAny>;
  /** JSON Schema fragments by type name, for editors (optional, read by a later protocol). */
  jsonSchema?: Record<string, Record<string, unknown>>;
}

/** The `effects` protocol this core speaks: `impl` is an {@link EffectsHost} with `apiVersion: 1`. */
export const EFFECTS_PROTOCOL = 1;

/** The `tiles` protocol this core speaks: `impl` is a {@link TilesHost} with `apiVersion: 1`. */
export const TILES_PROTOCOL = 1;

/** The protocol range core accepts per kind. A kind not listed is stored at any protocol: core has no contract for it. */
const ACCEPTED: Record<string, { min: number; max: number }> = {
  effects: { min: 1, max: EFFECTS_PROTOCOL },
  tiles: { min: 1, max: TILES_PROTOCOL },
};

type Listener = (p: Registered) => void;

/** The registry object on `globalThis`; every core bundle on the page shares it. */
interface PluginSlot {
  /** The slot's own protocol: a newer core finding an older slot object upgrades it in place. */
  protocol: 1;
  kinds: Map<PluginKind, Registered[]>;
  listeners: Map<PluginKind, Set<Listener>>;
  /** Messages already printed, so each is said once per realm however many bundles read the slot. */
  warned: Set<string>;
}

function slot(): PluginSlot {
  const g = globalThis as unknown as Record<symbol, Partial<PluginSlot> | undefined>;
  let s = g[SLOT];
  if (!s) {
    s = { protocol: 1, kinds: new Map(), listeners: new Map(), warned: new Set() };
    g[SLOT] = s;
  } else {
    // Another bundle, or a plugin, made the object: add the fields this version knows.
    s.protocol ??= 1;
    s.kinds ??= new Map();
    s.listeners ??= new Map();
    s.warned ??= new Set();
  }
  return s as PluginSlot;
}

/** Say something once per realm. */
function once(key: string, say: () => void): void {
  const s = slot();
  if (s.warned.has(key)) return;
  s.warned.add(key);
  say();
}

const describe = (p: Registered) => `${p.name}@${p.version}`;

/**
 * Register a plugin. Called by the plugin package's `register` entry (or,
 * for a package that imports nothing from core, written to the slot
 * directly in this shape); pages never call it.
 *
 * Returns `false`, after one console error, when the protocol is outside
 * the range core accepts for the kind: the plugin is then absent, and the
 * document renders as it does without it. A registration whose `impl` is
 * already in the list refreshes its entry (idempotent); a second, different
 * plugin of a kind is kept in the list and reported once, and the first
 * stays in use.
 *
 * @experimental
 */
export function registerPlugin(entry: Registered): boolean {
  const s = slot();
  const range = ACCEPTED[entry.kind];
  if (range && (!Number.isInteger(entry.protocol) || entry.protocol < range.min || entry.protocol > range.max)) {
    once(`protocol:${entry.kind}:${entry.name}:${entry.protocol}`, () =>
      console.error(
        `[maplibre-yaml] ${describe(entry)} registered a "${entry.kind}" plugin at protocol ${entry.protocol}, ` +
          `but ${CORE_NAME} accepts ${range.min === range.max ? `protocol ${range.max}` : `protocols ${range.min} to ${range.max}`}. ` +
          `The plugin is not used: documents render as if it were not loaded. ` +
          `Update ${entry.protocol > range.max ? CORE_NAME : entry.name}.`
      )
    );
    return false;
  }
  const list = s.kinds.get(entry.kind) ?? [];
  const same = list.findIndex((r) => r.impl === entry.impl);
  if (same >= 0) {
    list[same] = entry;
    s.kinds.set(entry.kind, list);
    return true;
  }
  list.push(entry);
  s.kinds.set(entry.kind, list);
  if (list.length > 1) {
    const first = list[0]!;
    once(`second:${entry.kind}`, () =>
      console.warn(
        `[maplibre-yaml] a second "${entry.kind}" plugin registered (${describe(entry)}); ` +
          `${describe(first)} registered first and stays in use. Load one ${entry.kind} plugin per page.`
      )
    );
    return true;
  }
  const listeners = s.listeners.get(entry.kind);
  if (listeners) for (const listener of [...listeners]) listener(entry);
  return true;
}

/** The plugin core uses for `kind` (the first registered), if any. @experimental */
export function plugin<I = unknown>(kind: PluginKind): Registered<I> | undefined {
  return slot().kinds.get(kind)?.[0] as Registered<I> | undefined;
}

/** Every registration of `kind`, first registered first. @experimental */
export function plugins<I = unknown>(kind: PluginKind): Registered<I>[] {
  return [...(slot().kinds.get(kind) ?? [])] as Registered<I>[];
}

/**
 * The plugin core uses for `kind` when the document is `version:
 * documentVersion` (1 for a document that states none). A plugin whose
 * `documentVersions` exclude it is absent for that document, said once.
 *
 * @experimental
 */
export function pluginForDocument<I = unknown>(kind: PluginKind, documentVersion: number): Registered<I> | undefined {
  const p = plugin<I>(kind);
  if (!p) return undefined;
  const { min, max } = p.documentVersions;
  if (documentVersion < min || (max !== undefined && documentVersion > max)) {
    const range = max === undefined ? `${min} and later` : min === max ? `${min}` : `${min} to ${max}`;
    once(`document:${kind}:${p.name}:${documentVersion}`, () =>
      console.warn(
        `[maplibre-yaml] ${describe(p)} understands document version ${range}; ` +
          `this document is version ${documentVersion}, so the ${kind} plugin is not used for it.`
      )
    );
    return undefined;
  }
  return p;
}

/**
 * Call `listener` once a plugin of `kind` is registered (immediately when
 * one already is). Returns an unsubscribe function. A second registration
 * of the kind does not call it: the first plugin stays in use.
 *
 * @experimental
 */
export function onPlugin<I = unknown>(kind: PluginKind, listener: (p: Registered<I>) => void): () => void {
  const s = slot();
  const p = plugin<I>(kind);
  if (p) {
    listener(p);
    return () => {};
  }
  let set = s.listeners.get(kind);
  if (!set) {
    set = new Set();
    s.listeners.set(kind, set);
  }
  set.add(listener as Listener);
  return () => {
    set.delete(listener as Listener);
  };
}

/** Test seam: forget every registration, listener and printed message. @internal */
export function resetPluginsForTests(): void {
  const s = slot();
  s.kinds.clear();
  s.listeners.clear();
  s.warned.clear();
}

/*
 * The pre-slot keys (one-minor compatibility, 0.13). Before the slot, each
 * kind had a key of its own holding `{ host, listeners }`; a plugin package
 * from that time writes it and calls its listeners. The wrappers below
 * bridge such a key: a host found there, now or later, is adopted into the
 * slot when nothing of its kind is registered yet. The bridge goes in 0.14.
 */

/** The shape of a pre-slot key's value. */
interface LegacySlot<H> {
  host?: H;
  listeners: Set<(host: H) => void>;
  /** Set by the bridge, so one realm installs it once however many core bundles read the key. */
  bridged?: boolean;
}

function legacySlot<H>(key: string): LegacySlot<H> {
  const g = globalThis as unknown as Record<symbol, LegacySlot<H> | undefined>;
  const sym = Symbol.for(key);
  let s = g[sym];
  if (!s) {
    s = { listeners: new Set() };
    g[sym] = s;
  }
  return s;
}

/**
 * Read `legacyKey` as a fallback for `kind`: a host registered there (before
 * or after this call) becomes the kind's plugin when the slot has none.
 * Cheap and idempotent; the kind's wrappers call it on every read.
 *
 * @internal
 */
export function bridgeLegacySlot<H extends { readonly apiVersion: number }>(kind: PluginKind, legacyKey: string, name: string): void {
  const legacy = legacySlot<H>(legacyKey);
  const adopt = (host: H) => {
    if (plugin(kind)) return;
    registerPlugin({ kind, protocol: host.apiVersion, name, version: "(pre-0.13 slot)", documentVersions: { min: 1 }, impl: host });
  };
  if (!legacy.bridged) {
    legacy.bridged = true;
    legacy.listeners.add(adopt);
  }
  if (legacy.host) adopt(legacy.host);
}

/** Test seam: empty a pre-slot key and drop its bridge. @internal */
export function resetLegacySlotForTests(legacyKey: string): void {
  const legacy = legacySlot(legacyKey);
  legacy.host = undefined;
  legacy.listeners.clear();
  legacy.bridged = false;
}
