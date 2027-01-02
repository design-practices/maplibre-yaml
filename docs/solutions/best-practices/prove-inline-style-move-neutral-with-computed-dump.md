---
title: Moving chrome from inline styles to a stylesheet; prove neutrality with a full computed-style dump, not spec assertions
date: 2027-01-01
last_updated: 2027-01-02
category: best-practices
module: packages/core renderer (chrome stylesheet)
problem_type: best_practice
component: frontend_stimulus
severity: medium
applies_when:
  - "Moving any chrome component's inline style=\"\" into the adopted chrome sheet (renderer/chrome-sheet.ts): legend (#352), params panel (ml-djax.9), playback (ml-djax.10), the notice (ml-djax.12), next popups"
  - "Writing a selector for a component that shares a class with another component (the params panel and playback both wear .ml-map-params)"
  - "Folding a declaration into a broader rule to save bytes, or writing a hostile-page e2e for a component whose inline styles were conditional"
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
4. **Run the dump with hostile.css loaded too, and match elements by position, not class.** A
   clean page cannot show rule 3 being broken; only a page rule on the property can. Dump each
   page clean and with `examples/verification/chrome-spike/hostile.css`, and key each element by
   root index, element index and tag: the slice itself adds classes (playback's row and button
   group gained `ml-map-playback-row` and `-group`), so keying by class pairs nothing.
5. **Do not fold a declaration into a broader rule when one element never had it.** To save a
   selector on ml-djax.10, the ends' radius was folded into the rule for every button and reset
   in the `+*` rule (`border-radius:0`). That computes the same on a clean page, but it gives the
   middle (play) button, which never had a radius of its own, a shielded `0`. The hostile dump
   caught it (`border-radius` 999px on main, 0 on the branch). Only the first and last buttons
   get radius rules (`packages/core/src/renderer/playback-control.ts`, `PLAYBACK_RULES`).
6. **A hostile e2e injects rules only on what was unconditionally inline.** Playback's
   opacity was inline only while a button was disabled (`off()` cleared it otherwise), and
   hostile.css's `button { min-width; min-height }` were never inline. Both reach the buttons on
   main too, so a `hostile equals clean` assertion that includes them fails for base behaviour.
   Inject on the unconditional properties, read a never-inline property as a positive control,
   and where a part legitimately stays page-reachable (the middle button's radius), assert that
   it is reached and compare the rest (`e2e/chrome-sheet.spec.ts`, "bare page rules change none
   of playback's formerly-inline properties"). Read conditional state in a real browser
   separately: the anatomy test jumps to the first value and reads 0.45/default on the disabled
   step-back.
7. **Check the e2e page on every maplibre-gl leg.** The browser matrix runs 4.7.1 to 6.19; below
   5.6 state-driven parameters become a notice, and on `chrome-look.html` the `hour` select
   belongs to playback, not the panel. Read only rows that exist on every leg (layer rows).

## Why This Matters

The first computed-style diff on ml-djax.9 was clean, but only because a hand assertion happened
not to read `font-weight` on checkbox captions. The review found the 400 pin, a behaviour change
no spec covered. A full dump would have shown it only for a page with a `span { font-weight }`
rule, which is why rule 3 is a design rule and not just a test. The `extras.js` chunk sat at its
budget throughout (8,977 of 8,977 B before the review fixes). Sharing the token-host declaration
string between legend and panel (`CHROME_TOKENS` in `chrome-style.ts`) saved 12 B. At the time,
chrome PRs never raised a budget; since the maintainer's 2027-01-01 size rule (plan
2026-12-28-002 §8) a correct slice that exceeds one raises the record to the measured value
instead, as ml-djax.11 did to restore the hooks #364 cut.

## When to Apply

Every remaining ml-djax slice that moves inline styles into the sheet, and any change to
`chrome-sheet.ts` itself.

## Examples

The ml-djax.10 dump (playback, stacked on #364): `chrome-look.html` and
`effects/shadows.html?scene=seam&time=1` (which needs `packages/effects` built), clean and with
hostile.css, four sizes: 16 scenarios, 592 element reads. After the rule-5 fix the only
difference is the icon svg's `vertical-align` (-1px to baseline), removed on purpose as dead in
a grid item; no box moved.

The ml-djax.9 dump: 17 elements per size on `live-update.html` and the params panel plus
playback on `chrome-look.html`, four sizes each, 0 property differences after the review fixes.

The ml-djax.12 dump (the map notice, stacked on #369): `chrome-look.html`,
`student-errors/data-kinds.html` and `cloud-native/errors.html`, four sizes, clean and with
hostile.css plus bare element rules on every formerly inline property, and a touch context
(`browser.newContext({ isMobile: true, hasTouch: true })`, where `pointer: coarse` matches).
The touch context is what checks a `matchMedia` read that was moved into an `@media` rule.
That is 26 scenarios and 0 differences. One trap: `errors.html` lists its async failures
in arrival order, which differs between runs, so a positional key pairs the wrong lines.
Compare the fixed parts (root, title, details, list, button) by position, and the items,
code spans and links as a sorted multiset of their size-independent properties.

The ml-djax.16 dump (the loading label, on main at 04e3f169): `cloud-native/fit-framed.html`,
`cloud-native/story.html` and `chrome-look.html`, four sizes, clean, with hostile.css, and with
bare `div` rules on every formerly inline property. That is 36 scenarios, the label's rect plus
every computed property, and 0 differences. The label shows only while the map loads, so the
dump holds the basemap style (`page.route` on `configs/local-style.json`) until it is read. A
trap in the hostile e2e: the label is a div centred on a div, so a bare `div { padding }` or a
`letter-spacing` positive control moves it through its ancestors or its own width, not through
the guard. Set the bare padding to the ancestors' own (0), and use a positive control that
moves nothing (`opacity`).
