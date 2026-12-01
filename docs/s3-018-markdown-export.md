# S3-018 — Export the Analysis to Markdown

**Story:** [#124](https://github.com/aum-2004/CS490_Review_Lens_AI_Fantastic_Six/issues/124) S3-018 |
**Rules:** S3-BR-026, S3-BR-028, S3-BR-030 | **Related:** S3-017 CSV export, S3-019 export names

## Outcome

From an analysis workspace, **Export analysis as Markdown** (next to **Export reviews as CSV**)
downloads a readable Markdown file of the saved analysis. It reads well as plain text and in any
Markdown viewer.

## What the file contains

| Section            | Content                                                                                                                                       |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Title              | The analysis name and when it was exported (UTC).                                                                                             |
| Source             | Platform, source URL, Google place ID (once resolved) and when the analysis was created.                                                      |
| Ingestion summary  | The latest collection: status, start and finish times, reviews saved and skipped, the business name reported by the source, or why it failed. |
| Current dataset    | Number of saved reviews, average rating and review date range, with the same definition of "current dataset" as the workspace (S3-010).       |
| Q&A history        | Every saved exchange, oldest first: the question, the outcome, when it was asked and the answer. Empty history says so.                       |
| Supporting reviews | For answered questions, the cited reviews numbered [1], [2]... as in the Q&A panel: rating, date and text.                                    |

The format follows the Q&A history panel (S3-007): the same outcome labels, the same numbered
citations in place of review IDs, and the same note that supporting reviews are not the whole
dataset. A cited review that is no longer saved shows as "Review not available".

The file does not include reviewer names, review URLs, source metadata, review IDs or job IDs. The
full review dataset is the CSV export (S3-017).

Two limits a reader of the file should know:

- **Not anonymized.** Leaving out the structured reviewer fields does not remove personal
  information written inside review text, questions or answers (for example a name or phone number
  in a review). The file is as private as the analysis; share it accordingly.
- **Not proof of what the AI said.** The history is what ReviewLens saved for this analysis. The
  owner can call the history RPC (`record_review_qa_exchange`, S3-006) directly, so a saved exchange
  is not independently verified as a model response. Its citations are still checked to be reviews
  of this analysis.

## Security and ownership (S3-BR-026, S3-BR-030)

- `GET /api/analysis-targets/[targetId]/export` requires a session and checks ownership before
  reading anything else. Another user's, missing and malformed analyses all get the same `404`.
- Every read uses the session Supabase client, so RLS checks ownership again. Reviews and history
  are read by the target's ID, and cited reviews are only matched against that target's reviews.
- Everything from users, reviews and the model is escaped, so a name, question, answer or review
  cannot become a heading, list, link, image, table, code block or HTML through Markdown syntax.
  Control and bidirectional formatting characters are removed. The source URL and place ID are code
  spans.
- Escaping does not stop **autolinks**: GitHub's
  [autolinks extension](https://github.github.com/gfm/#autolinks-extension-) and markdown-it with
  linkify (VS Code and many editors) link `http(s)://` URLs, `www.` addresses, e-mail addresses and
  `mailto:`/`xmpp:` with no Markdown syntax at all. So, in untrusted text, URLs with a scheme,
  `mailto:`, `xmpp:`, `//host`, `www.` addresses, bare domains, e-mail and IPv4 addresses are
  written as code spans, which these viewers never link.

### Markdown viewer compatibility

| Viewer                                          | Covered by                                                                                         |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| markdown-it with linkify and raw HTML (VS Code) | `analysis-to-markdown-renderers.test.ts`: no links, images, HTML or attributes from untrusted text |
| GFM autolinks (GitHub) via marked               | Same test                                                                                          |
| micromark with GFM                              | Checked by hand on 2026-12-01 with the same sample: no links, no HTML                              |
| Plain text editors                              | Readable as is; escapes are backslashes, links are in backticks                                    |

Each renderer test first renders the same hostile text unescaped and expects links, so it cannot
pass with a renderer that never links. Limits: detection is a heuristic, so text such as
`great.Food` is also shown as code (harmless). A viewer with its own link rules (for example one
that links any word with a known top-level domain written without a dot, or custom schemes) could
still make something clickable; the file never contains HTML or Markdown link syntax from untrusted
text, so such a link would be the viewer's own autolink.

- The response is `private, no-store` with `nosniff`, and the route only reads: export changes no
  data.

## Errors

The button is a plain download link, like the CSV export, so a failure shows the JSON error below
in the browser. A friendlier in-workspace message for both exports is a follow-up (suggested in
review), to be done the same way for S3-017 and S3-018.

| Case                                                     | Response                                           |
| -------------------------------------------------------- | -------------------------------------------------- |
| Success (including no reviews or no history)             | `200` Markdown attachment                          |
| Not signed in                                            | `401`                                              |
| Missing, malformed or another user's analysis            | `404 TARGET_NOT_FOUND`                             |
| The target, ingestion, reviews or history cannot be read | `500 ANALYSIS_EXPORT_FAILED`, never a partial file |

## File name (S3-019)

The attachment uses the persisted analysis name, for example
`blue-bottle-mint-plaza-analysis.md`. The shared generator also handles CSV names, Unicode, unsafe
characters, length limits, and empty-name fallback; see `docs/s3-019-export-names.md`. Renaming the
analysis changes the next download filename. The document continues to include its export time,
source details, and ingestion metadata.

## Tests

| Test                                                              | What it proves                                                                                                                                                                                                                                                                                                           |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `tests/unit/lib/exports/analysis-to-markdown-renderers.test.ts`   | markdown-it (linkify, HTML) and marked (GFM) render the export with no links, images, HTML or event attributes from untrusted text; each first links the unescaped text.                                                                                                                                                 |
| `tests/unit/lib/exports/analysis-to-markdown.test.ts`             | Full document layout; empty states; failed ingestion; outcome labels; citation numbering and missing reviews; no foreign evidence; escaping; URLs, domains, e-mail and IP addresses as code; line breaks.                                                                                                                |
| `tests/unit/app/api/analysis-targets/target-child-routes.test.ts` | Headers and content for the owner; no other user's data; read-only; 404s; cross-user denial before child reads; no partial file on any read failure; 401; 1,500 reviews over two pages give the full count, average, date range and evidence; after an S3-008 clear the export has no history but keeps everything else. |
| `tests/e2e/auth/markdown-export.spec.ts`                          | Signed-in download from the workspace: file name, source, ingestion, saved history, and nothing from the user's other analysis; after switching analyses and after Back, the link, file name and content are always the active analysis's.                                                                               |

No database migration.
