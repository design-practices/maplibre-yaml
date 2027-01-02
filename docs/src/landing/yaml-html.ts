/**
 * A YAML document as HTML for the landing pages: one `<span>` per token,
 * classed `y-key`, `y-str`, `y-num`, `y-comment` or `y-mute`, and a colour
 * swatch after a line whose value is a hex colour. Display only: the tokens
 * are a loose scan of each line, not a parse.
 */
const TOK = /("[^"]*")|(-?\d+(?:\.\d+)?)(?![\w.])|([A-Za-z_][\w-]*:)|([A-Za-z_][\w.-]*)|(\s+)|(.)/g;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function yamlLineHtml(line: string): string {
  if (line.trimStart().startsWith("#")) return `<span class="y-comment">${esc(line)}</span>`;
  let out = "", swatch: string | null = null;
  TOK.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TOK.exec(line))) {
    const t = m[0];
    if (m[5]) { out += t; continue; }
    const cls = m[1] ? "y-str" : m[2] ? "y-num" : m[3] ? "y-key" : m[4] ? "y-str" : "y-mute";
    out += `<span class="${cls}">${esc(t)}</span>`;
    if (m[1] && /^"#[0-9a-f]{6}"$/i.test(m[1])) swatch = m[1].slice(1, -1);
  }
  if (swatch) out += ` <i class="y-swatch" style="background:${swatch}"></i>`;
  return out;
}

/** A value in the document the reader can tap: the line it is on, its literal text, and the values it cycles through. */
export type Knob = { id: string; line: number; text: string; values: string[] };

/**
 * The whole document, one `<span class="y-line">` per line (so a line can be
 * highlighted); a knob's literal becomes a `<button class="y-knob">`.
 */
export function yamlHtml(lines: string[], mark?: (i: number) => string | undefined, knobs: Knob[] = []): string {
  return lines
    .map((l, i) => {
      let html = yamlLineHtml(l);
      for (const k of knobs) {
        if (k.line !== i) continue;
        const needle = `>${esc(k.text)}<`;
        if (!html.includes(needle)) throw new Error(`knob ${k.id}: ${JSON.stringify(k.text)} is not a token on line ${i}`);
        html = html.replace(needle, `><button type="button" class="y-knob" data-knob="${k.id}" title="Tap to change">${esc(k.text)}</button><`);
      }
      return `<span class="y-line${mark?.(i) ? ` ${mark(i)}` : ""}">${html}\n</span>`;
    })
    .join("");
}
