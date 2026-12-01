import type { NextRequest } from "next/server";

import { exportFilename } from "@/lib/exports/export-filenames";
import { analysisToMarkdown } from "@/lib/exports/analysis-to-markdown";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  getOwnedTargetOrThrow,
  TargetNotFoundError,
} from "@/services/analysis-targets/target-ownership";
import { requireApiUser } from "@/services/auth/access-control";
import {
  getLatestAttempt,
  summarizeAttempt,
} from "@/services/ingestion/ingestion-attempt-repository";
import { listQaHistory } from "@/services/qa/qa-history";
import { getReviewsForTarget } from "@/services/reviews/review-service";
import { createSupabaseReviewStore } from "@/services/reviews/supabase-review-store";

import { errorResponse, logFailure, targetNotFoundResponse } from "../responses";

/**
 * S3-018: downloads the saved analysis as Markdown. Ownership is checked before any child data is
 * read, and every read uses the session client, so RLS applies again (S3-BR-026, S3-BR-030). All
 * reads must succeed before the file is built: a failure returns an error, never a partial file.
 */
export async function GET(
  _request: NextRequest,
  ctx: RouteContext<"/api/analysis-targets/[targetId]/export">,
) {
  const auth = await requireApiUser();
  if (auth.response) return auth.response;
  const { targetId } = await ctx.params;

  try {
    const client = await createSupabaseServerClient(true);
    const target = await getOwnedTargetOrThrow(client, targetId, auth.user.id);
    const [attempt, reviews, exchanges] = await Promise.all([
      getLatestAttempt(client, auth.user.id, target.id),
      getReviewsForTarget(createSupabaseReviewStore(client), auth.user.id, target.id),
      listQaHistory(client, target.id),
    ]);
    const markdown = analysisToMarkdown({
      target,
      ingestion: summarizeAttempt(attempt),
      reviews,
      exchanges,
      exportedAt: new Date(),
    });

    return new Response(markdown, {
      status: 200,
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Type": "text/markdown; charset=utf-8",
        "Content-Disposition": `attachment; filename="${exportFilename(
          target.name,
          target.id,
          "analysis-markdown",
        )}"`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof TargetNotFoundError) return targetNotFoundResponse();
    logFailure("export-analysis-markdown", error);
    return errorResponse(
      500,
      "ANALYSIS_EXPORT_FAILED",
      "We couldn't export this analysis. Please try again.",
    );
  }
}
