---
"@maplibre-yaml/core": patch
---

`<ml-map>` and `<ml-scrollytelling>` now carry `data-theme="light"` or `data-theme="dark"`, resolved from the page's `prefers-color-scheme` and kept current when it changes, so page CSS can style the map's chrome per mode (including things `light-dark()` cannot reach, such as inverting MapLibre's control icons). Nothing else changes for existing pages: the elements never set `color-scheme` themselves; the chrome's token stylesheet derives it from `data-theme`, and only on a host the page marks `data-nolli` (or class `nolli`).
