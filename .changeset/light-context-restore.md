---
"@maplibre-yaml/core": patch
---

A map keeps its document `light:` (and `light.sun`) after a WebGL context loss. The style maplibre-gl 5 and 6 rebuild on restore carries no light, so extrusions fell back to MapLibre's default lighting, and so did the effects' `i.sun` and ground shadows. The renderer now applies the document's light again whenever a new style loads.
