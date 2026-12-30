/**
 * @file Capability policy — what a document may do, where it is being compiled
 * @module @maplibre-yaml/core
 *
 * @description
 * Two facts decide what a document is allowed to produce, and neither is a
 * property of the document itself:
 *
 * - **What runtime will render it.** `state:` needs maplibre-gl 5.6.0; below
 *   that it has to be compiled away rather than emitted.
 * - **Who authored it.** A developer writing YAML in their own repository and a
 *   collaborator typing into a shared editor are the same document format and
 *   completely different trust situations.
 *
 * Keeping both out of the schema is deliberate. A document validates identically
 * everywhere; only its *projection* differs. That is what lets one artifact be
 * checked once in CI and then compiled differently for a trusted build and an
 * untrusted room, and it is why `--with-fallbacks` can degrade rather than fail.
 *
 * This lives at the package root rather than inside the emitter because the
 * same policy gates parse, render, and emit — the `!html` escape and the URL
 * scheme allowlist are enforced at render time in a browser, not at compile
 * time. Two copies would let default-deny hold on one path and not the other.
 */

/**
 * Where a document came from, and therefore how much it is trusted.
 *
 * @remarks
 * Named after the authoring situation rather than a permission level, because
 * the situation is what a host actually knows. A host wiring this up asks "is
 * this document from my repo or from a user?", not "should this be level 2".
 */
export type TrustContext =
  /** Authored in the host's own codebase, by someone who could edit the host. */
  | "trusted"
  /** Authored by someone other than whoever renders it. Treat as hostile. */
  | "untrusted";

/** The maplibre-gl release that introduced `state` and `global-state`. */
export const STATE_RUNTIME_FLOOR = "5.6.0";

/** The maplibre-gl release that introduced `Map#setTerrain` (3D terrain). */
export const TERRAIN_RUNTIME_FLOOR = "2.2.0";

/** The maplibre-gl release that introduced the style-spec `sky` (`Map#setSky`). */
export const SKY_RUNTIME_FLOOR = "4.5.0";

/** The maplibre-gl release that introduced globe projection (`Map#setProjection`). */
export const GLOBE_RUNTIME_FLOOR = "5.0.0";

/**
 * The earliest maplibre-gl that knows the `color-relief` layer type (U14).
 * Below it the renderer skips such layers with one warning (declared
 * absence) and emit for a lower `--target` reports them as lossy.
 */
export const COLOR_RELIEF_RUNTIME_FLOOR = "5.6.0";

/**
 * The earliest maplibre-gl that draws the `flow` and `field` layer types
 * (ml-nb1.3): the custom-layer contract with `projectTile()` and the globe.
 * Below it, or without WebGL2, the renderer skips such layers with one
 * warning. On 5.x the globe/mercator transition pops instead of easing
 * (MapLibre #8169, fixed in 6.4.1); that is documented, not gated.
 */
export const FLOW_RUNTIME_FLOOR = "5.0.0";

/**
 * The earliest maplibre-gl a `3d-tiles` layer is drawn on (ml-3mwb.7.17):
 * custom-layer render arguments (`defaultProjectionData`, `shaderData`) the
 * renderer decomposes into a camera, and the globe. Below it the layer's
 * `fallback:` renders with one notice. The effects globe floor too (KTD9).
 */
export const TILES_RUNTIME_FLOOR = "5.24.0";

/**
 * The earliest maplibre-gl that knows the `fill-layer-blend`,
 * `line-layer-blend` and `raster-layer-blend` paint properties (style-spec
 * 26.8). Below it the renderer drops the key with one notice per layer —
 * MapLibre would otherwise refuse the whole layer as an unknown property —
 * and emit for a lower `--target` reports it as lossy.
 */
export const LAYER_BLEND_RUNTIME_FLOOR = "6.18.0";

/**
 * The earliest maplibre-gl that knows the experimental `sparse` vector
 * source option (a missing tile is sliced from an ancestor). Below it the
 * renderer drops the key with one notice per source, and emit for a lower
 * `--target` reports it as lossy.
 */
export const SPARSE_SOURCE_RUNTIME_FLOOR = "6.17.0";

/**
 * The maplibre-gl release whose `Map` constructor takes `globalState`
 * (ml-vwz). From here the renderer passes a document's `state:` defaults at
 * construction, so the first frame already reads them; below it (and for
 * live updates on any version) `setGlobalStateProperty` applies them.
 */
export const GLOBAL_STATE_OPTION_RUNTIME_FLOOR = "6.14.0";

/**
 * The maplibre-gl release whose `dragRotate` option and
 * `DragRotateHandler.enable` take `DragRotateOptions` — `{ around:
 * 'pointer' }` or `{ around: 'center', movement: 'circular' | 'linear' }`
 * (ml-vwz). Below it the renderer passes `true`, so the map still rotates,
 * and warns.
 */
export const DRAG_ROTATE_OPTIONS_RUNTIME_FLOOR = "6.15.0";

/**
 * The maplibre-gl release whose `maxBounds` / `setMaxBounds` take an open
 * longitude, `[-Infinity, south, Infinity, north]` — "an unconstrained
 * longitude range, with finite latitude limits" (ml-vwz). Below it an
 * infinite longitude breaks the constrain maths, so the renderer closes the
 * longitude at ±180 (the latitude limit still holds) and warns.
 */
export const MAX_BOUNDS_OPEN_LONGITUDE_RUNTIME_FLOOR = "6.16.0";

/**
 * The maplibre-gl release that introduced `Map#setVerticalFieldOfView` /
 * `getVerticalFieldOfView` (ml-7w4k), which `config.verticalFieldOfView`
 * goes through: MapLibre has no field-of-view `MapOptions` key. Below it
 * (maplibre-gl 4 has only a private `transform._fov`) the renderer leaves
 * MapLibre's default field of view and warns once.
 */
export const VERTICAL_FIELD_OF_VIEW_RUNTIME_FLOOR = "5.0.0";

/**
 * The maplibre-gl release that draws MLT tiles with 64-bit integer columns
 * (maplibre-gl #9205 returns int64 and uint64 properties as numbers). Below
 * it MapLibre's worker decodes them as BigInt and every tile fails; the
 * renderer turns those failures into one notice per source naming the fix.
 */
export const MLT_INT64_RUNTIME_FLOOR = "6.21.0";

export interface CapabilityPolicy {
  /**
   * Target maplibre-gl version, as a semver string.
   *
   * @remarks
   * Undefined means "assume the floor is not met" rather than "assume it is".
   * A caller who has not said which runtime they target is not making a claim
   * about it, and guessing generously produces a style that validates in CI
   * and renders blank in production.
   */
  target?: string;
  trust: TrustContext;
  /**
   * Raw markup via the `!html` tag. Denied by default in untrusted contexts.
   */
  allowHtml?: boolean;
  /**
   * The origins the document's URLs may point at. Undefined means
   * unrestricted: no URL is checked.
   *
   * @remarks
   * Each entry is an origin, `scheme://host[:port]`
   * (`"https://tiles.example.com"`, `"wss://live.example.com"`); a path on
   * an entry is ignored, there are no wildcards, and an entry without a
   * scheme is ignored. A URL is allowed when it is on one of them or on the
   * page's own origin, as {@link allowsOrigin} decides.
   *
   * `MapRenderer` checks these URLs before their request starts or an
   * update re-targets it: a source's `url`, `tiles`, `urls`, GeoJSON `data`
   * URL and `stream.url` (so its polls, stream and cloud-native reads); a
   * basemap style URL, a Protomaps basemap's `pmtiles` / `glyphs` /
   * `sprite`, and an inline style's `glyphs`, `sprite`, `font-faces`, source
   * URLs, and the URL-like strings under its root keys outside the style
   * spec (a `scheme:/` or `scheme:\`, a fetchable scheme such as `https:`
   * or `data:`, a leading `//`, `\\` or `/\`, or any backslash or control
   * character; read 64 levels deep, the basemap refused past that) —
   * defence in depth, as MapLibre ignores such keys today; `images:`;
   * marker icons; popup `src:` images; and an effect's texture URLs, through
   * `MapRenderer#refuseUrl`, which `<ml-map>` passes to the effects host
   * (`EffectsAttachOptions.refuseUrl`). A refused URL fails only its own
   * source, through `onError` like a 404, and the rest of the map draws.
   * `resolveStacSources` takes the same policy for the catalog documents it
   * reads and the asset it picks.
   *
   * A document-level guard, not a network policy: redirects are followed
   * to any origin, URLs inside a file fetched from an allowed origin (a
   * style, a TileJSON) are not checked, nor is `!html` popup markup a
   * policy allows or a Protomaps basemap's RTL text plugin. `<ml-map>`
   * (and the Astro `Map` / `FullPageMap`) take the list from their
   * `allowed-origins` attribute (ml-wzd); `<ml-scrollytelling>` passes none.
   * Enforcement the browser applies to every request is a page's
   * Content-Security-Policy (`connect-src`, `img-src`, `media-src`).
   */
  allowedOrigins?: string[];
  /**
   * Force `state:` to compile away even when the target runtime supports it.
   *
   * @remarks
   * `state` and `global-state` are maplibre-gl JS only — as of style-spec
   * 24.8.5, Android and iOS are still open issues — so a style emitted with
   * `state` intact does not render on maplibre-native at any version. A caller
   * who needs the emitted artifact to be portable across renderers sets this,
   * and the runtime gate inlines the defaults as it would for an old JS target.
   * Default is off: keeping `state` is right for the common JS case, and this
   * makes full portability reachable without making it the default.
   */
  inlineState?: boolean;
}

/** Where a page's allowed origins are set, as a refusal names them (the list itself: `allowedOrigins`). */
export const ALLOWED_ORIGINS_WORDS =
  "the page's allowed origins (`allowed-origins` on <ml-map>, `allowedOrigins` on the Astro components)";

/** The policy that applies when a host has not supplied one. */
export const DEFAULT_POLICY: CapabilityPolicy = { trust: "untrusted" };

/** Compare dotted numeric versions. Returns true when `version` >= `floor`. */
export function meetsVersion(version: string | undefined, floor: string): boolean {
  if (!version) return false;
  const clean = version.replace(/^[^\d]*/, "");
  const parse = (v: string) => v.split(".").map((p) => Number.parseInt(p, 10) || 0);
  const [a, b, c] = parse(clean);
  const [x, y, z] = parse(floor);
  if ((a ?? 0) !== (x ?? 0)) return (a ?? 0) > (x ?? 0);
  if ((b ?? 0) !== (y ?? 0)) return (b ?? 0) > (y ?? 0);
  return (c ?? 0) >= (z ?? 0);
}

/**
 * A runtime floor as every notice words it: `maplibre-gl 5.6 or later (this
 * page runs 4.7.1)` — the floor as major.minor, the running version when
 * known. The caller writes the verb ("needs " / "need ").
 */
export function floorText(floor: string, running?: string): string {
  return `maplibre-gl ${floor.replace(/\.\d+$/, "")} or later${running ? ` (this page runs ${running})` : ""}`;
}

/** Whether the target runtime can carry `state:` through to the emitted style. */
export function supportsState(policy: CapabilityPolicy): boolean {
  if (policy.inlineState) return false;
  return meetsVersion(policy.target, STATE_RUNTIME_FLOOR);
}

/**
 * Whether raw markup is permitted.
 *
 * @remarks
 * Default-deny in untrusted contexts, and an explicit `allowHtml: true` is
 * honored there — a host that has its own sanitizer is entitled to say so. The
 * default is what matters: a host that has thought about none of this gets the
 * safe behavior rather than the convenient one.
 */
export function allowsHtml(policy: CapabilityPolicy): boolean {
  if (policy.allowHtml !== undefined) return policy.allowHtml;
  return policy.trust === "trusted";
}

/**
 * Whether the document may dispatch a named event to a host-supplied handler
 * (the `emit` interaction's host hook).
 *
 * @remarks
 * Default-deny, and — unlike {@link allowsHtml} — with no per-policy override
 * field. A host hook hands control to code the host wrote; the only situation in
 * which that is safe is one where the document author *is* the host, which is
 * exactly `trust: "trusted"`. An untrusted document that names an event finds
 * the gate shut and the interaction inert, so a projected-for-an-untrusted-room
 * artifact carries no live callback into the page. There is no `allowHostHook`
 * override on purpose: an author who could set it could also set
 * `trust: "trusted"`, and collapsing the two keeps one dial instead of two that
 * can disagree.
 */
export function allowsHostHook(policy: CapabilityPolicy): boolean {
  return policy.trust === "trusted";
}

/**
 * A URL's origin: resolved against the page (`document.baseURI`), with a
 * `pmtiles://` / `cog://` wrapper read as the file URL inside it. `""` for a
 * relative URL with no page to resolve against (Node); `"null"` when it has
 * none (unparseable, `file:`, an unknown scheme).
 */
export function originOf(url: string): string {
  url = url.trim().replace(/^(pmtiles|cog):\/\//i, "");
  // A control character the URL parser keeps but a sink strips before
  // requesting (`ht\x01tps://…` reads as a relative path here): fail closed.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001F\u007F-\u009F]/.test(url)) return "null";
  try {
    return new URL(url, typeof document === "undefined" ? undefined : document.baseURI).origin;
  } catch {
    return /^[a-z][a-z\d+\-.]*:/i.test(url) ? "null" : "";
  }
}

/**
 * Whether the document may point a request at this URL under
 * `policy.allowedOrigins`.
 *
 * @remarks
 * - No `allowedOrigins`: always.
 * - A `data:` URL: allowed where it is a leaf (nothing is requested), refused
 *   where it is a `container` — a style, a TileJSON, a sprite or a glyphs
 *   template — whose contents could name further URLs this check never sees.
 * - A URL with a control character in it (a sink may strip it before
 *   requesting, so it would not be the URL checked) is refused.
 * - A `pmtiles://` or `cog://` URL is checked as the file URL it wraps.
 * - A relative URL is resolved against the page (`document.baseURI`) and
 *   checked like any other; with no page to resolve against (Node) it is
 *   the host's own and allowed.
 * - The page's own origin is always allowed. Otherwise the URL's origin
 *   (scheme, host and port, as `URL#origin` gives it, so `wss:` and
 *   `https:` differ, and a `blob:` URL has the origin of the page that made
 *   it) must equal one entry's. An entry that doesn't start with a scheme
 *   is ignored ({@link isOriginEntry}).
 * - A URL with no origin to compare (unparseable, `file:`, an unknown
 *   scheme) is refused.
 */
export function allowsOrigin(policy: CapabilityPolicy, url: string, container = false): boolean {
  const list = policy.allowedOrigins;
  if (!list) return true;
  if (/^\s*data:/i.test(url)) return !container;
  const origin = originOf(url);
  if (origin === "") return true;
  if (origin === "null") return false;
  if (typeof location !== "undefined" && origin === location.origin) return true;
  return list.some((entry) => isOriginEntry(entry) && originOf(entry) === origin);
}

/**
 * Whether an `allowedOrigins` entry is usable: it starts with a scheme
 * (`https://…`) and has no `*` (there are no wildcards: `https://*.a.org`
 * would never match, so it is reported, not silently kept). Any other
 * entry is ignored, never resolved — a protocol-relative `//host` or a
 * bare `host` would resolve against the page or its `<base href>`,
 * possibly to another origin.
 */
export function isOriginEntry(entry: unknown): boolean {
  return typeof entry === "string" && /^\s*[a-z][a-z\d+\-.]*:\/\/[^*]*$/i.test(entry);
}

/**
 * The first of `urls`, then of `containers` (URLs of files that name
 * further URLs: a `data:` one is refused), that {@link allowsOrigin}
 * refuses — non-strings skipped — as the error its source reports: `name`
 * `OriginRefused`, `url` the URL as the document gave it, and a message
 * naming its origin. Undefined when every one is allowed.
 */
export function originRefusal(
  policy: CapabilityPolicy | undefined,
  urls: Iterable<unknown>,
  containers: Iterable<unknown> = []
): (Error & { url: string }) | undefined {
  if (!policy?.allowedOrigins) return undefined;
  for (const [list, container] of [[urls, false], [containers, true]] as const) {
    for (const url of list) {
      if (typeof url !== "string" || allowsOrigin(policy, url, container)) continue;
      const data = /^\s*data:/i.test(url);
      const origin = originOf(url);
      const shown = data && url.length > 60 ? `${url.slice(0, 60)}…` : url;
      return Object.assign(
        new Error(
          `\`${shown}\` wasn't requested: ` +
            (data
              ? `a \`data:\` URL here can name further URLs, which ${ALLOWED_ORIGINS_WORDS} can't check.`
              : `${origin === "null" ? "it has no origin to find in" : `its origin, ${origin}, isn't in`} ${ALLOWED_ORIGINS_WORDS}.`)
        ),
        { name: "OriginRefused", url }
      );
    }
  }
  return undefined;
}
