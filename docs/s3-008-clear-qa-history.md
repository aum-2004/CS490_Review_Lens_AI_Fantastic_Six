# S3-008 — Clear Q&A History

**Story:** [#114](https://github.com/aum-2004/CS490_Review_Lens_AI_Fantastic_Six/issues/114) S3-008 |
**Rule:** S3-BR-012 | **Builds on:** S3-006 (`docs/s3-006-persist-qa-history.md`)

## Outcome

A user can clear the Q&A history of an analysis without deleting the analysis or its review
dataset. This PR adds the backend: the database function, the API route and their tests. The
"Clear Q&A history" button follows once S3-007 (#144), which shows the history in the Q&A panel,
is merged, so the two stories do not edit the same component at the same time.

## What clearing removes and keeps (S3-BR-012)

| Item                                       | After a clear                                       |
| ------------------------------------------ | --------------------------------------------------- |
| Q&A history (`review_qa_exchanges` rows)   | **Deleted** for this analysis only                  |
| AnalysisTarget (name, platform, IDs)       | Kept                                                |
| Source URL and place reference             | Kept                                                |
| Persisted reviews                          | Kept                                                |
| Ingestion summary (`ingestion_attempts`)   | Kept                                                |
| Other analyses' history, other users' data | Kept                                                |
| Daily Q&A quota                            | Unchanged (clearing does not refund used questions) |

Clearing is separate from **Delete analysis** (S3-005): delete removes the whole analysis, clear
removes only its questions and answers.

## A question in flight during a clear

Answering takes several seconds. If the user clears history while a question is being answered,
the answer arrives after the clear. Without a guard, the route would then save it and the
"cleared" history would come back with one old question.

Each analysis has a **history generation**, stored in `review_qa_history_clears` (no row means 0).

1. Before calling the model, `POST /questions` reads the generation.
2. `clear_review_qa_history` deletes the history and increments the generation, even when the
   history was already empty.
3. When saving, the route passes the generation it read. `record_review_qa_exchange` refuses the
   save with `QA_HISTORY_CLEARED` if the generation has changed.

Clears and saves of one analysis take the same advisory lock (`reviewlens:qa-history:<id>`, already
used by S3-006 for the history cap), so a save either commits before the clear and is deleted by
it, or runs after it and is refused. The answer is still shown to the user, and the response says
it was not saved (`history: { saved: false, reason: "QA_HISTORY_CLEARED" }`), as for any other
history failure in S3-006.

A generation counter is used instead of timestamps so the result does not depend on the app server
and database clocks agreeing.

### Lock order and deleting the analysis

Clear and save lock in the same order: the analysis row (`for key share`), then the history
advisory lock, then history rows. Delete analysis (S3-005) locks the analysis row first and then
cascades to history rows, so it uses the same order. A clear or save racing a delete either finishes
first or waits for the delete and then reports the analysis unavailable (`404`). Without the row
lock first, a clear holding history row locks could wait on the analysis row (the foreign-key check
on `review_qa_history_clears`) while the delete waited on those history rows: a deadlock, found in
review.

### Temporary compatibility fallback (to remove)

For a safe rollout, this PR **fails open** in two places:

- if the route cannot read the generation, the answer is still saved, without the clear check;
- `p_history_generation` is optional and defaults to `null` (no check).

Both exist only so the app and the migration can be deployed in either order. Once
`20261130120000` is applied, the S3-008 UI follow-up (the Clear button) removes them: the route
will not save an answer whose generation it could not read (the answer is still shown, with
`saved: false`), and a new migration will make `p_history_generation` required. The Clear button
is not exposed to users before that.

## Security

- `DELETE /api/analysis-targets/[targetId]/questions` requires a session, rejects cross-site
  browser requests (the same origin check as Delete analysis, now shared in `request-origin.ts`),
  and checks ownership before clearing. The body and query string are ignored.
- `clear_review_qa_history(p_target_id)` is `SECURITY DEFINER` with a fixed `search_path`,
  executable by `authenticated` only. It takes the owner from `auth.uid()`; a missing user, a
  missing analysis and another user's analysis all get the same `P0002`.
- Browser roles still cannot delete history rows directly, and can only read, never write, the
  generation of their own analyses (RLS).
- `record_review_qa_exchange` gains an optional last parameter, `p_history_generation`. It defaults
  to `null` (no check), so the app build already deployed keeps saving history until this build
  replaces it. The old six-argument signature is dropped and replaced, not overloaded.

## API

`DELETE /api/analysis-targets/[targetId]/questions`:

| Case                                          | Response                                               |
| --------------------------------------------- | ------------------------------------------------------ |
| Success (including an already empty history)  | `200` with `{ targetId, cleared: true, removed: <n> }` |
| Not signed in                                 | `401`                                                  |
| Cross-site browser request                    | `403 FORBIDDEN`                                        |
| Missing, malformed or another user's analysis | `404 TARGET_NOT_FOUND`                                 |
| Anything else                                 | `500 QA_HISTORY_CLEAR_FAILED` (generic, no details)    |

`POST /questions` can now also return `history: { saved: false, reason: "QA_HISTORY_CLEARED" }`.

## Coordination

- **S3-007 (#144, Melissa):** reads history with `GET /questions`, which is unchanged. #144 adds a
  `runClear` contract to the history panel: the DELETE request must start inside `runClear`, so
  asking and clearing cannot overlap in the UI. The follow-up adds the Clear button through
  `runClear` and an authenticated browser test of the whole flow. The two PRs share no files and can
  merge in either order.
- **S3-003 Save As:** a copy starts with no history and generation 0.
- **S3-005 Delete analysis:** the generation row is deleted with the analysis (`on delete cascade`).
- **S3-018 Markdown export:** exports whatever history exists; after a clear, none.

## Tests

| Test                                                                             | What it proves                                                                                                                                                                                                                                                                         |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/db/clear-review-qa-history.test.sql`                                      | Privileges and RLS; denial for anon, no user, missing and foreign analyses; the clear removes only this analysis's history and keeps the analysis, source URL, reviews, ingestion summary and used Q&A quota; stale generations refused; empty clears still advance; no direct writes. |
| `tests/db/clear-review-qa-history-concurrency.test.sh`                           | Two real sessions: a save racing an uncommitted clear waits and is refused; a clear and a save racing an uncommitted analysis delete wait and report the analysis unavailable, with no deadlock or foreign-key error.                                                                  |
| `tests/unit/services/qa/qa-history.test.ts`                                      | RPC arguments, generation read and validation, not-found and fail-closed mapping.                                                                                                                                                                                                      |
| `tests/unit/app/api/analysis-targets/[targetId]/questions/history-route.test.ts` | Generation read before the model; answer still saved if the read fails; `QA_HISTORY_CLEARED` reported; DELETE auth, origin, ownership and error mapping without details.                                                                                                               |

## Deployment

Migration: `20261130120000_clear_review_qa_history.sql`. Its predecessor on `main` is
`20261128190000_reingest_budget_excludes_save_as_copies.sql` (#137). Either order of migration and
app deploy keeps Q&A working:

- **Migration first:** the deployed app does not send `p_history_generation`, which defaults to
  `null`, so saves continue without the check.
- **App first:** reading the generation fails (the table does not exist), so the app omits
  `p_history_generation` and the save matches the old signature. Only clearing fails
  (`500 QA_HISTORY_CLEAR_FAILED`) until the migration is applied.

Remote state on 2026-11-30: everything through `20261128180000` is applied. #137's
`20261127120000_reingest_existing_analysis` and `20261128190000_reingest_budget_excludes_save_as_copies`
are merged but not yet applied, so the next push applies them together with this migration unless
they are pushed first. All three pass `tests/db/run.sh` on PostgreSQL 17.

1. From updated `main`: `supabase migration list --remote`. The local-only rows must be exactly
   `20261127120000`, `20261128190000` (unless already applied) and `20261130120000`. Stop and review
   anything else.
2. `supabase db push --remote --dry-run --include-all`, post the output in the team channel.
3. `supabase db push --remote --include-all`, then `supabase migration list --remote` again.

Tested on PostgreSQL 17 (`tests/db/run.sh`, all database tests pass).
