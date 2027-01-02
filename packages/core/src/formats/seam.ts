/**
 * @file How an on-demand chunk is loaded: cache, retry, and the chunk-failure notices (ADR-002 decoders split, step 2)
 * @module @maplibre-yaml/core/formats/seam
 *
 * @description
 * A seam file (formats/decoders.ts, formats/document-loaders.ts; the list
 * `SEAMS` in tsup.config.ts) is a table of literal `import()`s the build turns
 * into chunks. What happens
 * around each import is the same for every table, so it lives here, on the
 * document side, and each seam file builds its getter with
 * {@link createSeam}:
 *
 * - **One load per name per page.** The first call starts the import; later
 *   calls share it. A failure is not kept, so the next call downloads again.
 * - **Retry under a fresh URL.** A browser keeps a failed dynamic import in
 *   its module map, so the retry asks for the file the browser named under
 *   `?retry=<n>` ({@link reimport}).
 * - **The `chunk` notice.** A file that can't be downloaded rejects with a
 *   `FormatError` of code `"chunk"` naming it. A chunk from another version,
 *   whether it found no host-link registry of its own version or is a
 *   reader chunk that doesn't declare this version's contract
 *   (`chunkProtocol`, {@link READER_CHUNK_PROTOCOL}), rejects with the
 *   foreign-chunk notice ({@link FOREIGN_CHUNK_DETAIL}).
 * - **The readers' words.** A reader chunk ships no words (reader U5): the
 *   table's words chunk (`reader-words`, the document side's) loads beside
 *   it, and its failure and note wording are registered before the reader
 *   chunk's module is handed over, so a reader never raises unworded.
 *
 * Moved from formats/decoders.ts without a change in behaviour, so the
 * document-side table (formats/document-loaders.ts: `toml` and `convert`,
 * step 3) uses the same machinery. formats/decoders.ts keeps its exports.
 */

import { FormatError, type FailureFormat } from "./errors";
import { FOREIGN_CHUNK_DETAIL, HOST_LINK_ERROR, READER_CHUNK_PROTOCOL } from "./host-link";
import { registerFailureWording, registerNoteWording, type FailureWording, type NoteWording } from "./describe-failure";

/** A seam table: on-demand name → its literal `import()`. */
export type SeamLoaders = Record<string, () => Promise<unknown>>;

/**
 * A table's reader chunks and the chunk that words them (reader U5). Each
 * reader must export `chunkProtocol` equal to {@link READER_CHUNK_PROTOCOL};
 * `words` names the table's entry for the words chunk, whose
 * `describeFailure` and `describeNote` are registered as a reader loads.
 */
export interface SeamReaders {
  names: ReadonlySet<string>;
  words: string;
}

/** The module behind each name of a seam table. */
export type SeamModules<L extends SeamLoaders> = { [K in keyof L]: Awaited<ReturnType<L[K]>> };

/** What {@link createSeam} builds for one table. */
export interface Seam<L extends SeamLoaders> {
  /**
   * The on-demand module for `name`, downloaded on first use and shared by
   * every map on the page.
   *
   * @throws {FormatError} (code `"chunk"`) when its file can't be downloaded
   *   (offline, a content blocker or CSP, or a self-hosted copy without the
   *   `chunks/` folder). The rejection is not kept: the next call — a
   *   `reload()`, a pan that asks for another tile — downloads the file again
   *   (under a `?retry=` URL where the browser named the file, since it would
   *   otherwise repeat the failure without asking).
   */
  getDecoder<F extends keyof L & string>(name: F): Promise<SeamModules<L>[F]>;
  /**
   * What {@link getDecoder} rejects with when `name`'s file failed to load:
   * the `chunk` {@link FormatError} naming `file`, or — for a core-code chunk
   * that downloaded but found no entry of its own version on the page (the
   * host link's error) — {@link foreignChunk}'s.
   */
  chunkFailure(name: keyof L & string, error: unknown, file?: string): FormatError;
  /**
   * The `chunk` {@link FormatError} for `name`'s file when it downloaded but
   * is not the shape this bundle expects: a `chunks/` folder (or a browser's
   * cached copy of one — chunk names carry no version) from another
   * maplibre-yaml version. The fix is the same as for a missing file.
   */
  foreignChunk(name: keyof L & string): FormatError;
  /**
   * Start downloading `name`'s module without waiting for it. Never rejects:
   * the caller that actually needs it awaits {@link getDecoder} and reports
   * the failure there.
   */
  prefetchDecoder(name: keyof L & string): void;
}

/**
 * Ask again for a chunk file that failed. A browser keeps a failed dynamic
 * import in its module map — `import()` of the same URL rejects again with
 * no request at all (Chromium, Firefox) — so the retry asks for the same file
 * under a URL of its own (`?retry=<n>`). A test seam, hence an object; one
 * for every seam on the page.
 *
 * @internal
 */
export const reimport = {
  load: (url: string): Promise<unknown> => import(/* @vite-ignore */ /* webpackIgnore: true */ url),
};

/**
 * The URL a failed dynamic import names, when the browser says (Chromium:
 * "Failed to fetch dynamically imported module: <url>", Firefox: "error
 * loading dynamically imported module: <url>"). Safari names none.
 */
function failedUrlOf(error: unknown): string | undefined {
  for (let e = error, depth = 0; e && depth < 3; e = (e as { cause?: unknown }).cause, depth++) {
    const message = String((e as { message?: unknown }).message ?? e);
    const url = /\b(?:https?|file):\/\/\S+?\.m?js\b/.exec(message)?.[0];
    if (url) return url;
  }
  return undefined;
}

/** `url` (a chunk file, no query of its own) asked for afresh: `?retry=<attempt>`. */
function retryUrl(url: string, attempt: number): string {
  return `${url}${url.includes("?") ? "&" : "?"}retry=${attempt}`;
}

/**
 * The loader for one seam table.
 *
 * @param loaders - The table: one literal `import()` per name.
 * @param readers - Its reader chunks and their words chunk (reader U5): a
 *   reader that loads without this version's `chunkProtocol` is another
 *   version's, and rejects with the foreign-chunk notice; one whose words
 *   can't load rejects with the words chunk's `chunk` notice, under the
 *   reader's name.
 */
export function createSeam<L extends SeamLoaders>(loaders: L, readers?: SeamReaders): Seam<L> {
  type Name = keyof L & string;
  /** In-flight or settled loads, one per name per page. A failure is evicted. */
  const loading = new Map<Name, Promise<unknown>>();
  /** The file a chunk failed to download from, and how many times: what the next attempt asks for again. */
  const failedFiles = new Map<Name, { url: string; attempts: number }>();

  function chunkFailure(name: Name, error: unknown, file?: string): FormatError {
    if ((error as { name?: unknown } | null)?.name === HOST_LINK_ERROR) return foreignChunk(name);
    return new FormatError({
      code: "chunk",
      format: name as FailureFormat,
      url: file ?? `chunks/${name}.js`,
      detail: String((error as { message?: unknown } | null)?.message ?? error),
    });
  }

  function foreignChunk(name: Name): FormatError {
    return new FormatError({
      code: "chunk",
      format: name as FailureFormat,
      url: `chunks/${name}.js`,
      detail: FOREIGN_CHUNK_DETAIL,
    });
  }

  function getDecoder<F extends Name>(name: F): Promise<SeamModules<L>[F]> {
    let pending = loading.get(name) as Promise<SeamModules<L>[F]> | undefined;
    if (!pending) {
      const failed = failedFiles.get(name);
      const load = failed
        ? () => reimport.load(retryUrl(failed.url, failed.attempts)) as Promise<SeamModules<L>[F]>
        : (loaders[name] as () => Promise<SeamModules<L>[F]>);
      const loaded = load().then(
        (library) => {
          failedFiles.delete(name);
          return library;
        },
        (error: unknown) => {
          // Only this load's own entry: a call made after another failure may have started a new one.
          if (loading.get(name) === pending) loading.delete(name);
          // The file as the browser named it (its URL ends at `.js`: a retry's
          // query is not part of it), else the one already known.
          const file = failedUrlOf(error) ?? failed?.url;
          if (file) failedFiles.set(name, { url: file, attempts: (failed?.attempts ?? 0) + 1 });
          throw chunkFailure(name, error, file);
        }
      );
      pending = readers?.names.has(name) ? withWords(name, loaded) : loaded;
      loading.set(name, pending);
    }
    return pending;
  }

  /**
   * A reader chunk's load, joined with its words (reader U5): the words
   * chunk loads beside it, through this seam (one download per page, the
   * same retry), and is registered before the reader's module is handed
   * over. A reader without this version's `chunkProtocol` is from another
   * version (a cached or half-copied `chunks/`, whose chunks still word
   * their own failures, or older) — the same notice as a core-code chunk
   * that found no registry of its version — and that is checked first, so
   * a `chunks/` folder from before U5, which has no words file, still reads
   * as another version's rather than as a missing file. Neither outcome is
   * kept: the next call asks again.
   */
  function withWords<T>(name: Name, loaded: Promise<T>): Promise<T> {
    const words = getDecoder(readers!.words as Name).catch((error: unknown) => {
      // The words chunk's own notice (its file, or "another version"), under
      // the reader's name: it is the reader that can't run.
      const failure = (error as { failure?: FormatError["failure"] } | null)?.failure;
      throw failure ? new FormatError({ ...failure, format: name as FailureFormat }) : chunkFailure(name, error);
    });
    // Only this load's own entry: a call made after it failed may have started another.
    const evict = () => {
      if (loading.get(name) === joined) loading.delete(name);
    };
    // Awaited only after the reader: a rejection meanwhile is not an unhandled one.
    words.catch(() => undefined);
    const joined: Promise<T> = loaded
      .then(async (library) => {
        if ((library as { chunkProtocol?: unknown } | null)?.chunkProtocol !== READER_CHUNK_PROTOCOL) throw foreignChunk(name);
        const { describeFailure, describeNote } = (await words) as { describeFailure: FailureWording; describeNote: NoteWording };
        registerFailureWording(describeFailure);
        registerNoteWording(describeNote);
        return library;
      })
      .catch((error: unknown) => {
        evict();
        throw error;
      });
    return joined;
  }

  function prefetchDecoder(name: Name): void {
    getDecoder(name).catch(() => undefined);
  }

  return { getDecoder, chunkFailure, foreignChunk, prefetchDecoder };
}
