/**
 * Does the document use a shader effect? The playground loads the optional
 * `@maplibre-yaml/effects` package only when it does, so a document without
 * one never downloads it.
 *
 * Read from the parsed document, the places core's parser looks (its
 * "Effect … is not loaded" note, validation-utils.ts): a v1 layer's
 * `effect:` (`layers[i].effect`) and a v2 layer's `runtime.effect`, wherever
 * the layer list sits (a map, or a story's chapters).
 */

/**
 * The effect types a parsed document names, in document order, once each.
 * @param {unknown} doc the parser's value
 * @returns {string[]}
 */
export function effectTypes(doc) {
  const found = new Set();
  const isEffect = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const visit = (v, inLayers) => {
    if (Array.isArray(v)) {
      for (const item of v) visit(item, false);
      return;
    }
    if (!v || typeof v !== "object") return;
    // A layer: v1 `effect:` on the layer, v2 `effect:` under its `runtime:`.
    if (inLayers) {
      for (const fx of [v.effect, v.runtime?.effect]) {
        if (isEffect(fx)) found.add(typeof fx.type === "string" ? fx.type : "");
      }
    }
    for (const [key, child] of Object.entries(v)) {
      if (key === "layers" && Array.isArray(child)) {
        for (const layer of child) visit(layer, true);
      } else {
        visit(child, false);
      }
    }
  };
  visit(doc, false);
  return [...found];
}

/** True when a parsed document has at least one `effect:` block. */
export const hasEffect = (doc) => effectTypes(doc).length > 0;

/**
 * For a document that doesn't read (a syntax or schema error) there is no
 * parsed value to ask, so the text decides: an `effect` key in YAML, JSON or
 * TOML. A false positive only downloads the package early.
 * @param {string} text
 */
export function mentionsEffect(text) {
  return /^[ \t-]*"?effect"?[ \t]*[:=]|[{,][ \t]*"effect"[ \t]*:|^\[[^\]\n]*\.effect\]/m.test(text);
}
