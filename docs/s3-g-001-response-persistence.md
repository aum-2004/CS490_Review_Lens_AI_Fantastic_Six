# S3-G-001 — Persist Review Responses Securely

**Issue:** [#152](https://github.com/aum-2004/CS490_Review_Lens_AI_Fantastic_Six/issues/152) |
**Contract:** `docs/s3-feature-g-business-response-manager.md` (S3-G-000, #151) | **Rules:**
G-BR-001–011, G-BR-015; S1-BR-007–011; S3-BR-004–008, S3-BR-014–019 | **Migration:**
`supabase/migrations/20261202000000_create_review_responses.sql` | **Tests:**
`tests/db/review-responses-persistence.test.sql`

## Outcome

A signed-in owner can create, read, update and delete one manually written response per persisted
review of their own analysis. The database enforces the association, text rules, lifecycle and
privileges for every caller, including direct Data API writes that bypass the API. Responses survive
a refresh on retained review IDs, are never copied by Save As, and are deleted with their analysis.

This story covers the database only. The related stories:

- **S3-G-002 (Shawn, `shawnd121`):** independently verifies this boundary with the security DB test
  and the coordinated concurrency test.
- **S3-G-003 (Aryan, `aum-2004`):** the response routes, services, server-side validation and API
  tests.

Nothing here changes Q&A, exports, review filters, quotas, ingestion or Save As.

## Table `public.review_responses`

| Column               | Type          | Rule                                                                                       |
| -------------------- | ------------- | ------------------------------------------------------------------------------------------ |
| `id`                 | `uuid` PK     | Database default. Immutable                                                                |
| `analysis_target_id` | `uuid`        | Immutable. With `review_id`, a composite FK to `reviews (analysis_target_id, id)`          |
| `review_id`          | `uuid`        | Immutable. Globally unique in effect, see [Approved deviation](#approved-design-deviation) |
| `response_text`      | `text`        | Normalized and validated, see [Text rules](#text-normalization-and-validation-g-br-005)    |
| `status`             | `text`        | `draft` \| `ready_to_post` \| `manually_posted`. Default `draft`                           |
| `created_at`         | `timestamptz` | Database time at insert. Immutable                                                         |
| `updated_at`         | `timestamptz` | Database time of the last change to text or status                                         |

Keys and indexes:

- `reviews_analysis_target_id_id_key`, `UNIQUE (analysis_target_id, id)` on `reviews`, is the parent
  key for the composite FK. Every existing row already satisfies it because `id` is the primary key.
  Review grants, policies, functions and data are unchanged.
- `review_responses_review_same_target_fkey`: `(analysis_target_id, review_id)` →
  `reviews (analysis_target_id, id)`, `ON DELETE CASCADE`.
- `review_responses_one_per_review_key`: `UNIQUE (analysis_target_id, review_id)`.
- `review_responses_target_created_id_idx`: `(analysis_target_id, created_at, id)`, supporting the
  S3-G-003 keyset pagination in `(created_at, id)` order.

`none` is derived for reviews without a row and is never stored (G-BR-007).

### Approved design deviation

The contract says `review_id` is globally unique. This is implemented as
`UNIQUE (analysis_target_id, review_id)`:

- **Equally strict.** The composite FK ties each `review_id` to its single analysis, so two rows with
  the same `review_id` would necessarily collide on this key.
- **No existence oracle.** A key on `review_id` alone is checked _before_ the FK. A user naming
  another account's already-answered review under their own analysis would get `23505`
  ("duplicate") instead of `23503` ("not found"), which reveals that the review exists. With the
  composite key every such case returns the same `23503`. The test pins this case.

Neel approved this in the security review of #159 (2026-12-01). It still needs to be confirmed with
Shawn (S3-G-002) and Aryan (S3-G-003).

## Text normalization and validation (G-BR-005)

The trigger `public.review_responses_maintain()` applies the contract's steps in order on every
insert and update. A rejection is raised as SQLSTATE `23514` with the constraint name below. The
CHECK constraints of the same names re-assert the rules on the stored value, so the invariant holds
even if the trigger does not fire. The test proves this with `session_replication_role = replica`.

| Step | Contract                                                                  | SQL                                                                     | Rejection constraint                       |
| ---- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------ |
| 1    | Input is a string                                                         | `NOT NULL` (`23502`)                                                    | —                                          |
| 2    | Before trimming, reject U+0001–U+001F except TAB/LF/CR, and U+007F–U+009F | `~ U&'[\0001-\0008\000B\000C\000E-\001F\007F-\009F]'` on the raw value  | `review_responses_text_allowed_characters` |
| 3    | Only normalization: trim the shared whitespace set from both ends         | `btrim(text, <explicit set>)`; stored value checked by `…_text_trimmed` | — (normalizes)                             |
| 4    | 1–4,000 code points after trimming                                        | `char_length` between 1 and 4000                                        | `review_responses_text_length`             |
| 5    | Not only whitespace + U+200B, U+200C, U+200D, U+2060, U+FEFF              | `~ U&'[^<set>]'`                                                        | `review_responses_text_visible`            |

The whitespace set is spelled out explicitly in SQL: U+0009–U+000D, U+0020, U+00A0, U+1680,
U+2000–U+200A, U+2028, U+2029, U+202F, U+205F, U+3000, U+FEFF.

There is no NFC/NFKC normalization, no internal whitespace change, and no CR→LF conversion. NUL and
unpaired surrogates cannot exist in PostgreSQL `text`, so S3-G-003's server tests must reject them
before the database boundary, and the SQL tests do not try to construct them.

### Shared vectors (compare with S3-G-003 before either PR merges)

These are exactly the rows of `text_vectors` in the test. Every row runs through insert and update.
The notation is JavaScript string escapes. The two invalid-UTF-16 cases are server-only.

**Accepted (input → stored):**

| Case                                             | Input                                                                          | Stored             |
| ------------------------------------------------ | ------------------------------------------------------------------------------ | ------------------ |
| plain text                                       | `"Thanks for visiting!"`                                                       | same               |
| one code point (lower bound)                     | `"x"`                                                                          | same               |
| spaces trimmed                                   | `"  Thanks!  "`                                                                | `"Thanks!"`        |
| TAB, LF and CR trimmed at the edges              | `"\n\t\rThanks!\r\n"`                                                          | `"Thanks!"`        |
| internal CRLF, LF and blank line kept            | `"Line one\r\nLine two\n\nLine three"`                                         | same               |
| internal lone CR kept                            | `"One\rTwo"`                                                                   | same               |
| internal TAB kept                                | `"Item\tPrice"`                                                                | same               |
| internal whitespace not collapsed                | `"a  b   c"`                                                                   | same               |
| Unicode whitespace trimmed                       | `"\u00A0\u1680\u2000\u2005\u200A\u2028\u2029\u202F\u205F\u3000Hi\u3000\u00A0"` | `"Hi"`             |
| BOM trimmed at the edges                         | `"\uFEFFThanks\uFEFF"`                                                         | `"Thanks"`         |
| internal U+00A0 kept                             | `"a\u00A0b"`                                                                   | same               |
| internal U+200B / 200C / 200D / 2060 / FEFF kept | `"a\u200Bb"`, `"a\u200Cb"`, `"a\u200Db"`, `"a\u2060b"`, `"a\uFEFFb"`           | same (5 rows)      |
| leading U+200B kept (not whitespace)             | `"\u200BHi"`                                                                   | same               |
| trailing U+2060 kept (not whitespace)            | `"Hi\u2060"`                                                                   | same               |
| decomposed text not NFC-normalized               | `"Cafe\u0301"`                                                                 | same               |
| precomposed text kept                            | `"Caf\u00E9"`                                                                  | same               |
| Devanagari with combining marks                  | `"\u0928\u092E\u0938\u094D\u0924\u0947"`                                       | same               |
| Arabic (RTL) with a mark                         | `"\u0634\u0643\u0631\u0627\u064B"`                                             | same               |
| emoji ZWJ sequence and VS16                      | `"Family \u{1F468}\u200D\u{1F469}\u200D\u{1F467} \u2764\uFE0F"`                | same               |
| bidi override kept                               | `"Thanks\u202Eagain"`                                                          | same               |
| soft hyphen kept                                 | `"Soft\u00ADhyphen"`                                                           | same               |
| tag character kept                               | `"Flag\u{E0067}"`                                                              | same               |
| CGJ alone is content                             | `"\u034F"`                                                                     | same               |
| 4,000 code points                                | `"a".repeat(4000)`                                                             | same               |
| 4,000 after trimming                             | `" " + "a".repeat(4000) + "\n"`                                                | `"a".repeat(4000)` |
| 4,000 emoji (astral) code points                 | `"\u{1F600}".repeat(4000)`                                                     | same               |
| 4,000 code points with invisibles                | `"a\u200B".repeat(2000)`                                                       | same               |

**Rejected (input → first failing step):**

| Case                                   | Input                                                  | Step / constraint      |
| -------------------------------------- | ------------------------------------------------------ | ---------------------- |
| U+0001, U+0008, U+000E, U+001F inside  | `"a\u0001b"`, `"a\u0008b"`, `"a\u000Eb"`, `"a\u001Fb"` | 2 `allowed_characters` |
| VT / FF inside                         | `"a\u000Bb"`, `"a\u000Cb"`                             | 2 `allowed_characters` |
| VT leading / FF trailing (not trimmed) | `"\u000BHi"`, `"Hi\u000C"`                             | 2 `allowed_characters` |
| DEL, U+0080, NEL, U+009F inside        | `"a\u007Fb"`, `"a\u0080b"`, `"a\u0085b"`, `"a\u009Fb"` | 2 `allowed_characters` |
| control in otherwise blank input       | `" \u0001 "`                                           | 2 `allowed_characters` |
| control in over-long input             | `"a".repeat(4001) + "\u0001"`                          | 2 `allowed_characters` |
| empty                                  | `""`                                                   | 4 `length`             |
| spaces only                            | `"   "`                                                | 4 `length`             |
| TAB, LF and CR only                    | `"\t\n\r "`                                            | 4 `length`             |
| Unicode whitespace and BOM only        | `"\u00A0\u2028\u3000\uFEFF"`                           | 4 `length`             |
| 4,001 code points                      | `"a".repeat(4001)`                                     | 4 `length`             |
| 4,001 after trimming                   | `" " + "a".repeat(4001) + " "`                         | 4 `length`             |
| 4,001 emoji (astral) code points       | `"\u{1F600}".repeat(4001)`                             | 4 `length`             |
| each invisible alone                   | `"\u200B"`, `"\u200C"`, `"\u200D"`, `"\u2060"`         | 5 `visible`            |
| invisibles mixed with whitespace       | `" \u200B\t\u200C\u00A0\u200D\u2060 "`                 | 5 `visible`            |
| internal BOM between invisibles        | `"\u200B\uFEFF\u200B"`                                 | 5 `visible`            |
| null (not a string)                    | `null`                                                 | 1 (`23502`)            |
| NUL, unpaired surrogate                | `"a\u0000b"`, `"a\uD800b"`                             | server only (S3-G-003) |

**Parity notes for the TypeScript validator:**

- Count length with `Array.from(value).length`. `.length` counts an emoji as two.
- Run step 2 on the raw string before trimming.
- `String.prototype.trim()` uses the same set today. The contract allows it only while a test proves
  that.
- Some code points look blank but are **content** under the contract: CGJ U+034F, VS16 U+FE0F,
  U+3164, soft hyphen, bidi controls and tag characters. Both sides must accept them.

## Lifecycle (G-BR-006, G-BR-007, G-BR-013)

- **Insert:** always `draft`. Browser roles cannot write `status`, `id` or the timestamps. A
  privileged role that sends another status gets `P0001 REVIEW_RESPONSE_MUST_START_DRAFT`, and any
  timestamps it sends are replaced with database time.
- **Status validation comes first:** on every update, the trigger checks the status the caller
  supplied before any reset. A null status fails with `23502`, and an unknown one with `23514`
  `review_responses_status_known`, even when the same statement also changes the text. Nothing is
  stored. (Without this, the reset would overwrite an invalid status with `draft` before the
  constraints ran; found in the security re-review of #159.)
- **Text change:** the new text is normalized first and then compared with the stored (normalized)
  text. If it differs, the status returns to `draft`, even if the same statement asks for another
  valid status, and `updated_at` moves.
- **Same normalized text** (for example re-sending it with edge whitespace), or restating the current
  status: nothing changes, not even `updated_at`.
- **Status-only change:** any status may move to any other.
- **Identity:** `id`, `analysis_target_id`, `review_id` and `created_at` never change. Browser roles
  have no column privilege for them; any other role gets `P0001 REVIEW_RESPONSE_IDENTITY_IMMUTABLE`.
- **Delete:** deletes the response only; the review is untouched (G-BR-010).
- **Concurrent edits:** last successful write wins, and there is no revision history, as the
  contract specifies.

The trigger is `SECURITY INVOKER` with `search_path = ''` and qualified names. It reads no other
table.

## Access (G-BR-001/002/003, S1-BR-008)

- RLS is enabled. Four policies (select, insert, update, delete) apply to `authenticated` only. Each
  requires `analysis_targets.owner_id = auth.uid()` for the row's analysis, and insert also requires
  `status = 'draft'`.
- Grants: `authenticated` gets `SELECT`, `DELETE`, `INSERT (analysis_target_id, review_id,
response_text)` and `UPDATE (response_text, status)`. `anon`, `PUBLIC` and `service_role` have
  nothing, so no role has `TRUNCATE`, `REFERENCES` or `TRIGGER`. S3-G-003 uses the session client,
  as the contract requires.

## Database errors and the S3-G-003 mapping

| SQLSTATE | Constraint / message                                        | Cause                                                          | API (contract)                                        |
| -------- | ----------------------------------------------------------- | -------------------------------------------------------------- | ----------------------------------------------------- |
| `42501`  | — (RLS)                                                     | Insert into an analysis that is missing or not the caller's    | `404 TARGET_NOT_FOUND` (route checks ownership first) |
| `42501`  | — (privilege)                                               | Writing a protected column, or `anon`                          | not reachable from the route                          |
| `23503`  | `review_responses_review_same_target_fkey`                  | Review missing, another account's, or in another analysis      | `404 REVIEW_NOT_FOUND`                                |
| `23505`  | `review_responses_one_per_review_key`                       | The review already has a response                              | `409 RESPONSE_EXISTS`                                 |
| `23514`  | `review_responses_text_*`, `review_responses_status_known`  | Invalid text or status                                         | `400` validation                                      |
| `23502`  | —                                                           | `response_text` or `status` is null                            | `400` validation                                      |
| 0 rows   | —                                                           | Update/delete of a missing, foreign or other-analysis response | `404 RESPONSE_NOT_FOUND`                              |
| `P0001`  | `REVIEW_RESPONSE_MUST_START_DRAFT` / `…_IDENTITY_IMMUTABLE` | Privileged roles only                                          | sanitized `500` if ever reached                       |

## Interaction with existing behavior

| Path                                                                     | Effect on responses                                                                                                                                        | Test     |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| Successful refresh (`finish_ingestion_attempt` → `merge_target_reviews`) | Matched reviews update in place and id-less copies are adopted, so review IDs and their responses are kept. New reviews have none. The merge never deletes | [4]      |
| Duplicate in a batch / `insert_reviews` duplicate                        | No new review row; the response is unchanged                                                                                                               | [4]      |
| Failed refresh                                                           | Nothing is written                                                                                                                                         | [4]      |
| Save As (`save_analysis_as`)                                             | New review IDs and **no responses**. Copy and source responses are independent (G-BR-011)                                                                  | [5]      |
| `delete_owned_analysis`                                                  | Target → reviews → responses cascade. Other analyses are untouched                                                                                         | [3], [5] |
| Q&A, exports, filters, quotas, ingestion                                 | Unchanged                                                                                                                                                  | —        |

**S3-011 cleanup migration:** `20261126120000` refuses to run when a multi-column FK references
`reviews`. It always runs before this migration, and its replay test builds its own database from
earlier migrations only, so neither is affected. A _future_ migration that deletes or merges review
rows must handle `review_responses` explicitly: two responses cannot be re-pointed to one surviving
review.

## Migration version and ledger

- **Version:** `20261202000000` is reserved for this story by the contract. I rechecked it on
  2026-12-01 against `main`, every fetched remote ref and the open PRs (#142, #158, #159): no
  conflict.
- **Ordering:** #158 adds `20261201130000`, which sorts earlier and doesn't interact with this
  migration.
- **Earlier version:** the first revision of this PR used `20261201223710`. That file existed only on
  this branch and was applied only to CI's throwaway database.
- **To confirm before merge:** someone with dashboard access should check that the shared Supabase
  project never recorded the earlier version:
  `select version from supabase_migrations.schema_migrations where version in ('20261201223710', '20261202000000');`
  should return no rows.

## Verification

Run locally on Node 24.22.3 and PostgreSQL 15.20 (UTF-8). CI runs `postgres:17`.

- `npm run test:db`: every migration on a clean database, every `.test.sql` (including this story's
  9 sections, 31 accepted and 27 rejected vectors, each through insert and update), and every
  two-session and replay script. All pass.
- `npm run check:migrations`: passes.
- **Populated data:** a scratch script (not committed) applied every earlier migration, then added
  data through the real RPCs: a collected dataset, an id-less review, another account, a Save As
  copy and Q&A citations. It then applied this migration. No existing row changed, every constraint
  is validated, and the owner could answer all 52 of their pre-existing reviews.
- **Mutation checks:** each of these made the test fail:
  - dropping the trigger;
  - removing the text-change reset;
  - comparing raw instead of normalized text;
  - resetting status before validating it (the migration as first pushed for re-review: a text
    change with a null or unknown status was stored as `draft`);
  - trimming before the control check;
  - rejecting untrimmed text instead of trimming;
  - requiring NFC;
  - rejecting CR;
  - counting CGJ as invisible;
  - a permissive SELECT, INSERT, UPDATE or DELETE policy;
  - a `review_id`-only unique key;
  - an FK without cascade;
  - an `INSERT (status)` grant;
  - a missing listing index.

  Opening only the UPDATE policy's `WITH CHECK` still passes. That is expected: no update can change
  `analysis_target_id` (column grants + trigger), so the `WITH CHECK` is defense in depth.

## Open items before merge

- [ ] Shawn (S3-G-002) and Aryan (S3-G-003) confirm the composite-key deviation, the constraint,
      grant and policy names, and the error mapping above.
- [ ] Aryan compares the shared vectors with the TypeScript validator before either PR merges.
- [ ] Ledger check for `20261201223710` / `20261202000000` on the shared Supabase project.
- [ ] Re-review by Shawn (code) and Neel (security).
