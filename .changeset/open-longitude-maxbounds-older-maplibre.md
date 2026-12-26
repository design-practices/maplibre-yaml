---
"@maplibre-yaml/core": patch
---

Documents with an open-longitude `maxBounds` (`[-.inf, south, .inf, north]`) rendered an error card ("Failed to create map: Cannot read properties of null (reading '0')") on maplibre-gl before 6.16; they now render, at the document's own camera, with the latitude limits holding and the longitude closed at ±180, and the one notice saying so. Below 6.16 the renderer closes the longitude just inside the antimeridian (MapLibre's own `180 - 1e-10`) rather than at exactly ±180, a 360° span MapLibre before 6.19 cannot take (maplibre/maplibre-gl-js#9018) — the same applies to a live update of `maxBounds`.
