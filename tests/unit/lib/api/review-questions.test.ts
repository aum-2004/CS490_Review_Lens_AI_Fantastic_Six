import { askReviewQuestion } from "@/lib/api/review-questions";

const mockFetch = jest.fn();
const originalFetch = global.fetch;
beforeEach(() => {
  global.fetch = mockFetch;
  mockFetch.mockReset();
});
afterAll(() => {
  global.fetch = originalFetch;
});
const data = {
  targetId: "target-a",
  outcome: "answered",
  answer: "Customers praise the service.",
  citedReviewIds: ["a1a1a1a1-0000-4000-8000-000000000001"],
};
const signal = () => new AbortController().signal;
function respond(status: number, payload: unknown) {
  mockFetch.mockResolvedValue({
    status,
    ok: status >= 200 && status < 300,
    json: async () => payload,
  });
}

it("posts only the question to the selected target without caching", async () => {
  respond(200, { success: true, data });
  const abortSignal = signal();
  await expect(
    askReviewQuestion("target-a", "What do customers like?", abortSignal),
  ).resolves.toEqual(data);
  expect(mockFetch).toHaveBeenCalledWith("/api/analysis-targets/target-a/questions", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question: "What do customers like?" }),
    signal: abortSignal,
  });
});

it.each([
  [401, "AUTHENTICATION_REQUIRED"],
  [403, "UNAVAILABLE"],
  [404, "UNAVAILABLE"],
  [429, "FAILED"],
  [500, "FAILED"],
  [503, "FAILED"],
])("safely handles status %s", async (status, code) => {
  respond(status, { error: "private diagnostic" });
  await expect(askReviewQuestion("target-a", "Question", signal())).rejects.toMatchObject({ code });
});

it.each([
  null,
  {},
  { success: false, data },
  { success: true, data: { ...data, targetId: "previous-target" } },
  { success: true, data: { ...data, outcome: "unknown" } },
  { success: true, data: { ...data, answer: " " } },
  { success: true, data: { ...data, answer: 42 } },
])("rejects malformed or wrong-target responses (%#. case)", async (payload) => {
  respond(200, payload);
  await expect(askReviewQuestion("target-a", "Question", signal())).rejects.toThrow(
    "unexpected response",
  );
});

it("handles unreadable response bodies", async () => {
  mockFetch.mockResolvedValue({
    status: 200,
    ok: true,
    json: async () => {
      throw new Error("secret");
    },
  });
  await expect(askReviewQuestion("target-a", "Question", signal())).rejects.toThrow(
    "unexpected response",
  );
});

it("handles network failures without leaking diagnostics", async () => {
  mockFetch.mockRejectedValue(new Error("secret"));
  await expect(askReviewQuestion("target-a", "Question", signal())).rejects.toThrow(
    "Check your connection",
  );
});

it("gives an actionable timeout message", async () => {
  const controller = new AbortController();
  controller.abort();
  mockFetch.mockRejectedValue(new Error("secret"));
  await expect(askReviewQuestion("target-a", "Question", controller.signal)).rejects.toThrow(
    "took too long",
  );
});

it.each(["insufficient_evidence", "out_of_scope"])("accepts the %s outcome", async (outcome) => {
  respond(200, { success: true, data: { ...data, outcome, citedReviewIds: [] } });
  await expect(askReviewQuestion("target-a", "Question", signal())).resolves.toMatchObject({
    outcome,
  });
});

it.each([
  ["NO_REVIEW_DATA", "Complete ingestion first"],
  ["REVIEW_CONTEXT_TOO_LARGE", "remain saved and available for browsing and export"],
  ["REVIEW_CONTEXT_UNAVAILABLE", "couldn't load the saved reviews"],
  ["REQUEST_TOO_LARGE", "Try a shorter question"],
  ["QA_REQUEST_TOO_LARGE", "Try a shorter question"],
  ["QA_DISABLED", "temporarily unavailable"],
  ["QA_DAILY_LIMIT", "limit of 30 questions in 24 hours"],
  ["QA_QUOTA_UNAVAILABLE", "Question limits are temporarily unavailable"],
  ["MODEL_TIMEOUT", "took too long"],
  ["MODEL_RATE_LIMITED", "Too many questions"],
])("translates %s to actionable local copy", async (code, message) => {
  respond(422, { error: { code, message: "PRIVATE_DIAGNOSTIC" } });
  await expect(askReviewQuestion("target-a", "Question", signal())).rejects.toThrow(message);
});

it("ignores unrecognized error codes and arbitrary server copy", async () => {
  respond(503, { error: { code: "constructor", message: "PRIVATE_DIAGNOSTIC" } });
  await expect(askReviewQuestion("target-a", "Question", signal())).rejects.toThrow(
    "Please try again later",
  );
});

it("preserves recognized server field errors for inline display", async () => {
  const message = "Questions can be up to 2,000 characters.";
  respond(400, { error: { code: "INVALID_QUESTION", fieldErrors: { question: message } } });
  await expect(askReviewQuestion("target-a", "Question", signal())).rejects.toMatchObject({
    fieldErrors: { question: message },
  });
});

it("rejects arbitrary field error text from the server", async () => {
  respond(400, {
    error: { code: "INVALID_QUESTION", fieldErrors: { question: "PRIVATE_DATABASE_DIAGNOSTIC" } },
  });
  await expect(askReviewQuestion("target-a", "Question", signal())).rejects.toMatchObject({
    fieldErrors: undefined,
  });
});

describe("S3-006 history status", () => {
  it("preserves the saved exchange identity for history deduplication", async () => {
    const id = "e0000000-0000-4000-8000-000000000001";
    respond(200, { success: true, data: { ...data, history: { saved: true, id } } });
    await expect(askReviewQuestion("target-a", "Question", signal())).resolves.toEqual({
      ...data,
      historyId: id,
    });
  });

  it("reports an answer the server could not save to history", async () => {
    respond(200, {
      success: true,
      data: { ...data, history: { saved: false, reason: "QA_HISTORY_UNAVAILABLE" } },
    });
    await expect(askReviewQuestion("target-a", "Question", signal())).resolves.toEqual({
      ...data,
      historySaved: false,
    });
  });

  it("reports a full history separately", async () => {
    respond(200, {
      success: true,
      data: { ...data, history: { saved: false, reason: "QA_HISTORY_FULL" } },
    });
    await expect(askReviewQuestion("target-a", "Question", signal())).resolves.toEqual({
      ...data,
      historySaved: false,
      historyFull: true,
    });
  });

  it.each([
    { saved: true, id: "e0000000-0000-4000-8000-000000000001", createdAt: "2026-11-26T00:00Z" },
    undefined,
    null,
    "not saved",
  ])("does not flag a saved or unspecified history (%p)", async (history) => {
    respond(200, { success: true, data: { ...data, history } });
    const result = await askReviewQuestion("target-a", "Question", signal());
    expect(result).not.toHaveProperty("historySaved");
    expect(result).not.toHaveProperty("history");
  });
});
