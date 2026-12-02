import { TargetNotFoundError } from "@/services/analysis-targets/target-ownership";
import { ReviewResponseStoreError } from "@/services/review-responses/review-response-store";
import type { ResponseRequestFailure } from "@/services/review-responses/response-request";
import { errorResponse, logFailure, targetNotFoundResponse } from "../responses";

/**
 * S3-G-003: the error responses shared by the review-response routes. Every one has private
 * no-store headers, and none includes SQL, ids, response text or provider details.
 */

export function forbiddenOriginResponse() {
  return errorResponse(403, "FORBIDDEN", "This request is not allowed.");
}

export function invalidCursorResponse() {
  return errorResponse(
    400,
    "INVALID_CURSOR",
    "The response list changed or the link is invalid. Reload the responses.",
  );
}

export function requestFailureResponse(failure: ResponseRequestFailure) {
  return errorResponse(400, failure.code, failure.message, failure.fieldErrors);
}

/** Maps a thrown error to its safe response and logs only the operation and category. */
export function responseFailure(operation: string, error: unknown, fallbackMessage: string) {
  logFailure(operation, error);
  if (error instanceof TargetNotFoundError) return targetNotFoundResponse();
  if (error instanceof ReviewResponseStoreError) {
    switch (error.code) {
      case "TARGET_NOT_FOUND":
        return targetNotFoundResponse();
      case "REVIEW_NOT_FOUND":
        return errorResponse(404, "REVIEW_NOT_FOUND", "Review not found.");
      case "RESPONSE_NOT_FOUND":
        return errorResponse(404, "RESPONSE_NOT_FOUND", "Response not found.");
      case "RESPONSE_EXISTS":
        return errorResponse(409, "RESPONSE_EXISTS", "This review already has a response.");
      case "INVALID_RESPONSE_TEXT": {
        const message = "The response text can't be saved.";
        return errorResponse(400, error.code, message, { responseText: message });
      }
      case "INVALID_RESPONSE_STATUS": {
        const message = "Choose draft, ready to post or manually posted.";
        return errorResponse(400, error.code, message, { status: message });
      }
    }
  }
  return errorResponse(500, "REVIEW_RESPONSES_FAILED", fallbackMessage);
}
