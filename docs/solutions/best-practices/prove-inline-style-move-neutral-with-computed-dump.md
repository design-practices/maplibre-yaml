---
title: Moving chrome from inline styles to a stylesheet; prove neutrality with a full computed-style dump, not spec assertions
date: 2027-01-01
category: best-practices
module: packages/core renderer (chrome stylesheet)
problem_type: best_practice
component: frontend_stimulus
severity: medium
applies_when:
  - "Moving any chrome component's inline style=\"\" into the adopted chrome sheet (renderer/chrome-sheet.ts): legend (#352), params panel (ml-djax.9), next playback and the notice"
  - "Writing a selector for a component that shares a class with another component (the params panel and playback both wear .ml-map-params)"
tags: [chrome-design-system, computed-style, neutrality, revert-layer, specificity, where-selector, playwright, size-budget]
---

# Moving chrome from inline styles to a stylesheet; prove neutrality with a full computed-style dump, not spec assertions

## Context

The chrome design system (ml-djax) moves each component's inline `style=""` into one adopted
stylesheet (`packages/core/src/renderer/chrome-sheet.ts`: each rule in `@layer nolli.base`, plus an unlayered
`revert-layer` copy of the same properties). The promise to pages without the token stylesheet
is "nothing computes differently". Hand-written spec assertions check the handful of properties
the author thought of, and miss the rest: a caption that used to have *no* font-weight of its
own (so page rules reached it) quietly pinned to 400, or a rule that now also matches a sibling
component.

## Guidance

1. **Dump everything, diff it.** A throwaway Playwright spec (kept out of `e2e/`) walks every
   element under the component's root and records `getBoundingClientRect()` plus every property
   of `getComputedStyle()` at the four window sizes `chrome-look.spec.ts` uses, writing JSON to a
   path from an env var. Build core on `main`'s source and dump, build the branch and dump again,
   then diff per element per property. Only a diff of zero counts as neutral. Differences in
   class names alone (a caption gaining `ml-map-params-label`) are expected; report them apart.
   Dump every page that renders a different row kind (for the params panel, `chrome-look.html`
   has layer and boolean rows, `live-update.html` has a range slider).
2. **A selector that excludes a sibling must not add specificity.** Playback also wears
   `.ml-map-params`. `.ml-map-params:not(.ml-map-playback)` is (0,2,0) and would outrank a page's
   `body .ml-map-params` override. `.ml-map-params:where(:not(.ml-map-playback))` keeps it (0,1,0),
   as the legend's rules are. The same applies to qualifiers such as `[data-kind=toggle]`.
3. **"Unstyled before" means no rule now.** When an element used to have no inline style (or had
   it cleared, `caption.style.cssText = ""`), do not give it a rule that restates the browser
   default: the rule's `revert-layer` half would newly shield it from page rules. Scope the rule
   that styles its siblings so it skips it
   (`.ml-map-params-row:where(:not([data-kind=toggle]))>.ml-map-params-label`).
4. **Check the e2e page on every maplibre-gl leg.** The browser matrix runs 4.7.1 to 6.19; below
   5.6 state-driven parameters become a notice, and on `chrome-look.html` the `hour` select
   belongs to playback, not the panel. Read only rows that exist on every leg (layer rows).

## Why This Matters

The first computed-style diff on ml-djax.9 was clean, but only because a hand assertion happened
not to read `font-weight` on checkbox captions. The review found the 400 pin, a behaviour change
no spec covered. A full dump would have shown it only for a page with a `span { font-weight }`
rule, which is why rule 3 is a design rule and not just a test. The `extras.js` chunk sat at its
budget throughout (8,977 of 8,977 B before the review fixes). Sharing the token-host declaration
string between legend and panel (`CHROME_TOKENS` in `chrome-style.ts`) saved 12 B. Size
budgets are never raised in a chrome PR (ml-djax epic notes).

## When to Apply

Every remaining ml-djax slice that moves inline styles into the sheet, and any change to
`chrome-sheet.ts` itself.

## Examples

The ml-djax.9 dump: 17 elements per size on `live-update.html` and the params panel plus
playback on `chrome-look.html`, four sizes each, 0 property differences after the review fixes.
