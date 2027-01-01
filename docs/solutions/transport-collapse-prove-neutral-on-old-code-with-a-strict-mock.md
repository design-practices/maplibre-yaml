---
title: Collapsing private fetches into one transport is proven behaviour-neutral by a consumer test that passes on the old code too, against a mock as strict as real hosts
date: 2027-01-01
tags: [reader, transport, testing, range-requests, cli, adr-002]
modules: [packages/core/src/renderer/transport.ts, packages/cli/src/lib/transport.ts, packages/cli/src/lib/cog-refs.ts, packages/core/tests/renderer/transport.test.ts, packages/cli/test/transport-consumers.test.ts]
---

# Problem

Unit U2 of the reader interface (ml-0vdf.9) added a runtime and a Node
`Transport`, and collapsed three private `fetch` wrappers in the CLI
(`cog-refs.ts`, `stac.ts`, `data-loader.ts`) into the Node one. The collapse
had to change no behaviour. The first draft passed presubmit and was not
neutral, and its tests had a bug the mock server hid.

# What went wrong

- **The collapse picked the wrong primitive.** The COG header check at
  export used to send one ranged `GET` and stream the first 64 KB, cancelling
  the rest, so it worked on a host that ignores `Range:` whatever the file's
  size. Routed through the transport's `open` (which rejects `no-range`, as
  the `Transport` contract says) with a capped whole-read fallback, a COG over
  the cap on such a host now failed. `checkCogSources` swallows a header it
  can't read, so the `lossy` warning `--strict` relies on disappeared
  silently. Five review personas flagged it independently; no test did.
- **The mock was kinder than real hosts.** The runtime buffer's empty slice
  before the cached tail sent `Range: bytes=10-9`. The test server parsed it
  and answered 206 with an empty body, so the test passed. Real servers answer
  an inverted range with 416.
- **The mock only ever took the happy path.** It always sent
  `Content-Length` and answered every later range correctly, so the
  streamed-body cap and the error, whole-file and short-reply branches of a
  slice never ran.
- **jsdom and Node's `fetch` disagree.** Core's vitest environment is jsdom,
  whose `AbortSignal` Node's `fetch` rejects (`Expected signal to be an
  instance of AbortSignal`). Tests that hit a real local server must run
  under `// @vitest-environment node`, and the runtime transport there is
  given a `baseUrl` because there is no `document.baseURI`.

# What works

1. **Pin the consumer-visible behaviour, then run the pin against the old
   code.** `packages/cli/test/transport-consumers.test.ts` asserts each
   wrapper's user-facing words ("the server answered 404 Not Found", "the
   response is not JSON", "… is not valid JSON (…)", "no file found (looked
   for …)", "the request failed (…)"), the COG head read from a server that
   ignores ranges, and the STAC scheme refusal. Copy the new modules aside,
   `git checkout HEAD --` the three old ones, run the test, then restore. It
   passed on both, which is what "behaviour-neutral" means here; a test
   written only against the new code proves nothing about neutrality.
2. **Pick the primitive that has the old shape.** A header read is a prefix
   read, not a capped whole read. The Node transport gained `fetchHead(url, {
   length })`: one ranged `GET` whose body is read only to `length` and then
   cancelled. That is the pre-U2 request exactly, including on a host that
   ignores ranges. It lives on the CLI's transport beyond core's `Transport`,
   which stays minimal.
3. **Make the mock as strict as the hosts the code exists for.** The range
   server in `packages/core/tests/renderer/transport.test.ts` answers 416 to
   an inverted range, and has modes for every branch. `status`, `whole` and
   `short` answer a later range with a 503, a 200 carrying the whole file, or
   a part one byte short. `chunked` streams a 200 with no `Content-Length`.
   `fastly` answers an oversized suffix with 416, and `no-range` ignores
   `Range:`. A test that asserts "no request was made" (`requests` stays
   empty) proves an in-memory path.

# Rule

When folding several I/O wrappers into one, list what each caller observes
(messages, error shapes, how many requests, what it tolerates), pin those in a
test, and run that test on the old code before trusting it on the new. Give
the fixture server the failure modes of the real hosts, not just their
successes.
