import {
  QUESTION_REQUIRED_MESSAGE,
  QUESTION_LENGTH_MESSAGE,
} from "@/lib/validation/review-question";
import { parseCitedReviewIds } from "@/lib/qa/citations";

export type ReviewAnswer = {
  targetId: string;
  outcome: "answered" | "insufficient_evidence" | "out_of_scope";
  answer: string;
  /** Server-validated review IDs; empty for non-answers. Never displayed raw. */
  citedReviewIds: string[];
  /**
   * S3-006: false only when the server answered but could not save the exchange to the
   * analysis's Q&A history. Absent or true means saved.
   */
  historySaved?: boolean;
  /** S3-006: true when the exchange was not saved because the history is at its limit. */
  historyFull?: boolean;
  /** Identity of the persisted exchange, used to avoid displaying the latest answer twice. */
  historyId?: string;
};

export class ReviewQuestionError extends Error {
  constructor(
    public readonly code: "AUTHENTICATION_REQUIRED" | "UNAVAILABLE" | "FAILED",
    message: string,
    public readonly fieldErrors?: { question: string },
  ) {
    super(message);
    this.name = "ReviewQuestionError";
  }
}

/** Target-scoped integration contract; ownership must be enforced by the backend. */
export async function askReviewQuestion(
  targetId: string,
  question: string,
  signal: AbortSignal,
): Promise<ReviewAnswer> {
  let response: Response;
  try {
    response = await fetch(`/api/analysis-targets/${encodeURIComponent(targetId)}/questions`, {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question }),
      signal,
    });
  } catch {
    throw new ReviewQuestionError(
      "FAILED",
      signal.aborted
        ? "The question request was interrupted or took too long. Please try again."
        : "We couldn't reach ReviewLens. Check your connection and try again.",
    );
  }

  if (response.status === 401) {
    throw new ReviewQuestionError(
      "AUTHENTICATION_REQUIRED",
      "Please sign in again to ask questions.",
    );
  }
  if (response.status === 403 || response.status === 404) {
    throw new ReviewQuestionError(
      "UNAVAILABLE",
      "Questions are unavailable for this target. Return to My Targets or try again later.",
    );
  }
  if (!response.ok) {
    // Translate only known codes to local copy; never display arbitrary server text.
    const messages: Record<string, string> = {
      NO_REVIEW_DATA: "No saved reviews are available for this target. Complete ingestion first.",
      REVIEW_CONTEXT_TOO_LARGE:
        "This target's saved reviews exceed the supported Q&A context size. They remain saved and available for browsing and export.",
      REVIEW_CONTEXT_UNAVAILABLE:
        "We couldn't load the saved reviews for this question. Please try again.",
      REQUEST_TOO_LARGE:
        "This question is too long to analyze with these reviews. Try a shorter question.",
      QA_REQUEST_TOO_LARGE:
        "This question is too long to analyze with these reviews. Try a shorter question.",
      QA_DISABLED: "Review Q&A is temporarily unavailable. Please try again later.",
      QA_DAILY_LIMIT:
        "You've reached the limit of 30 questions in 24 hours. Please try again later.",
      QA_QUOTA_UNAVAILABLE: "Question limits are temporarily unavailable. Please try again later.",
      MODEL_TIMEOUT: "The answer took too long. Please try again.",
      MODEL_RATE_LIMITED: "Too many questions right now. Please try again shortly.",
    };
    let message: string | undefined;
    let fieldErrors: { question: string } | undefined;
    try {
      const payload = await response.json();
      const code: unknown = payload?.error?.code;
      if (typeof code === "string" && Object.hasOwn(messages, code)) message = messages[code];
      const questionError: unknown = payload?.error?.fieldErrors?.question;
      if (
        response.status === 400 &&
        code === "INVALID_QUESTION" &&
        (questionError === QUESTION_REQUIRED_MESSAGE || questionError === QUESTION_LENGTH_MESSAGE)
      ) {
        fieldErrors = { question: questionError };
      }
    } catch {
      // A missing or unreadable error envelope uses the generic safe message.
    }
    throw new ReviewQuestionError(
      "FAILED",
      message ?? "ReviewLens couldn't answer your question. Please try again later.",
      fieldErrors,
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    // Never show raw server/provider diagnostics.
  }
  if (
    typeof payload === "object" &&
    payload !== null &&
    "success" in payload &&
    payload.success === true &&
    "data" in payload
  ) {
    const data = payload.data;
    if (
      typeof data === "object" &&
      data !== null &&
      "targetId" in data &&
      data.targetId === targetId &&
      "outcome" in data &&
      ["answered", "insufficient_evidence", "out_of_scope"].includes(String(data.outcome)) &&
      "answer" in data &&
      typeof data.answer === "string" &&
      data.answer.trim()
    ) {
      const citedReviewIds = parseCitedReviewIds(
        "citedReviewIds" in data ? data.citedReviewIds : undefined,
        String(data.outcome),
      );
      if (citedReviewIds) {
        return {
          targetId: data.targetId,
          outcome: data.outcome as ReviewAnswer["outcome"],
          answer: data.answer,
          citedReviewIds,
          ...historyStatus(data),
        };
      }
    }
  }
  throw new ReviewQuestionError(
    "FAILED",
    "ReviewLens returned an unexpected response. Please try again.",
  );
}

/** Preserve a saved exchange's identity and flag only explicit persistence failures. */
function historyStatus(
  data: object,
): Pick<ReviewAnswer, "historySaved" | "historyFull" | "historyId"> {
  if (
    "history" in data &&
    typeof data.history === "object" &&
    data.history !== null &&
    "saved" in data.history &&
    data.history.saved === true &&
    "id" in data.history &&
    typeof data.history.id === "string"
  ) {
    return { historyId: data.history.id };
  }
  if (
    !("history" in data) ||
    typeof data.history !== "object" ||
    data.history === null ||
    !("saved" in data.history) ||
    data.history.saved !== false
  ) {
    return {};
  }
  const full = "reason" in data.history && data.history.reason === "QA_HISTORY_FULL";
  return full ? { historySaved: false, historyFull: true } : { historySaved: false };
}
