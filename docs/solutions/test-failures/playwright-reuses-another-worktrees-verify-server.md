---
title: Browser specs fail en masse because Playwright reused another worktree's verify server on port 4174
date: 2027-01-01
category: test-failures
module: e2e browser verification (playwright.config.ts webServer, e2e/server.mjs)
problem_type: test_failure
component: testing_framework
severity: medium
symptoms:
  - "Many chrome-sheet specs fail at once after a change that cannot explain them (layer rows missing, playback anatomy attributes absent)"
  - "The same specs passed minutes earlier on the same branch"
  - "Failures match another branch's DOM, not this one's"
root_cause: test_isolation
resolution_type: environment_setup
tags: [playwright, webserver, reuse-existing-server, worktrees, verify-port, concurrent-agents]
---

# Browser specs fail en masse because Playwright reused another worktree's verify server on port 4174

## Problem

Several agents run in separate git worktrees on one box. `playwright.config.ts` starts
`node e2e/server.mjs` on `VERIFY_PORT` (default 4174) with `reuseExistingServer: true`. When
another worktree's server already holds 4174, Playwright uses it, and the specs load that tree's
pages and `packages/core/dist`, not yours.

## Symptoms

On ml-djax.11, a one-line refactor was followed by 8 of 17 chrome specs failing: no
`[data-kind="layer"]` rows, playback parts missing, the notice never drawing. The unit tests and
the CSS text were unchanged. The same specs had passed earlier in the session, when this
worktree's own run had started the server.

## What Didn't Work

Reading the built chunk showed the new constant emitted correctly, so the code was not the
cause. Re-running would have hit the same foreign server.

## Solution

Find who owns the port, and run on a private one:

```bash
ss -ltnp | grep :4174          # the pid
readlink /proc/<pid>/cwd       # another worktree's path
VERIFY_PORT=4593 npx playwright test e2e/chrome-sheet.spec.ts
```

Give each concurrent run its own port (`VERIFY_PORT=45xx`, as the `VERIFY_MAPLIBRE_DIR` example in
`e2e/server.mjs` already does). Do not kill the other server: it belongs to another session. Per
the box's memory note, do not use `pkill -f` either; find the pid with `ss`.

## Why This Works

`reuseExistingServer` checks only that the URL answers (`/vendor/maplibre-gl.esm.js`), not which
tree is behind it. A port no one else uses makes Playwright start this tree's server.

## Prevention

- In a worktree on a shared box, pass a `VERIFY_PORT` of your own for every Playwright run.
- When many browser specs fail at once after a small change, check the port's owner before
  debugging the code.
- `pnpm presubmit` runs no Playwright, so it cannot catch this. CI runs each leg on a fresh runner.
