import { IngestionStatus } from "@/components/ingestion/IngestionStatus";
import { Card } from "@/components/ui/Card";
import { currentDatasetDefinition, reviewCountLabel } from "@/lib/reviews/current-dataset";
import type { ReingestBaseline } from "@/services/ingestion/ingestion-reingest-state";
import type { ReviewSummary } from "@/services/reviews/review-summary";

export interface ReviewSummaryCardProps {
  summary: ReviewSummary;
  targetName: string;
  /** S3-010: the last successful collection or refresh, which made the current dataset. */
  lastSuccessfulCollection?: ReingestBaseline | null;
  /**
   * S3-012: a previous collection's dataset exists, so a failed latest attempt is a failed refresh
   * that left it current. The workspace passes its retry classification; defaults to having a
   * last successful collection.
   */
  datasetRetained?: boolean;
}

export function ReviewSummaryCard({
  summary,
  targetName,
  lastSuccessfulCollection,
  datasetRetained = !!lastSuccessfulCollection,
}: ReviewSummaryCardProps) {
  return (
    <Card aria-labelledby="review-summary-title" className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 id="review-summary-title" className="text-lg font-semibold">
          Review summary
        </h2>
        <p className="min-w-0 max-w-full break-words text-sm text-muted-foreground">
          Active target: <span className="font-medium text-foreground">{targetName}</span> · Google
          Maps. Summary of this target&apos;s persisted reviews.
        </p>
        <div className="text-xs">
          <p className="text-muted-foreground">Saved dataset snapshot</p>
          <p className="sr-only">Ingestion status</p>
          <div className="mt-1">
            <IngestionStatus
              state={summary.ingestionStatus}
              skippedCount={summary.skippedCount ?? undefined}
              // S3-012: a failed refresh leaves the last successful collection's dataset current.
              datasetRetained={datasetRetained}
            />
          </div>
        </div>
      </div>
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3 sm:[&>div+div]:border-l sm:[&>div+div]:border-border sm:[&>div+div]:pl-4">
        <div>
          <dt className="text-sm text-muted-foreground">Reviews saved</dt>
          <dd className="mt-1 text-3xl font-semibold tracking-tight">{summary.reviewCount}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">Average rating</dt>
          <dd className="mt-1 text-3xl font-semibold tracking-tight">
            {summary.averageRating === null
              ? "No ratings yet"
              : `${summary.averageRating.toFixed(1)} / 5`}
          </dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">Skipped records</dt>
          <dd className="mt-1 text-3xl font-semibold tracking-tight">
            {summary.skippedCount ?? "Unavailable"}
          </dd>
        </div>
      </dl>
      {/* S3-010 (S3-BR-015, S3-BR-019): the figures above are derived from every persisted review
          when the page renders, so they always describe the accumulated current dataset. */}
      <div className="space-y-1 border-t border-border pt-3 text-sm">
        <p className="max-w-prose break-words">
          These figures cover the current dataset. {currentDatasetDefinition(targetName)}
        </p>
        {lastSuccessfulCollection && (
          <p className="max-w-prose text-muted-foreground">
            The last successful collection
            {lastSuccessfulCollection.finishedAt ? (
              <>
                {" ("}
                <time dateTime={lastSuccessfulCollection.finishedAt}>
                  {lastSuccessfulCollection.finishedAt.replace("T", " ").replace("Z", " UTC")}
                </time>
                {")"}
              </>
            ) : null}{" "}
            added {reviewCountLabel(lastSuccessfulCollection.savedCount)} new to this dataset.
          </p>
        )}
        {lastSuccessfulCollection && summary.ingestionStatus === "processing" && (
          <p className="max-w-prose text-muted-foreground">
            A refresh is running. These figures stay on the current dataset until it finishes
            successfully.
          </p>
        )}
        {lastSuccessfulCollection && summary.ingestionStatus === "failed" && (
          <p className="max-w-prose text-muted-foreground">
            The last refresh didn&apos;t finish, so the current dataset is unchanged.
          </p>
        )}
      </div>
    </Card>
  );
}
