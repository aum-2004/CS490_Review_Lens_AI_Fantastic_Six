# S3-019 — Use Meaningful Export Names and Metadata

**Issue:** [#125](https://github.com/aum-2004/CS490_Review_Lens_AI_Fantastic_Six/issues/125)  
**Rule:** S3-BR-029  
**Related:** [S3-017 CSV export](./s3-017-csv-export.md), [S3-018 Markdown export](./s3-018-markdown-export.md)

## Implementation

Both authenticated export routes use `src/lib/exports/export-filenames.ts`. The generator takes the
persisted `AnalysisTarget.name`, target ID, and one of two closed export types. `reviews-csv` adds
`-reviews.csv`; `analysis-markdown` adds `-analysis.md`. For example, **Blue Bottle Mint Plaza**
produces `blue-bottle-mint-plaza-reviews.csv` and `blue-bottle-mint-plaza-analysis.md`. The route
loads the owned target on every request, so a successful rename changes subsequent download names.
The persisted name and reviews are never rewritten by export.

## Sanitization and fallback

- Normalize with Unicode NFKD, remove combining marks, then lowercase. This maps common accented
  Latin characters (for example, `café` to `cafe`). Other scripts are not transliterated; characters
  that do not decompose to ASCII letters or digits become separators. A name containing no usable
  ASCII letters or digits uses `analysis-target-<safe-target-id>` as its stem.
- Replace whitespace, punctuation, separators, controls, and all other non-ASCII filename characters
  with hyphens; collapse repeated hyphens and trim the edges. This allowlist prevents path traversal,
  path separators, CRLF/header injection, and platform-unsafe filename characters.
- Analysis names cannot supply a suffix or extension. Those come from the closed export type. The
  generator also prefixes a reserved Windows basename, limits the complete filename to 180
  characters, and truncates only the stem so the export suffix and extension remain intact.
- The fallback target ID is independently reduced to lowercase ASCII letters, digits, and hyphens.
  If even that is empty, the stable token `unknown` is used.

## Metadata decision

CSV keeps the S3-017 canonical six columns, exact header row, UTF-8 BOM, quoted cells, CRLF records,
and spreadsheet formula protections (including full-width formula markers). Analysis metadata is
not added as CSV columns because that would change the established spreadsheet contract. The
filename communicates the analysis name; source and collection metadata remain in the Markdown
document, whose export timestamp, source section, and ingestion summary are preserved as defined by
S3-018. No review filters are applied to either export.

## Security and compatibility

Authentication, ownership checks, session-scoped Supabase reads, RLS, cross-user isolation,
complete paginated review reads, and all-or-nothing response behavior are unchanged. CSV formula
neutralization and Markdown escaping/rendering safeguards remain in their serializers. Names only
influence a sanitized attachment filename and do not select or authorize a target. No schema,
database migration, or dependency change is needed.

## Tests

The filename unit tests cover expected names, case and whitespace, punctuation, accented and
non-Latin Unicode, Windows-reserved stems, empty/unusable names, long names, traversal input, and
CRLF/header injection attempts. Route tests verify both attachment names, fallback names, and names
after a rename while retaining existing authentication, ownership, pagination, injection, and
all-or-nothing assertions. Authenticated Playwright coverage checks CSV and Markdown names across
analysis switching and after renaming.

Local test and validation evidence is recorded with the S3-019 implementation transcript.
