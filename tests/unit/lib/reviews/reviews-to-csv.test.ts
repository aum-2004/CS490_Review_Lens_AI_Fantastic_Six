import { reviewsToCsv } from "@/lib/reviews/reviews-to-csv";
import type { Review } from "@/services/reviews/review-service";

const review: Review = {
  id: "review-1",
  analysisTargetId: "target-1",
  text: "A great place",
  rating: 4.5,
  sourceReviewId: "source-1",
  reviewerName: "Taylor",
  reviewDate: "2026-11-20T13:14:15.000Z",
  reviewUrl: "https://reviews.example/review-1",
  sourceMetadata: { private: "not exported" },
  createdAt: "2026-11-21T00:00:00.000Z",
};

describe("reviewsToCsv", () => {
  test("exports only useful canonical review fields and leaves missing optional fields blank", () => {
    const csv = reviewsToCsv([
      {
        ...review,
        reviewDate: null,
        reviewerName: null,
        sourceReviewId: null,
        reviewUrl: null,
      },
    ]);

    expect(csv).toBe(
      '\uFEFF"Rating","Review Text","Review Date","Reviewer Name","Source Review ID","Review URL"\r\n' +
        '"4.5","A great place","","","",""\r\n',
    );
    expect(csv).not.toContain("sourceMetadata");
    expect(csv).not.toContain("createdAt");
  });

  test("quotes commas and quotes and preserves multiline Unicode text", () => {
    const csv = reviewsToCsv([
      {
        ...review,
        text: 'Loved it, said "excellent"\r\n第二行 🌟',
      },
    ]);

    expect(csv).toContain('"Loved it, said ""excellent""\r\n第二行 🌟"');
  });

  test("neutralizes spreadsheet formula markers in review text and optional text fields", () => {
    const csv = reviewsToCsv([
      {
        ...review,
        text: " =SUM(1,1)",
        reviewerName: '\t=HYPERLINK("https://attacker.invalid")',
        sourceReviewId: "+CMD|' /C calc'!A0",
        reviewUrl: "@SUM(1,1)",
      },
    ]);

    expect(csv).toContain('"\' =SUM(1,1)"');
    expect(csv).toContain('"\'\t=HYPERLINK(""https://attacker.invalid"")"');
    expect(csv).toContain(`"'+CMD|' /C calc'!A0"`);
    expect(csv).toContain('"\'@SUM(1,1)"');
  });

  test.each(
    ["＝", "＋", "－", "＠"].flatMap((marker) =>
      [" ", "\t", "\u0001"].map((prefix) => [marker, prefix]),
    ),
  )("neutralizes full-width marker %s after a leading prefix", (marker, prefix) => {
    const csv = reviewsToCsv([{ ...review, text: `${prefix}${marker}1+1` }]);

    expect(csv).toContain(`\"'${prefix}${marker}1+1\"`);
  });

  test.each([
    ["＝", "\u2060"],
    ["＋", "\u200B"],
    ["－", "\u2060\u200B"],
    ["＠", "\u200C\u200D"],
  ])(
    "neutralizes full-width marker %s after invisible Unicode formatting characters",
    (marker, prefix) => {
      const csv = reviewsToCsv([{ ...review, text: `${prefix}${marker}1+1` }]);

      expect(csv).toContain(`\"'${prefix}${marker}1+1\"`);
    },
  );

  test("leaves ordinary Unicode text unchanged", () => {
    const ordinaryText = "焼きたてのパンが美味しい café 🌟";
    const csv = reviewsToCsv([{ ...review, text: ordinaryText }]);

    expect(csv).toContain(`\"${ordinaryText}\"`);
  });

  test("writes a header-only CSV for an empty persisted dataset", () => {
    expect(reviewsToCsv([])).toBe(
      '\uFEFF"Rating","Review Text","Review Date","Reviewer Name","Source Review ID","Review URL"\r\n',
    );
  });
});
