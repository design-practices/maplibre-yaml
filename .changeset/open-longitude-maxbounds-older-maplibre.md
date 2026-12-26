---
"@maplibre-yaml/core": patch
---

Documents with an open-longitude `maxBounds` (`[-.inf, south, .inf, north]`) rendered an error card ("Failed to create map: Cannot read properties of null (reading '0')") on maplibre-gl before 6.16. They now render at the document's own camera: the latitude limits hold, the longitude is closed at ±180, and one notice says so. Likewise, a `maxBounds` whose longitude spans a whole number of turns of the globe (`[-180, south, 180, north]`, in either bounds form) failed the same way on maplibre-gl before 6.19, and now renders the whole-world map the author asked for, without a notice. In both cases the renderer passes the longitude just inside the antimeridian (MapLibre's own `180 - 1e-10`) rather than exactly ±180, a span MapLibre before 6.19 cannot take (maplibre/maplibre-gl-js#9018, fixed in 6.19 by #9022). This applies at construction and to a live update of `maxBounds`.
