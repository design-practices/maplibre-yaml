/**
 * @file One cloud-native failure in plain language: the readers' words, else the entry's (ml-7qa.5 U4; reader U5)
 * @module @maplibre-yaml/core/formats/describe-failure
 *
 * @description
 * A {@link FormatError}'s message, built as the error is. Most failures are
 * raised by a reader chunk (`chunks/flatgeobuf.js`, `cog.js`, `grid.js`,
 * `stac.js`…) as a code and its facts; the words are the document side's
 * (formats/wording/, RFC 2026-12-28-003 §4b), in the `reader-words` chunk,
 * which the seam loads beside the reader chunk and registers here before
 * the reader can raise anything (formats/seam.ts) — so the message is whole
 * and synchronous, as it always was, and the entry carries none of that
 * wording. The readers' notes (hints, console lines) are worded the same
 * way ({@link describeReaderNote}). The npm root entry registers every
 * reader's wording at import (extensions-eager.ts).
 *
 * The entry words what it raises itself, which must read without any chunk:
 * a chunk that couldn't be downloaded (offline, a self-hosted copy without
 * `chunks/`), a reader that couldn't be set up, a format this version can't
 * read, a read it started that CORS refused. Anything else unregistered
 * reads as "couldn't be read".
 */

import type { FormatFailure, ReaderNote } from "./errors";
import { FORMAT_LABELS } from "./wording/labels";

/** One reader's wording: its sentence for a failure it raises, `undefined` for the rest. */
export type FailureWording = (failure: FormatFailure) => string | undefined;

/** The readers' notes in words (formats/wording/notes.ts). */
export type NoteWording = (note: ReaderNote) => string;

/** The registered readers' wording, in registration order. */
const wordings: FailureWording[] = [];

/** The registered notes' wording: the latest (one module, registered by the seam and the npm root entry). */
let noteWording: NoteWording | undefined;

/** Register the readers' failure wording (the seam does, as the `reader-words` chunk loads). Registering it again is a no-op. */
export function registerFailureWording(wording: FailureWording): void {
  if (!wordings.includes(wording)) wordings.push(wording);
}

/** Register the readers' note wording (the seam, as the `reader-words` chunk loads; the npm root entry at import). */
export function registerNoteWording(wording: NoteWording): void {
  noteWording = wording;
}

/**
 * A reader's note in words: the hint or console line a reader chunk gives
 * (through its host's `describe`). The seam registers the words before a
 * reader chunk can run, so a note is never unworded on a page; outside one
 * (a test that runs a chunk's code with no words registered) it reads as its
 * code and file.
 */
export function describeReaderNote(note: ReaderNote): string {
  return noteWording ? noteWording(note) : `${"url" in note ? `${note.url}: ` : ""}${note.code}`;
}

/** What stops an on-demand file downloading, and what to do: shared by the reader and live-update notices. */
export const CHUNK_HINT =
  "maplibre-yaml loads it on demand from the folder its script came from: if you copied " +
  "maplibre-yaml to your own site, copy the whole `dist/` folder (not just `register.js`), " +
  "or load it from the CDN. Offline or a content blocker can also stop it.";

/**
 * Whether a failure is the live-data chunk's (`chunks/live.js`) failed
 * download. The seam (formats/decoders) reports every chunk under its name as
 * a `format`; `"live"` is no `CloudFormat`, hence the widening cast.
 */
export function isLiveChunkFailure(failure: FormatFailure): boolean {
  return failure.code === "chunk" && (failure.format as string) === "live";
}

/**
 * One cloud-native failure, in plain language: what happened to which file
 * and what to do about it. Used as the `message` of every
 * {@link FormatError}, so the notice, the console and the
 * `ml-map:layer-data-error` / `ml-map:error` events all say the same thing.
 */
export function describeFormatFailure(failure: FormatFailure): string {
  // The live-data chunk (polling and streaming) is no file-format reader:
  // its own words, before the reader label (FORMAT_LABELS has no entry).
  if (isLiveChunkFailure(failure)) {
    return `The live-update code (\`${failure.url}\`) couldn't be downloaded, so live updates are off. ${CHUNK_HINT}`;
  }
  // Nor is the flow and field layers' chunk (flow and field layers U5).
  if (failure.code === "chunk" && failure.format === "flow") {
    return `The flow and field layers' code (\`${failure.url}\`) couldn't be downloaded, so they aren't drawn. ${CHUNK_HINT}`;
  }
  const label = FORMAT_LABELS[failure.format] ?? failure.format;
  const file = `\`${failure.url}\``;
  switch (failure.code) {
    case "chunk":
      return (
        `The ${label} reader (${file}) couldn't be downloaded. maplibre-yaml loads its ` +
        "file-format readers on demand from the folder its script came from: if you copied " +
        "maplibre-yaml to your own site, copy the whole `dist/` folder (not just `register.js`), " +
        "or load it from the CDN. Offline or a content blocker can also stop it. Other layers " +
        "are unaffected."
      );
    case "decoder":
      return (
        `The ${label} reader couldn't be set up${failure.detail ? ` (${failure.detail})` : ""}, ` +
        `so ${file} wasn't read. Other layers are unaffected.`
      );
    case "unsupported":
      return (
        `${file} is a ${label} file, which this version of maplibre-yaml can't read. ` +
        "Update maplibre-yaml, or convert the file to a format this version reads."
      );
    case "cors":
      if (failure.format === "grid" || failure.format === "stac") {
        // Fetched whole: no Range header to allow.
        return (
          `The browser couldn't read ${file}: the server didn't allow this page to load it ` +
          `(CORS), or it couldn't be reached. A ${label} file on another site needs that site to ` +
          "send `Access-Control-Allow-Origin`."
        );
      }
      return (
        `The browser couldn't read ${file}: the server didn't allow this page to load it ` +
        `(CORS), or it couldn't be reached. A ${label} file on another site needs that ` +
        "site to send `Access-Control-Allow-Origin` and to allow the `Range` header."
      );
  }
  for (const wording of wordings) {
    const text = wording(failure);
    if (text !== undefined) return text;
  }
  return (
    `${file} couldn't be read as ${failure.format === "grid" ? "a grid" : label}` +
    (failure.detail ? `: ${failure.detail.replace(/[.\s]+$/, "")}.` : ".")
  );
}
