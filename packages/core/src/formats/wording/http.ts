/**
 * @file HTTP statuses in words (ml-7qa.5 U4)
 * @module @maplibre-yaml/core/formats/wording/http
 *
 * @description
 * A leaf: the reader chunks' wording (formats/wording/reader.ts) and the
 * message catalogue (components/student-messages.ts) both name a status.
 */

/** Reason phrases for the statuses a beginner meets; HTTP/2 sends none. */
export const STATUS_TEXT: Record<number, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  416: "Range Not Satisfiable",
  429: "Too Many Requests",
  500: "Internal Server Error",
  503: "Service Unavailable",
};

/**
 * A 416 means the file is there: the server refused the part of it a reader
 * asked for. Pointing at the file name or the folder would send the author
 * the wrong way (ml-aot.114).
 */
export const RANGE_REFUSED_HINT =
  "The file was found, but the server refused the part of it that was asked for: the file may " +
  "be incomplete (upload it again), or the server doesn't serve parts of files correctly.";
