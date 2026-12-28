# looks-base: the looks' modules before their screen passes moved

`night/effect.js`, `watercolour/effect.js` and `ink/effect.js` as they were
at commit `c160ca06`, before their screen passes moved from
`vec4 screen_color(ScreenInput s)` to `vec4 effect_color(EffectInput i)`
(ml-3mwb.7.10: screen passes read the same `i.*` struct as layer effects).

`e2e/effects-looks-unchanged.spec.ts` renders each look twice: with the
vendored base build of the effects package (`../effects-base/`), which knows
only `screen_color`, and with the working tree's. The base run answers the
looks page's request for `/docs/public/looks/<look>/effect.js` with the copy
here, so the comparison is the base build drawing the old pass against the
working tree drawing the migrated one. Nothing else loads these files.

The spec checks that each copy differs from the working tree's module only
inside its screen pass. When a look's other code changes, re-vendor: copy
the working tree's module here and put its screen pass back as it is in the
copy being replaced (the `screen_color` function, unchanged).
