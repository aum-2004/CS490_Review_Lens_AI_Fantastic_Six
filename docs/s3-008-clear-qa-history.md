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

If the generation cannot be read, the question is still answered and saved without the check (the
parameter is then omitted), so a read failure never blocks Q&A.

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

- **S3-007 (#144, Melissa):** reads history with `GET /questions`, which is unchanged. After a clear,
  the panel should show an empty history. The Clear button will be added to her history panel in a
  follow-up once #144 is merged.
- **S3-003 Save As:** a copy starts with no history and generation 0.
- **S3-005 Delete analysis:** the generation row is deleted with the analysis (`on delete cascade`).
- **S3-018 Markdown export:** exports whatever history exists; after a clear, none.

## Tests

| Test                                                                             | What it proves                                                                                                                                                                                                                                                         |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/db/clear-review-qa-history.test.sql`                                      | Privileges and RLS; denial for anon, no user, missing and foreign analyses; the clear removes only this analysis's history and keeps the analysis, source URL, reviews and ingestion summary; stale generations refused; empty clears still advance; no direct writes. |
| `tests/db/clear-review-qa-history-concurrency.test.sh`                           | Two real sessions: a save that races an uncommitted clear waits for it and is refused, and the history stays empty.                                                                                                                                                    |
| `tests/unit/services/qa/qa-history.test.ts`                                      | RPC arguments, generation read and validation, not-found and fail-closed mapping.                                                                                                                                                                                      |
| `tests/unit/app/api/analysis-targets/[targetId]/questions/history-route.test.ts` | Generation read before the model; answer still saved if the read fails; `QA_HISTORY_CLEARED` reported; DELETE auth, origin, ownership and error mapping without details.                                                                                               |

## Deployment

Migration: `20261130120000_clear_review_qa_history.sql` (after `20261128180000`). Either order of
migration and app deploy keeps Q&A working:

- **Migration first:** the deployed app does not send `p_history_generation`, which defaults to
  `null`, so saves continue without the check.
- **App first:** reading the generation fails (the table does not exist), so the app omits
  `p_history_generation` and the save matches the old signature. Only clearing fails
  (`500 QA_HISTORY_CLEAR_FAILED`) until the migration is applied.

1. From updated `main`: `supabase migration list --remote`; the only local-only rows must be this
   migration and any other merged, unapplied ones.
2. `supabase db push --remote --dry-run --include-all`, post the output in the team channel.
3. `supabase db push --remote --include-all`, then `supabase migration list --remote` again.

Tested on PostgreSQL 17 (`tests/db/run.sh`, all database tests pass).
