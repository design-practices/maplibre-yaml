/**
 * @file The cards for a chunk a document or a story needs that didn't load (ml-7qa.5 U1, U2, U4)
 * @module @maplibre-yaml/core/components/chunk-cards
 *
 * @description
 * First-line wording (first-line.ts): these show exactly when chunks can't
 * load (offline, a self-hosted copy without `chunks/`, a `chunks/` folder of
 * another version), so they stay in the entry, and show as the bare card
 * when `chunks/messages.js` didn't load either.
 */

import type { ErrorCardContent } from "./first-line.js";
import { FOREIGN_CHUNK_DETAIL } from "../formats/host-link.js";
import { BRAND_NAME } from "../brand.js";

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
            `${BRAND_NAME} loaded its code for this document (${files}) but couldn't use it. The chunks/ folder may ` +
            "not match the script: copy the whole dist/ folder (not just register.js), or, loading from a CDN, pin an exact version in the script URL.",
        },
      ],
      hint: "Reload the page.",
    };
  }
  const failure = (error as { failure?: { format?: unknown; detail?: unknown } } | null)?.failure;
  const format = failure?.format;
  if (format !== "classify" && format !== "source-checks" && format !== "sun") {
    const toml = tomlReaderCard(error);
    return options.element === "story" ? { ...toml, hint: `${again} YAML and JSON documents need no reader.` } : toml;
  }
  const neededBy = (error as { neededBy?: unknown }).neededBy;
  const what =
    typeof neededBy === "string"
      ? neededBy
      : format === "classify"
        ? "classify: (or a colorRamp: or categories:)"
        : `a source ${BRAND_NAME} checks`;
  const file = chunkFile(error, format);
  return {
    title: "Couldn't read the document",
    errors: [
      {
        path: "",
        message:
          failure?.detail === FOREIGN_CHUNK_DETAIL
            ? `This document has ${what}, and ${BRAND_NAME}'s code for that (${file}) is from another ${BRAND_NAME} version than the page's script: ` +
              "copy the whole dist/ folder (not just register.js), or, loading from a CDN, pin an exact version in the script URL (all three numbers, not a range like @1.2)."
            : `This document has ${what}, and ${BRAND_NAME}'s code for that (${file}) ${CHUNK_HELP}`,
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
          ? `The story element's code (${chunkFile(error, "story")}) is from another ${BRAND_NAME} version than the page's script: ` +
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
  `couldn't be downloaded. ${BRAND_NAME} loads it on demand from the folder its script came from: ` +
  `if you copied ${BRAND_NAME} to your own site, copy the whole dist/ folder (not just register.js), ` +
  "or load it from the CDN. Offline or a content blocker can also stop it.";
