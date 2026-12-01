import {
  type AnalysisExport,
  analysisMarkdownFilename,
  analysisToMarkdown,
} from "@/lib/exports/analysis-to-markdown";
import { NO_INGESTION } from "@/services/ingestion/ingestion-state";
import type { QaHistoryExchange } from "@/services/qa/qa-history";
import type { Review } from "@/services/reviews/review-service";

const TARGET_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_TARGET_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const REVIEW_1 = "11111111-1111-4111-8111-111111111111";
const REVIEW_2 = "22222222-2222-4222-8222-222222222222";
const FOREIGN_REVIEW = "33333333-3333-4333-8333-333333333333";

function review(id: string, overrides: Partial<Review> = {}): Review {
  return {
    id,
    analysisTargetId: TARGET_ID,
    text: "Good bread.",
    rating: 4,
    sourceReviewId: null,
    reviewerName: "Private Reviewer",
    reviewDate: "2026-11-02T03:04:05Z",
    reviewUrl: "https://reviews.example/private",
    sourceMetadata: { secret: "metadata" },
    createdAt: "2026-11-03T00:00:00Z",
    ...overrides,
  };
}

function exchange(overrides: Partial<QaHistoryExchange> = {}): QaHistoryExchange {
  return {
    id: "e0000000-0000-4000-8000-000000000001",
    question: "How is the bread?",
    outcome: "answered",
    answer: `People like the bread [${REVIEW_1}].`,
    citedReviewIds: [REVIEW_1],
    createdAt: "2026-11-28T10:00:00Z",
    ...overrides,
  };
}

function analysis(overrides: Partial<AnalysisExport> = {}): AnalysisExport {
  return {
    target: {
      id: TARGET_ID,
      ownerId: "owner",
      name: "Blue Bottle Mint Plaza",
      platform: "google_maps",
      sourceUrl: "https://www.google.com/maps/place/Blue+Bottle",
      googlePlaceId: "ChIJ_place",
      createdAt: "2026-11-01T09:30:00Z",
    },
    ingestion: {
      state: "succeeded",
      startedAt: "2026-11-01T10:00:00Z",
      finishedAt: "2026-11-01T10:02:00Z",
      savedCount: 2,
      skippedCount: 1,
      errorCode: null,
      identityBasis: "expected_place_id",
      providerBusinessName: "Blue Bottle Coffee",
    },
    reviews: [
      review(REVIEW_1),
      review(REVIEW_2, { rating: 5, text: "Great coffee.", reviewDate: "2026-11-20T00:00:00Z" }),
    ],
    exchanges: [exchange()],
    exportedAt: new Date("2026-11-30T14:05:30Z"),
    ...overrides,
  };
}

describe("analysisToMarkdown", () => {
  it("renders the analysis name, source, ingestion summary, Q&A history and evidence", () => {
    expect(analysisToMarkdown(analysis())).toBe(
      [
        "# Blue Bottle Mint Plaza",
        "",
        "Exported from ReviewLens AI on 2026-11-30 14:05 UTC.",
        "",
        "## Source",
        "",
        "- **Platform:** Google Maps",
        "- **Source URL:** `https://www.google.com/maps/place/Blue+Bottle`",
        "- **Google place ID:** `ChIJ_place`",
        "- **Analysis created:** 2026-11-01 09:30 UTC",
        "",
        "## Ingestion summary",
        "",
        "- **Latest collection:** Succeeded",
        "- **Started:** 2026-11-01 10:00 UTC",
        "- **Finished:** 2026-11-01 10:02 UTC",
        "- **Reviews saved in that collection:** 2",
        "- **Reviews skipped in that collection:** 1",
        "- **Business name reported by the source:** Blue Bottle Coffee",
        "",
        "### Current dataset",
        "",
        "- **Saved reviews:** 2 reviews",
        "- **Average rating:** 4.5 out of 5",
        "- **Review dates:** 2026-11-02 to 2026-11-20",
        "",
        "It is the deduplicated union of every review collected for Blue Bottle Mint Plaza so far.",
        "",
        "## Q&A history",
        "",
        "1 saved exchange, oldest first.",
        "",
        "### 1. How is the bread?",
        "",
        "*ReviewLens response* · 2026-11-28 10:00 UTC",
        "",
        "> People like the bread [1].",
        "",
        "#### Supporting reviews",
        "",
        "These reviews were cited in this answer. They are not the complete saved review dataset.",
        "",
        "**[1]** 4 out of 5 · 2026-11-02",
        "",
        "> Good bread.",
        "",
      ].join("\n"),
    );
  });

  it("exports only canonical review fields, not reviewer names, URLs or source metadata", () => {
    const markdown = analysisToMarkdown(analysis());
    expect(markdown).not.toContain("Private Reviewer");
    expect(markdown).not.toContain("reviews.example");
    expect(markdown).not.toContain("metadata");
    // Raw review IDs never appear: citations are numbered.
    expect(markdown).not.toContain(REVIEW_1);
  });

  it("says when there is no history, no reviews and no collection yet", () => {
    const markdown = analysisToMarkdown(
      analysis({ ingestion: { ...NO_INGESTION }, reviews: [], exchanges: [] }),
    );
    expect(markdown).toContain("- **Latest collection:** Not collected yet\n\n### Current dataset");
    expect(markdown).toContain("No reviews are saved for this analysis.");
    expect(markdown).toContain("## Q&A history\n\nNo Q&A history is saved for this analysis.\n");
    expect(markdown).not.toContain("Started:");
  });

  it("explains a failed latest collection with the user-facing message only", () => {
    const markdown = analysisToMarkdown(
      analysis({
        ingestion: {
          ...NO_INGESTION,
          state: "failed",
          startedAt: "2026-11-01T10:00:00Z",
          finishedAt: "2026-11-01T10:01:00Z",
          errorCode: "NO_REVIEWS",
        },
      }),
    );
    expect(markdown).toContain("- **Latest collection:** Failed");
    expect(markdown).toContain(
      "- **Reason:** No usable reviews were found for this source, so nothing was saved.",
    );
    expect(markdown).not.toContain("NO_REVIEWS");
    expect(markdown).not.toContain("Reviews saved in that collection");
  });

  it("labels non-answers and gives them no supporting reviews", () => {
    const markdown = analysisToMarkdown(
      analysis({
        exchanges: [
          exchange({ outcome: "insufficient_evidence", answer: "Not enough.", citedReviewIds: [] }),
          exchange({
            id: "e2",
            question: "Weather?",
            outcome: "out_of_scope",
            answer: "Only reviews.",
            citedReviewIds: [],
            createdAt: "2026-11-28T11:00:00Z",
          }),
        ],
      }),
    );
    expect(markdown).toContain("2 saved exchanges, oldest first.");
    expect(markdown).toContain("*Insufficient review evidence* · 2026-11-28 10:00 UTC");
    expect(markdown).toContain("### 2. Weather?\n\n*Outside the active reviews*");
    expect(markdown).not.toContain("Supporting reviews");
  });

  it("numbers several citations in order and marks a review that is no longer saved", () => {
    const markdown = analysisToMarkdown(
      analysis({
        exchanges: [
          exchange({
            answer: `Bread [${REVIEW_2}, ${REVIEW_1}] and more (${FOREIGN_REVIEW}).`,
            citedReviewIds: [REVIEW_2, REVIEW_1, FOREIGN_REVIEW],
          }),
        ],
      }),
    );
    expect(markdown).toContain("> Bread [1], [2] and more [3].");
    expect(markdown).toContain("**[1]** 5 out of 5 · 2026-11-20\n\n> Great coffee.");
    expect(markdown).toContain("**[2]** 4 out of 5 · 2026-11-02\n\n> Good bread.");
    expect(markdown).toContain(
      "**[3]** Review not available: it is no longer in this analysis's saved reviews.",
    );
  });

  it("never shows another analysis's review as evidence", () => {
    const markdown = analysisToMarkdown(
      analysis({
        reviews: [review(FOREIGN_REVIEW, { analysisTargetId: OTHER_TARGET_ID, text: "Foreign" })],
        exchanges: [exchange({ answer: "Answer.", citedReviewIds: [FOREIGN_REVIEW] })],
      }),
    );
    expect(markdown).not.toContain("Foreign");
    expect(markdown).toContain("**[1]** Review not available");
  });

  it("keeps line breaks in answers and reviews inside the quote", () => {
    const markdown = analysisToMarkdown(
      analysis({
        reviews: [review(REVIEW_1, { text: "Line one<br>Line two\r\n\r\nLine four" })],
        exchanges: [exchange({ answer: `First.\nSecond [${REVIEW_1}].` })],
      }),
    );
    expect(markdown).toContain("> First.  \n> Second [1].");
    expect(markdown).toContain("> Line one  \n> Line two  \n>  \n> Line four");
  });

  it("escapes Markdown and HTML in names, questions, answers and reviews", () => {
    const markdown = analysisToMarkdown(
      analysis({
        target: {
          ...analysis().target,
          name: "# Evil <script>alert(1)</script> [x](https://evil.example)",
        },
        reviews: [
          review(REVIEW_1, {
            text: "- item\n1. step\n> quoted\n    indented code\n| a | b |\n```\n![img](https://evil.example/x.png)\n&lt;b&gt;",
          }),
        ],
        exchanges: [
          exchange({
            question: "**bold** _it_ `code`\n## heading",
            answer: `See [${REVIEW_1}](https://evil.example) and [1]: https://evil.example and <b>x</b>`,
          }),
        ],
      }),
    );

    expect(markdown).toContain(
      "# \\# Evil \\<script\\>alert(1)\\</script\\> \\[x\\](`https://evil.example`)\n",
    );
    expect(markdown).toContain("### 1. \\*\\*bold\\*\\* \\_it\\_ \\`code\\` ## heading");
    // A citation label followed by "(" or ":" stays escaped, so it cannot become a link.
    expect(markdown).toContain(
      "> See \\[1\\](`https://evil.example`) and \\[1\\]: `https://evil.example` and \\<b\\>x\\</b\\>",
    );
    expect(markdown).toContain(
      [
        "> \\- item",
        "> 1\\. step",
        "> \\> quoted",
        "> indented code",
        "> \\| a \\| b \\|",
        "> \\`\\`\\`",
        "> !\\[img\\](`https://evil.example/x.png`)",
        "> \\&lt;b\\&gt;",
      ].join("  \n"),
    );
    expect(markdown).not.toMatch(/(^|[^\\])\[x\]\(/);
    expect(markdown).not.toMatch(/(^|[^\\])<script>/);
  });

  it("writes URLs, domains, e-mail and IP addresses as code so no viewer makes them links", () => {
    const text = [
      "Visit https://evil.example/path?x=1, or http://a.b.",
      "Also www.evil.example and evil.example/login (bare domain).",
      "Mail phish@evil.example or mailto:phish@evil.example now!",
      "FTP ftp://files.evil.example, protocol-relative //cdn.evil.example and 10.0.0.1:8080.",
      "Not links: 4.5 stars, e.g. good, 3.14, version 1.2.3, and 2026-11-02.",
    ].join("\n");
    const markdown = analysisToMarkdown(
      analysis({
        target: { ...analysis().target, name: "Shop at evil.example" },
        reviews: [review(REVIEW_1, { text })],
        exchanges: [
          exchange({
            question: "Is www.evil.example legit?",
            answer: `See https://evil.example [${REVIEW_1}].`,
          }),
        ],
      }),
    );

    expect(markdown.startsWith("# Shop at `evil.example`\n")).toBe(true);
    expect(markdown).toContain("### 1. Is `www.evil.example` legit?");
    expect(markdown).toContain("> See `https://evil.example` [1].");
    expect(markdown).toContain(
      [
        "> Visit `https://evil.example/path?x=1`, or `http://a.b`.",
        "> Also `www.evil.example` and `evil.example/login` (bare domain).",
        "> Mail `phish@evil.example` or `mailto:phish@evil.example` now!",
        "> FTP `ftp://files.evil.example`, protocol-relative `//cdn.evil.example` and `10.0.0.1`:8080.",
        "> Not links: 4.5 stars, e.g. good, 3.14, version 1.2.3, and 2026-11-02.",
      ].join("  \n"),
    );
    // Outside code spans, no text remains that a viewer could turn into a link.
    const outsideCode = markdown.replace(/(`+)[^`]*?\1/g, "");
    expect(outsideCode).not.toMatch(/https?:|www\.|@|evil\.example/);
  });

  it("removes control and bidirectional formatting characters", () => {
    const markdown = analysisToMarkdown(
      analysis({ target: { ...analysis().target, name: "Safe‮dab\u0007 name" } }),
    );
    expect(markdown.startsWith("# Safedab name\n")).toBe(true);
  });

  it("keeps a URL with backticks literal in its code span", () => {
    const markdown = analysisToMarkdown(
      analysis({
        target: { ...analysis().target, sourceUrl: "https://example.com/`a``b`" },
      }),
    );
    expect(markdown).toContain("- **Source URL:** ``` https://example.com/`a``b` ```");
  });
});

describe("analysisMarkdownFilename", () => {
  it("follows the CSV export's name pattern with a .md extension", () => {
    expect(analysisMarkdownFilename(TARGET_ID)).toBe(`analysis-target-${TARGET_ID}-analysis.md`);
  });
});
