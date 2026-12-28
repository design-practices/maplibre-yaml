# flatgeobuf (TS): the static-host range workarounds (ml-0vdf.2, second half)

Prepared 2026-12-28. Nothing to file. Recommend closing the flatgeobuf half of ml-0vdf.2.

## What flatgeobuf's HTTP reader does (`src/ts/http-reader.ts`, master, read 2026-12-28)

- **No suffix ranges.** Every request is `bytes=${begin}-${begin + length - 1}` (line 453). It reads 8 bytes of magic, 4 bytes of header length, then the header with an assumed 2,024-byte prefetch plus the first three index layers (about 13 KB), all explicit ranges from 0.
- **The total file size is never needed.** The index size is computed from the feature count (`calcTreeSize`, lines 183–186); there is no `Content-Range` or `Content-Length` read anywhere in the file.
- **416 on an overshooting range** (lines 489–494, the fix for their #338 against static-web-server, closed 2026-12-11): when `requiredLength < length`, it retries with just the bytes required. Handled.
- **200 instead of 206** is not detected: `response.ok` passes and the body is sliced as if it were the range (lines 418, 495–497). Offset-0 reads survive it; a later read would get the wrong bytes. Not one of our two cases.

Issues searched (416, Content-Range, GitHub Pages, range request, CORS): #338 (above), #352 (`If-Range` and CDNs), #360 (ranges only used with a bbox), #431 (open, a client cache). Nothing on CORS exposure or GitHub Pages.

## Verdict

Neither of our two cases can arise: no suffix ranges, no need for the size, and its own overshoot 416 is retried. Close the flatgeobuf half of ml-0vdf.2 with this note. Our own FlatGeobuf path (`formats/lib/flatgeobuf.ts`, the 8-byte `probe`) keeps its 200-detection and compressed-206 handling, which upstream does not have; that is a possible future offer ("detect a 200 to a range request and fail with a clear message rather than slicing a whole-file body"), but it is a different bug from the one this bead names and we have not seen a user hit it through flatgeobuf itself. Not filing now.
