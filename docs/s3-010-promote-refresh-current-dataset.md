# S3-010 Promote a Successful Refresh to the Current Dataset

After a successful refresh (S3-009), ReviewLens treats the merged result as the **current
dataset** for the summary, the review browser, Q&A, and (once #143 lands) export. The open
workspace shows it without a manual reload, and keeps the user's review filters and any answer on
screen.

| Rule                                                                                                                                                                                                                              | How it is met                                                                                                                                                                                                                              |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| S3-BR-015: the app must clearly identify the current dataset as the deduplicated union of previously persisted and successfully fetched reviews, unless the provider explicitly confirms a complete replacement dataset           | The current dataset is every persisted review of the target. Completion only merges (S3-009, S3-011). The summary, the review browser, and the refresh card all say "the deduplicated union of every review collected for <target> so far" |
| S3-BR-019: a successful refresh must update the ingestion summary to represent the accumulated current dataset, including newly discovered reviews and previously persisted reviews retained from a partial or throttled response | The summary's count and average are computed from the persisted rows on every render (`get_review_summary`), so they always cover the accumulated dataset. The summary also states what the last successful collection added               |

## The current dataset

The current dataset of a target is **all of its rows in `public.reviews`**. There is no per-run
snapshot, active flag, or "current run" pointer:

- A successful completion runs `finish_ingestion_attempt` → `merge_target_reviews` (S3-011) in one
  transaction under the per-target review-merge lock. It updates matched reviews in place, adopts
  id-less copies, and inserts new reviews. It never deletes. The attempt becomes `succeeded` in the
  same transaction, so the new rows and the promotion commit together.
- A failed, empty, or still-running refresh writes no review rows, so the current dataset is the
  last known-good one.
- **No removal path.** The Outscraper result has no total count, cursor, or completeness flag, so
  every response is treated as a possibly partial sample. A review absent from a later response
  stays current. Replacement would need an explicit, verified provider signal, which does not exist
  (see S3-009 "Merge-only guarantee").

### Field reconciliation (implemented by S3-011, unchanged here)

`merge_target_reviews` (`20261126120000_prevent_duplicate_reviews.sql`, the latest definition)
already implements the S3-010 reconciliation rule. This story verifies it through the refresh path
and adds no SQL:

- Same stable identity (source id, else the S3-011 fingerprint) → the row is **updated in place**:
  `review_text`, `rating`, `reviewer_name`, `review_date`, `review_url`, `source_metadata`. The `id`,
  `created_at`, `analysis_target_id`, and a stored `source_review_id` never change, so citations and
  references keep resolving.
- **Nulls never erase.** Text and rating are required on every review, so the incoming value is
  taken. A missing or null optional field keeps the stored value.
- **Idempotent.** A row is written only when a value `IS DISTINCT FROM` the stored one; only then
  does `updated_at` move. Repeating a batch writes nothing.
- **Last occurrence wins** within one batch (the app also collapses repeats before writing).
- The adapter maps no owner responses, likes, or edited flags, so there are none to reconcile.

## What each surface reads, and when it updates

| Surface                         | Reads                                                                                                                                      | Updates after a refresh                                                      |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| Review summary card             | `get_review_summary` (count and average over the persisted rows), plus the last successful attempt (`saved_count`, `finished_at`)          | Server render after `router.refresh()`                                       |
| Ingestion panel                 | The latest attempt (`IngestionSummary`). "Last completed run: N reviews saved" counts only new reviews; the panel now says so              | Poll result, then `router.refresh()`                                         |
| Refresh reviews card            | `reviews.length` and the last successful attempt                                                                                           | Server render after `router.refresh()` (remounted by its run key)            |
| Review browser (S3-015, S3-016) | The complete `listReviews` result; filters run client-side over it                                                                         | New rows arrive as props; the filters stay applied                           |
| Q&A answer                      | `buildReviewDatasetContext` reads the persisted rows on **every** question (no server or client memo). The browser sends only the question | Each new question uses the current rows                                      |
| Q&A citation labels             | The page's unfiltered `reviews` prop                                                                                                       | New rows arrive as props; a shown answer's citations re-resolve by review id |
| Export (#143, not on `main`)    | See "Export contract"                                                                                                                      | Reads at request time                                                        |

### Showing the new data without a reload

When the Ingestion panel's poll sees a terminal state, it calls `router.refresh()` (unchanged
S3-009 path). The server component re-reads everything, and Next merges the new payload while
keeping client state, unless a `key` changes.

Before this story, `WorkspaceIngestionProvider` was keyed by account, target, **and** the
persisted run (`state:finishedAt`). It wraps the whole workspace, so every finished refresh
remounted everything: the review browser lost its filters, and the Q&A form cleared its answer
and aborted a question still in flight (which had already used quota). Now:

- The provider is keyed by account and target only, so changing either still starts a clean
  workspace.
- The provider **adopts** a new persisted run itself: when the server reports a different
  `state:finishedAt`, it replaces its summary and clears `pending`, which is what the remount did.
  A re-render that reports the same run keeps newer client state (for example a refresh that just
  started while an unrelated `router.refresh()` raced it), as the old key did.
- The ingestion controls keep their own run keys, so they still remount on a new run.

No new request or async path was added. The existing guards still apply: the poll ignores late
results after unmount, Activity hide, or a target or account change, and `useLatestRequest` still
guards the user-started requests. Tests cover all of these with the new key.

### Filters and cited evidence (S3-016)

Filters only narrow the browser list. Q&A always answers from the whole current dataset, and
citations resolve against the unfiltered rows, so a filter never hides a cited review or adds one.
The browser note says so.

### Q&A history evidence (S3-006)

Saved answers keep resolving their citations, because a refreshed review keeps its id. An old
answer's supporting evidence therefore shows the review's **current** stored text and rating, which
may differ from what the model read when it answered. The same applies to an answer still on
screen when a refresh finishes.

## Wording (S3-BR-015)

One definition, `currentDatasetDefinition()` in `src/lib/reviews/current-dataset.ts`, rendered as
text:

- Summary: "These figures cover the current dataset. It is the deduplicated union of every review
  collected for <target> so far." and "The last successful collection (<time>) added N reviews new
  to this dataset." While a refresh runs: "A refresh is running. These figures stay on the current
  dataset until it finishes successfully." After a failed refresh: "The last refresh didn't finish,
  so the current dataset is unchanged."
- Review browser (`CurrentDatasetNote`, above the browser, because `ReviewBrowser.tsx` belongs to
  #136): "Browsing the current dataset: N reviews. It is the deduplicated union … Filters only
  narrow what is listed here; they don't change the dataset or the reviews ReviewLens answers
  from."
- Refresh card (S3-009, unchanged): "Current dataset: N reviews. It is the deduplicated union …"
- Ingestion panel: "Only reviews new to this target's dataset count as saved. Reviews already
  collected are kept and not counted again."

The S3-009 "fetches another batch of reviews" wording is unchanged. Nothing says "newer reviews".

## Export contract (for #143)

#143 is not on `main`, so S3-010 adds no export code. An export of "the active review dataset"
must:

1. Read the persisted rows at request time through the same owner-checked accessor as the browser
   (`getOwnedTargetOrThrow`, then `listReviews`/`getReviewsForTarget`, complete or failed, never
   partial). It must never use a cached snapshot, page state, or the last attempt's batch.
2. Send `Cache-Control: private, no-store`.
3. If it applies the browser's filters, use the same semantics (`filterReviews`). Otherwise label
   the export as the whole current dataset.
4. Describe what it exports with the same S3-BR-015 wording (`currentDatasetDefinition()`).

The #143 route as of its current head already does 1 and 2 (`getReviewsForTarget`, `no-store`).
It exports the whole dataset regardless of filters.

## Tests

- `tests/db/promote-refresh-current-dataset.test.sql` (through the real S3-009 RPCs): 100 stored
  reviews (30 from the first collection, 70 through the owner API, 10 of them without a source id),
  then a partial refresh of 20 stored + 1 id-less + 5 new: 105 rows, none removed, and
  `get_review_summary` shows 105 (not 5, 20, or 26). Edited reviews keep id and `created_at`. Nulls
  don't erase. Unchanged reviews are not written (`ctid`, `updated_at`). Fingerprint matching works
  without a source id. A running refresh, a failed one, and an empty "success" (refused) change
  neither rows nor summary. Repeating the batch writes nothing. A later refresh accumulates to
  107, and the last in-batch occurrence wins. Another target and another account with the same
  source ids are untouched.
- `tests/db/promote-refresh-current-dataset-concurrency.test.sh`: two real sessions. While a
  completion is uncommitted, it holds the review-merge lock, and the owner's single-statement read
  (summary, rows, status) does not wait and sees `3 | processing`. After commit it sees
  `5 | succeeded`, never a mix.
- `tests/unit/components/ingestion/WorkspaceIngestionState.test.tsx`: adoption of a new run without
  remounting, no rollback on a same-run re-render, `pending` reset, and a clean start on target or
  account change.
- `tests/unit/app/analysis-targets/workspace-promote-refresh.test.tsx`: the whole workspace through
  refresh → poll → `router.refresh()`. Summary, browser (filter kept, edited and new rows), Q&A
  props, and a shown answer's citations show current data, and a filtered-out cited review stays
  cited. A failed or running refresh keeps the last good data. Also covers wording on each surface,
  target name as text, and late poll results after a target or account change or Activity hide.
- `tests/unit/services/qa/review-context-current-dataset.test.ts`: a question after a refresh sends
  the model the edited text (same id), the kept review, and the new one. A quote of the old text is
  rejected, and each question re-reads the rows.
- `tests/unit/components/reviews/ReviewSummaryCard.current-dataset.test.tsx`: copy variants.
- Mutation-checked (then restored): a summary that counts only the latest attempt's reviews fails
  the SQL test (`the summary does not show the accumulated 105 reviews`) and the two-session test.
  A first-write-wins merge or a null-wiping merge fails the SQL test. A provider that adopts every
  server object fails the same-run test. A provider that never adopts fails four provider tests.
  The old provider key fails the three refresh-then-re-render workspace tests.

## Deployment

**No migration, no new endpoint, no response-shape change, no environment variable.** The change
is UI and tests only. It depends on S3-009's and S3-011's migrations (`20261126120000`,
`20261127120000`, `20261128190000`), which must be applied before the Refresh reviews UI ships,
using the procedure in `docs/s3-009-reingest-existing-analysis.md`. They were listed as pending in
that doc on 2026-11-28. That state was not re-checked for this story, and no `supabase` command
was run. Re-run `supabase migration list --remote` right before deploying.

## Known limitations

- The summary's status badge and "Skipped records" describe the **latest** run (S2-005, S2-007),
  so during or after a failed refresh they show that run's values, while the count and average stay
  on the current dataset. The card says the dataset is unchanged.
- "Updated" and "unchanged" counts per refresh are not shown. `merge_target_reviews` returns them,
  but `finish_ingestion_attempt` stores only `saved_count` (new rows). Showing them would need a
  forward migration that replaces `finish_ingestion_attempt` and adds columns.
- Each workspace read (latest attempt, last successful attempt, rows, aggregate) is its own
  snapshot, read in that order. A refresh committing between them can make one render describe the
  previous run next to the new count. The count is never older than the run it describes, and the
  next render corrects it.
- The Q&A card's scope note ("Questions are answered only from this target's saved Google Maps
  reviews.") is not changed here, because `ReviewQuestions.tsx` is being reworked in #144. Add the
  S3-BR-015 sentence there after #144 merges.
- No browser scenario starts a real refresh (the fixture server doesn't stub the provider). The
  flow is covered by unit and DB tests.
