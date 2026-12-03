# S3-008 — Clear Q&A History

**Story:** [#114](https://github.com/aum-2004/CS490_Review_Lens_AI_Fantastic_Six/issues/114) S3-008 |
**Rule:** S3-BR-012 | **Builds on:** S3-006 (`docs/s3-006-persist-qa-history.md`)

## Outcome

A user can clear the Q&A history of an analysis without deleting the analysis or its review
dataset. The backend (database function, API route) came in #145. The follow-up adds the
**Clear Q&A history** button to the Saved Q&A history panel (S3-007, #144) and removes the rollout
fallback described below.

## The Clear button

- Shown in the Saved Q&A history panel through S3-007's `historyActions` slot
  (`src/components/reviews/ClearQaHistory.tsx`). The server-rendered workspace cannot pass a
  component as a prop, so `WorkspaceReviewQuestions` (a client wrapper) plugs it in; S3-007's files
  are unchanged.
- It opens a confirmation dialog that says what is removed and what is kept, including that used
  questions still count toward the daily limit. Cancel is focused first; Cancel and Escape clear
  nothing.
- The DELETE runs inside S3-007's `runClear`, so asking and clearing never overlap: the button is
  disabled while a question is answered, and asking is disabled while a clear runs.
- On success the panel shows the empty history, a status announces "Q&A history cleared." and focus
  returns to the button. On failure the dialog stays open with a generic message and the history is
  unchanged. A signed-out user is sent to sign in; an analysis deleted elsewhere returns to My
  Targets, as Delete analysis does.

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

### Removing the rollout fallback

#145 **failed open** in two places, only so the app and `20261130120000` could be deployed in
either order: an answer was saved without the clear check if the route could not read the
generation, and `p_history_generation` was optional (default `null`, no check).

The follow-up removes both, now that `20261130120000` is applied:

- if the route cannot read the generation, the answer is still shown but **not saved**
  (`history: { saved: false, reason: "QA_HISTORY_UNAVAILABLE" }`);
- `20261201120000_require_qa_history_generation.sql` replaces `record_review_qa_exchange` with
  `p_history_generation` required (no default) and refuses an explicit `null`.

## Security

- `DELETE /api/analysis-targets/[targetId]/questions` requires a session, rejects cross-site
  browser requests (the same origin check as Delete analysis, now shared in `request-origin.ts`),
  and checks ownership before clearing. The body and query string are ignored.
- `clear_review_qa_history(p_target_id)` is `SECURITY DEFINER` with a fixed `search_path`,
  executable by `authenticated` only. It takes the owner from `auth.uid()`; a missing user, a
  missing analysis and another user's analysis all get the same `P0002`.
- Browser roles still cannot delete history rows directly, and can only read, never write, the
  generation of their own analyses (RLS).
- `record_review_qa_exchange` takes `p_history_generation` as a required last parameter
  (`20261201120000`). The old signatures are dropped and replaced, not overloaded, so no call can
  skip the check.

## API

`DELETE /api/analysis-targets/[targetId]/questions`:

| Case                                          | Response                                               |
| --------------------------------------------- | ------------------------------------------------------ |
| Success (including an already empty history)  | `200` with `{ targetId, cleared: true, removed: <n> }` |
| Not signed in                                 | `401`                                                  |
| Cross-site browser request                    | `403 FORBIDDEN`                                        |
| Missing, malformed or another user's analysis | `404 TARGET_NOT_FOUND`                                 |
| Anything else                                 | `500 QA_HISTORY_CLEAR_FAILED` (generic, no details)    |

`POST /questions` can now also return `history: { saved: false, reason: "QA_HISTORY_CLEARED" }`, or
`reason: "QA_HISTORY_UNAVAILABLE"` when the generation could not be read.

## Coordination

- **S3-007 (#144, Melissa):** reads history with `GET /questions`, which is unchanged. The Clear
  button uses #144's `historyActions` slot and `runClear` contract (the DELETE starts inside
  `runClear`); no S3-007 file is changed.
- **S3-003 Save As:** a copy starts with no history and generation 0.
- **S3-005 Delete analysis:** the generation row is deleted with the analysis (`on delete cascade`).
- **S3-018 Markdown export (#148):** exports whatever history exists; after a clear, none (covered
  by a route test and the browser test).

## Tests

| Test                                                                             | What it proves                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/db/clear-review-qa-history.test.sql`                                      | Privileges and RLS; denial for anon, no user, missing and foreign analyses; the clear removes only this analysis's history and keeps the analysis, source URL, reviews, ingestion summary and used Q&A quota; stale generations refused; saves with a null or missing generation refused; empty clears still advance; no direct writes. |
| `tests/db/clear-review-qa-history-concurrency.test.sh`                           | Two real sessions: a save racing an uncommitted clear waits and is refused; a clear and a save racing an uncommitted analysis delete wait and report the analysis unavailable, with no deadlock or foreign-key error.                                                                                                                   |
| `tests/unit/services/qa/qa-history.test.ts`                                      | RPC arguments, generation read and validation, not-found and fail-closed mapping.                                                                                                                                                                                                                                                       |
| `tests/unit/app/api/analysis-targets/[targetId]/questions/history-route.test.ts` | Generation read before the model; answer shown but not saved if the read fails; `QA_HISTORY_CLEARED` reported; DELETE auth, origin, ownership and error mapping without details.                                                                                                                                                        |
| `tests/db/review-qa-history.test.sql`                                            | The history RPC has no parameter defaults; every save passes a generation.                                                                                                                                                                                                                                                              |
| `tests/unit/lib/api/clear-qa-history.test.ts`                                    | Client DELETE request; 401, 404 and other failures mapped to safe messages; mismatched or malformed responses rejected.                                                                                                                                                                                                                 |
| `tests/unit/components/reviews/ClearQaHistory.test.tsx`                          | Inside the real Q&A panel: confirmation text, Cancel and Escape, clear through `runClear`, announcement and focus, failure keeps history, sign-in redirect, no overlap with asking.                                                                                                                                                     |
| `tests/e2e/auth/clear-qa-history.spec.ts`                                        | Signed-in browser flow: cancel, Escape, confirmed clear persists after reload, analysis and reviews kept, Markdown export empty; a failed clear keeps history; disabled while answering.                                                                                                                                                |

## Deployment

`20261130120000_clear_review_qa_history.sql` (#145) was applied to the shared Supabase on
2026-11-30, with #137's `20261127120000` and `20261128190000`.

The follow-up adds `20261201120000_require_qa_history_generation.sql`. Either deploy order keeps Q&A
answering:

- **Migration first:** the app build from #145 sends the generation whenever it could read it, so
  saves continue; only a save without a generation fails (the answer is shown, not saved).
- **App first:** the function from `20261130120000` accepts the generation the app now always
  sends.

1. From updated `main`: `supabase migration list --remote`. The only local-only row must be
   `20261201120000`. Stop and review anything else.
2. `supabase db push --remote --dry-run --include-all`, post the output in the team channel.
3. `supabase db push --remote --include-all`, then `supabase migration list --remote` again.

Tested on PostgreSQL 17 (`tests/db/run.sh`, all database tests pass).
