# S3-G-001 — Persist Review Responses Securely

**Feature:** G (team-proposed Response Manager) | **Rules:** G-BR-001–011, G-BR-015; S1-BR-007–011;
S3-BR-004–008, S3-BR-014–019 | **Migration:**
`supabase/migrations/20261201223710_create_review_responses.sql` | **Tests:**
`tests/db/review-responses-persistence.test.sql`

## Outcome

A signed-in owner can create, read, update and delete one manually written response per persisted
review of their own analysis. The database enforces the association, text rules, lifecycle and
privileges, so the rules hold for any caller, including a direct Data API request. Responses survive
a refresh on retained review IDs, are never copied by Save As, and are deleted with their analysis.

Scope is the database only. There is no API, UI, AI generation, external posting or provider call,
and no change to Q&A, exports, review filters, quotas, ingestion or Save As code. G-002 adds the API.

## Table `public.review_responses`

| Column               | Type          | Rule                                                                              |
| -------------------- | ------------- | --------------------------------------------------------------------------------- |
| `id`                 | `uuid` PK     | Database default. Immutable                                                       |
| `analysis_target_id` | `uuid`        | Immutable. With `review_id`, a composite FK to `reviews (analysis_target_id, id)` |
| `review_id`          | `uuid`        | Immutable. At most one response per review                                        |
| `response_text`      | `text`        | Canonical text, see [Text contract](#text-contract-g-br-005)                      |
| `status`             | `text`        | `draft` \| `ready_to_post` \| `manually_posted`. Default `draft`                  |
| `created_at`         | `timestamptz` | Database time at insert. Immutable                                                |
| `updated_at`         | `timestamptz` | Database time of the last change to text or status                                |

There is no stored "derived" response state (G-BR-006): a review either has a row or it doesn't.

`reviews` gains one constraint, `reviews_analysis_target_id_id_key unique (analysis_target_id, id)`,
as the parent key for the composite FK. Every row already satisfies it because `id` is the primary
key. Review grants, policies and functions are unchanged.

## Lifecycle (G-BR-006, G-BR-007)

- **Insert:** always `draft`. Browser roles cannot write `status`, `id` or the timestamps at all.
  A privileged role that sends another status gets `REVIEW_RESPONSE_MUST_START_DRAFT`, and any
  timestamps it sends are replaced with database time.
- **Status-only change:** any status may move to any other. `updated_at` moves and the text is kept.
- **Text change:** the status goes back to `draft`, even if the same statement asks for another
  status. `updated_at` moves.
- **Same-text save, or restating the current status:** nothing changes, not even `updated_at`.
- **Identity:** `id`, `analysis_target_id`, `review_id` and `created_at` never change. Browser roles
  have no column privilege for them, and the trigger rejects changes from any other role with
  `REVIEW_RESPONSE_IDENTITY_IMMUTABLE`.
- **Delete:** deletes the response only. The review is untouched (G-BR-010).

The trigger, `public.review_responses_maintain()`, is `SECURITY INVOKER` with `search_path = ''`. It
reads no other table and only checks or sets the row being written.

## Access (G-BR-001/002/003, S1-BR-008)

- RLS is enabled. Four policies (select, insert, update, delete) apply to `authenticated` only. Each
  requires `analysis_targets.owner_id = auth.uid()` for the row's analysis, and insert also requires
  `status = 'draft'`.
- Grants for `authenticated`: `SELECT` and `DELETE` on the table, `INSERT (analysis_target_id,
review_id, response_text)`, `UPDATE (response_text, status)`.
- `anon`, `PUBLIC` and `service_role` have no privileges, so none has `TRUNCATE`, `REFERENCES` or
  `TRIGGER`. No server path needs the service role for responses: G-002 should use the user's
  session client.
- **No cross-account existence oracle.** The one-per-review key is `(analysis_target_id, review_id)`,
  not `review_id` alone. Given the FK the two are equivalent, but a `review_id`-only key is checked
  before the FK. Naming another account's _answered_ review under your own analysis would then fail
  as a duplicate rather than as missing, revealing that it exists. The test pins this case.

## Error contract for G-002

| SQLSTATE | Constraint / message                                                      | Meaning                                                                           |
| -------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `42501`  | — (RLS)                                                                   | Analysis is missing or not the caller's (insert)                                  |
| `42501`  | — (privilege)                                                             | Column not writable (status/id/timestamps on insert; identity on update), or anon |
| `23503`  | `review_responses_review_same_target_fkey`                                | Review does not exist in that analysis (any account)                              |
| `23505`  | `review_responses_one_per_review_key`                                     | The review already has a response                                                 |
| `23514`  | `review_responses_text_visible`                                           | Empty or invisible-only text                                                      |
| `23514`  | `review_responses_text_trimmed`                                           | Leading or trailing whitespace                                                    |
| `23514`  | `review_responses_text_allowed_characters`                                | Control or unsafe format character (CR included)                                  |
| `23514`  | `review_responses_text_nfc`                                               | Not NFC                                                                           |
| `23514`  | `review_responses_text_length`                                            | More than 4,000 code points                                                       |
| `23514`  | `review_responses_status_known`                                           | Unknown status                                                                    |
| `23502`  | —                                                                         | `response_text` or `status` is null                                               |
| `22P02`  | —                                                                         | Malformed UUID                                                                    |
| `P0001`  | `REVIEW_RESPONSE_MUST_START_DRAFT` / `REVIEW_RESPONSE_IDENTITY_IMMUTABLE` | Privileged roles only                                                             |

An update or delete of a row the caller can't see affects 0 rows; it does not raise. Text that
breaks several rules reports one of them, in PostgreSQL's constraint order. G-002 should validate
first and treat any `23514` as invalid text. Missing, foreign and mismatched reviews all return the
same `23503`, so the API can map every one of them to a single "not found".

## Text contract (G-BR-005)

> **Provisional.** The canonical valid-content contract ("next page" of the shared prompt) was not
> available to this story. These rules reuse the repo's analysis-name Unicode sets (PR #132, Unicode
> 17.0 ranges) so G-002 can mirror existing code. The length limit and character policy need
> agreement with Aryan before G-002 ships. Changing them is one forward migration that alters
> the named constraints.

The application normalizes, then validates; the database rejects anything not already canonical:

1. Line endings `\r\n` and `\r` → `\n`, then `String.prototype.normalize("NFC")`, then `.trim()`.
2. Reject if, after step 1, the text:
   - is empty or contains only whitespace, `Default_Ignorable_Code_Point` or `Cf` characters;
   - contains a `Cc` control other than TAB and LF, or a `Cf` character other than ZWNJ/ZWJ
     (U+200C/U+200D). Bidi overrides, soft hyphen, BOM/ZWSP and tag characters are all rejected;
   - has more than **4,000 code points** (`Array.from(text).length`, not `text.length`).

Accepted unchanged: multi-line text, tabs, accents, combining marks (Devanagari, Arabic), RTL text,
ZWJ emoji sequences and variation selectors.

### SQL/JS edge discrepancies

- **Length unit:** SQL `char_length` counts code points. JS `.length` counts UTF-16 units, so
  astral characters such as emoji would count twice. Use `Array.from`.
- **NFC versions:** PostgreSQL's Unicode tables (15 → 14.0, 17 → 15.1) are older than Node 24's ICU.
  JS-normalized text is always accepted. A _direct_ caller can store text using code points assigned
  after PostgreSQL's version that JS would normalize differently, such as a new-script decomposed
  pair. This is harmless, and the app's own writes are unaffected.
- **NUL:** PostgreSQL text cannot hold U+0000 (it fails with its own error before any check). JS
  must reject it as `Cc`.
- **Subdivision-flag emoji** (tag sequences) are rejected, the same as for analysis names.
- U+2028/U+2029 are allowed inside the text (trimmed at the edges), the same as for analysis names.

## Interaction with existing behavior

| Path                                                                     | Effect on responses                                                                                                                                               | Test section |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| Successful refresh (`finish_ingestion_attempt` → `merge_target_reviews`) | Matched reviews update in place and id-less copies are adopted, so review IDs and their responses are kept. New reviews have no response. The merge never deletes | [4]          |
| Duplicate in a batch / `insert_reviews` duplicate                        | No new review row; the response is unchanged                                                                                                                      | [4]          |
| Failed refresh                                                           | Nothing is written                                                                                                                                                | [4]          |
| Save As (`save_analysis_as`)                                             | Copies reviews with new IDs and **no responses**. Copy and source responses are independent (G-BR-011)                                                            | [5]          |
| `delete_owned_analysis`                                                  | target → reviews → responses cascade. Other analyses are untouched                                                                                                | [3], [5]     |
| Q&A, exports, filters, quotas                                            | Unchanged. Nothing reads `review_responses` yet                                                                                                                   | —            |

**S3-011 cleanup migration:** `20261126120000` refuses to run when a multi-column FK references
`reviews`. It always runs before this migration (versions apply in order), and the replay test
builds its own database from earlier migrations only, so neither is affected. The full suite
passes. A _future_ migration that deletes or merges review rows must handle `review_responses`
explicitly: two responses cannot be re-pointed to one surviving review.

## Verification

Run locally on PostgreSQL 15.20 (UTF-8). CI runs `postgres:17`.

- `npm run test:db`: every migration on a clean database, all `.test.sql` files including this
  story's nine sections, and every two-session and replay script. All pass.
- `npm run check:migrations`: passes.
- **Pre-existing rows:** a scratch script (not committed) applied every earlier migration, then
  added data through the real RPCs: a collected dataset, an id-less review, another account,
  a Save As copy and Q&A citations. It then applied this migration. No existing row changed, every
  constraint is validated, and the owner could answer all 52 of their pre-existing reviews.
- **Mutation checks:** each of these made the test fail: dropping the trigger, removing the
  text-change reset, a permissive SELECT/INSERT/UPDATE/DELETE policy, a `review_id`-only unique key,
  dropping the NFC check, an FK without cascade, and an `INSERT (status)` grant. Opening only the
  UPDATE policy's `WITH CHECK` still passes. That is expected: no update can change
  `analysis_target_id` (column grants + trigger), so the `WITH CHECK` is defense in depth.

## Coordination and open items

- **Migration version** `20261201223710` is provisional and needs the coordinator's confirmation. No
  other fetched branch uses a December version.
- **Constraint, grant and policy names** above need confirming with Shawn. **Columns, error codes
  and the text contract** need confirming with Aryan.
- **Deviation:** "unique `review_id`" is implemented as `unique (analysis_target_id, review_id)`.
  It is equally strong and closes the existence oracle described above.
- **Lost updates (for G-002):** two tabs editing one response are serialized by row locks, but the
  later write wins. If that matters, the API can update conditionally on the `updated_at` it read
  (`... where id = $1 and updated_at = $2`) and report a conflict on 0 rows.
- Shawn's direct security and concurrency coverage (e.g. two-session duplicate inserts) is separate;
  `run.sh` is unchanged.
