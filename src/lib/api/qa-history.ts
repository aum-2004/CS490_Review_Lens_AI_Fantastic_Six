import { z } from "zod";
import { parseCitedReviewIds } from "@/lib/qa/citations";
import { ReviewQuestionError } from "./review-questions";

const exchangeSchema = z
  .object({
    id: z.uuid(),
    question: z.string().trim().min(1).max(2000),
    outcome: z.enum(["answered", "insufficient_evidence", "out_of_scope"]),
    answer: z.string().min(1),
    citedReviewIds: z.array(z.string()),
    createdAt: z.string().refine((value) => Number.isFinite(Date.parse(value))),
  })
  .refine((exchange) => parseCitedReviewIds(exchange.citedReviewIds, exchange.outcome) !== null);

export type SavedQaExchange = z.infer<typeof exchangeSchema>;

/** The endpoint verifies ownership; the client also rejects a mismatched target envelope. */
export async function loadQaHistory(
  targetId: string,
  signal: AbortSignal,
): Promise<SavedQaExchange[]> {
  const message = "We couldn't load the Q&A history. Please try again.";
  try {
    const response = await fetch(
      `/api/analysis-targets/${encodeURIComponent(targetId)}/questions`,
      {
        credentials: "same-origin",
        cache: "no-store",
        signal,
      },
    );
    if (response.status === 401) {
      throw new ReviewQuestionError(
        "AUTHENTICATION_REQUIRED",
        "Please sign in again to view Q&A history.",
      );
    }
    if (!response.ok) throw new Error();
    const parsed = z
      .object({
        success: z.literal(true),
        data: z.object({
          targetId: z.literal(targetId),
          exchanges: z.array(exchangeSchema).max(200),
        }),
      })
      .safeParse(await response.json());
    if (!parsed.success) throw new Error();
    const exchanges = parsed.data.data.exchanges;
    if (new Set(exchanges.map(({ id }) => id)).size !== exchanges.length) throw new Error();
    // Keep database precision and its ID tie-break order; do not re-sort timestamps in JS.
    return exchanges;
  } catch (error) {
    if (error instanceof ReviewQuestionError) throw error;
    throw new ReviewQuestionError("FAILED", message);
  }
}
