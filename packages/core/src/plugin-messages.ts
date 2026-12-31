/**
 * @file The plugin slot's wording, in the `messages` chunk (ml-7qa.5 U4)
 * @module @maplibre-yaml/core/plugin-messages
 *
 * @description
 * What `plugins.ts` says when a registration is refused, when a second
 * plugin of a kind arrives, and when a plugin does not understand the
 * document's version. The entry keeps only the condition and a short key;
 * the words load with the message catalogue (components/messages.ts) on
 * first use, as every other notice does. A leaf: imports nothing.
 */

/** A message's code and its parameters, in the order `plugins.ts` passes them. */
export type PluginMessageCode = "protocol" | "second" | "version";

/**
 * The sentence for `code`, from its parameters:
 *
 * - `protocol`: `[name, version, kind, protocol, max]`
 * - `second`: `[name, version, kind, firstName, firstVersion]`
 * - `version`: `[name, version, kind, documentVersion, min, max?]`
 */
export function pluginMessage(code: PluginMessageCode, p: (string | number | undefined)[]): string {
  const [name, version, kind] = p;
  const who = `${name}@${version}`;
  if (code === "protocol") {
    const protocol = Number(p[3]);
    const max = p[4];
    return `${who} speaks ${kind} protocol ${protocol}; @maplibre-yaml/core accepts 1 to ${max}. Not used: update ${protocol > Number(max) ? "@maplibre-yaml/core" : name}.`;
  }
  if (code === "second") return `a second ${kind} plugin (${who}) is not used: ${p[3]}@${p[4]} registered first.`;
  const [, , , documentVersion, min, max] = p;
  const range = max === undefined ? `${min} and later` : max === min ? `${min}` : `${min} to ${max}`;
  return `${who} understands document version ${range}; this document is version ${documentVersion}: ${kind} plugin not used.`;
}
