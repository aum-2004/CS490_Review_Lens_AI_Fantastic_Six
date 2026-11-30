"use client";

import { useLayoutEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { CircleAlert, MessageSquare } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/Alert";
import { Skeleton } from "@/components/ui/Skeleton";
import { loadQaHistory, type SavedQaExchange } from "@/lib/api/qa-history";
import { ReviewQuestionError } from "@/lib/api/review-questions";
import { buildCitationView, type CitableReview } from "@/lib/qa/citations";
import { SupportingReviews } from "./SupportingReviews";

type Props = {
  targetId: string;
  reviews: readonly CitableReview[];
  currentHistoryId?: string;
  actions?: ReactNode;
  /** A confirmed clear can show empty immediately while verifying with a fresh GET. */
  initiallyEmpty?: boolean;
  canAsk?: boolean;
};

export function QaHistory({
  targetId,
  reviews,
  currentHistoryId,
  actions,
  initiallyEmpty = false,
  canAsk = true,
}: Props) {
  const { replace } = useRouter();
  const [exchanges, setExchanges] = useState<SavedQaExchange[]>([]);
  const [loading, setLoading] = useState(!initiallyEmpty);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useLayoutEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
      setError(true);
      setLoading(false);
    }, 15_000);
    void loadQaHistory(targetId, controller.signal)
      .then((saved) => {
        if (!controller.signal.aborted) setExchanges(saved);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setError(true);
        if (cause instanceof ReviewQuestionError && cause.code === "AUTHENTICATION_REQUIRED") {
          replace(`/login?next=${encodeURIComponent(`/analysis-targets/${targetId}`)}`);
        }
      })
      .finally(() => {
        clearTimeout(timeout);
        if (!controller.signal.aborted) setLoading(false);
      });
    // Activity hides pages without unmounting; clear private state and refetch on reveal.
    return () => {
      clearTimeout(timeout);
      controller.abort();
      setExchanges([]);
      setError(false);
      setLoading(true);
    };
  }, [targetId, currentHistoryId, attempt, replace]);

  const visibleExchanges = exchanges.filter(({ id }) => id !== currentHistoryId);

  return (
    <section aria-label="Saved Q&A history" className="space-y-4" aria-busy={loading}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg font-medium">Saved Q&A history</h3>
        {actions}
      </div>
      {loading ? (
        <div role="status" aria-label="Loading Q&A history">
          <Skeleton className="h-20 w-full" />
        </div>
      ) : error ? (
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>Q&amp;A history unavailable</AlertTitle>
          <AlertDescription>
            We couldn&apos;t load the Q&amp;A history. Please try again.
          </AlertDescription>
          <Button
            variant="outline"
            onClick={() => {
              setLoading(true);
              setError(false);
              setAttempt((value) => value + 1);
            }}
          >
            Try again
          </Button>
        </Alert>
      ) : exchanges.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <MessageSquare aria-hidden="true" className="mb-2 size-5" />
          {canAsk
            ? "No saved Q&A yet. Ask a question above to start this analysis's history."
            : "No saved Q&A history for this analysis."}
        </p>
      ) : visibleExchanges.length === 0 ? (
        <p className="text-sm text-muted-foreground">Your latest saved response is shown above.</p>
      ) : (
        <ol aria-label="Saved Q&A exchanges" className="space-y-2">
          {visibleExchanges.map((exchange) => {
            const view = buildCitationView(
              targetId,
              exchange.answer,
              exchange.citedReviewIds,
              reviews,
            );
            return (
              <li key={exchange.id} className="border-l-2 border-primary pl-4">
                <details>
                  <summary className="min-h-10 cursor-pointer rounded-sm py-2 text-sm font-medium text-primary break-words focus-visible:outline-2 focus-visible:outline-ring">
                    {exchange.question}
                  </summary>
                  <div className="space-y-3 pb-3">
                    <time dateTime={exchange.createdAt} className="text-xs text-muted-foreground">
                      {new Date(exchange.createdAt).toLocaleString()}
                    </time>
                    <p className="text-sm text-muted-foreground">
                      {exchange.outcome === "answered"
                        ? "ReviewLens response"
                        : exchange.outcome === "insufficient_evidence"
                          ? "Insufficient review evidence"
                          : "Outside the active reviews"}
                    </p>
                    <p className="max-w-prose whitespace-pre-wrap break-words">{view.text}</p>
                    {exchange.outcome === "answered" && (
                      <SupportingReviews citations={view.citations} />
                    )}
                  </div>
                </details>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
