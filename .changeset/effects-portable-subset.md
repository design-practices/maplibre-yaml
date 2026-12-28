---
"@maplibre-yaml/effects": patch
---

`registerEffect()` now warns when an effect's GLSL leaves the portable subset the Writing effects guide defines: an `#extension`, `#version` or `#pragma` directive, a precision statement or `lowp`/`mediump`/`highp` qualifier, a `gl_` built-in such as `gl_FragCoord` (read `i.screen` instead), the library's own `u_fx_`/`fx_v_` names, an `EffectInput` field that is not a contract input, or a call to an `fx_` function no helper defines. Each construct warns once per effect, naming it and its line in your own fragment. It is a warning, never a refusal: the effect still registers and draws. The check loads lazily after registration, so the main bundles grow only by the import that loads it.
