---
"@maplibre-yaml/core": patch
---

Core now tells the effects package which kind of layer an `effect:` sits on. With `@maplibre-yaml/effects` loaded, an effect block is validated where the document collects its layers (v1 `effect`, v2 `runtime.effect`), with the layer's type passed to the effects host, and its errors keep their positions. An effect registered with a deprecated `backend:` that does not draw that layer type (a lines effect on a fill layer) now gets one `deprecation` warning at parse time, at the block's `type`, instead of passing silently; the document still loads and the layer renders as its static fallback. The host interface stays at apiVersion 1: the layer type is an extra optional argument an older effects package ignores.
