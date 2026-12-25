/*! @license
 * Binding profiles for the effects-gallery looks — maplibre-yaml (MIT).
 */

/**
 * Put a look on another base schema: apply one of its binding profiles
 * (`/looks/<look>/profiles/<schema>.yaml`) to the look's document. Example
 * code for the gallery, not part of any package: a profile is a plain YAML
 * fragment, and applying it by hand — pasting each entry over the layer of
 * the same `id` — gives the same document (the guide, "Binding effect
 * attributes to any base data", walks through it).
 *
 * A profile has two keys:
 *
 *  - `sources:` the schema's sources, added to the document's (a source of
 *    the same name is replaced).
 *  - `layers:` a mapping from layer `id` to the keys that bind that layer to
 *    the schema: `source`, `source-layer`, `filter`, any `paint` or `layout`
 *    property that reads the data, and the `effect:` block's attribute
 *    bindings. Top-level keys replace the layer's; `paint`, `layout` and
 *    `effect` merge property by property; `null` removes a key (an effect
 *    binding removed reads as absent). An entry whose `id` the look doesn't
 *    have names the layer it copies in `from:` — a copy of that layer as
 *    patched so far, drawn right above it (and above earlier copies).
 *
 * Any other top-level key is ignored: a place for the YAML anchors the
 * entries share. Sources no layer uses any more are dropped, so a profile that moves every
 * layer leaves no stray source behind.
 *
 * @param {object} doc      a look's document, as plain data (parsed YAML)
 * @param {object} profile  a profile, as plain data
 * @returns {object} a new document; `doc` is not changed
 */
export function applyProfile(doc, profile) {
  const out = structuredClone(doc);
  out.sources = { ...out.sources, ...structuredClone(profile.sources ?? {}) };
  const layers = out.layers;
  const copies = new Map(); // a copied layer's id -> how many copies sit above it
  for (const [id, entry] of Object.entries(profile.layers ?? {})) {
    const { from, ...keys } = structuredClone(entry);
    let layer;
    if (from !== undefined) {
      const at = layers.findIndex((l) => l.id === from);
      if (at < 0) throw new Error(`profile layer "${id}": no layer "${from}" to copy`);
      if (layers.some((l) => l.id === id)) throw new Error(`profile layer "${id}": the look already has a layer "${id}"`);
      const n = copies.get(from) ?? 0;
      layer = { ...structuredClone(layers[at]), id };
      layers.splice(at + 1 + n, 0, layer);
      copies.set(from, n + 1);
    } else {
      layer = layers.find((l) => l.id === id);
      if (!layer) throw new Error(`profile layer "${id}": the look has no layer "${id}" (copy one with \`from:\`)`);
    }
    for (const [key, value] of Object.entries(keys)) {
      if (key === "paint" || key === "layout" || key === "effect") {
        const block = { ...(layer[key] ?? {}) };
        for (const [k, v] of Object.entries(value ?? {})) {
          if (v === null) delete block[k];
          else block[k] = v;
        }
        layer[key] = block;
      } else if (value === null) {
        delete layer[key];
      } else {
        layer[key] = value;
      }
    }
  }
  const used = new Set(layers.map((l) => l.source).filter((s) => typeof s === "string"));
  for (const name of Object.keys(out.sources)) if (!used.has(name)) delete out.sources[name];
  return out;
}

/**
 * The same profile with every effect binding removed: applied, each effect
 * attribute it binds reads as absent (`i.has.*` false), so the look draws
 * from its fallbacks alone — the check that a look still reads correctly on
 * data without the tags.
 *
 * @param {object} profile  a profile, as plain data
 * @returns {object} a new profile
 */
export function withoutBindings(profile) {
  const out = structuredClone(profile);
  for (const entry of Object.values(out.layers ?? {})) {
    if (!entry.effect) continue;
    entry.effect = Object.fromEntries(Object.keys(entry.effect).map((k) => [k, null]));
  }
  return out;
}
