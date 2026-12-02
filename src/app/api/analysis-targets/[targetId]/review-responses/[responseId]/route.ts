import type { NextRequest } from "next/server";
import { requireApiUser } from "@/services/auth/access-control";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getOwnedTargetOrThrow } from "@/services/analysis-targets/target-ownership";
import { CANONICAL_UUID } from "@/services/review-responses/response-cursor";
import {
  parseUpdateResponse,
  readResponseJson,
} from "@/services/review-responses/response-request";
import {
  deleteReviewResponse,
  updateReviewResponse,
} from "@/services/review-responses/review-response-store";
import { errorResponse, successResponse } from "../../responses";
import { browserOriginAllowed } from "../../request-origin";
import {
  forbiddenOriginResponse,
  requestFailureResponse,
  responseFailure,
} from "../response-errors";

const responseNotFound = () => errorResponse(404, "RESPONSE_NOT_FOUND", "Response not found.");

/**
 * S3-G-003: changes exactly the text or the status of one response. A text change returns the
 * response to draft (the database decides, and the stored row is returned).
 */
export async function PATCH(
  request: NextRequest,
  ctx: RouteContext<"/api/analysis-targets/[targetId]/review-responses/[responseId]">,
) {
  const auth = await requireApiUser();
  if (auth.response) return auth.response;
  if (!browserOriginAllowed(request)) return forbiddenOriginResponse();
  const { targetId, responseId } = await ctx.params;
  try {
    const client = await createSupabaseServerClient(true);
    const target = await getOwnedTargetOrThrow(client, targetId, auth.user.id);
    if (!CANONICAL_UUID.test(responseId)) return responseNotFound();
    const body = await readResponseJson(request);
    if (!body.ok) return requestFailureResponse(body.failure);
    const change = parseUpdateResponse(body.value);
    if (!change.ok) return requestFailureResponse(change.failure);
    const response = await updateReviewResponse(client, target.id, responseId, change.value);
    return successResponse(200, { targetId: target.id, response });
  } catch (error) {
    return responseFailure(
      "update-review-response",
      error,
      "We couldn't update the response. Please try again.",
    );
  }
}

/** S3-G-003: deletes one response. The review is kept (G-BR-010). The body is ignored. */
export async function DELETE(
  request: NextRequest,
  ctx: RouteContext<"/api/analysis-targets/[targetId]/review-responses/[responseId]">,
) {
  const auth = await requireApiUser();
  if (auth.response) return auth.response;
  if (!browserOriginAllowed(request)) return forbiddenOriginResponse();
  const { targetId, responseId } = await ctx.params;
  try {
    const client = await createSupabaseServerClient(true);
    const target = await getOwnedTargetOrThrow(client, targetId, auth.user.id);
    if (!CANONICAL_UUID.test(responseId)) return responseNotFound();
    await deleteReviewResponse(client, target.id, responseId);
    return successResponse(200, { targetId: target.id, responseId });
  } catch (error) {
    return responseFailure(
      "delete-review-response",
      error,
      "We couldn't delete the response. Please try again.",
    );
  }
}
