# geomatico/maplibre-cog-protocol: the COG reprojection offer (ml-0vdf.1)

Prepared 2026-12-28. Nothing here has been posted. The maintainer files.

## What exists in this folder

| File | What |
|---|---|
| `issue.md` | The offer, written for the maintainer (oscarfonts) and the hook's author (geoawd). Recommended as a comment on #43; the HTML comment at its top carries the title for the new-issue alternative. |
| `comment-59.md` | A short comment for #59 (lat/lon COGs pass the projection check silently): the two-line guard, and a pointer to #43. |
| `demo/index.html` | Side by side: their 0.10.0 UMD (unpkg) on the left, `@maplibre-yaml/core@0.11` (unpkg) on the right, cameras linked. `?cog=<key>` picks the file, `?left=twin` makes the left draw GDAL's EPSG:3857 twin. Two copies of maplibre-gl on purpose (unpkg and esm.sh), because a protocol is registered per module and both register `cog`. |
| `demo/verify.mjs` | Renders four scenarios headless with the repo's Playwright and compares the two panes pixel by pixel. |
| `demo/screenshot*.png` | Its output, 2026-12-28, Chromium 1.62 headless. |

## Verification (2026-12-28)

`node docs/upstream/geomatico-maplibre-cog-protocol/demo/verify.mjs` from the repo root, exit 0:

| Scenario | Left (geomatico 0.10.0) | Right (core 0.11) | Pane difference |
|---|---|---|---|
| Sentinel-2 `S2A_36QWD_20200701` TCI, UTM 36N, 235 MB (the file from their #36) | `COG projection EPSG:32636 … is not supported` | draws, fitTo 32.99–34.04 E, 16.18–17.20 N, zoom 8.65 | 76 % of pixels differ (right has the image) |
| `imagery-32632.cog.tif` (UTM 32N), left drawing the 3857 twin | draws the twin | draws the UTM original | mean 4.6 / 255, 3.5 % of pixels over 24 |
| `imagery-moll.cog.tif` (Mollweide, user-defined GeoKeys), left the twin | draws the twin | draws the original | mean 8.3 / 255, 6.9 % |
| `imagery-4326.cog.tif` (lon/lat) | no error, nothing drawn, bounds collapsed near 0,0 (#59 reproduced) | draws | 76 % differ |

The twin differences are antialiasing and the UTM frame's true outline in Mercator (the stair-step at the right pane's edge; the twin was clipped to a Mercator rectangle by GDAL). Both libraries were loaded from the CDN as the maintainers would load them, on maplibre-gl 6.12.0 (the version core's e2e runs on; the page pins it in two places).

## Existing threads (read 2026-12-28, 59 issues and PRs in the repo)

- **#43** (open, 2026-05-28, by the maintainer): "Support arbitrary projections via @developmentseed/raster-reproject". Two comments by geoawd: a working build on raster-reproject + proj4 (Irish Grid, checked against GDAL, mean < 1 m), then on 2026-11-22 a small hook PR offer (`setReproject()`, ~350 lines, core gains no deps) with the CRS code in a separate package, `@geomatico/maplibre-cog-reproject` (built-in 29902, 2157, 4326; `registerProjection` for others; proj4 ^2.22 + raster-reproject ^0.8.1). **No maintainer reply yet.** This is where our offer belongs.
- **#59** (open, 2026-11-30): lat/lon COGs pass the projection check and draw nothing. No comments. Our preflight covers it; `comment-59.md`.
- **#33** (closed): EPSG:4326 for a world DEM. Maintainer, 2025-12-19: "I didn't want to support reprojection on the browser … but there's an open PR #32, so I may reconsider."
- **#32** (closed PR, SvenVw): proj4 on the bbox only; discarded 2026-01-20 after kylebarron explained corner-only reprojection distorts; maintainer: "If we ever address this, it will be GPU based for performance reasons", then "raster-reproject could be used to reproject each tile off screen".
- **#36** (closed): the Sentinel-2 36QWD scene not showing. Maintainer: EPSG:32636, "this library only supports Google Mercator". Our demo's default file.
- **#39** (closed PR, jcoyne): "Only convert from mercator if it is using EPSG:3857". Declined for the same reason as #32.
- **#58** (closed PR, geoawd): the Irish Grid build opened against the upstream by mistake.
- Also relevant to the Pool item (ml-cnv.12): **#49** (merged PR, pcace) added `setSourceOptions` for geotiff source parameters; a `pool: false` option would sit beside it.

Repo state: 169 stars, 26 forks, 3 open issues, last push 2026-09-21, v0.10.0 on 2026-09-18, one active maintainer (72 of 79 commits).

## What we keep after a yes

- `colorRamp:` palette and ramp options on the document side, STAC glue, `fitTo` from the header, the document-side checks (`mlym validate` reads COG headers), the message wording and the lazy-chunk seam.
- The `cog` chunk shrinks to the plugin plus a thin adapter; `cog-warp.ts`, `proj.ts` for COG and the preflight move upstream (the vector readers keep `proj.ts` and the table, which stay ours regardless). Package map section 6 then names the formats plugin without "COG warping" in its surface.

After a no: nothing moves; the formats plugin carries the warp, as the package map assumes today. Record the answer in ADR-002 open question 8.

## Commands, ready to run (maintainer only)

Comment on #43 (recommended):

```bash
gh issue comment 43 --repo geomatico/maplibre-cog-protocol \
  --body-file docs/upstream/geomatico-maplibre-cog-protocol/issue.md
```

Comment on #59:

```bash
gh issue comment 59 --repo geomatico/maplibre-cog-protocol \
  --body-file docs/upstream/geomatico-maplibre-cog-protocol/comment-59.md
```

New issue instead (if the maintainer prefers a thread of its own; strip the HTML comment at the top first):

```bash
gh issue create --repo geomatico/maplibre-cog-protocol \
  --title "Non-Web-Mercator COGs: EPSG:4326 in closed form, projected CRSs through a refined mesh, a header preflight. Would you take it?" \
  --body-file docs/upstream/geomatico-maplibre-cog-protocol/issue.md
```

Before posting, replace the `/blob/main/docs/upstream/...` demo link in `issue.md` with the branch URL if this PR is not yet merged, or merge first. The issue body has no `gh` mention and no secrets; the demo loads only public files.
