---
"@maplibre-yaml/effects": minor
---

Fill effects can now read per-feature values and the camera, as building effects do. An effect on a `fill` layer may declare `attributes` and read `i.attr.*` and `i.has.*`, bound per feature by the document's `effect:` block, and `i.feature` tells polygons apart: it hashes the source's `promoteId` value, or else the feature's properties, so a park or a lake split across tiles has one value in every piece from the first tile that loads. Before, such a fill effect failed to link. `i.camera` is now the real camera position on fills and on lines (it read `(0, 0, 0)` there), so `length(i.world - i.camera)` gives distance haze or level of detail on parks, water and roads. A fill effect that reads none of these builds no feature table and costs nothing extra.
