---
title: Fitting a chrome slice into the extras.js gzip budget without raising it
date: 2027-01-01
last_updated: 2027-01-01
category: best-practices
module: packages/core renderer (extras chunk)
problem_type: best_practice
component: tooling
severity: medium
applies_when:
  - "A chrome slice (ml-djax) moves inline styles into the chrome sheet and chunks/extras.js goes over its size-budgets.json limit"
  - "Any change to the extras chunk that must not raise a recorded budget"
tags: [size-budget, gzip, extras-chunk, chrome-design-system, css-in-js, minification]
---

# Fitting a chrome slice into the extras.js gzip budget without raising it

> **Superseded in part (maintainer, 2027-01-01).** During the package-map refactor, size
> budgets are recorded rather than designed around (`docs/plans/2026-12-28-002-package-map-and-upstream.md`
> §8, "Size budgets during the refactor"). No unit drops a part, reshapes a design or API, or
> bends code to fit a budget; a correct unit that exceeds one raises its record in
> `packages/core/size-budgets.json` to the measured value and records which budget, the old and
> new numbers and what the bytes are, in the PR body and the bead. ml-djax.11 did exactly that:
> it restored the two hooks #364 had cut to fit (the notice's `data-part="notice"`, a layer row's
> `data-kind="layer"`) and raised the extras record from 8,465 to 9,000. What still holds below:
> measure rather than guess, and take the byte wins that are also code improvements. What no
> longer holds: "never raise", "fit, not raise", and trading hooks or design for bytes.

## Context

`packages/core/size-budgets.json` caps each chunk at its recorded size plus
`max(3%, 512 B)` gzip-9 (`packages/core/tests/size-budgets.test.ts`). The built `packages/core/dist/chunks/extras.js` was recorded at 8,465
B, so its limit is 8,977. After the legend (#352) and the params panel (#364) it sat at 8,965.
At the time, chrome PRs never raised a budget (ml-djax epic notes; superseded, see above). Moving playback's inline styles into the
sheet (ml-djax.10) first built at 9,055, 78 B over. Rule arrays add novel bytes: selectors,
`:where()` qualifiers, `data-part` assignments and class names. Removing the inline `cssText`
strings barely offsets them, because the declarations move rather than disappear.

## Guidance

Measure, do not guess. Build core and gzip the chunk after every change
(`node -e` with `zlib.gzipSync(..., {level: 9})` on `packages/core/dist/chunks/extras.js`). For a
quick estimate before a rebuild, edit the built file's text in memory and re-gzip it.

What paid on ml-djax.10 (gzip-9 deltas, measured one at a time):

| Change | Delta |
|---|---|
| A `setName(el, text)` helper for the five `aria-label` + `title` pairs (two read the attribute back) | -47 B |
| Removing a dead inline style: the icon svg's `vertical-align` (a grid item, so it never applied) | -15 B |
| The toggle's icon drawn once, by `render()` (the constructor drew one that `render()` replaced) | -8 B |
| The menu rule keyed on `:where(:last-child)`, a string already in the chunk, instead of `[data-part=menu]` | -6 B |
| Rule order chosen by trying every pairwise swap on the built chunk and re-gzipping | -6 B |

What did not pay, or cost bytes:

| Change | Delta |
|---|---|
| Sharing the box rule between panel and playback instead of repeating it (gzip already matched the repeat) | -1 B |
| Spreading the shared rules into each array instead of a second `addChromeRules` call | -1 B |
| Keeping the button group and buttons inline (also leaves them unrestylable) | -6 B |
| `Object.entries` loop for five `setAttribute` calls | +17 B |
| A loop over tuples replacing a three-call helper | +15 B |

Rule order is free to change only among rules that never set one property on one element.
A rule that overrides another of the same specificity (the disabled button's `cursor`, the
hairline's `border-left` after the base `border:0`) must stay after it. Say so in a comment,
because the order otherwise looks arbitrary.

## Why This Matters

The budget is the guard against the chrome work growing the on-demand chunks. The rule was
to fit, not raise; since 2027-01-01 it is to get the code right and record the measured size. gzip makes intuition unreliable. Deduplicating a string saves almost nothing,
while removing redundant runtime work and dead code saves real bytes, and so does reusing a
token sequence the chunk already contains. Most of these fits are also code improvements (a
named helper, one icon draw, a dead style gone), so they pass review on their own merits.

## When to Apply

Every remaining ml-djax slice that adds rules to the extras chunk (the notice, popups), and any
extras change near the limit, as tidying that also improves the code. If the correct slice
still does not fit, raise the record to the measured value in the same PR and record the numbers
(see the note at the top); never trade away a hook or a design decision for bytes.

## Examples

ml-djax.10 ended at 8,972 of 8,977 B. Pinning the middle button's radius to zero in a shared rule
would have saved 6 B more, but it broke neutrality on a hostile page. That trade is not allowed
(see `docs/solutions/best-practices/prove-inline-style-move-neutral-with-computed-dump.md`, rule 5).
