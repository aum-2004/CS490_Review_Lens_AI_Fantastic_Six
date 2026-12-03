import type { ReviewDisplay } from "@/components/reviews/ReviewList";
import {
  filterResponseReviews,
  getResponseStatistics,
} from "@/lib/review-responses/response-filters";
import type { ResponseStatus, ReviewResponse } from "@/types/review-response";

function review(id: string, reviewDate: string | null = null): ReviewDisplay {
  return { id, rating: 5, text: `Synthetic review ${id}`, reviewerName: null, reviewDate };
}

function response(
  reviewId: string,
  status: ResponseStatus,
  id = `response-${reviewId}`,
): ReviewResponse {
  return {
    id,
    analysisTargetId: "target-fictional",
    reviewId,
    responseText: `Synthetic response for ${reviewId}`,
    status,
    createdAt: "2026-06-01T12:00:00.000Z",
    updatedAt: "2026-06-01T12:00:00.000Z",
  };
}

function responseWithUnknownStatus(reviewId: string, status: string, id: string): ReviewResponse {
  return { ...response(reviewId, "draft", id), status: status as ResponseStatus };
}

describe("filterResponseReviews", () => {
  const reviews = [review("none"), review("draft"), review("ready"), review("posted")];
  const responses = [
    response("draft", "draft"),
    response("ready", "ready_to_post"),
    response("posted", "manually_posted"),
    response("orphan", "draft"),
  ];

  test.each([
    ["all", ["none", "draft", "ready", "posted"]],
    ["none", ["none"]],
    ["draft", ["draft"]],
    ["ready_to_post", ["ready"]],
    ["manually_posted", ["posted"]],
  ] as const)("applies the %s filter", (filter, expectedIds) => {
    expect(filterResponseReviews(reviews, responses, filter).map(({ id }) => id)).toEqual(
      expectedIds,
    );
  });

  test("clears a filter with all and returns no matches when a status is absent", () => {
    expect(filterResponseReviews(reviews, responses, "all")).toEqual(reviews);
    expect(filterResponseReviews(reviews, responses, "manually_posted")).toHaveLength(1);
    expect(filterResponseReviews([review("none")], responses, "draft")).toEqual([]);
  });

  test("handles empty reviews, empty responses, and orphan response rows", () => {
    expect(filterResponseReviews([], responses, "all")).toEqual([]);
    expect(filterResponseReviews([], [], "none")).toEqual([]);
    expect(filterResponseReviews(reviews, [], "none")).toEqual(reviews);
    expect(
      filterResponseReviews([review("current")], [response("orphan", "draft")], "none"),
    ).toEqual([review("current")]);
  });

  test("uses the first duplicate response for filtering and preserves original review order", () => {
    const duplicateRows = [
      response("ready", "draft", "first"),
      response("ready", "ready_to_post", "second"),
      response("posted", "manually_posted"),
    ];
    expect(filterResponseReviews(reviews, duplicateRows, "draft").map(({ id }) => id)).toEqual([
      "ready",
    ]);
    expect(filterResponseReviews(reviews, duplicateRows, "ready_to_post")).toEqual([]);
    expect(
      filterResponseReviews(reviews, duplicateRows, "manually_posted").map(({ id }) => id),
    ).toEqual(["posted"]);
  });

  test("skips unknown statuses and uses the first valid duplicate consistently", () => {
    const currentReviews = [
      review("no-response"),
      review("unknown-only"),
      review("invalid-then-draft"),
      review("draft-then-invalid"),
      review("ready"),
      review("posted"),
    ];
    const responseRows = [
      responseWithUnknownStatus("unknown-only", "unknown_one", "unknown-only-first"),
      responseWithUnknownStatus("unknown-only", "unknown_two", "unknown-only-second"),
      responseWithUnknownStatus("invalid-then-draft", "unknown", "invalid-first"),
      response("invalid-then-draft", "draft", "valid-after-invalid"),
      response("draft-then-invalid", "draft", "valid-first"),
      responseWithUnknownStatus("draft-then-invalid", "unknown", "invalid-after-valid"),
      response("ready", "ready_to_post"),
      response("posted", "manually_posted"),
      responseWithUnknownStatus("orphan", "unknown", "orphan-unknown"),
    ];

    expect(filterResponseReviews(currentReviews, responseRows, "none").map(({ id }) => id)).toEqual(
      ["no-response", "unknown-only"],
    );
    expect(
      filterResponseReviews(currentReviews, responseRows, "draft").map(({ id }) => id),
    ).toEqual(["invalid-then-draft", "draft-then-invalid"]);
    expect(
      filterResponseReviews(currentReviews, responseRows, "ready_to_post").map(({ id }) => id),
    ).toEqual(["ready"]);
    expect(
      filterResponseReviews(currentReviews, responseRows, "manually_posted").map(({ id }) => id),
    ).toEqual(["posted"]);

    const counts = getResponseStatistics(currentReviews, responseRows);
    expect(counts).toEqual({ total: 6, none: 2, draft: 2, readyToPost: 1, manuallyPosted: 1 });

    const categories = (["none", "draft", "ready_to_post", "manually_posted"] as const).map(
      (filter) => filterResponseReviews(currentReviews, responseRows, filter),
    );
    const classifiedReviews = categories.flat();
    expect(classifiedReviews).toHaveLength(counts.total);
    expect(new Set(classifiedReviews.map(({ id }) => id)).size).toBe(counts.total);
    expect(categories.map(({ length }) => length)).toEqual([
      counts.none,
      counts.draft,
      counts.readyToPost,
      counts.manuallyPosted,
    ]);
    expect(counts.none + counts.draft + counts.readyToPost + counts.manuallyPosted).toBe(
      counts.total,
    );
  });

  test("keeps review order when several matching responses arrive in a different order", () => {
    const orderedReviews = [review("first"), review("second"), review("third")];
    const outOfOrderResponses = [
      response("third", "draft"),
      response("first", "draft"),
      response("second", "draft"),
    ];

    expect(
      filterResponseReviews(orderedReviews, outOfOrderResponses, "draft").map(({ id }) => id),
    ).toEqual(["first", "second", "third"]);
  });

  test("does not use review dates to classify reviews, including missing dates", () => {
    const undated = review("undated", null);
    expect(filterResponseReviews([undated], [], "none")).toEqual([undated]);
  });

  test("does not mutate input arrays, review objects, or response objects", () => {
    const reviewInput = [Object.freeze(review("one")), Object.freeze(review("two"))];
    const responseInput = [Object.freeze(response("two", "draft"))];
    Object.freeze(reviewInput);
    Object.freeze(responseInput);
    const beforeReviews = reviewInput.map((item) => ({ ...item }));
    const beforeResponses = responseInput.map((item) => ({ ...item }));

    filterResponseReviews(reviewInput, responseInput, "draft");
    getResponseStatistics(reviewInput, responseInput);

    expect(reviewInput).toEqual(beforeReviews);
    expect(responseInput).toEqual(beforeResponses);
  });

  test("processes a complete dataset larger than 1,000 reviews", () => {
    const largeReviews = Array.from({ length: 1_205 }, (_, index) => review(`large-${index}`));
    const largeResponses = largeReviews
      .filter((_, index) => index % 2 === 0)
      .map(({ id }) => response(id, "ready_to_post"));

    expect(filterResponseReviews(largeReviews, largeResponses, "ready_to_post")).toHaveLength(603);
    expect(filterResponseReviews(largeReviews, largeResponses, "none")).toHaveLength(602);
  });
});

describe("getResponseStatistics", () => {
  test("counts every current review exactly once for mixed persisted and absent statuses", () => {
    const reviews = [review("none"), review("draft"), review("ready"), review("posted")];
    const counts = getResponseStatistics(reviews, [
      response("draft", "draft"),
      response("ready", "ready_to_post"),
      response("posted", "manually_posted"),
      response("orphan", "draft"),
    ]);

    expect(counts).toEqual({ total: 4, none: 1, draft: 1, readyToPost: 1, manuallyPosted: 1 });
    expect(counts.none + counts.draft + counts.readyToPost + counts.manuallyPosted).toBe(
      counts.total,
    );
  });

  test("returns zeroes for an empty dataset and counts reviews without responses as none", () => {
    expect(getResponseStatistics([], [response("orphan", "draft")])).toEqual({
      total: 0,
      none: 0,
      draft: 0,
      readyToPost: 0,
      manuallyPosted: 0,
    });
    expect(getResponseStatistics([review("one"), review("two")], [])).toEqual({
      total: 2,
      none: 2,
      draft: 0,
      readyToPost: 0,
      manuallyPosted: 0,
    });
  });

  test("counts only the first duplicate response and ignores later conflicting rows", () => {
    expect(
      getResponseStatistics(
        [review("duplicate")],
        [
          response("duplicate", "draft", "first"),
          response("duplicate", "manually_posted", "later"),
        ],
      ),
    ).toEqual({ total: 1, none: 0, draft: 1, readyToPost: 0, manuallyPosted: 0 });
  });

  test("uses the complete review dataset regardless of a displayed filtered subset", () => {
    const completeReviews = [review("a"), review("b"), review("c")];
    const completeResponses = [response("a", "draft"), response("b", "ready_to_post")];
    const completeCounts = getResponseStatistics(completeReviews, completeResponses);
    const visibleReviews = filterResponseReviews(completeReviews, completeResponses, "draft");

    expect(visibleReviews).toHaveLength(1);
    expect(getResponseStatistics(completeReviews, completeResponses)).toEqual(completeCounts);
    expect(getResponseStatistics(visibleReviews, completeResponses)).not.toEqual(completeCounts);
  });

  test("counts every review in datasets larger than 1,000", () => {
    const reviews = Array.from({ length: 1_205 }, (_, index) => review(`large-${index}`));
    const responses = reviews.map(({ id }, index) =>
      response(
        id,
        index % 3 === 0 ? "draft" : index % 3 === 1 ? "ready_to_post" : "manually_posted",
      ),
    );

    const counts = getResponseStatistics(reviews, responses);
    expect(counts).toEqual({
      total: 1_205,
      none: 0,
      draft: 402,
      readyToPost: 402,
      manuallyPosted: 401,
    });
  });
});
