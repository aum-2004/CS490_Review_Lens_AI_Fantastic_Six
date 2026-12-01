import { Button } from "@/components/ui/Button";

/** S3-018: downloads the saved analysis (source, ingestion and Q&A history) as Markdown. */
export function AnalysisExportButton({ targetId }: { targetId: string }) {
  return (
    <Button variant="outline" asChild>
      <a href={`/api/analysis-targets/${encodeURIComponent(targetId)}/export`}>
        Export analysis as Markdown
      </a>
    </Button>
  );
}
