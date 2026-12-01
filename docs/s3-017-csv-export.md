# S3-017 Active Review Dataset CSV Export

An authenticated user can export the complete persisted review dataset for the active
`AnalysisTarget` from its workspace. The “Export reviews as CSV” link requests
`GET /api/analysis-targets/[targetId]/reviews/export`; the endpoint resolves the active target from
the URL and the verified session.

The export includes only canonical `Review` fields that are useful in a spreadsheet:

| CSV column       | Review field     |
| ---------------- | ---------------- |
| Rating           | `rating`         |
| Review Text      | `text`           |
| Review Date      | `reviewDate`     |
| Reviewer Name    | `reviewerName`   |
| Source Review ID | `sourceReviewId` |
| Review URL       | `reviewUrl`      |

Missing optional values are empty cells. Every cell is quoted, embedded quotes are doubled, records
use CRLF separators, and a UTF-8 BOM is included for spreadsheet compatibility. Text cells with
leading spreadsheet formula markers (including markers preceded by whitespace or control
characters) receive an apostrophe prefix. Detection covers the ASCII formula markers `=`, `+`, `-`,
and `@`, their full-width Unicode variants `＝`, `＋`, `－`, and `＠`, and markers following leading
whitespace, tabs, control characters, or invisible Unicode formatting characters. The apostrophe is
added to exported cell text only; this export-time mitigation does not change persisted review values.
It is not a guarantee of universal spreadsheet
safety: spreadsheet programs and locales differ in how they interpret CSV, and some applications
may alter escaping when CSV files are saved and reopened.

The Route Handler requires a verified API user and checks ownership before reading child data. It
then calls the existing authorized review service and the session-scoped `ReviewStore`; database
row-level security remains enabled. The store's stable paginated read includes datasets beyond the
default 1,000-row Data API limit. The route waits for the complete read before creating the response.
If any page fails, it returns the standard private JSON error response instead of a partial CSV.
Successful responses are attachments with `private, no-store` caching.

Export is read-only: it does not update reviews, ingestion attempts, Q&A history, or the active
dataset. It exports the full persisted dataset for the selected target and does not use Review
Browser filter state. This keeps the export independent from S3-016's client-side filter controls.
S3-015's persisted review list and the review store pagination remain the source of the dataset.

Coverage includes CSV quoting, Unicode, multiline text, blank optional fields, formula injection,
authenticated ownership and cross-user denial, an export above 1,000 reviews, a failed later page,
and an authenticated browser download that excludes another target's reviews.

## File name (S3-019)

The attachment uses the persisted analysis name, for example
`blue-bottle-mint-plaza-reviews.csv`. The shared generator also handles Markdown names, Unicode,
unsafe characters, length limits, and empty-name fallback; see `docs/s3-019-export-names.md`.
Renaming the analysis changes the next download filename without changing review data.
