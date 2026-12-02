# S3-G-005: Response workspace integration

Status: local integration draft. Final story acceptance is blocked by the unavailable G-003 API
and G-006 controls/helpers, confirmed by the user on December 2, 2026. This branch is not a release
candidate and must not merge into production with those dependencies absent.

## Dependency sources

The session fetched GitHub heads and inspected the open PRs rather than implementing teammates'
stories. The local branch incorporates current main and the existing G-004 branch with normal
merges; it changes no peer implementation.

| Dependency                                | Source inspected                                                                             | Local use                         |
| ----------------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------- |
| Shared contract and types                 | `origin/main`, `14d84a04f1560cb52929dfdcf3c40b2a463244c6`                                    | Merged                            |
| G-001 persistence                         | `feature/S3-G-001-response-persistence`, `9199c42f7182376be2b074ae717795b8002493b4`, PR #159 | Inspected; not merged or applied  |
| G-002 security verification               | `feature/S3-G-002-response-security`, `9f0fe827098da1841cf59ecca2854f85dc68962a`, PR #161    | Inspected; not merged or executed |
| G-004 editor, API client, browser actions | `feature/S3-G-004-response-editor`, `c298e886976dc9b0e76996daaf0f746d90bbeb79`, PR #160      | Merged verbatim                   |
| G-003 API                                 | No published branch or open PR found; user confirmed unavailable                             | Pending                           |
| G-006 status/filter/statistics            | No published branch or open PR found; user confirmed unavailable                             | Pending                           |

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

`tests/e2e/auth/review-responses.spec.ts` uses the real app and existing local authenticated fixture,
but explicitly intercepts response API traffic because G-003 does not exist. Its reload persistence
is test-owned mock state. It proves frontend behavior only, not real response persistence, API
authorization, RLS or a deployed feature. Real database-backed workflow testing, status/filter/count
integration, secure schema rollout, teammate/security review, CI and deployment remain required.

No remote writes, pushes, PR creation, production migration or paid request were performed.

Validation on December 2, 2026:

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
