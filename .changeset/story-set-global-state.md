---
"@maplibre-yaml/core": minor
---

Story chapters can set a `state:` key: `onChapterEnter` / `onChapterExit` take `action: setGlobalStateProperty` with `property` (the key) and `value`, MapLibre's own name for it. `property` is required: an action without it is a parse error at that line ("setGlobalStateProperty needs `property`: the state: key to set"). The write goes through the map as the params panel's does: the key must be declared, the panel's row follows, a time parameter's key takes one of its values and moves its sources and a `light.sun` that names it (on every maplibre-gl version), and other keys need maplibre-gl 5.6 or later. A key or value the map refuses does nothing and the map's notice names the chapter and why.
