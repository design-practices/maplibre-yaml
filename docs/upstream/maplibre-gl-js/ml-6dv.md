# ml-6dv: globe `queryRenderedFeatures` misses a zoom-0 fill-extrusion at a drawn pixel (residue of #8864 / #8926)

Prepared 2026-12-28. Not posted. New issue, citing the parent thread and its fix.

## Existing threads searched

- **#8864** (closed 2026-11-10): "queryRenderedFeatures returns most fill-extrusion pixels as misses on the globe projection at low zoom (works on mercator)". Tested at z8–11, pitch 60. Closed by:
- **#8926** (merged 2026-11-10, shipped in **v6.18.0** on 2026-11-11): "fix: queryRenderedFeatures missing fill-extrusion walls and roofs on the globe". Replaced `pixelPosMatrix` with `transform.projectTileCoordinates`; the PR text reports globe hits going "from 54% to 95%" at z10, i.e. explicitly not complete.
- #8885 (closed, superseded by #8926): a shader-side alternative.
- #8560 (merged, 6.12.0): the earlier zoomed-in-as-mercator case.
- #9237 (merged, v6.22.0): fill-extrusion picking with 3D terrain; cross-references #8926, unrelated to the globe at z0.
- Release notes v6.19.0 through v6.23.1: no further globe query change.

Nothing filed after #8926 for the globe at low zoom. Verdict: a new issue as a residue report, citing #8864 and #8926.

## Reproduction

`ml-6dv.html` beside this file: globe at zoom 0, centre [30, 40]; one fill-extrusion polygon over [-120, 120] × [-10, 10], height 150000, and a flat `fill` of the same polygon as control; `queryRenderedFeatures(map.project([0, 0]))` per layer, and the canvas pixel at that point read back.

Verified headless 2026-12-28 (`ONLY=ml-6dv node docs/upstream/maplibre-gl-js/verify.mjs`, swiftshader):

| maplibre-gl | extrusion hits | flat fill hits | pixel at the point |
|---|---|---|---|
| 6.17.0 | 1 | 1 | (148, 49, 27): the extrusion's shaded red |
| 6.23.1 | **0** | 1 | (148, 49, 27): drawn, not hit |

Matches the bead's bisect (works ≤ 6.17.0, misses from 6.18.0). `e2e/gallery.spec.ts` U15 carries `GLOBE_EXTRUSION_QUERY_FLOOR = 6.18.0` with an `upstream` annotation; when fixed, turn the floor into a range.

Link for the template: `https://raw.githack.com/design-practices/maplibre-yaml/mariogiampieri/upstream-offers/docs/upstream/maplibre-gl-js/ml-6dv.html?v=6.23.1` (then `main`).

## Command (maintainer only)

```bash
gh issue create --repo maplibre/maplibre-gl-js \
  --title "Globe: queryRenderedFeatures misses a fill-extrusion at zoom 0 at a pixel where it is drawn (since 6.18.0 / #8926)" \
  --body-file docs/upstream/maplibre-gl-js/ml-6dv.issue.md
```

Side note from the bead, not for upstream: the `file://` card in `ml-map.ts` says browsers won't start the worker where the real condition is maplibre-gl 6.0–6.16 (#8912 fixed it in 6.17); reword when touching that card.
