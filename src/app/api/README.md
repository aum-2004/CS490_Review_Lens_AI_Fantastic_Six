# `src/app/api` — Backend Route Handlers

Everything under this folder runs on the server. Each `route.ts` file becomes an HTTP endpoint;
for example `src/app/api/health/route.ts` serves `GET /api/health`.

Route Handlers stay thin (see `docs/engineering-standards.md`, sections 3 and 7):

1. Validate the request.
2. Authenticate the user from the verified Supabase session — never from a client-supplied ID.
3. Authorize access to the requested resource.
4. Call a service in `src/services/`.
5. Return the shared response shape: `{ "success": true, "data": ... }` or
   `{ "success": false, "error": { "code": ..., "message": ... } }`.

Current endpoints:

| Method | Path                                                 | Purpose                                                                                                   | Added by       |
| ------ | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | -------------- |
| GET    | `/api/health`                                        | Confirms the server is running. No auth, no database.                                                     | S1-005         |
| GET    | `/api/auth/session`                                  | Returns verified identity; rejects missing/invalid sessions.                                              | S1-009/010     |
| POST   | `/api/analysis-targets`                              | Creates a target owned by the verified session user.                                                      | S1-011         |
| GET    | `/api/analysis-targets`                              | Lists up to 200 owned targets with authoritative ingestion status.                                        | S1-017/023     |
| GET    | `/api/analysis-targets/[targetId]/reviews`           | Lists the reviews of a target the user owns.                                                              | S1-013         |
| GET    | `/api/analysis-targets/[targetId]/reviews/export`    | Downloads the complete persisted review dataset for an owned target as CSV.                               | S3-017         |
| GET    | `/api/analysis-targets/[targetId]/export`            | Downloads the owned analysis as Markdown (see `docs/s3-018-markdown-export.md`).                          | S3-018         |
| POST   | `/api/analysis-targets/[targetId]/reviews`           | Saves 1–100 reviews under a target the user owns.                                                         | S1-013         |
| POST   | `/api/analysis-targets/[targetId]/ingestion`         | Starts asynchronous ingestion for an owned target using its stored Place ID or validated Google Maps URL. | S1-019         |
| GET    | `/api/analysis-targets/[targetId]/ingestion`         | Reads the owned target's durable ingestion status without provider calls.                                 | S1-023         |
| POST   | `/api/analysis-targets/[targetId]/ingestion/refresh` | Reconciles the stored owner/target/job binding and atomically saves verified results.                     | S1-023         |
| POST   | `/api/ingestion/provider-callback/[attemptId]`       | Recovers a binding after verifying provider-body and per-attempt signatures; no review persistence.       | S1-023         |
| POST   | `/api/analysis-targets/[targetId]/questions`         | Answers a question from the owned target's reviews and saves the exchange to its Q&A history.             | S2-011, S3-006 |
| GET    | `/api/analysis-targets/[targetId]/questions`         | Lists the owned target's saved Q&A history, oldest first (see `docs/s3-006-persist-qa-history.md`).       | S3-006         |
| DELETE | `/api/analysis-targets/[targetId]/questions`         | Clears only the owned target's Q&A history (see `docs/s3-008-clear-qa-history.md`).                       | S3-008         |
| GET    | `/api/analysis-targets/[targetId]/review-responses`  | Lists the owned target's review responses, 100 per page with a cursor (`docs/s3-g-003-response-api.md`).  | S3-G-003       |
| POST   | `/api/analysis-targets/[targetId]/review-responses`  | Creates the draft response for one review of the owned target; 409 if it already has one.                 | S3-G-003       |
| PATCH  | `.../review-responses/[responseId]`                  | Changes exactly the text (back to draft) or the status of one response of the owned target.               | S3-G-003       |
| DELETE | `.../review-responses/[responseId]`                  | Deletes one response of the owned target; the review is kept.                                             | S3-G-003       |
| POST   | `/api/analysis-targets/[targetId]/save-as`           | Copies an owned analysis, its reviews and its ingestion summary into a new analysis with a new name.      | S3-003         |

`POST /api/analysis-targets/[targetId]/ingestion` is disabled by default. It returns HTTP `503`
with error code `INGESTION_DISABLED` unless the server-side `INGESTION_ENABLED` environment
variable is exactly `"true"`. The integrated S1-023 lifecycle reserves before calling
S1-019's submission service, registers recovery, and saves the job binding before
returning its public status summary. Storage approval and recovery configuration
are separately required; all live gates remain off by default.

The refresh POST also returns `503 INGESTION_DISABLED` when the flag is off, before
database/provider work. Read-only status GET remains available. New starts are
limited in the database to five reservations per owner per rolling 24 hours
(`429 INGESTION_START_LIMIT`); rejected/uncertain reservations still count.
Provider results have a streamed 2 MiB limit and completion accepts at most 30
reviews with bounded fields/metadata, independently checked by the completion RPC.
`503 INGESTION_RESULT_LIMIT` retains an accepted job/hold without partial insertion.

Review Q&A uses a separate account-wide rolling quota of 30 durable attempts per
24 hours across all targets. Failed answer-service attempts remain charged. Deploy
`20261125000000_increase_review_question_quota.sql` with the compatible application
release as described in `docs/s3-qa-quota-30.md`.
Browser users cannot directly DELETE `analysis_targets` through the Data API.
S3-005 adds `DELETE /api/analysis-targets/[targetId]`: it verifies the session and target
ownership, ignores body/query identity claims, and calls the authenticated
`delete_owned_analysis(p_target_id)` RPC, which independently checks `auth.uid()` inside
the deletion. Success returns `{ success: true, data: { deleted: true } }`; missing,
foreign and malformed IDs return the same `404 TARGET_NOT_FOUND`. Responses are private/no-store.
Reviews cascade with their analysis; ingestion audits are detached and retained, and both
ingestion and Q&A usage reservations remain charged. The reviewed migration must be applied
before the delete UI is exposed; see `docs/s3-005-delete-owned-analysis.md` for deployment,
retention and rollback requirements. The existing PATCH rename handler remains available.
S3-003 adds `POST /api/analysis-targets/[targetId]/save-as` with `{ "name": "..." }` (JSON,
at most 4 KB, same name rules as rename). It checks ownership, then calls the authenticated
`save_analysis_as(p_source_target_id, p_name)` RPC, which checks `auth.uid()` again, copies the
reviews (new IDs) and the last successful ingestion summary, and never writes the source. Success
returns `201` with the new analysis; missing, foreign and malformed IDs return `404
TARGET_NOT_FOUND`; an owner with 200 analyses gets `409 ANALYSIS_LIMIT` (this cap applies to Save As only). Q&A history is not
copied. See `docs/s3-003-save-as.md`.

`GET .../reviews/export` authenticates and checks target ownership, then uses the authorized review
service and session-scoped review store to read every saved review page before building a CSV
attachment named from the persisted analysis name (for example,
`blue-bottle-mint-plaza-reviews.csv`). The Markdown route uses the same safe filename generator and
the `-analysis.md` suffix. Both filenames reflect a later analysis rename. Any failed page returns the standard safe JSON error response; the endpoint never
streams a partial export. The CSV contains rating, review text, source date, reviewer name, source
review ID, and source URL. Missing optional values are blank, all cells use CSV quoting, and
potential formula markers (ASCII `=`, `+`, `-`, `@` and full-width `＝`, `＋`, `－`, `＠`) receive an
apostrophe prefix even after leading whitespace, tabs, control characters, or invisible Unicode
formatting characters. The apostrophe is added to exported cell text only; this export-time mitigation does not modify persisted values and does not
guarantee universal spreadsheet safety: programs and locales interpret CSV differently, and some
applications may alter escaping when CSV files are saved and reopened. Export is read-only and
includes the target's full persisted dataset independently of in-memory UI filters.

### Target child routes (S1-013)

Every route under `/api/analysis-targets/[targetId]/` runs `requireApiUser()`, then
`getOwnedTargetOrThrow()` from `@/services/analysis-targets/target-ownership`, **before** reading
the body or doing any child work. A missing, foreign, or malformed target id always gets the same
`404 TARGET_NOT_FOUND`, so a response never reveals that another user's target exists. Any
`ownerId`, `userId`, or target id in the body or query is ignored.

**`POST .../reviews` is not the ingestion path.** It saves reviews the signed-in user submits for
their own target. Ingestion goes through `POST .../ingestion` (S1-019/S1-020). Provider review
content, such as Outscraper results, must not be saved through this route until the provider's
storage terms are confirmed (see the integration gate in `src/services/README.md`).

`POST .../reviews` limits each request before the normalizer or the store runs. Any breach returns
`400 INVALID_REVIEW_INPUT`. The limits are named constants in `reviews/review-input.ts`:

| Limit               | Value                                                   |
| ------------------- | ------------------------------------------------------- |
| Request body        | 2 MiB, read as a stream (Content-Length is not trusted) |
| Reviews per request | 1–100                                                   |
| `text`              | 10,000 characters                                       |
| `reviewerName`      | 200 characters                                          |
| `sourceReviewId`    | 256 characters                                          |
| `reviewUrl`         | 2,048 characters                                        |
| `reviewDate`        | 64 characters                                           |
| `metadata`          | 16,384 bytes as JSON                                    |

Reviews cannot be updated or deleted: these routes export no `PUT`, `PATCH`, or `DELETE` (Next
answers `405`), and the `reviews` table grants clients no `UPDATE` or `DELETE`. The ingestion route
validates the stored Google Maps source and returns `422 SOURCE_NOT_CONFIGURED` for invalid or
unsupported source information; a nullable Place ID is resolved by the provider job.
Provider-resolved URL identities are retained as provenance, not promoted to configured
Place IDs or described as an independently verified match to the original URL. The
workspace displays that distinction. Provider callbacks ignore any claimed owner,
review data, result URL or success status; they only bind authenticated metadata.

Ingestion summaries omit provider job IDs; authenticated owners may still read
their own stored bindings through RLS-protected table access. Browser-supplied
job IDs never select or authorize a provider lookup. Callback recovery has an
explicit service_role SELECT grant.

Provider callbacks deliberately remain enabled while INGESTION_ENABLED is off so
signed late delivery can recover an existing binding. Both signatures and body
limits remain required; callbacks cannot start jobs, fetch results or save reviews.

A successful target cannot submit another run in Sprint 1. Lookup errors without
definitive provider/identity/no-review failure evidence return retryable feedback
and preserve the accepted job. Bound attempts have a four-hour database deadline;
expired attempts become Failed but remain blocked against new paid submissions
until operator reconciliation. The expiry/release RPCs are not browser-accessible.
Since S3-009, an owner refreshes a collected target through a separate endpoint (below);
`POST .../ingestion` still answers a duplicate start with the earlier successful attempt.

### Refreshing an owned analysis (S3-009)

`POST /api/analysis-targets/[targetId]/ingestion/reingest` starts a new ingestion attempt for an
owned target that already has a successful one. Details: `docs/s3-009-reingest-existing-analysis.md`.

- **Auth and ownership:** `requireApiUser()` (`401 AUTH_REQUIRED`, or `503 AUTH_UNAVAILABLE`), then
  ownership through the RLS session client and again inside `reserve_reingestion_attempt` under
  the target lock. Missing, foreign, and malformed ids get the same `404 TARGET_NOT_FOUND`.
- **Request:** no body or query is read; the owner comes from the session and the target from the
  path.
- **Origin:** `403 FORBIDDEN` for `Sec-Fetch-Site: cross-site` or an `Origin` whose host differs
  from `X-Forwarded-Host` (or `Host`). Clients without `Origin` still need a session and ownership.
- **Gates:** the same `503 INGESTION_DISABLED`, `STORAGE_NOT_APPROVED`, and
  `RECOVERY_NOT_CONFIGURED` as `POST .../ingestion`, before any database work;
  `422 SOURCE_NOT_CONFIGURED` for an invalid stored source.
- **Success:** `{ success: true, data: <ingestion summary> }`, the same summary shape as
  `GET .../ingestion` (no job ids). `202` while the new attempt is processing; `200` with
  `state: "failed"` when the provider rejects the submission immediately (nothing is saved).
- **Errors** (`{ success: false, error: { code, message } }`, fixed messages):
  `409 REINGEST_IN_PROGRESS` (a run is active for this target), `409 REINGEST_BLOCKED` (a billing
  hold awaits reconciliation), `409 REINGEST_UNAVAILABLE` (no successful collection yet),
  `429 INGESTION_START_LIMIT` (daily limit reached), `503 INGESTION_RESULT_LIMIT`,
  `503 JOB_BINDING_PENDING`, and `500 REINGEST_START_FAILED`.
- **Headers:** every response is `Cache-Control: private, no-store`.
- **Limits:** one active run per target. A refresh is a paid start: it counts toward the same five
  reservations per owner per rolling 24 hours, failed and detached attempts included, with no
  refund. Save As copy rows (S3-003) made no provider request and are not counted.
- **Merge-only:** completion goes through `finish_ingestion_attempt` → `merge_target_reviews`
  (S3-011). Reviews missing from a later response stay; no refresh removes or deactivates a review.
- **Failed refreshes (S3-012):** a failure never writes, rewrites, or removes a review, and never
  changes the last successful attempt. The completion is one transaction, so an error part-way
  through the merge rolls back every row (`500 INGESTION_REFRESH_FAILED` from the status
  endpoint; the attempt stays `processing` and the next status check retries). An empty provider
  result is a failed attempt (`NO_REVIEWS`), never an empty success. Failed attempts are recorded
  with `attempt_kind = 'reingest'` and count toward the daily limit. Recording a submission
  failure is retried (never the provider request). Error bodies stay the fixed
  `{ code, message }` shape. Details: `docs/s3-012-preserve-known-good-data.md`.
- **Progress and retry:** progress uses the existing `POST .../ingestion/refresh` and
  `GET .../ingestion`. After a failed refresh, the workspace's "Retry refresh" and the Ingestion
  panel's "Try again" both call this endpoint; a failed first collection still retries through
  `POST .../ingestion`. If the workspace can't tell which kind of run failed (both lookups failed),
  "Try again" stays disabled until a reload classifies it: `POST .../ingestion` is never used as a
  fallback. Both browser callers drop a late response after the user leaves the
  workspace or the account or target changes; that aborts only the browser request, and the
  server-side attempt keeps running (there is no cancel endpoint).

Other target, ingestion, and review endpoints arrive with their respective stories. Every protected
handler must independently use `requireApiUser()` from `@/services/auth/access-control` and return
its failure `response` before invoking services. Proxy refreshes cookies but does not guard APIs.
See [S1-010 integration guidance](../../../docs/s1-010-route-protection.md) for ownership handoff
and private response caching, and [S1-011 ownership rules](../../../docs/s1-011-ownership.md).
