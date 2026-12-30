---
"@maplibre-yaml/core": patch
---

Fixes from a review of every control, label and message the library draws on a map.

- **Popups:** a hover popup no longer takes keyboard focus from a text field the reader is typing in. It stays open while the pointer is over it, so its links can be clicked, and Escape closes it. Escape also closes a click popup, and closing a popup returns focus to the map rather than the page.
- **Focus:** the playback control's step buttons keep focus at the first and last value. Dismissing the map notice (with its close button or Escape) returns focus to the map.
- **Error card:** its text now meets WCAG AA contrast.
- **Layout:**
  - On CDN pages, an author's slot content no longer shows above the error card.
  - On a phone, the compact attribution stays collapsed over bottom-left controls such as playback.
  - A story's legend stacks below the parameters panel instead of covering it.
  - On plain maps the notice keeps clear of the corner controls, sits under popups, and has a 44 px close button on touch screens.
- **Messages:**
  - A layer that MapLibre can't draw is reported once, as "Layer `x` isn't drawn: …".
  - Runtime floors read "needs maplibre-gl 5.6 or later (this page runs 4.7.1)".
  - An inline `data: <url>` that fails reads like `url:` does ("Data file … didn't load (404 Not Found), so layer … has no data"), with no made-up source id or raw `AJAXError`.
  - Document ids are shown as code.
  - The error card titles are now "The map's document has a problem" and "The map couldn't start".
- **maplibre-gl below 5.6:** layers that read `global-state` are not drawn and say why, instead of being rejected with a paint error. The parameters panel no longer claims the map renders with the document's defaults, and it offers no checkbox for a layer that isn't drawn.
