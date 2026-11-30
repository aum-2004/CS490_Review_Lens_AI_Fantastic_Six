import type { Review } from "@/services/reviews/review-service";

const HEADERS = [
  "Rating",
  "Review Text",
  "Review Date",
  "Reviewer Name",
  "Source Review ID",
  "Review URL",
] as const;

// Spreadsheet applications may evaluate a cell even when it is quoted as CSV. Prefix ASCII and
// full-width formula markers with an apostrophe after ignoring whitespace, controls, and formats.
const FORMULA_PREFIX = /^[\p{White_Space}\p{Cc}\p{Cf}\uFEFF]*(?:=|\+|-|@|＝|＋|－|＠)/u;
const CONTROL_PREFIX = /^[\p{Cc}]/u;

function csvCell(value: string | number | null | undefined): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (FORMULA_PREFIX.test(text) || CONTROL_PREFIX.test(text)) {
    text = `'${text}`;
  }
  return `"${text.replaceAll('"', '""')}"`;
}

/** Serializes the complete persisted dataset as UTF-8 CSV without modifying any review values. */
export function reviewsToCsv(reviews: readonly Review[]): string {
  const rows = [
    HEADERS,
    ...reviews.map((review) => [
      review.rating,
      review.text,
      review.reviewDate,
      review.reviewerName,
      review.sourceReviewId,
      review.reviewUrl,
    ]),
  ];

  return `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
