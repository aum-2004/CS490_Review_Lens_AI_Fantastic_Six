# S3-010 Promote a Successful Refresh to the Current Dataset

After a successful refresh (S3-009), ReviewLens treats the merged result as the **current
dataset** for the summary, the review browser, Q&A, and the CSV export (S3-017, #143). The open
workspace shows it without a manual reload, and keeps the user's review filters and any answer on
screen.

| Rule                                                                                                                                                                                                                              | How it is met                                                                                                                                                                                                                                                   |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S3-BR-015: the app must clearly identify the current dataset as the deduplicated union of previously persisted and successfully fetched reviews, unless the provider explicitly confirms a complete replacement dataset           | The current dataset is every persisted review of the target. Completion only merges (S3-009, S3-011). The summary, the review browser, the refresh card, and the Q&A panel all name it "the deduplicated union of every review collected (for <target>) so far" |
| S3-BR-019: a successful refresh must update the ingestion summary to represent the accumulated current dataset, including newly discovered reviews and previously persisted reviews retained from a partial or throttled response | The summary's count and average are computed from the persisted rows on every render (`get_review_summary`), so they always cover the accumulated dataset. The summary also states what the last successful collection added                                    |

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
| CSV export (S3-017, #143)       | `GET .../reviews/export`: `getReviewsForTarget` → `listReviews` (the browser's store and order), every row, no filters, `no-store`         | Each download reads the stored rows at request time                          |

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

## Consistency: atomic promotion vs. workspace snapshots

These are two different guarantees. The first is strict; the second is not provided and is
re-synced instead.

### Atomic database promotion (guaranteed)

- A completion is one `finish_ingestion_attempt` call, which PostgREST runs as one transaction. In
  it, the attempt row is locked (`FOR UPDATE`), `merge_target_reviews` takes the per-target
  review-merge lock (`pg_advisory_xact_lock`, held until commit) and reconciles the whole batch
  (update in place, adopt, insert, with the field rules above), and the attempt becomes `succeeded`
  with its `saved_count`. Either all of it commits or none of it does.
- The summary is not stored, so there is no summary write to fall out of step. `get_review_summary`
  is `STABLE` and aggregates the rows in the snapshot of the statement that calls it.
- The guarantee is **per statement**. Under PostgreSQL's default READ COMMITTED isolation, each
  statement (each PostgREST request) sees one snapshot. It sees either the whole previous dataset
  with the refresh still `processing`, or the whole merged dataset with the refresh `succeeded`,
  never part of a refresh. Two separate statements can see different snapshots.
- Other writers of the same target (another completion, the owner review API) wait for the merge
  lock. Readers never wait.
- `tests/db/promote-refresh-current-dataset-concurrency.test.sh` pins this with two real sessions.

### Workspace-level snapshot consistency (not guaranteed; re-synced)

Each surface is built from separate requests, and each request is its own snapshot:

| Surface                                                 | Separate reads                                                                                                                                                                                   | When                                  |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------- |
| Workspace render (all server data below)                | In order: target, target list, latest attempt, last successful attempt (and the failed attempt's kind), review pages (`listReviews`), then ownership, `get_review_summary`, latest attempt again | Page load and each `router.refresh()` |
| Review browser, refresh-card count, Q&A citation labels | That render's `listReviews` result                                                                                                                                                               | Same render                           |
| Summary card                                            | That render's `get_review_summary` (one statement) and attempt reads                                                                                                                             | Same render                           |
| Q&A answer                                              | One reviews query with an exact count (`buildReviewDatasetContext`)                                                                                                                              | Each question                         |
| CSV export                                              | Ownership checks, then `listReviews` pages of 1,000 rows until an empty page                                                                                                                     | Each download                         |

What follows from this:

- **A refresh that commits during a render** can mix moments within that render. For example, the
  "last successful collection" line can be from before the commit while the count is from after it.
  The reads are ordered so that the count is never older than the collection it is shown next to.
- **Between the commit and the next poll** (up to the 5-second poll interval plus a render), the open
  page still shows the previous dataset everywhere. A question or an export started in that window
  already reads the new dataset.
- **Paged reads** (the browser list and the export) take one snapshot per page. Updated rows keep
  their `(created_at, id)` position, and new rows normally sort after existing ones, so a commit
  between pages does not shift earlier pages. An export that overlaps a commit can still combine
  earlier pages from before it with later pages from after it, for example a new review next to the
  old text of a review the same refresh updated. No test races an export against a commit.
  Downloading again after the refresh gives a consistent file.
- **What re-syncs the page:** the Ingestion panel polls a running refresh every 5 seconds. On the
  terminal state it calls `router.refresh()`, which re-runs every server read after the commit, and
  the provider adopts the new run without remounting (above). Questions and exports always read at
  request time.
- **Why this is acceptable for the current scope** (agreed in the PR #146 review): no single read
  ever shows part of a refresh, nothing is stored twice or lost, the window closes at the next poll,
  and each surface says it shows the current dataset. A single-snapshot workspace would need one read
  that returns summary, rows, and status together (one RPC, or a REPEATABLE READ read path). That is
  out of scope.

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
- Q&A panel scope note (`ReviewQuestions.tsx`, after #144): "Questions are answered only from this
  target's saved Google Maps reviews. That is the current dataset: the deduplicated union of every
  review collected so far." The first sentence is unchanged; only the second was added (copy only).
  The panel's other dataset copy already agreed and is unchanged: "Ask questions about this
  target's saved reviews." and, under an answer, "They are not the complete saved review dataset."

The S3-009 "fetches another batch of reviews" wording is unchanged. Nothing says "newer reviews".

## Export contract (S3-017, #143 merged)

The export reads the persisted current dataset at request time:

1. `GET /api/analysis-targets/[targetId]/reviews/export` verifies the session, checks ownership
   (`getOwnedTargetOrThrow`), and reads every row through `getReviewsForTarget` →
   `supabase-review-store` `listReviews`. That is the browser's accessor: same columns, target
   filter, `(created_at, id)` order, and pages until an empty one. A failed page fails the export;
   there is no partial file. There is no cache, page state, or per-attempt batch.
2. `Cache-Control: private, no-store`.
3. It exports the **whole** current dataset. The browser's S3-016 filters do not apply.
4. Open item for the export's owner: the "Export reviews as CSV" button does not yet say it
   exports the whole current dataset. It sits directly above the browser's dataset note, whose
   "Filters only narrow what is listed here" refers to the browser list. Saying "all N reviews in
   the current dataset" on the button (`currentDatasetDefinition()` exists for this) would remove
   any doubt. `ReviewExportButton.tsx` belongs to #143, so S3-010 does not change it.

The export-after-refresh regression (below) checks this contract against a real refresh.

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

### Export after a refresh (S3-017)

One scenario, `tests/fixtures/export-after-refresh.json`, is shared by two tests. This is the same
pattern as the S3-011 golden vectors. In the scenario, a first collection of 5 is followed by two
successful refreshes:

- a review repeated within the first batch (last occurrence wins);
- reviews repeated across the two refreshes;
- an id-less review matched by fingerprint;
- a null optional field that must not erase stored data;
- then a failed refresh.

The expected export is 8 reviews: 2 retained, 3 updated, 3 new.

- `tests/db/export-after-refresh.test.sql` (DB level, real data): the refreshes run through the
  real S3-009 RPCs and S3-011 merge. The export is then read the way the route reads it (the
  store's columns, target filter, `(created_at, id)` order, 1,000-row pages until an empty page) as
  the owner under RLS. It asserts:
  - each review exactly once (by identity and by stored id), ending with an empty page;
  - the rows equal the expected set both ways, and no replaced value survives;
  - updated and retained reviews keep their stored row; retained rows are not rewritten (`ctid`,
    `updated_at`);
  - the row count equals `get_review_summary` and the stored count;
  - after a failed refresh, the export is identical (rows, values, order);
  - another target and another account with the same source ids are never exported or changed.
- `tests/unit/app/api/analysis-targets/reviews-export-after-refresh.test.ts` (route level, real
  export path): the real route, auth guard, ownership check, review service, store (a real
  supabase-js client over a local HTTP fixture), and CSV builder run over the rows the SQL test
  proves the merge produces. It asserts:
  - the header and column order;
  - retained, updated, and new reviews each exactly once with the right values, and no stale value;
  - the full file in store order;
  - no other target's rows, a fresh read per download, and `no-store`;
  - a byte-identical file (BOM included) after a failed refresh;
  - `404` for another account.
- Mutation-checked (then restored):
  - SQL test: a first-write-wins merge fails the values assertion; a merge without identity
    matching (unique indexes dropped) fails the exactly-once assertion.
  - Route test: a route that caches the first export per target fails the updated-values and
    fresh-read assertions; a route that exports only the latest write's rows fails the retained
    assertion.
  - The export has no filter support, so there is no filtered-export case.

## Deployment

**S3-010 adds no migration**, endpoint, response shape, or environment variable, so it has nothing
of its own to push. Its UI reads only `ingestion_attempts` and `reviews` columns that predate
S3-009. After main was merged in on 2026-11-30, the latest migration on main is still
`20261128190000`; #143 and #144 added none. Open #145 adds `20261130120000`, which is unrelated.

**Prerequisites:** the Refresh reviews flow this story builds on needs `20261126120000` (S3-011
merge), `20261127120000`, and `20261128190000` (S3-009) on the shared project **before** the UI is
exposed. Until they are applied, the app behaves as described in the S3-009 doc's Deployment
section: a refresh is refused before any provider call, and saved reviews stay browsable.

**Pending as of 2026-11-28**, per `docs/s3-009-reingest-existing-analysis.md`. This was not re-checked
for this story, and no `supabase` command was run. Re-run the list right before deploying and follow
the team's coordinated procedure (S3-009 doc, "Steps"):

1. `npm run check:migrations` on an up-to-date `main`.
2. `supabase migration list --remote`, reviewed. The local-only rows must be exactly the expected
   pending versions.
3. `supabase db push --remote --dry-run --include-all`, confirming exactly that list in version
   order. Post it for review before continuing.
4. Push, re-run `supabase migration list --remote`, and only then deploy the app build.

## Known limitations

- The summary's status badge and "Skipped records" describe the **latest** run (S2-005, S2-007),
  so during or after a failed refresh they show that run's values, while the count and average stay
  on the current dataset. The card says the dataset is unchanged. Since S3-012 the badge reads
  "Refresh failed" (not "Failed") after a failed refresh of an existing dataset.
- "Updated" and "unchanged" counts per refresh are not shown. `merge_target_reviews` returns them,
  but `finish_ingestion_attempt` stores only `saved_count` (new rows). Showing them would need a
  forward migration that replaces `finish_ingestion_attempt` and adds columns.
- Workspace surfaces are separate reads, not one snapshot (see "Workspace-level snapshot
  consistency"). That includes the export's pages when an export overlaps a refresh commit.
- No browser scenario starts a real refresh (the fixture server doesn't stub the provider). The
  flow is covered by unit and DB tests.
