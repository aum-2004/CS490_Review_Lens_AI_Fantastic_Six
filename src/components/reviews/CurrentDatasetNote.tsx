import { currentDatasetDefinition, reviewCountLabel } from "@/lib/reviews/current-dataset";

/**
 * S3-010 (S3-BR-015): names the dataset the review browser lists. The browser's filters (S3-016)
 * only narrow what is listed; Q&A always answers from, and cites, the whole current dataset.
 */
export function CurrentDatasetNote({
  reviewCount,
  targetName,
}: {
  reviewCount: number;
  targetName: string;
}) {
  return (
    <p className="mb-4 max-w-prose break-words text-sm text-muted-foreground">
      Browsing the current dataset: {reviewCountLabel(reviewCount)}.{" "}
      {currentDatasetDefinition(targetName)} Filters only narrow what is listed here; they
      don&apos;t change the dataset or the reviews ReviewLens answers from.
    </p>
  );
}
