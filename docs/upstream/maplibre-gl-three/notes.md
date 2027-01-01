# safwat-halaby/maplibre-gl-three: the 3D Tiles offer (ml-0vdf.20)

Prepared 2027-01-01. Nothing here has been posted. The maintainer files it.

Source of the decision: ADR-002, Naming, "second clause" (docs/plans/2026-12-28-001-adr-002-package-split-and-naming.md, merged in #357). Under it, `@nolli/3d-tiles` is the nolli adapter, not a fourth MapLibre 3D Tiles plugin, and its renderer-level differences are offered to maplibre-gl-three.

## What exists in this folder

| File | What |
|---|---|
| `issue.md` | The offer, written for the maintainer (Safwat Halaby, @safwat-halaby). It is a new issue because the tracker is empty. The title is in the HTML comment at the top. |
| `demo/index.html` | A side-by-side page. Details below. |
| `demo/verify.mjs` | Renders four views headless with the repo's Playwright, reads each side's state, and runs the projection probe. Exits 1 on any failure. |
| `demo/screenshot-*.png` | The output of `verify.mjs` on 2027-01-01 (Chromium headless, SwiftShader). |

The demo page:

- **Left:** maplibre-gl-three 3.1.0 from jsDelivr, set up as its README and CDN example do (default EGM96 datum, the README's `up: -234` offset for AGI), on three 0.187.0 and 3d-tiles-renderer 0.5.4.
- **Right:** `@maplibre-yaml/core` and `@maplibre-yaml/3d-tiles` built from this repository, with `ground: auto`, on three 0.188.0 and 3d-tiles-renderer 0.5.5.
- **Both:** maplibre-gl 6.20.0 (maplibre-gl-three's floor), the OpenFreeMap positron basemap, the globe projection, and linked cameras.
- **Versions:** the import map's `scopes` give each side its own three.js and 3d-tiles-renderer.
- **Tilesets:** `?tileset=agi` (the default; the tileset their README uses) and `?tileset=plateau` (PLATEAU Shinjuku `no_texture`, CC BY 4.0). The spike names no public tileset at UTM or globe scale, so PLATEAU is the second one: city-scale, and still visible just below z12.

**Why the right side is built, not loaded from a CDN.** The published `@maplibre-yaml/core` 0.12.0 contains neither the plugin slot (`Symbol.for("@maplibre-yaml/plugins")`) nor the older host key. I checked with `grep` on unpkg's `register.browser.js`. The 3d-tiles package is also not on npm. So no published core draws a `3d-tiles` layer yet, and the page imports `../../../../packages/{core,3d-tiles}/dist`. Comments in the page mark the two imports to switch to unpkg once both packages are published.

## Verification (2027-01-01)

To reproduce, run these from the repo root. Exit code 0.

```bash
pnpm --filter @maplibre-yaml/core build && pnpm --filter @maplibre-yaml/3d-tiles build
node docs/upstream/maplibre-gl-three/demo/verify.mjs
```

| View | `projectionTransition`, variant | Left (maplibre-gl-three 3.1.0) | Right (3d-tiles, built) |
|---|---|---|---|
| AGI, globe, z11.5, pitch 55 | 0.5, globe | not drawn: 0 visible tiles, **0 tileset updates** | drawn: 1 tile, 18k triangles, ground 297.3 m (bounds) |
| AGI, globe, z11.9 | 0.1, globe | not drawn, 0 updates | drawn |
| PLATEAU, globe, z11.8, pitch 60 | 0.2, globe | not drawn, 0 updates | drawn: 24 tiles, 108k triangles, ground 53 m (bounds). Faint at this zoom: grey on grey, beside the "Shinjuku" label |
| AGI, globe, z16 (control) | 0, mercator | drawn: 4 tiles | drawn: 1 tile |

Projection probe: the layer's `debugProject()` (the last frame's matrices) against `map.project()`, in CSS px, AGI page, pitch 40:

| Zoom | Transition | Centre | 5 km NE |
|---|---|---|---|
| 6 | 1 | 0 | 0.01 |
| 11 | 1 | 0 | 0.31 |
| 11.9 | 0.1 | 0 | 0.58 |

Reading the results:

- **The headline claim holds** on the package as built. Below z12 on the globe, maplibre-gl-three never updates its tileset (its `render` returns while `projectionTransition > 0`, `ThreeLayerImpl.ts`), and ours draws within a pixel of MapLibre.
- **Heights at z16.** Their mesh sits visibly higher than ours. That is expected: their README offset assumes terrain, and neither pane has terrain. The issue says so.
- **Refinement differs.** In visible tiles, theirs against ours: 4 against 1 at z16, 21 against 15 at z17, 4 against 26 at z18. This was measured with a throwaway script that was not committed. Their mesh sits about 100 m higher, so camera distances differ and this is not like-for-like. It is reported neutrally in the issue. If Safwat asks, comparing screen-space error at equal heights (`verticalDatum: { enabled: false }` plus `offset: { up: -297.3 }` on the left) is the fair test.
- **Tofu glyphs.** PLATEAU's attribution line (出典：国土交通省 PLATEAU) and the Japanese basemap labels render as boxes in the headless screenshots, because headless Chromium on this box has no CJK font. A desktop browser shows them correctly.
- **Network.** All four views load maplibre-gl, three, 3d-tiles-renderer and maplibre-gl-three from jsDelivr, the basemap from OpenFreeMap, and the tilesets from S3 and PLATEAU's CMS.

## Existing threads

**None.** On 2027-01-01, `gh issue list -R safwat-halaby/maplibre-gl-three --state all --limit 100` and `gh pr list ... --state all` both returned nothing. Issues are enabled and the search total is 0. There is no globe, geoid or Google thread to join, so the offer has to be a new issue.

Repository state:

- 8 stars and 160 commits (2026-06-11 to 2026-11-30), one maintainer.
- v3.1.0 released 2026-11-30, with no push since.
- No CONTRIBUTING file, no `.github/` and no issue templates. `docs/contact.md` points to GitHub issues.
- The README's design philosophy says "thin wrapper only", which is why the issue offers Google as a recipe and the budgets as a passthrough.
- Upstream already documents the globe gap as a known limitation (`docs/features.md`). The 3.0.0 changelog added the hide on purpose, "to prevent rendering the scene with the wrong projection".

## What we keep after a yes, and what shrinks

**Stays in `@nolli/3d-tiles`, whatever the answer** (these belong to nolli, per the ADR-002 table row):

- the `3d-tiles` document vocabulary and its validation;
- `fallback:`;
- the lossy `emit`;
- the plugin-slot host (`host.ts`, `slot.ts`, `register.ts`);
- the effects hook (`effect.ts`, the `onBeforeCompile` patching);
- the Google basemap refusal, which is a document rule;
- the notices.

**Shrinks after a yes.** `scene.ts` stops owning the camera sync and the frame maths and drives maplibre-gl-three's `ThreeLayer` and `ThreeDTilesAsset` instead:

| Piece | What changes |
|---|---|
| `geo.ts` | `enuToGlobe`, `enuToMercator` and the ECEF/ENU helpers go upstream. `sunFromLight` stays, because it is effects-specific. |
| `ground: auto` | Becomes upstream's `offset: 'auto'`. The document keyword stays ours and maps onto it. |
| `budget.ts` | Shrinks to choosing the numbers and passing them through the new options (or stays whole if upstream takes only the passthrough). |
| Google | The credits and session glue go upstream if they want it as code; otherwise they stay ours and upstream gets a docs recipe. |

**Costs of depending on upstream.** The adapter then needs a peer dependency on `maplibre-gl-three` and inherits:

- its floors: maplibre-gl ^6.20 against our 5.24, and three ^0.187;
- `proj4` and `geotiff` as regular dependencies, unless they make those optional;
- a datum fetch, unless we pass `verticalDatum: { enabled: false }`, which `ground: auto` implies.

The bigger coupling is the effects hook. It patches three.js materials and needs our three pin (`~0.188`) to match theirs.

**After a no:** nothing moves. The adapter keeps all of this and keeps crediting `MapCameraSync`. Record the answer on ml-0vdf.20 and in the ADR-002 3D Tiles row.

## Commands, ready to run (maintainer only)

Open the issue. It is new, because there is no thread to comment on. Strip the HTML comment at the top of `issue.md` first, or pass a stripped copy:

```bash
sed '1,/^-->$/d' docs/upstream/maplibre-gl-three/issue.md > /tmp/mgt-issue.md
gh issue create --repo safwat-halaby/maplibre-gl-three \
  --title "3D Tiles below z12 on the globe, grounding without terrain, Google tiles, memory budgets: would you take them?" \
  --body-file /tmp/mgt-issue.md
```

Before posting:

- `issue.md` links to `/blob/main/...` and `/tree/main/docs/upstream/maplibre-gl-three/demo`. Merge this PR first, or point the demo link at the branch.
- The issue contains no `gh` mention and no secrets. The demo loads only public files and never touches Google.

## Decisions for the maintainer

1. **Post before or after publishing?** Today Safwat can run the right pane only by cloning and building this repo; published core 0.12.0 cannot draw 3D Tiles. Three options:
   - post now, and say in the issue that the right pane needs a build (the issue already says "built from our repository");
   - wait until core 0.13 and the 3d-tiles package are on npm, and switch the two imports to unpkg;
   - host the page on the docs site.

   Recommended: wait for the publish if it is close, otherwise post now with the screenshots doing the work.
2. **The grants paragraph.** Keep the offer to help with a Cesium ecosystem grants application, soften it, or drop it. It is written as an offer with no pressure. The page was live on 2027-01-01, but I could not confirm that a round is open.
3. **Our "6.5 MB geoid" wording is out of date.** maplibre-gl-three 3.1.0 fetches the 15-arcminute EGM96 grid by default, which is 1.19 MiB. The 6.25 MiB (about 6.5 MB) file is the optional 5-arcminute grid, and the datum can be turned off. The spike, the 3D Tiles plan, ADR-002's bead text and ml-0vdf.20 all say "6.5 MB". `issue.md` uses the correct figures. Filed as a follow-up bead so the docs can be corrected outside this PR's scope.
4. **The AGI tileset's licence is unstated.** It is Cesium sample data rehosted by the maplibre-gl-three author. Using it in a demo addressed to that author is fine, but it should not go into our docs (spike, risk 6).
