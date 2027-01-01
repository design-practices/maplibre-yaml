---
"@maplibre-yaml/core": patch
---

The parameters panel gains two styling hooks. The notice it shows in place of parameter controls the running maplibre-gl cannot drive (below 5.6) is now `data-part="notice"`, so a page can target it as it does the panel's other parts. A layer's visibility row is now `data-kind="layer"`, distinct from a boolean parameter's `data-kind="toggle"` row; it keeps its `ml-map-params-layer` class and looks exactly as before. Pages without the token stylesheet see no difference.
