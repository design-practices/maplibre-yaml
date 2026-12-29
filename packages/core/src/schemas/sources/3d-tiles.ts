/**
 * @file 3D Tiles source schema (ml-3mwb.7.17)
 * @module @maplibre-yaml/core/schemas/sources/3d-tiles
 *
 * @description
 * The `type: 3d-tiles` source: an OGC 3D Tiles tileset (1.0 or 1.1), drawn by
 * a `3d-tiles` layer through a registered 3D Tiles renderer. MapLibre has no
 * such source; the name and `url` are Navara's (MapLibre's 3D globe engine),
 * so a document maps one to one onto it. Import it through `../source.schema`,
 * the stable path.
 */

import { z } from "zod/v3";
import { ResourceURLSchema } from "./shared";

/** The `provider:` shorthands a 3D Tiles source takes. */
export const TILES_PROVIDERS = ["google"] as const;

/**
 * A 3D Tiles source: a tileset by `url:`, or a provider's tileset by
 * `provider:` (Google Photorealistic 3D Tiles).
 *
 * @remarks
 * Closed on purpose, as the grid source is: MapLibre never reads this
 * object, so a misspelt key gets a did-you-mean instead of silence.
 *
 * Exactly one of `url` and `provider`. `key` goes with `provider: google`
 * and is usually left out: the page supplies it (`google-maps-key` on
 * `<ml-map>`, `googleMapsKey` on the Astro components), and the page's key
 * wins. `mlym emit` writes a `YOUR_GOOGLE_MAPS_KEY` placeholder unless
 * `--include-key`. A `provider: google` document draws no non-Google
 * basemap (Google's Map Tiles API terms, ToS 3.2.3(e)): Google's mesh is the
 * basemap, with the document's own data on top. These rules live in
 * `parser/tiles-checks.ts` (the source union is at the TypeScript
 * instantiation-depth limit and cannot take a refinement).
 *
 * @example
 * ```yaml
 * sources:
 *   shinjuku:
 *     type: 3d-tiles
 *     url: https://example.com/shinjuku/tileset.json
 *     attribution: "出典：国土交通省 PLATEAU"
 * ```
 *
 * Google Photorealistic 3D Tiles: `{ type: 3d-tiles, provider: google }`,
 * in a document whose basemap is an inline style with no sources.
 */
export const TilesSourceSchema = z.object({
  type: z.literal("3d-tiles").describe("Source type"),
  url: ResourceURLSchema.optional().describe("URL of the tileset.json (OGC 3D Tiles 1.0 or 1.1); or use provider:"),
  provider: z
    .enum(TILES_PROVIDERS)
    .optional()
    .describe(
      "A provider's tileset instead of url: google (Photorealistic 3D Tiles; the document then draws no non-Google basemap)"
    ),
  key: z
    .string()
    .optional()
    .describe(
      "The provider's API key. Usually left out: the page's google-maps-key wins, and mlym emit writes a placeholder unless --include-key"
    ),
  attribution: z.string().optional().describe("Attribution text for the tileset"),
});

/** Inferred type for a 3D Tiles source. */
export type TilesSource = z.infer<typeof TilesSourceSchema>;
