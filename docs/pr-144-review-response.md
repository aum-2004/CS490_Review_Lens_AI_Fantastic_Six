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

## Later UI and CI follow-up

The user confirmed that reload/reopen restores stored exchanges and normal answers do not show
the unsaved warning. This is user-reported application evidence; the deployment URL was not given.

The requested layout moves history below the composer/current response. Each entry starts as only
its question, with a native disclosure for the full stored answer and evidence. All cited supporting
reviews are now rendered once, without the separate View all control. Target switch options show
names/active marker without source URLs. The source card still provides the source link.

CI run `46496209441`, job `142121685214`, failed in Unit tests (with coverage); formatting, migration
checks, lint, and typecheck passed. GitHub denied raw-log access. The user supplied the failing
suite and assertion details, and a local full run reproduced them: the newly mounted history GET
was counted as the first ingestion fetch in `workspace-reingest.test.tsx`. The expected reingest
POST still followed it; retry-routing production logic was correct.

That ingestion-focused suite now isolates QaHistory, consistent with the other workspace tests,
while dedicated history integration suites retain real history coverage. No ingestion assertions
or endpoint/count expectations were weakened. Its **24 tests passed** after the fixture correction.
The complete CI-equivalent coverage rerun passed: **133 suites / 2,572 tests** in 392.155 seconds,
with overall line coverage 96.95%. This run covered the CI fixture correction and compact history/
full supporting-review changes. The final floating-dropdown and Workspace preference requests
arrived during/after that run and received the focused coverage verification below.

## Floating dropdown and secure Workspace preference

The target list now overlays the page instead of expanding the context header. Its own height-
limited list scrolls independently of the footer action and the workspace. Escape restores trigger
focus; outside pointer interaction dismisses it. Browser assertions compare the heading's document
position before/after opening on desktop and mobile. An initial outside-click test mistakenly
clicked the covered summary; the trace identified the interception. It now clicks the noninteractive
rail heading outside the overlay, without forcing clicks or increasing the default timeout.

Workspace now remembers the last selected owned target in per-account sessionStorage. Only the
target ID is stored; no names, review content, credentials, or Q&A are stored there. The account
scope comes from the verified server identity passed by AppShell. Both current and remembered IDs
must match the latest owner-scoped sidebar list before generating a workspace URL. Arbitrary URLs,
deleted/foreign IDs, a different account's preference, and foreign active URLs are rejected. The
backend independently enforces authentication and ownership for every destination and operation.

Confirmed empty lists route Workspace to Create target. Failed/unavailable lists route to My
Targets for retry; blocked browser storage degrades to the same safe fallback. A valid current
workspace remains usable if writing its preference fails. No migration or server authorization
rules changed. This deliberately follows the user's requested empty-account navigation behavior.

Latest focused coverage: **14 suites / 244 tests passed**, changed-line gate **99.73% (378/379)**.
The final build including TypeScript, lint, and formatting passed. Targeted browser checks for all
latest changes passed nine tests in 29.2 seconds. The final complete authenticated suite then passed
**55 tests, 0 failures, none skipped, in 2.1 minutes** against the final production build. This
supersedes the earlier 52-test result. Mobile screenshots of the history, full evidence, and scrolled dropdown
were visually inspected. The complete browser run includes synthetic owner/foreign-account tests
and creates test targets only in the local fixture server.

## Final handoff

The reported CI failure is fixed locally and verified with the full 133-suite/2,572-test coverage
run. The later requested Workspace/overlay additions are covered by the final 244-test focused
coverage run and full 55-test authenticated browser suite. The full Jest suite was not repeated
after those additions. Final build including TypeScript, lint, formatting, and diff checks passed.
Latest changed-line coverage is 99.73%; no runtime changes were left untested. No Supabase files
differ from main, no hosted database was changed, and Codex did not push or post a GitHub response.
