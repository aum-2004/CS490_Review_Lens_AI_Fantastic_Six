export type ResponseStatus = "draft" | "ready_to_post" | "manually_posted";

export type ReviewResponse = {
  id: string;
  analysisTargetId: string;
  reviewId: string;
  responseText: string;
  status: ResponseStatus;
  createdAt: string;
  updatedAt: string;
};

export type ResponseStatusFilter = "all" | "none" | ResponseStatus;

export type CreateReviewResponseInput = {
  reviewId: string;
  responseText: string;
};

export type UpdateReviewResponseInput =
  { responseText: string; status?: never } | { status: ResponseStatus; responseText?: never };

export type ReviewResponseList = {
  targetId: string;
  responses: ReviewResponse[];
  nextCursor: string | null;
};

export type ReviewResponseMutationResult = {
  targetId: string;
  response: ReviewResponse;
};

export type ReviewResponseErrorCode =
  | "AUTHENTICATION_REQUIRED"
  | "TARGET_NOT_FOUND"
  | "REVIEW_NOT_FOUND"
  | "RESPONSE_NOT_FOUND"
  | "RESPONSE_EXISTS"
  | "INVALID_CURSOR"
  | "VALIDATION_ERROR"
  | "NETWORK_ERROR"
  | "UNEXPECTED_ERROR";

export interface ReviewResponseError extends Error {
  readonly name: "ReviewResponseError";
  readonly code: ReviewResponseErrorCode;
  readonly status: number | null;
  readonly message: string;
}
