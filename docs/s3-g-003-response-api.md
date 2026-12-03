# S3-G-003: Review response lifecycle API

**Story:** #154 · **Contract:** [`docs/s3-feature-g-business-response-manager.md`](s3-feature-g-business-response-manager.md) (S3-G-000) · **Table:** S3-G-001 (#159, `20261202000000_create_review_responses.sql`)

An owner can list, create, edit, change the status of, and delete their responses to saved reviews.
No migration is added here, and no provider, OpenAI or posting call is made. Responses use no
ingestion or Q&A quota (G-BR-012).

| Method | Path                                                             | Success                                     |
| ------ | ---------------------------------------------------------------- | ------------------------------------------- |
| GET    | `/api/analysis-targets/[targetId]/review-responses[?cursor=...]` | `200 {targetId, responses, nextCursor}`     |
| POST   | `/api/analysis-targets/[targetId]/review-responses`              | `201 {targetId, response}` (always `draft`) |
| PATCH  | `/api/analysis-targets/[targetId]/review-responses/[responseId]` | `200 {targetId, response}` (the stored row) |
| DELETE | `/api/analysis-targets/[targetId]/review-responses/[responseId]` | `200 {targetId, responseId}`                |

Every body is wrapped as `{"success":true,"data":...}` or `{"success":false,"error":{code,message[,fieldErrors]}}`
and sent with `Cache-Control: private, no-store`.

## Examples (for S3-G-004 and S3-G-005)

```http
GET /api/analysis-targets/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/review-responses

200
{"success":true,"data":{"targetId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","responses":[
  {"id":"0e000000-0000-4000-8000-0000000000a1","analysisTargetId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
   "reviewId":"0a000000-0000-4000-8000-000000000001","responseText":"Thank you!","status":"ready_to_post",
   "createdAt":"2026-12-02T10:00:00.000001+00:00","updatedAt":"2026-12-02T10:05:00.12+00:00"}
 ],"nextCursor":null}}
```

`nextCursor` is `null` on the last page. Otherwise send it back unchanged as `?cursor=` for the next
page. Timestamps are the database's own text: the fraction has one to six digits with trailing
zeros dropped, or none at all, and always ends in `+00:00`. Compare them without `Date`.

```http
POST /api/analysis-targets/{targetId}/review-responses
Content-Type: application/json

{"reviewId":"0a000000-0000-4000-8000-000000000002","responseText":"  Thanks for visiting!\n"}

201
{"success":true,"data":{"targetId":"{targetId}","response":{"id":"…","analysisTargetId":"{targetId}",
 "reviewId":"0a000000-0000-4000-8000-000000000002","responseText":"Thanks for visiting!","status":"draft",
 "createdAt":"…","updatedAt":"…"}}}
```

```http
PATCH /api/analysis-targets/{targetId}/review-responses/{responseId}
Content-Type: application/json

{"status":"manually_posted"}      → 200, same text, new status
{"responseText":"New wording"}    → 200, "status":"draft" (a normalized text change resets it)
{"responseText":" New wording "}  → 200, status unchanged (same normalized text)
```

```http
DELETE /api/analysis-targets/{targetId}/review-responses/{responseId}

200 {"success":true,"data":{"targetId":"{targetId}","responseId":"{responseId}"}}
```

## Errors

| Status | `error.code`              | When                                                                                       | S3-G-004 client code      |
| ------ | ------------------------- | ------------------------------------------------------------------------------------------ | ------------------------- |
| 401    | `AUTH_REQUIRED`           | No session (existing auth response; `503 AUTH_UNAVAILABLE` if auth is down)                | `AUTHENTICATION_REQUIRED` |
| 403    | `FORBIDDEN`               | A cross-site browser request (POST, PATCH or DELETE)                                       | `UNEXPECTED_ERROR`        |
| 404    | `TARGET_NOT_FOUND`        | Missing, foreign or malformed analysis id                                                  | `TARGET_NOT_FOUND`        |
| 404    | `REVIEW_NOT_FOUND`        | POST: missing, foreign, malformed, or another analysis's review                            | `REVIEW_NOT_FOUND`        |
| 404    | `RESPONSE_NOT_FOUND`      | PATCH/DELETE: missing, foreign, malformed, or another analysis's response; a second delete | `RESPONSE_NOT_FOUND`      |
| 409    | `RESPONSE_EXISTS`         | POST for a review that already has a response (never an upsert)                            | `RESPONSE_EXISTS`         |
| 400    | `INVALID_CURSOR`          | Any cursor defect, a repeated `cursor` parameter, or another analysis's cursor             | `INVALID_CURSOR`          |
| 400    | `INVALID_REQUEST`         | Not `application/json`, over 64 KiB, invalid UTF-8 or JSON, wrong shape, unknown keys      | `VALIDATION_ERROR`        |
| 400    | `INVALID_RESPONSE_TEXT`   | Text fails G-BR-005; `fieldErrors.responseText`                                            | `VALIDATION_ERROR`        |
| 400    | `INVALID_RESPONSE_STATUS` | Status not `draft`, `ready_to_post` or `manually_posted`; `fieldErrors.status`             | `VALIDATION_ERROR`        |
| 500    | `REVIEW_RESPONSES_FAILED` | Any other failure, including a failed page query (no partial list)                         | `UNEXPECTED_ERROR`        |

Messages are fixed text. They never include SQL, ids, response text or cursor contents. The logs
record only the operation and an error category.

## Order of checks

Every route checks, in order:

1. The session (`requireApiUser`).
2. Mutations only: the browser origin (`browserOriginAllowed`, as for S3-008's DELETE).
3. Target ownership (`getOwnedTargetOrThrow`), using the session-scoped client. Until this passes,
   no response or review is read, and no body or cursor is looked at.
4. Then, depending on the route:
   - **GET:** the cursor.
   - **PATCH and DELETE:** the response id format.
   - **POST and PATCH:** the content type, then the body (streamed and counted against 64 KiB, then
     decoded as strict UTF-8 and parsed as JSON), then the strict shape, then the text or status
     rules.
   - **POST:** the review, looked up by id and target, selecting only `id`.
5. The write.

Once ownership is proven, the routes use the database's own spelling of the target id. A malformed
response or review id never reaches the database.

## Text rules (G-BR-005)

`src/services/review-responses/response-text.ts` applies the contract's five ordered steps:

1. The value is a string.
2. Before trimming, it has no unpaired surrogate, NUL, other disallowed control, or U+007F–U+009F
   character.
3. Only the shared whitespace set is trimmed.
4. The result is 1–4,000 code points, counted with `Array.from`.
5. It is not only whitespace and format invisibles.

The trim uses an explicit list. A test checks every Unicode code point against both the contract's
list and `String.prototype.trim()`.

**Parity with S3-G-001:** `tests/unit/services/review-responses/response-text.test.ts` contains Deep's
31 accepted and 27 rejected `text_vectors`, in the same order and with the same expected results.
It adds 8 server-only rejections: non-strings, NUL, and unpaired or reversed surrogates.

## List pagination

`listReviewResponsePage` in `src/services/review-responses/review-response-store.ts` implements the
contract's keyset rules:

- **Query shapes.** The first page orders the target's rows by `(created_at, id)`. From a position,
  the route uses two structured queries:
  - the same `created_at` with a greater `id`, ordered by `id`;
  - a greater `created_at`, ordered by `created_at, id`.

  Every query starts with `.eq("analysis_target_id", target)` and asks for at most 101 rows. No
  offsets, `.or()`, RPC or service role are used.

- **Short pages never end a branch.** The equal-timestamp branch continues from its own last id
  until a query returns nothing. A non-empty result from the greater-timestamp branch moves the
  position to its last row, and both shapes continue from there. Only an empty greater-timestamp
  result ends the list.
- **Rows are checked as they arrive.** Each row must have the right target, a valid status, stored
  (already normalized) text and a UTC timestamp. Rows must arrive in strictly increasing order and
  belong to the branch that returned them. Otherwise the page fails with a 500 instead of guessing.
  The ordering check also guarantees the loop ends.
- **Size limits.** A page emits at most 100 rows, and its complete `{"success":true,"data":...}`
  serialization is at most 2 MiB, measured in UTF-8 bytes. Under the text rules, 100 rows of the
  heaviest text (4,000 code points of 4-byte or escaped characters) come to about 1.6 MB, so the byte
  limit is a safety net. It is tested with a lower limit, and one byte less drops a row. A page that
  could not emit even one row fails instead of returning an empty page that never advances.
- **Cursors.** `nextCursor` names the last emitted row. It is the canonical base64url of
  `{"v":1,"targetId","createdAt","id"}`, at most 512 characters, and must match a strict re-encoding
  (`response-cursor.ts`).

## Tests

- **Unit, `tests/unit/services/review-responses/`:**
  - text vectors, plus whitespace parity over all 1,112,064 code points;
  - cursor round trips and 30 rejected cursor forms, including leap days, leap seconds, offsets,
    padding, reordered and duplicate keys, and `1.0`.
- **Routes, `tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts`** (90
  tests). The real auth guard, ownership check, validation and store run against an in-memory fake
  with S3-G-001's observable rules. They cover:
  - 1,234 responses with tied timestamps over 13 pages, with the session and ownership checked on
    every page;
  - database caps of 1, 3, 7 and 50 rows per query;
  - deletion of an earlier row, and of the row at the cursor, between pages;
  - malformed, repeated, other-analysis and other-user cursors;
  - a failure on a later query;
  - bad rows and out-of-order rows from the database;
  - a measured 2 MiB page;
  - every 400, 403, 404, 409 and 500 case in the table above, with assertions that nothing is read
    before the ownership check;
  - races (review or analysis deleted before the insert, response deleted before the update);
  - logs that never contain text, ids or SQL.

  Mutation checks: each test run below had one change to the store. Every change made tests fail,
  and the file was restored afterwards.

  | Change to the store                                               | Tests that failed |
  | ----------------------------------------------------------------- | ----------------- |
  | A short equal-timestamp result ends that branch                   | 3                 |
  | A short greater-timestamp result ends the list                    | 4                 |
  | `nextCursor` names the last fetched row, not the last emitted row | 9                 |

- **Database, `tests/db/review-responses-api.test.sql`.** This runs the exact statements PostgREST
  sends for these routes, as an authenticated owner, against Deep's migration. It proves:
  - `to_json(timestamptz)` text in a UTC session matches the accepted form and round-trips as an
    equality filter;
  - uuid order equals text order;
  - the two query shapes visit every row once, in order, with limits of 1, 2, 3, 5 and 101;
  - the SQLSTATEs the routes map: `23505`, `23503` (another analysis's or another account's
    review), `42501`, and `23514`, with "status" in the message only for status errors;
  - the text-change reset and same-text no-op, through the returned row;
  - zero-row updates and deletes of another analysis's or another account's response.

The whole database suite passed on PostgreSQL 17 (the version used in production) on top of
#159. The full Jest suite, changed-line coverage (100%, 902/902), lint, typecheck, format, the
migration check and the build all passed.

**Limitations:**

- No authenticated Playwright test was added. There is no UI until S3-G-004 and S3-G-005, and
  Melissa owns the end-to-end flow.
- The route tests use a fake client. The database file covers the database behavior that fake
  assumes, but nothing here sends a request through a real PostgREST instance.

## Merge and deploy

This branch is stacked on #159 (S3-G-001). Per the contract, it merges only after #159 and Shawn's
security verification (#161). It adds no migration, so it can deploy once `20261202000000` is
applied.
