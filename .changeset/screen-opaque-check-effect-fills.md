---
"@maplibre-yaml/effects": patch
---

A screen pass placed `before:` a fill layer no longer warns that the fills above it are opaque and processed by the pass when those fills carry their own layer effect (the fills backend's `effect:`). Such a fill is drawn by its effect in the layer's slot, in order, so the pass never sees it; the warning fired anyway because the check ran before the effect's backend had loaded and hidden the static layer. Fills without an effect (and fills whose effect could not draw) are still reported, once.
