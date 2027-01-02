/**
 * @file Core's reader joins the plugin slot (ml-0vdf.9 U3)
 * @module @maplibre-yaml/core/formats/register-reader
 *
 * @description
 * **Experimental** (RFC 2026-12-28-003 §3d). Registers core's formats reader
 * (./reader-plugin) under the slot's `reader` kind at `READER_PROTOCOL`, and
 * hands the formats side its document-side values (./document-side). The
 * formats side's one file with value imports from the document side: the
 * slot's, and the values bundle; every other formats file imports the
 * document side as types only.
 *
 * Imported wherever a reader is built: the map's grid sources
 * (renderer/grid-sources), `resolveStacSources` (data/resolve-stac, the
 * `source-checks` chunk on a CDN page) and the npm root entry (index.ts),
 * which also serves the consumers with a network of their own: the CLI, an
 * editor, the checked phase of validation (U4).
 */

import { plugin, registerPlugin, READER_PROTOCOL } from "../plugins";
import { documentSideValues } from "./document-side-values";
import { useDocumentSide } from "./document-side";
import { formatsReader, loadStacChunk } from "./reader-plugin";
import type { Reader, ReaderOptions, ReaderPlugin, Transport } from "./reader";

useDocumentSide(documentSideValues);

/** The name core's own reader registers under. */
export const CORE_READER = "@maplibre-yaml/core";

/** The version it registers at: core's package.json `version`, defined at build time (build-flags.d.ts). */
export const CORE_VERSION: string = typeof __MAPLIBRE_YAML_CORE_VERSION__ === "string" ? __MAPLIBRE_YAML_CORE_VERSION__ : "unbuilt";

// Register once per page: a second core bundle finds a core reader there
// and adds none (a second registration would be reported as a conflict).
if (!plugin("reader")) {
  registerPlugin({
    kind: "reader",
    protocol: READER_PROTOCOL,
    name: CORE_READER,
    version: CORE_VERSION,
    documentVersions: { min: 1 },
    impl: formatsReader,
  });
}

/** The reader plugin {@link hostReader} builds with. */
function readerInUse(): ReaderPlugin {
  const registered = plugin<ReaderPlugin>("reader");
  return registered && registered.name !== CORE_READER ? registered.impl : formatsReader;
}

/**
 * A reader on `transport`: the one the slot holds for the `reader` kind
 * when a plugin other than core registered it first, else core's own. A
 * registration by another core bundle on the page counts as core's: each
 * bundle reads through its own copy, whose errors are its own classes.
 *
 * @internal
 */
export function hostReader(transport: Transport, options?: ReaderOptions): Reader {
  return readerInUse().createReader(transport, options);
}

/**
 * Load the `stac` chunk now, when core's reader is the one in use: what lets
 * `resolveStacSources` report a chunk that can't load once, for every
 * source, before it reads anything (the next call downloads it again).
 *
 * @internal
 */
export async function prepareStac(): Promise<void> {
  if (readerInUse() === formatsReader) await loadStacChunk();
}

export { formatsReader };
