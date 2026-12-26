---
"@maplibre-yaml/effects": patch
---

An extrusion effect draws a wall that crosses a tile edge the same way on every load. On maplibre-gl 6 each tile beyond the source's maxzoom carries its own copy of a wall, a few units off the others. The wall's texture coordinate across the edge came from whichever tile's mesh finished building first, so two loads of the same map could put a wall's ink and window grid a pixel apart at that edge. The stitched wall's true ends are now the mean of every loaded tile's copy, whatever order the tiles arrive in. They are recomputed when a tile is evicted, and patches queued for a mesh that is being rebuilt are dropped so they can't land on the new buffer.
