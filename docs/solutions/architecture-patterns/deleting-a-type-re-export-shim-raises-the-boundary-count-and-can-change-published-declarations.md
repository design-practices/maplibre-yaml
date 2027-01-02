---
title: "Deleting a type re-export shim raises the boundary count, and pointing importers at a pinned-equal copy can change the published declarations"
date: 2027-01-02
module: "packages/core (renderer host shims, formats/reader.ts, dts build, lint:boundaries)"
problem_type: architecture_pattern
component: tooling
severity: medium
applies_when:
  - "Deleting a type-only re-export file that sits in a different ADR-002 tier from the types it re-exports"
  - "A type is declared twice (a document-side copy pinned equal to a formats-side original by a type test)"
  - "Measuring size deltas of a small refactor against zero-headroom records"
tags: [adr-002, lint-boundaries, dts, tsup, experimental, re-export, reader, size-budgets]
---

# Deleting a type re-export shim raises the boundary count, and pointing importers at a pinned-equal copy can change the published declarations

## Context

Reader U6 (ml-0vdf.9, ml-0vdf.16) deleted `packages/core/src/renderer/{cloud,grid,stac}-host.ts`. They were type-only re-exports of `formats/*-host.ts`, kept since the host-interface inversion (#340) so that no importer had to change. The plan expected the boundary lint to fall after the reader units. Instead, two things surprised:

1. **The count went up: 92 → 100.** Each shim was one runtime-side file re-exporting a formats-side file, so `pnpm lint:boundaries` counted one runtime → formats edge per shim. The 10 runtime files that imported a shim crossed nothing, because renderer → renderer is not a crossing. Deleting the shims removed 3 edges and exposed the 12 real ones (`index.ts` and `cloud-sources.ts` had two each).
2. **The obvious way to avoid those edges changed the published `.d.ts`.** `packages/core/src/formats/reader.ts` (document side) declares a second copy of `GridField` and its parts, pinned equal to `packages/core/src/formats/grid-host.ts` by the tsc fixture (`packages/core/tests/fixtures/reader-types/contract.ts`). Pointing runtime importers at that copy removes the crossings and typechecks. But the copy is `@experimental` with the rest of the reader contract, and the formats-side original is a stable public export. tsup's declaration bundler chose the copy for the shared chunk `dist/ml-map-*.d.ts`. As a result, `<ml-map>`'s public `getGrid`/`gridReady`, as seen from `@maplibre-yaml/core/components`, were declared with the experimental `GridField`. Meanwhile `index.d.ts` still exported the stable one (`GridField$1 as GridField`). No test, typecheck or size gate noticed; the adversarial reviewer did.

## Guidance

- **Expect a shim deletion to raise the count, and say why.** A lint that counts edges per file measures how many files cross, so a re-export in the importer's tier hides every importer behind one edge. Report the count as "N hidden edges made visible", not as a regression. Don't launder the edges through another re-export to keep the number down.
- **When two structurally-equal declarations exist, choose the importer by stability, not by lint count.** Which declaration lands in a shared `.d.ts` chunk is the bundler's choice. So every file whose types can reach a published declaration should name the one with the right docs and tags. In core that is any runtime file, because components, renderer and flow code all reach shared chunks. Here that meant `formats/*-host.ts`, as the shims did.
- **Check the published declarations against the base build, not just the types.** The tsc fixture proves the two copies are the same type. It cannot see doc tags.

```bash
# each published declaration of the type, with the doc line above it; run on the base build and the branch build
grep -rn -B1 "^type GridField = " packages/core/dist --include=*.d.ts
# which local is exported under the public name
grep -o ".\{12\} as GridField," packages/core/dist/index.d.ts
```

On the U5 base and on the fixed U6 head, both shared-chunk declarations read `/** A decoded grid, ready to sample. */`, and `index.d.ts` exports `GridField$1 as GridField`. The broken head had `@experimental` on the `ml-map-*.d.ts` copy.

- **To make the document-side copy the one runtime code names, first align its stability tag with the public type's.** That is a maintainer decision (dropping `@experimental` from copies of already-public types). It is not a side effect of a retire unit.

## Why This Matters

The boundary count is the ADR-002 stream's progress signal, and it was expected to fall. A unit that moves it the "wrong" way without explaining it reads as a regression. A unit that forces it down by choosing the wrong declaration instead silently marks stable public API experimental in every consumer's editor. Neither failure is caught by presubmit: the lint is warn-only, and `.d.ts` doc tags are not typechecked.

## When to Apply

- Before deleting any re-export shim that crosses an ADR-002 tier (`scripts/lib/adr-002-package-map.mjs`): count its importers. That number, minus one, is how far the lint will rise.
- Whenever a type has a pinned copy on the other side of a seam. The reader contract in `packages/core/src/formats/reader.ts` copies `GridField`, `StacLimits`, `ColumnChoice` and the STAC result types.
- **Measuring a small unit's size delta.** Build the base in a scratch copy (`git archive <base-sha>`, then install and build there) and compare test output line for line. Every source edit changes the CDN entry's build id, a hash of the source (about 1 to 2 bytes gzip), and the chunks' hashed shared-module import names (about 1 to 3 bytes each). So a record held at zero headroom flaps on an edit that changes no code. Note that the npm build's `packages/core/dist/formats/geojson-tiler.js` embeds the absolute worktree path in a comment, so builds in different directories differ by about 50 bytes there.

## Examples

Before, the first U6 head, which avoided the edges and changed the published docs:

```ts
// packages/core/src/components/ml-map.ts
import type { GridField } from "../formats/reader.js"; // document-side copy, @experimental
```

After, the fixed head: the published mapping is the same as the base's, and the lint reports 100 with the 8 `GridField` edges explained.

```ts
// packages/core/src/components/ml-map.ts
import type { GridField } from "../formats/grid-host.js"; // the stable public declaration
```

## Related

- `docs/solutions/type-level-contracts-need-a-tsc-fixture-not-expecttypeof.md`: the fixture that pins the copies equal. It checks types, not doc tags.
- `docs/solutions/transport-collapse-prove-neutral-on-old-code-with-a-strict-mock.md`: the consumer-test pattern U6 used for the `BasemapFetcher` → `Transport.fetchJson` fold.
- `docs/plans/2027-01-01-001-reader-interface-plan.md`, "Reader interface: as built": the 49 formats ↔ runtime edges that remain, in five families.
