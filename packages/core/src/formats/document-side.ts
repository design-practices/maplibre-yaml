/**
 * @file What the formats side uses of the document side, handed in rather than imported (ml-0vdf.9 U3)
 * @module @maplibre-yaml/core/formats/document-side
 *
 * @description
 * ADR-002 makes the formats readers a plugin that imports nothing from this
 * repo. Until the extraction (where the plugin keeps its own copy of the
 * contract, kept in step by a diff test, as `@maplibre-yaml/effects` does
 * for `PluginKind`), the formats reader and the reader chunks' hosts still
 * use a few document-side values: the failure factory, format detection,
 * the URL scheme check, the console wording and the property-name record.
 * They reach them through this holder, which the runtime
 * (renderer/cloud-sources) and core's reader registration
 * (formats/register-reader) fill with formats/document-side-values.ts as
 * they load; the formats files import the document side as types only, so
 * those edges erase at build. The same hand-over the reader chunks already
 * take (`useHost`).
 */

import type { DocumentSide } from "./document-side-values";

export type { DocumentSide };

let given: DocumentSide | undefined;

/** Hand the formats side its document-side values (the runtime and formats/register-reader, as they load). @internal */
export function useDocumentSide(side: DocumentSide): void {
  given = side;
}

/** The document-side values, once the runtime or core's reader registration has handed them over. @internal */
export function documentSide(): DocumentSide {
  if (!given) throw new Error("maplibre-yaml: the formats side ran before the document side was handed to it (formats/document-side)");
  return given;
}
