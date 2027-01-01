/**
 * @file The extension slots: `classify:` and the source checks, filled on first use (ml-7qa.5 U2)
 * @module @maplibre-yaml/core/extension-slots
 *
 * @description
 * Two parts of the library only some documents use, and that the CDN entry
 * therefore doesn't carry: `classify:` (its schema, checks, compiler,
 * palettes, legend lines and live runtime) and the checks for cloud-native,
 * COG, grid and STAC sources (with the STAC resolver). Each is a core-code
 * chunk (`CORE_LOADERS` in formats/document-loaders.ts: `classify`,
 * `source-checks`), and the code that would have imported it reads this
 * module's slot instead:
 *
 * - **Parsing** runs synchronously with whatever is registered. A document
 *   that needs an empty slot (parser/extension-needs.ts says which, from
 *   the parsed value: never from a scan of the text) makes the parse throw
 *   {@link ExtensionPending}; the async readers (`parseDocumentText`, the
 *   elements) load the chunks, register them and read the text again. A
 *   document that needs neither parses in the same turn, as it always has.
 * - **Rendering** reads the same slots. A map only renders a parsed
 *   document, so a layer with a `classify:` record finds the slot filled.
 * - **The map's extras** (ml-7qa.5 U3): the legend, the params panel, the
 *   `images:` loader, `markers:` and the controls but the attribution are a
 *   third slot, `extras` (renderer/extras.ts). The parser never needs it:
 *   the renderer decides from the document (renderer/extras-needs.ts),
 *   starts the download when it is built and applies them when it is in
 *   (the rest of the map doesn't wait); `<ml-map>` starts it right after
 *   the parse.
 * - **The message catalogue and the error UI** (ml-7qa.5 U4): a fourth slot,
 *   `messages` (components/messages.ts), which `<ml-map>` fills on its first
 *   problem (components/messages-slot.ts) to word its card and notice; what
 *   must read without it is the entry's (components/first-line.ts).
 * - **`light.sun`** (ml-3mwb U3): a fifth slot, `sun` (sun/extension.ts),
 *   NOAA's solar position, the time-zone conversion and the sun's checks.
 *   The parser loads it for a document with `light.sun`, like the source
 *   checks, so the renderer finds it filled and lights the first frame.
 * - **Node, the npm root entry and the tooling bundle** register every slot at
 *   import (extensions-eager.ts and runtime-extensions-eager.ts): `mlym`,
 *   Astro's build and any script that imports `@maplibre-yaml/core` see
 *   every API synchronous, as before. `@maplibre-yaml/core/schemas`
 *   registers the `classify:` schema alone.
 *
 * **Who owns which slot** (ADR-002 decoders split, step 4). The document
 * side's ({@link DocumentExtensionName}: `classify`, `source-checks`, `sun`)
 * load from the document seam (formats/document-loaders.ts) through
 * parser/extension-needs.ts and register eagerly in extensions-eager.ts. The
 * runtime's ({@link RuntimeExtensionName}: `extras`, `messages`) load from
 * the runtime seam (formats/decoders.ts) through runtime-extensions.ts and
 * register eagerly in runtime-extensions-eager.ts. The registry itself stays
 * one, here: plugins.ts reads the `messages` slot through it. Its two
 * type-only imports of runtime modules below are what is left of the
 * coupling; they go when the plugin slot replaces this module (RFC
 * 2026-12-28-003, ml-0vdf.9).
 *
 * The slots are module state, not a `globalThis` key: two bundles on a page
 * (the CDN entry and `index.browser.js`) each keep their own zod and their
 * own copy of the extensions.
 *
 * A leaf (types and zod only), so the schemas can read it.
 */

import { z } from "zod/v3";
import type { ClassifyConfig } from "./schemas/classify.schema";

/** What the `classify` chunk exports (classify/extension.ts). */
export type ClassifyExtension = typeof import("./classify/extension");

/** What the `source-checks` chunk exports (parser/source-checks.ts). */
export type SourceChecksExtension = typeof import("./parser/source-checks");

/** What the `extras` chunk exports (renderer/extras.ts, ml-7qa.5 U3). */
export type ExtrasExtension = typeof import("./renderer/extras");

/** What the `messages` chunk exports (components/messages.ts, ml-7qa.5 U4). */
export type MessagesExtension = typeof import("./components/messages");

/** What the `sun` chunk exports (sun/extension.ts, ml-3mwb U3): `light.sun`'s solar code and checks. */
export type SunExtension = typeof import("./sun/extension");

/** Each slot's extension, by its chunk name. */
export interface ExtensionSlots {
  classify: ClassifyExtension;
  "source-checks": SourceChecksExtension;
  extras: ExtrasExtension;
  messages: MessagesExtension;
  sun: SunExtension;
}

/** A slot's name: the name of the chunk that fills it. */
export type ExtensionName = keyof ExtensionSlots;

/**
 * Each slot's owner (ADR-002 decoders split, step 4): the document side's
 * load with the parse, the runtime's with a running map. A slot added to
 * {@link ExtensionSlots} without an owner here is a compile error.
 */
const SLOT_OWNER = {
  classify: "document",
  "source-checks": "document",
  sun: "document",
  extras: "runtime",
  messages: "runtime",
} as const satisfies Record<ExtensionName, "document" | "runtime">;

/** The document side's slots: what a parse can need, loaded by parser/extension-needs.ts. */
export type DocumentExtensionName = { [N in ExtensionName]: (typeof SLOT_OWNER)[N] extends "document" ? N : never }[ExtensionName];

/** The runtime's slots: what a running map draws with, loaded by runtime-extensions.ts. */
export type RuntimeExtensionName = Exclude<ExtensionName, DocumentExtensionName>;

/** Whether `name` is one of the document side's slots. */
export function isDocumentExtension(name: ExtensionName): name is DocumentExtensionName {
  return SLOT_OWNER[name] === "document";
}

/** The registered extensions. */
let slots: Partial<ExtensionSlots> = {};

/** The `classify:` schema alone (`@maplibre-yaml/core/schemas`), when its extension isn't registered. */
let classifySchemaOnly: z.ZodType<ClassifyConfig> | undefined;

/**
 * Thrown by a synchronous parse that reached a document needing an
 * extension that isn't registered yet: load {@link ExtensionPending.names}
 * (parser/extension-needs.ts `loadExtensions`) and parse again. Only a
 * reader that never registered the extensions can see it: the npm root
 * entry, the CLI and the tooling bundle register both at import.
 */
export class ExtensionPending extends Error {
  readonly names: ExtensionName[];
  /** What in the document needs each slot (`classify:`, `source "w" (type: grid)`), when known: for the card a failed download shows. */
  readonly reasons: Partial<Record<ExtensionName, string>>;
  constructor(names: ExtensionName[], reasons: Partial<Record<ExtensionName, string>> = {}) {
    super(
      names.length === 1 && names[0] === "extras"
        ? "The map's legend builder, controls, markers, images loader and params panel are maplibre-yaml's extras code " +
            "(chunks/extras.js), which loads on first use and is now downloading: await renderer.extrasReady() and ask again, " +
            "or import @maplibre-yaml/core, which loads it at once."
        : `This document needs maplibre-yaml's ${names.join(" and ")} code, which loads on first use: ` +
            "read it with parseDocumentText() (asynchronous), or import @maplibre-yaml/core, which loads it at once."
    );
    this.name = "ExtensionPending";
    this.names = names;
    this.reasons = reasons;
  }
}

/** Whether `error` is an {@link ExtensionPending}. */
export function isExtensionPending(error: unknown): error is ExtensionPending {
  return error instanceof ExtensionPending;
}

/** Fill a slot. Registering again replaces it (the same module, from either path). */
export function registerExtension<N extends ExtensionName>(name: N, extension: ExtensionSlots[N]): void {
  slots[name] = extension;
}

/** Register the `classify:` schema without the rest of its extension (the `schemas` entry). */
export function registerClassifySchema(schema: z.ZodType<ClassifyConfig>): void {
  classifySchemaOnly = schema;
}

/** A slot's extension, or undefined while it isn't registered. */
export function extensionSlot<N extends ExtensionName>(name: N): ExtensionSlots[N] | undefined {
  return slots[name];
}

/**
 * A slot's extension, for code that runs only for a document that needs it
 * (a parsed document's `classify:` layer, a COG `colorRamp:`).
 *
 * @throws {ExtensionPending} when it isn't registered: a document reached
 *   this code without going through the parser.
 */
export function requireExtension<N extends ExtensionName>(name: N): ExtensionSlots[N] {
  const extension = slots[name];
  if (!extension) throw new ExtensionPending([name]);
  return extension;
}

/**
 * A `classify:` block read while the slot is empty. The parser never lets a
 * document with one reach the schema before the slot is filled; anything
 * else that validates one (a schema imported piecemeal) gets
 * {@link ExtensionPending} rather than a quiet pass.
 */
const PENDING_CLASSIFY = z.custom<ClassifyConfig>(() => {
  throw new ExtensionPending(["classify"]);
});

/** The schema behind `LayerSchema`'s `classify:` key (a `z.lazy`): the registered one. */
export function classifySchema(): z.ZodType<ClassifyConfig> {
  return slots.classify?.ClassifySchema ?? classifySchemaOnly ?? PENDING_CLASSIFY;
}

/**
 * Empty every slot (or only `names`) until `restore()` (tests of the lazy path).
 *
 * @internal
 */
export function emptyExtensionSlotsForTests(names?: ExtensionName[]): { restore(): void } {
  const saved = { slots, classifySchemaOnly };
  slots = names ? Object.fromEntries(Object.entries(slots).filter(([name]) => !names.includes(name as ExtensionName))) : {};
  if (!names || names.includes("classify")) classifySchemaOnly = undefined;
  return {
    restore() {
      slots = saved.slots;
      classifySchemaOnly = saved.classifySchemaOnly;
    },
  };
}
