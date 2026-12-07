/**
 * @file Whether a page is being served from this computer (ml-aot.57)
 * @module @maplibre-yaml/core/components/local-page
 *
 * @description
 * The author-hints rule's (author-hints.ts) and the notice's (its details
 * open on a local page) one test, a module of its own so both read it.
 */

/** Whether a page is being served from this computer (an author working on it). */
export function isLocalPage(doc: Document | undefined): boolean {
  try {
    const location = doc?.location;
    if (!location) return false;
    if (location.protocol === "file:") return true;
    const host = location.hostname.replace(/^\[|\]$/g, "");
    return (
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host === "::1" ||
      /^127\./.test(host) ||
      // A dev server bound to every interface (`--host`), opened at the
      // address it prints.
      host === "0.0.0.0" ||
      host === "::"
    );
  } catch {
    return false;
  }
}
