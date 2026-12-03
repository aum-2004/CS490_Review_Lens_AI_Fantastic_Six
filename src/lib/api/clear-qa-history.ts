import { z } from "zod";

export type ClearQaHistoryErrorCode = "AUTHENTICATION_REQUIRED" | "TARGET_NOT_FOUND" | "FAILED";

/** S3-008: why a clear failed. The message is safe to show and never includes server details. */
export class ClearQaHistoryError extends Error {
  constructor(readonly code: ClearQaHistoryErrorCode) {
    super(
      code === "AUTHENTICATION_REQUIRED"
        ? "Please sign in again to clear the Q&A history."
        : code === "TARGET_NOT_FOUND"
          ? "This analysis is no longer available."
          : "We couldn't clear the Q&A history. Please try again.",
    );
    this.name = "ClearQaHistoryError";
  }
}

/**
 * S3-008: clears the analysis's saved Q&A history and returns how many exchanges were removed.
 * The endpoint checks the session and ownership; the client also rejects a response for another
 * analysis. Any failure throws ClearQaHistoryError, and the history is then unchanged.
 */
export async function clearQaHistory(targetId: string, signal: AbortSignal): Promise<number> {
  let response: Response;
  try {
    response = await fetch(`/api/analysis-targets/${encodeURIComponent(targetId)}/questions`, {
      method: "DELETE",
      credentials: "same-origin",
      cache: "no-store",
      signal,
    });
  } catch (cause) {
    if (signal.aborted) throw cause;
    throw new ClearQaHistoryError("FAILED");
  }
  if (response.status === 401) throw new ClearQaHistoryError("AUTHENTICATION_REQUIRED");
  if (response.status === 404) throw new ClearQaHistoryError("TARGET_NOT_FOUND");
  if (!response.ok) throw new ClearQaHistoryError("FAILED");
  const parsed = z
    .object({
      success: z.literal(true),
      data: z.object({
        targetId: z.literal(targetId),
        cleared: z.literal(true),
        removed: z.number().int().nonnegative(),
      }),
    })
    .safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw new ClearQaHistoryError("FAILED");
  return parsed.data.data.removed;
}
