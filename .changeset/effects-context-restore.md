---
"@maplibre-yaml/effects": patch
---

Extruded effects now come back after a WebGL context loss. MapLibre rebuilds its style and tile managers when the context is restored, and the extrusions backend kept reading the destroyed ones, so effect buildings vanished for good (the static layer stayed hidden too). The backend now re-acquires the tile view on restore, recompiles its programs and re-uploads its meshes, and the recovered frame matches the one before the loss on maplibre-gl 5.24, 6.12 and 6.23. Detaching an effect after a restore also gives the static layer back its own opacity instead of leaving it invisible.
