---
"@maplibre-yaml/effects": minor
---

Effects now draw on globe maps at the zooms MapLibre renders flat. An effect decides by the projection MapLibre is actually drawing, not by the document's `projection:`. A globe map renders flat from about zoom 12 up, and there extrusion, fill and line effects draw exactly as they do on a Mercator map, with the same programs and the same pixels. Before, they declared absence on any globe map. Where the sphere shows, those kinds are still pending: each one shows its static layer with one console warning (`effects on fills are not available on globe yet`) and draws again once the map renders flat. Screen passes now draw on the globe at every zoom, the sphere included. The floor for the globe is still maplibre-gl 5.24.
