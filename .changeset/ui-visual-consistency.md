---
"@maplibre-yaml/core": patch
"@maplibre-yaml/astro": patch
---

The library's map chrome now looks like one set, and like MapLibre's own controls. The legend, the parameters panel, the playback control, the Google attribution block and a story's legend share one panel look: MapLibre's 4 px corner radius and 2 px control ring, the same background, padding and 12 px type. The map notice keeps its amber but shares the radius, ring and type. The playback control's step and play buttons are a white, 29 px MapLibre-style button group; it shows its parameter's label, and its value menu takes a row of its own on a phone instead of being cut off or running under the attribution button. Pieces in a corner sit 10 px apart and 10 px below MapLibre's controls, which is MapLibre's own spacing (it was 8 px and 20 px). A boolean parameter is a checkbox and label on one line, like a layer toggle, and the map legend's toggle uses the same chevron as a story's legend. In `@maplibre-yaml/astro`, `FullPageMap`'s zoom and reset buttons match MapLibre's 29 px controls. There is no new styling API; these are inline styles.
