import { buildCitationView } from "@/lib/qa/citations";
import { currentDatasetDefinition, reviewCountLabel } from "@/lib/reviews/current-dataset";
import { formatReviewText } from "@/lib/reviews/format-review-text";
import type { AnalysisTarget } from "@/services/analysis-targets/analysis-target-repository";
import { ingestionErrorMessage, type IngestionSummary } from "@/services/ingestion/ingestion-state";
import type { QaHistoryExchange } from "@/services/qa/qa-history";
import type { Review } from "@/services/reviews/review-service";

/**
 * S3-018: a human-readable Markdown copy of one saved analysis (S3-BR-028).
 *
 * The caller passes only data it has already read for one analysis owned by the session user
 * (S3-BR-026, S3-BR-030). Every value that comes from a user, a review or the model is escaped,
 * so it reads as plain text in any Markdown viewer: it cannot become a heading, link, image, HTML
 * or table, and URLs, e-mail addresses and domains are code spans, never clickable links. Citation
 * labels such as [1] are the only brackets left unescaped.
 */
export interface AnalysisExport {
  target: AnalysisTarget;
  ingestion: IngestionSummary;
  /** Every saved review of the target (the current dataset). */
  reviews: readonly Review[];
  /** Saved Q&A history, oldest first. */
  exchanges: readonly QaHistoryExchange[];
  exportedAt: Date;
}

/** S3-019 owns export names; this keeps the same pattern as the CSV export until then. */
export function analysisMarkdownFilename(targetId: string): string {
  return `analysis-target-${targetId}-analysis.md`;
}

const PLATFORM_LABELS: Record<string, string> = { google_maps: "Google Maps" };

const INGESTION_LABELS: Record<IngestionSummary["state"], string> = {
  not_ingested: "Not collected yet",
  processing: "In progress",
  succeeded: "Succeeded",
  failed: "Failed",
};

const OUTCOME_LABELS: Record<QaHistoryExchange["outcome"], string> = {
  answered: "ReviewLens response",
  insufficient_evidence: "Insufficient review evidence",
  out_of_scope: "Outside the active reviews",
};

// Control characters other than tab and newline, and Unicode format characters (including bidi
// overrides), are removed so the file shows what the text says.
const INVISIBLE = /[\p{Cc}\p{Cf}]/gu;

function cleanText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(INVISIBLE, (char) => (char === "\n" || char === "\t" ? char : ""));
}

/** Escapes characters that Markdown or embedded HTML could interpret, anywhere in a line. */
function escapeInline(text: string): string {
  return text.replace(/[\\`*_{}[\]<>|~]/g, "\\$&").replace(/&(?=#?[0-9a-z]+;)/gi, "\\&");
}

// Text that Markdown viewers may turn into a clickable link without any Markdown syntax: GitHub
// (GFM autolinks) and markdown-it with linkify (VS Code, many editors) link URLs with a scheme,
// www. addresses, bare domains, e-mail addresses and IP addresses. Escaping does not stop this, so
// such text is written as a code span, which no viewer links. It is a heuristic: a word such as
// "great.Food" is also shown as code, which is harmless.
const LINK_LIKE = new RegExp(
  [
    // A URI with a scheme (https://, ftp://, ...), mailto: or xmpp:, or a protocol-relative //host.
    String.raw`(?:[a-z][a-z0-9+.-]*:\/\/|(?:mailto|xmpp):|(?<![^\s(])\/\/)[^\s<>]+`,
    // An e-mail address.
    String.raw`[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+`,
    // A www. address or a bare domain, with an optional port and path.
    String.raw`(?<![\p{L}\p{N}@.-])(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+\p{L}{2,}(?![\p{L}\p{N}])(?::\d+)?(?:\/[^\s<>]*)?`,
    // An IPv4 address.
    String.raw`(?<![\p{N}.])(?:\d{1,3}\.){3}\d{1,3}(?![\p{N}.]?\p{N})`,
  ].join("|"),
  "giu",
);
// Sentence punctuation after a link-like value stays outside the code span.
const TRAILING_PUNCTUATION = /[.,;:!?'")\]}]+$/u;

/** Escapes text, writing link-like values as code spans so no viewer makes them clickable. */
function escapeText(text: string): string {
  let result = "";
  let rest = 0;
  for (const match of text.matchAll(LINK_LIKE)) {
    const value = match[0].replace(TRAILING_PUNCTUATION, "");
    if (!value || match.index < rest) continue;
    result += escapeInline(text.slice(rest, match.index)) + code(value);
    rest = match.index + value.length;
  }
  return result + escapeInline(text.slice(rest));
}

/** Escapes one line, including markers that only matter at its start (headings, lists, quotes). */
function escapeLine(line: string): string {
  const escaped = escapeText(line.replace(/^[ \t]+/, ""));
  return escaped.replace(/^(#|=|\+|-|(\d{1,9})([.)]))/, (marker, _all, digits, delimiter) =>
    digits ? `${digits}\\${delimiter}` : `\\${marker}`,
  );
}

/** A single line of untrusted text, for headings and list items. */
function inline(text: string): string {
  return escapeLine(cleanText(text).replace(/\s+/g, " ").trim());
}

/** Untrusted multi-line text as a blockquote. Line breaks are kept (two trailing spaces). */
function quote(text: string, restoreCitationLabels = 0): string {
  const lines = cleanText(text).trim().split("\n");
  return lines
    .map((line) => {
      let escaped = escapeLine(line);
      if (restoreCitationLabels > 0) escaped = restoreLabels(escaped, restoreCitationLabels);
      return escaped ? `> ${escaped}` : ">";
    })
    .join("  \n");
}

/**
 * Turns escaped citation labels (\[1\]) back into [1] when n is a real citation. A label followed
 * by ( [ or : stays escaped, so it can never become a link or a link definition.
 */
function restoreLabels(line: string, citationCount: number): string {
  return line.replace(/\\\[(\d{1,3})\\\](?![([:])/g, (label, digits: string) => {
    const number = Number(digits);
    return number >= 1 && number <= citationCount ? `[${digits}]` : label;
  });
}

/** Literal text such as a URL or an ID, in a code span long enough to contain any backticks. */
function code(text: string): string {
  const value = cleanText(text).replace(/\s+/g, " ").trim();
  const longestRun = Math.max(0, ...(value.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longestRun + 1);
  const pad = value.startsWith("`") || value.endsWith("`") ? " " : "";
  return `${fence}${pad}${value}${pad}${fence}`;
}

/** UTC, minute precision, for example 2026-11-30 14:05 UTC. */
function formatTimestamp(value: string | Date | null): string | null {
  if (value === null) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function formatDay(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

function sourceSection({ target }: AnalysisExport): string[] {
  const lines = [
    "## Source",
    "",
    `- **Platform:** ${PLATFORM_LABELS[target.platform] ?? inline(target.platform)}`,
    `- **Source URL:** ${code(target.sourceUrl)}`,
  ];
  if (target.googlePlaceId) lines.push(`- **Google place ID:** ${code(target.googlePlaceId)}`);
  lines.push(`- **Analysis created:** ${formatTimestamp(target.createdAt) ?? "Unknown"}`);
  return lines;
}

function ingestionSection({ target, ingestion, reviews }: AnalysisExport): string[] {
  const lines = ["## Ingestion summary", ""];
  lines.push(`- **Latest collection:** ${INGESTION_LABELS[ingestion.state]}`);
  if (ingestion.state !== "not_ingested") {
    const started = formatTimestamp(ingestion.startedAt);
    const finished = formatTimestamp(ingestion.finishedAt);
    if (started) lines.push(`- **Started:** ${started}`);
    if (finished) lines.push(`- **Finished:** ${finished}`);
  }
  if (ingestion.state === "succeeded") {
    lines.push(`- **Reviews saved in that collection:** ${ingestion.savedCount}`);
    lines.push(`- **Reviews skipped in that collection:** ${ingestion.skippedCount}`);
  }
  if (ingestion.providerBusinessName) {
    lines.push(
      `- **Business name reported by the source:** ${inline(ingestion.providerBusinessName)}`,
    );
  }
  if (ingestion.state === "failed") {
    lines.push(`- **Reason:** ${inline(ingestionErrorMessage(ingestion.errorCode))}`);
  }

  lines.push("", "### Current dataset", "");
  if (reviews.length === 0) {
    lines.push("No reviews are saved for this analysis.");
    return lines;
  }
  const average = reviews.reduce((sum, review) => sum + review.rating, 0) / reviews.length;
  const days = reviews
    .map((review) => formatDay(review.reviewDate))
    .filter((day): day is string => day !== null)
    .sort();
  lines.push(`- **Saved reviews:** ${reviewCountLabel(reviews.length)}`);
  lines.push(`- **Average rating:** ${average.toFixed(1)} out of 5`);
  if (days.length > 0) {
    lines.push(
      `- **Review dates:** ${days[0] === days.at(-1) ? days[0] : `${days[0]} to ${days.at(-1)}`}`,
    );
  }
  lines.push("", inline(currentDatasetDefinition(target.name)));
  return lines;
}

function exchangeLines(
  exchange: QaHistoryExchange,
  index: number,
  { target, reviews }: AnalysisExport,
): string[] {
  const view = buildCitationView(target.id, exchange.answer, exchange.citedReviewIds, reviews);
  const lines = [
    `### ${index + 1}. ${inline(exchange.question)}`,
    "",
    `*${OUTCOME_LABELS[exchange.outcome]}* · ${formatTimestamp(exchange.createdAt) ?? "Unknown time"}`,
    "",
    quote(view.text, view.citations.length),
  ];
  if (exchange.outcome !== "answered" || view.citations.length === 0) return lines;

  lines.push(
    "",
    "#### Supporting reviews",
    "",
    "These reviews were cited in this answer. They are not the complete saved review dataset.",
  );
  for (const { label, review } of view.citations) {
    lines.push("");
    if (!review) {
      lines.push(
        `**${label}** Review not available: it is no longer in this analysis's saved reviews.`,
      );
      continue;
    }
    const day = formatDay(review.reviewDate);
    lines.push(`**${label}** ${review.rating} out of 5${day ? ` · ${day}` : ""}`, "");
    lines.push(quote(formatReviewText(review.text)));
  }
  return lines;
}

function historySection(analysis: AnalysisExport): string[] {
  const lines = ["## Q&A history", ""];
  if (analysis.exchanges.length === 0) {
    lines.push("No Q&A history is saved for this analysis.");
    return lines;
  }
  lines.push(
    `${analysis.exchanges.length} saved ${analysis.exchanges.length === 1 ? "exchange" : "exchanges"}, oldest first.`,
  );
  analysis.exchanges.forEach((exchange, index) => {
    lines.push("", ...exchangeLines(exchange, index, analysis));
  });
  return lines;
}

/** The complete Markdown document, ending with a newline. */
export function analysisToMarkdown(analysis: AnalysisExport): string {
  const sections = [
    [
      `# ${inline(analysis.target.name)}`,
      "",
      `Exported from ReviewLens AI on ${formatTimestamp(analysis.exportedAt)}.`,
    ],
    sourceSection(analysis),
    ingestionSection(analysis),
    historySection(analysis),
  ];
  return `${sections.map((section) => section.join("\n")).join("\n\n")}\n`;
}
