---
"@maplibre-yaml/core": minor
---

Remove the unused `LoadingManager` loading UI from the public API (`LoadingManager`, `LoadingConfig`, `LoadingEvents`, `LoadingState`, `loadingStyles`, `injectLoadingStyles`). It was superseded by the smaller `<ml-map>` loading indicator and had no callers; nothing on the page changes. If you imported these names, switch to the loading indicator the map element renders itself, or override its styles under `.ml-map-loading`.
