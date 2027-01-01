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
 * Imported by the npm root entry (index.ts), for the consumers that hold a
 * network of their own: the CLI, an editor, the checked phase of
 * validation (U4). The map's own path does not import it, so no CDN payload
 * carries a `Reader` (its `probe` and `readFeatures` would cost the
 * `source-checks` chunk about 1.4 KB gzip): the map and `resolveStacSources`
 * build the grid and STAC chunks' hosts from the runtime transport with the
 * same builders the reader uses (formats/cloud-readers.ts).
 */

import { plugin, registerPlugin, READER_PROTOCOL } from "../plugins";
import { documentSideValues } from "./document-side-values";
import { useDocumentSide } from "./document-side";
import { formatsReader } from "./reader-plugin";
import type { Reader, ReaderOptions, ReaderPlugin, Transport } from "./reader";

useDocumentSide(documentSideValues);

/** The name core's own reader registers under. */
export const CORE_READER = "@maplibre-yaml/core";

// Register once per page: a second core bundle finds a core reader there
// and adds none (a second registration would be reported as a conflict).
if (!plugin("reader")) {
  registerPlugin({
    kind: "reader",
    protocol: READER_PROTOCOL,
    name: CORE_READER,
    version: "built-in",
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

export { formatsReader };
