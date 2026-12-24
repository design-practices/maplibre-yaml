---
"@maplibre-yaml/core": minor
---

`light.sun` lights a map from where the sun is. Give a `date`, a local `time` and a `timezone` (an IANA name, `UTC` or `±HH:MM`), and the light comes from NOAA's solar position for that moment, seen from the map's initial centre or from `at: [lng, lat]`; or place the sun directly with `azimuth` and `altitude`. It is sugar over MapLibre's own light: the live map and `mlym emit` both resolve it to `light: { anchor: map, position: [1.15, azimuth, 90 − altitude] }` with your `color` and `intensity`, so the exported style is lit exactly like the live map and `--strict` accepts it (a sun below the horizon keeps its true polar angle). The parser names the line of a malformed date or time, an unknown time zone, a missing zone, or a `position` or `anchor: viewport` written beside `sun`. The solar code ships as its own chunk (`chunks/sun.js`, about 3.3 KB gzipped) that only documents with `light.sun` download.
