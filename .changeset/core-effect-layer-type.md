---
"@maplibre-yaml/core": patch
---

Core now tells the effects package which kind of layer an `effect:` sits on. An effect registered with a deprecated `backend:` that does not draw that layer type (a lines effect on a fill layer) now gets one `deprecation` warning at parse time, at the block's `type` (v1 `effect.type`, v2 `runtime.effect.type`, and in a story's layers), instead of passing silently; the document still loads and the layer renders as its static fallback. With `@maplibre-yaml/effects` loaded, an effect block's type and params still validate on the block itself, as before, so a bad param is a positioned error whether you parse a whole document or a single layer with `LayerSchema`, and whatever the layer's siblings hold. The host interface stays at apiVersion 1: the layer type is an extra optional argument an older effects package ignores.
