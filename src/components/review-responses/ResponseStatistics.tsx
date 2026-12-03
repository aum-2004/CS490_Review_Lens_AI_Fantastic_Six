// AI-assisted: see ai-transcripts/2026-12-02_bansipatel_S3-G-006_codex.md.
import type { getResponseStatistics } from "@/lib/review-responses/response-filters";

export type ResponseStatisticsProps = {
  counts: ReturnType<typeof getResponseStatistics>;
};

const STATUSES = [
  { key: "total", label: "Total reviews" },
  { key: "none", label: "No response" },
  { key: "draft", label: "Draft" },
  { key: "readyToPost", label: "Ready to Post" },
  { key: "manuallyPosted", label: "Manually Posted" },
] as const;

export function ResponseStatistics({ counts }: ResponseStatisticsProps) {
  return (
    <section aria-label="Response statistics" className="grid grid-cols-2 gap-3 sm:grid-cols-5">
      {STATUSES.map(({ key, label }) => (
        <div key={key} className="rounded-md border border-border bg-card p-3">
          <p className="text-sm text-muted-foreground">{label}</p>
          <p className="text-2xl font-semibold tabular-nums text-foreground">{counts[key]}</p>
        </div>
      ))}
      <p aria-live="polite" aria-atomic="true" className="sr-only">
        Response counts: {counts.total} total reviews, {counts.none} with no response,{" "}
        {counts.draft} drafts, {counts.readyToPost} ready to post, and {counts.manuallyPosted}{" "}
        manually posted.
      </p>
      <p className="col-span-full text-sm text-muted-foreground">
        Manually Posted is user-reported and is not verified externally. ReviewLens does not publish
        responses to Google.
      </p>
    </section>
  );
}
