# S3-007 — Restore saved Q&A history

Issue: #113. Branch: `s3-007`. Author: melissa. AI assistance: OpenAI Codex.

## Behavior

Opening a saved analysis retrieves its persisted exchanges through the S3-006 questions GET
endpoint. Questions, responses, outcomes, creation times, and numbered supporting evidence appear
in the database's oldest-first order, including its ID tie-break ordering. History remains readable
when new questions are unavailable. It uses saved exchanges rather than local storage.

The verified account, target, and navigation key scope the Q&A form. Switching analyses replaces
the history. React Activity cleanup aborts pending requests and clears retained history; revealing
the cached page retrieves history again. A late response cannot populate a different analysis.

New successful answers expose their saved exchange ID to the component. History refreshes after
that answer and omits the exchange already displayed as the current response. Starting the next
question restores that exchange to the saved list. Identical question text does not deduplicate
distinct exchanges. An answer that could not be persisted keeps the existing unsaved warning.

Loading uses the shared Skeleton. Failures display fixed safe copy and a keyboard-accessible Try
again button. A stalled request aborts after 15 seconds and offers retry. Reading and retrying
history never calls the model or reserves a paid question attempt.

## Requirements and scope

| Rule      | Implementation and verification                                                                                          |
| --------- | ------------------------------------------------------------------------------------------------------------------------ |
| S3-BR-010 | Owner-checked endpoint and existing target-filtered/RLS service; validated target envelope; account/target UI keys.      |
| S3-BR-011 | History is fetched on opening, reload, and Activity restoration; ordered exchange tests and production browser coverage. |
| S3-BR-013 | Replacement on switching, aborted/stale request protection, account-switch tests, and active-target citation resolution. |

The implementation reuses S3-006 from `main`, merged locally as `6c77a18`. Its merge conflicts in
the target route, workspace, and auth fixture retained incoming deletion behavior alongside rename
behavior. No Supabase migration, configuration, schema, policy, or production data was changed by
S3-007. Existing untracked `supabase/.temp/` content was left untouched. No dependencies were added.

## Functionality and security review

Review covered the loader, component lifecycle, answer integration, history route/service, RLS
migration from S3-006, supporting-evidence renderer, merge resolutions, and regression fixtures.

| Area                                   | Finding and disposition                                                                                                                                                                                                                                              |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authentication and ownership           | GET verifies the session and target ownership before reading history, and uses the cookie-scoped client. Foreign/missing targets return 404. Existing route tests cover anonymous and User B denials; the browser test also denies an actual foreign fixture target. |
| Cross-analysis and cross-account state | Keyed form state plus Activity cleanup discard previous history and abort requests. Tests resolve an aborted request late and switch both target and account.                                                                                                        |
| Order and completeness                 | Preserve the server's timestamp/ID ordering without reducing timestamp precision in JavaScript. Existing service tests verify both order clauses and the 200-exchange bound, matching S3-006's storage cap.                                                          |
| Response validation                    | Reject a mismatched target, duplicate exchange IDs, invalid outcomes, invalid timestamps, oversized lists, and malformed citations.                                                                                                                                  |
| Evidence isolation                     | Reuse the citation renderer with only the current target's reviews. Missing/removed or foreign evidence displays unavailable; UUIDs become numbered citation labels.                                                                                                 |
| Injection and diagnostics              | Questions and answers render as React text. No HTML insertion or arbitrary server error messages. Script-shaped questions and foreign review text are tested.                                                                                                        |
| Caching and credentials                | Same-origin requests use no-store; endpoint responses remain private/no-store. No browser persistence, client owner ID, service-role key, or model request is introduced.                                                                                            |
| Loading and recovery                   | Review found no request deadline initially. Fixed with a tested 15-second abort and retry, including an ignored late response.                                                                                                                                       |
| Latest response                        | Saved exchange IDs prevent duplicate rendering. Earlier saved exchanges remain available after another answer.                                                                                                                                                       |
| Accessibility and responsive layout    | Shared controls/tokens, skeleton status, alert errors, headings, native ordered lists, numbered evidence, and wrapping text. Production browser test verifies 375px width; its mobile screenshot was visually inspected.                                             |
| Merge integration                      | Changes relative to fetched main remain confined to Q&A restoration, tests, and documentation. No Supabase files differ from main.                                                                                                                                   |

No unresolved functionality or security findings remain in the new implementation after review.
The inherited S3-006 database tests require PostgreSQL tools, which are unavailable locally; no SQL
was changed here. A teammate must still review the PR before merge under the repository standards.

## Validation

- Full Jest suite: **125 suites passed; 2,340 tests passed** (203.809 seconds).
- Focused history/UI/API/service coverage run: **9 suites passed; 151 tests passed**.
- Final workspace fixture regression: **37 tests passed** without the new history act warnings.
- Changed-code coverage gate against `origin/main`: **99.52% (209/210 lines)**; all four changed
  runtime files met the gate. Coverage was collected from the focused history regression suites.
- Final production Playwright test: **1 passed** (8.2 seconds), against the local auth/database
  fixture using a fixture-configured production build. No live provider or shared database used.
- `npm run build`, `npm run typecheck`, `npm run lint`, and `git diff --check`: passed.
- Formatting: repository check passed with `!supabase/.temp/**` excluded. The ordinary
  `npm run format:check` flags the pre-existing untracked `supabase/.temp/linked-project.json`;
  that file was intentionally not modified.
- Database tests: not run because PostgreSQL/bash tools are unavailable; S3-007 changes no SQL.

The full suite emits existing ThemeToggle act warnings and expected auth/ingestion failure logs.
Workspace tests now isolate the unrelated history component; dedicated restoration tests exercise
the real parent and history UI. Initial sandboxed browser runs required interruption during server
shutdown; the approved final production run exited normally. Full coverage runs were interrupted
while diagnosing buffered output; the completed full Jest run and focused coverage gate above are
the validation evidence, rather than a claim that a full-suite coverage run completed.

## Connected environment follow-up

After the user reported the history-unavailable alert, a read-only, zero-row request using the
configured public Supabase client returned HTTP 404 / `PGRST205`: the `review_qa_exchanges` table
is unavailable in that database's REST schema. The S3-006 code was merged from main, but its
database prerequisite is not available in the connected environment. The existing migration is
`supabase/migrations/20261128120000_persist_review_qa_history.sql`. No migration or shared database
change was made during diagnosis. Applying that existing migration requires user authorization;
it does not require creating another migration file. Fixture-based validation above remains valid
but does not establish that the connected database has deployed S3-006.

## S3-008 integration contract

History renders in `src/components/reviews/QaHistory.tsx`, mounted by
`src/components/reviews/ReviewQuestions.tsx`. A separate action component can be supplied through
the optional `historyActions` prop; it appears beside the history heading. Once S3-008's button
exists, a client component can mount it with:

```tsx
<ReviewQuestions {...workspaceProps} historyActions={ClearHistoryButton} />
```

`ClearHistoryButton` above is an illustrative name for the teammate's component, not an import or
implementation added by S3-007. It receives the exported `HistoryActionControls` contract:

- `targetId`: the active analysis for its DELETE request.
- `disabled`: true while an answer is pending; honor this to avoid a clear/generation race.
- `onCleared`: call only after DELETE succeeds. Never call on failure or cancellation.

The callback immediately removes saved exchanges and the current answer, preserves the question
draft, aborts pre-clear loads, and verifies with a fresh unchanged GET. Its pending-request guard
also protects against stale callbacks. A previous target's callback cannot clear the new target.

Keep the component prop inside a client component: do not pass a component/function from the
server workspace across the client boundary. Alternatively, wire the separate button directly
into `QaHistory.actions` inside `QuestionForm`, using `handleHistoryCleared` and `pending` there.

S3-007 adds no clear button, DELETE endpoint, Supabase file, or database write. The user will push
the branch. Four new regression tests cover clear success, late GETs, pending answers, and old
target callbacks; final follow-up checks are recorded below.

Final S3-008 coordination validation: **9 suites / 155 tests passed**, changed-code coverage
**99.60% (251/252 lines)**, production build including TypeScript, full lint, scoped formatting,
and diff checks passed. The earlier 125-suite/2,340-test run and production browser run predate
this integration slot; they were not repeated. The new callback and its race protections were
reviewed against active-target and account boundaries. No unresolved findings remain in this
follow-up. The connected database prerequisite described above remains unapplied.

## CI formatting follow-up

GitHub Actions run `46220940100` for commit `46e28a9` failed at Check formatting; all later checks
in that job were skipped. Its separate Database tests job passed. Local reproduction identified
`supabase/.temp/linked-project.json`. Nine generated Supabase CLI files that were originally
untracked had been included in the author's commit.

The fix adds `/supabase/.temp/` to `.gitignore` and removes those generated files from Git's index
with `git rm --cached`. All local copies are preserved; no migration, policy, schema, linkage file
contents, or shared database is changed. Ignoring generated linkage metadata also prevents it from
creating conflicts with other branches. Standard `npm run format:check` passes without a custom
exclusion. The author must commit/push this follow-up for a new CI run; teammate approval is still
required separately. No push was performed by Codex.

## Artifacts

- AI conversation and execution record: `ai-transcripts/2026-11-28_melissa_S3-007_codex.md`.
- PR description: `docs/pr-s3-007.md`.
- Production browser test: `tests/e2e/auth/qa-history.spec.ts`.
- Browser screenshot (generated, ignored): `test-results/s3-007-history-mobile.png`.
