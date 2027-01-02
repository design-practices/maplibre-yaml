/**
 * @file A time parameter's `{key}` in source URLs, filled renderer-side (ml-nb1.4, U6)
 * @module @maplibre-yaml/core/renderer/time-sources
 *
 * @description
 * A `type: time` parameter names a `state:` key whose value fills `{key}`
 * in a source's `url` or `tiles` (KTD9). Time is not a document diff: the
 * document keeps its template (`getDocument()`, the differ), and the layer
 * manager runs every source spec that enters it — first add, an update's
 * source ops (`reload()` among them), a rebuilt source — through
 * {@link TimeSources.fill}, so the first render fetches the filled URL and
 * an update that changes only a grid's `range:` keeps it. A key change
 * re-targets each source that uses it through the layer manager's existing
 * setters (`setSourceUrl` → the grid manager, a GeoJSON `url:`'s re-read
 * (`retargetPipeline`), `setUrl`, `updateImage`;
 * `setSourceTiles` → `setTiles`), which check `allowedOrigins` on the
 * filled URL. Writes in one burst coalesce: the re-target runs once, a
 * microtask later, with the last value (the live-documents rule: the
 * newest write wins). A playback tick therefore costs one state write.
 *
 * After a source is filled with a new value, the next value's spec (in
 * the parameter's order, wrapping) goes to `prefetch` (U7, KTD10), which
 * warms the grid cache, so a step usually lands on a decoded frame. Each
 * re-target reports when it has settled, and {@link TimeSources.whenSettled}
 * answers for the latest write (what playback awaits before its next step).
 *
 * Only a declared time key fills; any other `{word}` — MapLibre's `{z}`,
 * `{x}`, `{y}` and the rest, or an author's typo, which the parser warned
 * about — stays as written. The value goes in verbatim, not URL-encoded:
 * the author wrote the values to fit the URL.
 */

import { fillTemplates, templateKeys, urlsOf } from "../utils/time-templates";

type Spec = Record<string, unknown>;

/** What identifies a filled spec's URLs: equal means the source has nothing new to fetch. */
const urlsKey = (spec: Spec) => JSON.stringify(urlsOf(spec));

/** Which sources use which time keys, and their re-targeting: see {@link timeSources}. */
export interface TimeSources {
  /**
   * The spec to use for `sourceId`, its time keys filled with their current
   * values, remembering the template; a spec without any is passed on and
   * the source no longer follows a key.
   */
  fill<T>(sourceId: string, spec: T): T;
  /** `key`'s value changed: re-target the sources using it, once this burst of writes is over. */
  changed(key: string): void;
  /** A source left the map (removed, or about to be registered anew). */
  forget(sourceId: string): void;
  /**
   * The templates as they are now, put back by the function returned: an
   * update that is not applied (it threw, or fell back to a rebuild) leaves
   * the applied document's templates, though its operations filled some
   * sources from the next document's (ml-91wu).
   */
  save(): () => void;
  /**
   * Resolves once every source the latest write re-targeted has settled
   * (loaded, failed or been refused), and every templated source's first
   * frame asked for before it, with the ids of those whose re-targeted
   * frame failed or was refused; at once when nothing is in flight.
   */
  whenSettled(): Promise<string[]>;
}

/**
 * The layer manager's {@link TimeSources} (see the file comment): `value`
 * answers a time key's current value (`undefined` for any other word),
 * `retarget` hands a source's template back to the manager's setters,
 * which fill it again, and resolves once it has settled (false: the frame
 * failed or was refused); `next` answers the value after the current one,
 * and `prefetch` is handed a source's spec filled with it; `loaded`
 * answers when a source first filled has its first frame (settled either
 * way), which {@link TimeSources.whenSettled} waits for too. (A closure
 * rather than a class: the entry carries it, and a closure's names minify.)
 */
export function timeSources(
  value: (key: string) => string | undefined,
  retarget: (sourceId: string, template: Spec) => Promise<boolean>,
  next: (key: string) => string | undefined = () => undefined,
  prefetch: (sourceId: string, spec: Spec) => void = () => undefined,
  loaded: (sourceId: string, spec: Spec) => unknown = () => undefined
): TimeSources {
  /** Sources whose `url`/`tiles` name a time key: the template, the keys it names, its URLs as last filled. */
  const templates = new Map<string, { spec: Spec; keys: string[]; urls: string }>();
  /** Specs `fill` made: filled already, passed on as they are (a setter calling another). */
  const made = new WeakSet<object>();
  /** Keys written since the last re-target; non-empty while one is scheduled. */
  let dirty = new Set<string>();
  /** The latest write's re-targets, settled: the ids whose frame failed or was refused. */
  let settled: Promise<string[]> = Promise.resolve([]);
  /**
   * The first frames of the sources first filled so far, settled either
   * way: every re-target round waits for them too, so playback's first
   * step (after the load's default write) waits for the first frame.
   */
  let first: Promise<false> = Promise.resolve(false);
  const flush = () => {
    const keys = dirty;
    dirty = new Set();
    const round: Array<Promise<string | false>> = [first];
    for (const [sourceId, template] of templates) {
      // The same URLs (a write of the current value, a default landing on the seed it was filled with): nothing to fetch.
      if (template.keys.some((key) => keys.has(key)) && urlsKey(fillTemplates(template.spec, value)) !== template.urls) {
        round.push(retarget(sourceId, template.spec).then((ok) => !ok && sourceId, () => sourceId));
      }
    }
    return Promise.all(round).then((ids) => ids.filter((id): id is string => id !== false));
  };
  /** Each of `template`'s keys one value ahead (the others as they are), unless that is the frame it shows. */
  const ahead = (sourceId: string, template: Spec, keys: string[]) => {
    const now = urlsKey(fillTemplates(template, value));
    for (const key of keys) {
      const to = next(key);
      const spec = to === undefined ? undefined : fillTemplates(template, (k) => (k === key ? to : value(k)));
      if (spec && urlsKey(spec) !== now) prefetch(sourceId, spec);
    }
  };
  return {
    fill(sourceId, spec) {
      if (typeof spec !== "object" || spec === null || made.has(spec)) return spec;
      const out = fillTemplates(spec, value);
      const keys = [...templateKeys(spec as Spec)].filter((key) => value(key) !== undefined);
      const before = templates.get(sourceId)?.urls;
      templates.delete(sourceId);
      if (out !== spec) {
        made.add(out as object);
        const urls = urlsKey(out as Spec);
        templates.set(sourceId, { spec: spec as Spec, keys, urls });
        // A new frame: the next one is fetched ahead, once this frame's own load has started.
        if (urls !== before) queueMicrotask(() => ahead(sourceId, spec as Spec, keys));
        // A source new to the map: its first frame (asked for once the caller has added it) is waited for.
        if (before === undefined) {
          const prev = first;
          first = Promise.resolve()
            .then(() => loaded(sourceId, out as Spec))
            .then(() => prev, () => prev);
        }
      }
      return out;
    },
    changed(key) {
      if (dirty.size === 0) settled = new Promise((resolve) => queueMicrotask(() => resolve(flush())));
      dirty.add(key);
    },
    whenSettled: () => settled,
    forget(sourceId) {
      templates.delete(sourceId);
    },
    save() {
      const saved = new Map(templates);
      return () => {
        templates.clear();
        for (const [sourceId, template] of saved) templates.set(sourceId, template);
      };
    },
  };
}
