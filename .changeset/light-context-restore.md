---
"@maplibre-yaml/core": patch
---

A map keeps its document `light:` (and `light.sun`) whenever a new style loads: after a WebGL context loss, when the basemap is switched, and over an earlier `map.setLight` from the page. The style maplibre-gl 5 and 6 rebuild on a context restore carries the original stylesheet's light (a basemap's, say), not the document's, so extrusions, the effects' `i.sun` and ground shadows were lit by the wrong light. The renderer now applies the document's light again on every style load; a light the new style rejects warns once, as on first load, and the map goes on loading.
