# Increase the ingestion review limit to 50 — OpenAI Codex

Date: 2026-12-01. Branch: `fix/increase-review-limit-to-50`. Base: `30ad3b4`.

## User request

Increase the maximum number of reviews collected per ingestion from 30 to 50.

Requirements:

- Set `MAX_INGESTED_REVIEWS` to 50 in `src/services/ingestion/ingestion-limits.ts`.
- Set Outscraper's `reviewsLimit` from `String(MAX_INGESTED_REVIEWS)`.
- Add a forward Supabase migration updating the latest `finish_ingestion_attempt` function's count
  check from 30 to 50. Check the migration ledger and coordinate the version with the team to avoid
  Feature G conflicts. Do not modify historical migrations.
- Preserve the 2 MiB result limit, field limits, authentication, ownership, grants, deduplication,
  billing controls and transaction behavior. Do not change daily ingestion attempt limits or Q&A
  quotas.
- Update application tests, database tests and documentation. Verify 50 accepted and 51 rejected
  without partial insertion, for both initial ingestion and reingestion. Preserve review data,
  refresh behavior, exports and Q&A.
- Do not modify Feature G files, dependencies or package manifests. Do not run `npm audit fix`.
- Record the complete AI transcript. Run migration validation, formatting, lint, typecheck, Jest,
  changed-code coverage, isolated database tests, production build and authenticated Playwright.
- Do not make paid Outscraper calls or apply migrations to remote Supabase. Do not stage, commit,
  push or merge.

## Assistant progress

I’ll read the repository instructions and engineering standards first, then inspect the migration
ledger and recent migrations before choosing a new version. I’ll preserve historical migrations and
keep this scoped to the application limit, forward migration, tests, docs, and transcript.

The checked-out branch is `fix/increase-review-limit-to-50` at the requested base `30ad3b4`. The
migration ledger ends at `20261201120000_require_qa_history_generation.sql`. No Feature G migration
branch or open migration-related PR was found in the local refs, active workspace sessions, or
GitHub branch/PR searches. The next version selected is `20261201130000`.

The database completion limit is in the latest `finish_ingestion_attempt` definition in the
duplicate-review migration. The forward migration preserves its security-definer settings,
validation, grants and merge/transaction logic, changing only the count bound and explanatory
comment. Database tests are added for 50/51 boundaries on both initial completion and reingestion.

## Implementation record

- Application max is now 50, and Outscraper's request parameter is derived from that constant.
- Added `supabase/migrations/20261201130000_raise_ingestion_review_limit_to_50.sql`; no historical
  migration was edited. The SQL still enforces 2 MiB, metadata, identity and review field limits,
  and keeps service-role-only execution.
- Added `tests/db/ingestion-review-limit-50.test.sql`: an initial 51-row completion and a refresh
  51-row completion are rejected without insertion; retrying each attempt with 50 rows succeeds.
- Updated unit, refresh regression and known-good-data tests to use the new 50/51 boundary. Existing
  30-row data examples remain where they intentionally test a valid smaller batch.
- Updated current service, API, and ingestion/reingestion documentation. Older migration comments
  and historical review/PR snapshots remain unchanged.
- No paid provider calls, remote migration, dependency changes or package manifest changes.

## Validation record

Validation was run locally on 2026-12-01. Results:

- `npm run check:migrations`: passed; migration filenames and timestamp versions were valid and
  unique according to the migration checker.
- `npm run format:check`: passed after Prettier formatted
  `tests/unit/services/ingestion/ingestion-limits.test.ts`.
- `npm run lint`: passed.
- The initial `npm run typecheck` in the chained run completed and proceeded to Jest. A direct
  repeat after clearing the generated `.next` cache failed because the local `node_modules/@types`
  tree contains empty duplicate directories named with a ` 2` suffix (for example, `node 2` and
  `aria-query 2`). These unrelated duplicate artifacts were left untouched.
- `npm test`: passed; 146 suites and 2,772 tests passed.
- `npm run coverage:changed`: did not complete; the Jest coverage process remained idle for several
  minutes and was interrupted so the remaining validation could proceed. Running
  `npm run coverage:changed:check` against the available report failed because changed-code entries
  were missing for unrelated duplicate source files with a ` 2` suffix. No duplicate files were
  edited or removed.
- `npm run test:db`: blocked before database assertions because the local migration directory
  contains duplicate versions from unrelated ` 2.sql` copies of historical migrations. Those
  copies were not edited or removed; no remote database was contacted and no migration was applied.
- `npm run build`: Turbopack compiled successfully after the generated `.next` cache was cleared,
  then failed its TypeScript phase on the same empty `node_modules/@types/* 2` directories. A direct
  `npm run typecheck` repeat confirmed the environment issue.
- `npm run test:e2e:auth`: failed to start because Playwright's configured web server did not become
  ready within its existing 120-second limit. No timeout was increased. The earlier chained run
  also entered the authenticated Playwright command after build, but its output was not available to
  verify a pass.

No dependencies or package manifests were changed. No paid Outscraper calls, remote migrations,
staging, commits, pushes or merges were performed. The remaining checks require a clean local
dependency/migration tree with the unrelated duplicate ` 2` artifacts resolved by their owner.

## Clean worktree validation follow-up

To isolate validation from the unrelated duplicate files in the original checkout, a detached
temporary worktree was created at `/tmp/cs490-review-limit-50-validation` from base
`30ad3b4cbd0c830b2c8841962039311188feaf70`. Only the intended review-limit changes were transferred;
no `node_modules`, `.next`, coverage output, duplicate files, secrets, or production environment
configuration were copied. `npm ci` completed from the lockfile. npm reported two dependency audit
findings (one high and one critical); no audit fix was run.

Results in that clean worktree:

- Migration validation, Prettier, ESLint, and TypeScript typechecking passed.
- `npm run coverage:changed` passed: 146 suites and 2,772 tests passed; changed-line coverage was
  100.00% (2/2), above the 80% threshold. Overall suite coverage was 97.26% statements and lines,
  94.79% branches, and 96.70% functions.
- The first isolated database run exposed that the new test attempted to read `reviews` while acting
  as `service_role`, which correctly lacks that privilege. The test was corrected to do review-row
  assertions after `RESET ROLE`, leaving RPC calls under `service_role`. The suite then exposed an
  existing security-budget assertion still using 31 as its over-limit fixture; it was updated to 51.
- The initial-ingestion regression explicitly checks for zero review rows immediately after the
  rejected 51-row completion, before the accepted 50-row retry.
- After those test-only corrections, `npm run test:db` passed in its throwaway local PostgreSQL
  database. The new test verified exactly 50 accepted and 51 rejected for initial ingestion and
  reingestion; rejected results left no partial review insertion, and successful retries saved all
  50 rows. All existing isolated database regressions also passed.
- `npm run build` passed, including TypeScript and static generation.
- `npm run test:e2e:auth` completed with 56 passed and 8 failed. The S3-019-adjacent rename and CSV/
  Markdown export checks passed. The failures were in `save-as-analysis.spec.ts`,
  `saved-analyses.spec.ts`, `stale-review-context.spec.ts`, `studio-theme.spec.ts`,
  `target-context-switching.spec.ts`, and three tests in `target-workspace.spec.ts`; no E2E
  assertions were changed.
- A read-only comparison of the new migration to the latest existing
  `finish_ingestion_attempt` definition passed after normalizing only the review count (`30` to
  `50`) and its explanatory comment. The rest of the function and its `REVOKE`/`GRANT` statements
  match exactly.

The two database-test corrections were transferred back to the original feature worktree. The
unrelated ` 2` files remain untouched. No remote migration, paid provider call, staging, commit,
push, or merge occurred.

## Authenticated Playwright failure investigation

The first complete authenticated run in the clean implementation worktree reported 56 passed and
8 failed. The failed run's `error-context.md` files were inspected. The failures were:

| Test | Initial failure evidence |
| --- | --- |
| `save-as-analysis.spec.ts` — saves an independent copy, opens it with the same data, and leaves the original unchanged | Expected the level-1 `Weekend shortlist` heading to become visible; it was not found within the existing 5-second assertion timeout. |
| `saved-analyses.spec.ts` — saves a chosen name independently of its source, restores it after login, and opens the same dataset | Expected URL `http://127.0.0.1:3100/analysis-targets`; actual URL remained `/login?next=%2Fanalysis-targets` after the existing 5-second URL assertion timeout. |
| `stale-review-context.spec.ts` — ignores delayed A response 200 across A -> B -> A | Expected heading `A coffee shop`; no heading was found. The captured page state showed `Loading your targets…` and an alert labelled `My Targets`. |
| `studio-theme.spec.ts` — ignores a poisoned stored theme and renders answer markup as text | A `locator.fill` action timed out at the test's existing 30-second limit while filling the question textbox. |
| `target-context-switching.spec.ts` — pending A response cannot populate B after client navigation | The test timed out at 30 seconds. Its login helper expected `A bakery` but got `ReviewLens AI` as the level-1 heading after sign-in. |
| `target-workspace.spec.ts` — shows provider-resolved URL identity without claiming an independent match | Test cleanup's request to disable the URL-completion fixture failed with `apiRequestContext.get: read ECONNRESET`. The visible page snapshot contained the expected coffee-shop workspace and provider-resolved identity. |
| `target-workspace.spec.ts` — restores partial results after reload and distinguishes failed ingestion with saved reviews | Expected `Partially ingested` in the Review summary; it was absent and the captured summary instead showed `Ingested`. |
| `target-workspace.spec.ts` — denies direct cross-user, missing and malformed targets without exposing data | Playwright reported `Test timeout of 30000ms exceeded while setting up "page"`. |

The initial failure artifacts contained the error contexts and page snapshots. The configured reporter
did not emit a `trace.zip` for these failures; the `test-results` directory contained no failure
screenshots for these eight cases. Existing named PNGs were screenshots explicitly emitted by other
passing scenarios, not artifacts for these failures. The screenshots, contexts, and traces were
checked before rerunning the suite.

For comparison, a clean detached baseline worktree was created at
`/private/tmp/cs490-review-limit-50-baseline`, at exact commit
`30ad3b4cbd0c830b2c8841962039311188feaf70`, with no review-limit implementation changes. Its
dependencies were installed with `npm ci`; both worktrees used Node `v24.18.0`, npm `11.16.0`,
Playwright `1.64.1`, the repository's `playwright.auth.config.ts` (one worker, Desktop Chrome,
local auth-provider fixture, and local Next server), and the same locked dependency/browser setup.
The baseline command selected the eight reported cases; the source location for the parameterized
stale-response case also selected its adjacent 401 variant, so Playwright ran 9 tests total. All
9 passed in 40.8 seconds. Thus every reported failure scenario passed on the unchanged base.
An exact-count rerun split the selection because Playwright's `--grep` applies to every supplied
file: the seven non-parameterized cases passed together (7/7 in 24.4 seconds), and the exact
`ignores delayed A response 200 across A -> B -> A` case passed separately (1/1 in 6.8 seconds).
This confirms 8/8 reported cases pass on baseline; the extra 401 case in the first run also passed.

Each of the eight previously failed cases was then run alone on the implementation worktree, with a
new Playwright process and the same local fixtures/configuration. Each passed (8/8): save-as-analysis
11.2s, saved-analyses 6.8s, stale-review-context 200 case 4.7s, studio-theme 2.7s,
target-context-switching 4.9s, URL identity 3.3s, partial-results restoration 5.3s, and cross-user
denial 4.0s. This found no shared fixture contamination and did not reproduce any of the failures.

Finally, the complete authenticated implementation suite was rerun without code or test changes:
`npm run test:e2e:auth` passed all 64 tests in 2.8 minutes. The earlier failures are therefore
classified as intermittent full-suite/local development-server or fixture instability. They are
not attributable to the review-limit change: all selected baseline scenarios passed, all eight
passed individually on the implementation, and the complete implementation suite passed. No
production code, tests, dependencies, fixture settings, or assertions were changed during this
investigation. No corrective code change was needed.

## Shawn review follow-up transcript (2026-12-03)

### User prompt

> Address Shawn's review findings on PR #158 at commit 0a15757e.
>
> Shawn verified that the 50-review ingestion limit works across the provider, application and database. Both CI jobs passed. However, he tested 50 synthetic reviews of 575 characters each using the real Q&A context builder. The first 30 fit within the 32 KiB evidence budget, while all 50 exceed it.
>
> Requirements:
>
> 1. Add a regression integration test that exercises successful ingestion of 50 valid synthetic reviews followed by a Q&A request against the same persisted dataset.
> 2. Use the actual ingestion validation, Q&A context builder and route behavior wherever practical, mocking only external dependencies and persistence infrastructure as needed. Do not mock the context-size rejection itself.
> 3. Verify:
>
> - The 30-review control dataset fits within the existing Q&A budget.
> - All 50 valid reviews are successfully ingested and persisted.
> - The summary reports the complete saved dataset.
> - The Q&A route returns HTTP 413 with REVIEW_CONTEXT_TOO_LARGE.
> - No paid model invocation or generation occurs.
> - No answer is generated from a silently truncated subset.
> - Saved reviews remain intact.
> - Existing review browsing and export behavior remains available.
>
> 4. Improve the UI to clearly explain that the saved review dataset can exceed the supported Q&A context size even when ingestion succeeds. Use the existing UI and error handling patterns. Clearly communicate that the reviews remain saved and available for browsing and export.
> 5. Do not claim that every dataset containing 50 reviews exceeds the Q&A limit. The limit depends on the actual serialized UTF-8 evidence size.
> 6. Preserve all existing Q&A safety limits, including the 32 KiB evidence budget, 100-review context limit and model request/token limits. Do not introduce truncation, sampling or additional paid requests.
> 7. Update relevant documentation and prepare revised PR description text explaining this intended behavior.
> 8. Check the migration ledger and deployment ordering. Verify how the deployment dry run will include 20261201130000_raise_ingestion_review_limit_to_50.sql if G-001's later migration has already been applied. Do not assume older pending migrations are automatically included.
> 9. Do not apply remote migrations, use production credentials or make paid provider calls.
> 10. Keep these changes separate from Feature G. Do not modify peer-owned files without coordination, dependency manifests, historical migrations or unrelated duplicate files.
> Use a clean worktree for validation because the original repository contains unrelated duplicate files.
>
> Run formatting, lint, typecheck, full Jest, changed-code coverage, migration validation, isolated database tests, production build and authenticated Playwright.
>
> Append the complete available AI transcript and actual validation results.
>
> Do not stage, commit, push or merge.

### Assistant messages (commentary)

> I’ll first locate commit `0a15757e`, check its branch and migration history, and inspect the current repository state without touching the existing Feature G changes. Then I’ll create a separate clean worktree for PR #158, implement the integration coverage and UI/docs changes there, and validate only in that worktree. I won’t use production credentials, remote migrations, or paid providers.

> The target commit is on `origin/fix/increase-review-limit-to-50`; the open checkout is on a different Feature G branch. I’m setting up the requested clean worktree at the target commit now, then I’ll trace the actual ingestion and Q&A paths plus the migration ledger before editing.

> The Q&A path already fails closed against the persisted dataset: `buildReviewDatasetContext` enforces both 100 reviews and the 32 KiB UTF-8 evidence ceiling, and the route maps that rejection to HTTP 413 before quota reservation/model invocation. I’m now examining the existing integrated ingestion fixtures and UI error surface so the regression proves that complete persisted reviews survive and remain usable.

> The clean worktree dependencies are installed from the existing lockfile with Node 24; npm’s script allowlist left an unapproved `@parcel/watcher` install hook unrun, and no package files changed. I’ve also confirmed the migration checker sees `20261201130000` after the repository’s `20261201120000` history, while existing deployment notes show `--include-all` is required for unapplied older versions.

> The first worktree landed under `/private/tmp`, which the workspace sandbox permits for reads but not edits. No files were changed there. I’m relocating the clean worktree into the explicitly writable temporary root so the implementation and validation stay isolated and editable.

> The main integration test now uses the real ingestion lifecycle (normalization, deduplication, and result-size validation) and the real persisted-review Q&A route, while the test adapter supplies deterministic persistence and provider results. It also calls the real browse and Markdown export routes after the Q&A refusal. The first focused Jest process is taking longer than expected in this environment, so I’m checking its output before changing anything.

> The focused Jest run exhausted Node’s default 2 GiB heap before reporting a test result. I reran only the new integration case with an 8 GiB heap to distinguish environment pressure from a test failure; that diagnostic process is still running, so I’m waiting for its outcome before deciding whether the test itself needs adjustment.

> The local `origin/main` ref contains the later `20261202000000_create_review_responses.sql` migration after this PR’s `20261201130000` migration. I can’t confirm the live remote history without running a remote migration-list command, which I’m avoiding under the no-production-access constraint. The deployment note will therefore give the safe check-and-dry-run procedure and state explicitly that a normal push may reject the earlier pending version unless `--include-all` is used and reviewed.

> The full noncoverage Jest run passed: 146 suites and 2,773 tests. Full coverage has been running much longer than the normal suite, similar to the earlier default-heap behavior, and has not emitted results yet. I’m letting the requested coverage run finish once before deciding whether to retry with an explicit heap limit.

> The full coverage run has now completed successfully: 146 suites / 2,773 tests, overall 97.26% statements and lines, and the changed-line gate reports 100% (7/7 production lines). The isolated database suite also passed against a uniquely named local throwaway database, and the production build passed. I’m starting the authenticated browser suite with the repository config that uses a local fixture, dummy Supabase key, and explicitly disables Q&A and ingestion.

### Work log, corrections, and actual tool results

- The first worktree path under `/private/tmp` could be created but was not writable by the edit tool. A second path under the temporary directory was also outside the configured writable root. Both clean worktrees contained no edits; the worktree was recreated under the configured `vscode-agent-codex-sandbox-0fYnnz` writable root at the same commit and branch.
- Dependency installation used the existing lockfile (`npm ci --no-audit --no-fund` through the available Node 24 runtime): 758 packages installed. npm reported deprecated package notices and that the `@parcel/watcher` install script was not allowlisted; the hook was not run. No dependency manifest or lockfile changed.
- The first focused integration run reached an out-of-memory failure because the test fake did not implement PostgREST's `offset` query parameter. The browse and export route pagination loop was consequently unbounded in the fake. The fake now applies `offset` and returns the corresponding content range; the same test then completed.
- The first successful integration run exposed an incorrect assertion: the analysis Markdown export intentionally includes the dataset summary, not raw review rows. The regression now checks all review bodies through the actual CSV review export route and checks the Markdown export's current-dataset count. Both routes operate on the same persisted rows.
- Focused Jest: 3 suites passed, 84 tests passed. The isolated new regression also passed when selected alone (1 passed; 15 other tests in its suite skipped by the name filter).
- `npm run format:check`, `npm run check:migrations`, `npm run lint`, `npm run typecheck`, and `npm run build` passed.
- Full `npm test`: 146 suites passed, 2,773 tests passed.
- `npm run coverage:changed`: 146 suites passed, 2,773 tests passed; overall statements/lines 97.26%, branches 94.80%, functions 96.70%; changed-line coverage 100.00% (7/7). The changed-branch report was 0/0 because no source branch outcomes were changed.
- `npm run test:db` first failed before creating its temporary database because the local PostgreSQL server has no `postgres` role. Retrying with the workstation-local `bansipatel` PostgreSQL role created a unique throwaway database, applied the migrations locally, ran every SQL and two-session regression, and dropped the database on completion. The retry passed. No remote connection was used.
- `npm run test:e2e:auth` passed 64/64 tests using the configured local auth fixture. The fixture and app use `127.0.0.1`, the configuration supplies a dummy publishable key, and both Q&A and ingestion are disabled.
- The local branch ref confirms `origin/main` has later migration `20261202000000_create_review_responses.sql` after `20261201130000_raise_ingestion_review_limit_to_50.sql`. The current Supabase CLI reference says `--include-all` includes local migrations absent from remote history; `--dry-run` prints the plan without applying migrations. No remote migration list or dry run was run, because no production or remote database was accessed. Documentation instructs an operator to inspect the remote ledger and review `supabase db push --remote --dry-run --include-all` output before any authorized application.
- No credential/environment file was opened. No production credentials or real private review data were used. The Q&A test's API key/model values are synthetic test literals; a mocked global fetch prevents external calls, and the test asserts that the fetch spy is never called.
- No production model call, ingestion provider call, remote migration, staging, commit, push, or merge was performed.

### Assistant final response

Implemented the follow-up in the clean worktree at `0a15757e755a181dbca2630756ae5f31c57e6cc1`.

The regression sends 50 synthetic 575-character reviews through the real ingestion reconciliation, normalization, deduplication, and result-limit validation, then persists them in the test adapter. The real 30-review context builder control fits the 32 KiB budget. The real Q&A route rejects the complete 50-review dataset with HTTP 413 `REVIEW_CONTEXT_TOO_LARGE`; the response contains no answer, no quota/model request runs, and the 50 rows remain available through the review route and CSV export. Markdown export reports the complete saved count. No Q&A limit or provider behavior changed.

The Q&A panel and error message now explain that a successfully collected dataset can exceed the context limit based on its serialized evidence size, and that the reviews remain saved for browsing and export. Added the deployment note and revised PR description in `docs/pr-158-description.md`.

Validation: 146 Jest suites / 2,773 tests passed; changed-line coverage is 100% (7/7), with 97.26% overall line coverage. Formatting, migration validation, lint, typecheck, production build, isolated database tests, and all 64 authenticated Playwright tests passed.

The local `origin/main` migration history contains later S3-G-001 migration `20261202000000_create_review_responses.sql`. If it is recorded remotely while `20261201130000_raise_ingestion_review_limit_to_50.sql` is not, deployment should inspect `supabase migration list --remote`, review `supabase db push --remote --dry-run --include-all`, and only then apply with `supabase db push --remote --include-all`. I did not query the hosted ledger or run a remote dry run, so that live status remains unverified.

The worktree is on `fix/pr158-qna-context-budget`; no files were staged, and no commit, push, PR creation, or merge was performed.
