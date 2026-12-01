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

## Security and ownership (S3-BR-026, S3-BR-030)

- `GET /api/analysis-targets/[targetId]/export` requires a session and checks ownership before
  reading anything else. Another user's, missing and malformed analyses all get the same `404`.
- Every read uses the session Supabase client, so RLS checks ownership again. Reviews and history
  are read by the target's ID, and cited reviews are only matched against that target's reviews.
- Everything from users, reviews and the model is escaped. A name, question, answer or review cannot
  become a heading, list, link, image, table, code block or HTML in the file. Control and
  bidirectional formatting characters are removed. The source URL and place ID are code spans.
- Plain URLs are a separate risk: GitHub and markdown-it with linkify (VS Code and many editors) turn
  `https://...`, `www.` addresses, e-mail addresses and some bare domains into links without any
  Markdown syntax, and escaping does not stop that. So URLs with a scheme, `mailto:`, `//host`,
  `www.` addresses, bare domains, e-mail and IPv4 addresses in untrusted text are written as code
  spans, which no viewer links. A hostile sample rendered with markdown-it (linkify, HTML on), marked
  (GFM) and micromark (GFM autolinks) produced no links and no HTML. Detection is a heuristic: text
  such as `great.Food` is also shown as code, which is harmless; a viewer with unusual link rules
  could still link something else.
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

The file is named `analysis-target-<id>-analysis.md`, the same pattern as the CSV export. S3-019
(Bansi) owns export names and metadata; the name comes from one function,
`analysisMarkdownFilename` in `src/lib/exports/analysis-to-markdown.ts`, so S3-019 can change both
exports together. The file already includes the export time and source details.

## Tests

| Test                                                              | What it proves                                                                                                                                                                                                                                |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/unit/lib/exports/analysis-to-markdown.test.ts`             | Full document layout; empty states; failed ingestion; outcome labels; citation numbering and missing reviews; no foreign evidence; escaping; URLs, domains, e-mail and IP addresses as code; line breaks.                                     |
| `tests/unit/app/api/analysis-targets/target-child-routes.test.ts` | Headers and content for the owner; no other user's data; read-only; 404s; cross-user denial before child reads; no partial file on any read failure; 401; 1,500 reviews over two pages give the full count, average, date range and evidence. |
| `tests/e2e/auth/markdown-export.spec.ts`                          | Signed-in download from the workspace: file name, source, ingestion, saved history, and nothing from the user's other analysis; after switching analyses and after Back, the link, file name and content are always the active analysis's.    |

No database migration.
