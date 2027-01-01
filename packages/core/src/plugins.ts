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
 * registrations per *kind* (`"effects"`, `"tiles"`, `"reader"`; more later)
 * and the listeners waiting for each kind.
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
 * the one it speaks per kind ({@link EFFECTS_PROTOCOL}, {@link TILES_PROTOCOL},
 * {@link READER_PROTOCOL})
 * and refuses a registration outside the range it accepts with one console
 * error naming both packages and both numbers; validation and rendering then
 * proceed as if no plugin were present, which is today's fallback (a static
 * layer and one warning), never a broken map. Additive methods stay optional
 * on a kind's interface; a new required method is a new protocol number.
 *
 * One plugin per kind is the behaviour, a list is the shape (RFC §8.1): the
 * first registration of a kind is the one core uses, a second is kept in the
 * list and reported once. A plugin also declares the document versions it
 * understands (RFC §8.3); for a document outside that range core warns once
 * and treats the plugin as absent.
 *
 * `effects-host.ts` and `tiles-host.ts` are the kind-shaped wrappers. For
 * one minor, {@link plugin} also reads the key each kind used before the
 * slot (`"@maplibre-yaml/effects-host"`, `"@maplibre-yaml/3d-tiles-host"`,
 * holding `{ host, listeners }`) and adopts a host found there when the
 * slot has none of that kind; this module is the only place that knows
 * those keys. The bridge goes in 0.14.
 */

import type { ZodTypeAny } from "zod/v3";
import { extensionSlot, type MessagesExtension } from "./extension-slots";
import type { PluginMessageCode } from "./plugin-messages";

/** The slot's realm-global key. Becomes the new brand's key at the rename (RFC §8.5). */
export const PLUGINS_KEY = "@maplibre-yaml/plugins";

/** The kinds of plugin core knows, open for the ones it does not yet. */
export type PluginKind = "effects" | "tiles" | "reader" | (string & {});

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

/** The `effects` protocol this core speaks: `impl` is an `EffectsHost` with `apiVersion: 1`. */
export const EFFECTS_PROTOCOL = 1;

/** The `tiles` protocol this core speaks: `impl` is a `TilesHost` with `apiVersion: 1`. */
export const TILES_PROTOCOL = 1;

/**
 * The `reader` protocol this core speaks: `impl` is a `ReaderPlugin`
 * (formats/reader.ts; RFC §3d). The contract is declared (ml-0vdf.9 U1);
 * nothing registers or consumes the kind until U3, which also lists it in
 * {@link ACCEPTED} — that changes what {@link registerPlugin} does for a
 * `reader` registration, so it lands with the registration and its changeset.
 *
 * @experimental
 */
export const READER_PROTOCOL = 1;

/** The highest protocol core accepts per kind (from 1). A kind not listed is stored at any protocol: core has no contract for it. */
const ACCEPTED: Record<string, number> = { effects: EFFECTS_PROTOCOL, tiles: TILES_PROTOCOL };

/** The pre-slot key per kind (one-minor compatibility, 0.13) and the package that wrote it. */
const LEGACY: Record<string, [key: string, name: string]> = {
  effects: ["@maplibre-yaml/effects-host", "@maplibre-yaml/effects"],
  tiles: ["@maplibre-yaml/3d-tiles-host", "@maplibre-yaml/3d-tiles"],
};

type Listener = (p: Registered) => void;

/** The registry object on `globalThis`; every core bundle on the page shares it. */
interface PluginSlot {
  /** The slot's own protocol. */
  protocol: 1;
  kinds: Map<PluginKind, Registered[]>;
  listeners: Map<PluginKind, Set<Listener>>;
}

/** The shape of a pre-slot key's value. */
interface LegacySlot {
  host?: { readonly apiVersion: number };
  listeners: Set<(host: never) => void>;
  /** Set once this bundle's bridge is on the key. */
  bridged?: boolean;
}

const g = globalThis as unknown as Record<symbol, PluginSlot & LegacySlot>;
const SLOT = Symbol.for(PLUGINS_KEY);

const slot = (): PluginSlot => (g[SLOT] ??= { protocol: 1, kinds: new Map(), listeners: new Map() } as never);

/**
 * How the words are reached: the `messages` chunk (plugin-messages.ts) when
 * it is registered, else what {@link setPluginWording} wired. This module is
 * document-side and imports no loader; the runtime entries (`<ml-map>`, the
 * npm root) wire `loadMessages`, so a CDN page downloads the catalogue on
 * its first plugin problem as it does on its first document problem.
 */
let catalogue: () => Promise<MessagesExtension | undefined> = () => Promise.resolve(extensionSlot("messages"));

/** Wire the lazy message catalogue (components/messages-slot.ts `loadMessages`). @internal */
export function setPluginWording(load: typeof catalogue): void {
  catalogue = load;
}

/** Messages this bundle has said, by key, so each is said once. */
const said = new Set<string>();
function once(key: string, level: "warn" | "error", code: PluginMessageCode, p: (string | number | undefined)[]): void {
  if (said.has(key)) return;
  said.add(key);
  void catalogue().then((m) => m && console[level](`[maplibre-yaml] ${m.pluginMessage(code, p)}`));
}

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
export function registerPlugin(e: Registered): boolean {
  const max = ACCEPTED[e.kind];
  const p = e.protocol;
  if (max !== undefined && !(p >= 1 && p <= max && p % 1 === 0)) {
    once(`p${e.kind}${e.name}${p}`, "error", "protocol", [e.name, e.version, e.kind, p, max]);
    return false;
  }
  const s = slot();
  const list = s.kinds.get(e.kind) ?? [];
  s.kinds.set(e.kind, list);
  const at = list.findIndex((r) => r.impl === e.impl);
  if (at >= 0) list[at] = e;
  else if (list.push(e) > 1) {
    const f = list[0]!;
    once(`s${e.kind}`, "warn", "second", [e.name, e.version, e.kind, f.name, f.version]);
  } else s.listeners.get(e.kind)?.forEach((l) => l(e));
  return true;
}

/**
 * The plugin core uses for `kind` (the first registered), if any. With
 * `documentVersion` (the document's `version:`, 1 when it states none), a
 * plugin whose `documentVersions` exclude it is absent, said once.
 *
 * @experimental
 */
export function plugin<I = unknown>(kind: PluginKind, documentVersion?: number): Registered<I> | undefined {
  adopt(kind);
  const p = slot().kinds.get(kind)?.[0] as Registered<I> | undefined;
  if (p && documentVersion !== undefined) {
    const { min, max } = p.documentVersions;
    if (documentVersion < min || (max !== undefined && documentVersion > max)) {
      once(`d${kind}${p.name}${documentVersion}`, "warn", "version", [p.name, p.version, kind, documentVersion, min, max]);
      return undefined;
    }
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
  const p = plugin<I>(kind);
  if (p) {
    listener(p);
    return () => {};
  }
  const s = slot();
  let set = s.listeners.get(kind);
  if (!set) s.listeners.set(kind, (set = new Set()));
  set.add(listener as Listener);
  return () => void set.delete(listener as Listener);
}

/** The one-minor bridge: a host under `kind`'s pre-slot key, now or later, joins the slot when it has none of the kind. */
function adopt(kind: PluginKind): void {
  const legacy = LEGACY[kind];
  if (!legacy) return;
  const l = (g[Symbol.for(legacy[0])] ??= { listeners: new Set() } as never) as LegacySlot;
  const take = (host: LegacySlot["host"] & {}) => {
    if (!slot().kinds.get(kind)?.length) {
      registerPlugin({ kind, protocol: host.apiVersion, name: legacy[1], version: "pre-0.13", documentVersions: { min: 1 }, impl: host });
    }
  };
  if (!l.bridged) {
    l.bridged = true;
    l.listeners.add(take);
  }
  if (l.host) take(l.host);
}

/** Test seam: forget every registration, listener and printed message, and empty the pre-slot keys. @internal */
export function resetPluginsForTests(): void {
  const s = slot();
  s.kinds.clear();
  s.listeners.clear();
  said.clear();
  for (const [key] of Object.values(LEGACY)) {
    const l = g[Symbol.for(key)] as LegacySlot | undefined;
    if (l) {
      l.host = undefined;
      l.listeners.clear();
      l.bridged = false;
    }
  }
}
