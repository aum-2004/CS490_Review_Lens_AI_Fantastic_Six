import {
  createReviewResponse,
  deleteReviewResponse,
  loadReviewResponses,
  updateReviewResponse,
} from "@/lib/api/review-responses";
import type { ReviewDisplay } from "@/components/reviews/ReviewList";
import type { ResponseStatus, ReviewResponse, ReviewResponseError } from "@/types/review-response";

export type ResponseSnapshot = {
  responses: ReviewResponse[];
  loadState: "loading" | "ready" | "error";
  pending: boolean;
  error: string | null;
  selectedReviewId: string | null;
  authenticationRequired: boolean;
};

const initialSnapshot = (): ResponseSnapshot => ({
  responses: [],
  loadState: "loading",
  pending: false,
  error: null,
  selectedReviewId: null,
  authenticationRequired: false,
});

function errorCode(error: unknown): ReviewResponseError["code"] | undefined {
  return error instanceof Error && error.name === "ReviewResponseError"
    ? (error as ReviewResponseError).code
    : undefined;
}

function cancelled() {
  return new DOMException("The response workspace is no longer current.", "AbortError");
}

/** One private collection per account/target. API clients independently validate all wire data. */
export class ResponseController {
  private snapshot = initialSnapshot();
  private listeners = new Set<() => void>();
  private active = false;
  private epoch = 0;
  private listRequest: AbortController | null = null;
  private mutationRequest: AbortController | null = null;
  private reviews: ReviewDisplay[] = [];
  private refreshAfterMutation = false;

  constructor(readonly targetId: string) {}

  getSnapshot = () => this.snapshot;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private publish(patch: Partial<ResponseSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  start = () => {
    this.active = true;
    void this.reload();
  };

  stop = () => {
    this.active = false;
    this.epoch += 1;
    this.listRequest?.abort();
    this.mutationRequest?.abort();
    this.listRequest = null;
    this.mutationRequest = null;
    this.refreshAfterMutation = false;
    // Activity cleanup, logout and unmount must not leave a usable private snapshot behind.
    this.publish(initialSnapshot());
  };

  setReviews = (reviews: ReviewDisplay[]) => {
    if (reviews === this.reviews) return;
    this.reviews = reviews;
    const selected = this.snapshot.selectedReviewId;
    if (selected && !reviews.some(({ id }) => id === selected)) {
      this.publish({
        selectedReviewId: null,
        error: "The selected review is no longer available. Reload the workspace to verify it.",
      });
    }
    if (!this.active) return;
    if (this.mutationRequest) {
      // Do not cancel a write merely because a retained review received refreshed source text.
      this.refreshAfterMutation = true;
      this.publish({ loadState: "loading" });
    } else {
      void this.reload();
    }
  };

  select = (reviewId: string) => {
    if (
      !this.active ||
      this.snapshot.pending ||
      this.snapshot.loadState !== "ready" ||
      this.snapshot.selectedReviewId ||
      !this.reviews.some(({ id }) => id === reviewId)
    )
      return;
    this.publish({ selectedReviewId: reviewId, error: null });
  };

  close = () => {
    if (!this.snapshot.pending) this.publish({ selectedReviewId: null, error: null });
  };

  private validateAssociations(rows: ReviewResponse[]) {
    const reviews = new Set(this.reviews.map(({ id }) => id));
    const ids = new Set<string>();
    const reviewIds = new Set<string>();
    for (const row of rows) {
      if (
        row.analysisTargetId !== this.targetId ||
        !reviews.has(row.reviewId) ||
        ids.has(row.id) ||
        reviewIds.has(row.reviewId)
      )
        throw new Error("Inconsistent response snapshot");
      ids.add(row.id);
      reviewIds.add(row.reviewId);
    }
  }

  private authenticateFailure(error: unknown): boolean {
    if (errorCode(error) !== "AUTHENTICATION_REQUIRED") return false;
    this.publish({
      ...initialSnapshot(),
      loadState: "error",
      authenticationRequired: true,
      error: "Please sign in to continue.",
    });
    return true;
  }

  private targetUnavailable(error: unknown): boolean {
    if (errorCode(error) !== "TARGET_NOT_FOUND") return false;
    this.publish({
      ...initialSnapshot(),
      loadState: "error",
      error: "This analysis is no longer available. Return to My Targets.",
    });
    return true;
  }

  reload = async (): Promise<void> => {
    if (!this.active || this.mutationRequest || this.snapshot.authenticationRequired) return;
    this.listRequest?.abort();
    const request = new AbortController();
    this.listRequest = request;
    const epoch = ++this.epoch;
    this.publish({ loadState: "loading" });
    try {
      const responses = await loadReviewResponses(this.targetId, request.signal);
      if (!this.active || request.signal.aborted || epoch !== this.epoch) return;
      this.validateAssociations(responses);
      this.publish({ responses, loadState: "ready" });
    } catch (error) {
      if (!this.active || request.signal.aborted || epoch !== this.epoch) return;
      if (!this.authenticateFailure(error) && !this.targetUnavailable(error))
        this.publish({
          loadState: "error",
          error:
            "We couldn't load a complete response list for these reviews. Try again, or reload the workspace.",
        });
    } finally {
      if (this.listRequest === request) this.listRequest = null;
    }
  };

  retry = async () => {
    if (this.mutationRequest) return;
    this.publish({ error: null });
    await this.reload();
  };

  private async mutate(
    reviewId: string,
    operation: (
      current: ReviewResponse | undefined,
      signal: AbortSignal,
    ) => Promise<ReviewResponse | null>,
  ): Promise<void> {
    if (!this.active || this.mutationRequest || this.snapshot.loadState !== "ready") {
      throw new Error("Wait for the current response operation to finish.");
    }
    if (!this.reviews.some(({ id }) => id === reviewId)) throw new Error("Review unavailable");
    this.listRequest?.abort();
    const request = new AbortController();
    this.mutationRequest = request;
    const epoch = ++this.epoch;
    const current = this.snapshot.responses.find((row) => row.reviewId === reviewId);
    this.publish({ pending: true, error: null });
    let recover = false;
    try {
      const saved = await operation(current, request.signal);
      if (!this.active || request.signal.aborted || epoch !== this.epoch) throw cancelled();
      if (saved && (saved.reviewId !== reviewId || (current && saved.id !== current.id))) {
        recover = true;
        throw new Error("Response association changed");
      }
      const responses = this.snapshot.responses.filter((row) => row.reviewId !== reviewId);
      if (saved) responses.push(saved);
      this.validateAssociations(responses);
      this.publish({ responses });
    } catch (error) {
      if (!this.active || request.signal.aborted || epoch !== this.epoch) throw cancelled();
      const code = errorCode(error);
      recover = true;
      if (this.authenticateFailure(error) || this.targetUnavailable(error)) {
        recover = false;
      } else {
        this.publish({
          error:
            code === "RESPONSE_EXISTS"
              ? "A response was already saved for this review. We are reloading it; your draft is preserved."
              : code === "TARGET_NOT_FOUND" ||
                  code === "REVIEW_NOT_FOUND" ||
                  code === "RESPONSE_NOT_FOUND"
                ? "This review or response is no longer available. Verify the reloaded list before trying again."
                : "We couldn't confirm the response change. Your draft is preserved. Verify the reloaded list before trying again.",
        });
      }
      throw error;
    } finally {
      if (this.mutationRequest === request) {
        this.mutationRequest = null;
        if (this.active && epoch === this.epoch) {
          this.publish({ pending: false });
          const refresh = recover || this.refreshAfterMutation;
          this.refreshAfterMutation = false;
          if (refresh) await this.reload();
        }
      }
    }
  }

  save = (reviewId: string, responseText: string) =>
    this.mutate(reviewId, (current, signal) =>
      current
        ? updateReviewResponse(this.targetId, current.id, { responseText }, signal)
        : createReviewResponse(this.targetId, { reviewId, responseText }, signal),
    );

  remove = (reviewId: string) =>
    this.mutate(reviewId, async (current, signal) => {
      if (!current) throw new Error("Response unavailable");
      await deleteReviewResponse(this.targetId, current.id, signal);
      return null;
    });

  changeStatus = (reviewId: string, status: ResponseStatus) =>
    this.mutate(reviewId, (current, signal) => {
      if (!current) throw new Error("Response unavailable");
      return updateReviewResponse(this.targetId, current.id, { status }, signal);
    });
}
