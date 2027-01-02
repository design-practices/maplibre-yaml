/**
 * @file The document-side values the formats side uses, gathered for the hand-over (ml-0vdf.9 U3)
 * @module @maplibre-yaml/core/formats/document-side-values
 *
 * @description
 * Classified on the document side (scripts/lib/adr-002-package-map.mjs). The failure factory, format detection, the
 * URL scheme check, the console wording (and, from reader U5, the readers'
 * notes in words and the prefixed console line) and the property-name record, as
 * one {@link DocumentSide} object that the runtime (renderer/cloud-sources)
 * and core's reader registration (formats/register-reader) hand the formats
 * side through formats/document-side.ts, so the formats files import the
 * document side as types only.
 */

import { FormatError, formatError, isAbortError } from "./errors";
import type { FormatFailure, ReaderNote } from "./errors";
import { describeReaderNote } from "./describe-failure";
import { CONSOLE_PREFIX } from "../brand";
import { formatOfSource, type CloudFormat } from "./detect";
import { safeUrl } from "../utils/html";
import { consoleText } from "../utils/console-text";
import { recordPropertyNames } from "../data/property-names";

/** The document-side values the formats side uses. */
export interface DocumentSide {
  /** The plain-language error for a failure (formats/errors `formatError`). */
  formatError(failure: FormatFailure): FormatError;
  /** Whether `error` is this bundle's `FormatError`. */
  isFormatError(error: unknown): error is FormatError;
  /** Whether `error` is an abort (formats/errors `isAbortError`). */
  isAbortError(error: unknown): boolean;
  /** A source's format: its `format:`, else its URL's (formats/detect `formatOfSource`). */
  formatOfSource(source: unknown): CloudFormat | undefined;
  /** `url` when a page may fetch it, else null (utils/html `safeUrl`). */
  safeUrl(url: string): string | null;
  /** A message with its `` `code` `` spans quoted for the console (utils/console-text). */
  consoleText(message: string): string;
  /** Record a file's own column names against the data read from it (data/property-names). */
  recordPropertyNames(data: object, names: readonly string[]): void;
  /** A reader's note in words (formats/describe-failure `describeReaderNote`; reader U5). */
  describeNote(note: ReaderNote): string;
  /** Write `message` to the console under the library's prefix (brand `CONSOLE_PREFIX`; reader U5). */
  consoleLog(level: "warn" | "info", message: string): void;
}

/** This bundle's document-side values. */
export const documentSideValues: DocumentSide = {
  formatError,
  isFormatError: (error): error is FormatError => error instanceof FormatError,
  isAbortError,
  formatOfSource,
  safeUrl,
  consoleText,
  recordPropertyNames,
  describeNote: describeReaderNote,
  consoleLog: (level, message) => console[level](`${CONSOLE_PREFIX} ${message}`),
};
