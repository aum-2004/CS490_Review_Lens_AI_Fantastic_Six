import { Button } from "@/components/ui/Button";

export function ReviewExportButton({ targetId }: { targetId: string }) {
  return (
    <Button variant="outline" asChild>
      <a href={`/api/analysis-targets/${encodeURIComponent(targetId)}/reviews/export`}>
        Export reviews as CSV
      </a>
    </Button>
  );
}
