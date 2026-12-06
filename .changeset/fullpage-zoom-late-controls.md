---
"@maplibre-yaml/astro": patch
---

`FullPageMap` again shows a single set of zoom buttons for a document with its own navigation control (`controls: { navigation: true }`), also when that control reaches the map after `ml-map:load`, as it can with core's lazily loaded map extras. The component's own zoom-in/zoom-out buttons now hide the moment MapLibre's buttons appear, and the component checks again once the map's controls are in (`extrasReady()` on cores that have it).
