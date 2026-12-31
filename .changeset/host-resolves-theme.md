---
"@maplibre-yaml/core": patch
---

`<ml-map>` and `<ml-scrollytelling>` now carry `data-theme="light"` or `data-theme="dark"`, resolved from the page's `prefers-color-scheme` and kept current when it changes, so page CSS can style the map's chrome per mode (including things `light-dark()` cannot reach, such as inverting MapLibre's control icons). Nothing else changes for existing pages: the element sets `color-scheme` on itself only when the page opts into the chrome token stylesheet by marking the element `data-nolli` (or class `nolli`), and never overwrites a `color-scheme` the author set inline.
