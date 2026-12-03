import { ResponseController } from "@/components/review-responses/response-controller";
import {
  createReviewResponse,
  deleteReviewResponse,
  loadReviewResponses,
  updateReviewResponse,
  ReviewResponseError,
} from "@/lib/api/review-responses";
import type { ReviewResponse } from "@/types/review-response";
import type { ReviewDisplay } from "@/components/reviews/ReviewList";

jest.mock("@/lib/api/review-responses", () => ({
  ...jest.requireActual("@/lib/api/review-responses"),
  loadReviewResponses: jest.fn(),
  createReviewResponse: jest.fn(),
  updateReviewResponse: jest.fn(),
  deleteReviewResponse: jest.fn(),
}));

const reviews: ReviewDisplay[] = [
  { id: "review-a", text: "Good bread", rating: 5, reviewerName: null, reviewDate: null },
  { id: "review-b", text: "Long queue", rating: 3, reviewerName: null, reviewDate: null },
];
const saved: ReviewResponse = {
  id: "response-a",
  analysisTargetId: "target-a",
  reviewId: "review-a",
  responseText: "Thank you",
  status: "draft",
  createdAt: "2026-12-02T00:00:00Z",
  updatedAt: "2026-12-02T00:00:00Z",
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const load = jest.mocked(loadReviewResponses);
const create = jest.mocked(createReviewResponse);
const update = jest.mocked(updateReviewResponse);
const remove = jest.mocked(deleteReviewResponse);
const tick = async () => {
  await Promise.resolve();
  await Promise.resolve();
};
let controller: ResponseController;
beforeEach(() => {
  jest.resetAllMocks();
  load.mockResolvedValue([]);
  controller = new ResponseController("target-a");
  controller.setReviews(reviews);
});
afterEach(() => controller.stop());
async function start(rows: ReviewResponse[] = []) {
  load.mockResolvedValueOnce(rows);
  controller.start();
  await tick();
}

it("does not load or select before activation; loads the full collection and notifies subscribers", async () => {
  const listener = jest.fn();
  const unsubscribe = controller.subscribe(listener);
  controller.select("review-a");
  await controller.reload();
  expect(load).not.toHaveBeenCalled();
  await start([saved]);
  expect(controller.getSnapshot()).toMatchObject({ responses: [saved], loadState: "ready" });
  expect(listener).toHaveBeenCalled();
  unsubscribe();
  controller.select("unknown");
  expect(controller.getSnapshot().selectedReviewId).toBeNull();
  controller.select("review-a");
  controller.select("review-b");
  expect(controller.getSnapshot().selectedReviewId).toBe("review-a");
  controller.close();
  expect(controller.getSnapshot().selectedReviewId).toBeNull();
});

it("creates, edits, changes status, and deletes using only server-confirmed state", async () => {
  await start();
  const pending = deferred<ReviewResponse>();
  create.mockReturnValueOnce(pending.promise);
  const creating = controller.save("review-a", "Thank you");
  expect(controller.getSnapshot().responses).toEqual([]);
  expect(controller.getSnapshot().pending).toBe(true);
  controller.select("review-b");
  controller.close();
  await expect(controller.save("review-b", "Duplicate click")).rejects.toThrow();
  await controller.retry();
  expect(create).toHaveBeenCalledTimes(1);
  pending.resolve(saved);
  await creating;
  expect(create).toHaveBeenCalledWith(
    "target-a",
    { reviewId: "review-a", responseText: "Thank you" },
    expect.any(AbortSignal),
  );
  const posted = { ...saved, status: "manually_posted" as const };
  update.mockResolvedValueOnce(posted);
  await controller.changeStatus("review-a", "manually_posted");
  expect(update).toHaveBeenLastCalledWith(
    "target-a",
    saved.id,
    { status: "manually_posted" },
    expect.any(AbortSignal),
  );
  const edited = { ...saved, responseText: "Updated", updatedAt: "2026-12-02T01:00:00Z" };
  update.mockResolvedValueOnce(edited);
  await controller.save("review-a", "Updated");
  expect(update).toHaveBeenLastCalledWith(
    "target-a",
    saved.id,
    { responseText: "Updated" },
    expect.any(AbortSignal),
  );
  expect(controller.getSnapshot().responses).toEqual([edited]);
  remove.mockResolvedValueOnce();
  await controller.remove("review-a");
  expect(remove).toHaveBeenCalledWith("target-a", saved.id, expect.any(AbortSignal));
  expect(controller.getSnapshot().responses).toEqual([]);
  expect(reviews).toHaveLength(2);
});

it.each([
  [[{ ...saved, analysisTargetId: "foreign" }]],
  [[{ ...saved, reviewId: "orphan" }]],
  [[saved, saved]],
  [[saved, { ...saved, id: "different" }]],
])("rejects inconsistent response lists without presenting unanswered reviews", async (rows) => {
  await start(rows);
  expect(controller.getSnapshot().loadState).toBe("error");
  expect(controller.getSnapshot().responses).toEqual([]);
  controller.select("review-a");
  expect(controller.getSnapshot().selectedReviewId).toBeNull();
  await expect(controller.save("review-a", "No")).rejects.toThrow();
  expect(create).not.toHaveBeenCalled();
});

it("rejects unavailable reviews and missing saved records", async () => {
  await start();
  await expect(controller.save("missing", "No")).rejects.toThrow();
  await expect(controller.remove("review-a")).rejects.toThrow();
  await expect(controller.changeStatus("review-a", "draft")).rejects.toThrow();
  expect(remove).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
});

it("load failure has a safe error and retry restores authoritative state", async () => {
  load.mockRejectedValueOnce(new Error("private database diagnostic"));
  controller.start();
  await tick();
  expect(controller.getSnapshot().error).not.toContain("private");
  expect(controller.getSnapshot().loadState).toBe("error");
  load.mockResolvedValueOnce([saved]);
  await controller.retry();
  expect(controller.getSnapshot()).toMatchObject({
    responses: [saved],
    loadState: "ready",
    error: null,
  });
});

it("a newer retry ignores an older load even when transport ignores abort", async () => {
  const old = deferred<ReviewResponse[]>();
  load.mockReturnValueOnce(old.promise);
  controller.start();
  const signal = load.mock.calls[0][1]!;
  load.mockResolvedValueOnce([saved]);
  await controller.retry();
  old.resolve([]);
  await tick();
  expect(signal.aborted).toBe(true);
  expect(controller.getSnapshot().responses).toEqual([saved]);
});

it("a late failed read cannot replace a successful mutation", async () => {
  const old = deferred<ReviewResponse[]>();
  load.mockReturnValueOnce(old.promise);
  controller.start();
  load.mockResolvedValueOnce([]);
  await controller.retry();
  create.mockResolvedValueOnce(saved);
  await controller.save("review-a", "Thank you");
  old.reject(new Error("late failure"));
  await tick();
  expect(controller.getSnapshot()).toMatchObject({
    responses: [saved],
    error: null,
    loadState: "ready",
  });
});

it.each(["RESPONSE_EXISTS", "REVIEW_NOT_FOUND", "RESPONSE_NOT_FOUND", "NETWORK_ERROR"] as const)(
  "rejects %s callbacks, preserves selection, and reconciles the list",
  async (code) => {
    await start();
    controller.select("review-a");
    create.mockRejectedValueOnce(
      new ReviewResponseError(code, 409, "Do not display this diagnostic"),
    );
    load.mockResolvedValueOnce([saved]);
    await expect(controller.save("review-a", "My unsaved text")).rejects.toThrow();
    expect(controller.getSnapshot()).toMatchObject({
      responses: [saved],
      pending: false,
      selectedReviewId: "review-a",
      loadState: "ready",
    });
    expect(controller.getSnapshot().error).not.toContain("diagnostic");
  },
);

it.each([
  { ...saved, reviewId: "review-b" },
  { ...saved, analysisTargetId: "foreign" },
])("rejects a returned row with an incorrect association", async (row) => {
  await start();
  create.mockResolvedValueOnce(row);
  await expect(controller.save("review-a", "Text")).rejects.toThrow();
  expect(controller.getSnapshot().responses).toEqual([]);
});

it("rejects an update that changes the response identity", async () => {
  await start([saved]);
  update.mockResolvedValueOnce({ ...saved, id: "other" });
  load.mockResolvedValueOnce([saved]);
  await expect(controller.save("review-a", "Text")).rejects.toThrow();
  expect(controller.getSnapshot().responses).toEqual([saved]);
});

it("failed deletion never speculatively removes the saved response", async () => {
  await start([saved]);
  remove.mockRejectedValueOnce(new Error("offline"));
  load.mockRejectedValueOnce(new Error("offline"));
  await expect(controller.remove("review-a")).rejects.toThrow();
  expect(controller.getSnapshot()).toMatchObject({ responses: [saved], loadState: "error" });
});

it.each(["load", "mutation"])(
  "clears all private state on authentication failure during %s",
  async (operation) => {
    const error = new ReviewResponseError("AUTHENTICATION_REQUIRED", 401, "Expired");
    if (operation === "load") {
      load.mockRejectedValueOnce(error);
      controller.start();
      await tick();
    } else {
      await start([saved]);
      update.mockRejectedValueOnce(error);
      await expect(controller.save("review-a", "Text")).rejects.toThrow();
    }
    expect(controller.getSnapshot()).toMatchObject({
      responses: [],
      selectedReviewId: null,
      authenticationRequired: true,
    });
    await controller.retry();
  },
);

it("gives an unavailable target a safe load error", async () => {
  load.mockRejectedValueOnce(new ReviewResponseError("TARGET_NOT_FOUND", 404, "Private"));
  controller.start();
  await tick();
  expect(controller.getSnapshot().error).toContain("My Targets");
});

it("clears cached rows and the selected editor when a mutation reports the target unavailable", async () => {
  await start([saved]);
  controller.select("review-a");
  update.mockRejectedValueOnce(new ReviewResponseError("TARGET_NOT_FOUND", 404, "Private"));
  await expect(controller.save("review-a", "Unsaved")).rejects.toMatchObject({
    code: "TARGET_NOT_FOUND",
  });
  expect(controller.getSnapshot()).toMatchObject({
    responses: [],
    selectedReviewId: null,
    loadState: "error",
    pending: false,
  });
  expect(load).toHaveBeenCalledTimes(1);
});

it("unmount aborts an in-flight load and a late result cannot restore private state", async () => {
  const pending = deferred<ReviewResponse[]>();
  load.mockReturnValueOnce(pending.promise);
  controller.start();
  const signal = load.mock.calls[0][1]!;
  controller.stop();
  pending.resolve([saved]);
  await tick();
  expect(signal.aborted).toBe(true);
  expect(controller.getSnapshot().responses).toEqual([]);
});

it("unmount aborts a write and rejects the abandoned callback", async () => {
  await start();
  const pending = deferred<ReviewResponse>();
  create.mockReturnValueOnce(pending.promise);
  const writing = controller.save("review-a", "Text");
  const rejection = expect(writing).rejects.toMatchObject({ name: "AbortError" });
  const signal = create.mock.calls[0][2]!;
  controller.stop();
  pending.resolve(saved);
  await rejection;
  expect(signal.aborted).toBe(true);
  expect(controller.getSnapshot()).toMatchObject({ responses: [], pending: false });
});

it("reconciles same-target refresh without dropping the selected retained review", async () => {
  await start([saved]);
  controller.select("review-a");
  load.mockResolvedValueOnce([saved]);
  controller.setReviews([...reviews, { ...reviews[0], id: "review-c" }]);
  await tick();
  expect(controller.getSnapshot()).toMatchObject({
    selectedReviewId: "review-a",
    responses: [saved],
  });
  load.mockResolvedValueOnce([]);
  controller.setReviews([reviews[1]]);
  await tick();
  expect(controller.getSnapshot().selectedReviewId).toBeNull();
});

it("queues a response reload after a refresh during a retained-review write", async () => {
  await start();
  const pending = deferred<ReviewResponse>();
  create.mockReturnValueOnce(pending.promise);
  const writing = controller.save("review-a", "Text");
  controller.setReviews([...reviews]);
  load.mockResolvedValueOnce([saved]);
  pending.resolve(saved);
  await writing;
  expect(controller.getSnapshot()).toMatchObject({
    loadState: "ready",
    responses: [saved],
    pending: false,
  });
});

it("removing a review during its write rejects reconciliation and never reattaches it", async () => {
  await start();
  const pending = deferred<ReviewResponse>();
  create.mockReturnValueOnce(pending.promise);
  const writing = controller.save("review-a", "Text");
  controller.setReviews([reviews[1]]);
  pending.resolve(saved);
  await expect(writing).rejects.toThrow();
  expect(controller.getSnapshot().responses).toEqual([]);
});
