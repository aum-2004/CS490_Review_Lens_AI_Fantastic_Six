# PR #144 review response — November 30, 2026

Author: melissa. Branch: `s3-007`. Reviewed commit: `1a25cd2`.
Latest main `77b73b4` was merged cleanly as local commit `80f14a3`. The verification below includes
the uncommitted review follow-up on top of that merge. Nothing was pushed or deployed.

## Clear/generation coordination

The reviewer correctly identified an asymmetry in the earlier contract: it blocked clear while
generation was pending but could not block asking while the separately owned DELETE was pending.
The S3-008 component must now use `HistoryActionControls.runClear` to start its request:

```tsx
await runClear((signal) => deleteHistory(targetId, signal));
```

The guard acquires synchronously before invoking DELETE, so even submission before React renders
disabled controls is refused. Both buttons and the composer remain unavailable until it settles.
Active success empties history/current response and preserves the draft; active failure preserves
history and rejects so S3-008 can show its safe error. Navigation/Activity cleanup aborts the
signal. A late older completion cannot clear restored data or release a newer operation's guard.

The API intentionally replaces `onCleared`; wrapping an already-started DELETE promise does not
provide the required coordination. No S3-008 button or backend exists in this branch, and no
cross-tab/server concurrency guarantee is claimed for the UI guard.

## Connected database prerequisite

A zero-row REST query on November 30 returned HTTP 401 / `42501`, specifically anonymous
permission denied for `review_qa_exchanges`. The history table now exists in the configured
database; S3-006 explicitly revokes anonymous reads. This supersedes the November 28 missing-table
404 / `PGRST205`. The probe printed only status/category, with no data or credentials. No migration
was applied. The migration ledger, persistence RPC execution, and signed-in hosted reads were not
verified; authenticated hosted verification must still check those through the actual user session.

## Test integration changes

Older question stubs intercepted both POST and GET. A shared test helper now stubs only POST,
letting history GETs use the real app route and session-scoped fixture SDK. Review/save-as/delete
selectors now target their intended list/form rather than matching duplicate preview text or the
review-filter Cancel button. The fixture server explicitly sets `INGESTION_ENABLED=false` so local
provider settings cannot alter disabled-collection assertions or trigger provider calls.

The first complete production run reported 46 passed and 6 failed. Those failures identified the
selector/environment issues above; no assertions were removed. Final full-suite results follow.

The optional empty-history copy now says “No saved Q&A history for this analysis” when asking is
unavailable, without directing the user to a disabled question field.

## Verification

- Focused history/API/service regressions: **9 suites / 159 tests passed**.
- Pending-clear and lifecycle component tests: **17 passed**, including forced submit while DELETE
  is pending, duplicate clears, failure recovery, stale navigation, and empty/unavailable copy.
- Changed-code gate vs latest main: **99.66% (296/297 changed lines)**.
- Production build including TypeScript passed using public local fixture configuration.
- Final complete authenticated Playwright suite: **52 passed, 0 failed, none skipped (2.3 minutes)**.
  Command: `PLAYWRIGHT_AUTH_SERVER=production node node_modules/@playwright/test/cli.js test
--config=playwright.auth.config.ts` (environment set with PowerShell on Windows). Chromium, one
  worker, real app + session SDK with local auth/database fixtures. The production build used the
  fixture public Supabase URL/key; no hosted user data or paid services were used.
- Format, lint, standalone typecheck, and diff checks passed. This was a complete authenticated
  browser run, not the single history test used during initial implementation.
- No authored Supabase files differ from latest main. New migrations arrived only from the main
  merge. No shared database mutations, provider calls, or pushes were performed.

The reviewer independently reported CI #331 with 2,390 passing Jest tests, 99.60% coverage, and
PostgreSQL 17 tests at the prior reviewed commit. Those results are historical, not a fresh local
full Jest/database run for this follow-up.

## Suggested reviewer response

Merged latest main `77b73b4` into `s3-007` locally as `80f14a3` and ran the complete authenticated
Playwright suite: **52 passed, 0 failed, none skipped, 2.3 minutes**, against the integrated
production build. Initial selector/configuration failures were fixed and the entire suite rerun.

The S3-008 integration now requires `runClear` to start DELETE inside a synchronous shared guard.
It prevents asking while DELETE is pending and clearing while generation is pending, handles
failures, and ignores stale completions after navigation. Focused regressions: **159 passed**;
changed-line coverage: **99.66%**. Format, lint, typecheck, and build passed. Unavailable empty
history no longer invites questions.

Connected database: the history table is present and anonymous reads are correctly denied
(`401 / 42501`, specifically table permission denied). No migration was applied. This confirms
table presence, not the full migration ledger or an authenticated hosted end-to-end read, which
remain unverified. The follow-up source changes are local and need the author's commit/push.
