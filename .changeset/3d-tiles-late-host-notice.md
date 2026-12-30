---
"@maplibre-yaml/core": patch
---

When the 3D Tiles renderer loads after a map is already showing a `3d-tiles` layer's fallback, the "not drawn" line for that layer now leaves the map's notice as the mesh takes the fallback's place.
