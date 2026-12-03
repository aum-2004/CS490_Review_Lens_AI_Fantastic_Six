"use client";

import { useMemo, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { formatReviewText } from "@/lib/reviews/format-review-text";
import type { ReviewDisplay } from "@/components/reviews/ReviewList";
import type { ResponseStatusFilter, ReviewResponse } from "@/types/review-response";
import type { ResponseSnapshot } from "./response-controller";

export type ResponseManagerProps = {
  reviews: ReviewDisplay[];
  snapshot: ResponseSnapshot;
  onOpen(reviewId: string): void;
  onRetry(): void;
  /** G-006 integration supplies these controlled views from its complete-dataset helpers. */
  matchingReviews?: ReviewDisplay[];
  filter?: ResponseStatusFilter;
  toolbar?: ReactNode;
  renderStatusControl?(response: ReviewResponse): ReactNode;
};

const PAGE_SIZE = 25;

export function ResponseManager({
  reviews,
  snapshot,
  onOpen,
  onRetry,
  matchingReviews = reviews,
  filter = "all",
  toolbar,
  renderStatusControl,
}: ResponseManagerProps) {
  const [paging, setPaging] = useState({ filter, page: 1 });
  const pages = Math.max(1, Math.ceil(matchingReviews.length / PAGE_SIZE));
  const page = paging.filter === filter ? Math.min(paging.page, pages) : 1;
  // Mutations and refreshes can replace the matching array without changing the chosen filter.
  // Preserve the current page unless that filter changes, clamping only when rows disappear.
  if (paging.filter !== filter || paging.page !== page) setPaging({ filter, page });
  const rows = matchingReviews.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const responses = useMemo(
    () => new Map(snapshot.responses.map((response) => [response.reviewId, response])),
    [snapshot.responses],
  );

  return (
    <Card className="space-y-4" aria-label="Response Manager">
      <h2 className="text-xl font-semibold">Response Manager</h2>
      <p className="text-sm text-muted-foreground">
        Your manually written responses are private. Posting status is user-reported and unverified;
        nothing here publishes to Google.
      </p>
      {snapshot.error && (
        <p role="alert" className="text-sm text-destructive">
          {snapshot.error}
        </p>
      )}
      {snapshot.loadState === "loading" ? (
        <p role="status">Loading saved responses…</p>
      ) : snapshot.loadState === "error" ? (
        <div className="space-y-3">
          <p>Response status is unavailable. Saved reviews and exports remain available.</p>
          <Button
            type="button"
            variant="outline"
            disabled={snapshot.authenticationRequired}
            onClick={onRetry}
          >
            Retry loading responses
          </Button>
        </div>
      ) : (
        <>
          {toolbar}
          {reviews.length === 0 ? (
            <p role="status">There are no saved reviews to respond to.</p>
          ) : rows.length === 0 ? (
            <p role="status">No reviews match this response filter.</p>
          ) : (
            <ul aria-label="Reviews and saved responses" className="space-y-5">
              {rows.map((review) => {
                const response = responses.get(review.id);
                return (
                  <li
                    key={review.id}
                    className="space-y-3 border-b border-border pb-4 last:border-0"
                  >
                    <h3 className="font-semibold">Original review</h3>
                    <p>{review.rating} out of 5</p>
                    <p className="max-w-prose whitespace-pre-wrap break-words">
                      {formatReviewText(review.text)}
                    </p>
                    {review.reviewerName && (
                      <p className="break-words text-sm text-muted-foreground">
                        {review.reviewerName}
                      </p>
                    )}
                    {review.reviewDate && (
                      <time dateTime={review.reviewDate} className="text-sm text-muted-foreground">
                        {review.reviewDate.slice(0, 10)}
                      </time>
                    )}
                    {response ? (
                      <div className="space-y-2 rounded-md bg-muted/40 p-3">
                        <h3 className="font-semibold">Your saved response</h3>
                        <p className="max-w-prose whitespace-pre-wrap break-words">
                          {response.responseText}
                        </p>
                        <p className="text-sm">
                          User-reported status: {response.status.replaceAll("_", " ")}
                        </p>
                        {renderStatusControl?.(response)}
                      </div>
                    ) : (
                      <p>No saved response</p>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      disabled={snapshot.pending || snapshot.selectedReviewId !== null}
                      onClick={() => onOpen(review.id)}
                    >
                      {response ? "Open saved response" : "Write a response"}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
          {matchingReviews.length > PAGE_SIZE && (
            <nav
              aria-label="Response Manager pages"
              className="flex flex-wrap items-center justify-between gap-3"
            >
              <Button
                type="button"
                variant="outline"
                disabled={page === 1}
                onClick={() => setPaging({ filter, page: page - 1 })}
              >
                Previous responses
              </Button>
              <p role="status">
                Page {page} of {pages}
              </p>
              <Button
                type="button"
                variant="outline"
                disabled={page === pages}
                onClick={() => setPaging({ filter, page: page + 1 })}
              >
                Next responses
              </Button>
            </nav>
          )}
        </>
      )}
    </Card>
  );
}
