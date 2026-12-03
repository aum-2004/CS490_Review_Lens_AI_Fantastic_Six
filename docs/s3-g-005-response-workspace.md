# S3-G-005: Response workspace integration

Status: local integration draft with G-003 and G-006 wired. PR #166 at
`019a4ac582fe92d14058185dd5e3c976e7050aab` and current main at
`5c827da1987fbd3f95e8ac5c66d2fe710cb66de5` are merged locally. Final acceptance still requires
dependency reviews/merge gates and the reviewed deployment. The browser-to-real-PostgREST workflow
now passes using an isolated test harness added here. No pre-existing stack was available; a
verified official PostgREST binary runs against a throwaway WSL PostgreSQL database, with the
existing synthetic auth fixture. Shared Supabase has not been migrated by this work.

## Dependency sources

The session fetched GitHub heads and inspected the open PRs rather than implementing teammates'
stories. The local branch incorporates current main and the existing G-004 branch with normal
merges; it changes no peer implementation.

| Dependency                                | Source inspected                                                                             | Local use                                                                          |
| ----------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Shared contract and types                 | `origin/main`, `14d84a04f1560cb52929dfdcf3c40b2a463244c6`                                    | Merged                                                                             |
| G-001 persistence                         | `feature/S3-G-001-response-persistence`, `9199c42f7182376be2b074ae717795b8002493b4`, PR #159 | Merged through G-003; applied only in a throwaway local database                   |
| G-002 security verification               | Current main, merge `9d2de1d`, PR #161                                                       | Merged through current main; SQL/concurrency checks included in the local DB suite |
| G-004 editor, API client, browser actions | `feature/S3-G-004-response-editor`, `c298e886976dc9b0e76996daaf0f746d90bbeb79`, PR #160      | Merged verbatim                                                                    |
| G-003 API                                 | `feature/S3-G-003-response-api`, `b8ec77854dd290d2d0320ab7f65fba2f2c8faf40`, PR #163         | Merged verbatim; local merge `ee158d45cc7185f13564c73b8a8de979115f4b7d`            |
| G-006 status/filter/statistics            | PR #166, `019a4ac582fe92d14058185dd5e3c976e7050aab`                                          | Merged unchanged; local merge `c546b98d11026ad865afda8d59e36649a935b640`           |

The source contract is `docs/s3-feature-g-business-response-manager.md`. It supersedes the
playbook's original non-paginated list envelope: G-004's existing client collects and validates all
HTTP cursor pages and returns the complete response array to this controller.

## Implemented G-005 behavior

- `ResponseWorkspace` replaces only the existing review-browser position, passing the verified
  account, target and current saved reviews from `ProtectedTargetWorkspace`. Exports, Q&A,
  summary, ingestion provider and their account/target boundaries are retained.
- Both Review Browser actions and Response Manager open one G-004 editor. Other open actions are
  disabled until that editor closes, allowing its existing unsaved-change confirmation to run.
  The opener regains focus on close. Copy and delete confirmation belong to G-004's editor.
- One controller owns the persisted collection, selected review, pending mutation and safe errors.
  Create, text-only update, status-only update and delete use the existing client. Successful rows
  are reconciled directly; timestamps and status are never fabricated. G-006's real controlled
  status selector invokes the same serialized controller callback as the editor's writes.
- The controller synchronously locks writes, aborts and invalidates superseded loads, validates
  same-target/current-review associations and uniqueness, and rejects abandoned callbacks. Unmount,
  React Activity hiding and scope changes invalidate requests and clear private collection state.
  Authentication failure clears responses and redirects to sign-in.
- A real API `TARGET_NOT_FOUND` response clears the cached response collection and selected editor
  instead of retaining response data for an analysis that is no longer available. Other write
  failures preserve the draft and recover the authoritative list as before.
- Review refresh retains the browser and editor instance for retained review IDs. It reloads the
  response collection, or queues that reload behind an active write. Missing associations and
  orphan responses fail safely rather than being counted or attached to another review.
- Failed or incomplete loads never present reviews as having no response. Mutations are disabled
  until the list is authoritative; the independent browser and exports remain usable. Duplicate,
  missing-resource and other mutation failures retain the draft and reload the authoritative list.
- Response Manager paginates at 25 reviews, supports datasets beyond 1,000 rows, displays original
  review plus plain user-authored response, and labels posting status as user-reported/unverified.
  Pagination resets when the response filter changes. Status/data updates preserve the current
  page, clamping it only when the remaining results no longer have that page.

No peer filters, statistics helpers, status controls, backend routes, SQL, provider calls or
posting behavior were reimplemented for this story. Existing peer exports are imported directly.

## G-006 integration

`ResponseWorkspace` imports all agreed G-006 named exports directly. Its response-filter value
is keyed by the existing account/target boundary and survives same-target review refreshes.
It never changes the Review Browser's rating/date filters or the editor's draft.

`getResponseStatistics` receives complete current reviews and responses only when the collection
is ready. Counts remain complete while either surface is filtered, the manager is paginated, or
a status mutation is pending. Loading/error states show no counts or response controls rather
than representing unknown data as unanswered.

`filterResponseReviews` supplies the memoized manager matching list. The explicit filter value
resets pagination; data/status changes preserve the page unless it must be clamped. The G-006 leaves occupy
the manager toolbar and its status selector renders for saved responses only. Changes call
`controller.changeStatus(response.reviewId, status)` and use persisted props until confirmation.
Global pending state disables filters/status controls and prevents duplicate writes; the leaf
handles rejected callbacks without speculative success.

Integrated tests cover all statuses, text-edit reset to draft, failures/recovery, independent
filters, complete-dataset counts, empty matches, 1,007-review pagination, refresh/draft preservation
and account/target resets. The browser workflow verifies copy leaves status and mutations unchanged.

## Validation and acceptance limits

The added Jest suites exercise controller races and identity checks, saved-state reconciliation,
both entry surfaces, draft preservation, deletion, load failure/retry, pagination and account/target
switches. Existing workspace suites isolate the independent response list from their ingestion/Q&A
fetch fixtures, keeping their original regression assertions.

`tests/e2e/auth/review-responses.spec.ts` uses the real app and existing local authenticated fixture.
Its first two tests explicitly intercept response API traffic to isolate frontend lifecycle and
failure behavior; their reload persistence is test-owned mock state. Its third test calls the
published real HTTP routes to verify anonymous and cross-user target denial for all four methods.

`response-api-integration.test.ts` connects the unmodified G-004 client and G-005 controller to
G-003's actual route handlers. It reuses G-003's existing in-memory database test double, covering
create/status/edit/reset/reload/delete, normalized no-op edits, duplicate conflict recovery, 1,007
responses across cursor pages with short database result caps, ownership denial and session expiry.
Only session lookup and database transport are mocked; route and client envelopes are real.

Separately, the repository's full SQL suite passed on local PostgreSQL 18 through WSL, using
`tests/db/run.sh` as the local `postgres` account and Windows Node for the migration check.
It created and cleaned up a throwaway database. All migrations, G-001 persistence rules, G-003 SQL
API assumptions, existing ownership/RLS checks and existing concurrency/replay tests passed.
The shell files were temporarily normalized to LF for WSL and restored afterwards; there is no
committed shell-script change. CI's PostgreSQL 17 result is separate teammate evidence, not a local
claim. Current main now includes G-002's additional security/concurrency tests in the DB runner;
they are included in the latest integrated local validation.

The original layered checks are now supplemented by the real PostgREST browser workflow below.
Secure schema rollout, teammate/security review, CI and deployment remain required before release.

No remote writes, pushes, PR creation, shared/production migration or paid request were performed.

Initial core validation on December 2, 2026 (before G-003 integration):

| Check                                       | Result                                                                                                 |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `npm run typecheck`                         | Passed                                                                                                 |
| `npm run lint`                              | Passed                                                                                                 |
| `npm run format:check`                      | Passed                                                                                                 |
| `npm run build`                             | Passed                                                                                                 |
| Full Jest suite with coverage               | 151 suites and 2,873 tests passed; 97.05% statement/line coverage                                      |
| `npm run coverage:changed:check`            | Passed; 98.32% changed-line coverage including the G-004 dependency; new G-005 runtime files each 100% |
| `npm run check:migrations`                  | Passed; no migration added or applied                                                                  |
| Selected authenticated Playwright scenarios | 19 scenarios passed across the initial run and corrected-selector rerun                                |

The Playwright selection covered the new response workflow/failure spec plus protected routes,
review filters and CSV exports, successful/failed refresh, target navigation and account isolation.
The initial run passed 18/19; the remaining ingestion assertion matched two independent panel
alerts. It was scoped to the existing Target ingestion region and its rerun passed. Synthetic
mobile and desktop screenshots were generated; mobile layout was inspected and the 375px overflow
assertion passed. The screenshot-based existing ingestion scenario logged a hydration attribute
warning mentioning `caret-color: transparent`; it did not fail its corrected rerun. No hydration
fix or unrelated UI change was made.

## Published G-003 integration validation

After merging PR #163's supplied commit into this branch:

| Check                                                                | Result                                                                                |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Full Jest suite with coverage                                        | 155 suites / 3,071 tests passed; 97.21% statement/line coverage                       |
| Changed-code coverage gate                                           | Passed at 98.94% (2,437/2,463 lines including the G-003/G-004 dependencies)           |
| Focused controller and client/API compatibility suites               | 32 tests passed                                                                       |
| Updated response Playwright spec                                     | 3 tests passed; mocked frontend lifecycle plus real HTTP anonymous/cross-user denials |
| Full local database suite                                            | Passed against throwaway PostgreSQL 18, including G-001/G-003 response SQL tests      |
| Typecheck, lint, formatting, migration versions and production build | Passed                                                                                |

This records the G-003-only baseline. G-006 and the local real PostgREST workflow have since been
integrated as described below. See `docs/pr-s3-g-005.md` for the current copyable PR update.

## Final G-006 integration evidence

- Full Jest suite: 159 suites and 3,109 tests passed; 97.27% statement/line coverage.
- Changed-code coverage vs current main: 100% (1,718/1,718 coverable changed lines).
- Focused workspace/G-006 suites: 47 tests passed.
- Full local PostgreSQL 18 suite passed, including G-002's merged ownership, privilege and
  concurrent-create/refresh/delete checks. The throwaway database was removed by the runner.
- Dedicated PostgREST 16.6 browser workflow passed. It uses real Next routes, the real Supabase
  SDK, PostgREST and PostgreSQL; only Auth is the existing synthetic fixture. No response HTTP
  requests or database responses are intercepted. It proves save/reload/edit, status changes and
  reset, copy with no mutation, duplicate 409, wrong-target 404, independent filters/counts,
  same-owner analysis separation, cross-owner denial and confirmed deletion preserving reviews.
- Existing deterministic response/browser-filter specs: 6 passed, including failure/retry states.
- Typecheck, lint, production build and migration-version checks passed. No shared/production
  data or schema was changed and no paid provider requests were made.

## Reproducing the optional real-database browser workflow

Use a local PostgreSQL cluster only. Start the shell launcher as the local `postgres` OS account
with permission to create/drop databases. It creates a fresh `reviewlens_test_<pid>` database,
applies the repository auth shim and real migrations, adds synthetic seed data, and starts
PostgREST on loopback port 54331. It sets UTC on that database only: G-003's shared timestamp
contract requires UTC. The first local attempt exposed the cluster's `-05:00` default; configuring
the test database to UTC resolved it without changing the API or its validators.

Provide a reviewed local PostgREST executable via `POSTGREST_BIN`. This session downloaded the
[official v16.6 release](https://github.com/PostgREST/postgrest/releases/tag/v16.6) into the ignored
`local-eval-results/postgrest` directory and checked its release asset digest:
`335ea29f00145705fb569b1268b9c8e53d062f8f6f9188192e92ea3781d2dca1`.
The executable is not committed or installed globally. The harness uses the
[documented PostgREST environment configuration](https://docs.postgrest.org/en/v14/references/configuration.html).

From the repository root in a local Linux/WSL shell, set absolute paths appropriate to the machine:

```bash
POSTGREST_BIN=/absolute/path/to/postgrest \
RESPONSE_DB_STOP_FILE=/absolute/path/to/repo/local-eval-results/g005-postgrest.stop \
MIGRATION_CHECK_NODE=node \
bash tests/db/response-e2e-server.sh
```

For WSL without Linux Node, `MIGRATION_CHECK_NODE` can be
`/mnt/c/Program Files/nodejs/node.exe`, as supported by the existing DB runner. The new launcher
has an exact LF rule in `.gitattributes`. Remove only the prior run's known stop file before
starting; the launcher refuses to start if it already exists.

In a second terminal, run `npm run test:e2e:responses:db`. Its dedicated config starts the existing
auth fixture (54329), a local REST/auth adapter (54330), and the real app (3101). The adapter checks
identity with the auth fixture before issuing a synthetic PostgREST JWT; all data operations are
forwarded unchanged to the real database. The signing key and identities are public test values,
and these test-only services must never be deployed. Regular smoke/auth suites do not collect this
optional real-stack spec, so they keep their existing service requirements.

After testing, create the configured stop file (for example `touch <the-exact-stop-file-path>`)
and wait for the launcher to exit. Its trap stops PostgREST and drops only the database it created.
Both attempted databases from this session were cleaned up. No Docker, shared Supabase migration,
new npm dependency or production auth change is required.

## CI follow-up: large-dataset regression timeout

The [failed Actions job](https://github.com/aum-2004/CS490_Review_Lens_AI_Fantastic_Six/actions/runs/46996786687/job/143878243090)
on `b8c0ca2` passed formatting, migration versions, lint, typecheck and PostgreSQL tests. Its sole
failing test was the 1,007-review workspace regression exceeding Jest's original five-second limit.
Commits `bbb00cb` and `d70cb0e` subsequently raised only that test's timeout to 15 and 20 seconds.
This local branch fast-forwards to `d70cb0e` and preserves the 20-second test-specific limit.

The additional fix scopes queries to the accessible Response Manager region and caches its filter
and statistics region. The separate Review Browser still renders the entire 1,007-review fixture,
but manager interactions no longer repeatedly search its DOM. The original complete-count,
41-page, filter-reset and empty-match assertions remain, with added checks for 25 visible manager
rows and no list on an empty filter result. No production component, dataset size, global timeout
or workflow gate changes.

With coverage and the original five-second test budget, the original local reproduction failed
(36,917ms recorded duration), while the scoped version passed (2,578ms). These are observed local
run times, not a performance guarantee. Final verification uses the preserved 20-second budget
and the same full `test:coverage` command as CI. The PR description includes this fix and its
validation; a remote Actions success for these additional uncommitted changes is not claimed.

Final local verification after integrating `d70cb0e` and the scoped queries: all 159 suites and
3,109 tests passed with coverage (97.27% statement/line coverage). Formatting, migration-version
checks, lint, typecheck and production build passed. This is a test/docs-only follow-up; the
previously successful database/browser feature behavior is unchanged.

## Review follow-up on 58946dd

- The local test launcher now rejects nonempty `PGHOSTADDR` as well as `PGHOST` and `PGSERVICE`
  before executing the migration checker, PostgreSQL tools or PostgREST. `bash -n` passed and
  isolated negative checks for all three variables returned exit 2 with the local-socket refusal.
- Response Manager now receives the explicit response-filter value from the workspace. It keeps
  the current page across changed response arrays and dataset refreshes; changing the filter
  resets to page 1. Shrinking results clamp and persist the last valid page, avoiding resurrection
  of an invalid page if results grow again. Added component regressions plus an actual controlled
  status-update scenario: 60 drafts, page 2, mark one ready, stay on page 2 with 59 drafts.
- Verified via GitHub and fetched main: #163 is closed and merged into
  `feature/S3-G-001-response-persistence`, not `main`; #166 is open against `main`. No open
  G-003-to-main API PR was found at this check. The diff against main still includes response API
  handlers and G-006 leaves. Before approval: land a G-003-only reviewed PR to main, then #166,
  then normally merge main into this branch and inspect the remaining G-005-only diff.

Copyable coordination message:

> G-005's harness guard and pagination review fixes are ready. Please open the G-003 API PR to
> main: #163 landed in feature/S3-G-001-response-persistence, so main still lacks the API. Once
> G-003 lands, merge #166 into main. Then G-005 can merge updated main and present its own diff.

Review-fix validation: all 159 Jest suites / 3,112 tests passed with coverage; the changed-code
gate passed at 100% (1,723/1,723 lines). The three response browser tests passed. Typecheck, lint,
formatting and production build passed. The local-socket guards passed all three negative checks
without executing database commands. A final fetch still showed main at `5c827da`, without G-003
or G-006, so the dependency merge prerequisite remains unresolved.
