---
title: A type-level API contract is proven by compiling a fixture with tsc, with `files` pinned so an empty program cannot pass
date: 2027-01-01
tags: [typescript, testing, reader, plugin-slot, adr-002]
modules: [packages/core/src/formats/reader.ts, packages/core/tests/formats/reader-types.test.ts, packages/core/tests/fixtures/reader-types/contract.ts, packages/core/tests/formats/reader-codes.test.ts]
---

# Problem

Unit U1 of the reader interface (ml-0vdf.9) declares types with no callers:
`Transport`, `Reader`, `Probe`, the options, and `FORMAT_FAILURE_CODES`. Two
claims had to be tested although nothing runs: that the CLI's existing
`AsyncBuffer` implementation satisfies the Transport's ranged-read shape
without a cast, and that the failure-code union covers every code
`describeFailure` handles.

# What did not work

- `expectTypeOf` inside a vitest file proves assignability of values the
  test itself constructs, not of a real module's export against a real
  consumer's type. Vitest also type-checks test files only when
  `typecheck` mode is on, so a wrong claim can pass silently.
- A `tsc` helper that returns `""` on success and stdout otherwise reports
  nothing when the child dies without stdout, so a killed compiler reads as
  a pass.
- A fixture `tsconfig.json` with `include` compiles an **empty program**
  when the fixture file is missing or misnamed, and an empty program
  compiles cleanly.

# What works

- A fixture module (`tests/fixtures/reader-types/contract.ts`) that imports
  the real exports and writes the claims as assignments (`const t: Transport
  = cliOpener`), compiled by the test with `tsc -p` on a fixture
  `tsconfig.json` whose `files` names the fixture explicitly. A missing file
  is then TS6053, not a silent empty program.
- The `tsc()` helper answers `""` only on exit 0 with no diagnostics; on any
  other exit it reports status, signal and stderr.
- The other direction of the codes claim is compiler-enforced:
  `FORMAT_FAILURE_CODES` is the union as a value, `satisfies`-pinned, so a
  code added to the union without the value fails typecheck. The runtime
  direction (every code the wording handles is in the union) is a small
  walker over the wording sources' `switch` cases and `===`/`!==`
  comparisons, parsed in `beforeAll`, with a synthetic-source test that
  states which shapes the walker reads and which it does not (`startsWith`,
  `includes`, lookup tables), so a new wording idiom fails loudly instead of
  being skipped.

# Rule

When a unit ships only types, test them as a compiler would: a pinned
fixture program compiled by `tsc`, a helper that cannot mistake a dead
child for success, and a `satisfies`-pinned value for the direction the
compiler can hold.
