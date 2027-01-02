# ml-aot.140: fill-pattern shows the wrong scale for one frame on an exact integer zoom

Prepared 2026-12-28. Not posted. New issue (no existing thread covers it).

## Existing threads searched

`gh search issues --repo maplibre/maplibre-gl-js --include-prs`, open and closed, for: pattern flash integer zoom, crossfade pattern flicker, getCrossfadeParameters, lastIntegerZoom, fill-pattern flicker zoom, line-pattern flicker, fadeDuration pattern, fill-pattern blink, pattern tiles flicker zooming. No hit describes this.

- #860 (closed 2022, fix #1765): a flash when a pattern is *switched* with `setPaintProperty` at pixelRatio > 1. Adjacent, not this.
- #8239 (merged 2026-09): SDF fill patterns. Touches the pattern shader path only.

Verdict: novel; file a new issue.

## Reproduction

`ml-aot.140.html` beside this file (single HTML, maplibre-gl from unpkg, `?v=` picks the version). A fill-pattern of vertical stripes; the zoom is driven from 15.80 to 16.05 in steps of 0.01 on a 60 fps clock (`maplibregl.setNow` + `map.redraw()`), and after each frame the page counts black/white transitions along the canvas's middle row.

Verified headless 2026-12-28 (`node docs/upstream/maplibre-gl-js/verify.mjs`, `ONLY=ml-aot`):

| maplibre-gl | transitions at z 15.99 / **16.00** / 16.01 |
|---|---|
| 6.23.1 (latest) | 31 / **63** / 33 |
| 5.24.2 | 31 / **63** / 33 |

The frame at exactly 16.00 shows the stripes at half the period of its neighbours.

Link for the template: after push, `https://raw.githack.com/design-practices/maplibre-yaml/mariogiampieri/upstream-offers/docs/upstream/maplibre-gl-js/ml-aot.140.html?v=6.23.1` (replace the branch with `main` after merge), or paste the file into jsbin as the template asks.

## Command (maintainer only)

```bash
gh issue create --repo maplibre/maplibre-gl-js \
  --title "fill-pattern renders at the wrong scale for one frame when a zoom lands exactly on an integer" \
  --body-file docs/upstream/maplibre-gl-js/ml-aot.140.issue.md
```

The body is in `ml-aot.140.issue.md` (the bug template, filled in).
