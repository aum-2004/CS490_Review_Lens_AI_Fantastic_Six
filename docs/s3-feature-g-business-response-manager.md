# Sprint 3 Feature G: Business Response Manager shared contract

**Coordination story:** S3-G-000
**Reviewed base:** `30ad3b4cbd0c830b2c8841962039311188feaf70` (`origin/main`, 2026-12-01)
**Status:** Proposed shared implementation contract; merge this setup before the six implementation stories branch.

## Approval and scope authority

The professor's written Discord approval is recorded at
[message 1577424530429976758](https://discord.com/channels/1534672546480259172/1556771292504391760/1577424530429976758):

> It looks great. Can't wait to see it in action.

This approval applies to the Feature G proposal supplied to the professor: authenticated users may
prepare and privately manage manually written responses to existing saved Google Maps reviews. It
does not authorize automatic Google Business Profile posting, AI response generation, new provider
calls, collaboration, notifications, report/export expansion, or response revision history.

The application never claims that a response was externally posted or verified. Copying response
text and selecting `manually_posted` are user-reported workflow actions only.

## Product and lifecycle rules

- **G-BR-001:** Authenticate every response operation.
- **G-BR-002:** Derive the owner only from the trusted authenticated session; clients never supply
  an owner ID.
- **G-BR-003:** At both API and database boundaries, authorize the active analysis target and
  require each review and response to belong to that same target.
- **G-BR-004:** A persisted review has zero or one response, including under concurrent creation
  attempts.
- **G-BR-005:** Normalize and validate plain response text with the exact shared rules below;
  reject blank, invisible-only, invalid-control, invalid-Unicode, and oversized input.
- **G-BR-006:** Create every response as `draft`.
- **G-BR-007:** Allow list, edit, delete, and status changes among `draft`, `ready_to_post`, and
  `manually_posted`; `none` is derived for reviews without a response and is never persisted.
- **G-BR-008:** Persist responses across authenticated sessions.
- **G-BR-009:** A successful refresh retains responses for retained review IDs; a failed refresh
  preserves the last good dataset and responses; newly discovered reviews have no response.
- **G-BR-010:** Analysis-target deletion cascades through reviews to responses, while response
  deletion never deletes a review.
- **G-BR-011:** Save As creates independent review IDs and copies no responses.
- **G-BR-012:** Response work consumes no ingestion or Q&A quota and makes no provider, OpenAI,
  external-posting, or clipboard network call.
- **G-BR-013:** `manually_posted` is a user-reported workflow status only and is never represented
  as externally verified.
- **G-BR-014:** Response-status filters remain separate from Review Browser rating/date filters and
  Q&A state.
- **G-BR-015:** Counts use the complete current owned persisted review dataset and complete response
  collection, never a visible page, filtered subset, or LLM output.

A normalized response-text change resets status to `draft` in the database. A same-normalized-text
update does not reset status. Status-only updates may move between any persisted statuses. Last
successful write wins across independent sessions; the workspace controller serializes its own
mutations, and no historical revision log is added.

These rule numbers are canonical for all six implementation stories. They apply together with the
still-applicable Sprint 1 and Sprint 3 rules listed in those stories. Existing target, review,
ingestion, Q&A, export, authentication, and deployment behavior remains unchanged except for the
narrow integration owned by S3-G-005.

## Shared TypeScript contract

`src/types/review-response.ts` is the only shared type source for Feature G:

- `ResponseStatus`
- `ReviewResponse`
- `ResponseStatusFilter`
- `CreateReviewResponseInput`
- `UpdateReviewResponseInput`
- `ReviewResponseList`
- `ReviewResponseMutationResult`
- `ReviewResponseErrorCode`
- `ReviewResponseError`

IDs are UUID strings. Timestamps are valid ISO date-time strings. Runtime boundaries must validate
these facts; TypeScript types alone are not validation. The setup module intentionally exports no
runtime values or placeholder behavior.

## Text normalization and validation

The server and SQL migration must implement the same rules. Feature G must not change existing
review or target validation globally.

Validation proceeds in this exact order:

1. Verify the input is a string.
2. Before trimming, reject unpaired UTF-16 surrogates, NUL, control code points U+0001 through
   U+001F except TAB U+0009, LF U+000A, and CR U+000D, and U+007F through U+009F. This ordering
   means prohibited U+000B and U+000C remain invalid even at the beginning or end of input.
3. Normalize only by removing leading and trailing code points in the explicit whitespace set
   below. Do not NFC/NFKC-normalize, collapse internal whitespace, strip meaningful internal
   characters, or interpret the value as HTML or Markdown.
4. Validate that the normalized value contains 1 through 4,000 Unicode code points. JavaScript
   counts with `Array.from(value).length`; PostgreSQL counts the stored UTF-8 value with
   `char_length`.
5. Reject normalized content consisting only of the whitespace set plus format invisibles U+200B
   (zero-width space), U+200C (zero-width non-joiner), U+200D (zero-width joiner), U+2060 (word
   joiner), and U+FEFF (BOM/zero-width no-break space). Preserve these characters when the response
   also contains visible content.

The shared whitespace set is U+0009 through U+000D, U+0020, U+00A0, U+1680, U+2000 through
U+200A, U+2028, U+2029, U+202F, U+205F, U+3000, and U+FEFF. JavaScript may use `String.trim()`
only while tests prove it matches this enumerated set; SQL must encode the same set explicitly.

Valid surrogate pairs, including emoji, count as one code point. Reject invalid input rather than
silently deleting or replacing it. In particular,
`src/services/reviews/storable-text.ts` is not compatible because it removes NUL and repairs lone
surrogates; Feature G must use its own narrowly scoped validator.

The database must enforce the equivalent ordered rules for every value representable as PostgreSQL
`text`, including direct authenticated writes that bypass the API. PostgreSQL cannot represent NUL
or unpaired UTF-16 surrogates; request/server tests must prove those are rejected before the database
boundary, while SQL tests must not attempt to construct impossible stored values. Database status
reset compares the newly normalized persisted text with the existing normalized persisted text.

Tests must cover every boundary, emoji/multibyte text, CR/LF/TAB, multiline text, each invisible,
invisible-only mixtures, disallowed controls, unpaired surrogates, 4,000 code points, and 4,001 code
points. Deep and Aryan must compare SQL and TypeScript vectors before their PRs merge.

## Database contract

S3-G-001 owns one new forward migration. The coordinator reserves
`20261202000000_create_review_responses.sql` for Deep (`shahdp2`). No other story may use this
version, and S3-G-000 does not create or apply it. The reservation was checked against every
migration on `main`, fetched remote refs, and the active PR list on 2026-12-01. Recheck immediately
before creating the migration.

`public.review_responses` has:

| Column               | Contract                                                         |
| -------------------- | ---------------------------------------------------------------- |
| `id`                 | UUID primary key, database-generated, immutable                  |
| `analysis_target_id` | UUID not null, immutable                                         |
| `review_id`          | UUID not null, immutable and globally unique                     |
| `response_text`      | TEXT not null, normalized and validated as above                 |
| `status`             | TEXT not null, default `draft`, allowed-value check              |
| `created_at`         | TIMESTAMPTZ not null, database-generated, immutable              |
| `updated_at`         | TIMESTAMPTZ not null, database-generated and database-maintained |

The migration adds the necessary unique parent key on `public.reviews (analysis_target_id, id)` if
absent, then uses `(analysis_target_id, review_id)` as a composite foreign key to that same pair
with `ON DELETE CASCADE`. It must not replace review rows, change review content, weaken review RLS,
or alter ingestion reconciliation. Add an index supporting target listing in stable
`created_at, id` order.

RLS derives the owner through `public.analysis_targets`. Revoke broad `anon` and `authenticated`
privileges before granting only authenticated `SELECT`, `INSERT`, `UPDATE`, and `DELETE` operations
needed by the feature. Column grants must prevent client-chosen IDs, timestamps, initial status,
and association/FK changes. No role receives `TRUNCATE`. Direct database access must enforce every
invariant even when the API is bypassed.

The database owns status reset and timestamp maintenance. The trigger/function must use qualified
names and a safe `search_path`; avoid `SECURITY DEFINER` unless a specific reviewed need is proven.

## HTTP API contract

Base route: `/api/analysis-targets/[targetId]/review-responses`.

| Operation                                                         | Success response                                                                        |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `GET` base with optional `?cursor=...`                            | `200 {success:true,data:{targetId,responses:ReviewResponse[],nextCursor:string\|null}}` |
| `POST` base with `{reviewId,responseText}`                        | `201 {success:true,data:{targetId,response}}`                                           |
| `PATCH /[responseId]` with exactly `{responseText}` or `{status}` | `200 {success:true,data:{targetId,response}}`                                           |
| `DELETE /[responseId]`                                            | `200 {success:true,data:{targetId,responseId}}`                                         |

All routes authenticate before child access, prove the target is owned, scope every query and
mutation by target and resource ID, use the session-scoped client, and return existing private
`no-store` headers. Mutations follow the existing `browserOriginAllowed` convention, including
DELETE. Routes use `successResponse`/`errorResponse` and sanitized category-only logging.

Mutation bodies have a 64 KiB raw-byte maximum enforced while reading the body, before JSON parsing.
Reject non-JSON content, malformed JSON, arrays, null, unknown keys, wrong types, and combined or
empty PATCH input with `400`. Do not rely on `Content-Length` alone. Never log request text.

Required errors:

- Existing `401` authentication behavior.
- `404 TARGET_NOT_FOUND` for foreign, missing, or malformed targets.
- `404 REVIEW_NOT_FOUND` for foreign, missing, malformed, or target-mismatched reviews.
- `404 RESPONSE_NOT_FOUND` for foreign, missing, malformed, or target-mismatched responses.
- `409 RESPONSE_EXISTS` for duplicate creation; never upsert.
- `400 INVALID_CURSOR` for any malformed, noncanonical, oversized, repeated-query, or
  target-mismatched cursor. This response is sanitized and does not disclose decoded cursor fields.
- Other `400` responses for invalid request bodies or response text/status.
- Sanitized `500` responses for other failures, with no SQL, stack, provider, identifier, or response
  text disclosure.

### HTTP list pagination

GET is cursor-paginated over the ascending keyset `(created_at, id)` and never uses an offset. The
first request omits `cursor`; each later request supplies the preceding page's `nextCursor`. Each
HTTP page emits at most 100 responses and its complete serialized UTF-8 JSON envelope must be no
larger than 2 MiB (2,097,152 bytes). The route measures the actual final serialization, including
all keys, punctuation, escapes, IDs, timestamps, response text, and `nextCursor`, and reduces the
emitted row count when needed. It never returns an oversized envelope and imposes no maximum on the
total response collection.

G-003 obtains the keyset through the authenticated session-scoped Supabase client. For every
cursor-bearing position it uses these two target-scoped, independently ordered query shapes with
structured `.eq()`, `.gt()`, `.order()`, and `.limit()` filters:

1. rows with `analysis_target_id = targetId`, `created_at = cursor.createdAt`, and
   `id > cursor.id`, ordered by `id ASC`; and
2. rows with `analysis_target_id = targetId` and `created_at > cursor.createdAt`, ordered by
   `created_at ASC, id ASC`.

It combines the two streams in ascending `(created_at, id)` order and gathers up to 101 rows, so the
route can determine whether another row exists beyond a full 100-row HTTP page. The initial request
uses the same target-scoped ordering and branch-aware fill behavior without a cursor predicate. No
query uses a raw `.or()`/filter expression, string interpolation, offset/range pagination, service
role, or new RPC.

Database/PostgREST result limits may return fewer rows than requested. Each query branch therefore
tracks and advances its own keyset continuation; a non-empty short result never proves that branch
or the complete list is exhausted. The equal-timestamp branch continues from its last UUID. The
greater-timestamp branch continues from its last `(created_at, id)` using the same two structured
query shapes. A branch is exhausted only after its next structured continuation query returns zero
rows. G-003 fills each branch until it has enough candidates for the 101-row merged lookahead or is
explicitly exhausted, and it never advances one branch from a row returned only by the other. This
prevents configured result caps or short database pages from silently omitting records.

If the 2 MiB limit requires fewer emitted rows, any fetched-but-unemitted row also proves another
page exists.
`nextCursor` is generated from the last emitted row, never the last fetched row. It is `null` only
when both query streams are explicitly exhausted after the last emitted row. The text contract
guarantees one valid row can fit; an invariant violation that prevents even one row from fitting
fails safely rather than returning an oversized or empty non-advancing page.

The keyset predicate is logically:

```text
created_at > cursor.createdAt
OR (created_at = cursor.createdAt AND id > cursor.id)
```

Both values are passed through the session-scoped database client's structured filter API; they are
never interpolated into SQL or a filter string. Equal timestamps are disambiguated by UUID. The
route retains the exact database timestamp text and precision used for the emitted row and cursor;
it must not round-trip `created_at` through JavaScript `Date` or truncate fractional seconds.

### Cursor format and validation

The cursor is opaque to callers. Its exact encoding is unpadded RFC 4648 base64url of UTF-8 JSON in
this canonical property order and with no extra whitespace:

```text
{"v":1,"targetId":"<canonical-lowercase-uuid>","createdAt":"<exact-database-rfc3339-timestamp>","id":"<canonical-lowercase-uuid>"}
```

The encoded cursor is 1 through 512 ASCII characters and may contain only `A-Z`, `a-z`, `0-9`, `_`,
and `-`; padding is forbidden. The server rejects repeated `cursor` query parameters, an empty value,
invalid alphabet or length, decoding errors, invalid UTF-8/JSON, arrays/null, a version other than
integer `1`, missing/extra/duplicate/reordered keys, noncanonical UUIDs, or an invalid timestamp.
UUIDs must match lowercase `8-4-4-4-12` hexadecimal form. The timestamp must represent a real UTC
date/time (no leap second) in `YYYY-MM-DDTHH:mm:ss`, optionally followed by one through six decimal
fraction digits, and ending in `Z` or `+00:00`. After typed validation, the server recreates the
canonical JSON and base64url value and requires exact equality with the supplied cursor. This
canonical re-encoding check rejects alternate encodings, whitespace, property reordering, and
duplicate-key representations. The 512-character encoded limit also bounds decoded input to 384
bytes before JSON validation.

`createdAt` is the unchanged timestamp string received for that database row, including all
fractional-second precision, and is used as a typed `timestamptz` comparison value. The cursor's
`targetId` must exactly equal the requested target. After normal authentication and independent
requested-target ownership verification, any target mismatch or other cursor defect returns
`400 INVALID_CURSOR`. A missing or foreign requested target still follows the existing safe
`404 TARGET_NOT_FOUND` rule. The cursor never supplies ownership, identity, or authorization; every
HTTP page independently authenticates the session and verifies the requested target before reading
response rows. Private `no-store` headers and sanitized category-only logging apply to every page.

Mutations return the persisted database row as the source of truth. Races with deletion map to the
relevant safe 404.

## Browser API client contract

S3-G-004 owns `src/lib/api/review-responses.ts` with these named exports:

```ts
loadReviewResponses(targetId: string, signal?: AbortSignal): Promise<ReviewResponse[]>
createReviewResponse(
  targetId: string,
  input: CreateReviewResponseInput,
  signal?: AbortSignal,
): Promise<ReviewResponse>
updateReviewResponse(
  targetId: string,
  responseId: string,
  input: UpdateReviewResponseInput,
  signal?: AbortSignal,
): Promise<ReviewResponse>
deleteReviewResponse(
  targetId: string,
  responseId: string,
  signal?: AbortSignal,
): Promise<void>
```

Every request uses same-origin credentials, `no-store`, encoded path segments, and the supplied
signal. `loadReviewResponses` preserves its public signature but repeatedly requests pages until a
validated page returns `nextCursor: null`; it then returns the complete collection. It forwards the
same `AbortSignal` to every page request and stops immediately on cancellation.

For every page, the client validates the success envelope, exact target identity, response shape,
UUIDs, ISO timestamps, target/review associations, status values, and ascending `(createdAt, id)`
ordering. Ordering validation must preserve database timestamp precision rather than relying on a
lossy JavaScript `Date` conversion. The client applies the same bounded, canonical base64url/JSON
structural checks to each non-null `nextCursor`, verifies its target ID, and requires its
`(createdAt,id)` tuple to equal the last response emitted on that page and to be strictly greater
than the cursor tuple used for the request. A non-null cursor on an empty page is invalid. Across the
whole load it rejects duplicate response IDs, duplicate review IDs, tuple regressions, malformed or
over-512-character cursors, a repeated cursor, or any non-advancing cursor. It validates every new
cursor before issuing the next request. Create validates the expected review association; update
validates the expected response identity, while the controller also verifies the selected review.
Delete validates the returned target and response ID.

If any page fails HTTP, envelope, identity, ordering, duplicate, or cursor validation, the entire
load rejects. The client never returns a partial collection, applies arbitrary truncation, or lets
the manager display partial counts as complete. Keyset pagination prevents the offset-deletion skip
identified in review: deleting an earlier row between requests does not shift later rows past the
cursor. Independent HTTP requests do not form a transactionally consistent snapshot, so concurrent
inserts, updates, and deletes may still change what later pages observe. Existing controller
server-row reconciliation, account/target request epochs, abort handling, and stale-response guards
remain required.

The shared type module defines this exact type-only browser error contract:

```ts
type ReviewResponseErrorCode =
  | "AUTHENTICATION_REQUIRED"
  | "TARGET_NOT_FOUND"
  | "REVIEW_NOT_FOUND"
  | "RESPONSE_NOT_FOUND"
  | "RESPONSE_EXISTS"
  | "INVALID_CURSOR"
  | "VALIDATION_ERROR"
  | "NETWORK_ERROR"
  | "UNEXPECTED_ERROR";

interface ReviewResponseError extends Error {
  readonly name: "ReviewResponseError";
  readonly code: ReviewResponseErrorCode;
  readonly status: number | null;
  readonly message: string;
}
```

S3-G-004 exports a runtime `ReviewResponseError` class from the browser API module that implements
this interface. `status` is the HTTP status when a response exists and `null` for network or other
pre-response failures. `message` is a bounded, sanitized user-facing message selected by the client,
never untrusted server diagnostics. The client maps `401` to `AUTHENTICATION_REQUIRED`; the three
safe `404` categories to their matching codes; duplicate `409` to `RESPONSE_EXISTS`; server
`400 INVALID_CURSOR` to `INVALID_CURSOR`; other contract validation and `400` failures to
`VALIDATION_ERROR`; fetch failures without an HTTP response to `NETWORK_ERROR`; and malformed
success/error envelopes or other failures to `UNEXPECTED_ERROR`.
This stable taxonomy lets S3-G-005 distinguish conflicts, authentication, unavailable resources,
validation, and unexpected/network failures without parsing message text.

Cancellation remains the original recognizable abort (`DOMException` with name `AbortError`, or
the platform-equivalent abort reason) and is not wrapped in `ReviewResponseError` or displayed as a
generic navigation failure. The client never exposes server diagnostics or reads unbounded error
text.

## Frontend component and helper contracts

S3-G-004 owns `ResponseEditor`:

```ts
type ResponseEditorProps = {
  review: ReviewDisplay;
  response: ReviewResponse | null;
  pending: boolean;
  error: string | null;
  onSave(text: string): Promise<void>;
  onDelete(): Promise<void>;
  onClose(): void;
};
```

It owns draft, confirmation, copy, and unsaved-close UX, not persisted collection state. It copies
only persisted response text and makes no posting/network claim.

All persistence callbacks passed by the S3-G-005 controller resolve only after the server operation
succeeds, the returned persisted identity/association is validated, and controller state is
reconciled to that source-of-truth row (or confirmed deletion). They reject when any operation or
reconciliation fails. Editors and status controls must safely handle rejection, retain valid user
drafts and prior persisted state as appropriate, keep errors visible, and never announce or render a
successful save, delete, or status change before the callback resolves.

S3-G-004 extends `ReviewBrowser` and `ReviewList` with the optional prop
`renderResponseAction?: (review: ReviewDisplay) => ReactNode`. Existing callers remain valid and
rating/date filtering is unchanged. The full list must expose the action; if the preview exposes it,
duplicate controls for the same review need distinct accessible context.

S3-G-006 owns these named pure helpers and controlled leaves:

```ts
filterResponseReviews(
  reviews: ReviewDisplay[],
  responses: ReviewResponse[],
  filter: ResponseStatusFilter,
): ReviewDisplay[]

getResponseStatistics(
  reviews: ReviewDisplay[],
  responses: ReviewResponse[],
): {
  total: number;
  none: number;
  draft: number;
  readyToPost: number;
  manuallyPosted: number;
}

ResponseStatusFilter props:
  value: ResponseStatusFilter
  onChange(value: ResponseStatusFilter): void
  disabled?: boolean

ResponseStatistics props:
  counts: ReturnType<typeof getResponseStatistics>

ResponseStatusControl props:
  status: ResponseStatus
  pending: boolean
  onChange(status: ResponseStatus): Promise<void>
```

Helpers preserve review order, do not mutate inputs, operate in O(n+m), ignore orphans for counts,
and defensively avoid duplicate inflation. The controller reports inconsistent input. Components
hold no independent server state and perform no network calls.

S3-G-005 owns `ResponseWorkspace`, `ResponseManager`, controller/hook modules, and the narrow
`ProtectedTargetWorkspace` integration. The proposed wrapper props are
`userId: string`, `targetId: string`, and `reviews: ReviewDisplay[]`. It owns one collection keyed by
account and target, the selected review, serialized mutation state, error/retry state, request
epochs/abort guards, and server-row reconciliation. It must not remount `ReviewBrowser` for a
same-target refresh; the existing account-plus-target key and filters remain intact.

## File ownership and merge dependencies

| Story    | Owner                 | Exclusive files/responsibility                                 | Review                       |
| -------- | --------------------- | -------------------------------------------------------------- | ---------------------------- |
| S3-G-000 | Coordinator           | this contract, shared type-only module, setup transcript       | independent setup review     |
| S3-G-001 | Deep (`shahdp2`)      | reserved migration, persistence DB test                        | Shawn + independent reviewer |
| S3-G-002 | Shawn (`shawnd121`)   | security DB test and coordinated concurrency test              | Deep + independent reviewer  |
| S3-G-003 | Aryan (`aum-2004`)    | response routes, services, server validation, API tests        | Neel + Shawn                 |
| S3-G-004 | Neel (`neel-0064`)    | browser client, editor, optional browser/list extension, tests | Aryan + Shawn                |
| S3-G-005 | Melissa (`ms-00star`) | workspace/controller/manager integration and E2E               | Neel + Shawn                 |
| S3-G-006 | Bansi (`Bansi3756`)   | filters/statistics/status leaves and pure helpers              | Melissa + Shawn              |

No developer edits a peer's owned files without an explicit coordinated contract change. New
modules may use mocked props/interfaces while dependencies are under review, but production code
must not contain missing imports, runtime stubs, duplicate implementations, or placeholder data.

### Revised pagination requirements for story creation

The original story-prompt attachment remains verbatim project history. The eventual GitHub issue
descriptions and acceptance criteria must incorporate this reviewed correction in addition to those
prompts:

- **S3-G-003 (Aryan):** implement the cursor contract, 100-row maximum, measured 2 MiB complete
  envelope limit, exact keyset ordering, the two structured target-scoped Supabase query shapes and
  branch-aware continuation above, strict target-bound cursor validation, and per-page
  authentication/ownership. API tests must cover more than 1,000 saved responses; maximum-length
  Unicode and JSON-escaped response text; actual serialized UTF-8 envelope byte measurement; equal
  `created_at` timestamps with distinct UUIDs; deletion of an earlier row between page requests;
  malformed and foreign-target cursors; authentication and ownership verification on every page;
  correct last-emitted-row `nextCursor` generation and `null` termination; and simulated database
  result truncation/short pages proving surviving records are neither skipped nor silently omitted.
- **S3-G-004 (Neel):** keep `loadReviewResponses(targetId, signal?)` returning the complete array by
  collecting validated HTTP pages. Client tests must cover successful multi-page collection; a
  later-page failure; cross-page duplicate response and review IDs; wrong target identity; repeated
  and non-advancing cursors; cancellation during pagination; and complete results without arbitrary
  truncation.

Merge order:

1. S3-G-000 merges first. Every developer branches from its exact reviewed commit (or temporarily
   from that exact setup commit while CI is pending, then synchronizes with `main`).
2. S3-G-001 and S3-G-002 establish and verify the secure database boundary. S3-G-003 may develop
   against mocks in parallel but cannot expose the route on `main` before both pass.
3. S3-G-006 is an isolated leaf and may merge immediately after S3-G-000, before G-004/G-005, when
   its tests pass and no incomplete UI is exposed.
4. S3-G-004 may develop against the fixed contract and merge after the API/security prerequisites.
5. S3-G-005 is the final integration and imports the merged G-004 and G-006 modules. Its final
   acceptance requires G-001 through G-004 and G-006.

## Current repository reconciliation

- Existing response helpers already provide the agreed success/error envelopes and private
  `no-store` headers.
- Existing `browserOriginAllowed` is the mutation-origin convention to reuse.
- `ReviewBrowser` currently accepts only `reviews`; the optional render prop is additive and keeps
  all current callers compiling.
- `ProtectedTargetWorkspace` currently loads reviews only after target ownership and keys live
  ingestion state by account and target. S3-G-005 must preserve that boundary and key.
- The current review schema has stable UUID IDs and target association but no composite unique
  parent key on `(analysis_target_id, id)`; S3-G-001 owns adding the minimal key needed by the
  same-target composite foreign key.
- Existing refresh reconciliation updates retained review rows in place and preserves IDs. Existing
  failed-refresh behavior preserves the last good dataset. Feature G must test these claims rather
  than rewrite ingestion.
- Existing Save As creates new review IDs. Feature G adds no response-copy behavior.
- The existing storable-review text helper is deliberately not reused, as documented above.
- `ResponseStatusFilter` is both a shared type and a component name. Component files must use a
  type-only import or alias so the two declarations do not collide.

No material contradiction was found between the approved proposal and current `main`. Any later
schema, API, or component discovery that requires changing this shared contract must stop the
affected work and return to team/professor review rather than silently changing scope.

## Source of truth and release gates

| Concern                            | Source of truth                                             |
| ---------------------------------- | ----------------------------------------------------------- |
| Approved product scope             | Discord approval linked above plus this reviewed contract   |
| Shared data shapes                 | `src/types/review-response.ts`                              |
| Persistence and RLS                | S3-G-001 forward migration after security review            |
| API behavior                       | this document, then S3-G-003 tests/implementation           |
| Client/editor interface            | this document, then S3-G-004 exports                        |
| Status/filter/statistics interface | this document, then S3-G-006 exports                        |
| Workspace state/integration        | this document, then S3-G-005 controller                     |
| Repository quality gates           | `.github/workflows/ci.yml`, `docs/changed-code-coverage.md` |

S3-020/#126 remains open until Feature G and every other mandatory Sprint 3 capability are merged,
deployed, and verified on the final public deployment. This setup performs no deployment, remote
migration, paid request, production write, or feature implementation.

## Existing dependency-audit follow-up

The setup's read-only audit found two vulnerabilities already present in the reviewed base lockfile:

- Critical `cross-spawn@7.0.6` (`GHSA-ghv9-86vm-4v8m`), reached only through development tooling
  (`eslint` and Jest's `execa` path).
- High `ws@8.22.1` (`GHSA-37g9-w4hg-h9qr`), reached only through the development dependency
  `jest-environment-jsdom`/`jsdom`.

`npm audit --omit=dev` reported zero production vulnerabilities. Both versions predate S3-G-000 on
`origin/main`; this setup adds or upgrades no dependency and leaves `package.json` and
`package-lock.json` unchanged. Remediation is a separately reviewed dependency-maintenance concern.
Do not run `npm audit fix` or fold dependency changes into G-000.
