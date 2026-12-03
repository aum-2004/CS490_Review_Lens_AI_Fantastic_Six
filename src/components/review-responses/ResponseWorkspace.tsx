"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ReviewBrowser } from "@/components/reviews/ReviewBrowser";
import type { ReviewDisplay } from "@/components/reviews/ReviewList";
import { Button } from "@/components/ui/Button";
import {
  filterResponseReviews,
  getResponseStatistics,
} from "@/lib/review-responses/response-filters";
import type { ResponseStatusFilter as ResponseStatusFilterValue } from "@/types/review-response";
import { ResponseEditor } from "./ResponseEditor";
import { ResponseManager } from "./ResponseManager";
import { ResponseStatistics } from "./ResponseStatistics";
import { ResponseStatusControl } from "./ResponseStatusControl";
import { ResponseStatusFilter } from "./ResponseStatusFilter";
import { useResponseWorkspace } from "./useResponseWorkspace";

export function ResponseWorkspace(props: {
  userId: string;
  targetId: string;
  reviews: ReviewDisplay[];
}) {
  return <ResponseWorkspaceContent key={`${props.userId}:${props.targetId}`} {...props} />;
}

function ResponseWorkspaceContent({
  userId,
  targetId,
  reviews,
}: {
  userId: string;
  targetId: string;
  reviews: ReviewDisplay[];
}) {
  const { controller, snapshot } = useResponseWorkspace(userId, targetId, reviews);
  const [responseFilter, setResponseFilter] = useState<ResponseStatusFilterValue>("all");
  const matchingReviews = useMemo(
    () => filterResponseReviews(reviews, snapshot.responses, responseFilter),
    [reviews, snapshot.responses, responseFilter],
  );
  const counts = useMemo(
    () =>
      snapshot.loadState === "ready" ? getResponseStatistics(reviews, snapshot.responses) : null,
    [reviews, snapshot.responses, snapshot.loadState],
  );
  const editor = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const selected = reviews.find(({ id }) => id === snapshot.selectedReviewId);
  const responses = new Map(snapshot.responses.map((response) => [response.reviewId, response]));
  const disabled = snapshot.loadState !== "ready" || snapshot.pending || selected !== undefined;

  useEffect(() => {
    if (snapshot.selectedReviewId) editor.current?.focus();
  }, [snapshot.selectedReviewId]);

  function open(reviewId: string) {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    controller.select(reviewId);
  }

  function close() {
    controller.close();
    opener.current?.focus();
  }

  return (
    <div className="space-y-6">
      <ReviewBrowser
        reviews={reviews}
        renderResponseAction={(review) => (
          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            onClick={() => open(review.id)}
          >
            {snapshot.loadState !== "ready"
              ? "Responses unavailable"
              : responses.has(review.id)
                ? "Open saved response"
                : "Write a response"}
          </Button>
        )}
      />
      {selected && (
        <div
          ref={editor}
          tabIndex={-1}
          aria-label="Response editor"
          className="focus-visible:outline-2 focus-visible:outline-ring"
        >
          <fieldset disabled={snapshot.loadState !== "ready"} className="min-w-0">
            <ResponseEditor
              key={`${targetId}:${selected.id}`}
              review={selected}
              response={responses.get(selected.id) ?? null}
              pending={snapshot.pending}
              error={snapshot.error}
              onSave={(text) => controller.save(selected.id, text)}
              onDelete={() => controller.remove(selected.id)}
              onClose={close}
            />
          </fieldset>
        </div>
      )}
      <ResponseManager
        reviews={reviews}
        snapshot={snapshot}
        onOpen={open}
        onRetry={() => void controller.retry()}
        matchingReviews={matchingReviews}
        filter={responseFilter}
        toolbar={
          counts && (
            <div className="space-y-4">
              <ResponseStatistics counts={counts} />
              <ResponseStatusFilter
                value={responseFilter}
                onChange={setResponseFilter}
                disabled={snapshot.pending || snapshot.loadState !== "ready"}
              />
            </div>
          )
        }
        renderStatusControl={(response) => (
          <ResponseStatusControl
            status={response.status}
            pending={snapshot.pending || snapshot.loadState !== "ready"}
            onChange={(status) => controller.changeStatus(response.reviewId, status)}
          />
        )}
      />
    </div>
  );
}
