---
"@maplibre-yaml/effects": patch
---

A fill, line or extrusion effect on a GeoJSON layer no longer stops drawing for good when the view holds none of the layer's features. Panning or zooming to where a GeoJSON source has no feature in view (or opening a map there) used to make the effect declare absence after about 30 frames, with one `[effects] … is not drawn (MapLibre's tiles expose no raw bytes (tile.latestRawTileData))` warning, and the layer then drew only its static fallback even back over its features. MapLibre keeps no bytes for a GeoJSON tile that holds none of the source's features; the effects now treat such a tile as empty (nothing to draw) rather than as the bytes internal having gone away, which still declares absence. An effect whose view holds only empty tiles also reports ready (`handle.ready()` resolves) instead of waiting for a build that never comes.
