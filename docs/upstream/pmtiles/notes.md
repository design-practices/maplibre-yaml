# pmtiles (JS): the static-host range workarounds (ml-0vdf.2, first half)

Prepared 2026-12-28. Nothing to file. Recommend closing the pmtiles half of ml-0vdf.2.

## What we work around (`packages/core/src/formats/http.ts`, `fetchTail`)

Our shared reader opens a file with a suffix range, `Range: bytes=-N` (512 KB), and handles: (a) **416 to a suffix longer than the file**, Fastly's answer (GitHub Pages, raw.githubusercontent.com, jsDelivr's Fastly leg), recovering the size from `Content-Range: bytes */N` or a `HEAD`, then an explicit range or a plain GET; (b) **a 206 whose `Content-Range` is hidden cross-origin** (not in `Access-Control-Expose-Headers`), working out the position from the body length or a `HEAD`. Covered by `tests/formats/geoparquet.test.ts` and `e2e/cloud-native-hosting.spec.ts` against `e2e/server.mjs`'s `/suffix416/`, `/noexpose/` and `/fastly/` segments.

Only the GeoParquet reader uses suffix ranges (its footer is at the end). FlatGeobuf reads an 8-byte head probe; PMTiles is read by the upstream library.

## What pmtiles does (`js/src/index.ts`, read 2026-12-28)

- **No suffix ranges anywhere.** Every request is `bytes=${offset}-${offset + length - 1}` (line 403); the header and root directory come from `bytes=0-16383` (line 586). The total file size is never needed.
- **416 at offset 0** (lines 426–438) is handled when `Content-Range: bytes */N` is readable: it retries with `bytes=0-${N - 1}`. Otherwise it throws `Missing content-length on 416 response`. Any other 416 is `EtagMismatch`.
- **200 instead of 206** (461–467): accepted only when `Content-Length` is within the request; else "Server returned no content-length header or content-length exceeding request. Check that your storage backend supports HTTP Byte Serving."

## Does either of our cases apply?

Checked live against a GitHub Pages host (Fastly, `server: GitHub.com`, `via: 1.1 varnish`) with a 6,110-byte file, 2026-12-28:

| Request | Answer |
|---|---|
| `Range: bytes=0-16383` (what pmtiles sends) | **206**, `Content-Range: bytes 0-6109/6110`, the whole file |
| `Range: bytes=-100000` (a suffix longer than the file) | **416**, `Content-Range: bytes */6110`, no `Access-Control-Expose-Headers` |
| `Range: bytes=-100` | 206 |
| `Range: bytes=999999-` | 416 |

So the Fastly 416 is for suffix ranges and for a start past the end; an explicit range from 0 that overshoots a small file gets a 206 with what exists. pmtiles never sends a suffix, so (a) does not apply. (b) does not apply either: pmtiles never reads `Content-Range` on a 206 and never needs the size; the only place it reads `Content-Range` is its 416 branch, which a GitHub Pages archive does not reach. The remaining theoretical gap, a host that answers 416 to `bytes=0-16383` on a sub-16 KB archive *and* hides `Content-Range` cross-origin, is one we have not seen; their #93 (GitHub Pages, intermittent) was closed by that 416 branch in 2.6.0, and our own `formats/lib/pmtiles.ts` already names the `Access-Control-Expose-Headers` fix for the error string.

## Their issue tracker (searched 416, Content-Range, GitHub Pages, Fastly, suffix, CORS)

- #584 (closed 2026-03): GitHub Pages serving `Content-Encoding: gzip` on 206s when Firefox sends `Accept-Encoding`; a different Fastly fault, fixed server-side (our `isEncodedRange` covers that class for our own reads).
- #11 (2021): why `Content-Length` is checked (GitHub Pages, Azure and CloudFront returned 200 then).
- #24: `Access-Control-Expose-Headers` for ETag only.
- #93: intermittent `Content-Length` mismatch on GitHub Pages; closed by the 416 branch.
- #512: 416 from zero-length entries (a writer bug).

No thread mentions suffix ranges or a hidden `Content-Range` on a 416.

## Verdict

Nothing to offer: both cases are not applicable to pmtiles' request pattern. Close the pmtiles half of ml-0vdf.2 with this note. If the maintainer still wants a low-cost robustness nudge, the one-line suggestion would be "on a 416 whose `Content-Range` is unreadable, fall back to a `HEAD` for `Content-Length` before throwing", but we have no reproducing host for it, and the PMTiles tracker prefers reproductions, so I recommend not filing.
