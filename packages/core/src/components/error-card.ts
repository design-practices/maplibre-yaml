/**
 * @file The on-page error card `<ml-map>` shows when a document can't render
 * @module @maplibre-yaml/core/components/error-card
 */

import type { ParseError } from "../parser/yaml-parser.js";
import { escapeHtml } from "../utils/html.js";
import { displayPath } from "../parser/validation-utils.js";
import { defaultStrings, type Strings } from "../i18n/strings.js";
import type { ErrorCardContent } from "./student-messages.js";
import { FOREIGN_CHUNK_DETAIL } from "../formats/host-link.js";

/** Class on the card element; `<ml-map>` removes elements carrying it. */
export const ERROR_CARD_CLASS = "ml-map-error";

/** Everything the card can show. */
export interface ErrorCardOptions {
  /** Heading, e.g. "Configuration Error". */
  title: string;
  /** One entry per problem; `path` (when set) is shown in bold before it. */
  errors: ParseError[];
  /** What to do next — a short paragraph under the errors. */
  hint?: string;
  /** Append the "How to configure" box (shown when no config was given). */
  showHelp?: boolean;
  /** The document's UI strings ("How to fix it:"); English by default. */
  strings?: Strings;
}

const HELP_SECTION = `
  <div style="margin-top: 16px; padding: 16px; background: #fef3c7; border-radius: 6px; color: #92400e;">
    <strong style="display: block; margin-bottom: 8px;">How to configure:</strong>
    <div style="font-family: monospace; font-size: 12px; line-height: 1.6;">
      <div style="margin-bottom: 8px;">
        <strong>1. External file (recommended):</strong><br>
        &lt;ml-map src="/path/to/config.yaml"&gt;&lt;/ml-map&gt;
      </div>
      <div style="margin-bottom: 8px;">
        <strong>2. Inline YAML:</strong><br>
        &lt;ml-map&gt;<br>
        &nbsp;&nbsp;&lt;script type="text/yaml"&gt;<br>
        &nbsp;&nbsp;type: map<br>
        &nbsp;&nbsp;id: my-map<br>
        &nbsp;&nbsp;...<br>
        &nbsp;&nbsp;&lt;/script&gt;<br>
        &lt;/ml-map&gt;
      </div>
      <div>
        <strong>3. JSON attribute:</strong><br>
        &lt;ml-map config='{"type":"map",...}'&gt;&lt;/ml-map&gt;
      </div>
    </div>
  </div>
`;

/**
 * Build the error card: a title, one row per error (with its YAML line when
 * known), and an optional hint saying how to fix it.
 *
 * @remarks
 * The single place the card's markup lives — every failure path (parse
 * errors, a `src` that would not load, a basemap style that never loaded, a
 * page opened from disk) goes through it with different content. Every
 * author- or network-supplied string is escaped. `role="alert"` so a screen
 * reader announces the failure.
 */
export function createErrorCard(doc: Document, options: ErrorCardOptions): HTMLElement {
  const rows = options.errors
    .map((err) => {
      const where =
        err.line !== undefined
          ? ` <span style="color: #7f1d1d; white-space: nowrap;">(line ${err.line})</span>`
          : "";
      // A YAML syntax error carries a code excerpt with a caret after its
      // first line; keep that part's line breaks and alignment. A trailing
      // "Hint: …" line is prose, not code.
      const [head = "", ...rest] = err.message.split("\n");
      const hintIndex = rest.findIndex((line) => line.startsWith("Hint: "));
      const note = hintIndex >= 0 ? rest.splice(hintIndex).join(" ") : "";
      const excerpt = rest.join("\n").replace(/^\n+|\s+$/g, "");
      const saysLine = err.line !== undefined && head.includes(`line ${err.line}`);
      return `
        <div style="margin-bottom: 8px; padding: 8px; background: #fee2e2; border-radius: 4px; overflow-wrap: anywhere;">${
          displayPath(err)
            ? `<strong style="color: #991b1b;">${escapeHtml(displayPath(err))}</strong>: `
            : ""
        }${escapeHtml(head)}${saysLine ? "" : where}${
          excerpt
            ? `<pre style="margin: 6px 0 0; font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; white-space: pre-wrap;">${escapeHtml(excerpt)}</pre>`
            : ""
        }${note ? `<div style="margin-top: 6px;">${escapeHtml(note)}</div>` : ""}</div>`;
    })
    .join("");

  const hint = options.hint
    ? `<div class="ml-map-error-hint" style="margin-top: 12px; padding: 12px; background: #fff7ed; border-radius: 6px; color: #7c2d12; font-size: 14px; line-height: 1.5;"><strong>${escapeHtml((options.strings ?? defaultStrings)("maplibre-yaml.ErrorCard.HowToFix"))}</strong> ${escapeHtml(options.hint)}</div>`
    : "";

  const template = doc.createElement("template");
  template.innerHTML = `
    <div class="${ERROR_CARD_CLASS}" role="alert" style="
      padding: 20px;
      background: #fef2f2;
      border: 1px solid #fecaca;
      border-radius: 8px;
      color: #dc2626;
      font-family: system-ui, -apple-system, sans-serif;
      height: 100%;
      box-sizing: border-box;
      overflow: auto;
    ">
      <div style="font-weight: 600; margin-bottom: 12px; display: flex; align-items: center; gap: 8px;">
        <svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path fill-rule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z" clip-rule="evenodd"/>
        </svg>
        ${escapeHtml(options.title)}
      </div>
      <div style="font-size: 14px;">${rows}</div>
      ${hint}
      ${options.showHelp ? HELP_SECTION : ""}
    </div>
  `;
  return template.content.firstElementChild as HTMLElement;
}

/**
 * The TOML reader couldn't be downloaded (R19). Unlike a data-format
 * reader's notice, which names one layer and leaves the others drawing, this
 * is the whole document: none of it can be read without the reader.
 * `reload()` downloads it again.
 */
export function tomlReaderCard(error: unknown): ErrorCardContent {
  return {
    title: "Couldn't read the TOML document",
    errors: [{ path: "", message: `This document is TOML, and the TOML reader (${chunkFile(error, "toml")}) ${CHUNK_HELP}` }],
    hint: "Once it can be downloaded, call reload() on the element or reload the page. YAML and JSON documents need no reader.",
  };
}

/**
 * A chunk the document needs before it can be read couldn't be loaded: the
 * TOML reader ({@link tomlReaderCard}), or (ml-7qa.5 U2) the code for
 * `classify:` (`chunks/classify.js`) or for checking sources
 * (`chunks/source-checks.js`). Like the TOML card, it is the whole
 * document: none of it is drawn. The card names what in the document needed
 * the file (`neededBy`, from the parser), and how to ask again: `reload()`
 * on a map; a story is shown again by reloading the page.
 */
export function documentChunkCard(error: unknown, options: { element?: "map" | "story" } = {}): ErrorCardContent {
  const again =
    options.element === "story"
      ? "Once it can be downloaded, reload the page."
      : "Once it can be downloaded, call reload() on the element or reload the page.";
  // A chunk that downloaded but never filled its slot (the parse gave up waiting for it).
  if ((error as { name?: unknown } | null)?.name === "ExtensionPending") {
    const names = ((error as { names?: unknown }).names as string[] | undefined) ?? [];
    const files = names.map((name) => `chunks/${name}.js`).join(" and ");
    return {
      title: "Couldn't read the document",
      errors: [
        {
          path: "",
          message:
            `maplibre-yaml loaded its code for this document (${files}) but couldn't use it. The chunks/ folder may ` +
            "not match the script: copy the whole dist/ folder (not just register.js), or, loading from a CDN, pin an exact version in the script URL.",
        },
      ],
      hint: "Reload the page.",
    };
  }
  const failure = (error as { failure?: { format?: unknown; detail?: unknown } } | null)?.failure;
  const format = failure?.format;
  if (format !== "classify" && format !== "source-checks") {
    const toml = tomlReaderCard(error);
    return options.element === "story" ? { ...toml, hint: `${again} YAML and JSON documents need no reader.` } : toml;
  }
  const neededBy = (error as { neededBy?: unknown }).neededBy;
  const what =
    typeof neededBy === "string"
      ? neededBy
      : format === "classify"
        ? "classify: (or a colorRamp: or categories:)"
        : "a source maplibre-yaml checks";
  const file = chunkFile(error, format);
  return {
    title: "Couldn't read the document",
    errors: [
      {
        path: "",
        message:
          failure?.detail === FOREIGN_CHUNK_DETAIL
            ? `This document has ${what}, and maplibre-yaml's code for that (${file}) is from another maplibre-yaml version than the page's script: ` +
              "copy the whole dist/ folder (not just register.js), or, loading from a CDN, pin an exact version in the script URL (all three numbers, not a range like @1.2)."
            : `This document has ${what}, and maplibre-yaml's code for that (${file}) ${CHUNK_HELP}`,
      },
    ],
    hint: again,
  };
}

/**
 * `<ml-scrollytelling>`'s own code (`chunks/story.js`, ml-7qa.5 U1) couldn't
 * be loaded: the story element shows this card, with none of its own
 * styles (they are in that file). Reconnecting the element (or reloading
 * the page) asks for the file again.
 */
export function storyChunkCard(error: unknown): ErrorCardContent {
  const detail = (error as { failure?: { detail?: unknown } } | null)?.failure?.detail;
  const foreign = detail === FOREIGN_CHUNK_DETAIL;
  return {
    title: "Couldn't show the story",
    errors: [
      {
        path: "",
        message: foreign
          ? `The story element's code (${chunkFile(error, "story")}) is from another maplibre-yaml version than the page's script: ` +
            "copy the whole dist/ folder (not just register.js), or, loading from a CDN, pin an exact version in the script URL (all three numbers, not a range like @1.2)."
          : `The story element's code (${chunkFile(error, "story")}) ${CHUNK_HELP}`,
      },
    ],
    hint: "Once it can be downloaded, reload the page.",
  };
}

/** The file a chunk failure names (the seam's `FormatError.url`), else where it lives. */
function chunkFile(error: unknown, name: string): string {
  const url = (error as { url?: unknown } | null)?.url;
  return typeof url === "string" ? url : `chunks/${name}.js`;
}

/** What a chunk card says after naming the file. */
const CHUNK_HELP =
  "couldn't be downloaded. maplibre-yaml loads it on demand from the folder its script came from: " +
  "if you copied maplibre-yaml to your own site, copy the whole dist/ folder (not just register.js), " +
  "or load it from the CDN. Offline or a content blocker can also stop it.";
