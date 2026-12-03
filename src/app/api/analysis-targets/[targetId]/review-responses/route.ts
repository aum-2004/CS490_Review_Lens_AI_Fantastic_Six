import type { NextRequest } from "next/server";
import { requireApiUser } from "@/services/auth/access-control";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getOwnedTargetOrThrow } from "@/services/analysis-targets/target-ownership";
import { decodeResponseCursor } from "@/services/review-responses/response-cursor";
import {
  parseCreateResponse,
  readResponseJson,
} from "@/services/review-responses/response-request";
import {
  createReviewResponse,
  listReviewResponsePage,
} from "@/services/review-responses/review-response-store";
import { successResponse } from "../responses";
import { browserOriginAllowed } from "../request-origin";
import {
  forbiddenOriginResponse,
  invalidCursorResponse,
  requestFailureResponse,
  responseFailure,
} from "./response-errors";

/**
 * S3-G-003: one page of the analysis's review responses, oldest first. Each page is authorized on
 * its own: the session and target ownership are checked before the cursor is even decoded, and the
 * cursor only says where to continue, never who may read.
 */
export async function GET(
  request: NextRequest,
  ctx: RouteContext<"/api/analysis-targets/[targetId]/review-responses">,
) {
  const auth = await requireApiUser();
  if (auth.response) return auth.response;
  const { targetId } = await ctx.params;
  try {
    const client = await createSupabaseServerClient();
    const target = await getOwnedTargetOrThrow(client, targetId, auth.user.id);
    const cursors = request.nextUrl.searchParams.getAll("cursor");
    let cursor = null;
    if (cursors.length > 0) {
      cursor = cursors.length === 1 ? decodeResponseCursor(cursors[0], target.id) : null;
      if (!cursor) return invalidCursorResponse();
    }
    return successResponse(200, await listReviewResponsePage(client, target.id, cursor));
  } catch (error) {
    return responseFailure(
      "list-review-responses",
      error,
      "We couldn't load the responses. Please try again.",
    );
  }
}

/** S3-G-003: creates the draft response for one review of the analysis (G-BR-004, G-BR-006). */
export async function POST(
  request: NextRequest,
  ctx: RouteContext<"/api/analysis-targets/[targetId]/review-responses">,
) {
  const auth = await requireApiUser();
  if (auth.response) return auth.response;
  if (!browserOriginAllowed(request)) return forbiddenOriginResponse();
  const { targetId } = await ctx.params;
  try {
    const client = await createSupabaseServerClient(true);
    // Ownership first: nothing about the body is read or reported for a foreign target.
    const target = await getOwnedTargetOrThrow(client, targetId, auth.user.id);
    const body = await readResponseJson(request);
    if (!body.ok) return requestFailureResponse(body.failure);
    const input = parseCreateResponse(body.value);
    if (!input.ok) return requestFailureResponse(input.failure);
    const response = await createReviewResponse(
      client,
      target.id,
      input.value.reviewId,
      input.value.responseText,
    );
    return successResponse(201, { targetId: target.id, response });
  } catch (error) {
    return responseFailure(
      "create-review-response",
      error,
      "We couldn't save the response. Please try again.",
    );
  }
}
