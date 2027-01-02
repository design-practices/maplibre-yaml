---
"@maplibre-yaml/core": patch
---

The "Loading map…" label now names its anatomy with `data-part="root"` (it is one element) and moves its look from an inline `style=""` attribute into the chrome stylesheet the legend, the parameters panel, playback and the notice already use. It is still one stylesheet per document: the label is drawn by the main script, and the controls that load later add to the same sheet. Pages without the token stylesheet see the same label in the same place, and a page's bare element rules (`div {}`) still cannot change what was inline. A rule one step more specific can now restyle it (`body .ml-map-loading { … }`), which the inline style never allowed, and `ml-map .ml-map-loading { display: none; }` still hides it. On an element marked `data-nolli` with the token stylesheet loaded, the label takes the muted text colour, the surface and the token font, and keeps its 13 px size.
