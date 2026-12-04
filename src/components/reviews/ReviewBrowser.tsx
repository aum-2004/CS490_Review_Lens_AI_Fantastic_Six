"use client";

// AI-assisted: see ai-transcripts/2026-12-04_bansipatel_S3-020_codex.md.
import { useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { CalendarDays } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import {
  EMPTY_REVIEW_FILTERS,
  filterReviews,
  hasActiveReviewFilters,
  validateReviewFilters,
  type ReviewFilters,
} from "@/lib/reviews/filter-reviews";
import { formatReviewText } from "@/lib/reviews/format-review-text";
import type { ReviewDisplay } from "./ReviewList";
import { ReviewList } from "./ReviewList";

function displayFilters(filters: ReviewFilters): string[] {
  const labels: string[] = [];
  if (filters.minRating !== null) labels.push(`Min rating: ${filters.minRating}`);
  if (filters.maxRating !== null) labels.push(`Max rating: ${filters.maxRating}`);
  if (filters.startDate) labels.push(`From: ${filters.startDate}`);
  if (filters.endDate) labels.push(`Through: ${filters.endDate}`);
  return labels;
}

function numericValue(value: string): number | null {
  return value === "" ? null : Number(value);
}

function openDatePicker(input: HTMLInputElement | null) {
  if (!input) return;
  input.focus();

  if (typeof input.showPicker === "function") {
    try {
      input.showPicker();
      return;
    } catch {
      // Fall through to the native input click for browsers that reject showPicker().
    }
  }

  input.click();
}

type ReviewBrowserProps = {
  reviews: ReviewDisplay[];
  renderResponseAction?: (review: ReviewDisplay) => ReactNode;
};

export function ReviewBrowser({ reviews, renderResponseAction }: ReviewBrowserProps) {
  const [applied, setApplied] = useState<ReviewFilters>(EMPTY_REVIEW_FILTERS);
  const [draft, setDraft] = useState<ReviewFilters>(EMPTY_REVIEW_FILTERS);
  const [validationError, setValidationError] = useState<string | null>(null);
  const startDateInput = useRef<HTMLInputElement>(null);
  const endDateInput = useRef<HTMLInputElement>(null);
  const matchingReviews = useMemo(() => filterReviews(reviews, applied), [reviews, applied]);
  const active = hasActiveReviewFilters(applied);

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const error = validateReviewFilters(draft);
    if (error) {
      setValidationError(error);
      return;
    }
    setValidationError(null);
    setApplied({ ...draft });
  }

  function cancelDraft() {
    setDraft({ ...applied });
    setValidationError(null);
  }

  function clearAll() {
    setDraft({ ...EMPTY_REVIEW_FILTERS });
    setApplied({ ...EMPTY_REVIEW_FILTERS });
    setValidationError(null);
  }

  const filterLabels = displayFilters(applied);
  const previewReviews = matchingReviews.slice(0, 3);

  return (
    <section aria-label="Review browser" className="space-y-4">
      <Card className="@container space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">Review Preview</h2>
          <p aria-live="polite" className="text-sm font-medium">
            {matchingReviews.length} matching {matchingReviews.length === 1 ? "review" : "reviews"}
          </p>
        </div>
        <form onSubmit={applyFilters} className="space-y-4" aria-label="Review filters">
          <div className="grid grid-cols-1 gap-4 @md:grid-cols-2 [&>div]:grid [&>div]:grid-rows-[auto_1fr] [&>div]:gap-1">
            <div>
              <label className="text-sm font-medium" htmlFor="review-min-rating">
                Minimum rating
              </label>
              <Input
                id="review-min-rating"
                type="number"
                min="1"
                max="5"
                step="any"
                value={draft.minRating ?? ""}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    minRating: numericValue(event.target.value),
                  }))
                }
              />
            </div>
            <div>
              <label className="text-sm font-medium" htmlFor="review-max-rating">
                Maximum rating
              </label>
              <Input
                id="review-max-rating"
                type="number"
                min="1"
                max="5"
                step="any"
                value={draft.maxRating ?? ""}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    maxRating: numericValue(event.target.value),
                  }))
                }
              />
            </div>
            <div>
              <label className="text-sm font-medium" htmlFor="review-start-date">
                Start date
              </label>
              <div className="relative">
                <Input
                  ref={startDateInput}
                  id="review-start-date"
                  type="date"
                  value={draft.startDate}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, startDate: event.target.value }))
                  }
                  className="pr-10 [&::-webkit-calendar-picker-indicator]:hidden"
                />
                <Button
                  type="button"
                  variant="ghost"
                  aria-label="Choose start date"
                  aria-controls="review-start-date"
                  onClick={() => openDatePicker(startDateInput.current)}
                  className="absolute right-1 top-1/2 size-8 min-h-0 -translate-y-1/2 p-0 text-muted-foreground"
                >
                  <CalendarDays aria-hidden="true" className="size-4" />
                </Button>
              </div>
            </div>
            <div>
              <label className="text-sm font-medium" htmlFor="review-end-date">
                End date
              </label>
              <div className="relative">
                <Input
                  ref={endDateInput}
                  id="review-end-date"
                  type="date"
                  value={draft.endDate}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, endDate: event.target.value }))
                  }
                  className="pr-10 [&::-webkit-calendar-picker-indicator]:hidden"
                />
                <Button
                  type="button"
                  variant="ghost"
                  aria-label="Choose end date"
                  aria-controls="review-end-date"
                  onClick={() => openDatePicker(endDateInput.current)}
                  className="absolute right-1 top-1/2 size-8 min-h-0 -translate-y-1/2 p-0 text-muted-foreground"
                >
                  <CalendarDays aria-hidden="true" className="size-4" />
                </Button>
              </div>
            </div>
          </div>
          {validationError && (
            <p role="alert" className="text-sm text-destructive">
              {validationError}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={cancelDraft}>
              Cancel
            </Button>
            <Button type="button" variant="outline" onClick={clearAll}>
              Clear all
            </Button>
            <Button type="submit">Apply filters</Button>
          </div>
        </form>
        {active && (
          <div
            aria-label="Active filters"
            className="flex flex-wrap items-center gap-2 border-t border-border pt-3"
          >
            <span className="text-sm font-medium">Active filters:</span>
            {filterLabels.map((label) => (
              <span key={label} className="rounded-full bg-muted px-3 py-1 text-sm">
                {label}
              </span>
            ))}
          </div>
        )}
        {previewReviews.length > 0 && (
          <div className="space-y-3 border-t border-border pt-4">
            <ul aria-label="Review preview entries" className="space-y-3">
              {previewReviews.map((review) => (
                <li key={review.id} className="rounded-md bg-muted/40 p-3">
                  <p className="font-medium">{review.rating} out of 5</p>
                  <p className="max-w-prose whitespace-pre-wrap break-words">
                    {formatReviewText(review.text)}
                  </p>
                  {review.reviewerName && (
                    <p className="text-sm text-muted-foreground">{review.reviewerName}</p>
                  )}
                  {review.reviewDate && (
                    <time className="text-sm text-muted-foreground" dateTime={review.reviewDate}>
                      {review.reviewDate.slice(0, 10)}
                    </time>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>
      {reviews.length === 0 ? (
        <ReviewList reviews={reviews} renderResponseAction={renderResponseAction} />
      ) : matchingReviews.length === 0 ? (
        <Card role="status">
          <h2 className="font-semibold">No reviews match these filters.</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Adjust your filters or clear them to see this target&apos;s saved reviews.
          </p>
        </Card>
      ) : (
        <ReviewList reviews={matchingReviews} renderResponseAction={renderResponseAction} />
      )}
    </section>
  );
}
