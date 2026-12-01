import type { NextRequest } from "next/server";

import { reviewsToCsv } from "@/lib/reviews/reviews-to-csv";
import { exportFilename } from "@/lib/exports/export-filenames";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  getOwnedTargetOrThrow,
  TargetNotFoundError,
} from "@/services/analysis-targets/target-ownership";
import { requireApiUser } from "@/services/auth/access-control";
import { getReviewsForTarget } from "@/services/reviews/review-service";
import { createSupabaseReviewStore } from "@/services/reviews/supabase-review-store";

import { errorResponse, logFailure, targetNotFoundResponse } from "../../responses";

export async function GET(
  _request: NextRequest,
  ctx: RouteContext<"/api/analysis-targets/[targetId]/reviews/export">,
) {
  const auth = await requireApiUser();
  if (auth.response) return auth.response;
  const { targetId } = await ctx.params;

  try {
    const client = await createSupabaseServerClient(true);
    const target = await getOwnedTargetOrThrow(client, targetId, auth.user.id);
    // This authorized service reads every stable, paginated review before CSV generation starts.
    // A failed page rejects the full read, so no partial download can be returned.
    const reviews = await getReviewsForTarget(
      createSupabaseReviewStore(client),
      auth.user.id,
      target.id,
    );
    const filename = exportFilename(target.name, target.id, "reviews-csv");

    return new Response(reviewsToCsv(reviews), {
      status: 200,
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof TargetNotFoundError) return targetNotFoundResponse();
    logFailure("export-reviews", error);
    return errorResponse(
      500,
      "REVIEWS_EXPORT_FAILED",
      "We couldn't export these reviews. Please try again.",
    );
  }
}
