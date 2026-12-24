---
"@maplibre-yaml/effects": patch
---

Effects use much less memory on high-DPR phones. Screen passes and the ground-shadow mask now draw at most at DPR 2: on a DPR 3 screen the frame is copied down once with a filtered blit, the passes run at that size (`s.size`, `s.texel` and `s.pixel` are on its grid) and the last pass draws the full frame, cutting those targets to 4/9 of their memory (a full-screen 390×844 phone: 22.6 MB of screen targets down to 10 MB, the shadow mask 2.8 MB to 1.3 MB). Desktop screens at DPR 2 or below are unchanged, and an antialiased map keeps full-size screen targets (a multisampled frame cannot be blitted to another size). The building-mesh cache now also has a byte budget, so a long pan no longer piles up meshes until the 96-tile count limit; the meshes in view are never evicted.
