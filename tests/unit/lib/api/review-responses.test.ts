/** @jest-environment node */

import {
  createReviewResponse,
  deleteReviewResponse,
  loadReviewResponses,
  ReviewResponseError,
  updateReviewResponse,
} from "@/lib/api/review-responses";
import type { ReviewResponse } from "@/types/review-response";

const TARGET_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_TARGET_ID = "22222222-2222-4222-8222-222222222222";
const RESPONSE_ID_1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const RESPONSE_ID_2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const RESPONSE_ID_3 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3";
const REVIEW_ID_1 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
const REVIEW_ID_2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";
const REVIEW_ID_3 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3";
const fetchMock = jest.fn();

function row(overrides: Partial<ReviewResponse> = {}): ReviewResponse {
  return {
    id: RESPONSE_ID_1,
    analysisTargetId: TARGET_ID,
    reviewId: REVIEW_ID_1,
    responseText: "Thank you for your feedback.",
    status: "draft",
    createdAt: "2026-12-01T12:00:00.000001Z",
    updatedAt: "2026-12-01T12:00:00.000001Z",
    ...overrides,
  };
}

function encodeCursor(response: ReviewResponse, targetId = TARGET_ID): string {
  return Buffer.from(
    JSON.stringify({ v: 1, targetId, createdAt: response.createdAt, id: response.id }),
    "utf8",
  ).toString("base64url");
}

function listPage(responses: ReviewResponse[], nextCursor: string | null, targetId = TARGET_ID) {
  return Response.json({ success: true, data: { targetId, responses, nextCursor } });
}

function mutation(response: ReviewResponse, status = 200, targetId = TARGET_ID) {
  return Response.json({ success: true, data: { targetId, response } }, { status });
}

beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock;
});

describe("loadReviewResponses", () => {
  test("collects every validated page without truncation and forwards request options", async () => {
    const first = row();
    const second = row({
      id: RESPONSE_ID_2,
      reviewId: REVIEW_ID_2,
      createdAt: "2026-12-01T12:00:00.000002Z",
      updatedAt: "2026-12-01T12:00:00.000002Z",
    });
    const third = row({
      id: RESPONSE_ID_3,
      reviewId: REVIEW_ID_3,
      createdAt: "2026-12-01T12:00:01Z",
      updatedAt: "2026-12-01T12:00:01Z",
    });
    const cursor = encodeCursor(second);
    const signal = new AbortController().signal;
    fetchMock
      .mockResolvedValueOnce(listPage([first, second], cursor))
      .mockResolvedValueOnce(listPage([third], null));

    await expect(loadReviewResponses(TARGET_ID, signal)).resolves.toEqual([first, second, third]);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      `/api/analysis-targets/${TARGET_ID}/review-responses`,
      { method: "GET", credentials: "same-origin", cache: "no-store", signal },
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      `/api/analysis-targets/${TARGET_ID}/review-responses?cursor=${encodeURIComponent(cursor)}`,
      { method: "GET", credentials: "same-origin", cache: "no-store", signal },
    );
  });

  test("returns a complete collection larger than one 100-row HTTP page", async () => {
    const responses = Array.from({ length: 150 }, (_, index) =>
      row({
        id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, "0")}`,
        reviewId: `bbbbbbbb-bbbb-4bbb-8bbb-${String(index).padStart(12, "0")}`,
        createdAt: "2026-12-01T12:00:00.123456Z",
        updatedAt: "2026-12-01T12:00:00.123456Z",
      }),
    );
    fetchMock
      .mockResolvedValueOnce(listPage(responses.slice(0, 100), encodeCursor(responses[99])))
      .mockResolvedValueOnce(listPage(responses.slice(100), null));

    const loaded = await loadReviewResponses(TARGET_ID);
    expect(loaded).toHaveLength(150);
    expect(loaded[0].id).toBe(responses[0].id);
    expect(loaded.at(-1)?.id).toBe(responses.at(-1)?.id);
  });

  test("rejects the whole collection when a later page fails", async () => {
    const first = row();
    fetchMock
      .mockResolvedValueOnce(listPage([first], encodeCursor(first)))
      .mockResolvedValueOnce(
        Response.json(
          { success: false, error: { code: "INVALID_CURSOR", message: "private detail" } },
          { status: 400 },
        ),
      );

    await expect(loadReviewResponses(TARGET_ID)).rejects.toMatchObject({
      name: "ReviewResponseError",
      code: "INVALID_CURSOR",
      status: 400,
      message: "Review responses changed while loading. Refresh and try again.",
    });
  });

  test.each([
    ["response ID", { id: RESPONSE_ID_1, reviewId: REVIEW_ID_2 }],
    ["review ID", { id: RESPONSE_ID_2, reviewId: REVIEW_ID_1 }],
  ])("rejects a cross-page duplicate %s", async (_label, overrides) => {
    const first = row();
    const duplicate = row({
      ...overrides,
      createdAt: "2026-12-01T12:00:00.000002Z",
      updatedAt: "2026-12-01T12:00:00.000002Z",
    });
    fetchMock
      .mockResolvedValueOnce(listPage([first], encodeCursor(first)))
      .mockResolvedValueOnce(listPage([duplicate], null));
    await expect(loadReviewResponses(TARGET_ID)).rejects.toMatchObject({
      code: "UNEXPECTED_ERROR",
    });
  });

  test("compares timestamps without losing fractional precision", async () => {
    const later = row({
      id: RESPONSE_ID_2,
      reviewId: REVIEW_ID_2,
      createdAt: "2026-12-01T12:00:00.000002Z",
      updatedAt: "2026-12-01T12:00:00.000002Z",
    });
    const earlier = row({ createdAt: "2026-12-01T12:00:00.000001Z" });
    fetchMock.mockResolvedValueOnce(listPage([later, earlier], null));
    await expect(loadReviewResponses(TARGET_ID)).rejects.toMatchObject({
      code: "UNEXPECTED_ERROR",
    });
  });

  test.each([
    ["wrong target", (first: ReviewResponse) => encodeCursor(first, OTHER_TARGET_ID)],
    ["padding", (first: ReviewResponse) => `${encodeCursor(first)}=`],
    ["oversized", () => "a".repeat(513)],
    [
      "noncanonical property order",
      (first: ReviewResponse) =>
        Buffer.from(
          JSON.stringify({ targetId: TARGET_ID, v: 1, createdAt: first.createdAt, id: first.id }),
        ).toString("base64url"),
    ],
  ])("rejects a malformed %s cursor before another request", async (_label, makeCursor) => {
    const first = row();
    fetchMock.mockResolvedValueOnce(listPage([first], makeCursor(first)));
    await expect(loadReviewResponses(TARGET_ID)).rejects.toMatchObject({
      code: "UNEXPECTED_ERROR",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("rejects repeated and non-advancing cursors", async () => {
    const first = row();
    const cursor = encodeCursor(first);
    fetchMock
      .mockResolvedValueOnce(listPage([first], cursor))
      .mockResolvedValueOnce(listPage([first], cursor));
    await expect(loadReviewResponses(TARGET_ID)).rejects.toMatchObject({
      code: "UNEXPECTED_ERROR",
    });
  });

  test("rejects an empty page with a non-null cursor and pages over 100 rows", async () => {
    const first = row();
    fetchMock.mockResolvedValueOnce(listPage([], encodeCursor(first)));
    await expect(loadReviewResponses(TARGET_ID)).rejects.toBeInstanceOf(ReviewResponseError);

    fetchMock.mockResolvedValueOnce(
      listPage(
        Array.from({ length: 101 }, (_, index) =>
          row({
            id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, "0")}`,
            reviewId: `bbbbbbbb-bbbb-4bbb-8bbb-${String(index).padStart(12, "0")}`,
            createdAt: `2026-12-01T12:00:${String(index).padStart(2, "0")}Z`,
          }),
        ),
        null,
      ),
    );
    await expect(loadReviewResponses(TARGET_ID)).rejects.toMatchObject({
      code: "UNEXPECTED_ERROR",
    });
  });

  test("preserves cancellation during pagination instead of wrapping it", async () => {
    const first = row();
    const controller = new AbortController();
    fetchMock.mockResolvedValueOnce(listPage([first], encodeCursor(first)));
    fetchMock.mockImplementationOnce(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    );
    const loading = loadReviewResponses(TARGET_ID, controller.signal);
    await Promise.resolve();
    await Promise.resolve();
    controller.abort();
    await expect(loading).rejects.toMatchObject({ name: "AbortError" });
  });

  test("maps network failures and rejects malformed or mismatched envelopes safely", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("secret network detail"));
    await expect(loadReviewResponses(TARGET_ID)).rejects.toMatchObject({
      code: "NETWORK_ERROR",
      status: null,
      message: "We couldn't reach ReviewLens. Check your connection and try again.",
    });

    fetchMock.mockResolvedValueOnce(listPage([], null, OTHER_TARGET_ID));
    await expect(loadReviewResponses(TARGET_ID)).rejects.toMatchObject({
      code: "UNEXPECTED_ERROR",
    });

    fetchMock.mockResolvedValueOnce(new Response("not json"));
    await expect(loadReviewResponses(TARGET_ID)).rejects.toMatchObject({
      code: "UNEXPECTED_ERROR",
    });
  });

  test("preserves cancellation after parsing the final page", async () => {
    const controller = new AbortController();
    const reason = new DOMException("navigation changed", "AbortError");
    const bytes = new TextEncoder().encode(
      JSON.stringify({
        success: true,
        data: { targetId: TARGET_ID, responses: [], nextCursor: null },
      }),
    );
    let readCount = 0;
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers(),
      body: {
        getReader: () => ({
          read: async () => {
            readCount += 1;
            if (readCount === 1) return { done: false, value: bytes };
            controller.abort(reason);
            return { done: true, value: undefined };
          },
        }),
      },
    } as Response);

    await expect(loadReviewResponses(TARGET_ID, controller.signal)).rejects.toBe(reason);
  });

  test("validates persisted text, statuses, timestamps, associations and exact shapes", async () => {
    const invalidRows = [
      row({ analysisTargetId: OTHER_TARGET_ID }),
      row({ responseText: " padded " }),
      row({ responseText: "\u200B\u2060" }),
      row({ responseText: "bad\u0000text" }),
      row({ responseText: "x".repeat(4_001) }),
      row({ status: "posted" as ReviewResponse["status"] }),
      row({ createdAt: "2026-02-30T00:00:00Z" }),
      { ...row(), extra: true },
    ];
    for (const invalid of invalidRows) {
      fetchMock.mockResolvedValueOnce(listPage([invalid as ReviewResponse], null));
      await expect(loadReviewResponses(TARGET_ID)).rejects.toMatchObject({
        code: "UNEXPECTED_ERROR",
      });
    }
  });
});

describe("response mutations", () => {
  test("creates, updates and deletes through encoded target-scoped URLs", async () => {
    const created = row({ responseText: "Emoji 👍\nSecond line" });
    fetchMock.mockResolvedValueOnce(mutation(created, 201));
    await expect(
      createReviewResponse(TARGET_ID, {
        reviewId: REVIEW_ID_1,
        responseText: "Emoji 👍\nSecond line",
      }),
    ).resolves.toEqual(created);
    expect(fetchMock).toHaveBeenLastCalledWith(
      `/api/analysis-targets/${TARGET_ID}/review-responses`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reviewId: REVIEW_ID_1, responseText: "Emoji 👍\nSecond line" }),
        credentials: "same-origin",
        cache: "no-store",
        signal: undefined,
      },
    );

    const updated = row({ status: "ready_to_post" });
    fetchMock.mockResolvedValueOnce(mutation(updated));
    await expect(
      updateReviewResponse(TARGET_ID, RESPONSE_ID_1, { status: "ready_to_post" }),
    ).resolves.toEqual(updated);

    fetchMock.mockResolvedValueOnce(
      Response.json({ success: true, data: { targetId: TARGET_ID, responseId: RESPONSE_ID_1 } }),
    );
    await expect(deleteReviewResponse(TARGET_ID, RESPONSE_ID_1)).resolves.toBeUndefined();
  });

  test("rejects wrong create association, update identity and delete identity", async () => {
    fetchMock.mockResolvedValueOnce(mutation(row({ reviewId: REVIEW_ID_2 }), 201));
    await expect(
      createReviewResponse(TARGET_ID, { reviewId: REVIEW_ID_1, responseText: "Valid" }),
    ).rejects.toMatchObject({ code: "UNEXPECTED_ERROR" });

    fetchMock.mockResolvedValueOnce(mutation(row({ id: RESPONSE_ID_2 })));
    await expect(
      updateReviewResponse(TARGET_ID, RESPONSE_ID_1, { responseText: "Changed" }),
    ).rejects.toMatchObject({ code: "UNEXPECTED_ERROR" });

    fetchMock.mockResolvedValueOnce(
      Response.json({ success: true, data: { targetId: TARGET_ID, responseId: RESPONSE_ID_2 } }),
    );
    await expect(deleteReviewResponse(TARGET_ID, RESPONSE_ID_1)).rejects.toMatchObject({
      code: "UNEXPECTED_ERROR",
    });
  });

  test.each([
    [401, "AUTHENTICATION_REQUIRED", "AUTHENTICATION_REQUIRED"],
    [404, "TARGET_NOT_FOUND", "TARGET_NOT_FOUND"],
    [404, "REVIEW_NOT_FOUND", "REVIEW_NOT_FOUND"],
    [404, "RESPONSE_NOT_FOUND", "RESPONSE_NOT_FOUND"],
    [409, "RESPONSE_EXISTS", "RESPONSE_EXISTS"],
    [400, "INVALID_CURSOR", "INVALID_CURSOR"],
    [400, "INVALID_RESPONSE", "VALIDATION_ERROR"],
    [500, "DATABASE_DETAIL", "UNEXPECTED_ERROR"],
  ])("maps HTTP %s/%s to the safe %s taxonomy", async (status, serverCode, expectedCode) => {
    fetchMock.mockResolvedValueOnce(
      Response.json(
        { success: false, error: { code: serverCode, message: "sensitive server diagnostic" } },
        { status },
      ),
    );
    await expect(
      createReviewResponse(TARGET_ID, { reviewId: REVIEW_ID_1, responseText: "Valid response" }),
    ).rejects.toMatchObject({ code: expectedCode, status });
  });

  test("rejects invalid inputs locally without issuing a request", async () => {
    await expect(
      createReviewResponse(TARGET_ID, { reviewId: REVIEW_ID_1, responseText: "\u200B\u2060" }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: null });
    await expect(
      updateReviewResponse(TARGET_ID, RESPONSE_ID_1, {
        responseText: "ok",
        status: "draft",
      } as never),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(deleteReviewResponse(TARGET_ID, "not-a-uuid")).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("does not expose malformed error bodies or oversized success bodies", async () => {
    fetchMock.mockResolvedValueOnce(new Response("private stack trace", { status: 500 }));
    await expect(
      createReviewResponse(TARGET_ID, { reviewId: REVIEW_ID_1, responseText: "Valid" }),
    ).rejects.toMatchObject({
      code: "UNEXPECTED_ERROR",
      message: "ReviewLens returned an unexpected response. Please try again.",
    });

    fetchMock.mockResolvedValueOnce(
      new Response("x", { headers: { "content-length": String(2_097_153) } }),
    );
    await expect(loadReviewResponses(TARGET_ID)).rejects.toMatchObject({
      code: "UNEXPECTED_ERROR",
    });
  });

  test("validates the complete error envelope without exposing its diagnostics", async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json(
        {
          success: false,
          error: {
            code: "INVALID_RESPONSE",
            message: "private diagnostic",
            fieldErrors: { responseText: "private field diagnostic" },
          },
        },
        { status: 400 },
      ),
    );
    await expect(
      createReviewResponse(TARGET_ID, { reviewId: REVIEW_ID_1, responseText: "Valid" }),
    ).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      message: "Check the response details and try again.",
    });

    const malformed = [
      { success: false, error: { code: "INVALID_RESPONSE" } },
      { success: false, error: { code: "INVALID_RESPONSE", message: 123 } },
      {
        success: false,
        error: { code: "INVALID_RESPONSE", message: "x", fieldErrors: ["invalid"] },
      },
      {
        success: false,
        error: { code: "INVALID_RESPONSE", message: "x", fieldErrors: { responseText: 1 } },
      },
      { success: false, error: { code: "INVALID_RESPONSE", message: "x", extra: true } },
      { success: false, error: { code: "INVALID_RESPONSE", message: "x" }, extra: true },
    ];
    for (const payload of malformed) {
      fetchMock.mockResolvedValueOnce(Response.json(payload, { status: 400 }));
      await expect(
        createReviewResponse(TARGET_ID, { reviewId: REVIEW_ID_1, responseText: "Valid" }),
      ).rejects.toMatchObject({ code: "UNEXPECTED_ERROR" });
    }
  });

  test("requires each operation's exact success status and draft create state", async () => {
    fetchMock.mockResolvedValueOnce(listPage([], null, TARGET_ID));
    await expect(loadReviewResponses(TARGET_ID)).resolves.toEqual([]);

    fetchMock.mockResolvedValueOnce(
      Response.json(
        { success: true, data: { targetId: TARGET_ID, responses: [], nextCursor: null } },
        { status: 201 },
      ),
    );
    await expect(loadReviewResponses(TARGET_ID)).rejects.toMatchObject({
      code: "UNEXPECTED_ERROR",
    });

    fetchMock.mockResolvedValueOnce(mutation(row(), 200));
    await expect(
      createReviewResponse(TARGET_ID, { reviewId: REVIEW_ID_1, responseText: "Valid" }),
    ).rejects.toMatchObject({ code: "UNEXPECTED_ERROR" });

    fetchMock.mockResolvedValueOnce(mutation(row({ status: "ready_to_post" }), 201));
    await expect(
      createReviewResponse(TARGET_ID, { reviewId: REVIEW_ID_1, responseText: "Valid" }),
    ).rejects.toMatchObject({ code: "UNEXPECTED_ERROR" });

    fetchMock.mockResolvedValueOnce(mutation(row(), 201));
    await expect(
      updateReviewResponse(TARGET_ID, RESPONSE_ID_1, { responseText: "Valid" }),
    ).rejects.toMatchObject({ code: "UNEXPECTED_ERROR" });

    fetchMock.mockResolvedValueOnce(
      Response.json(
        { success: true, data: { targetId: TARGET_ID, responseId: RESPONSE_ID_1 } },
        { status: 201 },
      ),
    );
    await expect(deleteReviewResponse(TARGET_ID, RESPONSE_ID_1)).rejects.toMatchObject({
      code: "UNEXPECTED_ERROR",
    });
  });
});
