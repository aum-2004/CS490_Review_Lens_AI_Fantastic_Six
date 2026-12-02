# S3-G-005: Response workspace integration

Status: local integration draft. G-003 PR #163 at
`b8ec77854dd290d2d0320ab7f65fba2f2c8faf40` is now merged into this local branch, along with its
G-001 migration dependency. G-006 controls/helpers remain unavailable. Final acceptance still
requires G-006 wiring, the dependency reviews/merge gates and a complete browser-to-PostgREST
persistence workflow. The shared Supabase migration has not been applied by this work.

## Dependency sources

The session fetched GitHub heads and inspected the open PRs rather than implementing teammates'
stories. The local branch incorporates current main and the existing G-004 branch with normal
merges; it changes no peer implementation.

| Dependency                                | Source inspected                                                                             | Local use                                                               |
| ----------------------------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Shared contract and types                 | `origin/main`, `14d84a04f1560cb52929dfdcf3c40b2a463244c6`                                    | Merged                                                                  |
| G-001 persistence                         | `feature/S3-G-001-response-persistence`, `9199c42f7182376be2b074ae717795b8002493b4`, PR #159 | Merged through G-003; applied only in a throwaway local database        |
| G-002 security verification               | `feature/S3-G-002-response-security`, `9f0fe827098da1841cf59ecca2854f85dc68962a`, PR #161    | Inspected; not merged or executed                                       |
| G-004 editor, API client, browser actions | `feature/S3-G-004-response-editor`, `c298e886976dc9b0e76996daaf0f746d90bbeb79`, PR #160      | Merged verbatim                                                         |
| G-003 API                                 | `feature/S3-G-003-response-api`, `b8ec77854dd290d2d0320ab7f65fba2f2c8faf40`, PR #163         | Merged verbatim; local merge `ee158d45cc7185f13564c73b8a8de979115f4b7d` |
| G-006 status/filter/statistics            | No published branch or open PR found; user confirmed unavailable                             | Pending                                                                 |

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
  are reconciled directly; timestamps and status are never fabricated. The status callback is
  implemented and tested but has no status-changing UI until G-006 is available.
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
  Pagination resets when its supplied matching review collection changes and clamps the page.

No response filters, statistics helpers, status controls, backend routes, SQL, provider calls or
posting behavior were reimplemented for this story.

## Remaining G-006 wiring

Once the real G-006 branch is available, import its named exports into `ResponseWorkspace`:

1. Keep a `ResponseStatusFilter` value in the account/target-keyed workspace; do not change the
   existing Review Browser rating/date filters.
2. Call `getResponseStatistics(reviews, snapshot.responses)` with both complete arrays, only when
   `loadState === "ready"`; supply its counts to `ResponseStatistics`.
3. Call `filterResponseReviews(reviews, snapshot.responses, filter)` and pass that result as
   `ResponseManager.matchingReviews`. Pass the controlled filter/statistics components as its
   `toolbar`. These are composition props, not alternative G-006 implementations.
4. Pass the real `ResponseStatusControl` through `renderStatusControl`, using persisted `status`,
   disabled/pending state that includes any unknown response load state, and
   `(status) => controller.changeStatus(response.reviewId, status)`. The callback rejects on
   failure; G-006 must safely handle rejection and avoid speculative status changes.
5. Add integrated filter/count/status assertions, including server-confirmed text edits resetting
   status to draft and complete-dataset counts independent of both surfaces' filters.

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
claim. G-002's additional standalone security/concurrency tests have not been merged or run here.

These checks do not constitute one complete browser-to-real-PostgREST persistence test. That
workflow, G-006 integration, secure schema rollout, teammate/security review, CI and deployment
remain required before final acceptance.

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

G-006 is still pending. The complete browser-to-real-PostgREST response persistence workflow and
the reviewed shared migration rollout remain acceptance requirements. See `docs/pr-s3-g-005.md`
for the current copyable PR update.
