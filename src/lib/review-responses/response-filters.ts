// AI-assisted: see ai-transcripts/2026-12-02_bansipatel_S3-G-006_codex.md.
import type { ReviewDisplay } from "@/components/reviews/ReviewList";
import type { ResponseStatusFilter, ReviewResponse } from "@/types/review-response";

/**
 * Filters the current reviews without changing their order or contents.
 * Duplicate response rows are resolved by keeping the first row for each review ID;
 * the controller is responsible for reporting inconsistent response data.
 */
export function filterResponseReviews(
  reviews: ReviewDisplay[],
  responses: ReviewResponse[],
  filter: ResponseStatusFilter,
): ReviewDisplay[] {
  if (filter === "all") return reviews;

  const responseByReviewId = new Map<string, ReviewResponse>();
  for (const response of responses) {
    if (!responseByReviewId.has(response.reviewId)) {
      responseByReviewId.set(response.reviewId, response);
    }
  }

  return reviews.filter((review) => {
    const response = responseByReviewId.get(review.id);
    if (filter === "none") return response === undefined;
    return response?.status === filter;
  });
}

/**
 * Counts statuses across the complete current review set. Duplicate response rows
 * use a deterministic first-response-wins policy; the controller reports the
 * inconsistent input, while every current review contributes to exactly one count.
 */
export function getResponseStatistics(
  reviews: ReviewDisplay[],
  responses: ReviewResponse[],
): { total: number; none: number; draft: number; readyToPost: number; manuallyPosted: number } {
  const counts = { total: reviews.length, none: 0, draft: 0, readyToPost: 0, manuallyPosted: 0 };
  const responseByReviewId = new Map<string, ReviewResponse>();

  for (const response of responses) {
    if (!responseByReviewId.has(response.reviewId)) {
      responseByReviewId.set(response.reviewId, response);
    }
  }

  for (const review of reviews) {
    const response = responseByReviewId.get(review.id);
    if (!response) {
      counts.none += 1;
    } else if (response.status === "draft") {
      counts.draft += 1;
    } else if (response.status === "ready_to_post") {
      counts.readyToPost += 1;
    } else {
      counts.manuallyPosted += 1;
    }
  }

  return counts;
}
