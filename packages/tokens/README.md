# @maplibre-yaml/tokens

The nolli chrome's design tokens: one token file, generated CSS and types.
Private workspace package (decision 3 of the chrome design system,
2026-12-31): the runtime chrome, the docs site and the landing page consume
it through the workspace, and it is published only if a consumer outside the
repo asks. It will be renamed with the rest of the packages.

Source: `docs/brainstorms/2026-12-30-chrome-design-system.md` §4d, bead
`ml-djax.1`.

## What is here

| File | Role |
|---|---|
| `tokens.json` | The source of truth, in the [W3C Design Tokens Format 2025.10](https://www.designtokens.org/tr/2025.10/format/). Three groups: `primitive`, `semantic`, `component`. |
| `src/lib.ts` | Reader, validator and generator (dependency-free; the format subset is small enough that a generator we can read end to end beats style-dictionary's transforms for one output). |
| `src/color.ts` | OKLab/OKLCH to sRGB and WCAG contrast: what derives the colours, and what the test recomputes them with. |
| `dist/nolli.css` | Generated: the `--nolli-*` custom properties on the host selector, semantic colours as `light-dark()` pairs. About 1 KB gzipped. |
| `dist/tokens.d.ts`, `dist/tokens.js` | Generated: every token path and every CSS variable as a string-literal union (`NolliTokenPath`, `NolliCssVariable`) and as frozen arrays. |
| `dist/tokens.resolved.json` | Generated: every token with its references resolved and its CSS text, for consumers that are not stylesheets. |
| `tests/tokens.test.ts` | Validates the file's shape, recomputes every value from its stated rule, and checks the generated CSS. |

`pnpm build` regenerates `dist/`; `pnpm test`, `pnpm lint`, `pnpm typecheck`
run with the monorepo's `pnpm -r` scripts and so with `pnpm presubmit`.

## The three tiers

**Primitive** values come from rules and are the only place a literal appears.
A new surface takes its values from these by applying the same rules; a new
primitive is added when a rule needs one, never for one surface (P3).

**Semantic** tokens are roles: `surface`, `surface-muted`, `text`,
`text-muted`, `border`, `accent`, `focus`, `info`, `warning`, `error`, plus
`font` and `focus-ring-width`. Each colour is a light/dark pair referencing
primitives; the generator emits the pair as one `light-dark()` declaration
under `color-scheme: light dark`. The dark theme is a rule applied to the light
one (mirror the ramp about its midpoint; keep hue and chroma, swap lightness),
not a second palette. A look (an effect's palette) may re-point this tier as
an override; the defaults never depend on one.

**Component** tokens size parts: `legend-swatch-size`, `panel-padding`
(`block`/`inline`), `panel-radius`, `panel-ring`, `control-hit-area`,
`control-size`, `popup-max-width`, `corner-gap`. Every one is on the 4 px grid
and references a primitive or states the sum it is built from. `corner-gap`
is read live by the runtime: the map's chrome corners and a story's pinned
legend set their insets as `var(--nolli-corner-gap, 10px)`, so a `data-nolli`
host with this stylesheet puts them 8 px from the edge.

## The rules behind the values (P0)

Every token's `$description` states its rule; the test fails when a value
drifts from it. In short:

- **Neutral ramp.** Eleven hue-less steps, OKLab lightness from 1.00 (step 0)
  to 0.15 (step 1000) in equal decrements of 0.085, so each step is the same
  perceptual distance from its neighbours. Each description carries the WCAG
  contrast against the light surface (step 0) and the dark surface (step 900).
- **Semantic colours by contrast target.** `text` is the surface's mirror step
  (≥ 7:1, AAA, in both modes). `text-muted` is the lightest step that keeps
  4.5:1 (600 light, 400 dark). `border` is the lightest step that keeps 3:1
  (WCAG 1.4.11; 400 light, 500 dark). `surface-muted` is one step off the
  surface.
- **Accent and notice roles.** One OKLCH hue each (blue 245 for the accent
  and `info`, amber 70 for `warning`, red 25 for `error`), chroma 0.13 clipped
  to the sRGB gamut, lightness 0.50 in light mode and 0.75 in dark, so each
  meets 4.5:1 against its surface and works as text, icon and 3:1 focus ring.
- **The 4 px grid** (P0a). Spacing names are unit counts (`space.2` = 8 px);
  between-piece rhythm is in even units; sizes and padding may use odd ones.
- **The baseline type grid.** Sizes 12, 14, 16 (steps of 2 from the chrome's
  body size); each line height is the smallest multiple of 4 at least 1.3
  times the size: 16, 20, 24. The 13 px size goes.
- **Radii** 4 (MapLibre's control group) and 8 (two units, for cards).
  **Shadows**: MapLibre's ring `0 0 0 2px rgba(0,0,0,.1)` verbatim, because
  matching it is the rule, and one soft elevation on the grid. **Durations**
  120 and 200 ms; both zero under `prefers-reduced-motion` (the generated CSS
  carries the override).
- **Typography.** The system stack, exposed as `--nolli-font` (decision 2).
  The runtime ships no webfont; the docs and landing set Geist in one line.

## Consuming it

Add the host marker to the element whose subtree should read the tokens
(`class="nolli"` or `data-nolli`; the generated selector is
`:where(.nolli, [data-nolli])`, zero specificity, so any page rule overrides
it), import the stylesheet through the workspace, and read `--nolli-*`:

```css
/* docs/src/styles/global.css, or a landing page's <style> */
@import "@maplibre-yaml/tokens/nolli.css";

html { --nolli-font: "Geist Variable", var(--nolli-font-family-system); }

.panel {
  background: var(--nolli-surface);
  color: var(--nolli-text);
  padding: var(--nolli-panel-padding-block) var(--nolli-panel-padding-inline);
  border-radius: var(--nolli-panel-radius);
  box-shadow: var(--nolli-panel-ring);
  font: var(--nolli-font-weight-regular) var(--nolli-type-size-s) / var(--nolli-type-leading-s) var(--nolli-font);
}
```

Force a mode on one host with `color-scheme: dark` (or `light`); every
`light-dark()` pair follows. The runtime chrome adopts its own rules once per
document (`document.adoptedStyleSheets`, per §4c of the brainstorm; core's
`renderer/chrome-sheet.ts`) and reads these tokens through `var()` with
today's values as fallbacks, so a page opts in by loading `nolli.css` and
marking the host `data-nolli`. `e2e/chrome-sheet.spec.ts` is the reference
check; the legend spike page (`examples/verification/chrome-spike/`) remains
as the measured prototype.

References stay live in the CSS: a semantic token that references a primitive
is emitted as `var(--nolli-…)`, so overriding `--nolli-space-2` on the host
moves the corner gap and the panel padding with it.

### Why `--nolli-*` and not `--ml-*`

The community `maplibre-theme` package owns `--ml-*` (`--ml-c-bg-1`,
`--ml-ctrl-border-radius`, …), and the chrome's own 16 ad hoc `--ml-*`
properties already sit in that namespace by accident. New tokens are
`--nolli-*`. The two surface roles *read* maplibre-theme's variables as a
bridge, `--nolli-surface: var(--ml-c-bg-1, light-dark(…))`, so a page that
loads maplibre-theme gets one theme across MapLibre's controls and ours; this
package never declares in `--ml-*`, and the test checks that.

## Changing a token

Edit `tokens.json`, run `pnpm build`, then `pnpm test`. The test recomputes
the ramp and the chromatic primitives from their OKLab/OKLCH rules, checks
every contrast claim, every grid and type-grid rule, the tier counts, and the
generated CSS. If a change needs a new rule, write the rule into the
`$description` first and make the test enforce it; a value without a rule is
the thing this package exists to prevent.
