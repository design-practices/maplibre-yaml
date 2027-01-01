---
"@maplibre-yaml/core": patch
---

The built-in legend's markup now names its anatomy with `data-part` attributes (`root`, `toggle`, `title`, `group`, `group-heading`, `item`, `swatch`, `label` or `range`), its disclosure state with `data-state="open|collapsed"`, and each group's provenance with `data-kind="steps|categories|graduated|authored"`, so page CSS can target the legend's pieces and states without relying on its classes. Nothing visible changes: the existing classes and inline styles stay, and the attributes are the hooks the forthcoming chrome stylesheet will use. `LegendEntry` gains an optional `kind` field carrying the same value.
