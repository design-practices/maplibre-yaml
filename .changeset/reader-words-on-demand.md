---
"@maplibre-yaml/core": patch
---

The file-format readers (PMTiles, FlatGeobuf, GeoParquet, COG, grid and STAC sources) no longer carry their own messages: what a reader says about a file it can't read, and its hints while it reads, now come from one new on-demand file, `chunks/reader-words.js` (`formats/reader-words.js` in the npm build), which a page downloads beside the first reader it uses. Every message reads exactly as before, the entry carries none of them, and each reader's file is smaller. A self-hosted copy needs the new file too, as it needs every file in `dist/`; a `chunks/` folder left over from an earlier version is reported with the usual "copy the whole `dist/` folder" notice instead of being run.
