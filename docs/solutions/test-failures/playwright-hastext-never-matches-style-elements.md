---
title: A Playwright hasText locator never matches <style>, so a "no fallback stylesheet" guard passed vacuously
date: 2027-01-01
category: test-failures
module: e2e (Playwright browser verification)
problem_type: test_failure
component: testing_framework
symptoms:
  - "expect(await page.locator(\"style\", { hasText: \".maplibre-legend\" }).count()).toBe(0) passes whether or not a <style> with that text is in the document"
  - "A spec meant to prove the constructable-sheet path was taken (no <style> fallback) could not fail"
root_cause: wrong_api
resolution_type: test_fix
severity: medium
tags: [playwright, hastext, style-element, vacuous-assertion, e2e, adopted-stylesheets]
---

# A Playwright hasText locator never matches `<style>`, so a "no fallback stylesheet" guard passed vacuously

## Problem

`e2e/chrome-sheet.spec.ts` asserts that in a real browser the chrome's rules
land in `document.adoptedStyleSheets` and *not* in a `<style>` fallback. The
assertion was written as a Playwright locator with `hasText`, which cannot
match a `<style>` element, so the count was always 0 and the guard proved
nothing.

## Symptoms

- `expect(await page.locator("style", { hasText: ".maplibre-legend" }).count()).toBe(0)`
  passes in every run, including one where the fallback `<style>` is present.
- Flipping the code under test to always take the `<style>` path does not make
  the spec fail.

## What Didn't Work

- Trusting the green run. The same test's sibling assertion (the adopted sheet
  holds the rules) was genuinely green, which made the vacuous one look earned.

## Solution

Read the DOM directly instead of going through the text engine:

```ts
// before: never matches <style>, so always 0
expect(await page.locator("style", { hasText: ".maplibre-legend" }).count()).toBe(0);

// after: a plain DOM query, which does see <style> text
const fallbacks = await page.evaluate(
  () => [...document.querySelectorAll("style")].filter((s) => s.textContent?.includes(".maplibre-legend")).length
);
expect(fallbacks).toBe(0);
```

Landed in PR #352 (`e2e/chrome-sheet.spec.ts`).

## Why This Works

Playwright's text matching (`hasText`, `getByText`, `text=`) works on an
element's *rendered* text and deliberately ignores the contents of `<script>`
and `<style>` elements, which have no rendered text. A `hasText` filter on a
`style` locator therefore never matches, and `.count()` is 0 regardless of
the document. `page.evaluate` with `querySelectorAll("style")` reads
`textContent`, which does include a stylesheet's source.

## Prevention

- Never assert the *absence* of something with a matcher you have not seen
  match its *presence*. For a new negative assertion, first flip the condition
  (or the code) and watch the assertion fail once.
- For elements without rendered text (`<style>`, `<script>`, `<template>`,
  `<meta>`), query the DOM in `page.evaluate` rather than through Playwright's
  text engine.
- Pair a negative assertion with a positive control in the same test when the
  setup can silently no-op. The hostile-stylesheet test in the same spec got
  one: after `addStyleTag`, it checks a never-shielded property
  (`details { margin: 30px }`) did reach the legend, so the test cannot pass
  when the stylesheet failed to load.

## Related Issues

- PR #352 (bead ml-djax.5): the legend's box moves from inline styles to one
  adopted stylesheet per document; the spec this fixes is its browser check.
- `docs/solutions/architecture-patterns/css-layer-own-rules-outrank-sub-layers.md`:
  the other non-obvious finding from the same review.
