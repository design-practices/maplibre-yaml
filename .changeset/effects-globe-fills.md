---
"@maplibre-yaml/effects": minor
---

Fill effects now draw on the globe where MapLibre shows the sphere, and through the transition between the sphere and the flat map, with the same inputs as on Mercator and no warning. Before, a fill effect showed its static layer there with one warning. The fill is drawn with MapLibre's own globe projection, and its mesh is cut on MapLibre's fill grid so it curves with the sphere; Mercator meshes and pixels are unchanged. The globe code is a new lazy file, `backends/globe.js`, that a page fetches beside the bundle the first time a sphere frame needs it, showing the fill's static layer until it arrives; a page that never shows the sphere never fetches it, so self-hosted copies of `dist/` should include it. On the sphere a fill effect stops at about ±85° latitude rather than reaching the poles as MapLibre's own fills do. Line and extrusion effects still show their static layer with one warning on the sphere, as before.
