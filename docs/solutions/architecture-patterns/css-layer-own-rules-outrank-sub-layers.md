---
title: Library CSS goes in a sub-layer (nolli.base), never the bare nolli layer, or themes in nolli.theme can never win
date: 2027-01-01
category: architecture-patterns
module: packages/core renderer (chrome stylesheet)
problem_type: architecture_pattern
component: frontend_stimulus
severity: high
applies_when:
  - "Adding rules to the chrome sheet (renderer/chrome-sheet.ts) or any other library stylesheet written under @layer nolli"
  - "Designing a theme or token stylesheet meant to override the chrome's defaults without !important"
  - "Reasoning about what an unlayered revert-layer guard rolls back to"
tags: [css-cascade-layers, layer, revert-layer, nolli, chrome-design-system, adopted-stylesheets, theming]
---

# Library CSS goes in a sub-layer (`nolli.base`), never the bare `nolli` layer, or themes in `nolli.theme` can never win

## Context

The chrome design system (brainstorm §4c, `docs/brainstorms/2026-12-30-chrome-design-system.md`)
ships all chrome CSS in `@layer nolli`, planned as the sub-layers
`nolli.reset`, `nolli.base`, `nolli.theme`. The spike's prototype
(`examples/verification/chrome-spike/nolli-prototype.css`) declares exactly
that order. The first real slice, PR #352, wrote the legend's rules into the
bare `@layer nolli { … }` block. Review caught that this would have made any
future theme in `nolli.theme` lose to the defaults for every property the
defaults set.

## Guidance

Put library defaults in a named sub-layer, and leave the parent layer empty
of declarations:

```css
/* wrong: declarations directly in the parent layer */
@layer nolli { .maplibre-legend { background: rgba(255,255,255,0.95); } }
@layer nolli.theme { .maplibre-legend { background: var(--nolli-surface); } } /* loses */

/* right: defaults in nolli.base; nolli.theme, declared later, wins */
@layer nolli.base { .maplibre-legend { background: rgba(255,255,255,0.95); } }
@layer nolli.theme { .maplibre-legend { background: var(--nolli-surface); } } /* wins */
```

In core this is `addChromeRules` (`packages/core/src/renderer/chrome-sheet.ts`),
which emits `@layer nolli.base{…}` followed by the unlayered
`revert-layer` guard for the same properties. The guard is unaffected by the
sub-layer: `revert-layer` in an unlayered rule rolls the property back to the
layered cascade as a whole, so whichever of `nolli.base` / `nolli.theme`
would have won still does.

## Why This Matters

CSS Cascade Level 5 orders a layer's own declarations *after* (above) all of
its nested sub-layers, for normal (non-`!important`) declarations. So a rule
written directly in `nolli` beats every rule in `nolli.base`, `nolli.theme`
and any other `nolli.*`, whatever their declaration order. A theming layer
that can never override the defaults defeats the point of layering; the only
escape would be `!important` in the theme, which inverts layer order and
would then also beat the page's own unlayered rules, breaking the author
override path the brainstorm promises.

Nothing fails loudly: the defaults simply keep applying and the theme appears
"not to load". That is why this belongs in a solution doc rather than a test
alone; the unit test that pins `@layer nolli.base{` in the emitted text
(`packages/core/tests/renderer/legend-builder.test.ts`) is the guard.

## When to Apply

- Any new chrome rules added through `addChromeRules`, or a second library
  sheet that shares the `nolli` layer name.
- Writing the token stylesheet's theme rules: they go in `nolli.theme`, which
  is only useful once no declaration sits in bare `nolli`.
- Reviewing a PR whose CSS text contains `@layer nolli{` rather than
  `@layer nolli.<sub>{`.

## Examples

Emitted by `addChromeRules([[".maplibre-legend", "display:block;padding:8px 12px"]])`
after the fix:

```css
@layer nolli.base{.maplibre-legend{display:block;padding:8px 12px}}
.maplibre-legend{display:revert-layer;padding:revert-layer}
```

A page's unlayered `details { padding: 20px }` loses to the (0,1,0) unlayered
guard, which reverts to the layered value `8px 12px`; a page rule one
compound stronger (`body .maplibre-legend { padding: 0 }`) beats the guard
and wins; a theme in `nolli.theme` beats `nolli.base` inside the layered
cascade and so is what the guard reverts to on a token host.

## Related

- PR #352 (bead ml-djax.5), where the fix landed; the review note in the
  bead records the decision.
- `docs/brainstorms/2026-12-30-chrome-design-system.md` §4c (layers as the
  author override path) and §11 (the spike's `revert-layer` finding).
- `docs/solutions/test-failures/playwright-hastext-never-matches-style-elements.md`:
  the other non-obvious finding from the same review.
