# Brainstorm: the nolli chrome design system

**Status:** brainstorm, requirements only; decisions 1, 2, 3, 6 and the grid rule taken 2026-12-31 · **Date:** 2026-12-30, revised 2026-12-31 · **Bead:** ml-djax (epic)
**Related:** ADR-002 (`docs/plans/2026-12-28-001-adr-002-package-split-and-naming.md`), ADR-001's erasability test (`docs/brainstorms/2026-07-15-tangram-style-replication.md`), the 0.7 chrome tier (`docs/plans/2026-09-27-001-feat-maplibre-yaml-0.7-eject-doctrine-plan.md`), the pre-0.12 visual pass and its test (`e2e/chrome-look.spec.ts`, `examples/verification/chrome-look.html`), the landing page in review (ml-0vdf.7).

"Chrome" here means everything the runtime renders **over** the map: legend, parameter panel, playback, popups and hover popups, markers, the notice and error cards, chunk cards, author hints, the loading indicator, the story rail and chapter cards, attribution. It is the visible half of the runtime offering. Today it is consistent in one box and inconsistent in everything else, and it has no design system.

Two boundaries are fixed before anything else:

- **The map style is not in scope.** Nothing here touches the MapLibre style spec, the `style:` block, or `emit`. Chrome is runtime-only by ADR-001's test, and the maintainer has ruled out overriding MapLibre's style syntax. The chrome *reads* the basemap (to choose a surface that stays legible over it); it never writes to it.
- **MapLibre's own controls keep their behaviour, positions and class names; their look joins the grid.** Decided 2026-12-31: the chrome ships a skin for MapLibre's controls through MapLibre's public CSS classes (32 px buttons, 8 px gaps, our radius, ring, surface and dark-mode tokens), the way `maplibre-theme` does, because MapLibre's stock CSS has no dark mode and would be the one thing on a dark basemap that cannot adapt. `controls: native` opts out; the skin defers automatically when a page already loads `maplibre-theme`. The skin touches no style spec, no data model and no vocabulary.

Decisions for the maintainer are marked **[DECISION n]** and gathered in §9.

## 1. The chrome today (measured on `main`, 2026-12-30)

About 4,100 lines across `core/src/components`, `renderer`, `ui` and `scrollytelling`. The pre-0.12 visual pass gave the legend, params panel, playback and notice one shared box, `CHROME_BOX` in `renderer/chrome-style.ts` (34 lines, following MapLibre's control group: 4 px radius, the 2 px ring, 12 px system font), and `chrome-look.spec.ts` reads computed styles back at four window sizes to prove they still match. That is the foundation to keep.

| A design system has | The chrome has |
|---|---|
| a token set | 16 ad hoc `--ml-*` custom properties, nearly all positioning offsets; the shared box is a string constant |
| a palette | 42 distinct hard-coded hex colours in the chrome files |
| light and dark modes | one `prefers-color-scheme` reference in the runtime; no theme key in the schema |
| encapsulation | no shadow DOM, no `::part`; 22 inline `style=""` strings; legend classes unprefixed (`legend-title`, `legend-symbol`), so page CSS leaks in and ours leaks out |
| type and spacing scales | 4 font stacks, 16 font sizes, 10 radii, 8 z-indices |
| responsiveness to the embed | 0 container queries; media queries read the window, but a map is embedded at any size |
| an accessibility contract | reduced motion handled in 12 places (good); `focus-visible` twice; no target-size rule; the accessibility guide covers the canvas, not the chrome |
| a styling API for authors | replace the whole legend via `slot="legend"`, or fight the classes; nothing in between |

Popups are MapLibre's `Popup` with HTML from `popup-builder.ts` and no styling surface. Markers get two custom properties. The chrome reuses `maplibregl-ctrl` classes in 13 places, which is the right instinct and the seed of §4's bridge.

## 2. References, and what each one gives us

- **MapLibre's controls and `maplibre-theme`.** MapLibre ships its control CSS; the community `maplibre-theme` package replaces it with *modern* and *classic* themes, dark mode via a `.dark` class, and variables such as `--ml-c-bg-1`, `--ml-c-bg-2`, `--ml-c-bg-3`, `--ml-ctrl-border-radius` and `--ml-font-icons`. Two lessons: our panels should read those variables when a page defines them, so the legend sits with the zoom buttons; and our `--ml-*` names collide with that namespace, so nolli tokens are `--nolli-*`.
- **Base UI** (the maintainer's current reference; map-party uses Radix, which shares the philosophy). Each component is an **anatomy of named parts** (`Popover.Root`, `Trigger`, `Positioner`, `Popup`, `Arrow`, `Title`, `Description`, `Close`). **State is exposed as data attributes** (`data-checked`, `data-highlighted`, `data-pressed`, `data-starting-style`, `data-ending-style`), so styling targets state, not class soup. **Dynamic numbers are CSS variables** (`--available-height`, `--anchor-width`, `--transform-origin`). The core is **unstyled** and the consumer owns the styling layer. We take the semantics wholesale and ship a default theme on top, because students will not write CSS.
- **Chrome's guidance on styling web components** and Nordhealth's practice: custom properties for the constrained, design-system-safe set; `::part` for unrestricted styling of a named element. Together they are the "something in between" §1 lacks.
- **The W3C Design Tokens format, 2025.10, first stable release.** One token file generates the CSS for the runtime chrome, the docs site, the playground and the landing page, so they stop drifting.
- **`color-scheme` and `light-dark()`**, available in every modern browser: one declaration per colour, and `color-scheme` can be set per component, so a panel can be forced light over a dark basemap.
- **WCAG 2.2**: targets at least 24 by 24 CSS px, focus indicators at 3:1 contrast, focus never obscured by author content. Numbers, not opinions.
- **Datawrapper's legends and the Axis Maps guide**: auto-generated keys with customization, two to five classes, collapse to a panel on small screens, and interactivity only where it earns its cost.
- **The landing page (ml-0vdf.7)** has already decided DM Serif Display for the wordmark and Geist for text, and it lets a *look* set the page's colours. The chrome takes the typography decision. It does **not** take the colour-from-look idea as its basis: the maintainer wants rational, extensible defaults for every surface, not a palette that depends on which effect is loaded (P0). A look may re-point the semantic tier as an *override*; the default never needs one.

## 3. Principles

- **P0. Rational defaults, derived not chosen.** Every default value comes from a stated rule, written next to the token: type sizes from one ratio, spacing from a 4-point grid, colours from a neutral ramp with contrast targets, radii and the ring from MapLibre's existing values, durations from two steps. Nothing is hand-tuned without a rationale, nothing is idiosyncratic, and a new surface gets its values by applying the same rules rather than by taste. The reference points are the quiet defaults of Base UI, Radix and `maplibre-theme`'s modern theme, not a signature style.
- **P0a. The grid is the mechanism.** A 4 px base unit; spacing between pieces in multiples of 8; sizes on the grid (hit areas 24, swatches 12/16/20, graduated circles to 40, panel padding 8 and 12, buttons 32); a baseline grid for type with line heights in multiples of 4 (12/16, 14/20, 16/24; the 13 px size goes); tabular numerals wherever numbers stack. Decided 2026-12-31. The corner gap is 8 on the grid; MapLibre's 10 px is no longer a boundary constant because its controls take the skin.
- **P1. With MapLibre, not against it.** Alignment with MapLibre's conventions: positions, class names, behaviour, the `IControl` contract, and a bridge to its theme variables. Not its default pixel values: the controls join the grid (see the boundary above). A reader should not be able to tell where MapLibre's controls end and ours begin.
- **P2. Legible over any basemap.** Light, dark, imagery, or one of the effects looks. Surfaces and text adapt; the chrome never assumes a white map.
- **P3. One token set everywhere, extensible by tiers.** Runtime chrome, docs site, playground, landing page: one DTCG file, generated CSS, no second palette anywhere. Extension happens by adding a semantic or component token that derives from the primitives, never by adding a new primitive for one surface.
- **P4. Semantics first, skin second.** Every component has a named anatomy, state as data attributes, dynamic numbers as variables. The default theme is one consumer of those hooks; an author's CSS is another.
- **P5. Students never need CSS, authors never need to replace a component.** Document keys cover the common cases; tokens cover the look; parts cover the rest; slots stay for full replacement.
- **P6. Accessible by construction.** WCAG 2.2 AA is an acceptance test, not a guideline: target size, focus appearance, focus not obscured, reduced motion, contrast over the actual basemap.
- **P7. Runtime-only.** Nothing here reaches `emit` or the style. The chrome configuration lives in the document's `runtime:` block.

## 4. Architecture

### 4a. Anatomy and state (the Base UI semantics)

Each component declares its parts and its states, documented once and used three ways: as `part=""` attributes on the elements, as `data-*` attributes for state, and as the names in the docs.

| Component | Parts | States (`data-*`) |
|---|---|---|
| Legend | `root title toggle group group-heading item swatch label range` | `open`, `collapsed`, `compact`, `kind=steps|categories|graduated|authored`, item `hovered`, `muted` |
| Params panel | `root title field label control value` | `open`, `compact`, field `disabled`, `invalid` |
| Playback | `root play step-back step-forward scrubber value speed menu` | `playing`, `paused`, `at-start`, `at-end`, `reduced-motion`, `compact` |
| Notice | `root icon title body details summary dismiss more` | `kind=error|warning|info`, `open`, `count` as a variable |
| Error card | `root title body hint actions` | `kind=parse|network|config|chunk` |
| Popup | `root title row key value close` | `kind=click|hover`, `side` |
| Marker | `root pin label` | `active`, `hovered`, `clustered` |
| Loading | `root bar label` | `indeterminate`, `done` |
| Story rail and chapter | `rail dot card title body` | `active`, `visited`, `compact` |
| Attribution | `root text toggle` | `open`, `compact` |
| Corner | `corner` | `position=top-left|…`, `occupants` as a variable |

Dynamic numbers are variables: `--nolli-available-height`, `--nolli-corner-offset`, `--nolli-swatch-max`, `--nolli-legend-items`, `--nolli-anchor-width` for popups.

### 4b. Style hooks, three doors

1. **Tokens**: `--nolli-*` custom properties on the element, inherited into every part. The constrained, safe set.
2. **Parts and state as attributes**: `[data-part="legend-title"]` and `[data-state~="open"]` on light-DOM elements, selectable by anyone, visible in devtools, for anything the tokens do not cover. Unrestricted, namespaced and documented.
3. **Slots**: `slot="legend"` and friends for full replacement, as today.

### 4c. Encapsulation: light DOM, decided 2026-12-31

The chrome renders in the **light DOM**, as MapLibre's popups, markers and controls do, and as Base UI, Radix and React Aria do. Shadow DOM was weighed and set aside: it would invert the Base UI model by making every stylable thing an exported part, it blocks `aria-labelledby`, `aria-describedby` and `aria-controls` from crossing between the canvas, the legend and the notices, it splits the chrome into two worlds with MapLibre's light-DOM pieces, and it makes devtools, Playwright and axe harder for the people a teaching tool serves.

Three CSS features do the encapsulation work instead:

- **Cascade layers.** All chrome CSS ships in `@layer nolli` (`nolli.reset`, `nolli.base`, `nolli.theme`). Any unlayered page rule outranks it by definition, so an author's override always wins without specificity games.
- **`@scope`.** Rules are scoped to the element's subtree with author slots as lower bounds (`@scope (map-doc) to ([slot])`), so nothing we ship styles the page or an author-filled slot. Every engine since 2023 to 2024; on older browsers the rules still apply, only the leak-out guard is lost.
- **Zero-specificity defaults and a scoped reset.** Selectors wrapped in `:where()`, plus a reset inside the scope for `button`, `summary`, `input` and `a`, so a page's global element rules cannot deform the chrome unless the author means them to.

The residual leak is a page's aggressive global reset reaching in; layers and the scoped reset cover most of it and the first-line error card stays inline-styled because its job is to appear when everything else is broken. One stylesheet is adopted per document (`document.adoptedStyleSheets`, falling back to a `<style>`), not one per element. If one surface ever needs hard isolation, that component can opt into a shadow root alone.

### 4d. Tokens, three tiers, DTCG source **[DECISION 2, 3]**

One file, `tokens.json` in the W3C Design Tokens format, generates `--nolli-*` CSS at build time. Three tiers:

- **Primitives.** Colour scales (a neutral ramp plus one accent, both with dark counterparts), a type scale (12, 13, 14, 16), a 4-point spacing scale (4, 8, 12, 16, 24), radii (4 to match MapLibre, 8 for cards), two shadows (MapLibre's 2 px ring, one soft elevation), motion durations (120, 200 ms) with a reduced-motion override.
- **Semantic.** `surface`, `surface-muted`, `text`, `text-muted`, `border`, `accent`, `focus`, and the notice roles `info`, `warning`, `error`. Each defined once with `light-dark()`.
- **Component.** `legend-swatch-size`, `panel-padding`, `control-hit-area` (24 px minimum), `control-size` (32), `popup-max-width`, `corner-gap` (8, on the grid).

Typography: the landing page chose Geist. The runtime cannot ship a webfont, so the chrome defaults to a system stack and exposes `--nolli-font`; pages that load Geist set it in one line, and the docs and landing do.

Colour: the default is a neutral ramp (one hue-less scale of about ten steps, each step's lightness chosen to meet stated contrast targets against its neighbours) plus one accent, with `light-dark()` pairs derived from the same ramp, so the dark theme is a rule applied to the light one and not a second palette. The notice roles (`info`, `warning`, `error`) are the only chromatic exceptions and each carries its own contrast rationale. A look may re-point the semantic tier as an override through the same tokens (P0 and the landing page's experiments), but the chrome never depends on a look being present.

### 4e. Modes and the MapLibre bridge

- `color-scheme: light dark` on the host; every colour via `light-dark()`. The host also reads the basemap's background colour when the style loads and sets `data-basemap="light|dark|imagery"`, so a dark basemap gets light-on-dark panels without the author doing anything **[DECISION 4]**.
- MapLibre's controls take the skin (boundary above) unless `controls: native` or `maplibre-theme` is present. The skin lives outside `@layer nolli` because MapLibre's CSS is unlayered and would otherwise win.
- When a page defines `maplibre-theme`'s variables, the semantic tokens fall back to them (`--nolli-surface: var(--ml-c-bg-1, light-dark(...))`), so one theme covers MapLibre's controls and ours.
- Density: `compact` below a container width of 480 px, where the legend collapses to a chip and the playback menu becomes a sheet.

### 4f. The document key **[DECISION 5]**

```yaml
runtime:
  chrome:
    theme: auto | light | dark      # auto follows the page and the basemap
    density: auto | comfortable | compact
    font: inherit | system          # inherit takes the page's font
    controls: grid | native         # MapLibre's controls: on the grid with our tokens (default) or stock
```

Nothing here reaches `style:` or `emit`. Per-component keys that already exist (legend position, controls positions) stay where they are.

## 5. Component inventory with the behaviour to design

| Component | Today | To design |
|---|---|---|
| Legend | auto from `classify:`, `<details>` toggle, inline styles | groups, graduated circles, ranges, collapse to chip when compact, optional hover-to-highlight features, legible over imagery |
| Params panel | one box, mixed field types | field anatomy, boolean as a switch not a captioned checkbox, invalid state, compact layout |
| Playback | native buttons restyled, menu overflow on phones | icon buttons at 24 px, scrubber, speed and value as a popover, sheet on compact, reduced-motion state |
| Notices and error card | shared box, four wordings | one notice anatomy with `kind`, consistent icons, dismiss and more, hint block |
| Chunk cards and author hints | separate components | become notices of `kind=info` with the same anatomy |
| Popups | MapLibre default | title, key/value rows, close, `hover` variant, max width as a token, dark mode |
| Markers | two custom properties | pin and label parts, active and hovered, cluster count |
| Loading | own styles | bar and label, indeterminate, `aria-busy` kept |
| Story rail and chapters | 703 lines of its own CSS | rail dots, active and visited, chapter card on the same tokens, compact |
| Attribution | MapLibre's plus our sanitizer | compact toggle on the same tokens |

## 6. Accessibility acceptance (WCAG 2.2 AA, pass or fail)

Every interactive target at least 24 by 24 CSS px or spaced to equivalent; focus indicator at 3:1 against adjacent colours with at least a 2 px perimeter; no chrome obscures a focused element; reduced motion honoured everywhere animations exist; text contrast 4.5:1 against the *rendered* surface in both modes and over the three basemap kinds; every control has an accessible name from the i18n table; keyboard order follows corner order. Checked by axe in the browser tests.

## 7. Testing and a living reference

- Extend `chrome-look.spec.ts` to **screenshot baselines**: light and dark theme, four container widths, over a light basemap, a dark basemap and imagery.
- A **chrome gallery page** under `examples/verification/` that renders every component in every state from §4a, the way a component library's storybook does. It is the regression surface, the design review surface and, lightly edited, the docs page for theming.
- axe checks for §6 on that page.

## 8. Sequencing and ownership

- **Independent of the package split.** This work lives in `core/src/components`, `renderer`, `ui`, `scrollytelling` and `i18n/strings.ts`, the runtime side of the map, and touches styles, markup and attributes, not imports. The split's prep touches imports and module boundaries. They can run in parallel with low conflict, or this can start after the lint and knot PRs land; the maintainer's call **[DECISION 6]**.
- **Before the nolli release, under the current names.** Landing it in 0.13.x means the nolli launch inherits the new chrome instead of shipping the old one with a new name. The CSS class rename the checklist deferred folds in here.
- **Token file first, shared with the landing page now.** ml-0vdf.7 is deciding colours and type as it goes; the DTCG file should exist before it merges so both consume one source. The landing may override the semantic tier per look; the primitives and the rules behind them are the chrome's and are not negotiable per look.
- **Not in scope:** MapLibre's own controls, the map style, `emit`, the docs site's chrome beyond consuming the tokens.

## 9. Decisions for the maintainer

- ~~[DECISION 1]~~ Decided 2026-12-31: **light DOM** with cascade layers, `@scope`, zero-specificity defaults and data attributes (§4c).
- ~~[DECISION 2]~~ Decided 2026-12-31: **system stack** with `--nolli-font`; docs and landing set Geist; tabular numerals by rule.
- ~~[DECISION 3]~~ Decided 2026-12-31: a **private workspace package** for the tokens, consumed by runtime, docs and landing through the workspace; published only when a consumer outside the repo asks.
- **[DECISION 4]** Automatic basemap detection for the theme (sample the style's background and first fill colours on load) in scope for the first cut, or `theme:` only.
- **[DECISION 5]** The `runtime.chrome` key shape in §4f.
- ~~[DECISION 6]~~ Decided 2026-12-31: **in parallel** with the split prep, under two rules written into both epics: chrome PRs move no files; split PRs touch no style strings. The token package and the legend spike start when the 0.12 version PR merges.
- **[DECISION 7]** Legend hover-to-highlight in the first cut, or later. Recommendation: design the `hovered` and `muted` states now, implement after the first slice.
- Added 2026-12-31, decided: **MapLibre's controls join the grid** by default (boundary above), `controls: native` opts out.

## 10. Next steps

1. Maintainer answers §9.
2. A plan (`ce-plan`) with units: tokens file and generator; legend and params panel on the new anatomy in both modes as the first visible slice, on the chrome gallery page; then playback, notices, popups, story, markers; screenshot baselines and axe throughout.
3. One spike before the plan: the legend in the light DOM on `@layer nolli` and `@scope` with data-attribute parts and the tokens, over the three basemap kinds and under a hostile page stylesheet (global `button`, `summary` and `*` rules), to show the leak problem solved both ways and measure the bundle cost; MapLibre's controls skinned on the grid in the same page.
