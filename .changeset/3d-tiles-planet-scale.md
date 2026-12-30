---
"@maplibre-yaml/3d-tiles": patch
---

Google Photorealistic 3D Tiles now stay drawn on a street-zoom first load. Before, the mesh showed for about a second, then the map went black and the Google block lost its credits line. The cause was `ground: auto` on a planet-spanning tileset: it took its height from the first tile under the map centre, which is a coarse one. A coarse tile of the curved planet sags kilometres below the real surface, so the fine tiles that replaced it ended up out of the camera's view, and with no tile visible there were no credits to show. The layer now takes the finest measure under the centre whose error is small next to the camera's distance. That error is the hit tile's `geometricError`, or half the deepest bounding volume's height before any fine mesh has loaded. The layer measures again as tiles change, and again after the centre moves more than 10 km. The layer's `stats()` also report `groundError` and the camera's distance and clip planes.
