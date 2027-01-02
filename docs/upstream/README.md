# Upstream offers: drafts, reproductions and prepared commands

Workstream A of ADR-002 (`docs/plans/2026-12-28-002-package-map-and-upstream.md`, sections 5 and 8). Everything here is a draft: **nothing has been posted**, and only the maintainer files, with the `gh` commands each folder's notes carry. Beads: ml-0vdf.1, ml-0vdf.2, ml-aot.140, ml-lzu, ml-6dv, ml-07fu. Prepared 2026-12-28.

| Folder | Target | What | Status |
|---|---|---|---|
| `geomatico-maplibre-cog-protocol/` | geomatico/maplibre-cog-protocol #43 (and #59) | the COG reprojection offer, a side-by-side demo with screenshots, notes | demo verified headless; comment drafts ready |
| `maplibre-gl-js/ml-aot.140.*` | maplibre/maplibre-gl-js, new issue | fill-pattern flashes at an exact integer zoom | reproduced on 6.23.1 and 5.24.2 |
| `maplibre-gl-js/ml-lzu.*` | maplibre/maplibre-gl-js, new issue | sliced tiles re-encoded with drifting coordinates | reproduced on 6.23.1 (19.9 tile units) |
| `maplibre-gl-js/ml-6dv.*` | maplibre/maplibre-gl-js, new issue | globe `queryRenderedFeatures` misses a z0 extrusion | reproduced on 6.23.1, not on 6.17.0 |
| `maplibre-gl-js/ml-07fu.*` | maplibre/maplibre-gl-js #9280, comment | the U0 numbers for the GeoJSON post-back | measurement page run on 6.23.1 |
| `pmtiles/notes.md` | protomaps/PMTiles | range workarounds | not applicable; nothing to file |
| `flatgeobuf/notes.md` | flatgeobuf/flatgeobuf | range workarounds | not applicable; nothing to file |
| `proj4js/notes.md` | proj4js | the EPSG table | nothing existing replaces ours; not offering now |
| `hyparquet/notes.md` | hyparam/hyparquet | a GeoParquet reader | already there; no package of ours |

Each `maplibre-gl-js/<bead>.md` has the search of existing threads, the verification table and the command; `<bead>.issue.md` (or `.comment.md`) is the body alone, for `--body-file`; `<bead>.html` is the single-file reproduction (maplibre-gl from unpkg, `?v=` picks the version). `maplibre-gl-js/verify.mjs` and `geomatico-maplibre-cog-protocol/demo/verify.mjs` rerun everything headless with the repo's Playwright (`node <path>`, from the repo root; both need the network).

## Existing upstream threads found

- geomatico/maplibre-cog-protocol: **#43** (open, the maintainer's own reprojection tracking issue, with geoawd's `setReproject()` hook proposal awaiting a reply), **#59** (open, lat/lon COGs silently misplaced), #33, #32, #36, #39, #58 (closed; the history of declined bbox-only reprojection), #49 (source options, where a `pool` option would sit).
- maplibre/maplibre-gl-js: **#9280** (open enhancement; HarelM would consider it for v7; two AI-generated PRs #9356/#9357 closed, the second with a sharp comment), **#8864** / **#8926** (the globe fix we are a residue of, v6.18.0), #8885, #8560, #9237, #6521 / #7537 (slicing and its default), #7701, #8681, #8918, **#9380** (open PR removing the vt-pbf dependency: the drift fix's home may move), #860 (adjacent pattern flash, 2022).
- protomaps/PMTiles: #584, #11, #24, #93, #512 (none about our cases). flatgeobuf/flatgeobuf: #338, #352, #360, #431 (none about our cases). hyparam/hyparquet: #124, #127 (GeoParquet already merged).

## Prepared commands (maintainer only; see each notes file for the body)

```bash
gh issue comment 43   --repo geomatico/maplibre-cog-protocol --body-file docs/upstream/geomatico-maplibre-cog-protocol/issue.md
gh issue comment 59   --repo geomatico/maplibre-cog-protocol --body-file docs/upstream/geomatico-maplibre-cog-protocol/comment-59.md
gh issue create       --repo maplibre/maplibre-gl-js --title "fill-pattern renders at the wrong scale for one frame when a zoom lands exactly on an integer" --body-file docs/upstream/maplibre-gl-js/ml-aot.140.issue.md
gh issue create       --repo maplibre/maplibre-gl-js --title "Sliced (overzoomed) vector tiles are re-encoded with accumulating coordinate error: writeGeometry truncates fractional deltas but keeps the fraction in its running position" --body-file docs/upstream/maplibre-gl-js/ml-lzu.issue.md
gh issue create       --repo maplibre/maplibre-gl-js --title "Globe: queryRenderedFeatures misses a fill-extrusion at zoom 0 at a pixel where it is drawn (since 6.18.0 / #8926)" --body-file docs/upstream/maplibre-gl-js/ml-6dv.issue.md
gh issue comment 9280 --repo maplibre/maplibre-gl-js --body-file docs/upstream/maplibre-gl-js/ml-07fu.comment.md
```

The issue bodies link the reproductions at `raw.githack.com/.../main/docs/upstream/...`: merge this PR first, or edit the links to the branch (`mariogiampieri/upstream-offers`) before filing. The maplibre-gl bodies carry the AI-assistance line their template asks for; keep it.

## Decisions needed

1. **geomatico: comment on #43 or a new issue?** The drafts assume a comment on #43, because it is the maintainer's own tracking issue and geoawd's hook proposal sits there unanswered; a new issue would split the thread. The alternative command is in `notes.md`. Related: whether to say we would build on geoawd's `setReproject()` hook and his package (the draft says the pieces fit together and offers either shape) or to present ours as an independent whole.
2. **geomatico: wait for the maintainer's reply to geoawd first?** The hook offer is from 2026-11-22 with no reply in five weeks; posting now adds a second voice asking the same question, which may help or crowd. The draft is written to help.
3. **maplibre-gl #9280: post the numbers now or wait for v7 planning?** HarelM framed it as a v7 item and just closed a low-quality PR on it; the comment offers measurements only and a re-run on a branch. Posting now is low risk; the draft avoids any hint of a PR.
4. **ml-0vdf.2: close both halves** (pmtiles and flatgeobuf not applicable, the EPSG table has no replacement) on the strength of the notes, or keep it open for the optional "200 to a range request" flatgeobuf note and the hyparquet footer-read idea. Recommendation: close, and file the two optional ideas as unlabeled beads if wanted.
5. **Demo fixtures.** The demo's default file is a Sentinel-2 scene from the AWS Open Data bucket (the one in their #36); its attribution line is in the page. If a self-hosted default is preferred, `?cog=imagery-32632` is ours.
