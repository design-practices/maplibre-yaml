---
title: A px measurement of an element placed by a CSS variable bakes in the variable's value; a ResizeObserver will not tell you when it moves
date: 2027-01-01
category: ui-bugs
module: packages/core scrollytelling (story legend placement)
problem_type: ui_bug
component: frontend_stimulus
severity: medium
symptoms:
  - "On a token host opted into after the map drew (data-nolli + nolli.css), the story's pinned legend sat 10 px below the map's chrome corner instead of 8"
  - "e2e/story-legend-gap.spec.ts passed on its branch and in CI, and failed only on a local merge with main after #352 landed"
root_cause: logic_error
resolution_type: code_fix
tags: [css-custom-properties, resize-observer, getboundingclientrect, nolli-corner-gap, chrome-design-system, merge-order, story-legend]
---

# A px measurement of an element placed by a CSS variable bakes in the variable's value; a ResizeObserver will not tell you when it moves

## Problem

`StoryLegend.place()` (`packages/core/src/scrollytelling/story-legend.ts`) stacks the story's
pinned legend one corner gap below the map's own chrome in that corner. It measured the
chrome corner's reach in pixels (`box.bottom - map.top`) and wrote
`top: calc(var(--nolli-corner-gap,10px) + <reach>px)`. From #352 on, the chrome corner is
itself placed by the same variable (`packages/core/src/renderer/chrome-layout.ts`:
`top: calc(var(--nolli-corner-gap,10px) + <controls>px)`), so the measured reach already
contained one gap, frozen at whatever it resolved to at measure time.

## Symptoms

- Opting a page into a token host after the chrome drew (the gap goes 10 → 8 px) moved the
  chrome corner up 2 px, but the legend kept its old reach: it sat 10 px below the corner,
  not 8.
- `e2e/story-legend-gap.spec.ts` was green on PR #359's branch and in its CI matrix, since both
  ran against a `main` without #352. It failed deterministically only on a merge with the
  newer `main`.

## What Didn't Work

- Relying on the existing `ResizeObserver` on the chrome corner to re-place the legend.
  A ResizeObserver reports **size** changes only. A variable change that moves an element
  without resizing it produces no entry, so `place()` never re-ran.
- Trusting the PR's green CI: the run predated the sibling PR (#352) that changed how the
  measured element is positioned.

## Solution

Take the variable's current px value back out of the measurement and put it back as the live
`var()`, so only the part the variable does not govern is frozen:

```ts
// before
controlsExtent = Math.max(controlsExtent, Math.ceil(top ? box.bottom - map.top : map.bottom - box.top));
style.top = `calc(${G} + ${controlsExtent}px)`;

// after (G = "var(--nolli-corner-gap,10px)")
const reach = Math.ceil(top ? box.bottom - map.top : map.bottom - box.top);
// The corner's own `gap` is the same variable, resolved to px now.
if (reach > controlsExtent) extent = `${G} + ${reach - (parseFloat(getComputedStyle(chrome).rowGap) || 0)}px`;
style.top = `calc(${G} + ${extent})`;
```

On a plain page this computes exactly what it did (reach − 10 + 10). On a token host the
legend sits at `corner.bottom + gap` whatever the gap becomes, with no re-measure.

## Why This Works

The measured reach is `gap + controls + cornerHeight`. Of those three, only `gap` changes on
opt-in, and it changes through CSS, not layout events. Once it is expressed as `var()` in the
legend's own inline style, the browser re-resolves it in the same style recalc that moves the
corner, so the two stay in step without JavaScript noticing anything.

## Prevention

- When code measures an element with `getBoundingClientRect()` and writes the number into
  another element's position, check whether any part of the measured offset comes from a CSS
  custom property. If so, subtract its current value (read it from a computed property that
  uses the same variable, such as the element's `gap`) and add it back as `var()`.
- Do not count on `ResizeObserver` to catch a move. If a position must be re-measured on a
  variable change, something has to observe that change explicitly (a class or attribute
  toggle the host controls, say).
- When a sibling PR that touches the same layout merges while yours is still open, rerun your
  browser specs on a local merge with the new `main` (`git merge origin/main` on a throwaway
  branch, rebuild core, `npx playwright test <spec>`) before marking yours ready. A green CI run
  from before the merge says nothing about the combination.
- The regression test is `e2e/story-legend-gap.spec.ts`. It opts in *after* the legend drew
  and measures the gap below whatever the legend stacks under.

## Related

- `docs/solutions/architecture-patterns/css-layer-own-rules-outrank-sub-layers.md`, the other
  layering finding from the same chrome work (ml-djax.5, #352).
- Bead ml-djax.8; PR #359.
