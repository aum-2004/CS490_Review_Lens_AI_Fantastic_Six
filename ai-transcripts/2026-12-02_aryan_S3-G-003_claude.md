# AI session — S3-G-003 Review response lifecycle API

- **Date:** 2026-12-02 (timestamps are UTC)
- **Author:** Aryan Modi (`aum-2004`)
- **Story:** S3-G-003 — Authenticated Review Response Lifecycle API (#154), Feature G
- **Tool:** Claude Code (Claude Opus 5.5)
- **Branch:** `feature/S3-G-003-response-api` (stacked on S3-G-001, #159)
- **Pull request:** [#163](https://github.com/aum-2004/CS490_Review_Lens_AI_Fantastic_Six/pull/163)

## Transcript scope and redaction

This file is the S3-G-003 portion of a longer Claude Code session (session `1d01a318`). Earlier
stories from the same session have their own files (S3-008, S3-018). It starts at "yes lets start
S3-G-003" and runs, in original order and unedited, through reading the contract, Deep's migration
and Neel's client, implementation, tests, mutation checks and the database run. It ends just before
the request to commit, because a transcript cannot contain its own creation.

- Exported with `scripts/export-session-log.py` (from the `chore/session-export-hook` branch).
  Thinking blocks are omitted, and detected secrets and email addresses (including synthetic test
  fixture emails) are replaced with `[REDACTED]`.
- Local paths are replaced: `[REPO]` (repository root), `[HOME]`, `[SCRATCHPAD]` (session temp
  folder), `[TMPDIR]`, `[CLAUDE_PROJECT_DIR]` and `[USER]`.
- No API keys, Supabase keys, database passwords or `.env` values appear in this portion. No
  production database, provider or paid call was made.

## Human review notes

### Accepted

- Stack the branch on #159 so the table exists for the database tests; merge only after #159 and
  #161, as the contract requires.
- Use Deep's exact 58 text vectors in the TypeScript tests for SQL/TS parity, and an explicit
  whitespace list checked against every code point and `String.prototype.trim()`.
- Use the database's spelling of the target id after the ownership check, so cursors, rows and
  responses always agree.
- Fail the whole page, rather than guess, when the database returns rows out of order, outside
  their branch, or in an unexpected form.

### Corrected during the session

- A row check accepted stored text that was valid but not normalized; it now requires the stored
  text to equal its normalized form (caught by a test).
- A mutation-check script restored the store from the wrong backup path, so mutations piled up;
  the file was restored from the real backup and the checks were rerun one at a time.
- Removed `// prettier-ignore` comments that had no effect.

### Limitations

- No authenticated Playwright test: there is no UI until S3-G-004 and S3-G-005.
- Route tests use an in-memory fake client; `tests/db/review-responses-api.test.sql` covers the
  database behavior it assumes, but no request went through a real PostgREST instance.

---

### User — 2026-12-02T20:01:02.734Z

yes lets start S3-G-003

### Tool call: `Bash` — 2026-12-02T20:01:05.343Z

```json
{
  "command": "cd \"[REPO]\" && git checkout main -q && git pull -q && git log --oneline -3 && git checkout -b feature/S3-G-003-response-api && wc -l docs/s3-feature-g-business-response-manager.md src/types/review-response.ts && ls src/services src/app/api/analysis-targets/\\[targetId\\]",
  "description": "Update main, create feature branch, list key files"
}
```

### Tool result — 2026-12-02T20:01:06.808Z

```
14d84a0 [S3-G-000] Establish Business Response Manager shared contract (#151)
30ad3b4 S3-019: Use Meaningful Export Names and Metadata (#150)
3acc9db S3-008: Clear Q&A history button and required history generation (#149)
Switched to a new branch 'feature/S3-G-003-response-api'
     541 docs/s3-feature-g-business-response-manager.md
      50 src/types/review-response.ts
     591 total
src/app/api/analysis-targets/[targetId]:
export
ingestion
questions
request-origin.ts
responses.ts
review-summary
reviews
route.ts
save-as

src/services:
README.md
analysis-targets
auth
ingestion
qa
reviews
```

### Tool call: `Read` — 2026-12-02T20:01:08.128Z

```json
{
  "file_path": "[REPO]/docs/s3-feature-g-business-response-manager.md"
}
```

### Tool result — 2026-12-02T20:01:08.360Z

````
1	# Sprint 3 Feature G: Business Response Manager shared contract
2	
3	**Coordination story:** S3-G-000
4	**Reviewed base:** `30ad3b4cbd0c830b2c8841962039311188feaf70` (`origin/main`, 2026-12-01)
5	**Status:** Proposed shared implementation contract; merge this setup before the six implementation stories branch.
6	
7	## Approval and scope authority
8	
9	The professor's written Discord approval is recorded at
10	[message 1577424530429976758](https://discord.com/channels/1534672546480259172/1556771292504391760/1577424530429976758):
11	
12	> It looks great. Can't wait to see it in action.
13	
14	This approval applies to the Feature G proposal supplied to the professor: authenticated users may
15	prepare and privately manage manually written responses to existing saved Google Maps reviews. It
16	does not authorize automatic Google Business Profile posting, AI response generation, new provider
17	calls, collaboration, notifications, report/export expansion, or response revision history.
18	
19	The application never claims that a response was externally posted or verified. Copying response
20	text and selecting `manually_posted` are user-reported workflow actions only.
21	
22	## Product and lifecycle rules
23	
24	- **G-BR-001:** Authenticate every response operation.
25	- **G-BR-002:** Derive the owner only from the trusted authenticated session; clients never supply
26	  an owner ID.
27	- **G-BR-003:** At both API and database boundaries, authorize the active analysis target and
28	  require each review and response to belong to that same target.
29	- **G-BR-004:** A persisted review has zero or one response, including under concurrent creation
30	  attempts.
31	- **G-BR-005:** Normalize and validate plain response text with the exact shared rules below;
32	  reject blank, invisible-only, invalid-control, invalid-Unicode, and oversized input.
33	- **G-BR-006:** Create every response as `draft`.
34	- **G-BR-007:** Allow list, edit, delete, and status changes among `draft`, `ready_to_post`, and
35	  `manually_posted`; `none` is derived for reviews without a response and is never persisted.
36	- **G-BR-008:** Persist responses across authenticated sessions.
37	- **G-BR-009:** A successful refresh retains responses for retained review IDs; a failed refresh
38	  preserves the last good dataset and responses; newly discovered reviews have no response.
39	- **G-BR-010:** Analysis-target deletion cascades through reviews to responses, while response
40	  deletion never deletes a review.
41	- **G-BR-011:** Save As creates independent review IDs and copies no responses.
42	- **G-BR-012:** Response work consumes no ingestion or Q&A quota and makes no provider, OpenAI,
43	  external-posting, or clipboard network call.
44	- **G-BR-013:** `manually_posted` is a user-reported workflow status only and is never represented
45	  as externally verified.
46	- **G-BR-014:** Response-status filters remain separate from Review Browser rating/date filters and
47	  Q&A state.
48	- **G-BR-015:** Counts use the complete current owned persisted review dataset and complete response
49	  collection, never a visible page, filtered subset, or LLM output.
50	
51	A normalized response-text change resets status to `draft` in the database. A same-normalized-text
52	update does not reset status. Status-only updates may move between any persisted statuses. Last
53	successful write wins across independent sessions; the workspace controller serializes its own
54	mutations, and no historical revision log is added.
55	
56	These rule numbers are canonical for all six implementation stories. They apply together with the
57	still-applicable Sprint 1 and Sprint 3 rules listed in those stories. Existing target, review,
58	ingestion, Q&A, export, authentication, and deployment behavior remains unchanged except for the
59	narrow integration owned by S3-G-005.
60	
61	## Shared TypeScript contract
62	
63	`src/types/review-response.ts` is the only shared type source for Feature G:
64	
65	- `ResponseStatus`
66	- `ReviewResponse`
67	- `ResponseStatusFilter`
68	- `CreateReviewResponseInput`
69	- `UpdateReviewResponseInput`
70	- `ReviewResponseList`
71	- `ReviewResponseMutationResult`
72	- `ReviewResponseErrorCode`
73	- `ReviewResponseError`
74	
75	IDs are UUID strings. Timestamps are valid ISO date-time strings. Runtime boundaries must validate
76	these facts; TypeScript types alone are not validation. The setup module intentionally exports no
77	runtime values or placeholder behavior.
78	
79	## Text normalization and validation
80	
81	The server and SQL migration must implement the same rules. Feature G must not change existing
82	review or target validation globally.
83	
84	Validation proceeds in this exact order:
85	
86	1. Verify the input is a string.
87	2. Before trimming, reject unpaired UTF-16 surrogates, NUL, control code points U+0001 through
88	   U+001F except TAB U+0009, LF U+000A, and CR U+000D, and U+007F through U+009F. This ordering
89	   means prohibited U+000B and U+000C remain invalid even at the beginning or end of input.
90	3. Normalize only by removing leading and trailing code points in the explicit whitespace set
91	   below. Do not NFC/NFKC-normalize, collapse internal whitespace, strip meaningful internal
92	   characters, or interpret the value as HTML or Markdown.
93	4. Validate that the normalized value contains 1 through 4,000 Unicode code points. JavaScript
94	   counts with `Array.from(value).length`; PostgreSQL counts the stored UTF-8 value with
95	   `char_length`.
96	5. Reject normalized content consisting only of the whitespace set plus format invisibles U+200B
97	   (zero-width space), U+200C (zero-width non-joiner), U+200D (zero-width joiner), U+2060 (word
98	   joiner), and U+FEFF (BOM/zero-width no-break space). Preserve these characters when the response
99	   also contains visible content.
100	
101	The shared whitespace set is U+0009 through U+000D, U+0020, U+00A0, U+1680, U+2000 through
102	U+200A, U+2028, U+2029, U+202F, U+205F, U+3000, and U+FEFF. JavaScript may use `String.trim()`
103	only while tests prove it matches this enumerated set; SQL must encode the same set explicitly.
104	
105	Valid surrogate pairs, including emoji, count as one code point. Reject invalid input rather than
106	silently deleting or replacing it. In particular,
107	`src/services/reviews/storable-text.ts` is not compatible because it removes NUL and repairs lone
108	surrogates; Feature G must use its own narrowly scoped validator.
109	
110	The database must enforce the equivalent ordered rules for every value representable as PostgreSQL
111	`text`, including direct authenticated writes that bypass the API. PostgreSQL cannot represent NUL
112	or unpaired UTF-16 surrogates; request/server tests must prove those are rejected before the database
113	boundary, while SQL tests must not attempt to construct impossible stored values. Database status
114	reset compares the newly normalized persisted text with the existing normalized persisted text.
115	
116	Tests must cover every boundary, emoji/multibyte text, CR/LF/TAB, multiline text, each invisible,
117	invisible-only mixtures, disallowed controls, unpaired surrogates, 4,000 code points, and 4,001 code
118	points. Deep and Aryan must compare SQL and TypeScript vectors before their PRs merge.
119	
120	## Database contract
121	
122	S3-G-001 owns one new forward migration. The coordinator reserves
123	`20261202000000_create_review_responses.sql` for Deep (`shahdp2`). No other story may use this
124	version, and S3-G-000 does not create or apply it. The reservation was checked against every
125	migration on `main`, fetched remote refs, and the active PR list on 2026-12-01. Recheck immediately
126	before creating the migration.
127	
128	`public.review_responses` has:
129	
130	| Column               | Contract                                                         |
131	| -------------------- | ---------------------------------------------------------------- |
132	| `id`                 | UUID primary key, database-generated, immutable                  |
133	| `analysis_target_id` | UUID not null, immutable                                         |
134	| `review_id`          | UUID not null, immutable and globally unique                     |
135	| `response_text`      | TEXT not null, normalized and validated as above                 |
136	| `status`             | TEXT not null, default `draft`, allowed-value check              |
137	| `created_at`         | TIMESTAMPTZ not null, database-generated, immutable              |
138	| `updated_at`         | TIMESTAMPTZ not null, database-generated and database-maintained |
139	
140	The migration adds the necessary unique parent key on `public.reviews (analysis_target_id, id)` if
141	absent, then uses `(analysis_target_id, review_id)` as a composite foreign key to that same pair
142	with `ON DELETE CASCADE`. It must not replace review rows, change review content, weaken review RLS,
143	or alter ingestion reconciliation. Add an index supporting target listing in stable
144	`created_at, id` order.
145	
146	RLS derives the owner through `public.analysis_targets`. Revoke broad `anon` and `authenticated`
147	privileges before granting only authenticated `SELECT`, `INSERT`, `UPDATE`, and `DELETE` operations
148	needed by the feature. Column grants must prevent client-chosen IDs, timestamps, initial status,
149	and association/FK changes. No role receives `TRUNCATE`. Direct database access must enforce every
150	invariant even when the API is bypassed.
151	
152	The database owns status reset and timestamp maintenance. The trigger/function must use qualified
153	names and a safe `search_path`; avoid `SECURITY DEFINER` unless a specific reviewed need is proven.
154	
155	## HTTP API contract
156	
157	Base route: `/api/analysis-targets/[targetId]/review-responses`.
158	
159	| Operation                                                         | Success response                                                                        |
160	| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
161	| `GET` base with optional `?cursor=...`                            | `200 {success:true,data:{targetId,responses:ReviewResponse[],nextCursor:string\|null}}` |
162	| `POST` base with `{reviewId,responseText}`                        | `201 {success:true,data:{targetId,response}}`                                           |
163	| `PATCH /[responseId]` with exactly `{responseText}` or `{status}` | `200 {success:true,data:{targetId,response}}`                                           |
164	| `DELETE /[responseId]`                                            | `200 {success:true,data:{targetId,responseId}}`                                         |
165	
166	All routes authenticate before child access, prove the target is owned, scope every query and
167	mutation by target and resource ID, use the session-scoped client, and return existing private
168	`no-store` headers. Mutations follow the existing `browserOriginAllowed` convention, including
169	DELETE. Routes use `successResponse`/`errorResponse` and sanitized category-only logging.
170	
171	Mutation bodies have a 64 KiB raw-byte maximum enforced while reading the body, before JSON parsing.
172	Reject non-JSON content, malformed JSON, arrays, null, unknown keys, wrong types, and combined or
173	empty PATCH input with `400`. Do not rely on `Content-Length` alone. Never log request text.
174	
175	Required errors:
176	
177	- Existing `401` authentication behavior.
178	- `404 TARGET_NOT_FOUND` for foreign, missing, or malformed targets.
179	- `404 REVIEW_NOT_FOUND` for foreign, missing, malformed, or target-mismatched reviews.
180	- `404 RESPONSE_NOT_FOUND` for foreign, missing, malformed, or target-mismatched responses.
181	- `409 RESPONSE_EXISTS` for duplicate creation; never upsert.
182	- `400 INVALID_CURSOR` for any malformed, noncanonical, oversized, repeated-query, or
183	  target-mismatched cursor. This response is sanitized and does not disclose decoded cursor fields.
184	- Other `400` responses for invalid request bodies or response text/status.
185	- Sanitized `500` responses for other failures, with no SQL, stack, provider, identifier, or response
186	  text disclosure.
187	
188	### HTTP list pagination
189	
190	GET is cursor-paginated over the ascending keyset `(created_at, id)` and never uses an offset. The
191	first request omits `cursor`; each later request supplies the preceding page's `nextCursor`. Each
192	HTTP page emits at most 100 responses and its complete serialized UTF-8 JSON envelope must be no
193	larger than 2 MiB (2,097,152 bytes). The route measures the actual final serialization, including
194	all keys, punctuation, escapes, IDs, timestamps, response text, and `nextCursor`, and reduces the
195	emitted row count when needed. It never returns an oversized envelope and imposes no maximum on the
196	total response collection.
197	
198	G-003 obtains the keyset through the authenticated session-scoped Supabase client. For every
199	cursor-bearing position it uses these two target-scoped, independently ordered query shapes with
200	structured `.eq()`, `.gt()`, `.order()`, and `.limit()` filters:
201	
202	1. rows with `analysis_target_id = targetId`, `created_at = cursor.createdAt`, and
203	   `id > cursor.id`, ordered by `id ASC`; and
204	2. rows with `analysis_target_id = targetId` and `created_at > cursor.createdAt`, ordered by
205	   `created_at ASC, id ASC`.
206	
207	It combines the two streams in ascending `(created_at, id)` order and gathers up to 101 rows, so the
208	route can determine whether another row exists beyond a full 100-row HTTP page. The initial request
209	uses the same target-scoped ordering and branch-aware fill behavior without a cursor predicate. No
210	query uses a raw `.or()`/filter expression, string interpolation, offset/range pagination, service
211	role, or new RPC.
212	
213	Database/PostgREST result limits may return fewer rows than requested. Each query branch therefore
214	tracks and advances its own keyset continuation; a non-empty short result never proves that branch
215	or the complete list is exhausted. The equal-timestamp branch continues from its last UUID. The
216	greater-timestamp branch continues from its last `(created_at, id)` using the same two structured
217	query shapes. A branch is exhausted only after its next structured continuation query returns zero
218	rows. G-003 fills each branch until it has enough candidates for the 101-row merged lookahead or is
219	explicitly exhausted, and it never advances one branch from a row returned only by the other. This
220	prevents configured result caps or short database pages from silently omitting records.
221	
222	If the 2 MiB limit requires fewer emitted rows, any fetched-but-unemitted row also proves another
223	page exists.
224	`nextCursor` is generated from the last emitted row, never the last fetched row. It is `null` only
225	when both query streams are explicitly exhausted after the last emitted row. The text contract
226	guarantees one valid row can fit; an invariant violation that prevents even one row from fitting
227	fails safely rather than returning an oversized or empty non-advancing page.
228	
229	The keyset predicate is logically:
230	
231	```text
232	created_at > cursor.createdAt
233	OR (created_at = cursor.createdAt AND id > cursor.id)
234	```
235	
236	Both values are passed through the session-scoped database client's structured filter API; they are
237	never interpolated into SQL or a filter string. Equal timestamps are disambiguated by UUID. The
238	route retains the exact database timestamp text and precision used for the emitted row and cursor;
239	it must not round-trip `created_at` through JavaScript `Date` or truncate fractional seconds.
240	
241	### Cursor format and validation
242	
243	The cursor is opaque to callers. Its exact encoding is unpadded RFC 4648 base64url of UTF-8 JSON in
244	this canonical property order and with no extra whitespace:
245	
246	```text
247	{"v":1,"targetId":"<canonical-lowercase-uuid>","createdAt":"<exact-database-rfc3339-timestamp>","id":"<canonical-lowercase-uuid>"}
248	```
249	
250	The encoded cursor is 1 through 512 ASCII characters and may contain only `A-Z`, `a-z`, `0-9`, `_`,
251	and `-`; padding is forbidden. The server rejects repeated `cursor` query parameters, an empty value,
252	invalid alphabet or length, decoding errors, invalid UTF-8/JSON, arrays/null, a version other than
253	integer `1`, missing/extra/duplicate/reordered keys, noncanonical UUIDs, or an invalid timestamp.
254	UUIDs must match lowercase `8-4-4-4-12` hexadecimal form. The timestamp must represent a real UTC
255	date/time (no leap second) in `YYYY-MM-DDTHH:mm:ss`, optionally followed by one through six decimal
256	fraction digits, and ending in `Z` or `+00:00`. After typed validation, the server recreates the
257	canonical JSON and base64url value and requires exact equality with the supplied cursor. This
258	canonical re-encoding check rejects alternate encodings, whitespace, property reordering, and
259	duplicate-key representations. The 512-character encoded limit also bounds decoded input to 384
260	bytes before JSON validation.
261	
262	`createdAt` is the unchanged timestamp string received for that database row, including all
263	fractional-second precision, and is used as a typed `timestamptz` comparison value. The cursor's
264	`targetId` must exactly equal the requested target. After normal authentication and independent
265	requested-target ownership verification, any target mismatch or other cursor defect returns
266	`400 INVALID_CURSOR`. A missing or foreign requested target still follows the existing safe
267	`404 TARGET_NOT_FOUND` rule. The cursor never supplies ownership, identity, or authorization; every
268	HTTP page independently authenticates the session and verifies the requested target before reading
269	response rows. Private `no-store` headers and sanitized category-only logging apply to every page.
270	
271	Mutations return the persisted database row as the source of truth. Races with deletion map to the
272	relevant safe 404.
273	
274	## Browser API client contract
275	
276	S3-G-004 owns `src/lib/api/review-responses.ts` with these named exports:
277	
278	```ts
279	loadReviewResponses(targetId: string, signal?: AbortSignal): Promise<ReviewResponse[]>
280	createReviewResponse(
281	  targetId: string,
282	  input: CreateReviewResponseInput,
283	  signal?: AbortSignal,
284	): Promise<ReviewResponse>
285	updateReviewResponse(
286	  targetId: string,
287	  responseId: string,
288	  input: UpdateReviewResponseInput,
289	  signal?: AbortSignal,
290	): Promise<ReviewResponse>
291	deleteReviewResponse(
292	  targetId: string,
293	  responseId: string,
294	  signal?: AbortSignal,
295	): Promise<void>
296	```
297	
298	Every request uses same-origin credentials, `no-store`, encoded path segments, and the supplied
299	signal. `loadReviewResponses` preserves its public signature but repeatedly requests pages until a
300	validated page returns `nextCursor: null`; it then returns the complete collection. It forwards the
301	same `AbortSignal` to every page request and stops immediately on cancellation.
302	
303	For every page, the client validates the success envelope, exact target identity, response shape,
304	UUIDs, ISO timestamps, target/review associations, status values, and ascending `(createdAt, id)`
305	ordering. Ordering validation must preserve database timestamp precision rather than relying on a
306	lossy JavaScript `Date` conversion. The client applies the same bounded, canonical base64url/JSON
307	structural checks to each non-null `nextCursor`, verifies its target ID, and requires its
308	`(createdAt,id)` tuple to equal the last response emitted on that page and to be strictly greater
309	than the cursor tuple used for the request. A non-null cursor on an empty page is invalid. Across the
310	whole load it rejects duplicate response IDs, duplicate review IDs, tuple regressions, malformed or
311	over-512-character cursors, a repeated cursor, or any non-advancing cursor. It validates every new
312	cursor before issuing the next request. Create validates the expected review association; update
313	validates the expected response identity, while the controller also verifies the selected review.
314	Delete validates the returned target and response ID.
315	
316	If any page fails HTTP, envelope, identity, ordering, duplicate, or cursor validation, the entire
317	load rejects. The client never returns a partial collection, applies arbitrary truncation, or lets
318	the manager display partial counts as complete. Keyset pagination prevents the offset-deletion skip
319	identified in review: deleting an earlier row between requests does not shift later rows past the
320	cursor. Independent HTTP requests do not form a transactionally consistent snapshot, so concurrent
321	inserts, updates, and deletes may still change what later pages observe. Existing controller
322	server-row reconciliation, account/target request epochs, abort handling, and stale-response guards
323	remain required.
324	
325	The shared type module defines this exact type-only browser error contract:
326	
327	```ts
328	type ReviewResponseErrorCode =
329	  | "AUTHENTICATION_REQUIRED"
330	  | "TARGET_NOT_FOUND"
331	  | "REVIEW_NOT_FOUND"
332	  | "RESPONSE_NOT_FOUND"
333	  | "RESPONSE_EXISTS"
334	  | "INVALID_CURSOR"
335	  | "VALIDATION_ERROR"
336	  | "NETWORK_ERROR"
337	  | "UNEXPECTED_ERROR";
338	
339	interface ReviewResponseError extends Error {
340	  readonly name: "ReviewResponseError";
341	  readonly code: ReviewResponseErrorCode;
342	  readonly status: number | null;
343	  readonly message: string;
344	}
345	```
346	
347	S3-G-004 exports a runtime `ReviewResponseError` class from the browser API module that implements
348	this interface. `status` is the HTTP status when a response exists and `null` for network or other
349	pre-response failures. `message` is a bounded, sanitized user-facing message selected by the client,
350	never untrusted server diagnostics. The client maps `401` to `AUTHENTICATION_REQUIRED`; the three
351	safe `404` categories to their matching codes; duplicate `409` to `RESPONSE_EXISTS`; server
352	`400 INVALID_CURSOR` to `INVALID_CURSOR`; other contract validation and `400` failures to
353	`VALIDATION_ERROR`; fetch failures without an HTTP response to `NETWORK_ERROR`; and malformed
354	success/error envelopes or other failures to `UNEXPECTED_ERROR`.
355	This stable taxonomy lets S3-G-005 distinguish conflicts, authentication, unavailable resources,
356	validation, and unexpected/network failures without parsing message text.
357	
358	Cancellation remains the original recognizable abort (`DOMException` with name `AbortError`, or
359	the platform-equivalent abort reason) and is not wrapped in `ReviewResponseError` or displayed as a
360	generic navigation failure. The client never exposes server diagnostics or reads unbounded error
361	text.
362	
363	## Frontend component and helper contracts
364	
365	S3-G-004 owns `ResponseEditor`:
366	
367	```ts
368	type ResponseEditorProps = {
369	  review: ReviewDisplay;
370	  response: ReviewResponse | null;
371	  pending: boolean;
372	  error: string | null;
373	  onSave(text: string): Promise<void>;
374	  onDelete(): Promise<void>;
375	  onClose(): void;
376	};
377	```
378	
379	It owns draft, confirmation, copy, and unsaved-close UX, not persisted collection state. It copies
380	only persisted response text and makes no posting/network claim.
381	
382	All persistence callbacks passed by the S3-G-005 controller resolve only after the server operation
383	succeeds, the returned persisted identity/association is validated, and controller state is
384	reconciled to that source-of-truth row (or confirmed deletion). They reject when any operation or
385	reconciliation fails. Editors and status controls must safely handle rejection, retain valid user
386	drafts and prior persisted state as appropriate, keep errors visible, and never announce or render a
387	successful save, delete, or status change before the callback resolves.
388	
389	S3-G-004 extends `ReviewBrowser` and `ReviewList` with the optional prop
390	`renderResponseAction?: (review: ReviewDisplay) => ReactNode`. Existing callers remain valid and
391	rating/date filtering is unchanged. The full list must expose the action; if the preview exposes it,
392	duplicate controls for the same review need distinct accessible context.
393	
394	S3-G-006 owns these named pure helpers and controlled leaves:
395	
396	```ts
397	filterResponseReviews(
398	  reviews: ReviewDisplay[],
399	  responses: ReviewResponse[],
400	  filter: ResponseStatusFilter,
401	): ReviewDisplay[]
402	
403	getResponseStatistics(
404	  reviews: ReviewDisplay[],
405	  responses: ReviewResponse[],
406	): {
407	  total: number;
408	  none: number;
409	  draft: number;
410	  readyToPost: number;
411	  manuallyPosted: number;
412	}
413	
414	ResponseStatusFilter props:
415	  value: ResponseStatusFilter
416	  onChange(value: ResponseStatusFilter): void
417	  disabled?: boolean
418	
419	ResponseStatistics props:
420	  counts: ReturnType<typeof getResponseStatistics>
421	
422	ResponseStatusControl props:
423	  status: ResponseStatus
424	  pending: boolean
425	  onChange(status: ResponseStatus): Promise<void>
426	```
427	
428	Helpers preserve review order, do not mutate inputs, operate in O(n+m), ignore orphans for counts,
429	and defensively avoid duplicate inflation. The controller reports inconsistent input. Components
430	hold no independent server state and perform no network calls.
431	
432	S3-G-005 owns `ResponseWorkspace`, `ResponseManager`, controller/hook modules, and the narrow
433	`ProtectedTargetWorkspace` integration. The proposed wrapper props are
434	`userId: string`, `targetId: string`, and `reviews: ReviewDisplay[]`. It owns one collection keyed by
435	account and target, the selected review, serialized mutation state, error/retry state, request
436	epochs/abort guards, and server-row reconciliation. It must not remount `ReviewBrowser` for a
437	same-target refresh; the existing account-plus-target key and filters remain intact.
438	
439	## File ownership and merge dependencies
440	
441	| Story    | Owner                 | Exclusive files/responsibility                                 | Review                       |
442	| -------- | --------------------- | -------------------------------------------------------------- | ---------------------------- |
443	| S3-G-000 | Coordinator           | this contract, shared type-only module, setup transcript       | independent setup review     |
444	| S3-G-001 | Deep (`shahdp2`)      | reserved migration, persistence DB test                        | Shawn + independent reviewer |
445	| S3-G-002 | Shawn (`shawnd121`)   | security DB test and coordinated concurrency test              | Deep + independent reviewer  |
446	| S3-G-003 | Aryan (`aum-2004`)    | response routes, services, server validation, API tests        | Neel + Shawn                 |
447	| S3-G-004 | Neel (`neel-0064`)    | browser client, editor, optional browser/list extension, tests | Aryan + Shawn                |
448	| S3-G-005 | Melissa (`ms-00star`) | workspace/controller/manager integration and E2E               | Neel + Shawn                 |
449	| S3-G-006 | Bansi (`Bansi3756`)   | filters/statistics/status leaves and pure helpers              | Melissa + Shawn              |
450	
451	No developer edits a peer's owned files without an explicit coordinated contract change. New
452	modules may use mocked props/interfaces while dependencies are under review, but production code
453	must not contain missing imports, runtime stubs, duplicate implementations, or placeholder data.
454	
455	### Revised pagination requirements for story creation
456	
457	The original story-prompt attachment remains verbatim project history. The eventual GitHub issue
458	descriptions and acceptance criteria must incorporate this reviewed correction in addition to those
459	prompts:
460	
461	- **S3-G-003 (Aryan):** implement the cursor contract, 100-row maximum, measured 2 MiB complete
462	  envelope limit, exact keyset ordering, the two structured target-scoped Supabase query shapes and
463	  branch-aware continuation above, strict target-bound cursor validation, and per-page
464	  authentication/ownership. API tests must cover more than 1,000 saved responses; maximum-length
465	  Unicode and JSON-escaped response text; actual serialized UTF-8 envelope byte measurement; equal
466	  `created_at` timestamps with distinct UUIDs; deletion of an earlier row between page requests;
467	  malformed and foreign-target cursors; authentication and ownership verification on every page;
468	  correct last-emitted-row `nextCursor` generation and `null` termination; and simulated database
469	  result truncation/short pages proving surviving records are neither skipped nor silently omitted.
470	- **S3-G-004 (Neel):** keep `loadReviewResponses(targetId, signal?)` returning the complete array by
471	  collecting validated HTTP pages. Client tests must cover successful multi-page collection; a
472	  later-page failure; cross-page duplicate response and review IDs; wrong target identity; repeated
473	  and non-advancing cursors; cancellation during pagination; and complete results without arbitrary
474	  truncation.
475	
476	Merge order:
477	
478	1. S3-G-000 merges first. Every developer branches from its exact reviewed commit (or temporarily
479	   from that exact setup commit while CI is pending, then synchronizes with `main`).
480	2. S3-G-001 and S3-G-002 establish and verify the secure database boundary. S3-G-003 may develop
481	   against mocks in parallel but cannot expose the route on `main` before both pass.
482	3. S3-G-006 is an isolated leaf and may merge immediately after S3-G-000, before G-004/G-005, when
483	   its tests pass and no incomplete UI is exposed.
484	4. S3-G-004 may develop against the fixed contract and merge after the API/security prerequisites.
485	5. S3-G-005 is the final integration and imports the merged G-004 and G-006 modules. Its final
486	   acceptance requires G-001 through G-004 and G-006.
487	
488	## Current repository reconciliation
489	
490	- Existing response helpers already provide the agreed success/error envelopes and private
491	  `no-store` headers.
492	- Existing `browserOriginAllowed` is the mutation-origin convention to reuse.
493	- `ReviewBrowser` currently accepts only `reviews`; the optional render prop is additive and keeps
494	  all current callers compiling.
495	- `ProtectedTargetWorkspace` currently loads reviews only after target ownership and keys live
496	  ingestion state by account and target. S3-G-005 must preserve that boundary and key.
497	- The current review schema has stable UUID IDs and target association but no composite unique
498	  parent key on `(analysis_target_id, id)`; S3-G-001 owns adding the minimal key needed by the
499	  same-target composite foreign key.
500	- Existing refresh reconciliation updates retained review rows in place and preserves IDs. Existing
501	  failed-refresh behavior preserves the last good dataset. Feature G must test these claims rather
502	  than rewrite ingestion.
503	- Existing Save As creates new review IDs. Feature G adds no response-copy behavior.
504	- The existing storable-review text helper is deliberately not reused, as documented above.
505	- `ResponseStatusFilter` is both a shared type and a component name. Component files must use a
506	  type-only import or alias so the two declarations do not collide.
507	
508	No material contradiction was found between the approved proposal and current `main`. Any later
509	schema, API, or component discovery that requires changing this shared contract must stop the
510	affected work and return to team/professor review rather than silently changing scope.
511	
512	## Source of truth and release gates
513	
514	| Concern                            | Source of truth                                             |
515	| ---------------------------------- | ----------------------------------------------------------- |
516	| Approved product scope             | Discord approval linked above plus this reviewed contract   |
517	| Shared data shapes                 | `src/types/review-response.ts`                              |
518	| Persistence and RLS                | S3-G-001 forward migration after security review            |
519	| API behavior                       | this document, then S3-G-003 tests/implementation           |
520	| Client/editor interface            | this document, then S3-G-004 exports                        |
521	| Status/filter/statistics interface | this document, then S3-G-006 exports                        |
522	| Workspace state/integration        | this document, then S3-G-005 controller                     |
523	| Repository quality gates           | `.github/workflows/ci.yml`, `docs/changed-code-coverage.md` |
524	
525	S3-020/#126 remains open until Feature G and every other mandatory Sprint 3 capability are merged,
526	deployed, and verified on the final public deployment. This setup performs no deployment, remote
527	migration, paid request, production write, or feature implementation.
528	
529	## Existing dependency-audit follow-up
530	
531	The setup's read-only audit found two vulnerabilities already present in the reviewed base lockfile:
532	
533	- Critical `cross-spawn@7.0.6` (`GHSA-ghv9-86vm-4v8m`), reached only through development tooling
534	  (`eslint` and Jest's `execa` path).
535	- High `ws@8.22.1` (`GHSA-37g9-w4hg-h9qr`), reached only through the development dependency
536	  `jest-environment-jsdom`/`jsdom`.
537	
538	`npm audit --omit=dev` reported zero production vulnerabilities. Both versions predate S3-G-000 on
539	`origin/main`; this setup adds or upgrades no dependency and leaves `package.json` and
540	`package-lock.json` unchanged. Remediation is a separately reviewed dependency-maintenance concern.
541	Do not run `npm audit fix` or fold dependency changes into G-000.
542	
````

### Tool call: `Read` — 2026-12-02T20:01:08.577Z

```json
{
  "file_path": "[REPO]/src/types/review-response.ts"
}
```

### Tool result — 2026-12-02T20:01:08.646Z

```
1	export type ResponseStatus = "draft" | "ready_to_post" | "manually_posted";
2	
3	export type ReviewResponse = {
4	  id: string;
5	  analysisTargetId: string;
6	  reviewId: string;
7	  responseText: string;
8	  status: ResponseStatus;
9	  createdAt: string;
10	  updatedAt: string;
11	};
12	
13	export type ResponseStatusFilter = "all" | "none" | ResponseStatus;
14	
15	export type CreateReviewResponseInput = {
16	  reviewId: string;
17	  responseText: string;
18	};
19	
20	export type UpdateReviewResponseInput =
21	  { responseText: string; status?: never } | { status: ResponseStatus; responseText?: never };
22	
23	export type ReviewResponseList = {
24	  targetId: string;
25	  responses: ReviewResponse[];
26	  nextCursor: string | null;
27	};
28	
29	export type ReviewResponseMutationResult = {
30	  targetId: string;
31	  response: ReviewResponse;
32	};
33	
34	export type ReviewResponseErrorCode =
35	  | "AUTHENTICATION_REQUIRED"
36	  | "TARGET_NOT_FOUND"
37	  | "REVIEW_NOT_FOUND"
38	  | "RESPONSE_NOT_FOUND"
39	  | "RESPONSE_EXISTS"
40	  | "INVALID_CURSOR"
41	  | "VALIDATION_ERROR"
42	  | "NETWORK_ERROR"
43	  | "UNEXPECTED_ERROR";
44	
45	export interface ReviewResponseError extends Error {
46	  readonly name: "ReviewResponseError";
47	  readonly code: ReviewResponseErrorCode;
48	  readonly status: number | null;
49	  readonly message: string;
50	}
51	
```

### Assistant — 2026-12-02T20:01:11.094Z

Now the existing route conventions, and Deep's migration from #159 for the real schema and error codes.

### Tool call: `Bash` — 2026-12-02T20:01:12.586Z

```json
{
  "command": "cd \"[REPO]\" && D='src/app/api/analysis-targets/[targetId]'; cat \"$D/responses.ts\" \"$D/request-origin.ts\"; echo ======; cat \"$D/questions/route.ts\"; echo =====; ls src/services/qa src/services/analysis-targets src/lib/api src/lib/http 2>/dev/null; ls src/lib",
  "description": "Read route helpers and questions route"
}
```

### Tool call: `Bash` — 2026-12-02T20:01:14.292Z

```json
{
  "command": "cd \"[REPO]\" && gh pr view 159 --json headRefName,files,statusCheckRollup,reviewDecision -q '\"\\(.headRefName) \\(.reviewDecision)\\n\\([.files[].path]|join(\"\\n\"))\"'; git fetch -q origin pull/159/head:pr-159 && git show pr-159:supabase/migrations/20261202000000_create_review_responses.sql",
  "description": "Fetch PR #159 and show its migration"
}
```

### Tool result — 2026-12-02T20:01:14.717Z

```
import { NextResponse } from "next/server";

/** Shared by the target child routes so every denial has exactly the same shape (S1-013). */
export const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };

export function errorResponse(
  status: number,
  code: string,
  message: string,
  fieldErrors?: Record<string, string>,
) {
  return NextResponse.json(
    { success: false, error: { code, message, ...(fieldErrors ? { fieldErrors } : {}) } },
    { status, headers: PRIVATE_HEADERS },
  );
}

/** Missing, foreign, and malformed target ids all get this one response. */
export function targetNotFoundResponse() {
  return errorResponse(404, "TARGET_NOT_FOUND", "Analysis target not found.");
}

export function successResponse(status: number, data: unknown) {
  return NextResponse.json({ success: true, data }, { status, headers: PRIVATE_HEADERS });
}

/** Logs only the operation and an error category: no input, ids, or provider details. */
export function logFailure(operation: string, error: unknown) {
  const category =
    typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
      ? error.code
      : "UNEXPECTED_ERROR";
  console.error("Analysis target child operation failed", { operation, category });
}
import type { NextRequest } from "next/server";

/**
 * True unless a browser sent the request from another site. Used by state-changing routes that take
 * no JSON body (DELETE), where the JSON content-type requirement does not apply.
 */
export function browserOriginAllowed(request: NextRequest) {
  if (request.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = request.headers.get("origin");
  if (!origin) return true; // Non-browser clients still need a verified session and ownership.
  try {
    const url = new URL(origin);
    // Next may normalize the internal URL to localhost. Like Server Actions, compare
    // Origin to the browser-facing Host (or the deployment proxy's forwarded Host).
    const host =
      request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ??
      request.headers.get("host") ??
      request.nextUrl.host;
    return (url.protocol === "http:" || url.protocol === "https:") && url.host === host;
  } catch {
    return false;
  }
}
======
import type { NextRequest } from "next/server";
import { requireApiUser } from "@/services/auth/access-control";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  getOwnedTargetOrThrow,
  TargetNotFoundError,
} from "@/services/analysis-targets/target-ownership";
import { answerQuestion } from "@/services/qa/answer-question";
import { buildReviewDatasetContext, ReviewContextError } from "@/services/qa/review-context";
import {
  createOpenAiQaModel,
  QaModelError,
  readOpenAiQaConfig,
} from "@/services/qa/openai-qa-client";
import { reserveQuestionQuota, QuestionQuotaError } from "@/services/qa/question-quota";
import { QaPromptError } from "@/services/qa/system-prompt";
import { QaBudgetError } from "@/services/qa/token-budget";
import { QaResponseError } from "@/services/qa/qa-response";
import { QaInputValidationError } from "@/services/qa/qa-request";
import { responseCitations } from "@/lib/qa/citations";
import {
  clearQaHistory,
  listQaHistory,
  QaHistoryError,
  readQaHistoryGeneration,
  recordQaExchange,
  type QaHistoryOutcome,
} from "@/services/qa/qa-history";
import {
  reviewQuestionSchema,
  QUESTION_REQUIRED_MESSAGE,
  QUESTION_LENGTH_MESSAGE,
} from "@/lib/validation/review-question";
import { readJsonBodyWithLimit } from "../reviews/review-input";
import { errorResponse, logFailure, successResponse, targetNotFoundResponse } from "../responses";
import { browserOriginAllowed } from "../request-origin";

export async function POST(
  request: NextRequest,
  ctx: RouteContext<"/api/analysis-targets/[targetId]/questions">,
) {
  const auth = await requireApiUser();
  if (auth.response) return auth.response;
  const { targetId } = await ctx.params;
  try {
    // Deny foreign/missing targets before reading input. The real builder independently
    // rechecks cookie identity and ownership before retrieving fresh persisted evidence.
    const client = await createSupabaseServerClient();
    await getOwnedTargetOrThrow(client, targetId, auth.user.id);
    // Requiring JSON also prevents cross-origin browser forms from triggering paid calls.
    const mediaType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
    if (mediaType !== "application/json") {
      return errorResponse(415, "INVALID_CONTENT_TYPE", "Send the question as JSON.");
    }
    const body = await readJsonBodyWithLimit(request, 16_384);
    const parsed = body.ok ? reviewQuestionSchema.safeParse(body.body) : null;
    if (!parsed?.success) {
      return errorResponse(
        400,
        "INVALID_QUESTION",
        "Enter a question about this target's reviews, using at most 2,000 characters.",
        parsed && !parsed.success
          ? {
              question: parsed.error.issues.some(
                (issue) => issue.path[0] === "question" && issue.code === "too_big",
              )
                ? QUESTION_LENGTH_MESSAGE
                : QUESTION_REQUIRED_MESSAGE,
            }
          : undefined,
      );
    }
    // S3-008: read before answering, so an answer is not saved if the history is cleared meanwhile.
    const historyGeneration = await readHistoryGeneration(client, targetId);
    const callModel = createOpenAiQaModel();
    const result = await answerQuestion(targetId, parsed.data.question, {
      buildReviewDatasetContext,
      callModel: async (modelRequest) => {
        // Context/prompt must succeed first. Disabled/misconfigured Q&A consumes no slot.
        readOpenAiQaConfig();
        await reserveQuestionQuota(client);
        // Neither the token-count request nor generation can run without a durable slot.
        return callModel(modelRequest);
      },
    });
    const outcome: QaHistoryOutcome = result.outcome.startsWith("declined_")
      ? "out_of_scope"
      : (result.outcome as QaHistoryOutcome);
    // Already validated against the active target's evidence by parseQaModelReply.
    const citedReviewIds = responseCitations(result.outcome, result.citedReviewIds);
    return successResponse(200, {
      targetId: result.targetId,
      outcome,
      answer: result.answer,
      citedReviewIds,
      // S3-008: without the generation the save cannot be checked against a clear, so the answer
      // is shown but not saved.
      history:
        historyGeneration === null
          ? { saved: false as const, reason: "QA_HISTORY_UNAVAILABLE" }
          : await saveToHistory(client, {
              targetId: result.targetId,
              question: parsed.data.question,
              outcome,
              answer: result.answer,
              citedReviewIds,
              promptVersion: result.promptVersion,
              historyGeneration,
            }),
    });
  } catch (error) {
    logFailure("ask-question", error);
    if (error instanceof TargetNotFoundError) return targetNotFoundResponse();
    if (error instanceof QaInputValidationError) {
      if (error.code === "QA_REQUEST_TOO_LARGE")
        return errorResponse(413, error.code, error.message);
      return errorResponse(400, "INVALID_QUESTION", error.message, {
        question:
          error.code === "QA_QUESTION_TOO_LONG"
            ? QUESTION_LENGTH_MESSAGE
            : QUESTION_REQUIRED_MESSAGE,
      });
    }
    if (error instanceof QuestionQuotaError) {
      const response = errorResponse(
        error.code === "QA_DAILY_LIMIT" ? 429 : 503,
        error.code,
        error.message,
      );
      if (error.code === "QA_DAILY_LIMIT") response.headers.set("Retry-After", "86400");
      return response;
    }
    if (error instanceof ReviewContextError) {
      const status =
        error.code === "AUTH_REQUIRED"
          ? 401
          : error.code === "NO_REVIEW_DATA"
            ? 409
            : error.code === "REVIEW_CONTEXT_TOO_LARGE"
              ? 413
              : 503;
      return errorResponse(status, error.code, error.message);
    }
    if (error instanceof QaPromptError)
      return errorResponse(
        error.code === "REQUEST_TOO_LARGE" ? 413 : 400,
        error.code,
        error.message,
      );
    if (error instanceof QaModelError) return errorResponse(503, error.code, error.message);
    if (error instanceof QaBudgetError || error instanceof QaResponseError)
      return errorResponse(503, error.code, error.message);
    return errorResponse(
      500,
      "QA_FAILED",
      "We couldn't answer your question. Please try again later.",
    );
  }
}

/**
 * S3-006: stores the exchange the user just saw. The answer has already used a paid quota slot, so
 * a history failure never hides it: the response says it was not saved instead.
 */
async function saveToHistory(
  client: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  exchange: Parameters<typeof recordQaExchange>[1],
) {
  try {
    const saved = await recordQaExchange(client, exchange);
    return { saved: true as const, id: saved.id, createdAt: saved.createdAt };
  } catch (error) {
    logFailure("save-question-history", error);
    return {
      saved: false as const,
      reason: error instanceof QaHistoryError ? error.code : "QA_HISTORY_UNAVAILABLE",
    };
  }
}

/**
 * S3-008: the history generation before answering. If it cannot be read, the question is still
 * answered, but the answer is not saved (null), since a clear in the meantime could not be detected.
 */
async function readHistoryGeneration(
  client: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  targetId: string,
) {
  try {
    return await readQaHistoryGeneration(client, targetId);
  } catch (error) {
    logFailure("read-question-history-generation", error);
    return null;
  }
}

/** S3-006: the analysis's persisted Q&A history, oldest first (restored by S3-007). */
export async function GET(
  _request: NextRequest,
  ctx: RouteContext<"/api/analysis-targets/[targetId]/questions">,
) {
  const auth = await requireApiUser();
  if (auth.response) return auth.response;
  const { targetId } = await ctx.params;
  try {
    const client = await createSupabaseServerClient();
    await getOwnedTargetOrThrow(client, targetId, auth.user.id);
    const exchanges = await listQaHistory(client, targetId);
    return successResponse(200, { targetId, exchanges });
  } catch (error) {
    logFailure("list-question-history", error);
    if (error instanceof TargetNotFoundError) return targetNotFoundResponse();
    if (error instanceof QaHistoryError) return errorResponse(503, error.code, error.message);
    return errorResponse(
      500,
      "QA_HISTORY_FAILED",
      "We couldn't load the Q&A history. Please try again later.",
    );
  }
}

/**
 * S3-008: clears the analysis's Q&A history. The analysis, source URL, reviews and ingestion summary
 * stay (S3-BR-012). The body and query string are ignored.
 */
export async function DELETE(
  request: NextRequest,
  ctx: RouteContext<"/api/analysis-targets/[targetId]/questions">,
) {
  const auth = await requireApiUser();
  if (auth.response) return auth.response;
  // DELETE cannot be submitted by an HTML form; reject cross-origin browser requests too.
  if (!browserOriginAllowed(request)) {
    return errorResponse(403, "FORBIDDEN", "This request is not allowed.");
  }
  const { targetId } = await ctx.params;
  try {
    const client = await createSupabaseServerClient(true);
    await getOwnedTargetOrThrow(client, targetId, auth.user.id);
    const removed = await clearQaHistory(client, targetId);
    return successResponse(200, { targetId, cleared: true, removed });
  } catch (error) {
    logFailure("clear-question-history", error);
    if (error instanceof TargetNotFoundError) return targetNotFoundResponse();
    return errorResponse(
      500,
      "QA_HISTORY_CLEAR_FAILED",
      "We couldn't clear the Q&A history. Please try again.",
    );
  }
}
=====
src/lib/api:
analysis-targets.ts
clear-qa-history.ts
qa-history.ts
review-questions.ts

src/services/analysis-targets:
README.md
analysis-target-repository.ts
delete-owned-analysis.ts
list-analysis-targets.ts
list-limits.ts
list-targets-with-ingestion.ts
save-analysis-as.ts
target-ownership.ts

src/services/qa:
answer-question.ts
openai-qa-client.ts
qa-history.ts
qa-request.ts
qa-response.ts
question-quota.ts
review-context.ts
system-prompt.ts
token-budget.ts
api
exports
qa
reviews
supabase
utils
validation
```

### Tool result — 2026-12-02T20:01:16.572Z

```
feature/S3-G-001-response-persistence APPROVED
ai-transcripts/2026-12-1_deep_S3-G001.md
docs/s3-g-001-response-persistence.md
supabase/migrations/20261202000000_create_review_responses.sql
tests/db/review-responses-persistence.test.sql
-- S3-G-001 (#152): Persist review responses securely.
-- Contract: docs/s3-feature-g-business-response-manager.md (S3-G-000, #151).
-- Design and test vectors: docs/s3-g-001-response-persistence.md.
--
-- One manually written response per persisted review (G-BR-004). A response belongs to exactly one
-- review of exactly one AnalysisTarget and inherits that target's owner, the same way reviews and
-- Q&A history do (G-BR-001/002/003). Nothing here generates, posts, or copies responses.
--
-- Invariants enforced by the database, whatever the caller (including direct Data API writes):
--   * Same-target association: (analysis_target_id, review_id) is a composite foreign key to
--     reviews (analysis_target_id, id) ON DELETE CASCADE, so a response can never point at a review
--     of another analysis or account, and deleting an analysis removes its responses (G-BR-010).
--     Deleting a response never touches the review.
--   * One response per review: unique (analysis_target_id, review_id). Because of the foreign key
--     this is exactly "review_id is globally unique"; see the key's comment for why the key is
--     composite (approved deviation, security review of #159).
--   * Immutable identity: id, analysis_target_id, review_id and created_at never change.
--   * Lifecycle (G-BR-006/007): draft, ready_to_post or manually_posted. New responses start as
--     draft. A change to the normalized text resets the status to draft; a status-only change or a
--     same-normalized-text save keeps it. created_at and updated_at are database time.
--   * Text (G-BR-005): the shared ordered rules, applied by the trigger below; the CHECK
--     constraints re-assert the same rules on the stored value.
--
-- Browser access is direct table access under RLS (no SECURITY DEFINER function): authenticated
-- may SELECT, INSERT only (analysis_target_id, review_id, response_text), UPDATE only
-- (response_text, status), and DELETE. anon, PUBLIC and service_role get nothing.
--
-- S3-011 note: the one-time duplicate cleanup in 20261126120000 refuses to run when a multi-column
-- foreign key references reviews. It has already run everywhere this file runs (versions apply in
-- order), and merge_target_reviews never deletes reviews, so this does not affect refresh or replay
-- of that migration. A future migration that deletes or merges review rows must handle
-- review_responses explicitly (one response per review means two responses cannot be re-pointed
-- to one surviving review).

begin;

-- Parent key for the composite foreign key. reviews.id is already the primary key, so this pair is
-- unique for every existing row and the constraint cannot fail on pre-existing data.
alter table public.reviews
  add constraint reviews_analysis_target_id_id_key unique (analysis_target_id, id);

create table public.review_responses (
  id uuid primary key default gen_random_uuid(),
  analysis_target_id uuid not null,
  review_id uuid not null,
  response_text text not null,
  status text not null default 'draft',
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),

  -- One response per review (G-BR-004). The foreign key ties every review_id to its one analysis,
  -- so (analysis_target_id, review_id) is unique exactly when review_id is. A key on review_id
  -- alone would be checked before the foreign key and report "duplicate" for another account's
  -- answered review, revealing that it exists; this key can only conflict within the caller's
  -- own analysis. It also indexes the foreign-key columns for cascades.
  constraint review_responses_one_per_review_key unique (analysis_target_id, review_id),
  constraint review_responses_review_same_target_fkey
    foreign key (analysis_target_id, review_id)
    references public.reviews (analysis_target_id, id)
    on delete cascade,

  constraint review_responses_status_known check (
    status in ('draft', 'ready_to_post', 'manually_posted')
  ),
  constraint review_responses_timestamps_ordered check (updated_at >= created_at),

  -- G-BR-005 on the stored (normalized) value. The trigger normalizes and reports these same
  -- constraint names in the contract's order; the checks keep the invariant even if the trigger
  -- does not fire (for example session_replication_role = replica).
  -- Step 2: no control in U+0001..U+001F other than TAB, LF and CR; nothing in U+007F..U+009F.
  constraint review_responses_text_allowed_characters check (
    response_text !~ U&'[\0001-\0008\000B\000C\000E-\001F\007F-\009F]'
  ),
  -- Step 3: stored text is trimmed of the shared whitespace set (the same set as below).
  constraint review_responses_text_trimmed check (
    response_text = pg_catalog.btrim(response_text, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
  ),
  -- Step 4: 1..4,000 Unicode code points.
  constraint review_responses_text_length check (
    pg_catalog.char_length(response_text) between 1 and 4000
  ),
  -- Step 5: at least one code point outside the whitespace set plus U+200B, U+200C, U+200D,
  -- U+2060 and U+FEFF. Those invisibles are kept when visible content is present.
  constraint review_responses_text_visible check (
    response_text ~ U&'[^\0009-\000D\0020\00A0\1680\2000-\200D\2028\2029\202F\205F\2060\3000\FEFF]'
  )
);

comment on table public.review_responses is
  'S3-G-001: manually written responses to persisted reviews, one per review. Ownership is '
  'inherited from the AnalysisTarget. Private workflow records: never generated or posted by ReviewLens.';
comment on column public.review_responses.response_text is
  'Normalized response text (G-BR-005): leading/trailing shared whitespace removed, nothing else '
  'changed (no NFC, no internal whitespace changes).';
comment on column public.review_responses.status is
  'draft | ready_to_post | manually_posted. Every response starts as draft; a normalized text change '
  'returns it to draft. manually_posted is user-reported only, never externally verified (G-BR-013).';
comment on column public.review_responses.updated_at is
  'Database time of the last change to response_text or status; unchanged by a no-op save.';

-- Target listing in stable (created_at, id) keyset order for S3-G-003 cursor pagination.
create index review_responses_target_created_id_idx
  on public.review_responses (analysis_target_id, created_at, id);

-- Lifecycle and text trigger. Invoker rights: it reads no other table and only checks or sets the
-- row being written, so it cannot widen access. Column grants already stop browser roles from
-- writing the protected columns; this also holds for the table owner and any privileged role.
create function public.review_responses_maintain()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- G-BR-005, in the contract's order. Step 1 (a string): NULL is left to the NOT NULL constraint.
  -- NUL and unpaired surrogates cannot exist in PostgreSQL text; the API rejects them (S3-G-003).
  if new.response_text is not null then
    -- Step 2, before trimming: VT and FF stay invalid even at the start or end.
    if new.response_text ~ U&'[\0001-\0008\000B\000C\000E-\001F\007F-\009F]' then
      raise exception 'REVIEW_RESPONSE_TEXT_INVALID'
        using errcode = '23514', constraint = 'review_responses_text_allowed_characters',
          schema = 'public', table = 'review_responses';
    end if;
    -- Step 3: the only normalization is trimming the shared whitespace set.
    new.response_text := pg_catalog.btrim(new.response_text, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF');
    -- Step 4: 1..4,000 code points after normalization.
    if pg_catalog.char_length(new.response_text) not between 1 and 4000 then
      raise exception 'REVIEW_RESPONSE_TEXT_INVALID'
        using errcode = '23514', constraint = 'review_responses_text_length',
          schema = 'public', table = 'review_responses';
    end if;
    -- Step 5: not only whitespace and format invisibles.
    if new.response_text !~ U&'[^\0009-\000D\0020\00A0\1680\2000-\200D\2028\2029\202F\205F\2060\3000\FEFF]' then
      raise exception 'REVIEW_RESPONSE_TEXT_INVALID'
        using errcode = '23514', constraint = 'review_responses_text_visible',
          schema = 'public', table = 'review_responses';
    end if;
  end if;

  if tg_op = 'INSERT' then
    if new.status is distinct from 'draft' then
      raise exception 'REVIEW_RESPONSE_MUST_START_DRAFT' using errcode = 'P0001';
    end if;
    new.created_at := pg_catalog.clock_timestamp();
    new.updated_at := new.created_at;
    return new;
  end if;

  if (new.id, new.analysis_target_id, new.review_id, new.created_at)
    is distinct from (old.id, old.analysis_target_id, old.review_id, old.created_at) then
    raise exception 'REVIEW_RESPONSE_IDENTITY_IMMUTABLE' using errcode = 'P0001';
  end if;

  -- Validate the status the caller supplied before the text-change reset below overwrites it, so a
  -- combined text + null/unknown status update is rejected instead of being stored as draft. Same
  -- SQLSTATEs and constraint name as the NOT NULL and CHECK constraints that would otherwise fire.
  if new.status is null then
    raise exception 'REVIEW_RESPONSE_STATUS_INVALID'
      using errcode = '23502', column = 'status', schema = 'public', table = 'review_responses';
  end if;
  if new.status not in ('draft', 'ready_to_post', 'manually_posted') then
    raise exception 'REVIEW_RESPONSE_STATUS_INVALID'
      using errcode = '23514', constraint = 'review_responses_status_known',
        schema = 'public', table = 'review_responses';
  end if;

  -- Compares normalized new text with the stored (already normalized) text.
  if new.response_text is distinct from old.response_text then
    new.status := 'draft';
  end if;

  if (new.response_text, new.status) is distinct from (old.response_text, old.status) then
    -- GREATEST is SQL syntax, not a function, so it is not schema-qualified.
    new.updated_at := greatest(pg_catalog.clock_timestamp(), old.updated_at);
  else
    new.updated_at := old.updated_at;
  end if;
  return new;
end
$$;

comment on function public.review_responses_maintain() is
  'S3-G-001: applies the G-BR-005 ordered text rules (trim-only normalization); new responses start '
  'as draft with database timestamps; identity is immutable; a normalized text change resets status '
  'to draft; updated_at moves only when text or status change.';

revoke all on function public.review_responses_maintain() from public, anon, authenticated, service_role;

create trigger review_responses_maintain
  before insert or update on public.review_responses
  for each row execute function public.review_responses_maintain();

alter table public.review_responses enable row level security;

-- Supabase grants new tables ALL to anon, authenticated and service_role by default. Revoke every
-- inherited privilege (including TRUNCATE, REFERENCES, TRIGGER, which RLS does not govern), then
-- grant authenticated only what the Response Manager needs. Column grants are the write boundary.
revoke all on table public.review_responses from public, anon, authenticated, service_role;
grant select, delete on table public.review_responses to authenticated;
grant insert (analysis_target_id, review_id, response_text)
  on table public.review_responses to authenticated;
grant update (response_text, status) on table public.review_responses to authenticated;

create policy review_responses_select_own
  on public.review_responses
  for select
  to authenticated
  using (exists (
    select 1 from public.analysis_targets t
    where t.id = review_responses.analysis_target_id and t.owner_id = (select auth.uid())
  ));

create policy review_responses_insert_own
  on public.review_responses
  for insert
  to authenticated
  with check (
    status = 'draft'
    and exists (
      select 1 from public.analysis_targets t
      where t.id = review_responses.analysis_target_id and t.owner_id = (select auth.uid())
    )
  );

create policy review_responses_update_own
  on public.review_responses
  for update
  to authenticated
  using (exists (
    select 1 from public.analysis_targets t
    where t.id = review_responses.analysis_target_id and t.owner_id = (select auth.uid())
  ))
  with check (exists (
    select 1 from public.analysis_targets t
    where t.id = review_responses.analysis_target_id and t.owner_id = (select auth.uid())
  ));

create policy review_responses_delete_own
  on public.review_responses
  for delete
  to authenticated
  using (exists (
    select 1 from public.analysis_targets t
    where t.id = review_responses.analysis_target_id and t.owner_id = (select auth.uid())
  ));

commit;
```

### Assistant — 2026-12-02T20:01:21.618Z

Deep's migration settles the schema and error codes. Next, the helpers I'll reuse and the existing test patterns.

### Tool call: `Bash` — 2026-12-02T20:01:23.256Z

```json
{
  "command": "cd \"[REPO]\" && D='src/app/api/analysis-targets/[targetId]'; cat \"$D/reviews/review-input.ts\" | head -80; echo =====; cat src/services/analysis-targets/target-ownership.ts; echo =====; sed -n 1,60p src/lib/supabase/server.ts; echo ====; sed -n 1,80p src/services/qa/qa-history.ts",
  "description": "Read body reader, ownership, server client, qa-history service"
}
```

### Tool call: `Bash` — 2026-12-02T20:01:24.769Z

```json
{
  "command": "cd \"[REPO]\" && git show pr-159:docs/s3-g-001-response-persistence.md | sed -n '/[Vv]ector/,/^## /p' | head -90; ls tests/unit/app/api 2>/dev/null || find tests/unit -path '*api*' -name '*.test.ts' | head -20",
  "description": "Read Deep's test vectors and list API tests"
}
```

### Tool result — 2026-12-02T20:01:24.931Z

```
import { MAX_METADATA_BYTES } from "@/services/reviews/review-service";

// Input limits for POST /api/analysis-targets/[targetId]/reviews. They are checked on the raw
// request, before the normalizer or the store runs, and any breach is a 400 INVALID_REVIEW_INPUT.

/** Upper bound on one request so a single call cannot write an unbounded batch. */
export const MAX_REVIEWS_PER_REQUEST = 100;

/**
 * Upper bound on the request body, read as a stream and enforced before JSON parsing. 2 MiB
 * comfortably covers typical batches. Worst-case field sizes (for example 100 reviews with full
 * metadata, or emoji-heavy text) can exceed it, in which case the request is rejected with
 * 400 INVALID_REVIEW_INPUT and the client must send a smaller batch.
 */
export const MAX_REQUEST_BODY_BYTES = 2 * 1024 * 1024;

/**
 * Per-field limits, in characters (Unicode code points, as PostgreSQL's char_length counts).
 * Keep these at or below the database backstops in
 * supabase/migrations/20261108000000_harden_review_writes.sql.
 */
export const MAX_REVIEW_TEXT_CHARS = 10_000;
export const MAX_REVIEWER_NAME_CHARS = 200;
export const MAX_SOURCE_REVIEW_ID_CHARS = 256;
export const MAX_REVIEW_URL_CHARS = 2_048;
export const MAX_REVIEW_DATE_CHARS = 64;
/** `metadata` is limited by its serialized size, the same budget persistence uses. */
export const MAX_REVIEW_METADATA_BYTES = MAX_METADATA_BYTES;

const FIELD_CHAR_LIMITS = {
  text: MAX_REVIEW_TEXT_CHARS,
  reviewerName: MAX_REVIEWER_NAME_CHARS,
  sourceReviewId: MAX_SOURCE_REVIEW_ID_CHARS,
  reviewUrl: MAX_REVIEW_URL_CHARS,
  reviewDate: MAX_REVIEW_DATE_CHARS,
} as const;

export type BodyReadResult = { ok: true; body: unknown } | { ok: false; reason: "TOO_LARGE" };

/**
 * Reads the request body as JSON without ever holding more than `maxBytes` of it. A declared
 * Content-Length over the limit is rejected without reading; otherwise the stream is cancelled as
 * soon as it passes the limit, because Content-Length can be absent or wrong. Malformed JSON
 * yields `body: undefined` so the caller's shape check rejects it.
 */
export async function readJsonBodyWithLimit(
  request: Request,
  maxBytes = MAX_REQUEST_BODY_BYTES,
): Promise<BodyReadResult> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return { ok: false, reason: "TOO_LARGE" };
  if (!request.body) return { ok: true, body: undefined };

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return { ok: false, reason: "TOO_LARGE" };
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return { ok: true, body: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch {
    return { ok: true, body: undefined };
  }
}

=====
import type { SupabaseClient } from "@supabase/supabase-js";

import { type AnalysisTarget, getAnalysisTargetById } from "./analysis-target-repository";

/**
 * Thrown when the target does not exist OR belongs to another user.
 * The two cases are deliberately indistinguishable (maps to HTTP 404) so
 * responses never reveal another user's private resource.
 */
export class TargetNotFoundError extends Error {
  readonly code = "TARGET_NOT_FOUND";

  constructor() {
    super("Analysis target not found.");
    this.name = "TargetNotFoundError";
  }
}

/**
 * S1-013: parent-ownership guard for every child operation on an AnalysisTarget (reviews,
 * ingestion). Call it before reading the request body or doing any child work.
 *
 * Returns the target only if it belongs to `userId`. Missing, foreign, and malformed ids all throw
 * the same `TargetNotFoundError`. `userId` must come from `requireApiUser()`, never from request
 * input (S1-BR-010), and `client` must be the session-scoped client so RLS checks it again.
 */
export async function getOwnedTargetOrThrow(
  client: SupabaseClient,
  targetId: string,
  userId: string,
): Promise<AnalysisTarget> {
  const target = await getAnalysisTargetById(client, userId, targetId);
  // The query already filters on owner_id; re-checking keeps the guard correct if that changes.
  if (!target || target.ownerId !== userId) {
    throw new TargetNotFoundError();
  }
  return target;
}
=====
import "server-only";

import { createServerClient, type CookieMethodsServer } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getSupabasePublicConfig } from "@/lib/supabase/config";

/** Use writable only in Server Actions or Route Handlers, never during rendering. */
export async function createSupabaseServerClient(writable = false) {
  const { url, publishableKey } = getSupabasePublicConfig();
  const cookieStore = await cookies();

  const adapter: CookieMethodsServer = { getAll: () => cookieStore.getAll() };
  if (writable) {
    adapter.setAll = (cookiesToSet) => {
      for (const { name, value, options } of cookiesToSet) {
        cookieStore.set(name, value, options);
      }
    };
  }
  return createServerClient(url, publishableKey, { cookies: adapter });
}
====
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { TargetNotFoundError } from "@/services/analysis-targets/target-ownership";

/**
 * S3-006: persisted Q&A history of an analysis.
 *
 * Each exchange is the question the user asked and the response ReviewLens showed, stored on the
 * analysis it belongs to (S3-BR-009, S3-BR-010). Writes go through `record_review_qa_exchange`,
 * which checks that the session user owns the target and that every cited review belongs to it.
 * Reads go through RLS and are also filtered by target, so one analysis never shows another's
 * history (S3-BR-013).
 *
 * `client` must be the cookie-scoped session client, never a service-role client, so the
 * database applies the same ownership checks as the route.
 */

/** The public outcomes the questions API returns and history stores. */
export const QA_HISTORY_OUTCOMES = ["answered", "insufficient_evidence", "out_of_scope"] as const;
export type QaHistoryOutcome = (typeof QA_HISTORY_OUTCOMES)[number];

/** Same value as the database cap in record_review_qa_exchange. */
export const MAX_QA_HISTORY_EXCHANGES = 200;

export interface QaExchangeInput {
  targetId: string;
  question: string;
  outcome: QaHistoryOutcome;
  answer: string;
  /** Already validated against the target's evidence by parseQaModelReply. */
  citedReviewIds: readonly string[];
  promptVersion: string;
  /**
   * S3-008: the history generation read before the question was answered. The save is refused
   * with QA_HISTORY_CLEARED if the history was cleared since then. Required: an answer whose
   * generation could not be read is not saved.
   */
  historyGeneration: number;
}

export interface QaHistoryExchange {
  id: string;
  question: string;
  outcome: QaHistoryOutcome;
  answer: string;
  citedReviewIds: string[];
  createdAt: string;
}

export type QaHistoryErrorCode =
  "QA_HISTORY_FULL" | "QA_HISTORY_CLEARED" | "QA_HISTORY_UNAVAILABLE";

const ERROR_MESSAGES: Record<QaHistoryErrorCode, string> = {
  QA_HISTORY_FULL: "This analysis has reached its Q&A history limit.",
  QA_HISTORY_CLEARED: "This analysis's Q&A history was cleared after the question was asked.",
  QA_HISTORY_UNAVAILABLE: "Q&A history is temporarily unavailable. Please try again later.",
};

/** The message never includes questions, answers or database details. */
export class QaHistoryError extends Error {
  constructor(readonly code: QaHistoryErrorCode) {
    super(ERROR_MESSAGES[code]);
    this.name = "QaHistoryError";
  }
}

type ExchangeRow = {
  id: unknown;
  question: unknown;
  outcome: unknown;
  answer: unknown;
  cited_review_ids: unknown;
  created_at: unknown;
};

function isOutcome(value: unknown): value is QaHistoryOutcome {
  return QA_HISTORY_OUTCOMES.includes(value as QaHistoryOutcome);
}
```

### Tool result — 2026-12-02T20:01:25.038Z

```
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
analysis-targets
auth
health
ingestion
```

### Tool call: `Bash` — 2026-12-02T20:01:27.559Z

```json
{
  "command": "cd \"[REPO]\" && find tests/unit/app/api/analysis-targets | head -30; F=$(find tests/unit -name target-child-routes.test.ts); wc -l $F; sed -n 1,140p $F",
  "description": "Inspect existing route test structure and fake"
}
```

### Tool result — 2026-12-02T20:01:28.001Z

```
tests/unit/app/api/analysis-targets
tests/unit/app/api/analysis-targets/target-child-routes.test.ts
tests/unit/app/api/analysis-targets/reviews-export-after-refresh.test.ts
tests/unit/app/api/analysis-targets/route.test.ts
tests/unit/app/api/analysis-targets/delete-route.test.ts
tests/unit/app/api/analysis-targets/save-as-route.test.ts
tests/unit/app/api/analysis-targets/list-route.test.ts
tests/unit/app/api/analysis-targets/[targetId]
tests/unit/app/api/analysis-targets/rename-route.test.ts
tests/unit/app/api/analysis-targets/[targetId]/review-summary
tests/unit/app/api/analysis-targets/[targetId]/ingestion
tests/unit/app/api/analysis-targets/[targetId]/questions
tests/unit/app/api/analysis-targets/[targetId]/review-summary/route.test.ts
tests/unit/app/api/analysis-targets/[targetId]/ingestion/reingest-route.test.ts
tests/unit/app/api/analysis-targets/[targetId]/ingestion/route.test.ts
tests/unit/app/api/analysis-targets/[targetId]/ingestion/refresh-failure.test.ts
tests/unit/app/api/analysis-targets/[targetId]/questions/route.test.ts
tests/unit/app/api/analysis-targets/[targetId]/questions/history-route.test.ts
    1205 tests/unit/app/api/analysis-targets/target-child-routes.test.ts
/** @jest-environment node */
// S1-013: cross-user authorization for the AnalysisTarget child routes (reviews and ingestion).
// The real auth guard, ownership helper, repository, review service, and normalizer run. Only the
// Supabase client (an in-memory fake), the session lookup, and the review provider are replaced,
// so nothing here calls a live service.
import { NextRequest } from "next/server";

import * as ingestionRoute from "@/app/api/analysis-targets/[targetId]/ingestion/route";
import * as ingestionRefreshRoute from "@/app/api/analysis-targets/[targetId]/ingestion/refresh/route";
import * as analysisExportRoute from "@/app/api/analysis-targets/[targetId]/export/route";
import * as questionsRoute from "@/app/api/analysis-targets/[targetId]/questions/route";
import * as reviewsExportRoute from "@/app/api/analysis-targets/[targetId]/reviews/export/route";
import {
  MAX_REQUEST_BODY_BYTES,
  MAX_REVIEW_DATE_CHARS,
  MAX_REVIEW_METADATA_BYTES,
  MAX_REVIEW_TEXT_CHARS,
  MAX_REVIEW_URL_CHARS,
  MAX_REVIEWER_NAME_CHARS,
  MAX_SOURCE_REVIEW_ID_CHARS,
} from "@/app/api/analysis-targets/[targetId]/reviews/review-input";
import * as reviewsRoute from "@/app/api/analysis-targets/[targetId]/reviews/route";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createIngestionAdminClient } from "@/lib/supabase/ingestion-admin";
import { ingestionRecoveryUrl } from "@/services/ingestion/ingestion-recovery";
import { getAuthenticatedUser } from "@/services/auth/auth-service";
import {
  getOutscraperResult,
  startOutscraperExtraction,
} from "@/services/ingestion/outscraper-client";
import { getExtractedReviews } from "@/services/ingestion/outscraper-service";
import { normalizeBatch } from "@/services/reviews/normalize";

jest.mock("@/services/auth/auth-service", () => ({ getAuthenticatedUser: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: jest.fn() }));
jest.mock("@/lib/supabase/ingestion-admin", () => ({ createIngestionAdminClient: jest.fn() }));
jest.mock("next/server", () => ({
  ...jest.requireActual("next/server"),
  connection: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("@/services/ingestion/outscraper-client", () => ({
  ...jest.requireActual("@/services/ingestion/outscraper-client"),
  startOutscraperExtraction: jest.fn(),
  getOutscraperResult: jest.fn(),
}));
jest.mock("@/services/ingestion/outscraper-service", () => ({ getExtractedReviews: jest.fn() }));
jest.mock("@/services/reviews/normalize", () => {
  const actual = jest.requireActual("@/services/reviews/normalize");
  return { ...actual, normalizeBatch: jest.fn(actual.normalizeBatch) };
});

const USER_A = { id: "11111111-1111-4111-8111-111111111111", email: "[REDACTED]" };
const USER_B = { id: "22222222-2222-4222-8222-222222222222", email: "[REDACTED]" };
const TARGET_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TARGET_A_NO_SOURCE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const TARGET_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const MISSING_TARGET = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const PLACE_ID_A = "ChIJAAAAAAAAAAAAAAAAAAAAAAA";

type Row = Record<string, unknown>;

function targetRow(id: string, ownerId: string, googlePlaceId: string | null): Row {
  return {
    id,
    owner_id: ownerId,
    name: `Target ${id.slice(0, 4)}`,
    platform: "google_maps",
    source_url: "https://www.google.com/maps/place/Example",
    google_place_id: googlePlaceId,
    created_at: "2026-11-01T00:00:00Z",
  };
}

function reviewRow(id: string, targetId: string, text: string): Row {
  return {
    id,
    analysis_target_id: targetId,
    review_text: text,
    rating: 4,
    source_review_id: null,
    reviewer_name: null,
    review_date: null,
    review_url: null,
    source_metadata: null,
    created_at: "2026-11-02T00:00:00Z",
  };
}

/**
 * Minimal in-memory stand-in for the supabase-js query builder and review insertion RPC. It
 * applies eq filters, so the repository's owner_id filter behaves as it does against Supabase.
 */
function useDatabase(
  options: { reviewCount?: number; failReviewPageAt?: number; failTables?: string[] } = {},
) {
  const tables: Record<string, Row[]> = {
    analysis_targets: [
      targetRow(TARGET_A, USER_A.id, PLACE_ID_A),
      targetRow(TARGET_A_NO_SOURCE, USER_A.id, null),
      targetRow(TARGET_B, USER_B.id, null),
    ],
    reviews: Array.from({ length: options.reviewCount ?? 1 }, (_, index) =>
      reviewRow(`r-a${index + 1}`, TARGET_A, `User A's existing review ${index + 1}`),
    ),
    ingestion_attempts: [],
    review_qa_exchanges: [],
  };
  let nextId = 1;

  const from = jest.fn((table: string) => {
    const filters: [string, unknown][] = [];
    let pendingInsert: Row[] | undefined;
    let window: [number, number] | undefined;

    const run = () => {
      if (options.failTables?.includes(table)) {
        return { data: null, error: { message: "synthetic table failure" } };
      }
      const rangeStart = window?.[0];
      if (
        table === "reviews" &&
        rangeStart !== undefined &&
        rangeStart === options.failReviewPageAt
      ) {
        return { data: null, error: { message: "synthetic page failure" } };
      }
      if (pendingInsert) {
        const created = pendingInsert.map((row) => ({
          id: `r-new-${nextId++}`,
          created_at: "2026-11-06T00:00:00Z",
          ...row,
        }));
        tables[table].push(...created);
        return { data: created, error: null };
      }
      let rows = tables[
        table === "latest_ingestion_attempts" ? "ingestion_attempts" : table
      ].filter((row) => filters.every(([col, val]) => row[col] === val));
      if (table === "latest_ingestion_attempts") rows = rows.slice(-1);
      if (window) rows = rows.slice(window[0], window[1] + 1);
```

### Tool call: `Bash` — 2026-12-02T20:01:30.828Z

```json
{
  "command": "cd \"[REPO]\" && grep -n \"getAnalysisTargetById\" -A30 src/services/analysis-targets/analysis-target-repository.ts | head -45; sed -n 1,60p src/services/auth/access-control.ts; grep -rn \"uuid\\|UUID_RE\" src/lib/validation/*.ts | head",
  "description": "Read target lookup, auth guard, uuid helpers"
}
```

### Tool result — 2026-12-02T20:01:30.986Z

```
96:export async function getAnalysisTargetById(
97-  client: SupabaseClient,
98-  ownerId: string,
99-  targetId: string,
100-): Promise<AnalysisTarget | null> {
101-  if (!UUID_PATTERN.test(targetId)) {
102-    return null;
103-  }
104-
105-  const { data, error } = await client
106-    .from(TABLE)
107-    .select(COLUMNS)
108-    .eq("id", targetId)
109-    .eq("owner_id", ownerId)
110-    .maybeSingle<AnalysisTargetRow>();
111-
112-  if (error) {
113-    throw new AnalysisTargetPersistenceError("get", { cause: error });
114-  }
115-
116-  return data ? toAnalysisTarget(data) : null;
117-}
118-
119-/** Rename only; the session-scoped client and owner predicate both enforce isolation. */
120-export async function renameAnalysisTarget(
121-  client: SupabaseClient,
122-  ownerId: string,
123-  targetId: string,
124-  name: string,
125-): Promise<AnalysisTarget | null> {
126-  if (!UUID_PATTERN.test(targetId)) return null;
import "server-only";

import { redirect } from "next/navigation";
import { connection, NextResponse } from "next/server";
import { getProtectedReturnTo } from "@/lib/validation/return-to";
import type { AuthIdentity } from "@/lib/validation/auth";
import { getAuthenticatedUser } from "@/services/auth/auth-service";

// Call inside the protected page/data operation, behind Suspense. A layout
// check alone cannot protect independently rendered children or Server Actions.
export async function requirePageUser(returnTo?: string): Promise<AuthIdentity> {
  await connection();
  const user = await getAuthenticatedUser();
  if (!user) {
    const destination = getProtectedReturnTo(returnTo);
    redirect(destination ? `/login?next=${encodeURIComponent(destination)}` : "/login");
  }
  return user;
}

type ApiAuthentication =
  { user: AuthIdentity; response?: never } | { user?: never; response: NextResponse };

// Return immediately when response is present. Only then call a resource
// service with user.id; S1-011 owns the resource ownership checks.
export async function requireApiUser(): Promise<ApiAuthentication> {
  await connection();
  try {
    const user = await getAuthenticatedUser();
    if (user) return { user };
    return { response: authFailureResponse(false) };
  } catch {
    return { response: authFailureResponse(true) };
  }
}

function authFailureResponse(unavailable: boolean) {
  return NextResponse.json(
    {
      success: false,
      error: unavailable
        ? {
            code: "AUTH_UNAVAILABLE",
            message: "Authentication is temporarily unavailable. Please try again later.",
          }
        : { code: "AUTH_REQUIRED", message: "Please sign in to continue." },
    },
    { status: unavailable ? 503 : 401, headers: { "Cache-Control": "private, no-store" } },
  );
}
```

### Tool call: `Bash` — 2026-12-02T20:01:37.920Z

```json
{
  "command": "cd \"[REPO]\" && grep -rn \"UUID_PATTERN =\" src | head -3; f=ai-transcripts/2026-12-01_neel-0064_S3-G-000-story-prompts.txt; wc -l $f; grep -n \"G-003\" $f | head; ",
  "description": "Find UUID pattern and G-003 prompt location"
}
```

### Tool result — 2026-12-02T20:01:38.403Z

```
src/lib/qa/citations.ts:19:const UUID_PATTERN = new RegExp(`^${UUID_SOURCE}$`, "i");
src/services/analysis-targets/analysis-target-repository.ts:37:const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
src/services/analysis-targets/save-analysis-as.ts:27:const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      49 ai-transcripts/2026-12-01_neel-0064_S3-G-000-story-prompts.txt
18: 05  /  S3-G-003  â€¢  aum-2004  â€¢  REVIEW: NEEL + SHAWN
20:Implement S3-G-003: Authenticated response lifecycle API. Outcome: owners can list all, create draft, edit text, update status and delete saved responses using the agreed target-scoped contract. Branch feature/S3-G-003-response-api. Keep #114 Clear Q&A History follow-up and any other core work in separate branches/PRs. Read common prompt, shared types and existing src/app/api/analysis-targets/[targetId]/reviews/route.ts, questions/route.ts, responses.ts, request-origin.ts, target-ownership.ts, access-control.ts, Supabase server client, review store pagination, storable-text and test patterns. Inspect Deep's actual migration/grants and coordinate any mismatch; do not write migration yourself. Work in parallel using mocked DB adapters, then integrate against actual schema before final review.
32:Handoff: send client exports and editor props to Melissa early, agree error semantics and callback close behavior. Merge after G-003 API and G-002 security verified; standalone leaf tests can run earlier. If peer module not merged, use agreed props/mocks in tests or a temporary local integration branch; never commit missing imports. Run common checks and authenticated integration after actual controller wired. Preserve full AI transcript and PR evidence. Rules G-BR-004â€“008, 012â€“014; S3-BR-023â€“024; UX Â§Â§4, 8, 9; Tech Spec Â§Â§5, 6, 8.
39:Work in parallel using controller tests and pure mocked props first. Import peer modules only after available on base; use a temporary local integration branch or draft PR as needed. G-004/G-006 must be merged before final G-005 wiring merge, G-003 and secure schema required for real integration. Test saved responses reload, both entry points share state, create/edit/status/delete, counts update, pagination, no reviews, load failure/retry, mutation failure, duplicate conflict, target/account switch while request pending, late list vs mutation, same-target refresh and filters preserved; mock stale promise sequences in Jest. Add real authenticated Playwright feature workflow with local fixture data (two owned analyses and separate user if practical), reload persistence and no cross-user/stale UI; coordinate DB cleanup and no paid calls. Use existing selectors/styles and test unchanged workspace behavior. Report dependencies, full suite evidence, transcript and actual limitations. Rules G-BR-001â€“015; S3-BR-003â€“013, 014â€“024; UX Â§Â§4, 8, 9.
```

### Tool call: `Bash` — 2026-12-02T20:01:40.250Z

```json
{
  "command": "cd \"[REPO]\" && sed -n 1,30p ai-transcripts/2026-12-01_neel-0064_S3-G-000-story-prompts.txt",
  "description": "Read common and G-003 story prompts"
}
```

### Tool result — 2026-12-02T20:01:40.401Z

```
Verbatim user-supplied Feature G individual story prompt attachment.

Deep | Secure persistence
Implement only S3-G-001: Persist review responses securely. Outcome: response records can be created, read, updated and deleted within the owning analysis, with consistent database constraints and safe lifecycle integration. Use branch feature/S3-G-001-response-persistence. Read the shared prompt and approved contract first. Confirm actual migration version with coordinator; inspect all existing migrations, especially create_reviews, harden_review_writes, prevent_duplicate_reviews, delete_owned_analysis, reingest_existing_analysis and save_analysis_as, plus DB runner and existing lifecycle tests. Current reviews have UUID id and analysis_target_id; check latest schema rather than assuming original Sprint 1 grants are unchanged.
Own one new forward migration under supabase/migrations/ and your own tests/db/review-responses-persistence.test.sql (and concise story documentation if needed). Do not edit historic migrations or shared test runner without agreement. Create public.review_responses exactly as agreed: immutable IDs/associations, unique review_id, same-target composite FK (or equivalent equally strong invariant), ON DELETE CASCADE, necessary parent unique key/index, database timestamps, status default/check and validated text. Add RLS policies and least-privilege grants atomically with table creation, including authenticated SELECT/INSERT/UPDATE/DELETE only as needed and restricted write columns. No anon access, TRUNCATE or mutable identities/timestamps. Direct insert must start draft; trigger or other safe DB mechanism resets status on changed text and maintains updated_at. Use qualified names, safe search_path, avoid SECURITY DEFINER unless necessary and specifically reviewed. Do not let adding a constraint or trigger weaken reviews RLS or alter review content. Align Unicode validation contract with Aryan; explicitly test equivalent normalization/rejection. Document any SQL/JS edge discrepancy and resolve before merge.
Acceptance criteria: (1) valid draft persists, retrieves and updates; created_at stays stable and updated_at is DB maintained; status-only update works, text change resets draft, same-text update does not reset. (2) null/invalid/mismatched review-target, invalid status/text, duplicate response and identity mutation fail atomically. (3) deleting response preserves review; existing owned-analysis deletion removes associated responses; another target unaffected. (4) actual existing refresh promotion preserves response for retained/updated review ID; failed refresh keeps response; new reviews start with no response. (5) existing Save As RPC creates independent copy with no responses, original stays unchanged. Use existing DB fixtures/functions and verify behavior instead of reimplementing lifecycle code in tests. If refresh can delete an existing review despite documented union, report blocker and coordinate; do not silently alter ingestion. Test migration on clean database and relevant pre-existing rows. Validate that added FK/index does not interfere with dedup migration replay. Test one duplicate insertion at minimum; Shawn will add direct security/concurrency coverage. No live Supabase changes.
Dependencies: shared setup contract only. Coordinate grant/constraint names with Shawn, and actual DB columns + error codes with Aryan. Share migration commit/path and expected conflict/FK error semantics early. The migration must be secure even if G-002 is not merged yet. Shawn may test against your exact local branch commit before it merges. G-002 must independently verify the full boundary before API exposure. Do not edit their test file. Run migration-version check and full isolated DB suite; include Jest/CI checks as common prompt requires. Report exact verification and any limitation. Reviewer Shawn must not author your migration; obtain second independent review as required by AI standards.
Applicable rules: G-BR-001â€“011, 015; S1-BR-007â€“011; S3-BR-004â€“008, 014â€“019; Technical Specifications Â§Â§3, 8, 11.

 04  /  S3-G-002  â€¢  shawnd121  â€¢  REVIEW: DEEP + INDEPENDENT REVIEWER
Shawn | Security boundary
Implement S3-G-002: Enforce and verify response ownership and database access. Outcome: no authenticated user can access, mutate or misassociate another user's response, even by direct Supabase/PostgREST access. Use branch feature/S3-G-002-response-security. You also own core deployment #126; keep that work separate. Read shared contract and Deep's migration; begin with security test design against the contract, then run tests against Deep's actual branch/merged migration. Do not create a second response table or edit Deep's migration independently. Own tests/db/review-responses-security.test.sql and, if needed, a separate concurrency script and narrowly scoped runner registration coordinated with Deep. If a real schema weakness is found, tell Deep to fix his unmerged PR, or after merge propose a new forward hardening migration with a unique version; never edit a migration that may already be applied. No exposed intermediate insecure state.
Test with at least two real simulated identities using existing auth shim / SET ROLE / claim patterns, plus two targets owned by the same user. Seed distinct reviews and responses. Prove owner create/list/update/delete works; unauthenticated/anon cannot access; User B cannot SELECT, INSERT under A, UPDATE text/status, DELETE A or associate A's review with B's target; same owner different-target mismatch also denied. Assert actual persisted state and row counts after attempts; do not rely solely on exceptions (RLS often yields zero rows). Verify no direct ability to forge id, association, timestamp, initial posted status, bypass validated text/status, truncate, or acquire unnecessary privileges; check grants and policies as actual restricted roles, not superuser. Test same-target uniqueness and simultaneous creates using two independent transactions; exactly one row survives, no corrupt/partial state. If adding a shell concurrency test, coordinate runner change and use existing safe local pattern with cleanup and bounded timeouts. Include mutation vs target deletion / refresh interleaving to verify FK and current dataset integrity; avoid adding lock mechanisms without concrete need. Never use real accounts or production data.
Review Aryan's API separately once published: requireApiUser, getOwnedTargetOrThrow before child access, target+resource filters, same-origin mutation checks, bounded JSON, no service role, private no-store, indistinguishable resource 404, no payload/log leakage, database-error handling, safe rendering and clipboard only. API tests belong to Aryan, so provide concrete findings with failing cases and request fixes; don't duplicate his source changes. Review Neel/Melissa/Bansi for stale account/target state, XSS, malicious text, status truthfulness and no provider calls. Do not submit approval on your own work. Record findings with file/line, impact, reproduction and test evidence, distinguish blockers from non-blockers.
Release handoff: identify actual migration dependency and remote ledger checks for authorized operator; no migration push/repair or deployment in this task. Verify deployed schema/app compatibility before enabling integrated UI and perform safe two-user smoke verification only when authorized. Respect #126 separate scope and any outstanding #114 requirements. Your security approval is required before exposing API/feature. Run full DB suite and common checks; report if local harness unavailable. No CI bypass.
Acceptance: full two-user and same-owner cross-target test matrix passes; direct role privilege and duplicate concurrency checks pass; existing DB regressions pass; migration review and security findings are documented and resolved or explicitly blocking. Rules G-BR-001â€“013; S1-BR-003â€“011; S3-BR-004â€“008, 031â€“034; Tech Spec Â§Â§3, 8, 11.

 05  /  S3-G-003  â€¢  aum-2004  â€¢  REVIEW: NEEL + SHAWN
Aryan | Backend and API
Implement S3-G-003: Authenticated response lifecycle API. Outcome: owners can list all, create draft, edit text, update status and delete saved responses using the agreed target-scoped contract. Branch feature/S3-G-003-response-api. Keep #114 Clear Q&A History follow-up and any other core work in separate branches/PRs. Read common prompt, shared types and existing src/app/api/analysis-targets/[targetId]/reviews/route.ts, questions/route.ts, responses.ts, request-origin.ts, target-ownership.ts, access-control.ts, Supabase server client, review store pagination, storable-text and test patterns. Inspect Deep's actual migration/grants and coordinate any mismatch; do not write migration yourself. Work in parallel using mocked DB adapters, then integrate against actual schema before final review.
Own new src/app/api/analysis-targets/[targetId]/review-responses/route.ts and [responseId]/route.ts, src/services/review-responses/ modules, src/lib/validation/review-response.ts (or feature-local server validation), and corresponding unit/integration tests. Shared types are read-only unless team agrees. Reuse existing response helpers, auth and trusted session client. For every route, authenticate and prove owned target before reading child data or processing mutation. Validate IDs and bound JSON bytes (64 KiB), content type and strict schemas; use existing browser-origin helper and trusted proxy conventions for POST/PATCH/DELETE. No reliance on Content-Length alone; bound actual stream and reject malformed JSON safely. No body-provided owner/target IDs; strict unknown fields. GET stable full pagination; test >1,000 rows and later-page error; do not return partial success. Query scoped by target and child id, prove selected review belongs to same target, and do not fetch foreign review text. POST always creates draft; map unique conflict to 409 RESPONSE_EXISTS without overwriting. PATCH accepts exactly one field, does atomic scoped update, returns DB row including reset status and timestamps. DELETE scoped and returns actual deleted ID (not success for zero affected rows). Handle races: missing parent/child due deletion -> safe 404, duplicate -> 409, other DB error -> sanitized 500; never expose raw SQL errors or trust client-supplied status/identity. Keep private no-store headers on all responses, including errors. No service-role, provider or paid calls.
Acceptance/tests: valid list/create/edit/status/delete; all returned envelope and status codes match contract. Auth missing, foreign/malformed/missing target, foreign/mismatched/missing/malformed review or response, same-owner other target, duplicate insert, malformed/oversize/invalid JSON, unknown keys, blank/invisible/Unicode boundaries, invalid status, combined PATCH, cross-site requests (including DELETE), storage failure and incomplete page read. Verify no child read/mutation occurs before owner check; check target+resource constraints and actual returned row. Test update resets status only when text changes using actual DB or integrated regression; unit mocks alone cannot prove database behavior. Verify absent/empty list vs error, cache headers and safe log output. Test existing review, Q&A, export and refresh regression suites. Add meaningful Jest coverage, not merely mock call counts. Use local fixtures and full DB suite where available.
Handoff: send Neel exact API examples and error mapping; tell Melissa when integrated endpoint is ready. No modifications to their client/UI files. Coordinate validation helper behavior with Deep; if using shared runtime validation, own it and announce import path early. G-001/G-002 must pass before exposing route on main; draft PR may be reviewed earlier. Require Neel functionality review plus Shawn security review. Follow common test, transcript and PR rules.
Rules: G-BR-001â€“008, 012â€“015; S1-BR-003â€“011; S3-BR-004, 024, 030; Tech Spec Â§Â§3, 5, 8, 11.

 06  /  S3-G-004  â€¢  neel-0064  â€¢  REVIEW: ARYAN + SHAWN
Neel | Response editor
Implement S3-G-004: Compose, edit, copy and delete a response from an existing review. Outcome: users can initiate editing from the active Review Browser and manage the response without altering original review data. Branch feature/S3-G-004-response-editor. Read common contract, actual ReviewBrowser.tsx, ReviewList.tsx, format-review-text.ts, existing API client patterns (qa-history.ts, review-questions.ts), UI standards, and relevant tests. Own new src/lib/api/review-responses.ts, src/components/review-responses/ResponseEditor.tsx, ReviewBrowser.tsx and ReviewList.tsx optional extension, and corresponding unit tests. Do not edit ProtectedTargetWorkspace, ResponseManager, response controller or Bansi's components. Do not add independent persistent state or another API implementation in the editor.
Implement client functions as shared contract. Use same-origin/no-store and AbortSignal; validate exact success envelope and targetId, UUID IDs, response review association (POST expected reviewId, PATCH expected responseId; controller additionally verifies expected reviewId), valid status/text/timestamps, duplicate IDs/review IDs, delete result identity; reject malformed or mismatched payloads, 401/404/409 and network errors with typed safe user message. Do not expose server raw diagnostics. Use bounded reasonable response parsing following existing client patterns; full response list is required. Client handles abort as cancellation, not visible generic failure on navigation. Mock fetch only in tests.
Extend ReviewBrowser and ReviewList with optional renderResponseAction(review):ReactNode; preserve original callers and exact existing filtering semantics, preview and full list. Render response action for each review in full list (and preview if appropriate), with accessible distinction for same review shown twice. Do not add response filter to existing rating/date filter or change Q&A evidence. Existing review list still works without feature prop. Provide feature-local ResponseEditor per shared props: display original review safely using existing formatter, textarea for plain user draft, client validation consistent with backend, count, accessible labels and keyboard behavior, pending disabled controls, errors and retry. New create is draft. Edit uses text-only update; changed text resets to draft (server authoritative). Copy saved response only, not an unsaved draft; handle clipboard unavailable/rejected, report copy success only after actual write. Delete confirmation clearly states review remains; await deletion, keep editor/state on failure. Close/cancel with unsaved change handling; no automatic posting. Use existing UI primitives, no raw HTML or injection. Do not import Bansi status controls here; manager/controller owns status update.
```

### Assistant — 2026-12-02T20:01:49.137Z

Neel's client (#160) already exists, so I'll check what it expects from the API before choosing error codes.

### Tool call: `Bash` — 2026-12-02T20:01:50.430Z

```json
{
  "command": "cd \"[REPO]\" && git fetch -q origin pull/160/head:pr-160 && git show pr-160:src/lib/api/review-responses.ts | grep -n \"status\\|code\\|INVALID\\|409\\|404\\|400\\|cursor\\|BYTES\\|MAX\" | head -90",
  "description": "Inspect Neel's client error and cursor handling"
}
```

### Tool result — 2026-12-02T20:01:51.168Z

```
9:const MAX_RESPONSE_BYTES = 2_097_152;
19:  "status",
28:const INVALID_CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/u;
30:type ErrorCode = ReviewResponseErrorContract["code"];
36:    public readonly code: ErrorCode,
37:    public readonly status: number | null,
45:  encoded: string;
91:    const code = value.charCodeAt(index);
92:    if (code >= 0xd800 && code <= 0xdbff) {
96:    } else if (code >= 0xdc00 && code <= 0xdfff) {
104:  if (typeof value !== "string" || hasUnpairedSurrogate(value) || INVALID_CONTROL.test(value)) {
131:    typeof value.status !== "string" ||
132:    !STATUSES.has(value.status as ResponseStatus) ||
143:function decodeBase64Url(value: string): string | null {
149:    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
155:function encodeBase64Url(value: string): string {
156:  const bytes = new TextEncoder().encode(value);
164:  const decoded = decodeBase64Url(value);
165:  if (decoded === null) return null;
168:    parsed = JSON.parse(decoded);
189:  const encoded = encodeBase64Url(canonical);
190:  if (encoded !== value) return null;
192:    encoded: value,
201:  if (contentLength !== null && Number(contentLength) > MAX_RESPONSE_BYTES) throw new Error();
204:    if (new TextEncoder().encode(text).byteLength > MAX_RESPONSE_BYTES) throw new Error();
214:    if (byteLength > MAX_RESPONSE_BYTES) {
226:  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
249:function safeError(code: ErrorCode, status: number | null): ReviewResponseError {
256:    INVALID_CURSOR: "Review responses changed while loading. Refresh and try again.",
261:  return new ReviewResponseError(code, status, messages[code]);
271:    throw safeError("UNEXPECTED_ERROR", response.status);
281:        ? ["code", "message", "fieldErrors"]
282:        : ["code", "message"],
284:    typeof payload.error.code !== "string" ||
290:    throw safeError("UNEXPECTED_ERROR", response.status);
292:  const serverCode = payload.error.code;
293:  if (response.status === 401) throw safeError("AUTHENTICATION_REQUIRED", response.status);
295:    response.status === 404 &&
298:    throw safeError(serverCode as ErrorCode, response.status);
300:  if (response.status === 409 && serverCode === "RESPONSE_EXISTS") {
301:    throw safeError("RESPONSE_EXISTS", response.status);
303:  if (response.status === 400) {
304:    throw safeError(serverCode === "INVALID_CURSOR" ? "INVALID_CURSOR" : "VALIDATION_ERROR", 400);
306:  throw safeError("UNEXPECTED_ERROR", response.status);
331:  return `/api/analysis-targets/${encodeURIComponent(targetId)}/review-responses`;
372:    throw safeError("UNEXPECTED_ERROR", response.status);
391:      ? `${base}?cursor=${encodeURIComponent(requestedCursor.encoded)}`
395:    if (response.status !== 200) throw safeError("UNEXPECTED_ERROR", response.status);
402:      throw safeError("UNEXPECTED_ERROR", response.status);
412:      throw safeError("UNEXPECTED_ERROR", response.status);
425:        throw safeError("UNEXPECTED_ERROR", response.status);
444:      seenCursors.has(nextCursor.encoded) ||
447:      throw safeError("UNEXPECTED_ERROR", response.status);
449:    seenCursors.add(nextCursor.encoded);
473:  if (response.status !== 201) throw safeError("UNEXPECTED_ERROR", response.status);
477:  if (!parsed || parsed.status !== "draft") throw safeError("UNEXPECTED_ERROR", response.status);
493:    (keys[0] === "status" &&
494:      (typeof input.status !== "string" || !STATUSES.has(input.status as ResponseStatus))) ||
495:    (keys[0] !== "responseText" && keys[0] !== "status")
500:    `${responseBase(targetId)}/${encodeURIComponent(responseId)}`,
509:  if (response.status !== 200) throw safeError("UNEXPECTED_ERROR", response.status);
513:  if (!parsed) throw safeError("UNEXPECTED_ERROR", response.status);
524:    `${responseBase(targetId)}/${encodeURIComponent(responseId)}`,
529:  if (response.status !== 200) throw safeError("UNEXPECTED_ERROR", response.status);
540:    throw safeError("UNEXPECTED_ERROR", response.status);
```

### Tool call: `Bash` — 2026-12-02T20:01:53.119Z

```json
{
  "command": "cd \"[REPO]\" && git show pr-160:src/lib/api/review-responses.ts | sed -n 1,30p; git show pr-160:src/lib/api/review-responses.ts | sed -n 105,200p; git show pr-160:src/lib/api/review-responses.ts | sed -n 262,300p",
  "description": "Read Neel's cursor and envelope validation"
}
```

### Tool result — 2026-12-02T20:01:53.269Z

```
import type {
  CreateReviewResponseInput,
  ResponseStatus,
  ReviewResponse,
  ReviewResponseError as ReviewResponseErrorContract,
  UpdateReviewResponseInput,
} from "@/types/review-response";

const MAX_RESPONSE_BYTES = 2_097_152;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|\+00:00)$/;
const CURSOR_PATTERN = /^[A-Za-z0-9_-]{1,512}$/;
const RESPONSE_KEYS = [
  "id",
  "analysisTargetId",
  "reviewId",
  "responseText",
  "status",
  "createdAt",
  "updatedAt",
] as const;
const STATUSES = new Set<ResponseStatus>(["draft", "ready_to_post", "manually_posted"]);
const WHITESPACE =
  "\\u0009-\\u000D\\u0020\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF";
const EDGE_WHITESPACE = new RegExp(`^[${WHITESPACE}]+|[${WHITESPACE}]+$`, "gu");
const INVISIBLE_ONLY = new RegExp(`^[${WHITESPACE}\\u200B\\u200C\\u200D\\u2060]*$`, "u");
const INVALID_CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/u;

type ErrorCode = ReviewResponseErrorContract["code"];
    return null;
  }
  const normalized = value.replace(EDGE_WHITESPACE, "");
  const length = Array.from(normalized).length;
  if (length < 1 || length > 4_000 || INVISIBLE_ONLY.test(normalized)) return null;
  return normalized;
}

function compareTuple(
  left: Pick<ReviewResponse, "createdAt" | "id">,
  right: Pick<ReviewResponse, "createdAt" | "id">,
): number {
  const leftTimestamp = timestampSortKey(left.createdAt)!;
  const rightTimestamp = timestampSortKey(right.createdAt)!;
  if (leftTimestamp !== rightTimestamp) return leftTimestamp < rightTimestamp ? -1 : 1;
  return left.id === right.id ? 0 : left.id < right.id ? -1 : 1;
}

function parseResponse(value: unknown, targetId: string): ReviewResponse | null {
  if (!isRecord(value) || !hasExactKeys(value, RESPONSE_KEYS)) return null;
  if (
    !isCanonicalUuid(value.id) ||
    value.analysisTargetId !== targetId ||
    !isCanonicalUuid(value.reviewId) ||
    typeof value.responseText !== "string" ||
    normalizedResponseText(value.responseText) !== value.responseText ||
    typeof value.status !== "string" ||
    !STATUSES.has(value.status as ResponseStatus) ||
    typeof value.createdAt !== "string" ||
    timestampSortKey(value.createdAt) === null ||
    typeof value.updatedAt !== "string" ||
    timestampSortKey(value.updatedAt) === null
  ) {
    return null;
  }
  return value as ReviewResponse;
}

function decodeBase64Url(value: string): string | null {
  try {
    const padded =
      value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function encodeBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");
}

function parseCursor(value: unknown, targetId: string): CursorValue | null {
  if (typeof value !== "string" || !CURSOR_PATTERN.test(value)) return null;
  const decoded = decodeBase64Url(value);
  if (decoded === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(decoded);
  } catch {
    return null;
  }
  if (
    !isRecord(parsed) ||
    !hasExactKeys(parsed, ["v", "targetId", "createdAt", "id"]) ||
    parsed.v !== 1 ||
    parsed.targetId !== targetId ||
    typeof parsed.createdAt !== "string" ||
    timestampSortKey(parsed.createdAt) === null ||
    !isCanonicalUuid(parsed.id)
  ) {
    return null;
  }
  const canonical = JSON.stringify({
    v: 1,
    targetId: parsed.targetId,
    createdAt: parsed.createdAt,
    id: parsed.id,
  });
  const encoded = encodeBase64Url(canonical);
  if (encoded !== value) return null;
  return {
    encoded: value,
    targetId,
    createdAt: parsed.createdAt,
    id: parsed.id,
  };
}

async function readBoundedJson(response: Response): Promise<unknown> {
  const contentLength = response.headers.get("content-length");
}

async function throwHttpError(response: Response, signal?: AbortSignal): Promise<never> {
  let payload: unknown;
  try {
    payload = await readBoundedJson(response);
    throwIfAborted(signal);
  } catch (error) {
    rethrowAbort(error, signal);
    throw safeError("UNEXPECTED_ERROR", response.status);
  }
  if (
    !isRecord(payload) ||
    !hasExactKeys(payload, ["success", "error"]) ||
    payload.success !== false ||
    !isRecord(payload.error) ||
    !hasExactKeys(
      payload.error,
      Object.hasOwn(payload.error, "fieldErrors")
        ? ["code", "message", "fieldErrors"]
        : ["code", "message"],
    ) ||
    typeof payload.error.code !== "string" ||
    typeof payload.error.message !== "string" ||
    (Object.hasOwn(payload.error, "fieldErrors") &&
      (!isRecord(payload.error.fieldErrors) ||
        !Object.values(payload.error.fieldErrors).every((value) => typeof value === "string")))
  ) {
    throw safeError("UNEXPECTED_ERROR", response.status);
  }
  const serverCode = payload.error.code;
  if (response.status === 401) throw safeError("AUTHENTICATION_REQUIRED", response.status);
  if (
    response.status === 404 &&
    ["TARGET_NOT_FOUND", "REVIEW_NOT_FOUND", "RESPONSE_NOT_FOUND"].includes(serverCode)
  ) {
    throw safeError(serverCode as ErrorCode, response.status);
  }
  if (response.status === 409 && serverCode === "RESPONSE_EXISTS") {
```

### Assistant — 2026-12-02T20:02:56.407Z

The approach is settled. Two things to check before writing code: how the DB test runner finds test files, and whether #159 is close to merging, since my branch needs its table.

### Tool call: `Bash` — 2026-12-02T20:02:57.758Z

```json
{
  "command": "cd \"[REPO]\" && cat tests/db/run.sh | head -60; gh pr view 159 --json mergeable,mergeStateStatus,reviews -q '\"\\(.mergeable) \\(.mergeStateStatus) \\([.reviews[]|\"\\(.author.login):\\(.state)\"]|join(\",\"))\"'; git show pr-159:tests/db/review-responses-persistence.test.sql | sed -n 1,60p",
  "description": "Check DB test runner, #159 status, Deep's test setup"
}
```

### Tool result — 2026-12-02T20:02:59.565Z

```
#!/usr/bin/env bash
# Runs the database tests against a throwaway PostgreSQL database.
#
# Requires Node 24+, PostgreSQL 15+ client tools (psql, createdb, dropdb) and a server you can connect to
# as a role that may create databases. Connection settings come from the standard PG* variables
# (PGHOST, PGPORT, PGUSER, PGPASSWORD); the defaults work with a local Homebrew PostgreSQL.

set -euo pipefail

cd "$(dirname "$0")/../.."

# Reject Supabase version collisions before creating a database or executing any SQL.
# WSL users can point MIGRATION_CHECK_NODE at their installed Windows node.exe.
"${MIGRATION_CHECK_NODE:-node}" --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/migrations/check-migration-versions.mjs

db="reviewlens_test_$$"
export PGOPTIONS="${PGOPTIONS:-} -c client_min_messages=warning"
psql_args=(--no-psqlrc --quiet --set ON_ERROR_STOP=1 --dbname "$db")

createdb "$db"
trap 'dropdb --if-exists "$db"' EXIT

psql "${psql_args[@]}" --file tests/db/supabase-auth-shim.sql

for migration in supabase/migrations/*.sql; do
  echo "Applying ${migration}"
  psql "${psql_args[@]}" --file "$migration"
done

for test_file in tests/db/*.test.sql; do
  echo "Running ${test_file}"
  psql "${psql_args[@]}" --file "$test_file"
done

echo "Running two-session ingestion start-limit regression"
bash tests/db/ingestion-start-limit-concurrency.test.sh "$db"

echo "Running concurrent paid Q&A reservation regression"
bash tests/db/review-question-quota-concurrency.test.sh "$db"

echo "Running two-session duplicate review regression"
bash tests/db/review-deduplication-concurrency.test.sh "$db"

echo "Running pre-existing duplicate review migration regression"
bash tests/db/review-deduplication-migration.test.sh "$db"

echo "Running two-session re-ingestion refresh regression"
bash tests/db/reingest-concurrency.test.sh "$db"
echo "Running two-session refresh promotion regression"
bash tests/db/promote-refresh-current-dataset-concurrency.test.sh "$db"
echo "Running two-session Save As consistency regression"
bash tests/db/save-analysis-as-concurrency.test.sh "$db"

echo "Running two-session Q&A history clear regression"
bash tests/db/clear-review-qa-history-concurrency.test.sh "$db"

echo "All database tests passed."
MERGEABLE CLEAN neel-0064:CHANGES_REQUESTED,neel-0064:APPROVED,shawnd121:APPROVED
-- S3-G-001 database tests: review responses persist securely within the owning analysis, with
-- database-enforced association, text, lifecycle and privileges, and survive the existing review
-- lifecycle (refresh, failed refresh, duplicate re-ingestion, Save As, analysis delete).
-- Run with `npm run test:db`. Everything is one transaction and rolls back.
--
-- User A: b6100000-0000-4000-8000-0000000000a1  targets a1 (refreshed, Save As source), a2 (deleted)
-- User B: b6100000-0000-4000-8000-0000000000b1  target b1
--
-- Review lifecycle RPCs run as the database owner, as in the S3-009/S3-010 tests (their service_role
-- grants are covered there). Every response read and write runs as an authenticated user through RLS,
-- except the section that proves the trigger also binds privileged roles.

\set ON_ERROR_STOP on
\set QUIET on

\set owner_a 'b6100000-0000-4000-8000-0000000000a1'
\set owner_b 'b6100000-0000-4000-8000-0000000000b1'
\set a1 'b6100000-0000-4000-8000-00000000a001'
\set a2 'b6100000-0000-4000-8000-00000000a002'
\set b1 'b6100000-0000-4000-8000-00000000b001'
\set r_a2 'b6100000-0000-4000-8000-0000000002a2'
\set r_b1 'b6100000-0000-4000-8000-0000000002b1'
\set r_a2_free 'b6100000-0000-4000-8000-0000000003a2'
\set identity '{"placeId":"ChIJResponseA1","businessName":"Response A1"}'

begin;

-- Fails the test unless the statement raises the given SQLSTATE. p_name, when given, must equal the
-- violated constraint (23xxx) or the message (P0001). Runs with the caller's role, so RLS applies.
create function pg_temp.expect_error(p_sql text, p_state text, p_label text, p_name text default null)
returns void language plpgsql as $$
declare
  got_state text;
  got_constraint text;
  got_message text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics got_state = returned_sqlstate, got_constraint = constraint_name,
      got_message = message_text;
    if got_state is distinct from p_state or (p_name is not null and p_name is distinct from
        case when got_state = 'P0001' then got_message else got_constraint end) then
      raise exception '%: expected % %, got % % (%)', p_label, p_state, coalesce(p_name, ''),
        got_state, coalesce(nullif(got_constraint, ''), ''), got_message;
    end if;
    return;
  end;
  raise exception '%: statement succeeded but should fail with %', p_label, p_state;
end
$$;

create function pg_temp.id(p_name text) returns uuid language sql stable as $$
  select pg_catalog.current_setting('test.' || p_name)::uuid
$$;

select pg_catalog.set_config('test.owner_a', :'owner_a', true), pg_catalog.set_config('test.owner_b', :'owner_b', true),
  pg_catalog.set_config('test.a1', :'a1', true), pg_catalog.set_config('test.a2', :'a2', true),
  pg_catalog.set_config('test.b1', :'b1', true), pg_catalog.set_config('test.r_a2', :'r_a2', true),
  pg_catalog.set_config('test.r_b1', :'r_b1', true), pg_catalog.set_config('test.r_a2_free', :'r_a2_free', true) \gset
```

### Assistant — 2026-12-02T20:03:01.607Z

#159 is approved and mergeable, so I'll stack my branch on it, the way Shawn stacked #161. Once Deep merges, my PR diff will show only my files.

### Tool call: `Bash` — 2026-12-02T20:03:02.412Z

```json
{
  "command": "cd \"[REPO]\" && git reset -q --hard pr-159 && git log --oneline -3 && git merge-base --is-ancestor main HEAD && echo \"contains main\"",
  "description": "Base feature branch on PR #159 head"
}
```

### Tool result — 2026-12-02T20:03:06.868Z

```
9199c42 S3-G-001: Validate supplied status before text-change reset
a03adec S3-G-001: Fix doc formatting and restore escaped text vectors
7748e44 Merge main (S3-G-000 contract) into S3-G-001
contains main
```

### Assistant — 2026-12-02T20:03:09.832Z

The branch now sits on Deep's G-001 head. First module: the text validator, matching the contract's five ordered steps and Deep's SQL.

### Tool call: `Write` — 2026-12-02T20:03:24.029Z

```json
{
  "file_path": "[REPO]/src/services/review-responses/response-text.ts",
  "content": "/**\n * S3-G-003: the server side of the Feature G response-text rules (G-BR-005), applied in the\n * contract's order. The database trigger from S3-G-001 applies the same rules again, so a value this\n * accepts is stored as returned here, and a value this rejects is never sent.\n *\n * Deliberately separate from `src/services/reviews/storable-text.ts`, which removes NUL and repairs\n * lone surrogates: response text is rejected, never silently changed, except for trimming.\n */\n\nexport const MAX_RESPONSE_TEXT_CODE_POINTS = 4_000;\n\n/**\n * The shared whitespace set, as an explicit list rather than `String.prototype.trim()` (the contract\n * allows `trim()` only while tests prove it matches; tests prove this list matches both).\n */\nexport const RESPONSE_WHITESPACE = [\n  \"\\u0009\", \"\\u000A\", \"\\u000B\", \"\\u000C\", \"\\u000D\", \" \", \" \", \" \",\n  \" \", \" \", \" \", \" \", \" \", \" \", \" \", \" \",\n  \" \", \" \", \" \", \" \", \" \", \" \", \" \", \"　\", \"﻿\",\n] as const; // prettier-ignore\n\n/** Format invisibles that do not count as content on their own (step 5). */\nconst FORMAT_INVISIBLES = [\"​\", \"‌\", \"‍\", \"⁠\", \"﻿\"] as const;\n\nconst WHITESPACE = new Set<string>(RESPONSE_WHITESPACE);\nconst BLANK = new Set<string>([...RESPONSE_WHITESPACE, ...FORMAT_INVISIBLES]);\n\n/** Step 2: NUL, U+0001–U+001F except TAB/LF/CR, and U+007F–U+009F. */\nconst DISALLOWED_CONTROL = /[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F-\\u009F]/u;\n\nexport type ResponseTextFailure =\n  | \"NOT_A_STRING\"\n  | \"INVALID_CHARACTERS\"\n  | \"TOO_SHORT\"\n  | \"TOO_LONG\"\n  | \"NO_VISIBLE_CONTENT\";\n\nexport type ResponseTextResult =\n  { ok: true; text: string } | { ok: false; reason: ResponseTextFailure };\n\nfunction hasUnpairedSurrogate(value: string) {\n  for (let index = 0; index < value.length; index += 1) {\n    const unit = value.charCodeAt(index);\n    if (unit >= 0xd800 && unit <= 0xdbff) {\n      const next = value.charCodeAt(index + 1);\n      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;\n      index += 1; // A valid pair.\n    } else if (unit >= 0xdc00 && unit <= 0xdfff) {\n      return true;\n    }\n  }\n  return false;\n}\n\n/** Step 3: removes leading and trailing code points in the shared whitespace set only. */\nexport function trimResponseWhitespace(value: string) {\n  const codePoints = Array.from(value);\n  let start = 0;\n  let end = codePoints.length;\n  while (start < end && WHITESPACE.has(codePoints[start])) start += 1;\n  while (end > start && WHITESPACE.has(codePoints[end - 1])) end -= 1;\n  return codePoints.slice(start, end).join(\"\");\n}\n\n/**\n * Validates and normalizes response text (G-BR-005):\n * 1. a string; 2. before trimming, no unpaired surrogate or disallowed control; 3. trim the shared\n * whitespace set; 4. 1–4,000 code points; 5. not only whitespace and format invisibles.\n */\nexport function validateResponseText(value: unknown): ResponseTextResult {\n  if (typeof value !== \"string\") return { ok: false, reason: \"NOT_A_STRING\" };\n  if (hasUnpairedSurrogate(value) || DISALLOWED_CONTROL.test(value)) {\n    return { ok: false, reason: \"INVALID_CHARACTERS\" };\n  }\n  const text = trimResponseWhitespace(value);\n  const codePoints = Array.from(text);\n  if (codePoints.length < 1) return { ok: false, reason: \"TOO_SHORT\" };\n  if (codePoints.length > MAX_RESPONSE_TEXT_CODE_POINTS) return { ok: false, reason: \"TOO_LONG\" };\n  if (codePoints.every((codePoint) => BLANK.has(codePoint))) {\n    return { ok: false, reason: \"NO_VISIBLE_CONTENT\" };\n  }\n  return { ok: true, text };\n}\n\n/** Safe, user-facing messages. They never echo the submitted text. */\nexport const RESPONSE_TEXT_MESSAGES: Record<ResponseTextFailure, string> = {\n  NOT_A_STRING: \"Enter the response as text.\",\n  INVALID_CHARACTERS: \"The response contains characters that can't be saved.\",\n  TOO_SHORT: \"Enter a response.\",\n  TOO_LONG: `Keep the response to at most ${MAX_RESPONSE_TEXT_CODE_POINTS.toLocaleString(\"en-US\")} characters.`,\n  NO_VISIBLE_CONTENT: \"Enter a response with visible text.\",\n};\n"
}
```

### Tool result — 2026-12-02T20:03:24.140Z

```
File created successfully at: [REPO]/src/services/review-responses/response-text.ts (file state is current in your context — no need to Read it back)
```

### Assistant — 2026-12-02T20:03:25.286Z

Next, the cursor module: strict decode, canonical re-encode, a real-UTC-timestamp check, and precise key comparison.

### Tool call: `Write` — 2026-12-02T20:03:40.463Z

```json
{
  "file_path": "[REPO]/src/services/review-responses/response-cursor.ts",
  "content": "/**\n * S3-G-003: the opaque list cursor from the Feature G contract (\"Cursor format and validation\").\n *\n * A cursor is unpadded base64url of the canonical UTF-8 JSON\n * `{\"v\":1,\"targetId\":\"<uuid>\",\"createdAt\":\"<database timestamp>\",\"id\":\"<uuid>\"}`.\n * `createdAt` is the exact timestamp text the database returned for the last emitted row, never\n * re-formatted through `Date`, so microseconds survive. Any defect, including a different target,\n * makes `decodeResponseCursor` return null; the route answers 400 INVALID_CURSOR without saying why.\n */\n\nexport const MAX_CURSOR_LENGTH = 512;\n\nconst CURSOR_ALPHABET = /^[A-Za-z0-9_-]+$/;\n/** Canonical lowercase 8-4-4-4-12 form. Database UUIDs are already returned this way. */\nexport const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;\nconst UTC_TIMESTAMP =\n  /^(\\d{4})-(\\d{2})-(\\d{2})T(\\d{2}):(\\d{2}):(\\d{2})(?:\\.(\\d{1,6}))?(?:Z|\\+00:00)$/;\n\nexport type ResponseKey = { createdAt: string; id: string };\nexport type ResponseCursor = ResponseKey & { targetId: string };\n\nfunction daysInMonth(year: number, month: number) {\n  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;\n  return [4, 6, 9, 11].includes(month) ? 30 : 31;\n}\n\n/**\n * A sortable key for a real UTC timestamp in the contract's form (no leap second, at most six\n * fraction digits, `Z` or `+00:00`), or null. Fractions are padded to microseconds, so `.5` and\n * `.500000` compare equal, as they do in PostgreSQL.\n */\nexport function utcTimestampKey(value: string): string | null {\n  const match = UTC_TIMESTAMP.exec(value);\n  if (!match) return null;\n  const [, year, month, day, hour, minute, second, fraction = \"\"] = match;\n  const y = Number(year);\n  const m = Number(month);\n  if (\n    y < 1 ||\n    m < 1 ||\n    m > 12 ||\n    Number(day) < 1 ||\n    Number(day) > daysInMonth(y, m) ||\n    Number(hour) > 23 ||\n    Number(minute) > 59 ||\n    Number(second) > 59\n  ) {\n    return null;\n  }\n  return `${year}${month}${day}${hour}${minute}${second}${fraction.padEnd(6, \"0\")}`;\n}\n\n/** Orders rows by (createdAt, id) exactly as PostgreSQL orders timestamptz and uuid. */\nexport function compareResponseKeys(left: ResponseKey, right: ResponseKey) {\n  const leftTime = utcTimestampKey(left.createdAt);\n  const rightTime = utcTimestampKey(right.createdAt);\n  if (leftTime === null || rightTime === null) throw new Error(\"Invalid response timestamp.\");\n  if (leftTime !== rightTime) return leftTime < rightTime ? -1 : 1;\n  // Lowercase hex UUIDs sort as text exactly as PostgreSQL sorts uuid (byte order).\n  return left.id === right.id ? 0 : left.id < right.id ? -1 : 1;\n}\n\nfunction canonicalJson(cursor: ResponseCursor) {\n  // Fixed property order; JSON.stringify adds no whitespace.\n  return JSON.stringify({\n    v: 1,\n    targetId: cursor.targetId,\n    createdAt: cursor.createdAt,\n    id: cursor.id,\n  });\n}\n\nexport function encodeResponseCursor(cursor: ResponseCursor) {\n  return Buffer.from(canonicalJson(cursor), \"utf8\").toString(\"base64url\");\n}\n\n/** The cursor for `targetId`, or null for any malformed, noncanonical or foreign value. */\nexport function decodeResponseCursor(value: string, targetId: string): ResponseCursor | null {\n  if (value.length < 1 || value.length > MAX_CURSOR_LENGTH || !CURSOR_ALPHABET.test(value)) {\n    return null;\n  }\n  let parsed: unknown;\n  try {\n    const json = new TextDecoder(\"utf-8\", { fatal: true }).decode(\n      Buffer.from(value, \"base64url\"),\n    );\n    parsed = JSON.parse(json);\n  } catch {\n    return null;\n  }\n  if (typeof parsed !== \"object\" || parsed === null || Array.isArray(parsed)) return null;\n  const record = parsed as Record<string, unknown>;\n  if (\n    Object.keys(record).join(\",\") !== \"v,targetId,createdAt,id\" ||\n    record.v !== 1 ||\n    typeof record.targetId !== \"string\" ||\n    !CANONICAL_UUID.test(record.targetId) ||\n    typeof record.createdAt !== \"string\" ||\n    utcTimestampKey(record.createdAt) === null ||\n    typeof record.id !== \"string\" ||\n    !CANONICAL_UUID.test(record.id)\n  ) {\n    return null;\n  }\n  const cursor = { targetId: record.targetId, createdAt: record.createdAt, id: record.id };\n  // Re-encoding rejects whitespace, reordered or duplicate keys, `1.0`, escapes and lenient base64.\n  if (encodeResponseCursor(cursor) !== value || cursor.targetId !== targetId) return null;\n  return cursor;\n}\n"
}
```

### Tool result — 2026-12-02T20:03:40.516Z

```
File created successfully at: [REPO]/src/services/review-responses/response-cursor.ts (file state is current in your context — no need to Read it back)
```

### Assistant — 2026-12-02T20:03:42.595Z

Now the store: row validation, the branch-aware keyset fill, the 2 MiB envelope fit, and the mutations with their database-error mapping.

### User — 2026-12-02T20:13:50.888Z

Your response above was cut off mid-stream. Resume directly from where it stops — no apology, no recap. If none of it survived, answer the request from the start.

### Tool call: `Write` — 2026-12-02T20:22:04.787Z

```json
{
  "file_path": "[REPO]/src/services/review-responses/review-response-store.ts",
  "content": "import \"server-only\";\n\nimport type { SupabaseClient } from \"@supabase/supabase-js\";\nimport type { ResponseStatus, ReviewResponse, ReviewResponseList } from \"@/types/review-response\";\nimport {\n  CANONICAL_UUID,\n  compareResponseKeys,\n  encodeResponseCursor,\n  type ResponseKey,\n  utcTimestampKey,\n} from \"./response-cursor\";\nimport { validateResponseText } from \"./response-text\";\n\n/**\n * S3-G-003: reads and writes `public.review_responses` (S3-G-001) for one owned analysis.\n *\n * `client` must be the cookie-scoped session client, never a service-role client, so RLS checks\n * ownership again on every statement. The caller has already proven, with getOwnedTargetOrThrow,\n * that `targetId` belongs to the session user, and passes the database's own spelling of the id.\n * Every query is filtered by that target and, for a single response, by its id too.\n */\n\nexport const RESPONSE_PAGE_SIZE = 100;\n/** The complete serialized `{success,data}` envelope of one list page, in UTF-8 bytes. */\nexport const MAX_RESPONSE_PAGE_BYTES = 2 * 1024 * 1024;\n\nconst TABLE = \"review_responses\";\nconst COLUMNS = \"id, analysis_target_id, review_id, response_text, status, created_at, updated_at\";\nconst STATUSES: readonly ResponseStatus[] = [\"draft\", \"ready_to_post\", \"manually_posted\"];\n\nexport type ReviewResponseStoreErrorCode =\n  | \"TARGET_NOT_FOUND\"\n  | \"REVIEW_NOT_FOUND\"\n  | \"RESPONSE_NOT_FOUND\"\n  | \"RESPONSE_EXISTS\"\n  | \"INVALID_RESPONSE_TEXT\"\n  | \"INVALID_RESPONSE_STATUS\"\n  | \"REVIEW_RESPONSES_UNAVAILABLE\";\n\n/** Carries only a category. The message the route shows is chosen by the route. */\nexport class ReviewResponseStoreError extends Error {\n  constructor(readonly code: ReviewResponseStoreErrorCode) {\n    super(code);\n    this.name = \"ReviewResponseStoreError\";\n  }\n}\n\nconst unavailable = () => new ReviewResponseStoreError(\"REVIEW_RESPONSES_UNAVAILABLE\");\n\ntype DatabaseError = { code?: unknown; message?: unknown } | null;\n\n/** Maps a failed insert or update to a safe category. Nothing from the error is returned. */\nfunction writeError(error: NonNullable<DatabaseError>) {\n  switch (error.code) {\n    case \"23505\": // review_responses_one_per_review_key: never upsert (G-BR-004).\n      return new ReviewResponseStoreError(\"RESPONSE_EXISTS\");\n    case \"23503\": // The review (or its analysis) was deleted after the check.\n      return new ReviewResponseStoreError(\"REVIEW_NOT_FOUND\");\n    case \"42501\": // RLS: the analysis is no longer owned by the session user.\n      return new ReviewResponseStoreError(\"TARGET_NOT_FOUND\");\n    case \"23502\":\n    case \"23514\":\n      // The trigger and CHECK constraints name the field in the message (S3-G-001).\n      return new ReviewResponseStoreError(\n        typeof error.message === \"string\" && error.message.toLowerCase().includes(\"status\")\n          ? \"INVALID_RESPONSE_STATUS\"\n          : \"INVALID_RESPONSE_TEXT\",\n      );\n    default:\n      return unavailable();\n  }\n}\n\n/**\n * The row as the shared ReviewResponse, or null if it breaks the contract (wrong target, unknown\n * status, unstored text, or a timestamp that could not round-trip through a cursor).\n */\nfunction toReviewResponse(row: unknown, targetId: string): ReviewResponse | null {\n  if (typeof row !== \"object\" || row === null) return null;\n  const value = row as Record<string, unknown>;\n  if (\n    typeof value.id !== \"string\" ||\n    !CANONICAL_UUID.test(value.id) ||\n    value.analysis_target_id !== targetId ||\n    typeof value.review_id !== \"string\" ||\n    !CANONICAL_UUID.test(value.review_id) ||\n    typeof value.response_text !== \"string\" ||\n    validateResponseText(value.response_text).ok !== true ||\n    !STATUSES.includes(value.status as ResponseStatus) ||\n    typeof value.created_at !== \"string\" ||\n    utcTimestampKey(value.created_at) === null ||\n    typeof value.updated_at !== \"string\" ||\n    utcTimestampKey(value.updated_at) === null\n  ) {\n    return null;\n  }\n  // Key order is the wire order. Timestamps are the database's exact text (no Date round trip).\n  return {\n    id: value.id,\n    analysisTargetId: targetId,\n    reviewId: value.review_id,\n    responseText: value.response_text,\n    status: value.status as ResponseStatus,\n    createdAt: value.created_at,\n    updatedAt: value.updated_at,\n  };\n}\n\nfunction toReviewResponses(data: unknown, targetId: string, limit: number) {\n  if (!Array.isArray(data) || data.length > limit) throw unavailable();\n  return data.map((row) => {\n    const response = toReviewResponse(row, targetId);\n    if (!response) throw unavailable();\n    return response;\n  });\n}\n\ntype ListOptions = { pageSize?: number; maxPageBytes?: number };\n\n/**\n * One page of the analysis's responses in ascending (createdAt, id) order, after `cursor` when one\n * is given (G-BR-015: no total cap, no offsets).\n *\n * Rows come from two structured, target-scoped keyset queries: the same timestamp with a greater\n * id, then a greater timestamp. The database may return fewer rows than asked for, so a short\n * result never ends a branch: each branch continues from its own last row until a query returns\n * nothing or 101 rows are gathered (100 to emit plus one that proves another page exists). The page\n * is then cut down, if needed, so the whole envelope fits in 2 MiB, and `nextCursor` names the last\n * emitted row. Any failure rejects the whole page; nothing partial is returned.\n */\nexport async function listReviewResponsePage(\n  client: SupabaseClient,\n  targetId: string,\n  cursor: ResponseKey | null,\n  { pageSize = RESPONSE_PAGE_SIZE, maxPageBytes = MAX_RESPONSE_PAGE_BYTES }: ListOptions = {},\n): Promise<ReviewResponseList> {\n  const wanted = pageSize + 1;\n  const gathered: ReviewResponse[] = [];\n  let last: ResponseKey | null = cursor;\n\n  const scoped = () => client.from(TABLE).select(COLUMNS).eq(\"analysis_target_id\", targetId);\n\n  /** Appends a batch, which must continue the strict ascending order after `after`. */\n  const take = async (\n    query: PromiseLike<{ data: unknown; error: DatabaseError }>,\n    limit: number,\n    belongs: (row: ReviewResponse) => boolean,\n  ) => {\n    const { data, error } = await query;\n    if (error) throw unavailable();\n    const batch = toReviewResponses(data, targetId, limit);\n    for (const row of batch) {\n      const previous = gathered.at(-1) ?? last;\n      if (!belongs(row) || (previous && compareResponseKeys(previous, row) >= 0)) {\n        throw unavailable(); // Out of order or outside the branch: never guess.\n      }\n      gathered.push(row);\n    }\n    return batch;\n  };\n\n  let exhausted = false;\n  if (!last) {\n    const limit = wanted;\n    const batch = await take(\n      scoped()\n        .order(\"created_at\", { ascending: true })\n        .order(\"id\", { ascending: true })\n        .limit(limit),\n      limit,\n      () => true,\n    );\n    if (batch.length === 0) exhausted = true;\n    else last = batch.at(-1)!;\n  }\n\n  while (!exhausted && gathered.length < wanted) {\n    const position: ResponseKey = last!;\n    const positionTime = utcTimestampKey(position.createdAt);\n\n    // Branch 1: the same timestamp, greater id. Continues from its own last id until empty.\n    let equalFrom = position.id;\n    while (gathered.length < wanted) {\n      const limit = wanted - gathered.length;\n      const batch = await take(\n        scoped()\n          .eq(\"created_at\", position.createdAt)\n          .gt(\"id\", equalFrom)\n          .order(\"id\", { ascending: true })\n          .limit(limit),\n        limit,\n        (row) => utcTimestampKey(row.createdAt) === positionTime,\n      );\n      if (batch.length === 0) break;\n      equalFrom = batch.at(-1)!.id;\n    }\n    if (gathered.length >= wanted) break;\n\n    // Branch 2: a greater timestamp. A non-empty result moves the position to its last row, and the\n    // loop continues from there with both query shapes. Only an empty result ends the list.\n    const limit = wanted - gathered.length;\n    const batch = await take(\n      scoped()\n        .gt(\"created_at\", position.createdAt)\n        .order(\"created_at\", { ascending: true })\n        .order(\"id\", { ascending: true })\n        .limit(limit),\n      limit,\n      (row) => utcTimestampKey(row.createdAt)! > positionTime!,\n    );\n    if (batch.length === 0) exhausted = true;\n    else last = batch.at(-1)!;\n  }\n\n  return fitPage(targetId, gathered, pageSize, maxPageBytes);\n}\n\nconst byteLength = (value: string) => Buffer.byteLength(value, \"utf8\");\n\n/**\n * Emits as many gathered rows as fit both the row limit and the byte limit of the complete\n * `{\"success\":true,\"data\":{...}}` serialization. Any gathered row not emitted proves another page.\n */\nfunction fitPage(\n  targetId: string,\n  gathered: ReviewResponse[],\n  pageSize: number,\n  maxPageBytes: number,\n): ReviewResponseList {\n  const envelope = (page: ReviewResponseList) => JSON.stringify({ success: true, data: page });\n  const page = (count: number): ReviewResponseList => {\n    const responses = gathered.slice(0, count);\n    const lastEmitted = responses.at(-1);\n    return {\n      targetId,\n      responses,\n      nextCursor:\n        count < gathered.length && lastEmitted\n          ? encodeResponseCursor({\n              targetId,\n              createdAt: lastEmitted.createdAt,\n              id: lastEmitted.id,\n            })\n          : null,\n    };\n  };\n\n  // Size arithmetic avoids serializing up to 100 candidate pages: an envelope is the empty envelope\n  // plus each row's JSON, the commas between rows, and the cursor in place of `null`.\n  const empty = byteLength(envelope(page(0)));\n  const rowBytes = gathered.map((row) => byteLength(JSON.stringify(row)));\n  let count = Math.min(pageSize, gathered.length);\n  const sizeOf = (n: number) => {\n    const cursor = page(n).nextCursor;\n    const rows = rowBytes.slice(0, n).reduce((sum, bytes) => sum + bytes, 0);\n    return empty + rows + Math.max(n - 1, 0) + (cursor ? byteLength(JSON.stringify(cursor)) - 4 : 0);\n  };\n  while (count > 0 && sizeOf(count) > maxPageBytes) count -= 1;\n\n  const result = page(count);\n  // The final serialization is measured too. A page with rows left over must advance, so an empty\n  // page that still has rows (one row cannot fit) fails instead of looping the client.\n  if (byteLength(envelope(result)) > maxPageBytes || (count === 0 && gathered.length > 0)) {\n    throw unavailable();\n  }\n  return result;\n}\n\n/**\n * Creates a draft response (G-BR-006) for a review of this analysis. The review is looked up by id\n * and target, selecting only its id, so another analysis's review is never read. A duplicate is\n * RESPONSE_EXISTS; the existing response is not changed.\n */\nexport async function createReviewResponse(\n  client: SupabaseClient,\n  targetId: string,\n  reviewId: string,\n  responseText: string,\n): Promise<ReviewResponse> {\n  if (!CANONICAL_UUID.test(reviewId)) throw new ReviewResponseStoreError(\"REVIEW_NOT_FOUND\");\n  const review = await client\n    .from(\"reviews\")\n    .select(\"id\")\n    .eq(\"id\", reviewId)\n    .eq(\"analysis_target_id\", targetId)\n    .maybeSingle();\n  if (review.error) throw unavailable();\n  if (!review.data) throw new ReviewResponseStoreError(\"REVIEW_NOT_FOUND\");\n\n  const { data, error } = await client\n    .from(TABLE)\n    .insert({ analysis_target_id: targetId, review_id: reviewId, response_text: responseText })\n    .select(COLUMNS)\n    .single();\n  if (error) throw writeError(error);\n  const created = toReviewResponse(data, targetId);\n  if (!created || created.reviewId !== reviewId || created.status !== \"draft\") throw unavailable();\n  return created;\n}\n\n/**\n * Changes exactly the text or the status of one response of this analysis and returns the stored\n * row. The database resets the status to draft when the normalized text changes (S3-G-001).\n */\nexport async function updateReviewResponse(\n  client: SupabaseClient,\n  targetId: string,\n  responseId: string,\n  change: { responseText: string } | { status: ResponseStatus },\n): Promise<ReviewResponse> {\n  if (!CANONICAL_UUID.test(responseId)) throw new ReviewResponseStoreError(\"RESPONSE_NOT_FOUND\");\n  const { data, error } = await client\n    .from(TABLE)\n    .update(\"responseText\" in change ? { response_text: change.responseText } : { status: change.status })\n    .eq(\"id\", responseId)\n    .eq(\"analysis_target_id\", targetId)\n    .select(COLUMNS)\n    .maybeSingle();\n  if (error) throw writeError(error);\n  if (!data) throw new ReviewResponseStoreError(\"RESPONSE_NOT_FOUND\");\n  const updated = toReviewResponse(data, targetId);\n  if (!updated || updated.id !== responseId) throw unavailable();\n  return updated;\n}\n\n/** Deletes one response of this analysis; the review stays (G-BR-010). Zero rows is a 404. */\nexport async function deleteReviewResponse(\n  client: SupabaseClient,\n  targetId: string,\n  responseId: string,\n): Promise<void> {\n  if (!CANONICAL_UUID.test(responseId)) throw new ReviewResponseStoreError(\"RESPONSE_NOT_FOUND\");\n  const { data, error } = await client\n    .from(TABLE)\n    .delete()\n    .eq(\"id\", responseId)\n    .eq(\"analysis_target_id\", targetId)\n    .select(\"id\")\n    .maybeSingle();\n  if (error) throw unavailable();\n  if (!data) throw new ReviewResponseStoreError(\"RESPONSE_NOT_FOUND\");\n  if ((data as { id?: unknown }).id !== responseId) throw unavailable();\n}\n"
}
```

### Tool result — 2026-12-02T20:22:05.149Z

```
File created successfully at: [REPO]/src/services/review-responses/review-response-store.ts (file state is current in your context — no need to Read it back)
```

### Assistant — 2026-12-02T20:22:08.705Z

Now the request-body module: content-type check, a 64 KiB streaming read with strict UTF-8, and the strict POST/PATCH shapes.

### Tool call: `Write` — 2026-12-02T20:22:23.314Z

```json
{
  "file_path": "[REPO]/src/services/review-responses/response-request.ts",
  "content": "import { z } from \"zod\";\nimport type { ResponseStatus } from \"@/types/review-response\";\nimport { RESPONSE_TEXT_MESSAGES, validateResponseText } from \"./response-text\";\n\n/**\n * S3-G-003: reads and checks the JSON bodies of POST (create) and PATCH (edit text or status).\n * Everything here runs after authentication and the ownership check, and before the database.\n */\n\n/** 64 KiB of raw body bytes. A 4,000 code point response fits even with every character escaped. */\nexport const MAX_RESPONSE_BODY_BYTES = 64 * 1024;\n\nexport type ResponseRequestFailure = {\n  code: \"INVALID_REQUEST\" | \"INVALID_RESPONSE_TEXT\" | \"INVALID_RESPONSE_STATUS\";\n  message: string;\n  fieldErrors?: Record<string, string>;\n};\n\ntype Parsed<T> = { ok: true; value: T } | { ok: false; failure: ResponseRequestFailure };\n\nconst invalidRequest = (message: string): Parsed<never> => ({\n  ok: false,\n  failure: { code: \"INVALID_REQUEST\", message },\n});\n\n/**\n * The body as JSON, or a failure. Requires `application/json`, counts the actual bytes while\n * streaming (Content-Length may be absent or wrong) and stops reading past the limit, and decodes\n * strictly: invalid UTF-8 is rejected, never replaced.\n */\nexport async function readResponseJson(request: Request): Promise<Parsed<unknown>> {\n  const mediaType = request.headers.get(\"content-type\")?.split(\";\", 1)[0].trim().toLowerCase();\n  if (mediaType !== \"application/json\") return invalidRequest(\"Send the response as JSON.\");\n\n  const tooLarge = () => invalidRequest(\"The request is too large.\");\n  const declared = Number(request.headers.get(\"content-length\"));\n  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BODY_BYTES) return tooLarge();\n  if (!request.body) return invalidRequest(\"Send the response as JSON.\");\n\n  const reader = request.body.getReader();\n  const chunks: Uint8Array[] = [];\n  let total = 0;\n  while (true) {\n    const { done, value } = await reader.read();\n    if (done) break;\n    total += value.byteLength;\n    if (total > MAX_RESPONSE_BODY_BYTES) {\n      await reader.cancel().catch(() => {});\n      return tooLarge();\n    }\n    chunks.push(value);\n  }\n  const bytes = new Uint8Array(total);\n  let offset = 0;\n  for (const chunk of chunks) {\n    bytes.set(chunk, offset);\n    offset += chunk.byteLength;\n  }\n  try {\n    return { ok: true, value: JSON.parse(new TextDecoder(\"utf-8\", { fatal: true }).decode(bytes)) };\n  } catch {\n    return invalidRequest(\"Send the response as valid JSON.\");\n  }\n}\n\nfunction textFailure(value: unknown): Parsed<never> | { ok: true; text: string } {\n  const result = validateResponseText(value);\n  if (result.ok) return result;\n  const message = RESPONSE_TEXT_MESSAGES[result.reason];\n  return {\n    ok: false,\n    failure: { code: \"INVALID_RESPONSE_TEXT\", message, fieldErrors: { responseText: message } },\n  };\n}\n\n// Strict: unknown keys, null, arrays and wrong types are all rejected. Owner and target ids are\n// never accepted from the body (G-BR-002): the target is the URL's, after the ownership check.\nconst createSchema = z.strictObject({ reviewId: z.string(), responseText: z.string() });\nconst textChangeSchema = z.strictObject({ responseText: z.string() });\nconst statusChangeSchema = z.strictObject({ status: z.string() });\nconst STATUSES: readonly ResponseStatus[] = [\"draft\", \"ready_to_post\", \"manually_posted\"];\n\n/** POST body: exactly `{reviewId, responseText}`. The text comes back normalized. */\nexport function parseCreateResponse(\n  body: unknown,\n): Parsed<{ reviewId: string; responseText: string }> {\n  const parsed = createSchema.safeParse(body);\n  if (!parsed.success) return invalidRequest(\"Send exactly a reviewId and responseText.\");\n  const text = textFailure(parsed.data.responseText);\n  if (!text.ok) return text;\n  return { ok: true, value: { reviewId: parsed.data.reviewId, responseText: text.text } };\n}\n\n/** PATCH body: exactly `{responseText}` or exactly `{status}`; never both, never neither. */\nexport function parseUpdateResponse(\n  body: unknown,\n): Parsed<{ responseText: string } | { status: ResponseStatus }> {\n  const textChange = textChangeSchema.safeParse(body);\n  if (textChange.success) {\n    const text = textFailure(textChange.data.responseText);\n    return text.ok ? { ok: true, value: { responseText: text.text } } : text;\n  }\n  const statusChange = statusChangeSchema.safeParse(body);\n  if (!statusChange.success) {\n    return invalidRequest(\"Send exactly one of responseText or status.\");\n  }\n  const status = statusChange.data.status as ResponseStatus;\n  if (!STATUSES.includes(status)) {\n    const message = \"Choose draft, ready to post or manually posted.\";\n    return {\n      ok: false,\n      failure: { code: \"INVALID_RESPONSE_STATUS\", message, fieldErrors: { status: message } },\n    };\n  }\n  return { ok: true, value: { status } };\n}\n"
}
```

### Tool result — 2026-12-02T20:22:23.460Z

```
File created successfully at: [REPO]/src/services/review-responses/response-request.ts (file state is current in your context — no need to Read it back)
```

### Tool call: `Bash` — 2026-12-02T20:22:25.599Z

```json
{
  "command": "cd \"[REPO]\" && node -p \"require('zod/package.json').version\" && grep -rn \"strictObject\\|\\.strict()\" src | head -3",
  "description": "Check zod version and strict usage"
}
```

### Tool result — 2026-12-02T20:22:26.271Z

```
4.6.7
src/services/qa/qa-response.ts:109:  .strict();
src/services/qa/qa-response.ts:116:  .strict();
src/services/qa/qa-response.ts:124:  .strict();
```

### Assistant — 2026-12-02T20:22:30.256Z

Services are done. Now the two route files, with a shared error mapper next to them.

### Tool call: `Bash` — 2026-12-02T20:22:31.005Z

```json
{
  "command": "mkdir -p \"[REPO]/src/app/api/analysis-targets/[targetId]/review-responses/[responseId]\"",
  "description": "Create route directories"
}
```

### Tool result — 2026-12-02T20:22:31.243Z

```
(Bash completed with no output)
```

### Tool call: `Write` — 2026-12-02T20:22:38.527Z

```json
{
  "file_path": "[REPO]/src/app/api/analysis-targets/[targetId]/review-responses/response-errors.ts",
  "content": "import { TargetNotFoundError } from \"@/services/analysis-targets/target-ownership\";\nimport { ReviewResponseStoreError } from \"@/services/review-responses/review-response-store\";\nimport type { ResponseRequestFailure } from \"@/services/review-responses/response-request\";\nimport { errorResponse, logFailure, targetNotFoundResponse } from \"../responses\";\n\n/**\n * S3-G-003: the error responses shared by the review-response routes. Every one has private\n * no-store headers, and none includes SQL, ids, response text or provider details.\n */\n\nexport function forbiddenOriginResponse() {\n  return errorResponse(403, \"FORBIDDEN\", \"This request is not allowed.\");\n}\n\nexport function invalidCursorResponse() {\n  return errorResponse(\n    400,\n    \"INVALID_CURSOR\",\n    \"The response list changed or the link is invalid. Reload the responses.\",\n  );\n}\n\nexport function requestFailureResponse(failure: ResponseRequestFailure) {\n  return errorResponse(400, failure.code, failure.message, failure.fieldErrors);\n}\n\n/** Maps a thrown error to its safe response and logs only the operation and category. */\nexport function responseFailure(operation: string, error: unknown, fallbackMessage: string) {\n  logFailure(operation, error);\n  if (error instanceof TargetNotFoundError) return targetNotFoundResponse();\n  if (error instanceof ReviewResponseStoreError) {\n    switch (error.code) {\n      case \"TARGET_NOT_FOUND\":\n        return targetNotFoundResponse();\n      case \"REVIEW_NOT_FOUND\":\n        return errorResponse(404, \"REVIEW_NOT_FOUND\", \"Review not found.\");\n      case \"RESPONSE_NOT_FOUND\":\n        return errorResponse(404, \"RESPONSE_NOT_FOUND\", \"Response not found.\");\n      case \"RESPONSE_EXISTS\":\n        return errorResponse(409, \"RESPONSE_EXISTS\", \"This review already has a response.\");\n      case \"INVALID_RESPONSE_TEXT\": {\n        const message = \"The response text can't be saved.\";\n        return errorResponse(400, error.code, message, { responseText: message });\n      }\n      case \"INVALID_RESPONSE_STATUS\": {\n        const message = \"Choose draft, ready to post or manually posted.\";\n        return errorResponse(400, error.code, message, { status: message });\n      }\n    }\n  }\n  return errorResponse(500, \"REVIEW_RESPONSES_FAILED\", fallbackMessage);\n}\n"
}
```

### Tool call: `Write` — 2026-12-02T20:22:47.577Z

```json
{
  "file_path": "[REPO]/src/app/api/analysis-targets/[targetId]/review-responses/route.ts",
  "content": "import type { NextRequest } from \"next/server\";\nimport { requireApiUser } from \"@/services/auth/access-control\";\nimport { createSupabaseServerClient } from \"@/lib/supabase/server\";\nimport { getOwnedTargetOrThrow } from \"@/services/analysis-targets/target-ownership\";\nimport { decodeResponseCursor } from \"@/services/review-responses/response-cursor\";\nimport {\n  parseCreateResponse,\n  readResponseJson,\n} from \"@/services/review-responses/response-request\";\nimport {\n  createReviewResponse,\n  listReviewResponsePage,\n} from \"@/services/review-responses/review-response-store\";\nimport { successResponse } from \"../responses\";\nimport { browserOriginAllowed } from \"../request-origin\";\nimport {\n  forbiddenOriginResponse,\n  invalidCursorResponse,\n  requestFailureResponse,\n  responseFailure,\n} from \"./response-errors\";\n\n/**\n * S3-G-003: one page of the analysis's review responses, oldest first. Each page is authorized on\n * its own: the session and target ownership are checked before the cursor is even decoded, and the\n * cursor only says where to continue, never who may read.\n */\nexport async function GET(\n  request: NextRequest,\n  ctx: RouteContext<\"/api/analysis-targets/[targetId]/review-responses\">,\n) {\n  const auth = await requireApiUser();\n  if (auth.response) return auth.response;\n  const { targetId } = await ctx.params;\n  try {\n    const client = await createSupabaseServerClient();\n    const target = await getOwnedTargetOrThrow(client, targetId, auth.user.id);\n    const cursors = request.nextUrl.searchParams.getAll(\"cursor\");\n    let cursor = null;\n    if (cursors.length > 0) {\n      cursor = cursors.length === 1 ? decodeResponseCursor(cursors[0], target.id) : null;\n      if (!cursor) return invalidCursorResponse();\n    }\n    return successResponse(200, await listReviewResponsePage(client, target.id, cursor));\n  } catch (error) {\n    return responseFailure(\n      \"list-review-responses\",\n      error,\n      \"We couldn't load the responses. Please try again.\",\n    );\n  }\n}\n\n/** S3-G-003: creates the draft response for one review of the analysis (G-BR-004, G-BR-006). */\nexport async function POST(\n  request: NextRequest,\n  ctx: RouteContext<\"/api/analysis-targets/[targetId]/review-responses\">,\n) {\n  const auth = await requireApiUser();\n  if (auth.response) return auth.response;\n  if (!browserOriginAllowed(request)) return forbiddenOriginResponse();\n  const { targetId } = await ctx.params;\n  try {\n    const client = await createSupabaseServerClient(true);\n    // Ownership first: nothing about the body is read or reported for a foreign target.\n    const target = await getOwnedTargetOrThrow(client, targetId, auth.user.id);\n    const body = await readResponseJson(request);\n    if (!body.ok) return requestFailureResponse(body.failure);\n    const input = parseCreateResponse(body.value);\n    if (!input.ok) return requestFailureResponse(input.failure);\n    const response = await createReviewResponse(\n      client,\n      target.id,\n      input.value.reviewId,\n      input.value.responseText,\n    );\n    return successResponse(201, { targetId: target.id, response });\n  } catch (error) {\n    return responseFailure(\n      \"create-review-response\",\n      error,\n      \"We couldn't save the response. Please try again.\",\n    );\n  }\n}\n"
}
```

### Tool call: `Write` — 2026-12-02T20:22:56.380Z

```json
{
  "file_path": "[REPO]/src/app/api/analysis-targets/[targetId]/review-responses/[responseId]/route.ts",
  "content": "import type { NextRequest } from \"next/server\";\nimport { requireApiUser } from \"@/services/auth/access-control\";\nimport { createSupabaseServerClient } from \"@/lib/supabase/server\";\nimport { getOwnedTargetOrThrow } from \"@/services/analysis-targets/target-ownership\";\nimport {\n  parseUpdateResponse,\n  readResponseJson,\n} from \"@/services/review-responses/response-request\";\nimport {\n  deleteReviewResponse,\n  updateReviewResponse,\n} from \"@/services/review-responses/review-response-store\";\nimport { errorResponse, successResponse } from \"../../responses\";\nimport { browserOriginAllowed } from \"../../request-origin\";\nimport {\n  forbiddenOriginResponse,\n  requestFailureResponse,\n  responseFailure,\n} from \"../response-errors\";\n\nconst CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;\nconst responseNotFound = () => errorResponse(404, \"RESPONSE_NOT_FOUND\", \"Response not found.\");\n\n/**\n * S3-G-003: changes exactly the text or the status of one response. A text change returns the\n * response to draft (the database decides, and the stored row is returned).\n */\nexport async function PATCH(\n  request: NextRequest,\n  ctx: RouteContext<\"/api/analysis-targets/[targetId]/review-responses/[responseId]\">,\n) {\n  const auth = await requireApiUser();\n  if (auth.response) return auth.response;\n  if (!browserOriginAllowed(request)) return forbiddenOriginResponse();\n  const { targetId, responseId } = await ctx.params;\n  try {\n    const client = await createSupabaseServerClient(true);\n    const target = await getOwnedTargetOrThrow(client, targetId, auth.user.id);\n    if (!CANONICAL_UUID.test(responseId)) return responseNotFound();\n    const body = await readResponseJson(request);\n    if (!body.ok) return requestFailureResponse(body.failure);\n    const change = parseUpdateResponse(body.value);\n    if (!change.ok) return requestFailureResponse(change.failure);\n    const response = await updateReviewResponse(client, target.id, responseId, change.value);\n    return successResponse(200, { targetId: target.id, response });\n  } catch (error) {\n    return responseFailure(\n      \"update-review-response\",\n      error,\n      \"We couldn't update the response. Please try again.\",\n    );\n  }\n}\n\n/** S3-G-003: deletes one response. The review is kept (G-BR-010). The body is ignored. */\nexport async function DELETE(\n  request: NextRequest,\n  ctx: RouteContext<\"/api/analysis-targets/[targetId]/review-responses/[responseId]\">,\n) {\n  const auth = await requireApiUser();\n  if (auth.response) return auth.response;\n  if (!browserOriginAllowed(request)) return forbiddenOriginResponse();\n  const { targetId, responseId } = await ctx.params;\n  try {\n    const client = await createSupabaseServerClient(true);\n    const target = await getOwnedTargetOrThrow(client, targetId, auth.user.id);\n    if (!CANONICAL_UUID.test(responseId)) return responseNotFound();\n    await deleteReviewResponse(client, target.id, responseId);\n    return successResponse(200, { targetId: target.id, responseId });\n  } catch (error) {\n    return responseFailure(\n      \"delete-review-response\",\n      error,\n      \"We couldn't delete the response. Please try again.\",\n    );\n  }\n}\n"
}
```

### Tool result — 2026-12-02T20:22:56.412Z

```
File created successfully at: [REPO]/src/app/api/analysis-targets/[targetId]/review-responses/response-errors.ts (file state is current in your context — no need to Read it back)
```

### Tool result — 2026-12-02T20:22:56.459Z

```
File created successfully at: [REPO]/src/app/api/analysis-targets/[targetId]/review-responses/route.ts (file state is current in your context — no need to Read it back)
```

### Tool result — 2026-12-02T20:22:56.495Z

```
File created successfully at: [REPO]/src/app/api/analysis-targets/[targetId]/review-responses/[responseId]/route.ts (file state is current in your context — no need to Read it back)
```

### Tool call: `Bash` — 2026-12-02T20:23:01.944Z

```json
{
  "command": "cd \"[REPO]\" && F='src/app/api/analysis-targets/[targetId]/review-responses/[responseId]/route.ts' && python3 - \"$F\" <<'EOF'\nimport sys\np=sys.argv[1]; s=open(p).read()\ns=s.replace('const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;\\n','')\ns=s.replace('import {\\n  parseUpdateResponse,','import { CANONICAL_UUID } from \"@/services/review-responses/response-cursor\";\\nimport {\\n  parseUpdateResponse,',1)\nopen(p,'w').write(s)\nEOF\ngrep -n \"id:\" src/services/analysis-targets/analysis-target-repository.ts | head -3; npx next typegen >/dev/null 2>&1; npx tsc --noEmit -p . 2>&1 | head -20; npx eslint src/services/review-responses \"src/app/api/analysis-targets/[targetId]/review-responses\" && npx prettier --write src/services/review-responses \"src/app/api/analysis-targets/[targetId]/review-responses\" >/dev/null && echo fmt-ok",
  "description": "Dedupe UUID regex, typecheck, lint, format"
}
```

### Tool result — 2026-12-02T20:23:10.172Z

```
8:  id: string;
26:  id: string;
27:  owner_id: string;
src/services/review-responses/response-request.ts(91,82): error TS2339: Property 'text' does not exist on type '{ ok: true; value: never; } | { ok: true; text: string; }'.
  Property 'text' does not exist on type '{ ok: true; value: never; }'.
src/services/review-responses/response-request.ts(101,62): error TS2339: Property 'text' does not exist on type '{ ok: true; value: never; } | { ok: true; text: string; }'.
  Property 'text' does not exist on type '{ ok: true; value: never; }'.
fmt-ok
[This command modified 4 files you've previously read: src/services/review-responses/response-cursor.ts, src/app/api/analysis-targets/[targetId]/review-responses/[responseId]/route.ts, src/services/review-responses/response-text.ts, src/services/review-responses/review-response-store.ts. Call Read before editing.]
```

### Tool call: `Bash` — 2026-12-02T20:23:14.121Z

```json
{
  "command": "cd \"[REPO]\" && F=src/services/review-responses/response-request.ts && grep -n \"function textFailure\" $F && sed -i '' 's/^function textFailure(value: unknown): Parsed<never> | { ok: true; text: string } {/function textFailure(\\n  value: unknown,\\n): { ok: true; text: string } | { ok: false; failure: ResponseRequestFailure } {/' $F && npx prettier --write $F >/dev/null && npx tsc --noEmit -p . 2>&1 | head; npx eslint src/services/review-responses \"src/app/api/analysis-targets/[targetId]/review-responses\" && echo lint-ok",
  "description": "Fix return type, recheck types and lint"
}
```

### Tool result — 2026-12-02T20:23:18.211Z

```
66:function textFailure(value: unknown): Parsed<never> | { ok: true; text: string } {
lint-ok
[This command modified 1 file you've previously read: src/services/review-responses/response-request.ts. Call Read before editing.]
```

### Assistant — 2026-12-02T20:23:22.030Z

Typecheck and lint are clean. Now the tests, starting with the text validator using Deep's exact shared vectors (the contract requires SQL/TS parity).

### Tool call: `Bash` — 2026-12-02T20:23:23.125Z

```json
{
  "command": "cd \"[REPO]\" && ls tests/unit/services/ && git show pr-159:tests/db/review-responses-persistence.test.sql | grep -n \"text_vectors\" | head -5",
  "description": "Check services test dir and SQL vector table"
}
```

### Tool result — 2026-12-02T20:23:23.310Z

```
ai
analysis-targets
auth
ingestion
qa
reviews
68:create temporary table text_vectors (
76:grant select on text_vectors to authenticated;
78:insert into text_vectors (label, input, expected_text, expected_constraint) values
381:  for vector in select * from text_vectors where expected_constraint is null order by ord loop
413:  for bad in select * from text_vectors where expected_constraint is not null order by ord loop
```

### Tool call: `Bash` — 2026-12-02T20:23:24.882Z

```json
{
  "command": "cd \"[REPO]\" && git show pr-159:tests/db/review-responses-persistence.test.sql | sed -n 66,150p",
  "description": "Read SQL text vectors"
}
```

### Tool result — 2026-12-02T20:23:25.156Z

```
-- NUL and unpaired surrogates cannot be represented in PostgreSQL text: S3-G-003 covers them.
-- ---------------------------------------------------------------------------------------------
create temporary table text_vectors (
  ord integer generated always as identity primary key,
  label text not null,
  input text not null,
  expected_text text,
  expected_constraint text,
  check ((expected_text is null) <> (expected_constraint is null))
) on commit drop;
grant select on text_vectors to authenticated;

insert into text_vectors (label, input, expected_text, expected_constraint) values
  -- Accepted. Only leading/trailing whitespace-set code points are removed.
  ('plain text',                               'Thanks for visiting!',                        'Thanks for visiting!', null),
  ('one code point (lower bound)',             'x',                                           'x', null),
  ('spaces trimmed',                           '  Thanks!  ',                                 'Thanks!', null),
  ('TAB, LF and CR trimmed at the edges',      E'\n\t\rThanks!\r\n',                          'Thanks!', null),
  ('internal CRLF, LF and blank line kept',    E'Line one\r\nLine two\n\nLine three',         E'Line one\r\nLine two\n\nLine three', null),
  ('internal lone CR kept',                    E'One\rTwo',                                   E'One\rTwo', null),
  ('internal TAB kept',                        E'Item\tPrice',                                E'Item\tPrice', null),
  ('internal whitespace not collapsed',        'a  b   c',                                    'a  b   c', null),
  ('Unicode whitespace trimmed',               U&'\00A0\1680\2000\2005\200A\2028\2029\202F\205F\3000Hi\3000\00A0', 'Hi', null),
  ('BOM trimmed at the edges',                 U&'\FEFFThanks\FEFF',                          'Thanks', null),
  ('internal no-break space kept',             U&'a\00A0b',                                   U&'a\00A0b', null),
  ('internal U+200B kept',                     U&'a\200Bb',                                   U&'a\200Bb', null),
  ('internal U+200C kept',                     U&'a\200Cb',                                   U&'a\200Cb', null),
  ('internal U+200D kept',                     U&'a\200Db',                                   U&'a\200Db', null),
  ('internal U+2060 kept',                     U&'a\2060b',                                   U&'a\2060b', null),
  ('internal U+FEFF kept',                     U&'a\FEFFb',                                   U&'a\FEFFb', null),
  ('leading U+200B kept (not whitespace)',     U&'\200BHi',                                   U&'\200BHi', null),
  ('trailing U+2060 kept (not whitespace)',    U&'Hi\2060',                                   U&'Hi\2060', null),
  ('decomposed text not NFC-normalized',       U&'Cafe\0301',                                 U&'Cafe\0301', null),
  ('precomposed text kept',                    U&'Caf\00E9',                                  U&'Caf\00E9', null),
  ('Devanagari with combining marks',          U&'\0928\092E\0938\094D\0924\0947',            U&'\0928\092E\0938\094D\0924\0947', null),
  ('Arabic (right-to-left) with a mark',       U&'\0634\0643\0631\0627\064B',                 U&'\0634\0643\0631\0627\064B', null),
  ('emoji ZWJ sequence and VS16',              U&'Family \+01F468\200D\+01F469\200D\+01F467 \2764\FE0F', U&'Family \+01F468\200D\+01F469\200D\+01F467 \2764\FE0F', null),
  ('bidi override kept (not a listed control)', U&'Thanks\202Eagain',                         U&'Thanks\202Eagain', null),
  ('soft hyphen kept',                         U&'Soft\00ADhyphen',                           U&'Soft\00ADhyphen', null),
  ('tag character kept',                       U&'Flag\+0E0067',                              U&'Flag\+0E0067', null),
  ('CGJ alone is content (not in the set)',    U&'\034F',                                     U&'\034F', null),
  ('4,000 code points',                        pg_catalog.repeat('a', 4000),                  pg_catalog.repeat('a', 4000), null),
  ('4,000 code points after trimming',         ' ' || pg_catalog.repeat('a', 4000) || E'\n',  pg_catalog.repeat('a', 4000), null),
  ('4,000 emoji (astral) code points',         pg_catalog.repeat(U&'\+01F600', 4000),         pg_catalog.repeat(U&'\+01F600', 4000), null),
  ('4,000 code points with invisibles',        pg_catalog.repeat(U&'a\200B', 2000),           pg_catalog.repeat(U&'a\200B', 2000), null),
  -- Rejected at step 2 (before trimming): controls other than TAB/LF/CR, and U+007F..U+009F.
  ('U+0001',                                   'a' || chr(1) || 'b',                          null, 'review_responses_text_allowed_characters'),
  ('U+0008',                                   'a' || chr(8) || 'b',                          null, 'review_responses_text_allowed_characters'),
  ('VT U+000B inside',                         'a' || chr(11) || 'b',                         null, 'review_responses_text_allowed_characters'),
  ('FF U+000C inside',                         'a' || chr(12) || 'b',                         null, 'review_responses_text_allowed_characters'),
  ('VT leading (not trimmed away)',            chr(11) || 'Hi',                               null, 'review_responses_text_allowed_characters'),
  ('FF trailing (not trimmed away)',           'Hi' || chr(12),                               null, 'review_responses_text_allowed_characters'),
  ('U+000E',                                   'a' || chr(14) || 'b',                         null, 'review_responses_text_allowed_characters'),
  ('U+001F',                                   'a' || chr(31) || 'b',                         null, 'review_responses_text_allowed_characters'),
  ('DEL U+007F',                               'a' || chr(127) || 'b',                        null, 'review_responses_text_allowed_characters'),
  ('U+0080',                                   'a' || chr(128) || 'b',                        null, 'review_responses_text_allowed_characters'),
  ('NEL U+0085',                               'a' || chr(133) || 'b',                        null, 'review_responses_text_allowed_characters'),
  ('U+009F',                                   'a' || chr(159) || 'b',                        null, 'review_responses_text_allowed_characters'),
  ('control in otherwise blank input',         ' ' || chr(1) || ' ',                          null, 'review_responses_text_allowed_characters'),
  ('control in over-long input',               pg_catalog.repeat('a', 4001) || chr(1),        null, 'review_responses_text_allowed_characters'),
  -- Rejected at step 4: 1..4,000 code points after trimming.
  ('empty',                                    '',                                            null, 'review_responses_text_length'),
  ('spaces only',                              '   ',                                         null, 'review_responses_text_length'),
  ('TAB, LF and CR only',                      E'\t\n\r ',                                    null, 'review_responses_text_length'),
  ('Unicode whitespace and BOM only',          U&'\00A0\2028\3000\FEFF',                      null, 'review_responses_text_length'),
  ('4,001 code points',                        pg_catalog.repeat('a', 4001),                  null, 'review_responses_text_length'),
  ('4,001 code points after trimming',         ' ' || pg_catalog.repeat('a', 4001) || ' ',    null, 'review_responses_text_length'),
  ('4,001 emoji (astral) code points',         pg_catalog.repeat(U&'\+01F600', 4001),         null, 'review_responses_text_length'),
  -- Rejected at step 5: only whitespace and the five format invisibles.
  ('U+200B only',                              U&'\200B',                                     null, 'review_responses_text_visible'),
  ('U+200C only',                              U&'\200C',                                     null, 'review_responses_text_visible'),
  ('U+200D only',                              U&'\200D',                                     null, 'review_responses_text_visible'),
  ('U+2060 only',                              U&'\2060',                                     null, 'review_responses_text_visible'),
  ('invisibles mixed with whitespace',         U&' \200B\0009\200C\00A0\200D\2060 ',             null, 'review_responses_text_visible'),
  ('internal BOM between invisibles',          U&'\200B\FEFF\200B',                           null, 'review_responses_text_visible');

-- ---------------------------------------------------------------------------------------------
-- Schema, privileges and policies
-- ---------------------------------------------------------------------------------------------
do $$
declare
  tbl constant regclass := 'public.review_responses'::regclass;
  col text;
  role_name text;
  fk record;
```

### Tool call: `Write` — 2026-12-02T20:23:56.078Z

```json
{
  "file_path": "[REPO]/tests/unit/services/review-responses/response-text.test.ts",
  "content": "/** @jest-environment node */\nimport {\n  RESPONSE_WHITESPACE,\n  trimResponseWhitespace,\n  validateResponseText,\n  type ResponseTextFailure,\n} from \"@/services/review-responses/response-text\";\n\n// The shared vectors are the rows of `text_vectors` in tests/db/review-responses-persistence.test.sql\n// (S3-G-001), in the same order, so the server and the database are checked against one list.\n// Database constraint names map to this validator's reasons: allowed_characters → INVALID_CHARACTERS,\n// length → TOO_SHORT / TOO_LONG, visible → NO_VISIBLE_CONTENT.\nconst accepted: [label: string, input: string, stored: string][] = [\n  [\"plain text\", \"Thanks for visiting!\", \"Thanks for visiting!\"],\n  [\"one code point (lower bound)\", \"x\", \"x\"],\n  [\"spaces trimmed\", \"  Thanks!  \", \"Thanks!\"],\n  [\"TAB, LF and CR trimmed at the edges\", \"\\n\\t\\rThanks!\\r\\n\", \"Thanks!\"],\n  [\"internal CRLF, LF and blank line kept\", \"Line one\\r\\nLine two\\n\\nLine three\", \"Line one\\r\\nLine two\\n\\nLine three\"],\n  [\"internal lone CR kept\", \"One\\rTwo\", \"One\\rTwo\"],\n  [\"internal TAB kept\", \"Item\\tPrice\", \"Item\\tPrice\"],\n  [\"internal whitespace not collapsed\", \"a  b   c\", \"a  b   c\"],\n  [\"Unicode whitespace trimmed\", \"         　Hi　 \", \"Hi\"],\n  [\"BOM trimmed at the edges\", \"﻿Thanks﻿\", \"Thanks\"],\n  [\"internal no-break space kept\", \"a b\", \"a b\"],\n  [\"internal U+200B kept\", \"a​b\", \"a​b\"],\n  [\"internal U+200C kept\", \"a‌b\", \"a‌b\"],\n  [\"internal U+200D kept\", \"a‍b\", \"a‍b\"],\n  [\"internal U+2060 kept\", \"a⁠b\", \"a⁠b\"],\n  [\"internal U+FEFF kept\", \"a﻿b\", \"a﻿b\"],\n  [\"leading U+200B kept (not whitespace)\", \"​Hi\", \"​Hi\"],\n  [\"trailing U+2060 kept (not whitespace)\", \"Hi⁠\", \"Hi⁠\"],\n  [\"decomposed text not NFC-normalized\", \"Café\", \"Café\"],\n  [\"precomposed text kept\", \"Café\", \"Café\"],\n  [\"Devanagari with combining marks\", \"नमस्ते\", \"नमस्ते\"],\n  [\"Arabic (right-to-left) with a mark\", \"شكراً\", \"شكراً\"],\n  [\"emoji ZWJ sequence and VS16\", \"Family \\u{1F468}‍\\u{1F469}‍\\u{1F467} ❤️\", \"Family \\u{1F468}‍\\u{1F469}‍\\u{1F467} ❤️\"],\n  [\"bidi override kept (not a listed control)\", \"Thanks‮again\", \"Thanks‮again\"],\n  [\"soft hyphen kept\", \"Soft­hyphen\", \"Soft­hyphen\"],\n  [\"tag character kept\", \"Flag\\u{E0067}\", \"Flag\\u{E0067}\"],\n  [\"CGJ alone is content (not in the set)\", \"͏\", \"͏\"],\n  [\"4,000 code points\", \"a\".repeat(4000), \"a\".repeat(4000)],\n  [\"4,000 code points after trimming\", \" \" + \"a\".repeat(4000) + \"\\n\", \"a\".repeat(4000)],\n  [\"4,000 emoji (astral) code points\", \"\\u{1F600}\".repeat(4000), \"\\u{1F600}\".repeat(4000)],\n  [\"4,000 code points with invisibles\", \"a​\".repeat(2000), \"a​\".repeat(2000)],\n]; // prettier-ignore\n\nconst rejected: [label: string, input: unknown, reason: ResponseTextFailure][] = [\n  [\"U+0001\", \"a\\u0001b\", \"INVALID_CHARACTERS\"],\n  [\"U+0008\", \"a\\u0008b\", \"INVALID_CHARACTERS\"],\n  [\"VT U+000B inside\", \"a\\u000Bb\", \"INVALID_CHARACTERS\"],\n  [\"FF U+000C inside\", \"a\\u000Cb\", \"INVALID_CHARACTERS\"],\n  [\"VT leading (not trimmed away)\", \"\\u000BHi\", \"INVALID_CHARACTERS\"],\n  [\"FF trailing (not trimmed away)\", \"Hi\\u000C\", \"INVALID_CHARACTERS\"],\n  [\"U+000E\", \"a\\u000Eb\", \"INVALID_CHARACTERS\"],\n  [\"U+001F\", \"a\\u001Fb\", \"INVALID_CHARACTERS\"],\n  [\"DEL U+007F\", \"a\\u007Fb\", \"INVALID_CHARACTERS\"],\n  [\"U+0080\", \"a\\u0080b\", \"INVALID_CHARACTERS\"],\n  [\"NEL U+0085\", \"a\\u0085b\", \"INVALID_CHARACTERS\"],\n  [\"U+009F\", \"a\\u009Fb\", \"INVALID_CHARACTERS\"],\n  [\"control in otherwise blank input\", \" \\u0001 \", \"INVALID_CHARACTERS\"],\n  [\"control in over-long input\", \"a\".repeat(4001) + \"\\u0001\", \"INVALID_CHARACTERS\"],\n  [\"empty\", \"\", \"TOO_SHORT\"],\n  [\"spaces only\", \"   \", \"TOO_SHORT\"],\n  [\"TAB, LF and CR only\", \"\\t\\n\\r \", \"TOO_SHORT\"],\n  [\"Unicode whitespace and BOM only\", \"  　﻿\", \"TOO_SHORT\"],\n  [\"4,001 code points\", \"a\".repeat(4001), \"TOO_LONG\"],\n  [\"4,001 code points after trimming\", \" \" + \"a\".repeat(4001) + \" \", \"TOO_LONG\"],\n  [\"4,001 emoji (astral) code points\", \"\\u{1F600}\".repeat(4001), \"TOO_LONG\"],\n  [\"U+200B only\", \"​\", \"NO_VISIBLE_CONTENT\"],\n  [\"U+200C only\", \"‌\", \"NO_VISIBLE_CONTENT\"],\n  [\"U+200D only\", \"‍\", \"NO_VISIBLE_CONTENT\"],\n  [\"U+2060 only\", \"⁠\", \"NO_VISIBLE_CONTENT\"],\n  [\"invisibles mixed with whitespace\", \" ​\\t‌ ‍⁠ \", \"NO_VISIBLE_CONTENT\"],\n  [\"internal BOM between invisibles\", \"​﻿​\", \"NO_VISIBLE_CONTENT\"],\n  // Server only: PostgreSQL text cannot hold these, so the API must reject them first.\n  [\"null (not a string)\", null, \"NOT_A_STRING\"],\n  [\"a number\", 42, \"NOT_A_STRING\"],\n  [\"NUL\", \"a\\u0000b\", \"INVALID_CHARACTERS\"],\n  [\"NUL at the edge, not trimmed\", \"\\u0000Hi\", \"INVALID_CHARACTERS\"],\n  [\"unpaired high surrogate\", \"a\\uD800b\", \"INVALID_CHARACTERS\"],\n  [\"unpaired low surrogate\", \"a\\uDC00b\", \"INVALID_CHARACTERS\"],\n  [\"high surrogate at the end\", \"Hi\\uD83D\", \"INVALID_CHARACTERS\"],\n  [\"reversed surrogate pair\", \"\\uDE00\\uD83D\", \"INVALID_CHARACTERS\"],\n]; // prettier-ignore\n\ndescribe(\"S3-G-003 response text (G-BR-005)\", () => {\n  it.each(accepted)(\"accepts %s\", (_label, input, stored) => {\n    expect(validateResponseText(input)).toEqual({ ok: true, text: stored });\n  });\n\n  it.each(rejected)(\"rejects %s\", (_label, input, reason) => {\n    expect(validateResponseText(input)).toEqual({ ok: false, reason });\n  });\n\n  it(\"matches the shared vector counts of the database test\", () => {\n    // 31 accepted and 27 rejected rows in S3-G-001's text_vectors, plus 8 server-only rejections.\n    expect(accepted).toHaveLength(31);\n    expect(rejected).toHaveLength(27 + 8);\n  });\n\n  it(\"uses exactly the contract's whitespace set, which String.prototype.trim also uses\", () => {\n    const contract = [\n      ...Array.from({ length: 5 }, (_, i) => 0x09 + i),\n      0x20, 0xa0, 0x1680,\n      ...Array.from({ length: 11 }, (_, i) => 0x2000 + i),\n      0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff,\n    ]; // prettier-ignore\n    expect(RESPONSE_WHITESPACE.map((c) => c.codePointAt(0))).toEqual(contract);\n\n    // Every code point, trimmed on both sides, is removed by both or by neither.\n    for (let codePoint = 0; codePoint <= 0x10ffff; codePoint += 1) {\n      if (codePoint >= 0xd800 && codePoint <= 0xdfff) continue;\n      const value = String.fromCodePoint(codePoint);\n      const wrapped = `${value}x${value}`;\n      const removed = trimResponseWhitespace(wrapped) === \"x\";\n      expect([codePoint, removed]).toEqual([codePoint, wrapped.trim() === \"x\"]);\n      expect([codePoint, removed]).toEqual([codePoint, contract.includes(codePoint)]);\n    }\n  });\n\n  it(\"counts code points, not UTF-16 units\", () => {\n    // 2,000 emoji are 4,000 UTF-16 units but 2,000 code points.\n    expect(validateResponseText(\"\\u{1F600}\".repeat(2000))).toMatchObject({ ok: true });\n    expect(validateResponseText(\"\\u{1F600}\".repeat(4000) + \"a\")).toEqual({\n      ok: false,\n      reason: \"TOO_LONG\",\n    });\n  });\n});\n"
}
```

### Tool result — 2026-12-02T20:23:56.180Z

```
File created successfully at: [REPO]/tests/unit/services/review-responses/response-text.test.ts (file state is current in your context — no need to Read it back)
```

### Tool call: `Bash` — 2026-12-02T20:24:02.360Z

```json
{
  "command": "cd \"[REPO]\" && python3 - <<'EOF'\np='tests/unit/services/review-responses/response-text.test.ts'\ns=open(p).read()\nold='''    // Every code point, trimmed on both sides, is removed by both or by neither.\n    for (let codePoint = 0; codePoint <= 0x10ffff; codePoint += 1) {\n      if (codePoint >= 0xd800 && codePoint <= 0xdfff) continue;\n      const value = String.fromCodePoint(codePoint);\n      const wrapped = `${value}x${value}`;\n      const removed = trimResponseWhitespace(wrapped) === \"x\";\n      expect([codePoint, removed]).toEqual([codePoint, wrapped.trim() === \"x\"]);\n      expect([codePoint, removed]).toEqual([codePoint, contract.includes(codePoint)]);\n    }'''\nnew='''    // Every code point, on both sides, is removed by both or by neither.\n    const mismatches: number[] = [];\n    for (let codePoint = 0; codePoint <= 0x10ffff; codePoint += 1) {\n      if (codePoint >= 0xd800 && codePoint <= 0xdfff) continue;\n      const value = String.fromCodePoint(codePoint);\n      const wrapped = `${value}x${value}`;\n      const removed = trimResponseWhitespace(wrapped) === \"x\";\n      if (removed !== (wrapped.trim() === \"x\") || removed !== contract.includes(codePoint)) {\n        mismatches.push(codePoint);\n      }\n    }\n    expect(mismatches).toEqual([]);'''\nassert old in s\nopen(p,'w').write(s.replace(old,new))\nEOF\nnpx jest tests/unit/services/review-responses/response-text.test.ts 2>&1 | tail -15",
  "description": "Batch the parity check and run the text tests"
}
```

### Tool result — 2026-12-02T20:24:05.482Z

```
Test Suites: 1 passed, 1 total
Tests:       69 passed, 69 total
Snapshots:   0 total
Time:        1.314 s
Ran all test suites matching tests/unit/services/review-responses/response-text.test.ts.
```

### Assistant — 2026-12-02T20:24:06.385Z

All 69 text tests pass. Next, the cursor tests.

### Tool call: `Write` — 2026-12-02T20:24:23.895Z

```json
{
  "file_path": "[REPO]/tests/unit/services/review-responses/response-cursor.test.ts",
  "content": "/** @jest-environment node */\nimport {\n  compareResponseKeys,\n  decodeResponseCursor,\n  encodeResponseCursor,\n  utcTimestampKey,\n} from \"@/services/review-responses/response-cursor\";\n\nconst TARGET = \"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa\";\nconst OTHER_TARGET = \"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb\";\nconst ID = \"0f000000-0000-4000-8000-000000000001\";\nconst CREATED = \"2026-12-02T10:11:12.123456+00:00\";\n\nconst base64url = (text: string) => Buffer.from(text, \"utf8\").toString(\"base64url\");\nconst json = (createdAt = CREATED, id = ID, targetId = TARGET) =>\n  `{\"v\":1,\"targetId\":\"${targetId}\",\"createdAt\":\"${createdAt}\",\"id\":\"${id}\"}`;\n\ndescribe(\"S3-G-003 list cursor\", () => {\n  it(\"is unpadded base64url of the canonical JSON and decodes back exactly\", () => {\n    const cursor = encodeResponseCursor({ targetId: TARGET, createdAt: CREATED, id: ID });\n    expect(cursor).toBe(base64url(json()));\n    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);\n    expect(decodeResponseCursor(cursor, TARGET)).toEqual({\n      targetId: TARGET,\n      createdAt: CREATED,\n      id: ID,\n    });\n  });\n\n  it(\"keeps the database timestamp text, including every fraction digit\", () => {\n    for (const createdAt of [\n      \"2026-12-02T10:11:12+00:00\",\n      \"2026-12-02T10:11:12.1+00:00\",\n      \"2026-12-02T10:11:12.000001Z\",\n      \"2024-02-29T23:59:59.999999+00:00\",\n    ]) {\n      const cursor = encodeResponseCursor({ targetId: TARGET, createdAt, id: ID });\n      expect(decodeResponseCursor(cursor, TARGET)?.createdAt).toBe(createdAt);\n    }\n  });\n\n  it.each([\n    [\"empty\", \"\"],\n    [\"too long\", \"A\".repeat(513)],\n    [\"padding\", `${base64url(json())}=`],\n    [\"standard base64 alphabet\", Buffer.from(json() + \"??>\").toString(\"base64\")],\n    [\"whitespace\", ` ${base64url(json())}`],\n    [\"not JSON\", base64url(\"cursor\")],\n    [\"invalid UTF-8\", Buffer.from([0x7b, 0xff, 0x7d]).toString(\"base64url\")],\n    [\"null\", base64url(\"null\")],\n    [\"array\", base64url(`[${json()}]`)],\n    [\"version 2\", base64url(json().replace('\"v\":1', '\"v\":2'))],\n    [\"version as 1.0\", base64url(json().replace('\"v\":1', '\"v\":1.0'))],\n    [\"version as a string\", base64url(json().replace('\"v\":1', '\"v\":\"1\"'))],\n    [\"extra whitespace\", base64url(json().replace(\",\", \", \"))],\n    [\"reordered keys\", base64url(`{\"targetId\":\"${TARGET}\",\"v\":1,\"createdAt\":\"${CREATED}\",\"id\":\"${ID}\"}`)],\n    [\"duplicate key\", base64url(json().replace(\"}\", `,\"id\":\"${ID}\"}`))],\n    [\"missing key\", base64url(`{\"v\":1,\"targetId\":\"${TARGET}\",\"createdAt\":\"${CREATED}\"}`)],\n    [\"extra key\", base64url(json().replace(\"}\", ',\"ownerId\":\"x\"}'))],\n    [\"escaped character\", base64url(json().replace('\"v\"', '\"\\\\u0076\"'))],\n    [\"uppercase uuid\", base64url(json(CREATED, ID.toUpperCase()))],\n    [\"braced uuid\", base64url(json(CREATED, `{${ID}}`))],\n    [\"foreign target\", base64url(json(CREATED, ID, OTHER_TARGET))],\n    [\"local offset\", base64url(json(\"2026-12-02T10:11:12-05:00\"))],\n    [\"no zone\", base64url(json(\"2026-12-02T10:11:12\"))],\n    [\"seven fraction digits\", base64url(json(\"2026-12-02T10:11:12.1234567+00:00\"))],\n    [\"space separator\", base64url(json(\"2026-12-02 10:11:12+00:00\"))],\n    [\"February 30\", base64url(json(\"2026-02-30T00:00:00Z\"))],\n    [\"February 29 outside a leap year\", base64url(json(\"2026-02-29T00:00:00Z\"))],\n    [\"leap second\", base64url(json(\"2026-12-31T23:59:60Z\"))],\n    [\"hour 24\", base64url(json(\"2026-12-02T24:00:00Z\"))],\n    [\"month 13\", base64url(json(\"2026-13-02T10:11:12Z\"))],\n  ])(\"rejects %s\", (_label, value) => {\n    expect(decodeResponseCursor(value, TARGET)).toBeNull();\n  }); // prettier-ignore\n\n  it(\"rejects a valid cursor for a different requested target\", () => {\n    const cursor = encodeResponseCursor({ targetId: TARGET, createdAt: CREATED, id: ID });\n    expect(decodeResponseCursor(cursor, OTHER_TARGET)).toBeNull();\n  });\n\n  it(\"orders keys by exact time, then id, without losing microseconds\", () => {\n    const at = (createdAt: string, id = ID) => ({ createdAt, id });\n    expect(compareResponseKeys(at(\"2026-12-02T10:11:12.000001Z\"), at(\"2026-12-02T10:11:12Z\"))).toBe(1);\n    expect(compareResponseKeys(at(\"2026-12-02T10:11:12.5Z\"), at(\"2026-12-02T10:11:12.500000+00:00\"))).toBe(0);\n    expect(compareResponseKeys(at(CREATED, \"00000000-0000-4000-8000-000000000002\"), at(CREATED, \"00000000-0000-4000-8000-00000000000a\"))).toBe(-1);\n    expect(compareResponseKeys(at(\"2026-12-02T10:11:13Z\"), at(\"2026-12-02T10:11:12.999999Z\", \"f\".repeat(8) + ID.slice(8)))).toBe(1);\n    expect(utcTimestampKey(\"2000-02-29T00:00:00Z\")).not.toBeNull();\n    expect(utcTimestampKey(\"1900-02-29T00:00:00Z\")).toBeNull();\n    expect(() => compareResponseKeys(at(\"bad\"), at(CREATED))).toThrow();\n  }); // prettier-ignore\n});\n"
}
```

### Tool call: `Bash` — 2026-12-02T20:24:24.767Z

```json
{
  "command": "cd \"[REPO]\" && npx jest tests/unit/services/review-responses/response-cursor.test.ts 2>&1 | grep -E \"✕|Tests:|Expected|Received\" | head -20",
  "description": "Run cursor tests"
}
```

### Tool result — 2026-12-02T20:24:24.905Z

```
File created successfully at: [REPO]/tests/unit/services/review-responses/response-cursor.test.ts (file state is current in your context — no need to Read it back)
```

### Tool result — 2026-12-02T20:24:26.346Z

```
Tests:       34 passed, 34 total
```

### Tool call: `Write` — 2026-12-02T20:25:12.117Z

```json
{
  "file_path": "[REPO]/tests/unit/app/api/analysis-targets/[targetId]/review-responses/fake-response-database.ts",
  "content": "// S3-G-003 test double for the session-scoped Supabase client. It applies the structured filters\n// the routes use (eq, gt, order, limit) and the S3-G-001 rules a route can observe: RLS owner\n// checks, the one-per-review key (23505), the same-target foreign key (23503), draft on insert,\n// the text-change reset and database timestamps with PostgreSQL's fraction formatting. The real\n// database behavior is covered by tests/db/review-responses-api.test.sql.\nimport { utcTimestampKey } from \"@/services/review-responses/response-cursor\";\n\ntype Row = Record<string, unknown>;\ntype Filter = { column: string; op: \"eq\" | \"gt\"; value: unknown };\nexport type QueryCall = {\n  table: string;\n  op: \"select\" | \"insert\" | \"update\" | \"delete\";\n  columns: string | null;\n  filters: Filter[];\n  order: string[];\n  limit: number | null;\n};\ntype DatabaseError = { code: string; message: string };\n\nexport type FakeOptions = {\n  /** Like PostgREST's max-rows: no select returns more rows than this. */\n  maxRows?: number;\n  /** Returning an error fails that call; called before it runs. */\n  failWhen?: (call: QueryCall, index: number) => DatabaseError | null | undefined;\n  /** Runs before an insert, update or delete (to simulate a concurrent change). */\n  beforeWrite?: (call: QueryCall) => void;\n};\n\n/** PostgreSQL's JSON form of a timestamptz in UTC: trailing fraction zeros are dropped. */\nexport function pgTimestamp(microsecondsSinceBase: number) {\n  const base = Date.UTC(2026, 11, 2, 10, 0, 0);\n  const millis = Math.floor(microsecondsSinceBase / 1000);\n  const iso = new Date(base + millis).toISOString().slice(0, 19);\n  const micros = (microsecondsSinceBase % 1_000_000).toString().padStart(6, \"0\").replace(/0+$/, \"\");\n  return `${iso}${micros ? `.${micros}` : \"\"}+00:00`;\n}\n\nconst compareValues = (column: string, left: unknown, right: unknown) => {\n  const l = column.endsWith(\"_at\") ? utcTimestampKey(String(left)) : String(left);\n  const r = column.endsWith(\"_at\") ? utcTimestampKey(String(right)) : String(right);\n  return l === r ? 0 : l! < r! ? -1 : 1;\n};\n\nexport function createFakeResponseDatabase(\n  userId: () => string | null,\n  seed: { targets: Row[]; reviews: Row[]; responses?: Row[] },\n  options: FakeOptions = {},\n) {\n  const tables: Record<string, Row[]> = {\n    analysis_targets: seed.targets,\n    reviews: seed.reviews,\n    review_responses: seed.responses ?? [],\n  };\n  const calls: QueryCall[] = [];\n  let clock = 10_000_000_000;\n  let nextId = 1;\n\n  const ownsTarget = (targetId: unknown) =>\n    tables.analysis_targets.some((t) => t.id === targetId && t.owner_id === userId());\n  const visible = (table: string) =>\n    tables[table].filter((row) =>\n      table === \"analysis_targets\" ? row.owner_id === userId() : ownsTarget(row.analysis_target_id),\n    );\n  const matches = (row: Row, filters: Filter[]) =>\n    filters.every(({ column, op, value }) => {\n      const cmp = compareValues(column, row[column], value);\n      return op === \"eq\" ? cmp === 0 : cmp > 0;\n    });\n  const project = (row: Row, columns: string | null) =>\n    columns === null || columns === \"*\"\n      ? { ...row }\n      : Object.fromEntries(columns.split(\",\").map((c) => [c.trim(), row[c.trim()]]));\n\n  function execute(call: QueryCall, payload: Row | null): { data: Row[] | null; error: DatabaseError | null } {\n    const failure = options.failWhen?.(call, calls.length - 1);\n    if (failure) return { data: null, error: failure };\n    if (call.op !== \"select\") options.beforeWrite?.(call);\n    const table = call.table;\n\n    if (call.op === \"insert\") {\n      const row = payload!;\n      if (!ownsTarget(row.analysis_target_id)) {\n        return { data: null, error: { code: \"42501\", message: \"new row violates row-level security policy\" } };\n      }\n      if (!tables.reviews.some((r) => r.id === row.review_id && r.analysis_target_id === row.analysis_target_id)) {\n        return { data: null, error: { code: \"23503\", message: \"violates foreign key constraint\" } };\n      }\n      if (tables.review_responses.some((r) => r.analysis_target_id === row.analysis_target_id && r.review_id === row.review_id)) {\n        return { data: null, error: { code: \"23505\", message: \"duplicate key value\" } };\n      }\n      const createdAt = pgTimestamp((clock += 1_000_017));\n      const stored = {\n        id: `0e000000-0000-4000-8000-${String(nextId++).padStart(12, \"0\")}`,\n        analysis_target_id: row.analysis_target_id,\n        review_id: row.review_id,\n        response_text: String(row.response_text).trim(),\n        status: \"draft\",\n        created_at: createdAt,\n        updated_at: createdAt,\n      };\n      tables.review_responses.push(stored);\n      return { data: [project(stored, call.columns)], error: null };\n    }\n\n    const rows = visible(table).filter((row) => matches(row, call.filters));\n    if (call.op === \"update\") {\n      const patch = payload!;\n      for (const row of rows) {\n        const text = \"response_text\" in patch ? String(patch.response_text).trim() : row.response_text;\n        let status = \"status\" in patch ? patch.status : row.status;\n        if (![\"draft\", \"ready_to_post\", \"manually_posted\"].includes(String(status))) {\n          return { data: null, error: { code: \"23514\", message: \"REVIEW_RESPONSE_STATUS_INVALID\" } };\n        }\n        if (text !== row.response_text) status = \"draft\";\n        if (text !== row.response_text || status !== row.status) {\n          row.updated_at = pgTimestamp((clock += 3));\n        }\n        row.response_text = text;\n        row.status = status;\n      }\n      return { data: rows.map((row) => project(row, call.columns)), error: null };\n    }\n    if (call.op === \"delete\") {\n      tables[table] = tables[table].filter((row) => !rows.includes(row));\n      return { data: rows.map((row) => project(row, call.columns)), error: null };\n    }\n\n    const ordered = [...rows].sort((left, right) => {\n      for (const column of call.order) {\n        const cmp = compareValues(column, left[column], right[column]);\n        if (cmp !== 0) return cmp;\n      }\n      return 0;\n    });\n    const limit = Math.min(call.limit ?? Infinity, options.maxRows ?? Infinity);\n    return { data: ordered.slice(0, limit).map((row) => project(row, call.columns)), error: null };\n  }\n\n  function from(table: string) {\n    const call: QueryCall = { table, op: \"select\", columns: null, filters: [], order: [], limit: null };\n    let payload: Row | null = null;\n    const run = () => {\n      calls.push(structuredClone(call));\n      return execute(call, payload);\n    };\n    const builder = {\n      select(columns = \"*\") {\n        call.columns = columns;\n        return builder;\n      },\n      insert(row: Row) {\n        call.op = \"insert\";\n        payload = row;\n        return builder;\n      },\n      update(patch: Row) {\n        call.op = \"update\";\n        payload = patch;\n        return builder;\n      },\n      delete() {\n        call.op = \"delete\";\n        return builder;\n      },\n      eq(column: string, value: unknown) {\n        call.filters.push({ column, op: \"eq\", value });\n        return builder;\n      },\n      gt(column: string, value: unknown) {\n        call.filters.push({ column, op: \"gt\", value });\n        return builder;\n      },\n      order(column: string, opts?: { ascending?: boolean }) {\n        if (opts?.ascending === false) throw new Error(\"The routes only order ascending.\");\n        call.order.push(column);\n        return builder;\n      },\n      limit(count: number) {\n        call.limit = count;\n        return builder;\n      },\n      async maybeSingle() {\n        const { data, error } = run();\n        if (error) return { data: null, error };\n        if (data!.length > 1) return { data: null, error: { code: \"PGRST116\", message: \"multiple\" } };\n        return { data: data![0] ?? null, error: null };\n      },\n      async single() {\n        const { data, error } = run();\n        if (error) return { data: null, error };\n        if (data!.length !== 1) return { data: null, error: { code: \"PGRST116\", message: \"not one\" } };\n        return { data: data![0], error: null };\n      },\n      then<T>(resolve: (value: ReturnType<typeof run>) => T, reject?: (reason: unknown) => T) {\n        try {\n          return Promise.resolve(resolve(run()));\n        } catch (error) {\n          return reject ? Promise.resolve(reject(error)) : Promise.reject(error);\n        }\n      },\n    };\n    return builder;\n  }\n\n  return { client: { from }, tables, calls };\n}\n"
}
```

### Tool result — 2026-12-02T20:25:12.277Z

```
File created successfully at: [REPO]/tests/unit/app/api/analysis-targets/[targetId]/review-responses/fake-response-database.ts (file state is current in your context — no need to Read it back)
```

### Assistant — 2026-12-02T20:25:14.892Z

Now the route tests themselves.

### Tool call: `Write` — 2026-12-02T20:28:42.837Z

```json
{
  "file_path": "[REPO]/tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts",
  "content": "/** @jest-environment node */\n// S3-G-003: the review-response lifecycle API. The real auth guard, ownership check, validators,\n// cursor and store run; only the session lookup and the Supabase client (an in-memory fake with\n// S3-G-001's observable rules) are replaced.\nimport { NextRequest } from \"next/server\";\n\nimport * as listRoute from \"@/app/api/analysis-targets/[targetId]/review-responses/route\";\nimport * as itemRoute from \"@/app/api/analysis-targets/[targetId]/review-responses/[responseId]/route\";\nimport { createSupabaseServerClient } from \"@/lib/supabase/server\";\nimport { getAuthenticatedUser } from \"@/services/auth/auth-service\";\nimport {\n  decodeResponseCursor,\n  encodeResponseCursor,\n} from \"@/services/review-responses/response-cursor\";\nimport {\n  listReviewResponsePage,\n  MAX_RESPONSE_PAGE_BYTES,\n} from \"@/services/review-responses/review-response-store\";\nimport type { ReviewResponse } from \"@/types/review-response\";\nimport { createFakeResponseDatabase, pgTimestamp, type FakeOptions } from \"./fake-response-database\";\n\njest.mock(\"@/services/auth/auth-service\", () => ({ getAuthenticatedUser: jest.fn() }));\njest.mock(\"@/lib/supabase/server\", () => ({ createSupabaseServerClient: jest.fn() }));\njest.mock(\"next/server\", () => ({\n  ...jest.requireActual(\"next/server\"),\n  connection: jest.fn().mockResolvedValue(undefined),\n}));\n\nconst USER_A = { id: \"11111111-1111-4111-8111-111111111111\", email: \"[REDACTED]\" };\nconst USER_B = { id: \"22222222-2222-4222-8222-222222222222\", email: \"[REDACTED]\" };\nconst TARGET_A = \"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa\";\nconst TARGET_A2 = \"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2\";\nconst TARGET_B = \"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb\";\nconst MISSING_TARGET = \"cccccccc-cccc-4ccc-8ccc-cccccccccccc\";\nconst REVIEW_A = \"0a000000-0000-4000-8000-000000000001\";\nconst REVIEW_A_FREE = \"0a000000-0000-4000-8000-000000000002\";\nconst REVIEW_A2 = \"0a000000-0000-4000-8000-0000000000a2\";\nconst REVIEW_B = \"0b000000-0000-4000-8000-000000000001\";\nconst RESPONSE_A = \"0e000000-0000-4000-8000-0000000000a1\";\nconst RESPONSE_A2 = \"0e000000-0000-4000-8000-0000000000a2\";\nconst RESPONSE_B = \"0e000000-0000-4000-8000-0000000000b1\";\nconst SECRET_TEXT = \"Private reply text 7f3c\";\n\nconst mockedUser = getAuthenticatedUser as jest.MockedFunction<typeof getAuthenticatedUser>;\nconst mockedClient = createSupabaseServerClient as jest.MockedFunction<\n  typeof createSupabaseServerClient\n>;\n\ntype Row = Record<string, unknown>;\nlet currentUser: typeof USER_A | null = USER_A;\nlet db: ReturnType<typeof createFakeResponseDatabase>;\nlet errorLog: jest.SpyInstance;\n\nconst responseRow = (\n  id: string,\n  targetId: string,\n  reviewId: string,\n  createdAt: string,\n  extra: Row = {},\n): Row => ({\n  id,\n  analysis_target_id: targetId,\n  review_id: reviewId,\n  response_text: `Response ${id.slice(-4)}`,\n  status: \"draft\",\n  created_at: createdAt,\n  updated_at: createdAt,\n  ...extra,\n});\n\nfunction useDatabase(responses: Row[] = [], options: FakeOptions = {}, extraReviews: Row[] = []) {\n  db = createFakeResponseDatabase(\n    () => currentUser?.id ?? null,\n    {\n      targets: [\n        { id: TARGET_A, owner_id: USER_A.id, name: \"A\", platform: \"google_maps\", source_url: \"https://www.google.com/maps/place/A\", google_place_id: null, created_at: \"2026-11-01T00:00:00Z\" },\n        { id: TARGET_A2, owner_id: USER_A.id, name: \"A2\", platform: \"google_maps\", source_url: \"https://www.google.com/maps/place/A2\", google_place_id: null, created_at: \"2026-11-01T00:00:00Z\" },\n        { id: TARGET_B, owner_id: USER_B.id, name: \"B\", platform: \"google_maps\", source_url: \"https://www.google.com/maps/place/B\", google_place_id: null, created_at: \"2026-11-01T00:00:00Z\" },\n      ],\n      reviews: [\n        { id: REVIEW_A, analysis_target_id: TARGET_A, review_text: \"Great coffee\" },\n        { id: REVIEW_A_FREE, analysis_target_id: TARGET_A, review_text: \"Slow service\" },\n        { id: REVIEW_A2, analysis_target_id: TARGET_A2, review_text: \"Other analysis\" },\n        { id: REVIEW_B, analysis_target_id: TARGET_B, review_text: \"B's private review\" },\n        ...extraReviews,\n      ],\n      responses,\n    },\n    options,\n  ); // prettier-ignore\n  mockedClient.mockResolvedValue(db.client as never);\n}\n\nconst seeded = () => [\n  responseRow(RESPONSE_A, TARGET_A, REVIEW_A, pgTimestamp(1), { response_text: SECRET_TEXT, status: \"ready_to_post\" }),\n  responseRow(RESPONSE_A2, TARGET_A2, REVIEW_A2, pgTimestamp(2)),\n  responseRow(RESPONSE_B, TARGET_B, REVIEW_B, pgTimestamp(3)),\n]; // prettier-ignore\n\nbeforeEach(() => {\n  currentUser = USER_A;\n  mockedUser.mockReset();\n  mockedUser.mockImplementation(async () => currentUser);\n  mockedClient.mockReset();\n  useDatabase(seeded());\n  errorLog = jest.spyOn(console, \"error\").mockImplementation(() => {});\n});\n\nafterEach(() => {\n  // Logs carry only the operation and a category, never text, ids or SQL.\n  for (const call of errorLog.mock.calls) {\n    const logged = JSON.stringify(call);\n    expect(logged).not.toContain(SECRET_TEXT);\n    expect(logged).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);\n    expect(logged).not.toContain(\"violates\");\n  }\n  errorLog.mockRestore();\n});\n\nconst base = (targetId: string) =>\n  `http://localhost/api/analysis-targets/${targetId}/review-responses`;\nconst listCtx = (targetId: string) => ({ params: Promise.resolve({ targetId }) }) as never;\nconst itemCtx = (targetId: string, responseId: string) =>\n  ({ params: Promise.resolve({ targetId, responseId }) }) as never;\n\nfunction list(targetId: string, cursor?: string | string[]) {\n  const url = new URL(base(targetId));\n  for (const value of [cursor ?? []].flat()) url.searchParams.append(\"cursor\", value);\n  return listRoute.GET(new NextRequest(url), listCtx(targetId));\n}\n\nfunction jsonRequest(\n  url: string,\n  method: string,\n  body: unknown,\n  headers: Record<string, string> = {},\n) {\n  return new NextRequest(url, {\n    method,\n    headers: { \"content-type\": \"application/json\", ...headers },\n    body: typeof body === \"string\" || body instanceof Uint8Array ? body : JSON.stringify(body),\n  } as never);\n}\n\nconst create = (targetId: string, body: unknown, headers?: Record<string, string>) =>\n  listRoute.POST(jsonRequest(base(targetId), \"POST\", body, headers), listCtx(targetId));\nconst patch = (\n  targetId: string,\n  responseId: string,\n  body: unknown,\n  headers?: Record<string, string>,\n) =>\n  itemRoute.PATCH(\n    jsonRequest(`${base(targetId)}/${responseId}`, \"PATCH\", body, headers),\n    itemCtx(targetId, responseId),\n  );\nconst remove = (targetId: string, responseId: string, headers: Record<string, string> = {}) =>\n  itemRoute.DELETE(\n    new NextRequest(`${base(targetId)}/${responseId}`, { method: \"DELETE\", headers }),\n    itemCtx(targetId, responseId),\n  );\n\nasync function expectError(response: Response, status: number, code: string) {\n  expect(response.status).toBe(status);\n  expect(response.headers.get(\"cache-control\")).toBe(\"private, no-store\");\n  const body = await response.json();\n  expect(body).toMatchObject({ success: false, error: { code } });\n  const text = JSON.stringify(body);\n  expect(text).not.toContain(SECRET_TEXT);\n  expect(text).not.toMatch(/violates|duplicate key|PGRST|23505|42501/);\n  return body;\n}\n\nconst childCalls = () => db.calls.filter((call) => call.table !== \"analysis_targets\");\nconst responseFromRow = (row: Row): ReviewResponse => ({\n  id: row.id as string,\n  analysisTargetId: row.analysis_target_id as string,\n  reviewId: row.review_id as string,\n  responseText: row.response_text as string,\n  status: row.status as ReviewResponse[\"status\"],\n  createdAt: row.created_at as string,\n  updatedAt: row.updated_at as string,\n});\n\n/** Many responses on TARGET_A, with runs of equal timestamps, inserted in shuffled order. */\nfunction manyResponses(count: number, tieRun = 7) {\n  const rows: Row[] = [];\n  for (let index = 0; index < count; index += 1) {\n    const reviewId = `0d000000-0000-4000-8000-${index.toString(16).padStart(12, \"0\")}`;\n    // Ids are not in creation order, so ties must be broken by id, not by insertion.\n    const id = `0f${((index * 7919) % 0xffffff).toString(16).padStart(6, \"0\")}-0000-4000-8000-${index.toString(16).padStart(12, \"0\")}`;\n    rows.push(responseRow(id, TARGET_A, reviewId, pgTimestamp(Math.floor(index / tieRun) * 250_001)));\n  }\n  const reviews = rows.map((row) => ({ id: row.review_id, analysis_target_id: TARGET_A }));\n  // Deterministic shuffle so storage order differs from key order.\n  const shuffled = rows.map((row, i) => ({ row, k: (i * 104729) % rows.length })).sort((a, b) => a.k - b.k).map(({ row }) => row);\n  return { rows: shuffled, reviews, sorted: [...rows].sort((a, b) => (a.created_at === b.created_at ? (String(a.id) < String(b.id) ? -1 : 1) : 0)) };\n} // prettier-ignore\n\nasync function listAll(targetId: string) {\n  const pages: { responses: ReviewResponse[]; nextCursor: string | null; bytes: number }[] = [];\n  let cursor: string | undefined;\n  for (let guard = 0; guard < 200; guard += 1) {\n    const response = await list(targetId, cursor);\n    expect(response.status).toBe(200);\n    expect(response.headers.get(\"cache-control\")).toBe(\"private, no-store\");\n    const text = await response.text();\n    const body = JSON.parse(text);\n    expect(Object.keys(body.data)).toEqual([\"targetId\", \"responses\", \"nextCursor\"]);\n    expect(body.data.targetId).toBe(targetId);\n    pages.push({ ...body.data, bytes: Buffer.byteLength(text, \"utf8\") });\n    if (body.data.nextCursor === null) return pages;\n    cursor = body.data.nextCursor;\n  }\n  throw new Error(\"The list did not end.\");\n}\n\ndescribe(\"GET review responses\", () => {\n  it(\"requires a session before any database work\", async () => {\n    currentUser = null;\n    const response = await list(TARGET_A);\n    expect(response.status).toBe(401);\n    expect(db.calls).toHaveLength(0);\n  });\n\n  it.each([\n    [\"another user's\", TARGET_B],\n    [\"a missing\", MISSING_TARGET],\n    [\"a malformed\", \"not-a-uuid\"],\n  ])(\"returns the same 404 for %s analysis, before reading responses or the cursor\", async (_l, target) => {\n    const response = await list(target, \"%%%not-a-cursor\");\n    await expectError(response, 404, \"TARGET_NOT_FOUND\");\n    expect(childCalls()).toHaveLength(0);\n  });\n\n  it(\"returns an empty list with a null cursor\", async () => {\n    useDatabase([]);\n    const response = await list(TARGET_A);\n    expect(await response.json()).toEqual({\n      success: true,\n      data: { targetId: TARGET_A, responses: [], nextCursor: null },\n    });\n    expect(response.headers.get(\"cache-control\")).toBe(\"private, no-store\");\n  });\n\n  it(\"lists only the analysis's own responses, with the database's exact values\", async () => {\n    const response = await list(TARGET_A);\n    const body = await response.json();\n    expect(body.data.responses).toEqual([\n      {\n        id: RESPONSE_A,\n        analysisTargetId: TARGET_A,\n        reviewId: REVIEW_A,\n        responseText: SECRET_TEXT,\n        status: \"ready_to_post\",\n        createdAt: pgTimestamp(1),\n        updatedAt: pgTimestamp(1),\n      },\n    ]);\n    expect(body.data.nextCursor).toBeNull();\n    // Every response query is scoped to the target by a structured filter.\n    for (const call of childCalls()) {\n      expect(call.filters[0]).toEqual({ column: \"analysis_target_id\", op: \"eq\", value: TARGET_A });\n    }\n  });\n\n  it(\"pages through more than 1,000 responses with tied timestamps, checking the session and ownership on every page\", async () => {\n    const { rows, reviews, sorted } = manyResponses(1_234);\n    useDatabase(rows, {}, reviews);\n    const pages = await listAll(TARGET_A);\n\n    expect(pages).toHaveLength(13);\n    expect(pages.slice(0, -1).every((page) => page.responses.length === 100)).toBe(true);\n    expect(pages.at(-1)!.responses).toHaveLength(34);\n    expect(pages.flatMap((page) => page.responses)).toEqual(sorted.map(responseFromRow));\n    // nextCursor names the last emitted row, for this target only.\n    for (const page of pages.slice(0, -1)) {\n      const last = page.responses.at(-1)!;\n      expect(decodeResponseCursor(page.nextCursor!, TARGET_A)).toEqual({\n        targetId: TARGET_A,\n        createdAt: last.createdAt,\n        id: last.id,\n      });\n    }\n    expect(mockedUser).toHaveBeenCalledTimes(13);\n    expect(db.calls.filter((call) => call.table === \"analysis_targets\")).toHaveLength(13);\n    // No offsets: only the keyset filters, and never more than 101 rows asked for.\n    for (const call of childCalls()) {\n      expect(call.limit).toBeLessThanOrEqual(101);\n      expect(call.filters.slice(1).every((f) => [\"created_at\", \"id\"].includes(f.column))).toBe(true);\n    }\n  });\n\n  it.each([1, 3, 7, 50])(\n    \"does not skip or drop rows when the database returns at most %i rows per query\",\n    async (maxRows) => {\n      const { rows, reviews, sorted } = manyResponses(1_050, 9);\n      useDatabase(rows, { maxRows }, reviews);\n      const pages = await listAll(TARGET_A);\n      expect(pages.flatMap((page) => page.responses)).toEqual(sorted.map(responseFromRow));\n      expect(pages.slice(0, -1).every((page) => page.responses.length === 100)).toBe(true);\n    },\n  );\n\n  it(\"keeps every later row when an earlier row is deleted between pages\", async () => {\n    const { rows, reviews, sorted } = manyResponses(250);\n    useDatabase(rows, {}, reviews);\n    const first = await (await list(TARGET_A)).json();\n    // Delete a row that was already emitted and one that sits exactly at the cursor.\n    db.tables.review_responses = db.tables.review_responses.filter(\n      (row) => row.id !== sorted[10].id && row.id !== sorted[99].id,\n    );\n    const second = await (await list(TARGET_A, first.data.nextCursor)).json();\n    const third = await (await list(TARGET_A, second.data.nextCursor)).json();\n    expect(third.data.nextCursor).toBeNull();\n    expect([...second.data.responses, ...third.data.responses]).toEqual(\n      sorted.slice(100).map(responseFromRow),\n    );\n  });\n\n  it.each([\n    [\"empty\", \"\"],\n    [\"not base64url\", \"%%%\"],\n    [\"over 512 characters\", \"A\".repeat(513)],\n    [\"padded\", `${encodeResponseCursor({ targetId: TARGET_A, createdAt: pgTimestamp(1), id: RESPONSE_A })}=`],\n    [\"for another analysis of the same owner\", encodeResponseCursor({ targetId: TARGET_A2, createdAt: pgTimestamp(1), id: RESPONSE_A })],\n    [\"for another user's analysis\", encodeResponseCursor({ targetId: TARGET_B, createdAt: pgTimestamp(1), id: RESPONSE_A })],\n    [\"with a local time offset\", Buffer.from(`{\"v\":1,\"targetId\":\"${TARGET_A}\",\"createdAt\":\"2026-12-02T05:00:00-05:00\",\"id\":\"${RESPONSE_A}\"}`).toString(\"base64url\")],\n  ])(\"rejects a cursor that is %s without describing it\", async (_label, cursor) => {\n    const body = await expectError(await list(TARGET_A, cursor), 400, \"INVALID_CURSOR\");\n    expect(JSON.stringify(body)).not.toMatch(/createdAt|targetId|2026|aaaa/);\n    expect(childCalls()).toHaveLength(0);\n  }); // prettier-ignore\n\n  it(\"rejects a repeated cursor parameter\", async () => {\n    const cursor = encodeResponseCursor({ targetId: TARGET_A, createdAt: pgTimestamp(1), id: RESPONSE_A });\n    await expectError(await list(TARGET_A, [cursor, cursor]), 400, \"INVALID_CURSOR\");\n  }); // prettier-ignore\n\n  it(\"does not let user B use user A's cursor on either analysis\", async () => {\n    const cursor = encodeResponseCursor({ targetId: TARGET_A, createdAt: pgTimestamp(1), id: RESPONSE_A });\n    currentUser = USER_B;\n    await expectError(await list(TARGET_A, cursor), 404, \"TARGET_NOT_FOUND\");\n    await expectError(await list(TARGET_B, cursor), 400, \"INVALID_CURSOR\");\n  }); // prettier-ignore\n\n  it(\"fails the whole page when a later query fails, returning no partial rows\", async () => {\n    const { rows, reviews } = manyResponses(300);\n    useDatabase(rows, {\n      maxRows: 40,\n      failWhen: (call, index) =>\n        call.table === \"review_responses\" && index > 3 ? { code: \"XX000\", message: \"boom violates\" } : null,\n    }, reviews); // prettier-ignore\n    const body = await expectError(await list(TARGET_A), 500, \"REVIEW_RESPONSES_FAILED\");\n    expect(body.error).not.toHaveProperty(\"data\");\n    expect(errorLog).toHaveBeenCalledWith(expect.any(String), {\n      operation: \"list-review-responses\",\n      category: \"REVIEW_RESPONSES_UNAVAILABLE\",\n    });\n  });\n\n  it.each([\n    [\"another analysis's row\", { analysis_target_id: TARGET_A2 }],\n    [\"an unknown status\", { status: \"posted\" }],\n    [\"a timestamp in another zone\", { created_at: \"2026-12-02T05:00:00-05:00\" }],\n    [\"unstored text\", { response_text: \"  padded  \" }],\n  ])(\"fails safely when the database returns %s\", async (_label, change) => {\n    useDatabase([responseRow(RESPONSE_A, TARGET_A, REVIEW_A, pgTimestamp(1), change)]);\n    // The fake applies RLS by the row's target, so read the bad row through a spoofed filter result.\n    if (\"analysis_target_id\" in change) {\n      db.tables.review_responses[0].analysis_target_id = TARGET_A;\n      const original = db.client.from;\n      db.client.from = ((table: string) => {\n        const builder = original(table);\n        const then = builder.then.bind(builder);\n        builder.then = ((resolve: (value: unknown) => unknown, reject: never) =>\n          then((result: { data: Row[] | null; error: unknown }) =>\n            resolve({ ...result, data: result.data?.map((row) => ({ ...row, ...change })) ?? null }), reject)) as never;\n        return builder;\n      }) as never;\n    } // prettier-ignore\n    await expectError(await list(TARGET_A), 500, \"REVIEW_RESPONSES_FAILED\");\n  });\n\n  it(\"fails safely when the database returns rows out of order\", async () => {\n    useDatabase([\n      responseRow(RESPONSE_A, TARGET_A, REVIEW_A, pgTimestamp(5)),\n      responseRow(RESPONSE_A2, TARGET_A, REVIEW_A_FREE, pgTimestamp(1)),\n    ]);\n    const original = db.client.from;\n    db.client.from = ((table: string) => {\n      const builder = original(table);\n      builder.order = (() => builder) as never; // Ignore ordering: storage order comes back.\n      return builder;\n    }) as never;\n    await expectError(await list(TARGET_A), 500, \"REVIEW_RESPONSES_FAILED\");\n  });\n\n  it(\"measures the real serialized page: 100 maximum-length Unicode and escaped responses fit in 2 MiB\", async () => {\n    // Every code point is 4 UTF-8 bytes or a 2-byte JSON escape: the heaviest text the rules allow.\n    const heavy = (\"\\u{1F600}\\\"\\\\\\u{10FFFF}\").repeat(1000);\n    expect(Array.from(heavy)).toHaveLength(4000);\n    const rows = Array.from({ length: 101 }, (_, i) =>\n      responseRow(`0f000000-0000-4000-8000-${String(i).padStart(12, \"0\")}`, TARGET_A, `0d000000-0000-4000-8000-${String(i).padStart(12, \"0\")}`, pgTimestamp(i * 999_999 + 1), { response_text: heavy }),\n    );\n    useDatabase(rows, {}, rows.map((row) => ({ id: row.review_id, analysis_target_id: TARGET_A })));\n    const pages = await listAll(TARGET_A);\n    expect(pages.map((page) => page.responses.length)).toEqual([100, 1]);\n    expect(pages[0].bytes).toBeLessThanOrEqual(MAX_RESPONSE_PAGE_BYTES);\n    expect(pages[0].bytes).toBeGreaterThan(1_200_000);\n    expect(pages[0].responses[99].responseText).toBe(heavy);\n  }); // prettier-ignore\n});\n\ndescribe(\"list page byte limit\", () => {\n  const rows = Array.from({ length: 30 }, (_, i) =>\n    responseRow(`0f000000-0000-4000-8000-${String(i).padStart(12, \"0\")}`, TARGET_A, `0d000000-0000-4000-8000-${String(i).padStart(12, \"0\")}`, pgTimestamp(i + 1), { response_text: `é\"${\"x\".repeat(i * 10)}` }),\n  ); // prettier-ignore\n\n  it(\"emits fewer rows to stay within the byte limit, and continues from the last emitted row\", async () => {\n    useDatabase(rows, {}, rows.map((row) => ({ id: row.review_id, analysis_target_id: TARGET_A })));\n    const emitted: ReviewResponse[] = [];\n    let cursor = null;\n    for (let guard = 0; guard < 30; guard += 1) {\n      const page = await listReviewResponsePage(db.client as never, TARGET_A, cursor, { maxPageBytes: 3_000 });\n      const bytes = Buffer.byteLength(JSON.stringify({ success: true, data: page }), \"utf8\");\n      expect(bytes).toBeLessThanOrEqual(3_000);\n      expect(page.responses.length).toBeGreaterThan(0);\n      emitted.push(...page.responses);\n      if (!page.nextCursor) break;\n      cursor = decodeResponseCursor(page.nextCursor, TARGET_A);\n      expect(cursor).toMatchObject({ id: page.responses.at(-1)!.id });\n    }\n    expect(emitted).toEqual(rows.map(responseFromRow));\n  }); // prettier-ignore\n\n  it(\"uses the full byte budget: one byte less would drop a row\", async () => {\n    useDatabase(rows.slice(0, 5), {}, rows.slice(0, 5).map((row) => ({ id: row.review_id, analysis_target_id: TARGET_A })));\n    const all = await listReviewResponsePage(db.client as never, TARGET_A, null);\n    const exact = Buffer.byteLength(JSON.stringify({ success: true, data: all }), \"utf8\");\n    expect((await listReviewResponsePage(db.client as never, TARGET_A, null, { maxPageBytes: exact })).responses).toHaveLength(5);\n    const smaller = await listReviewResponsePage(db.client as never, TARGET_A, null, { maxPageBytes: exact - 1 });\n    expect(smaller.responses).toHaveLength(4);\n    expect(smaller.nextCursor).not.toBeNull();\n  }); // prettier-ignore\n\n  it(\"fails rather than return an empty page that cannot advance\", async () => {\n    useDatabase(rows.slice(0, 2), {}, rows.slice(0, 2).map((row) => ({ id: row.review_id, analysis_target_id: TARGET_A })));\n    await expect(listReviewResponsePage(db.client as never, TARGET_A, null, { maxPageBytes: 200 })).rejects.toMatchObject({ code: \"REVIEW_RESPONSES_UNAVAILABLE\" });\n  }); // prettier-ignore\n});\n\ndescribe(\"POST review responses\", () => {\n  it(\"creates a draft with normalized text for a review of the analysis\", async () => {\n    const response = await create(TARGET_A, { reviewId: REVIEW_A_FREE, responseText: \"  Thank you!\\n\" });\n    expect(response.status).toBe(201);\n    expect(response.headers.get(\"cache-control\")).toBe(\"private, no-store\");\n    const body = await response.json();\n    expect(body).toEqual({\n      success: true,\n      data: { targetId: TARGET_A, response: responseFromRow(db.tables.review_responses.at(-1)!) },\n    });\n    expect(body.data.response).toMatchObject({ reviewId: REVIEW_A_FREE, responseText: \"Thank you!\", status: \"draft\" });\n    // The review is checked by id and target, reading only its id.\n    expect(db.calls.find((call) => call.table === \"reviews\")).toMatchObject({\n      columns: \"id\",\n      filters: [{ column: \"id\", op: \"eq\", value: REVIEW_A_FREE }, { column: \"analysis_target_id\", op: \"eq\", value: TARGET_A }],\n    });\n  }); // prettier-ignore\n\n  it(\"accepts a maximum-length response sent with every character escaped\", async () => {\n    const escaped = `{\"reviewId\":\"${REVIEW_A_FREE}\",\"responseText\":\"${\"\\\\ud83d\\\\ude00\".repeat(4000)}\"}`;\n    expect(Buffer.byteLength(escaped)).toBeLessThan(64 * 1024);\n    const response = await create(TARGET_A, escaped);\n    expect(response.status).toBe(201);\n    expect(Array.from((await response.json()).data.response.responseText)).toHaveLength(4000);\n  });\n\n  it(\"requires a session, and rejects cross-site requests before any database work\", async () => {\n    currentUser = null;\n    expect((await create(TARGET_A, { reviewId: REVIEW_A_FREE, responseText: \"Hi\" })).status).toBe(401);\n    currentUser = USER_A;\n    for (const headers of [{ \"sec-fetch-site\": \"cross-site\" }, { origin: \"https://evil.example\" }]) {\n      await expectError(await create(TARGET_A, { reviewId: REVIEW_A_FREE, responseText: \"Hi\" }, headers), 403, \"FORBIDDEN\");\n    }\n    expect(db.calls).toHaveLength(0);\n  }); // prettier-ignore\n\n  it.each([TARGET_B, MISSING_TARGET, \"not-a-uuid\"])(\n    \"returns 404 for target %s without reading the body or reviews\",\n    async (target) => {\n      const request = jsonRequest(base(target), \"POST\", { reviewId: REVIEW_B, responseText: \"Hi\" });\n      await expectError(await listRoute.POST(request, listCtx(target)), 404, \"TARGET_NOT_FOUND\");\n      expect(request.bodyUsed).toBe(false);\n      expect(childCalls()).toHaveLength(0);\n    },\n  );\n\n  it.each([\n    [\"another user's review\", REVIEW_B],\n    [\"a review of another analysis of the same owner\", REVIEW_A2],\n    [\"a missing review\", \"0a000000-0000-4000-8000-00000000ffff\"],\n    [\"a malformed review id\", \"review-1\"],\n    [\"an uppercase review id\", REVIEW_A_FREE.toUpperCase()],\n  ])(\"returns 404 REVIEW_NOT_FOUND for %s and writes nothing\", async (_label, reviewId) => {\n    const before = db.tables.review_responses.length;\n    await expectError(await create(TARGET_A, { reviewId, responseText: \"Hi\" }), 404, \"REVIEW_NOT_FOUND\");\n    expect(db.tables.review_responses).toHaveLength(before);\n  }); // prettier-ignore\n\n  it(\"returns 409 for a second response and never overwrites the first\", async () => {\n    await expectError(await create(TARGET_A, { reviewId: REVIEW_A, responseText: \"Replacement\" }), 409, \"RESPONSE_EXISTS\");\n    expect(db.tables.review_responses.find((row) => row.id === RESPONSE_A)).toMatchObject({ response_text: SECRET_TEXT, status: \"ready_to_post\" });\n    expect(db.calls.filter((call) => call.op === \"update\")).toHaveLength(0);\n  }); // prettier-ignore\n\n  it.each([\n    [\"the review is deleted after the check\", \"reviews\", \"REVIEW_NOT_FOUND\", 404],\n    [\"the analysis is deleted after the check\", \"analysis_targets\", \"TARGET_NOT_FOUND\", 404],\n  ])(\"maps a race where %s to a safe 404\", async (_label, table, code, status) => {\n    useDatabase(seeded(), {\n      beforeWrite: () => {\n        if (table === \"reviews\") db.tables.reviews = db.tables.reviews.filter((r) => r.id !== REVIEW_A_FREE);\n        else db.tables.analysis_targets = db.tables.analysis_targets.filter((t) => t.id !== TARGET_A);\n      },\n    });\n    await expectError(await create(TARGET_A, { reviewId: REVIEW_A_FREE, responseText: \"Hi\" }), status, code);\n  }); // prettier-ignore\n\n  it(\"returns a sanitized 500 for any other database failure\", async () => {\n    useDatabase(seeded(), { failWhen: (call) => (call.op === \"insert\" ? { code: \"XX000\", message: \"internal violates secret\" } : null) });\n    await expectError(await create(TARGET_A, { reviewId: REVIEW_A_FREE, responseText: SECRET_TEXT }), 500, \"REVIEW_RESPONSES_FAILED\");\n    expect(errorLog).toHaveBeenCalledWith(expect.any(String), { operation: \"create-review-response\", category: \"REVIEW_RESPONSES_UNAVAILABLE\" });\n  }); // prettier-ignore\n\n  it.each([\n    [\"a non-JSON content type\", \"plain text\", { \"content-type\": \"text/plain\" }],\n    [\"a form content type\", \"reviewId=x\", { \"content-type\": \"application/x-www-form-urlencoded\" }],\n    [\"malformed JSON\", \"{\", {}],\n    [\"invalid UTF-8\", new Uint8Array([0x7b, 0x22, 0xff, 0x22, 0x7d]), {}],\n    [\"an array\", [], {}],\n    [\"null\", null, {}],\n    [\"an unknown key\", { reviewId: REVIEW_A_FREE, responseText: \"Hi\", status: \"manually_posted\" }, {}],\n    [\"a body-supplied target\", { reviewId: REVIEW_A_FREE, responseText: \"Hi\", targetId: TARGET_A }, {}],\n    [\"a body-supplied owner\", { reviewId: REVIEW_A_FREE, responseText: \"Hi\", ownerId: USER_A.id }, {}],\n    [\"a missing reviewId\", { responseText: \"Hi\" }, {}],\n    [\"a numeric reviewId\", { reviewId: 1, responseText: \"Hi\" }, {}],\n    [\"a non-string response\", { reviewId: REVIEW_A_FREE, responseText: [\"Hi\"] }, {}],\n  ])(\"rejects %s with 400 INVALID_REQUEST\", async (_label, body, headers) => {\n    await expectError(await create(TARGET_A, body, headers as Record<string, string>), 400, \"INVALID_REQUEST\");\n    expect(db.calls.filter((call) => call.table === \"reviews\" || call.op === \"insert\")).toHaveLength(0);\n  }); // prettier-ignore\n\n  it(\"rejects a body over 64 KiB while streaming, even without Content-Length\", async () => {\n    const big = JSON.stringify({ reviewId: REVIEW_A_FREE, responseText: \"a\".repeat(64 * 1024) });\n    const stream = new ReadableStream({\n      start(controller) {\n        controller.enqueue(new TextEncoder().encode(big));\n        controller.close();\n      },\n    });\n    const request = new NextRequest(base(TARGET_A), {\n      method: \"POST\",\n      headers: { \"content-type\": \"application/json\" },\n      body: stream,\n      duplex: \"half\",\n    } as never);\n    expect(request.headers.get(\"content-length\")).toBeNull();\n    await expectError(await listRoute.POST(request, listCtx(TARGET_A)), 400, \"INVALID_REQUEST\");\n    // A declared oversize is rejected without reading.\n    await expectError(await create(TARGET_A, \"{}\", { \"content-length\": String(64 * 1024 + 1) }), 400, \"INVALID_REQUEST\");\n  });\n\n  it.each([\n    [\"blank text\", \"   \\n\\t\"],\n    [\"invisible-only text\", \"​⁠\"],\n    [\"a disallowed control\", \"Thanks\\u000B\"],\n    [\"NUL\", \"a\\u0000b\"],\n    [\"an unpaired surrogate\", \"a\\uD800b\"],\n    [\"4,001 code points\", \"\\u{1F600}\".repeat(4001)],\n  ])(\"rejects %s with 400 INVALID_RESPONSE_TEXT before the database\", async (_label, responseText) => {\n    const body = await expectError(await create(TARGET_A, { reviewId: REVIEW_A_FREE, responseText }), 400, \"INVALID_RESPONSE_TEXT\");\n    expect(body.error.fieldErrors).toEqual({ responseText: expect.any(String) });\n    expect(db.calls.filter((call) => call.op === \"insert\")).toHaveLength(0);\n  }); // prettier-ignore\n\n  it(\"sends an escaped lone surrogate as JSON and still rejects it\", async () => {\n    await expectError(await create(TARGET_A, `{\"reviewId\":\"${REVIEW_A_FREE}\",\"responseText\":\"a\\\\udc00\"}`), 400, \"INVALID_RESPONSE_TEXT\");\n  }); // prettier-ignore\n});\n\ndescribe(\"PATCH review responses\", () => {\n  it(\"changes the status only, keeping text and returning the stored row\", async () => {\n    const response = await patch(TARGET_A, RESPONSE_A, { status: \"manually_posted\" });\n    expect(response.status).toBe(200);\n    expect(response.headers.get(\"cache-control\")).toBe(\"private, no-store\");\n    const body = await response.json();\n    expect(body.data).toEqual({ targetId: TARGET_A, response: responseFromRow(db.tables.review_responses[0]) });\n    expect(body.data.response).toMatchObject({ status: \"manually_posted\", responseText: SECRET_TEXT });\n    const update = db.calls.find((call) => call.op === \"update\")!;\n    expect(update.filters).toEqual([{ column: \"id\", op: \"eq\", value: RESPONSE_A }, { column: \"analysis_target_id\", op: \"eq\", value: TARGET_A }]);\n  }); // prettier-ignore\n\n  it(\"returns the database's draft status after a text change, and keeps the status for the same text\", async () => {\n    const changed = await (await patch(TARGET_A, RESPONSE_A, { responseText: \"New reply\" })).json();\n    expect(changed.data.response).toMatchObject({ responseText: \"New reply\", status: \"draft\" });\n    await patch(TARGET_A, RESPONSE_A, { status: \"ready_to_post\" });\n    const same = await (await patch(TARGET_A, RESPONSE_A, { responseText: \"  New reply  \" })).json();\n    expect(same.data.response).toMatchObject({ responseText: \"New reply\", status: \"ready_to_post\" });\n  });\n\n  it.each([\n    [\"both fields\", { responseText: \"Hi\", status: \"draft\" }, \"INVALID_REQUEST\"],\n    [\"no field\", {}, \"INVALID_REQUEST\"],\n    [\"an unknown key\", { note: \"x\" }, \"INVALID_REQUEST\"],\n    [\"an identity change\", { reviewId: REVIEW_A_FREE }, \"INVALID_REQUEST\"],\n    [\"a numeric status\", { status: 1 }, \"INVALID_REQUEST\"],\n    [\"a null text\", { responseText: null }, \"INVALID_REQUEST\"],\n    [\"the derived none status\", { status: \"none\" }, \"INVALID_RESPONSE_STATUS\"],\n    [\"a posted status\", { status: \"posted\" }, \"INVALID_RESPONSE_STATUS\"],\n    [\"blank text\", { responseText: \" 　 \" }, \"INVALID_RESPONSE_TEXT\"],\n  ])(\"rejects %s with 400 and changes nothing\", async (_label, body, code) => {\n    await expectError(await patch(TARGET_A, RESPONSE_A, body), 400, code);\n    expect(db.calls.filter((call) => call.op === \"update\")).toHaveLength(0);\n    expect(db.tables.review_responses[0]).toMatchObject({ response_text: SECRET_TEXT, status: \"ready_to_post\" });\n  }); // prettier-ignore\n\n  it.each([\n    [\"another user's response\", RESPONSE_B],\n    [\"a response of another analysis of the same owner\", RESPONSE_A2],\n    [\"a missing response\", \"0e000000-0000-4000-8000-00000000ffff\"],\n  ])(\"returns 404 RESPONSE_NOT_FOUND for %s\", async (_label, responseId) => {\n    await expectError(await patch(TARGET_A, responseId, { status: \"draft\" }), 404, \"RESPONSE_NOT_FOUND\");\n    expect(db.tables.review_responses.map((row) => row.status)).toEqual([\"ready_to_post\", \"draft\", \"draft\"]);\n  }); // prettier-ignore\n\n  it(\"returns 404 for a malformed response id before reading the body\", async () => {\n    const request = jsonRequest(`${base(TARGET_A)}/nope`, \"PATCH\", { status: \"draft\" });\n    await expectError(await itemRoute.PATCH(request, itemCtx(TARGET_A, \"nope\")), 404, \"RESPONSE_NOT_FOUND\");\n    expect(request.bodyUsed).toBe(false);\n    expect(childCalls()).toHaveLength(0);\n  }); // prettier-ignore\n\n  it(\"checks the session, origin and ownership before the response\", async () => {\n    currentUser = null;\n    expect((await patch(TARGET_A, RESPONSE_A, { status: \"draft\" })).status).toBe(401);\n    currentUser = USER_A;\n    await expectError(await patch(TARGET_A, RESPONSE_A, { status: \"draft\" }, { \"sec-fetch-site\": \"cross-site\" }), 403, \"FORBIDDEN\");\n    expect(db.calls).toHaveLength(0);\n    currentUser = USER_B;\n    await expectError(await patch(TARGET_A, RESPONSE_A, { status: \"draft\" }), 404, \"TARGET_NOT_FOUND\");\n    expect(childCalls()).toHaveLength(0);\n  }); // prettier-ignore\n\n  it(\"maps a database text or status rejection to 400 and other failures to 500\", async () => {\n    useDatabase(seeded(), { failWhen: (call) => (call.op === \"update\" ? { code: \"23514\", message: \"REVIEW_RESPONSE_TEXT_INVALID\" } : null) });\n    await expectError(await patch(TARGET_A, RESPONSE_A, { responseText: \"Hi\" }), 400, \"INVALID_RESPONSE_TEXT\");\n    useDatabase(seeded(), { failWhen: (call) => (call.op === \"update\" ? { code: \"23514\", message: \"REVIEW_RESPONSE_STATUS_INVALID\" } : null) });\n    await expectError(await patch(TARGET_A, RESPONSE_A, { status: \"draft\" }), 400, \"INVALID_RESPONSE_STATUS\");\n    useDatabase(seeded(), { failWhen: (call) => (call.op === \"update\" ? { code: \"57014\", message: \"canceling statement\" } : null) });\n    await expectError(await patch(TARGET_A, RESPONSE_A, { status: \"draft\" }), 500, \"REVIEW_RESPONSES_FAILED\");\n  }); // prettier-ignore\n\n  it(\"returns 404 when the response is deleted before the update\", async () => {\n    useDatabase(seeded(), { beforeWrite: () => (db.tables.review_responses = db.tables.review_responses.slice(1)) });\n    await expectError(await patch(TARGET_A, RESPONSE_A, { status: \"draft\" }), 404, \"RESPONSE_NOT_FOUND\");\n  }); // prettier-ignore\n});\n\ndescribe(\"DELETE review responses\", () => {\n  it(\"deletes the response, keeps the review, and returns the deleted id\", async () => {\n    const response = await remove(TARGET_A, RESPONSE_A);\n    expect(response.status).toBe(200);\n    expect(response.headers.get(\"cache-control\")).toBe(\"private, no-store\");\n    expect(await response.json()).toEqual({ success: true, data: { targetId: TARGET_A, responseId: RESPONSE_A } });\n    expect(db.tables.review_responses.map((row) => row.id)).toEqual([RESPONSE_A2, RESPONSE_B]);\n    expect(db.tables.reviews.some((row) => row.id === REVIEW_A)).toBe(true);\n    // A second delete affects zero rows, which is not success.\n    await expectError(await remove(TARGET_A, RESPONSE_A), 404, \"RESPONSE_NOT_FOUND\");\n  }); // prettier-ignore\n\n  it.each([\n    [\"another user's response\", RESPONSE_B],\n    [\"a response of another analysis of the same owner\", RESPONSE_A2],\n    [\"a malformed id\", \"0E000000-0000-4000-8000-0000000000A2\"],\n  ])(\"returns 404 for %s and deletes nothing\", async (_label, responseId) => {\n    await expectError(await remove(TARGET_A, responseId), 404, \"RESPONSE_NOT_FOUND\");\n    expect(db.tables.review_responses).toHaveLength(3);\n  });\n\n  it(\"rejects a cross-site DELETE and needs the owner\", async () => {\n    await expectError(await remove(TARGET_A, RESPONSE_A, { \"sec-fetch-site\": \"cross-site\" }), 403, \"FORBIDDEN\");\n    await expectError(await remove(TARGET_A, RESPONSE_A, { origin: \"https://evil.example\", host: \"localhost\" }), 403, \"FORBIDDEN\");\n    currentUser = USER_B;\n    await expectError(await remove(TARGET_A, RESPONSE_A), 404, \"TARGET_NOT_FOUND\");\n    currentUser = null;\n    expect((await remove(TARGET_A, RESPONSE_A)).status).toBe(401);\n    expect(db.tables.review_responses).toHaveLength(3);\n  }); // prettier-ignore\n\n  it(\"returns a sanitized 500 when the delete fails\", async () => {\n    useDatabase(seeded(), { failWhen: (call) => (call.op === \"delete\" ? { code: \"XX000\", message: \"violates\" } : null) });\n    await expectError(await remove(TARGET_A, RESPONSE_A), 500, \"REVIEW_RESPONSES_FAILED\");\n  }); // prettier-ignore\n});\n"
}
```

### Tool call: `Bash` — 2026-12-02T20:28:43.071Z

```json
{
  "command": "cd \"[REPO]\" && npx jest \"tests/unit/app/api/analysis-targets/\\[targetId\\]/review-responses\" 2>&1 | grep -E \"✕|●|Tests:|Expected|Received|rror\" | head -50",
  "description": "Run the route tests"
}
```

### Tool result — 2026-12-02T20:28:43.377Z

```
File created successfully at: [REPO]/tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts (file state is current in your context — no need to Read it back)
```

### Tool result — 2026-12-02T20:28:59.597Z

```
  ● GET review responses › fails safely when the database returns unstored text
    Expected: 500
    Received: 200
      163 | async function expectError(response: Response, status: number, code: string) {
      167 |   expect(body).toMatchObject({ success: false, error: { code } });
      at expectError (tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:382:11)
Tests:       1 failed, 89 passed, 90 total
```

### Assistant — 2026-12-02T20:29:02.313Z

89 of 90 pass. The one failure is a real gap: the row check accepted stored text that wasn't already normalized. I'll fix the store so a row's text must equal its normalized form.

### Tool call: `Bash` — 2026-12-02T20:29:05.270Z

```json
{
  "command": "cd \"[REPO]\" && F=src/services/review-responses/review-response-store.ts && grep -n \"validateResponseText(value.response_text).ok !== true\" $F && python3 - <<'EOF'\np='src/services/review-responses/review-response-store.ts'\ns=open(p).read()\ns=s.replace(\"\"\"    validateResponseText(value.response_text).ok !== true ||\"\"\",\"\"\"    !isStoredText(value.response_text) ||\"\"\")\ns=s.replace(\"\"\"/**\n * The row as the shared ReviewResponse\"\"\",\"\"\"/** Text exactly as the database stores it: valid and already normalized. */\nfunction isStoredText(text: string) {\n  const result = validateResponseText(text);\n  return result.ok && result.text === text;\n}\n\n/**\n * The row as the shared ReviewResponse\"\"\",1)\nopen(p,'w').write(s)\nEOF\nnpx jest tests/unit/app/api/analysis-targets/\\\\[targetId\\\\]/review-responses tests/unit/services/review-responses 2>&1 | grep -E \"✕|Tests:\"",
  "description": "Require normalized stored text and rerun"
}
```

### Tool result — 2026-12-02T20:29:05.693Z

```
88:    validateResponseText(value.response_text).ok !== true ||
(eval):16: no matches found: tests/unit/app/api/analysis-targets/\[targetId\]/review-responses
```

### Tool call: `Bash` — 2026-12-02T20:29:07.403Z

```json
{
  "command": "cd \"[REPO]\" && npx jest review-responses 2>&1 | grep -E \"✕|Tests:|Suites:\"",
  "description": "Rerun all review-responses tests"
}
```

### Tool result — 2026-12-02T20:29:22.708Z

```
Test Suites: 3 passed, 3 total
Tests:       193 passed, 193 total
```

### Tool call: `Bash` — 2026-12-02T20:29:39.024Z

```json
{
  "command": "cd \"[REPO]\" && git show pr-159:tests/db/review-responses-persistence.test.sql | sed -n 150,260p | grep -n -i \"insert into\\|set local role\\|request.jwt\\|set_config\\|reset role\\|auth.users\\|analysis_targets\\|reviews (\" | head -30",
  "description": "Find Deep's seeding and role-switch idioms"
}
```

### Tool result — 2026-12-02T20:29:39.215Z

```
97:insert into auth.users (id) values (:'owner_a'), (:'owner_b');
98:insert into public.analysis_targets (id, owner_id, name, platform, source_url, google_place_id) values
102:insert into public.reviews (id, analysis_target_id, review_text, rating) values
108:insert into seed
```

### Tool call: `Bash` — 2026-12-02T20:29:41.462Z

```json
{
  "command": "cd \"[REPO]\" && git show pr-159:tests/db/review-responses-persistence.test.sql | sed -n 244,262p; git show pr-159:tests/db/review-responses-persistence.test.sql | grep -n \"role authenticated\\|jwt.claims\\|request.jwt\" | head -5; grep -n \"auth.uid\\|request.jwt\" tests/db/supabase-auth-shim.sql | head",
  "description": "Read seeding lines and auth claim idiom"
}
```

### Tool result — 2026-12-02T20:29:41.641Z

```
-- Fixtures: A1 is collected through the real ingestion lifecycle; A2 and B1 are seeded directly.
-- ---------------------------------------------------------------------------------------------
insert into auth.users (id) values (:'owner_a'), (:'owner_b');
insert into public.analysis_targets (id, owner_id, name, platform, source_url, google_place_id) values
  (:'a1', :'owner_a', 'Response A1', 'google_maps', 'https://www.google.com/maps/place/ResponseA1', 'ChIJResponseA1'),
  (:'a2', :'owner_a', 'Response A2', 'google_maps', 'https://www.google.com/maps/place/ResponseA2', null),
  (:'b1', :'owner_b', 'Response B1', 'google_maps', 'https://www.google.com/maps/place/ResponseB1', null);
insert into public.reviews (id, analysis_target_id, review_text, rating) values
  (:'r_a2', :'a2', 'Second analysis review', 4),
  (:'r_a2_free', :'a2', 'Unanswered second analysis review', 3),
  (:'r_b1', :'b1', 'Other account review', 2);

create temporary table seed (n integer primary key, provider jsonb) on commit drop;
insert into seed
select n, jsonb_build_object('text', 'Seed review ' || n, 'rating', 1 + n % 5,
  'source_review_id', 'g' || lpad(n::text, 3, '0'), 'reviewer_name', 'Reviewer ' || n,
  'review_date', timestamptz '2026-10-01 00:00:00+00' + n * interval '1 hour',
  'review_url', 'https://maps.example.com/review/' || n)
from generate_series(1, 4) n;
270:set role authenticated;
271:set request.jwt.claims to '{"sub":"b6100000-0000-4000-8000-0000000000a1"}';
276:reset request.jwt.claims;
297:set role authenticated;
298:set request.jwt.claims to '{"sub":"b6100000-0000-4000-8000-0000000000a1"}';
3:-- already provides the auth schema, auth.uid(), and these roles.
26:create function auth.uid() returns uuid
29:  select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
33:grant execute on function auth.uid() to anon, authenticated;
```

### Tool call: `Write` — 2026-12-02T20:30:38.720Z

```json
{
  "file_path": "[REPO]/tests/db/review-responses-api.test.sql",
  "content": "-- S3-G-003 database tests: the exact statements the review-response API sends through PostgREST,\n-- run as an authenticated owner against the real S3-G-001 table, trigger and policies. The Jest\n-- route tests use an in-memory fake; this file proves the facts that fake assumes:\n--   * the timestamp text the API returns and puts in cursors (to_json of timestamptz in a UTC\n--     session) keeps every fraction digit and compares equal when sent back as a filter value;\n--   * the two keyset query shapes, continued from their own last rows with small limits, visit every\n--     row exactly once in (created_at, id) order, with tied timestamps, and uuid order is text order;\n--   * the SQLSTATEs the API maps: 23505 duplicate, 23503 review of another analysis or account,\n--     42501 another account's analysis, 23514 text or status (status named in the message);\n--   * a text change returns the stored draft row, the same text keeps the status, and an update or\n--     delete of another analysis's response affects zero rows.\n-- Run with `npm run test:db`. Everything is one transaction and rolls back.\n\n\\set ON_ERROR_STOP on\n\\set QUIET on\n\n\\set owner_a 'b6300000-0000-4000-8000-0000000000a1'\n\\set owner_b 'b6300000-0000-4000-8000-0000000000b1'\n\\set a1 'b6300000-0000-4000-8000-00000000a001'\n\\set a2 'b6300000-0000-4000-8000-00000000a002'\n\\set b1 'b6300000-0000-4000-8000-00000000b001'\n\nbegin;\n\n-- Supabase's database time zone is UTC; PostgREST renders timestamptz with to_json in the session.\nset local timezone = 'UTC';\n\ncreate function pg_temp.expect_state(p_sql text, p_state text, p_label text, p_status_message boolean default null)\nreturns void language plpgsql as $$\ndeclare\n  got_state text;\n  got_message text;\nbegin\n  begin\n    execute p_sql;\n  exception when others then\n    get stacked diagnostics got_state = returned_sqlstate, got_message = message_text;\n    if got_state is distinct from p_state then\n      raise exception '%: expected %, got % (%)', p_label, p_state, got_state, got_message;\n    end if;\n    -- The API tells a status rejection from a text rejection by the word \"status\" in the message.\n    if p_status_message is not null\n      and (pg_catalog.lower(got_message) like '%status%') is distinct from p_status_message then\n      raise exception '%: message % does not match status=%', p_label, got_message, p_status_message;\n    end if;\n    return;\n  end;\n  raise exception '%: statement succeeded but should fail with %', p_label, p_state;\nend\n$$;\n\ninsert into auth.users (id) values (:'owner_a'), (:'owner_b');\ninsert into public.analysis_targets (id, owner_id, name, platform, source_url, google_place_id) values\n  (:'a1', :'owner_a', 'API A1', 'google_maps', 'https://www.google.com/maps/place/ApiA1', null),\n  (:'a2', :'owner_a', 'API A2', 'google_maps', 'https://www.google.com/maps/place/ApiA2', null),\n  (:'b1', :'owner_b', 'API B1', 'google_maps', 'https://www.google.com/maps/place/ApiB1', null);\n\n-- 45 reviews on A1 (40 answered below, 5 free), one on A2, one on B1. Ids are spread across the\n-- uuid space so that id order is not insertion order.\ninsert into public.reviews (id, analysis_target_id, review_text, rating)\nselect pg_catalog.md5('api-review-' || n)::uuid, :'a1', 'API review ' || n, 1 + n % 5\nfrom pg_catalog.generate_series(1, 45) n;\ninsert into public.reviews (id, analysis_target_id, review_text, rating) values\n  ('b6300000-0000-4000-8000-0000000002a2', :'a2', 'Second analysis review', 4),\n  ('b6300000-0000-4000-8000-0000000002b1', :'b1', 'Other account review', 2);\n\n-- Responses with chosen timestamps: runs of up to four equal timestamps, fractions with trailing\n-- zeros, whole seconds and single microseconds. The trigger always stamps clock time, so these\n-- fixture rows bypass it (CHECK constraints still apply); the API's own writes below use it.\nset local session_replication_role = replica;\ninsert into public.review_responses (id, analysis_target_id, review_id, response_text, status, created_at, updated_at)\nselect pg_catalog.md5('api-response-' || n)::uuid, :'a1', pg_catalog.md5('api-review-' || n)::uuid,\n  'Response ' || n, 'draft', ts, ts\nfrom (\n  select n, timestamptz '2026-12-02 10:00:00+00'\n    + (n / 4) * interval '1 second'\n    + (case n / 4 % 3 when 0 then interval '0' when 1 then interval '120 milliseconds' else interval '1 microsecond' end) as ts\n  from pg_catalog.generate_series(1, 40) n\n) seeded;\ninsert into public.review_responses (id, analysis_target_id, review_id, response_text, status, created_at, updated_at) values\n  ('b6300000-0000-4000-8000-0000000003b1', :'b1', 'b6300000-0000-4000-8000-0000000002b1', 'B response', 'draft',\n   timestamptz '2026-12-02 10:00:05+00', timestamptz '2026-12-02 10:00:05+00');\nset local session_replication_role = origin;\n\nset role authenticated;\nselect pg_catalog.set_config('request.jwt.claims', pg_catalog.json_build_object('sub', :'owner_a')::text, true);\n\n-- ---------------------------------------------------------------------------------------------\n-- Timestamp text and keyset order\n-- ---------------------------------------------------------------------------------------------\ndo $$\ndeclare\n  bad integer;\nbegin\n  -- The API's accepted form: UTC, at most six fraction digits, trailing zeros dropped.\n  select pg_catalog.count(*) into bad from public.review_responses r\n  where (pg_catalog.to_json(r.created_at) #>> '{}')\n    !~ '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{1,6})?\\+00:00$';\n  if bad <> 0 then raise exception 'timestamp text: % rows in an unexpected form', bad; end if;\n  if (pg_catalog.to_json(timestamptz '2026-12-02 10:00:01.120000+00') #>> '{}') <> '2026-12-02T10:00:01.12+00:00'\n    or (pg_catalog.to_json(timestamptz '2026-12-02 10:00:01.000001+00') #>> '{}') <> '2026-12-02T10:00:01.000001+00:00'\n    or (pg_catalog.to_json(timestamptz '2026-12-02 10:00:01+00') #>> '{}') <> '2026-12-02T10:00:01+00:00' then\n    raise exception 'timestamp text: fraction formatting changed';\n  end if;\n\n  -- Sent back as an eq filter, the text finds exactly the rows with that timestamp.\n  select pg_catalog.count(*) into bad from public.review_responses r\n  where (select pg_catalog.count(*) from public.review_responses s\n         where s.created_at = (pg_catalog.to_json(r.created_at) #>> '{}')::timestamptz)\n     <> (select pg_catalog.count(*) from public.review_responses s where s.created_at = r.created_at);\n  if bad <> 0 then raise exception 'timestamp round trip: % rows', bad; end if;\n\n  -- The server compares lowercase uuid text; PostgreSQL orders uuid by bytes. They must agree.\n  if (select pg_catalog.array_agg(id order by id) from public.review_responses)\n     is distinct from (select pg_catalog.array_agg(id order by id::text) from public.review_responses) then\n    raise exception 'uuid order differs from text order';\n  end if;\n\n  -- RLS: A sees only A's rows; B's row at a shared timestamp is never part of A's keyset.\n  if (select pg_catalog.count(*) from public.review_responses) <> 40 then\n    raise exception 'A should see exactly A1''s 40 responses';\n  end if;\nend\n$$;\n\n-- Walks the list the way the API does, with at most p_limit rows per query (a short-page\n-- PostgREST cap), and returns the ids in visiting order. Timestamps travel as text, as in cursors.\ncreate function pg_temp.keyset_walk(p_target uuid, p_limit integer)\nreturns uuid[] language plpgsql as $$\ndeclare\n  visited uuid[] := '{}';\n  pos_at text;\n  pos_id uuid;\n  equal_from uuid;\n  batch record;\n  got integer;\nbegin\n  -- Initial query: the target, ordered by (created_at, id).\n  for batch in\n    select r.id, pg_catalog.to_json(r.created_at) #>> '{}' as at from public.review_responses r\n    where r.analysis_target_id = p_target order by r.created_at, r.id limit p_limit\n  loop\n    visited := visited || batch.id; pos_at := batch.at; pos_id := batch.id;\n  end loop;\n  if pos_at is null then return visited; end if;\n\n  loop\n    -- Shape 1: the same timestamp, a greater id, continued from its own last id until empty.\n    equal_from := pos_id;\n    loop\n      got := 0;\n      for batch in\n        select r.id from public.review_responses r\n        where r.analysis_target_id = p_target and r.created_at = pos_at::timestamptz and r.id > equal_from\n        order by r.id limit p_limit\n      loop\n        visited := visited || batch.id; equal_from := batch.id; got := got + 1;\n      end loop;\n      exit when got = 0;\n    end loop;\n    -- Shape 2: a greater timestamp. Only an empty result ends the list.\n    got := 0;\n    for batch in\n      select r.id, pg_catalog.to_json(r.created_at) #>> '{}' as at from public.review_responses r\n      where r.analysis_target_id = p_target and r.created_at > pos_at::timestamptz\n      order by r.created_at, r.id limit p_limit\n    loop\n      visited := visited || batch.id; pos_at := batch.at; pos_id := batch.id; got := got + 1;\n    end loop;\n    exit when got = 0;\n  end loop;\n  return visited;\nend\n$$;\n\ndo $$\ndeclare\n  expected uuid[];\n  lim integer;\nbegin\n  select pg_catalog.array_agg(id order by created_at, id) into expected\n  from public.review_responses where analysis_target_id = 'b6300000-0000-4000-8000-00000000a001';\n  foreach lim in array array[1, 2, 3, 5, 101] loop\n    if pg_temp.keyset_walk('b6300000-0000-4000-8000-00000000a001', lim) is distinct from expected then\n      raise exception 'keyset walk with limit % did not visit every row once in order', lim;\n    end if;\n  end loop;\n  if pg_temp.keyset_walk('b6300000-0000-4000-8000-00000000b001', 3) <> '{}' then\n    raise exception 'A must not see B''s responses through the keyset queries';\n  end if;\nend\n$$;\n\n-- ---------------------------------------------------------------------------------------------\n-- Mutations, as PostgREST runs them for the API\n-- ---------------------------------------------------------------------------------------------\ndo $$\ndeclare\n  free_review constant uuid := pg_catalog.md5('api-review-41')::uuid;\n  created public.review_responses;\n  changed public.review_responses;\n  affected integer;\nbegin\n  -- POST: only the three insertable columns; the stored row comes back as a draft, trimmed.\n  insert into public.review_responses (analysis_target_id, review_id, response_text)\n  values ('b6300000-0000-4000-8000-00000000a001', free_review, E'  Thank you!\\n')\n  returning * into created;\n  if created.status <> 'draft' or created.response_text <> 'Thank you!' or created.created_at <> created.updated_at then\n    raise exception 'create: unexpected stored row';\n  end if;\n\n  -- PATCH status: kept text, new status.\n  update public.review_responses set status = 'ready_to_post'\n  where id = created.id and analysis_target_id = 'b6300000-0000-4000-8000-00000000a001'\n  returning * into changed;\n  if changed.status <> 'ready_to_post' or changed.response_text <> 'Thank you!' then\n    raise exception 'status change: unexpected row';\n  end if;\n\n  -- PATCH the same normalized text: status and updated_at unchanged.\n  created := changed;\n  update public.review_responses set response_text = ' Thank you! '\n  where id = created.id and analysis_target_id = 'b6300000-0000-4000-8000-00000000a001'\n  returning * into changed;\n  if changed.status <> 'ready_to_post' or changed.updated_at <> created.updated_at then\n    raise exception 'same text: status or updated_at changed';\n  end if;\n\n  -- PATCH new text: the returned row is already back to draft.\n  update public.review_responses set response_text = 'Thanks again'\n  where id = created.id and analysis_target_id = 'b6300000-0000-4000-8000-00000000a001'\n  returning * into changed;\n  if changed.status <> 'draft' or changed.response_text <> 'Thanks again' or changed.updated_at <= created.updated_at then\n    raise exception 'text change: expected the draft row';\n  end if;\n\n  -- PATCH / DELETE of a response scoped to another analysis id, or of B's response: zero rows.\n  update public.review_responses set status = 'manually_posted'\n  where id = created.id and analysis_target_id = 'b6300000-0000-4000-8000-00000000a002';\n  get diagnostics affected = row_count;\n  if affected <> 0 then raise exception 'update with the wrong analysis changed a row'; end if;\n  update public.review_responses set status = 'manually_posted'\n  where id = 'b6300000-0000-4000-8000-0000000003b1' and analysis_target_id = 'b6300000-0000-4000-8000-00000000b001';\n  get diagnostics affected = row_count;\n  if affected <> 0 then raise exception 'A updated B''s response'; end if;\n  delete from public.review_responses\n  where id = 'b6300000-0000-4000-8000-0000000003b1' and analysis_target_id = 'b6300000-0000-4000-8000-00000000b001';\n  get diagnostics affected = row_count;\n  if affected <> 0 then raise exception 'A deleted B''s response'; end if;\n\n  -- DELETE: the first delete returns the id, the second affects nothing; the review stays.\n  delete from public.review_responses\n  where id = created.id and analysis_target_id = 'b6300000-0000-4000-8000-00000000a001';\n  get diagnostics affected = row_count;\n  if affected <> 1 then raise exception 'delete: expected one row'; end if;\n  delete from public.review_responses\n  where id = created.id and analysis_target_id = 'b6300000-0000-4000-8000-00000000a001';\n  get diagnostics affected = row_count;\n  if affected <> 0 then raise exception 'second delete: expected zero rows'; end if;\n  if not exists (select 1 from public.reviews where id = free_review) then\n    raise exception 'delete removed the review';\n  end if;\nend\n$$;\n\n-- The SQLSTATEs the API maps to its safe errors.\nselect pg_temp.expect_state(\n  $$insert into public.review_responses (analysis_target_id, review_id, response_text)\n    values ('b6300000-0000-4000-8000-00000000a001', md5('api-review-1')::uuid, 'Second')$$,\n  '23505', 'duplicate response → RESPONSE_EXISTS');\nselect pg_temp.expect_state(\n  $$insert into public.review_responses (analysis_target_id, review_id, response_text)\n    values ('b6300000-0000-4000-8000-00000000a001', 'b6300000-0000-4000-8000-0000000002a2', 'Hi')$$,\n  '23503', 'review of another analysis → REVIEW_NOT_FOUND');\nselect pg_temp.expect_state(\n  $$insert into public.review_responses (analysis_target_id, review_id, response_text)\n    values ('b6300000-0000-4000-8000-00000000a001', 'b6300000-0000-4000-8000-0000000002b1', 'Hi')$$,\n  '23503', 'review of another account → REVIEW_NOT_FOUND');\nselect pg_temp.expect_state(\n  $$insert into public.review_responses (analysis_target_id, review_id, response_text)\n    values ('b6300000-0000-4000-8000-00000000b001', 'b6300000-0000-4000-8000-0000000002b1', 'Hi')$$,\n  '42501', 'another account''s analysis → TARGET_NOT_FOUND');\nselect pg_temp.expect_state(\n  $$update public.review_responses set response_text = E' ​ '\n    where id = md5('api-response-1')::uuid$$,\n  '23514', 'invalid text → INVALID_RESPONSE_TEXT', false);\nselect pg_temp.expect_state(\n  $$update public.review_responses set status = 'none' where id = md5('api-response-1')::uuid$$,\n  '23514', 'invalid status → INVALID_RESPONSE_STATUS', true);\nselect pg_temp.expect_state(\n  $$update public.review_responses set response_text = 'Changed', status = 'posted'\n    where id = md5('api-response-1')::uuid$$,\n  '23514', 'combined text and invalid status → INVALID_RESPONSE_STATUS', true);\n\nreset role;\nrollback;\n\n\\echo 'review-responses-api.test.sql: all checks passed'\n"
}
```

### Tool result — 2026-12-02T20:30:38.814Z

```
File created successfully at: [REPO]/tests/db/review-responses-api.test.sql (file state is current in your context — no need to Read it back)
```

### Assistant — 2026-12-02T20:30:41.444Z

Now I'll run the whole DB suite on local PG17, which includes Deep's migration and his tests.

### Tool call: `Bash` — 2026-12-02T20:30:43.700Z

```json
{
  "command": "cd \"[REPO]\" && P=/opt/homebrew/opt/postgresql@17/bin; SP=[SCRATCHPAD]; $P/pg_ctl -D $SP/pg17 -l $SP/pg17.log -o \"-p 5433 -k '' -c listen_addresses=127.0.0.1\" start -w >/dev/null && PATH=$P:$PATH PGHOST=127.0.0.1 PGPORT=5433 PGUSER=postgres bash tests/db/run.sh 2>&1 | grep -v \"^Applying\" | tail -25",
  "description": "Start PG17 and run full DB test suite",
  "timeout": 600000
}
```

### Tool result — 2026-12-02T20:30:49.675Z

```
ok - User B cannot update or delete User A's reviews, and they are unchanged
ok - a review cannot be moved onto another user's target
ok - a request without a user id sees no reviews
ok - anonymous requests are denied
ok - text, rating, review_url and source_metadata constraints are enforced
ok - the target must exist, and deleting a target deletes its reviews
Running tests/db/save-analysis-as.test.sql
Running two-session ingestion start-limit regression
ok - concurrent distinct-target starts serialize at the owner budget
Running concurrent paid Q&A reservation regression
Paid Q&A quota concurrency: 30 allowed, 10 denied.
Running two-session duplicate review regression
ok - concurrent refreshes of one target never store a review twice, including id adoption
Running pre-existing duplicate review migration regression
ok - the migration merges pre-existing duplicates into the oldest row and re-points references
Running two-session re-ingestion refresh regression
ok - concurrent refreshes of one target serialize to a single active run
Running two-session refresh promotion regression
ok - a refresh is promoted atomically: readers see the old or the accumulated dataset, never a mix
Running two-session Save As consistency regression
ok - Save As waits for an in-flight refresh and copies one consistent state
Running two-session Q&A history clear regression
ok - an answer to a question asked before a concurrent clear is not saved
ok - a clear or save racing an analysis delete waits and reports the analysis unavailable
All database tests passed.
```

### Tool call: `Bash` — 2026-12-02T20:30:51.760Z

```json
{
  "command": "cd \"[REPO]\" && P=/opt/homebrew/opt/postgresql@17/bin; PATH=$P:$PATH PGHOST=127.0.0.1 PGPORT=5433 PGUSER=postgres bash tests/db/run.sh 2>&1 | grep -A2 \"review-responses\"",
  "description": "Confirm the new DB test ran and passed",
  "timeout": 600000
}
```

### Tool result — 2026-12-02T20:30:57.115Z

```
Running tests/db/review-responses-api.test.sql
                    set_config                    
--------------------------------------------------
--
review-responses-api.test.sql: all checks passed
Running tests/db/review-responses-persistence.test.sql
ok - review_responses has RLS, least-privilege column grants, a same-target cascade key and an invoker trigger
ok - drafts persist and read back; status-only updates work; text changes reset to draft; same-text saves are no-ops
```

### Tool call: `Bash` — 2026-12-02T20:31:08.281Z

```json
{
  "command": "cd \"[REPO]\" && sed -i '' \"s|^select pg_catalog.set_config('request.jwt.claims', pg_catalog.json_build_object('sub', :'owner_a')::text, true);|select pg_catalog.set_config('request.jwt.claims', pg_catalog.json_build_object('sub', :'owner_a')::text, true) as claims \\\\\\\\gset|\" tests/db/review-responses-api.test.sql && grep -n \"as claims\" tests/db/review-responses-api.test.sql\nS=src/services/review-responses/review-response-store.ts; cp $S /tmp/store.bak 2>/dev/null || cp $S \"$TMPDIR/store.bak\"\n# Mutation 1: a short equal-branch result ends the branch.\npython3 - <<'EOF'\np='src/services/review-responses/review-response-store.ts'\ns=open(p).read()\ns=s.replace(\"      if (batch.length === 0) break;\\n      equalFrom\",\"      if (batch.length < limit) break;\\n      equalFrom\",1)\nopen(p,'w').write(s)\nEOF\nnpx jest review-responses/route 2>&1 | grep -E \"Tests:\"; git diff --stat $S; git checkout -- $S 2>/dev/null || cp \"$TMPDIR/store.bak\" $S\n# Mutation 2: short greater-branch result ends the list.\npython3 - <<'EOF'\np='src/services/review-responses/review-response-store.ts'\ns=open(p).read()\ns=s.replace(\"    if (batch.length === 0) exhausted = true;\\n    else last = batch.at(-1)!;\\n  }\\n\\n  return\",\"    if (batch.length < limit) exhausted = true;\\n    if (batch.length) last = batch.at(-1)!;\\n  }\\n\\n  return\",1)\nopen(p,'w').write(s)\nEOF\nnpx jest review-responses/route 2>&1 | grep -E \"Tests:\"; cp \"$TMPDIR/store.bak\" $S\n# Mutation 3: cursor from the last gathered row.\npython3 - <<'EOF'\np='src/services/review-responses/review-response-store.ts'\ns=open(p).read()\ns=s.replace(\"const lastEmitted = responses.at(-1);\",\"const lastEmitted = gathered.at(-1);\",1)\nopen(p,'w').write(s)\nEOF\nnpx jest review-responses/route 2>&1 | grep -E \"Tests:\"; cp \"$TMPDIR/store.bak\" $S; git status --short src/services",
  "description": "Fix psql output and run three mutation checks",
  "timeout": 300000
}
```

### Tool result — 2026-12-02T20:31:22.123Z

```
86:select pg_catalog.set_config('request.jwt.claims', pg_catalog.json_build_object('sub', :'owner_a')::text, true) as claims \gset
Tests:       3 failed, 87 passed, 90 total
cp: [TMPDIR]//store.bak: No such file or directory
Tests:       5 failed, 85 passed, 90 total
cp: [TMPDIR]//store.bak: No such file or directory
Tests:       10 failed, 80 passed, 90 total
cp: [TMPDIR]//store.bak: No such file or directory
?? src/services/review-responses/
[This command modified 2 files you've previously read: src/services/review-responses/review-response-store.ts, tests/db/review-responses-api.test.sql. Call Read before editing.]
```

### Tool call: `Bash` — 2026-12-02T20:31:26.814Z

```json
{
  "command": "cd \"[REPO]\" && S=src/services/review-responses/review-response-store.ts; grep -c \"isStoredText\" /tmp/store.bak && cp /tmp/store.bak $S && rm /tmp/store.bak && grep -nE \"batch.length < limit|gathered.at\\(-1\\);|batch.length === 0\\) (break|exhausted)|const lastEmitted\" $S && npx jest review-responses 2>&1 | grep -E \"Tests:\"",
  "description": "Restore store from backup and verify clean"
}
```

### Tool result — 2026-12-02T20:31:40.146Z

```
2
179:    if (batch.length === 0) exhausted = true;
200:      if (batch.length === 0) break;
217:    if (batch.length === 0) exhausted = true;
239:    const lastEmitted = responses.at(-1);
Tests:       193 passed, 193 total
```

### Assistant — 2026-12-02T20:31:42.428Z

The original is back and all 193 pass. Mutation 1 was a fair test (3 failures), but 2 and 3 ran on top of earlier mutations, so I'll rerun those two on their own.

### Tool call: `Bash` — 2026-12-02T20:31:46.634Z

```json
{
  "command": "cd \"[REPO]\" && S=src/services/review-responses/review-response-store.ts; B=[SCRATCHPAD]/store.bak; cp $S $B\npython3 - <<'EOF'\np='src/services/review-responses/review-response-store.ts'\ns=open(p).read()\nold=\"    if (batch.length === 0) exhausted = true;\\n    else last = batch.at(-1)!;\\n  }\\n\\n  return\"\nassert old in s\ns=s.replace(old,\"    if (batch.length < limit) exhausted = true;\\n    if (batch.length) last = batch.at(-1)!;\\n  }\\n\\n  return\",1)\nopen(p,'w').write(s)\nEOF\necho -n \"m2 short greater page ends list: \"; npx jest review-responses/route 2>&1 | grep -E \"Tests:\"; cp $B $S\npython3 - <<'EOF'\np='src/services/review-responses/review-response-store.ts'\ns=open(p).read()\nold=\"const lastEmitted = responses.at(-1);\"\nassert old in s\ns=s.replace(old,\"const lastEmitted = gathered.at(-1);\",1)\nopen(p,'w').write(s)\nEOF\necho -n \"m3 cursor from last fetched: \"; npx jest review-responses/route 2>&1 | grep -E \"Tests:\"; cp $B $S; cmp $S $B && echo restored",
  "description": "Rerun mutations 2 and 3 in isolation",
  "timeout": 300000
}
```

### Tool result — 2026-12-02T20:32:02.131Z

```
m2 short greater page ends list: Tests:       4 failed, 86 passed, 90 total
m3 cursor from last fetched: Tests:       9 failed, 81 passed, 90 total
restored
```

### Assistant — 2026-12-02T20:32:04.082Z

Each mutation fails tests on its own (3, 4 and 9 failures), and the file is back to its original. Now the full repository checks.

### Tool call: `Bash` — 2026-12-02T20:32:05.858Z

```json
{
  "command": "cd \"[REPO]\" && npx prettier --write src/services/review-responses \"src/app/api/analysis-targets/[targetId]/review-responses\" tests/unit/services/review-responses \"tests/unit/app/api/analysis-targets/[targetId]/review-responses\" >/dev/null; npm run format:check 2>&1 | tail -3; npm run lint 2>&1 | tail -5; npm run typecheck 2>&1 | tail -3; npm run check:migrations 2>&1 | tail -2",
  "description": "Format, lint, typecheck, migration check",
  "timeout": 300000
}
```

### Tool result — 2026-12-02T20:32:19.912Z

```
Checking formatting...
All matched files use Prettier code style!

> reviewlens-ai@0.1.0 lint
> eslint .

  Type '{ "sec-fetch-site": string; origin?: undefined; }' is not assignable to type 'Record<string, string>'.
    Property 'origin' is incompatible with index signature.
      Type 'undefined' is not assignable to type 'string'.

Migration filenames and timestamp versions are valid and unique.
[This command modified 2 files you've previously read: tests/unit/app/api/analysis-targets/[targetId]/review-responses/fake-response-database.ts, tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts. Call Read before editing.]
```

### Tool call: `Bash` — 2026-12-02T20:32:21.409Z

```json
{
  "command": "cd \"[REPO]\" && npm run typecheck 2>&1 | grep \"error TS\"",
  "description": "List all type errors"
}
```

### Tool result — 2026-12-02T20:32:25.272Z

```
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts(493,97): error TS2345: Argument of type '{ "sec-fetch-site": string; origin?: undefined; } | { origin: string; "sec-fetch-site"?: undefined; }' is not assignable to parameter of type 'Record<string, string> | undefined'.
```

### Tool call: `Bash` — 2026-12-02T20:32:28.347Z

```json
{
  "command": "cd \"[REPO]\" && F=\"tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts\" && grep -n 'for (const headers of \\[{ \"sec-fetch-site\": \"cross-site\" }, { origin: \"https://evil.example\" }\\])' \"$F\" && sed -i '' 's|for (const headers of \\[{ \"sec-fetch-site\": \"cross-site\" }, { origin: \"https://evil.example\" }\\])|for (const headers of [{ \"sec-fetch-site\": \"cross-site\" }, { origin: \"https://evil.example\" }] as Record<string, string>[])|' \"$F\" && npx prettier --write \"$F\" >/dev/null && npm run typecheck 2>&1 | grep -c \"error TS\"; npm run lint 2>&1 | grep -E \"error|warning\" | head",
  "description": "Fix header typing, recheck types and lint"
}
```

### Tool result — 2026-12-02T20:32:37.827Z

```
492:    for (const headers of [{ "sec-fetch-site": "cross-site" }, { origin: "https://evil.example" }]) {
0
[This command modified 1 file you've previously read: tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts. Call Read before editing.]
```

### Assistant — 2026-12-02T20:32:40.845Z

Types and lint are clean. My trailing `// prettier-ignore` comments have no effect (Prettier only honors them before a node), so I'll check whether any were left behind.

### Tool call: `Bash` — 2026-12-02T20:32:41.843Z

```json
{
  "command": "cd \"[REPO]\" && grep -rn \"prettier-ignore\" src/services/review-responses tests/unit/services/review-responses \"tests/unit/app/api/analysis-targets/[targetId]/review-responses\" | head -30",
  "description": "Find prettier-ignore comments"
}
```

### Tool result — 2026-12-02T20:32:42.000Z

```
src/services/review-responses/response-text.ts:20:] as const; // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:94:  ); // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:102:]; // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:202:} // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:342:  }); // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:347:  }); // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:354:  }); // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:362:    }, reviews); // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:390:    } // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:421:  }); // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:427:  ); // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:444:  }); // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:454:  }); // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:459:  }); // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:478:  }); // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:496:  }); // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:518:  }); // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:524:  }); // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:537:  }); // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:543:  }); // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:561:  }); // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:598:  }); // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:602:  }); // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:615:  }); // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:644:  }); // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:653:  }); // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:660:  }); // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:671:  }); // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:680:  }); // prettier-ignore
tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts:685:  }); // prettier-ignore
```

### Tool call: `Bash` — 2026-12-02T20:32:45.851Z

```json
{
  "command": "cd \"[REPO]\" && for f in src/services/review-responses/response-text.ts \"tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts\" tests/unit/services/review-responses/*.ts; do sed -i '' -E 's| // prettier-ignore$||' \"$f\"; done; npx prettier --write src/services/review-responses tests/unit/services/review-responses \"tests/unit/app/api/analysis-targets/[targetId]/review-responses\" >/dev/null; grep -rc \"prettier-ignore\" src/services/review-responses tests/unit/services/review-responses \"tests/unit/app/api/analysis-targets/[targetId]/review-responses\" | grep -v \":0\"; npm run lint 2>&1 | grep -E \" error | warning \" | head; npm run typecheck 2>&1 | grep -c \"error TS\"; npx jest review-responses 2>&1 | grep Tests:",
  "description": "Remove no-op comments, reformat, recheck",
  "timeout": 300000
}
```

### Tool result — 2026-12-02T20:33:09.362Z

```
0
Tests:       193 passed, 193 total
[This command modified 4 files you've previously read: src/services/review-responses/response-text.ts, tests/unit/services/review-responses/response-cursor.test.ts, tests/unit/services/review-responses/response-text.test.ts, tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts. Call Read before editing.]
```

### Assistant — 2026-12-02T20:33:11.448Z

Clean, and 193 still pass. Now the full Jest suite with changed-line coverage, and the production build.

### Tool call: `Bash` — 2026-12-02T20:33:12.798Z

```json
{
  "command": "cd \"[REPO]\" && npm run coverage:changed 2>&1 | grep -E \"Tests:|Suites:|changed|Changed|review-responses|%|FAIL\" | tail -25",
  "description": "Run full Jest with changed-line coverage",
  "timeout": 600000
}
```

### Tool call: `Bash` — 2026-12-02T20:33:13.801Z

```json
{
  "command": "cd \"[REPO]\" && npm run build 2>&1 | grep -E \"review-responses|rror|✓ Compiled|Failed\" | head",
  "description": "Run production build",
  "timeout": 600000
}
```

### Tool result — 2026-12-02T20:35:47.934Z

```
> reviewlens-ai@0.1.0 coverage:changed
> jest --coverage --runInBand --coverageReporters=json --coverageReporters=text-summary && npm run coverage:changed:check --
Statements   : 97.1% ( 14826/15268 )
Branches     : 94.82% ( 3700/3902 )
Functions    : 96.77% ( 540/558 )
Lines        : 97.1% ( 14826/15268 )
Test Suites: 149 passed, 149 total
Tests:       2965 passed, 2965 total
> reviewlens-ai@0.1.0 coverage:changed:check
> node --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/coverage/check-changed-coverage.ts
Changed-code coverage (S2-001) vs origin/main (merge-base 14d84a04f156)
Policy: at least 80% of coverable changed lines; 90% within src/services/qa/**; no changed file may have 0% changed-line coverage.
File                                                                            Covered/Changed  Line %   Uncovered changed lines
src/app/api/analysis-targets/[targetId]/review-responses/[responseId]/route.ts            77/77  100.00%  -
src/app/api/analysis-targets/[targetId]/review-responses/response-errors.ts               52/52  100.00%  -
src/app/api/analysis-targets/[targetId]/review-responses/route.ts                         85/85  100.00%  -
src/services/review-responses/response-cursor.ts                                        107/107  100.00%  -
src/services/review-responses/response-request.ts                                       118/118  100.00%  -
src/services/review-responses/response-text.ts                                          110/110  100.00%  -
src/services/review-responses/review-response-store.ts                                  353/353  100.00%  -
Overall changed-line coverage: 100.00% (902/902); required 80%.
Changed branch outcomes covered (informational, not gated): 272/285.
PASS: changed-code coverage requirements are met.
```

### Tool result — 2026-12-02T20:35:56.455Z

```
✓ Compiled successfully in 2.2s
├ ƒ /api/analysis-targets/[targetId]/review-responses
├ ƒ /api/analysis-targets/[targetId]/review-responses/[responseId]
```

### Tool call: `Bash` — 2026-12-02T20:36:01.046Z

```json
{
  "command": "cd \"[REPO]\" && grep -n \"questions\\|export\" src/app/api/README.md | head -10; ls docs | grep -i \"s3-0\\|s3-g\" ",
  "description": "Check API README rows and doc naming"
}
```

### Tool result — 2026-12-02T20:36:01.292Z

```
24:| GET    | `/api/analysis-targets/[targetId]/reviews/export`    | Downloads the complete persisted review dataset for an owned target as CSV.                               | S3-017         |
25:| GET    | `/api/analysis-targets/[targetId]/export`            | Downloads the owned analysis as Markdown (see `docs/s3-018-markdown-export.md`).                          | S3-018         |
31:| POST   | `/api/analysis-targets/[targetId]/questions`         | Answers a question from the owned target's reviews and saves the exchange to its Q&A history.             | S2-011, S3-006 |
32:| GET    | `/api/analysis-targets/[targetId]/questions`         | Lists the owned target's saved Q&A history, oldest first (see `docs/s3-006-persist-qa-history.md`).       | S3-006         |
33:| DELETE | `/api/analysis-targets/[targetId]/questions`         | Clears only the owned target's Q&A history (see `docs/s3-008-clear-qa-history.md`).                       | S3-008         |
73:`GET .../reviews/export` authenticates and checks target ownership, then uses the authorized review
78:streams a partial export. The CSV contains rating, review text, source date, reviewer name, source
82:formatting characters. The apostrophe is added to exported cell text only; this export-time mitigation does not modify persisted values and does not
114:Reviews cannot be updated or deleted: these routes export no `PUT`, `PATCH`, or `DELETE` (Next
pr-s3-007.md
s3-001-name-and-save-analysis.md
s3-002-rename-saved-analysis.md
s3-003-save-as.md
s3-005-delete-owned-analysis.md
s3-006-persist-qa-history.md
s3-007-restore-qa-history.md
s3-008-clear-qa-history.md
s3-009-reingest-existing-analysis.md
s3-010-promote-refresh-current-dataset.md
s3-011-duplicate-reviews.md
s3-012-preserve-known-good-data.md
s3-013-supporting-evidence.md
s3-014-supporting-reviews.md
s3-015-review-browser.md
s3-016-review-filters.md
s3-017-csv-export.md
s3-018-markdown-export.md
s3-019-export-names.md
s3-g-001-response-persistence.md
```

### Tool call: `Bash` — 2026-12-02T20:36:06.814Z

```json
{
  "command": "cd \"[REPO]\" && python3 - <<'EOF'\np='src/app/api/README.md'\ns=open(p).read()\nanchor=[l for l in s.split('\\n') if l.startswith('| DELETE | `/api/analysis-targets/[targetId]/questions`')][0]\nw=len('`/api/analysis-targets/[targetId]/questions`         ')\ndesc_w=len('Clears only the owned target\\'s Q&A history (see `docs/s3-008-clear-qa-history.md`).                       ')\nrows=[\n (\"GET\",\"`/api/analysis-targets/[targetId]/review-responses`\",\"Lists the owned target's review responses, 100 per page with a cursor (`docs/s3-g-003-response-api.md`).\"),\n (\"POST\",\"`/api/analysis-targets/[targetId]/review-responses`\",\"Creates the draft response for one review of the owned target; 409 if it already has one.\"),\n (\"PATCH\",\"`.../review-responses/[responseId]`\",\"Changes exactly the text (back to draft) or the status of one response of the owned target.\"),\n (\"DELETE\",\"`.../review-responses/[responseId]`\",\"Deletes one response of the owned target; the review is kept.\"),\n]\nnew='\\n'.join(f\"| {m:<6} | {path:<52} | {d:<105} | S3-G-003       |\" for m,path,d in rows)\ns=s.replace(anchor, anchor+'\\n'+new,1)\nopen(p,'w').write(s)\nEOF\nnpx prettier --write src/app/api/README.md >/dev/null && sed -n 28,40p src/app/api/README.md",
  "description": "Add review-response rows to API README"
}
```

### Tool result — 2026-12-02T20:36:07.494Z

```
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
```

### Assistant — 2026-12-02T20:36:08.913Z

Now the story doc. Its readers are Neel (the client), Melissa (integration) and Shawn (security review), so it leads with exact request/response examples and the error table.

### Tool call: `Write` — 2026-12-02T20:36:48.418Z

````json
{
  "file_path": "[REPO]/docs/s3-g-003-response-api.md",
  "content": "# S3-G-003: Review response lifecycle API\n\n**Story:** #154 · **Contract:** [`docs/s3-feature-g-business-response-manager.md`](s3-feature-g-business-response-manager.md) (S3-G-000) · **Table:** S3-G-001 (#159, `20261202000000_create_review_responses.sql`)\n\nAn owner can list, create, edit, change the status of, and delete their responses to saved reviews.\nNo migration is added here, and no provider, OpenAI or posting call is made. Responses use no\ningestion or Q&A quota (G-BR-012).\n\n| Method | Path                                                              | Success                                                   |\n| ------ | ----------------------------------------------------------------- | --------------------------------------------------------- |\n| GET    | `/api/analysis-targets/[targetId]/review-responses[?cursor=...]`  | `200 {targetId, responses, nextCursor}`                   |\n| POST   | `/api/analysis-targets/[targetId]/review-responses`               | `201 {targetId, response}` (always `draft`)               |\n| PATCH  | `/api/analysis-targets/[targetId]/review-responses/[responseId]`  | `200 {targetId, response}` (the stored row)               |\n| DELETE | `/api/analysis-targets/[targetId]/review-responses/[responseId]`  | `200 {targetId, responseId}`                              |\n\nEvery body is wrapped as `{\"success\":true,\"data\":...}` or `{\"success\":false,\"error\":{code,message[,fieldErrors]}}`\nand sent with `Cache-Control: private, no-store`.\n\n## Examples (for S3-G-004 and S3-G-005)\n\n```http\nGET /api/analysis-targets/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/review-responses\n\n200\n{\"success\":true,\"data\":{\"targetId\":\"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa\",\"responses\":[\n  {\"id\":\"0e000000-0000-4000-8000-0000000000a1\",\"analysisTargetId\":\"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa\",\n   \"reviewId\":\"0a000000-0000-4000-8000-000000000001\",\"responseText\":\"Thank you!\",\"status\":\"ready_to_post\",\n   \"createdAt\":\"2026-12-02T10:00:00.000001+00:00\",\"updatedAt\":\"2026-12-02T10:05:00.12+00:00\"}\n ],\"nextCursor\":null}}\n```\n\n`nextCursor` is `null` on the last page. Otherwise send it back unchanged as `?cursor=` for the next\npage. Timestamps are the database's own text: the fraction has one to six digits with trailing\nzeros dropped, or none at all, and always ends in `+00:00`. Compare them without `Date`.\n\n```http\nPOST /api/analysis-targets/{targetId}/review-responses\nContent-Type: application/json\n\n{\"reviewId\":\"0a000000-0000-4000-8000-000000000002\",\"responseText\":\"  Thanks for visiting!\\n\"}\n\n201\n{\"success\":true,\"data\":{\"targetId\":\"{targetId}\",\"response\":{\"id\":\"…\",\"analysisTargetId\":\"{targetId}\",\n \"reviewId\":\"0a000000-0000-4000-8000-000000000002\",\"responseText\":\"Thanks for visiting!\",\"status\":\"draft\",\n \"createdAt\":\"…\",\"updatedAt\":\"…\"}}}\n```\n\n```http\nPATCH /api/analysis-targets/{targetId}/review-responses/{responseId}\nContent-Type: application/json\n\n{\"status\":\"manually_posted\"}      → 200, same text, new status\n{\"responseText\":\"New wording\"}    → 200, \"status\":\"draft\" (a normalized text change resets it)\n{\"responseText\":\" New wording \"}  → 200, status unchanged (same normalized text)\n```\n\n```http\nDELETE /api/analysis-targets/{targetId}/review-responses/{responseId}\n\n200 {\"success\":true,\"data\":{\"targetId\":\"{targetId}\",\"responseId\":\"{responseId}\"}}\n```\n\n## Errors\n\n| Status | `error.code`              | When                                                                                       | S3-G-004 client code      |\n| ------ | ------------------------- | ------------------------------------------------------------------------------------------ | ------------------------- |\n| 401    | `AUTH_REQUIRED`           | No session (existing auth response; `503 AUTH_UNAVAILABLE` if auth is down)                 | `AUTHENTICATION_REQUIRED` |\n| 403    | `FORBIDDEN`               | A cross-site browser request (POST, PATCH or DELETE)                                        | `UNEXPECTED_ERROR`        |\n| 404    | `TARGET_NOT_FOUND`        | Missing, foreign or malformed analysis id                                                   | `TARGET_NOT_FOUND`        |\n| 404    | `REVIEW_NOT_FOUND`        | POST: missing, foreign, malformed, or another analysis's review                             | `REVIEW_NOT_FOUND`        |\n| 404    | `RESPONSE_NOT_FOUND`      | PATCH/DELETE: missing, foreign, malformed, or another analysis's response; a second delete  | `RESPONSE_NOT_FOUND`      |\n| 409    | `RESPONSE_EXISTS`         | POST for a review that already has a response (never an upsert)                             | `RESPONSE_EXISTS`         |\n| 400    | `INVALID_CURSOR`          | Any cursor defect, a repeated `cursor` parameter, or another analysis's cursor              | `INVALID_CURSOR`          |\n| 400    | `INVALID_REQUEST`         | Not `application/json`, over 64 KiB, invalid UTF-8 or JSON, wrong shape, unknown keys       | `VALIDATION_ERROR`        |\n| 400    | `INVALID_RESPONSE_TEXT`   | Text fails G-BR-005; `fieldErrors.responseText`                                             | `VALIDATION_ERROR`        |\n| 400    | `INVALID_RESPONSE_STATUS` | Status not `draft`, `ready_to_post` or `manually_posted`; `fieldErrors.status`              | `VALIDATION_ERROR`        |\n| 500    | `REVIEW_RESPONSES_FAILED` | Any other failure, including a failed page query (no partial list)                          | `UNEXPECTED_ERROR`        |\n\nMessages are fixed text. They never include SQL, ids, response text or cursor contents. The logs\nrecord only the operation and an error category.\n\n## Order of checks\n\nEvery route checks, in order:\n\n1. The session (`requireApiUser`).\n2. Mutations only: the browser origin (`browserOriginAllowed`, as for S3-008's DELETE).\n3. Target ownership (`getOwnedTargetOrThrow`), using the session-scoped client. Until this passes,\n   no response or review is read, and no body or cursor is looked at.\n4. Then, depending on the route:\n   - **GET:** the cursor.\n   - **PATCH and DELETE:** the response id format.\n   - **POST and PATCH:** the content type, then the body (streamed and counted against 64 KiB, then\n     decoded as strict UTF-8 and parsed as JSON), then the strict shape, then the text or status\n     rules.\n   - **POST:** the review, looked up by id and target, selecting only `id`.\n5. The write.\n\nOnce ownership is proven, the routes use the database's own spelling of the target id. A malformed\nresponse or review id never reaches the database.\n\n## Text rules (G-BR-005)\n\n`src/services/review-responses/response-text.ts` applies the contract's five ordered steps:\n\n1. The value is a string.\n2. Before trimming, it has no unpaired surrogate, NUL, other disallowed control, or U+007F–U+009F\n   character.\n3. Only the shared whitespace set is trimmed.\n4. The result is 1–4,000 code points, counted with `Array.from`.\n5. It is not only whitespace and format invisibles.\n\nThe trim uses an explicit list. A test checks every Unicode code point against both the contract's\nlist and `String.prototype.trim()`.\n\n**Parity with S3-G-001:** `tests/unit/services/review-responses/response-text.test.ts` contains Deep's\n31 accepted and 27 rejected `text_vectors`, in the same order and with the same expected results.\nIt adds 8 server-only rejections: non-strings, NUL, and unpaired or reversed surrogates.\n\n## List pagination\n\n`listReviewResponsePage` in `src/services/review-responses/review-response-store.ts` implements the\ncontract's keyset rules:\n\n- **Query shapes.** The first page orders the target's rows by `(created_at, id)`. From a position,\n  the route uses two structured queries:\n  - the same `created_at` with a greater `id`, ordered by `id`;\n  - a greater `created_at`, ordered by `created_at, id`.\n\n  Every query starts with `.eq(\"analysis_target_id\", target)` and asks for at most 101 rows. No\n  offsets, `.or()`, RPC or service role are used.\n- **Short pages never end a branch.** The equal-timestamp branch continues from its own last id\n  until a query returns nothing. A non-empty result from the greater-timestamp branch moves the\n  position to its last row, and both shapes continue from there. Only an empty greater-timestamp\n  result ends the list.\n- **Rows are checked as they arrive.** Each row must have the right target, a valid status, stored\n  (already normalized) text and a UTC timestamp. Rows must arrive in strictly increasing order and\n  belong to the branch that returned them. Otherwise the page fails with a 500 instead of guessing.\n  The ordering check also guarantees the loop ends.\n- **Size limits.** A page emits at most 100 rows, and its complete `{\"success\":true,\"data\":...}`\n  serialization is at most 2 MiB, measured in UTF-8 bytes. Under the text rules, 100 rows of the\n  heaviest text (4,000 code points of 4-byte or escaped characters) come to about 1.6 MB, so the byte\n  limit is a safety net. It is tested with a lower limit, and one byte less drops a row. A page that\n  could not emit even one row fails instead of returning an empty page that never advances.\n- **Cursors.** `nextCursor` names the last emitted row. It is the canonical base64url of\n  `{\"v\":1,\"targetId\",\"createdAt\",\"id\"}`, at most 512 characters, and must match a strict re-encoding\n  (`response-cursor.ts`).\n\n## Tests\n\n- **Unit, `tests/unit/services/review-responses/`:**\n  - text vectors, plus whitespace parity over all 1,112,064 code points;\n  - cursor round trips and 30 rejected cursor forms, including leap days, leap seconds, offsets,\n    padding, reordered and duplicate keys, and `1.0`.\n- **Routes, `tests/unit/app/api/analysis-targets/[targetId]/review-responses/route.test.ts`** (90\n  tests). The real auth guard, ownership check, validation and store run against an in-memory fake\n  with S3-G-001's observable rules. They cover:\n  - 1,234 responses with tied timestamps over 13 pages, with the session and ownership checked on\n    every page;\n  - database caps of 1, 3, 7 and 50 rows per query;\n  - deletion of an earlier row, and of the row at the cursor, between pages;\n  - malformed, repeated, other-analysis and other-user cursors;\n  - a failure on a later query;\n  - bad rows and out-of-order rows from the database;\n  - a measured 2 MiB page;\n  - every 400, 403, 404, 409 and 500 case in the table above, with assertions that nothing is read\n    before the ownership check;\n  - races (review or analysis deleted before the insert, response deleted before the update);\n  - logs that never contain text, ids or SQL.\n\n  Mutation checks: each test run below had one change to the store. Every change made tests fail,\n  and the file was restored afterwards.\n\n  | Change to the store                                     | Tests that failed |\n  | ------------------------------------------------------- | ----------------- |\n  | A short equal-timestamp result ends that branch         | 3                 |\n  | A short greater-timestamp result ends the list          | 4                 |\n  | `nextCursor` names the last fetched row, not the last emitted row | 9       |\n- **Database, `tests/db/review-responses-api.test.sql`.** This runs the exact statements PostgREST\n  sends for these routes, as an authenticated owner, against Deep's migration. It proves:\n  - `to_json(timestamptz)` text in a UTC session matches the accepted form and round-trips as an\n    equality filter;\n  - uuid order equals text order;\n  - the two query shapes visit every row once, in order, with limits of 1, 2, 3, 5 and 101;\n  - the SQLSTATEs the routes map: `23505`, `23503` (another analysis's or another account's\n    review), `42501`, and `23514`, with \"status\" in the message only for status errors;\n  - the text-change reset and same-text no-op, through the returned row;\n  - zero-row updates and deletes of another analysis's or another account's response.\n\nThe whole database suite passed on PostgreSQL 17 (the version used in production) on top of\n#159. The full Jest suite, changed-line coverage (100%, 902/902), lint, typecheck, format, the\nmigration check and the build all passed.\n\n**Limitations:**\n\n- No authenticated Playwright test was added. There is no UI until S3-G-004 and S3-G-005, and\n  Melissa owns the end-to-end flow.\n- The route tests use a fake client. The database file covers the database behavior that fake\n  assumes, but nothing here sends a request through a real PostgREST instance.\n\n## Merge and deploy\n\nThis branch is stacked on #159 (S3-G-001). Per the contract, it merges only after #159 and Shawn's\nsecurity verification (#161). It adds no migration, so it can deploy once `20261202000000` is\napplied.\n"
}
````

### Tool result — 2026-12-02T20:36:48.468Z

```
File created successfully at: [REPO]/docs/s3-g-003-response-api.md (file state is current in your context — no need to Read it back)
```

### Tool call: `Bash` — 2026-12-02T20:36:52.561Z

```json
{
  "command": "cd \"[REPO]\" && npx prettier --write docs/s3-g-003-response-api.md >/dev/null && npm run format:check 2>&1 | tail -1; /opt/homebrew/opt/postgresql@17/bin/pg_ctl -D [SCRATCHPAD]/pg17 stop >/dev/null && echo pg-stopped; git status --short",
  "description": "Format doc, final format check, stop PG17"
}
```

### Tool result — 2026-12-02T20:36:57.072Z

```
All matched files use Prettier code style!
pg-stopped
 M src/app/api/README.md
?? docs/s3-g-003-response-api.md
?? src/app/api/analysis-targets/[targetId]/review-responses/
?? src/services/review-responses/
?? tests/db/review-responses-api.test.sql
?? tests/unit/app/api/analysis-targets/[targetId]/review-responses/
?? tests/unit/services/review-responses/
[This command modified 1 file you've previously read: docs/s3-g-003-response-api.md. Call Read before editing.]
```

### Tool call: `Bash` — 2026-12-02T20:37:00.724Z

```json
{
  "command": "cd [CLAUDE_PROJECT_DIR]/memory && python3 - <<'EOF'\np='sprint-3-assignments.md'\ns=open(p).read()\ns=s.replace(\"Sprint 3 also requires a team-designed product feature\",\"Feature G (Business Response Manager, contract docs/s3-feature-g-business-response-manager.md): Aryan owns S3-G-003 response API (#154), branch feature/S3-G-003-response-api stacked on Deep's G-001 #159 (2026-12-02: built, uncommitted); merges only after #159 and Shawn's G-002 #161; reviewers Neel + Shawn. Aryan also reviews Neel's G-004 #160 (client for this API).\\n\\nSprint 3 also requires a team-designed product feature\",1)\nopen(p,'w').write(s)\nEOF\ngrep -c \"S3-G-003\" sprint-3-assignments.md",
  "description": "Record S3-G-003 progress in memory"
}
```

### Tool result — 2026-12-02T20:37:00.920Z

```
1
Shell cwd was reset to [REPO]
```

### Assistant — 2026-12-02T20:37:10.220Z

I've built S3-G-003 and every check passes; nothing is committed yet. The branch `feature/S3-G-003-response-api` sits on top of Deep's #159, which adds the `review_responses` table, since my code needs that table to run.

**What it does**
- The list route returns at most 100 responses per page, and a cursor picks up where the last page ended. It still lists everything when the database hands back short pages, when timestamps are tied, or when a row is deleted between page requests. If any query fails, the whole page fails instead of returning part of the list.
- Creating a response always makes a draft. A second response for the same review gets 409 and the first one is left alone.
- Editing takes either new text or a new status, never both. Changing the text sends the response back to draft; the database decides that, and the API returns the saved row.
- Deleting removes only the response, and deleting it a second time gets 404.
- Every request checks the session, rejects cross-site requests for changes, and confirms you own the analysis before looking at the body, the cursor, or any response or review.

**Checks**
- The full Jest suite passed (2,965 tests), with 100% coverage of the new and changed lines.
- Lint, typecheck, formatting, the migration check and the production build all passed.
- The full database suite passed on PostgreSQL 17 with Deep's migration applied.
- I broke the paging code on purpose three ways (stopping early on a short page in two places, and building the cursor from the wrong row). The tests caught each one, and the code is restored.
- The text-validation tests use Deep's exact 58 test cases from his SQL test, so his database rules and my server checks are tested against the same list. That comparison is something the shared contract requires before either PR merges.

**What's missing**
- There's no browser end-to-end test, because there's no UI until Neel's and Melissa's stories land. Melissa owns that flow.
- The route tests run against an in-memory stand-in for Supabase. A separate database test runs the same queries against the real table, but no test sends a request through Supabase's actual API layer (PostgREST).

**Merge order:** the contract says this can only merge after Deep's #159 and Shawn's security tests (#161). It adds no migration of its own.

I also wrote `docs/s3-g-003-response-api.md` with exact request and response examples and an error table. It's the handoff for Neel's client and Melissa's integration.

One thing to tell Neel: a cross-site request gets 403 `FORBIDDEN`. His client turns that into `UNEXPECTED_ERROR`, which is fine because a real browser on the app never hits it.

Should I commit, write the transcript, and open a draft PR with Neel and Shawn as reviewers?

