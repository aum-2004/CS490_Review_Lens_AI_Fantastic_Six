// AI-assisted: see ai-transcripts/2026-12-02_bansipatel_S3-G-006_codex.md.
import type { ReviewDisplay } from "@/components/reviews/ReviewList";
import type { ResponseStatus, ResponseStatusFilter, ReviewResponse } from "@/types/review-response";

function isResponseStatus(status: unknown): status is ResponseStatus {
  return status === "draft" || status === "ready_to_post" || status === "manually_posted";
}

/**
 * Indexes the first valid response status for each review. Invalid status rows are skipped so
 * they cannot shadow later valid duplicates; reviews with no valid row are treated as having
 * no saved response.
 */
function indexResponseStatuses(responses: ReviewResponse[]): Map<string, ResponseStatus> {
  const statusByReviewId = new Map<string, ResponseStatus>();

  for (const response of responses) {
    if (isResponseStatus(response.status) && !statusByReviewId.has(response.reviewId)) {
      statusByReviewId.set(response.reviewId, response.status);
    }
  }

  return statusByReviewId;
}

/**
 * Filters the current reviews without changing their order or contents.
 * Duplicate rows use first-valid-response-wins. Invalid statuses are ignored consistently by
 * filtering and statistics; the controller is responsible for reporting inconsistent input.
 */
export function filterResponseReviews(
  reviews: ReviewDisplay[],
  responses: ReviewResponse[],
  filter: ResponseStatusFilter,
): ReviewDisplay[] {
  if (filter === "all") return reviews;

  const statusByReviewId = indexResponseStatuses(responses);

  return reviews.filter((review) => {
    const status = statusByReviewId.get(review.id);
    if (filter === "none") return status === undefined;
    return status === filter;
  });
}

/**
 * Counts statuses across the complete current review set. Duplicate response rows
 * use deterministic first-valid-response-wins. Invalid statuses are ignored by the shared index,
 * so a review with no valid response is counted as none. The controller reports inconsistent
 * input, while every current review contributes to exactly one count.
 */
export function getResponseStatistics(
  reviews: ReviewDisplay[],
  responses: ReviewResponse[],
): { total: number; none: number; draft: number; readyToPost: number; manuallyPosted: number } {
  const counts = { total: reviews.length, none: 0, draft: 0, readyToPost: 0, manuallyPosted: 0 };
  const statusByReviewId = indexResponseStatuses(responses);

  for (const review of reviews) {
    const status = statusByReviewId.get(review.id);
    if (status === undefined) {
      counts.none += 1;
    } else if (status === "draft") {
      counts.draft += 1;
    } else if (status === "ready_to_post") {
      counts.readyToPost += 1;
    } else if (status === "manually_posted") {
      counts.manuallyPosted += 1;
    }
  }

  return counts;
}
