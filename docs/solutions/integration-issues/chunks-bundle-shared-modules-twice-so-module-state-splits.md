---
title: Each on-demand chunk bundles a shared module whole, so module-level state splits (a second chrome sheet per document)
date: 2027-01-02
category: integration-issues
module: packages/core on-demand chunks (chunks/extras.js, chunks/messages.js) and renderer/chrome-sheet.ts
problem_type: integration_issue
component: tooling
severity: medium
symptoms:
  - "A module imported by two on-demand chunks exists twice in dist: its constants appear once in each built chunk"
  - "Module-level state (a cached CSSStyleSheet, an accumulated CSS string) is per chunk, not per document"
  - "The map notice (messages chunk) would have adopted a second chrome stylesheet beside the legend's (extras chunk)"
  - "addChromeRules skipped plain rules when the same text had already been added inside an @media block"
root_cause: scope_issue
resolution_type: code_fix
tags: [chunks, tsup, code-splitting, module-state, symbol-for, adopted-stylesheets, chrome-design-system, dedupe]
---

# Each on-demand chunk bundles a shared module whole, so module-level state splits

## Problem

`packages/core/src/renderer/chrome-sheet.ts` kept the chrome's one adopted stylesheet in module variables
(`let css`, `let sheet`). Until ml-djax.12 only the extras chunk imported it. Moving the map
notice (`packages/core/src/components/map-notice.ts`, built into `packages/core/dist/chunks/messages.js`) onto the sheet gave the module a
second importer in another chunk. Each on-demand chunk is built as a self-contained bundle,
so each gets its own copy of the module with its own state. The result would have been two
adopted sheets per document, against the design rule of one sheet per document (brainstorm §4c).

## Symptoms

- `grep -c "0 0 0 2px rgba(0,0,0,0.1)" dist/chunks/extras.js dist/chunks/messages.js` printed 1
  for each chunk: the `chrome-style.ts` constants were already duplicated, with no shared chunk file.
- Nothing failed visibly. Two sheets in the same layer cascade much as one does, and the
  existing e2e test filtered sheets by `.maplibre-legend`, so a second notice-only sheet would
  have passed it.

## What Didn't Work

Relying on the build to share the module. `tsup.config.ts` is outside the chrome stream's
ownership, and the chunks are deliberately whole so each downloads in one request.

## Solution

Keep the state on the realm, not in the module (`packages/core/src/renderer/chrome-sheet.ts`),
using the `Symbol.for` slot idiom `plugins.ts` and the hosts already use:

```ts
type SheetState = { css: string; added: Set<string>; sheet?: CSSStyleSheet; style?: HTMLStyleElement };
const realm = globalThis as { [key: symbol]: SheetState | undefined };
const KEY = Symbol.for("maplibre-yaml.chrome-sheet");

export function addChromeRules(rules: ChromeRule[], media?: string): void {
  const state = (realm[KEY] ??= { css: "", added: new Set() });
  // ...build text; wrap in `@media ${media}{…}` when given...
  const fresh = !state.added.has(text);   // was: !css.includes(text)
  // ...
}
```

The second trap surfaced in the unit's code review (ml-djax.12). The old dedupe, `!css.includes(text)`, is a
substring test. Once the notice added rules inside `@media (pointer:coarse){…}`, the same rules
added later without the condition would be "found" inside the media block and skipped.
A `Set` of exact texts fixes it.

Tests:

- Unit (`packages/core/tests/renderer/chrome-sheet.test.ts`): `vi.resetModules()` then
  `await import("../../src/renderer/chrome-sheet")` yields a second module instance, which
  stands in for the other chunk's copy. Both copies' rules land in one `<style>`. A second
  test adds rules under a media condition and then plainly, and expects both.
- e2e (`e2e/chrome-sheet.spec.ts`): the adopted sheet holding `.ml-map-notice-dismiss` also
  holds `.maplibre-legend` and `.ml-map-playback-row`, and exactly one sheet matches.

## Why This Works

The two chunk copies run in the same realm, so `globalThis` and `Symbol.for`'s global registry
are shared between them, while module scope is not. One state object means one `CSSStyleSheet`,
adopted once. The copy is still shipped twice: the module costs the messages chunk 274 B gzip
(measured by cutting it from the built chunk), recorded as a size-budget raise
(`packages/core/size-budgets.json`, `chunks/messages.js`).

## Prevention

- Before a second on-demand chunk imports a module, grep the built chunks for one of its
  strings. If it appears in both, any module-level state in it is per chunk.
- Put cross-chunk singletons on a `Symbol.for` key. An unversioned key is shared by two
  different library versions on one page too, which for order-sensitive CSS is a risk left
  open on ml-djax.12.
- Dedupe appended text by identity (`Set`), never by `includes` on the accumulated string.
- Make a "one sheet" e2e assertion select on the new rules, not only on the old ones.

Related: `docs/solutions/best-practices/prove-inline-style-move-neutral-with-computed-dump.md`
(the neutrality method used on the same unit),
`docs/solutions/architecture-patterns/css-layer-own-rules-outrank-sub-layers.md`.

## Update: once the entry imports the module, the chunks stop carrying it (ml-djax.16)

Moving the loading label (drawn by the CDN entry) onto the sheet put `renderer/chrome-sheet.ts`
in `register.browser.js`. The core chunks then read the entry's copy through the host link
(`scripts/host-link.ts`: a core chunk imports an entry-owned module from the registry the entry
publishes), so the module left `chunks/extras.js` (-268 B) and `chunks/messages.js` (-266 B),
and the entry grew +364 B. "Each chunk bundles its own copy" holds only for modules the entry
does not own. The `Symbol.for` slot stays as a safeguard for any second copy on one page.
