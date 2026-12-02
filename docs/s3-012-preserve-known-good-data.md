# S3-012 Preserve Last Known-Good Data When a Refresh Fails

If a refresh (S3-009 re-ingestion) fails, the previously successful review dataset stays available
and stays the current dataset. The failed attempt is recorded, and the workspace says that the
refresh failed and that the saved reviews are unchanged.

| Rule                                                                                  | How it is met                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S3-BR-016: a failed refresh must not destroy or change the last known-good review set | Reviews are written only by a successful `finish_ingestion_attempt` call, which merges inside one transaction and never deletes. Failure paths write no review row. `tests/db/preserve-known-good-data.test.sql` checks every column and row version |

Most of this was already true after S3-009, S3-010, and S3-011. This story traced every failure
path, added tests that fail if any of them changes the dataset, and closed two gaps:

1. **Start-failure recording is retried.** When the provider refuses a refresh at submission,
   `beginIngestion` records the failure with `finish_ingestion_attempt`. A single transient
   database error there used to leave the attempt unrecorded. After the 60-second binding window,
   the status check then turned it into `SUBMISSION_UNCERTAIN`, a billing hold that blocks every
   refresh until the project team reconciles it, even though the provider had definitively refused.
   The recording is now retried up to three times, as binding already was. The provider request is
   never repeated. `finish_ingestion_attempt` is idempotent: a recorded failure comes back
   unchanged.
2. **The target is no longer labelled "Failed" when its dataset is intact.** The workspace header
   badge and the review summary's "Saved dataset snapshot" badge now read **Refresh failed**
   (warning colour) when the failed latest attempt was a refresh of an existing dataset. "Failed"
   (destructive colour) still means nothing was ever collected. The Ingestion panel describes the
   run itself, so it keeps showing "Failed" for the attempt. Attempt status and dataset status
   stay distinct.

No migration, endpoint, response shape, error code, or environment variable was added or changed.

## What a failed refresh leaves unchanged

| Item                                     | Where it lives                                                                                                            | Why a failure cannot change it                                                                                                                                                                                            |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Review rows (count, ids, every field)    | `public.reviews`                                                                                                          | Only `merge_target_reviews` writes them during ingestion, and only for a successful completion. `finish_ingestion_attempt` raises `Failed attempt cannot save reviews` for a failure that carries reviews. No delete path |
| Summary (count, average)                 | Computed on every read by `get_review_summary`                                                                            | Not stored, so there is nothing to regenerate or blank. It always aggregates the persisted rows                                                                                                                           |
| "Last refreshed" / last successful run   | The newest `succeeded` attempt (`getLastSuccessfulAttempt`)                                                               | A failed attempt is never `succeeded`. An empty "success" is refused (`Missing verified completion`)                                                                                                                      |
| Target row                               | `public.analysis_targets`                                                                                                 | No ingestion RPC writes it. It has no status or last-refreshed column; those come from attempts                                                                                                                           |
| Q&A history                              | `public.review_qa_exchanges`                                                                                              | The ingestion path does not touch it                                                                                                                                                                                      |
| Workspace, Q&A, filters, export, Save As | Gated only on stored reviews (`reviews.length`); Save As copies the reviews and the **last success** (`save_analysis_as`) | Nothing reads the latest attempt's status to hide or block them                                                                                                                                                           |

## Failure paths

Before and after this story, unless marked. "Slot" is the one-active-run-per-target rule.
"Budget" is the owner's five paid starts per rolling 24 hours (failed attempts count, Save As copy
rows do not, nothing is refunded). In every row, the review rows, summary, last success, target
row, and Q&A history are unchanged.

| Path                                                                     | Attempt                                                                                               | Slot                                                                           | Budget       | Response                                                     |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------------ | ------------------------------------------------------------ |
| Provider refuses at submission (4xx, quota, auth, billing)               | `failed`, `PROVIDER_REJECTED` / `PROVIDER_QUOTA` / `PROVIDER_CONFIGURATION_UNAVAILABLE`               | Released                                                                       | Counted      | `200` summary, `state: "failed"`                             |
| Provider timeout or unreachable at submission                            | `failed`, `SUBMISSION_UNCERTAIN` (it may have accepted the job)                                       | Billing hold until reconciled (S1-023)                                         | Counted      | `200` summary, `state: "failed"`                             |
| Recording that failure errors once or twice                              | **After:** retried, then recorded as above. **Before:** unrecorded, `SUBMISSION_UNCERTAIN` after 60 s | **After:** as above. **Before:** billing hold                                  | Counted      | **After:** as above. **Before:** `500 REINGEST_START_FAILED` |
| Recording errors three times                                             | Unrecorded; `SUBMISSION_UNCERTAIN` after the 60 s window (fails closed)                               | Held, then billing hold                                                        | Counted      | `500 REINGEST_START_FAILED`                                  |
| Provider job failed, empty result, all rows invalid, identity mismatch   | `failed`, `INGESTION_FAILED` / `NO_REVIEWS` / `SOURCE_IDENTITY_UNVERIFIED`                            | Released                                                                       | Counted      | `200` summary, `state: "failed"`                             |
| Result lookup timeout, provider unavailable, malformed provider response | Still `processing` (the paid job may still deliver)                                                   | Held; the next status check retries; 4 h window → `RESULT_WINDOW_EXPIRED` hold | Counted once | `503` with the fixed message for the code                    |
| Result over the 50-review limit                                          | Still `processing` (existing design: the team reconciles it)                                          | As above                                                                       | Counted once | `503 INGESTION_RESULT_LIMIT`                                 |
| Database error during the merge (any row)                                | Still `processing`; every row written earlier in the call is rolled back                              | Held; the next status check retries the whole completion                       | Counted once | `500 INGESTION_REFRESH_FAILED`                               |
| Recording a lookup failure errors                                        | Still `processing`; the next status check records it                                                  | Held until then                                                                | Counted once | `500 INGESTION_REFRESH_FAILED`                               |
| Browser request aborted or the user leaves                               | Unaffected: the server finishes the reservation and the provider job continues                        | Unaffected                                                                     | Counted      | Dropped by the browser (no banner, redirect, or reload)      |
| Partial (truncated) result                                               | `succeeded`; new reviews added, omitted ones kept (S3-BR-015)                                         | Released                                                                       | Counted      | `200` summary, `state: "succeeded"`                          |

A refresh has no separate summary-regeneration step that could fail after a merge: the summary is
read from the rows (S3-BR-019, S3-010).

## Decisions

- **An empty but valid provider response is a failed attempt (`NO_REVIEWS`), not a "no new
  reviews" success.** This keeps the S3-009 and Sprint 1 behavior: the client raises `NO_REVIEWS`
  or `INSUFFICIENT_REVIEWS`, the lifecycle records `NO_REVIEWS`, and `finish_ingestion_attempt`
  refuses an empty success. A non-empty result whose reviews are all already stored is the
  "nothing new" case, and it succeeds with `saved_count = 0` (S3-011).
- **A database error during the merge does not fail the attempt.** It is not evidence that the
  paid job failed. The result can still be read, so the next status check retries the whole
  completion, as `finish_ingestion_attempt` already does for lookup and transport failures.
  Marking it failed would throw away a paid result and use another budget slot to fetch it
  again. The cost is that a deterministic rejection, which the app's normalizer is meant to make
  impossible, holds the slot until the 4-hour window turns it into a `RESULT_WINDOW_EXPIRED` hold.
- **Billing holds are unchanged.** `SUBMISSION_UNCERTAIN` and `RESULT_WINDOW_EXPIRED` still block
  new paid starts until the team reconciles them. They exist to prevent duplicate charges. During
  a hold the dataset stays current and usable.

## Atomicity

A completion is one `finish_ingestion_attempt` call, which PostgREST runs as one transaction. It
locks the attempt row, `merge_target_reviews` takes the per-target merge lock, reconciles the
whole batch, and the attempt becomes `succeeded` in the same transaction. Any error rolls back
every row the call already wrote. The DB test injects a constraint violation into the fourth row
of a batch whose first three rows update, insert, and adopt. Every review keeps its values and its
physical row version (`ctid`), and the attempt stays `processing`. A control step first proves
those three rows really are written when the batch has no bad row.

## Workspace

After a failed refresh the workspace shows:

- header and summary badge: **Refresh failed** (a failed first collection still shows **Failed**);
- summary card: "The last refresh didn't finish, so the current dataset is unchanged.", with the
  count, the average, and the last successful collection's time and new-review count;
- refresh card: "The last refresh didn't finish. _(fixed reason)_ Your previously collected reviews
  are unchanged." and a **Retry refresh** button;
- Ingestion panel: the attempt's "Failed" badge, the fixed reason, and "This was a refresh of
  reviews already collected for this target. They are unchanged and still available. Try again
  starts a new refresh.";
- the review list, filters, Q&A, CSV export, Rename, Save As, and Delete, all working.

Reasons are the fixed messages from `ingestionErrorMessage`. Provider text, database errors, ids,
and stack traces never reach the browser. Server logs record only an operation and a category.

"Retry refresh" and "Try again" use the unchanged S3-009 rules: the `refresh` | `initial` |
`unknown` classification (`unknown` disables "Try again" and never posts to `POST .../ingestion`),
the shared budget (`429 INGESTION_START_LIMIT` shows its fixed message), and `useLatestRequest`.
A late answer after a target change, an account change, or leaving the page is dropped: no banner,
login redirect, or `router.refresh()`. Failure state is per analysis. It comes from the
server-rendered latest attempt inside a provider keyed by account and target, and it clears when a
later refresh succeeds (the provider adopts the new run).

The header badge and the summary badge use the same classification as "Try again": the dataset
counts as retained when the classification is `refresh` (the persisted `attempt_kind` is
`reingest`, or a successful attempt exists). When both lookups fail (`unknown`), both badges keep
the conservative "Failed".

## Tests

- `tests/db/preserve-known-good-data.test.sql` (real RPCs, PostgreSQL). After each failure it
  checks that the reviews are identical (every column and `ctid`), along with the owner summary
  from `get_review_summary`, the last successful attempt, the target row, Q&A history, and another
  target's reviews. Failures covered:
  - an error mid-merge, with the control step;
  - refused completions (identity mismatch, over the 50-review limit);
  - a transient lookup code, which is not recorded;
  - failure recordings that themselves error;
  - a recorded `INGESTION_FAILED`, and a replay of it;
  - an empty "success", which is refused, then `NO_REVIEWS`;
  - Save As after failures, which copies the known-good dataset and is free;
  - a provider rejection at start;
  - the sixth paid start, refused because failed refreshes count while copies don't;
  - an unrecorded start that expires into a billing hold.

  It also checks that the failed attempt row is `reingest`, has `saved_count = 0`, and has no
  identity, and that the slot is released after a recorded failure.

- `tests/unit/app/api/analysis-targets/[targetId]/ingestion/refresh-failure.test.ts` runs the real
  routes, lifecycle, attempt writer, refresh reserver, Outscraper client, adapter, and normalizer,
  with a fake provider `fetch` and an atomic fake database. Every path in the table above leaves
  the stored reviews identical and returns the exact safe shape. A secret planted in provider
  bodies, database errors, the API key, and ids never appears in a response or a log. It also
  covers:
  - the recording retry, without a second provider call;
  - fail-closed after three recording errors;
  - a later successful completion after a mid-merge error;
  - an aborted browser request.
- `tests/unit/app/analysis-targets/workspace-refresh-failure.test.tsx` (the whole workspace)
  covers:
  - the badges, which agree when only the persisted kind is readable, with "Failed" kept for a
    first collection and for `unknown`;
  - the dataset staying usable: list, count, average, filters, Q&A, export, Rename, Save As,
    Delete;
  - a refresh that fails in place, then a retry through `/reingest` that succeeds and clears the
    failure;
  - a budget refusal from both buttons;
  - late 401, 409, 429, and network failures from both buttons after a target change, an account
    change, or an Activity hide;
  - no failure state on another analysis.
- `tests/e2e/auth/refresh-failure.spec.ts` (Playwright, local fixture). A fixture owner with a
  persisted failed refresh sees the failure copy, the known-good reviews, the summary, filters,
  and a CSV export of the same rows. After the fixture applies a successful retry's result
  (`/fixture/refresh-failure/retry-succeeded`), a reload shows the new review and no failure
  state. This suite runs with `INGESTION_ENABLED=false` and no provider stub, so it does not click
  a real retry; the unit workspace test covers the clicks.
- Mutation-checked, then restored:
  - DB test: a merge that skips a bad row, a failure path that clears the dataset, and refunding
    failed refreshes from the budget each fail it.
  - Route test: removing the recording retry, or echoing the raw error from the status route,
    fails it.
  - Workspace test: ignoring the retained dataset in the badge, treating `unknown` as retained,
    not passing the classification to the summary card, or removing the stale-response check from
    either button fails it.

## Deployment

**No migration.** The existing RPCs already meet the rule, and the DB test proves it against the
current definitions (latest: `finish_ingestion_attempt` and `merge_target_reviews` in
`20261126120000`, `reserve_reingestion_attempt` in `20261128190000`). The app change is the
lifecycle retry plus copy and badges. It needs the migrations the S3-009 refresh flow already
needs (`20261126120000`, `20261127120000`, `20261128190000`; see the S3-009 doc, "Deployment"),
which must be applied before the Refresh reviews UI is exposed. Nothing else is required.

The e2e fixture server (`tests/fixtures/auth-provider.mjs`) gained a dedicated owner
(`refresh-failure-fixture@example.com`) and `/fixture/refresh-failure/reset` and
`/fixture/refresh-failure/retry-succeeded`. No other fixture account's data changed.

## Known limitations

- **My Targets** cards still show the latest attempt's "Failed" after a failed refresh. The card's
  status view (`analysis_target_ingestion_status`) has only the latest attempt. Showing "Refresh
  failed" there needs a per-target "has a successful attempt" read (one extra query, or a view
  change). Opening the analysis works, and the workspace shows the correct state.
- The summary's "Skipped records" still describes the latest run (S2-007; see S3-010 "Known
  limitations"), so after a failed refresh it shows that run's skipped count.
- A completion that the database deterministically rejects stays `processing` until the 4-hour
  window ends it as a `RESULT_WINDOW_EXPIRED` hold (see "Decisions").
- If recording a start failure fails three times, the attempt becomes `SUBMISSION_UNCERTAIN`
  after 60 seconds, which is a hold, even when the provider had refused.
