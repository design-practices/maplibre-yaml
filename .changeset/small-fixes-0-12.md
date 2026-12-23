---
"@maplibre-yaml/core": patch
---

Three fixes. A vector source standing in for one that can't be drawn — a `stac:` source nobody resolved, or a vector source in a format this version can't read — no longer stops the whole map: its placeholder is now an empty vector tile, where it was a raster-style placeholder MapLibre refused ("vector tile sources must have a tileSize of 512"). A map destroyed while a layer's GeoJSON `url:` is still downloading now aborts that download and never adds the layer to the removed map. And a config built by a program that shares one object many times (the same `paint` object across 100+ layers) now validates with `safeParseMapBlockValue` and the other value entry points, where it was refused with "Excessive alias count indicates a resource exhaustion attack"; YAML text keeps its alias limit and still refuses alias bombs and recursive aliases.
