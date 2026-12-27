---
"@maplibre-yaml/effects": minor
---

The effect inputs (`i.*`) are now described as data. A new subpath, `@maplibre-yaml/effects/contract-inputs-doc`, exports every input's GLSL type, units, coordinate frame, and on each kind of geometry the contract covers (extrusion walls and roofs, fills and lines today; the whole frame, glTF models, 3D Tiles, circles, symbols, heatmaps, rasters and hillshade as the intended contract) what it reads and its neutral value, the value it reads where a kind cannot supply it. The neutral values are each kind's current ones (for example `edge` is 0 on walls and 1024 on fills and lines), so no effect draws differently. The `EffectInput` struct is now emitted from the same data, and the shaders it assembles are byte-for-byte unchanged. The subpath is experimental and reached by no main entry, so pages load nothing extra.
