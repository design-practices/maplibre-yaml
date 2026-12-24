---
"@maplibre-yaml/effects": patch
---

Extruded effects now come back after a WebGL context loss. MapLibre rebuilds its style and tile managers when the context is restored, and the extrusions backend kept reading the destroyed ones, so effect buildings vanished for good (the static layer stayed hidden too). The backend now re-acquires the tile view on restore, recompiles its programs and re-uploads its meshes, and the recovered frame matches the one before the loss on maplibre-gl 5.24, 6.12 and 6.23. Detaching an effect after a restore also gives the static layer back its own opacity instead of leaving it invisible.

Effects registered after a map attached now draw on it. The first `registerEffect()` installs the effects package, and an `<ml-map>` that had already loaded attached right then, so a look's later effects — and screen passes registered after it, such as the built-ins — showed as "Unknown effect" for good. An effect or screen pass whose type is not registered yet now waits for it and attaches when it registers; only a type nothing has registered by the end of the task gets the "Unknown effect" warning, and it still attaches if it registers later.
