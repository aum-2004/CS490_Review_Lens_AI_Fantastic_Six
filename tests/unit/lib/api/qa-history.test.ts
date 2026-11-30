import { loadQaHistory } from "@/lib/api/qa-history";

const mockFetch = jest.fn();
const originalFetch = global.fetch;
const exchange = {
  id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1",
  question: "Bakery bread?",
  answer: "Not enough evidence.",
  outcome: "insufficient_evidence",
  citedReviewIds: [],
  createdAt: "2026-11-28T10:00:00.000Z",
};
beforeEach(() => {
  global.fetch = mockFetch;
  mockFetch.mockReset();
});
afterAll(() => {
  global.fetch = originalFetch;
});
function respond(data: unknown, status = 200) {
  mockFetch.mockResolvedValue({ ok: status === 200, status, json: async () => data });
}
const payload = (exchanges: unknown = [exchange], targetId = "target-a") => ({
  success: true,
  data: { targetId, exchanges },
});

it("loads only the requested target without caching and preserves server order", async () => {
  const second = {
    ...exchange,
    id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2",
    question: "Bakery queue?",
  };
  respond(payload([exchange, second]));
  const signal = new AbortController().signal;
  await expect(loadQaHistory("target-a", signal)).resolves.toEqual([exchange, second]);
  expect(mockFetch).toHaveBeenCalledWith("/api/analysis-targets/target-a/questions", {
    credentials: "same-origin",
    cache: "no-store",
    signal,
  });
});

it.each([
  payload([], "target-b"),
  payload([{ ...exchange, outcome: "unknown" }]),
  payload([{ ...exchange, citedReviewIds: ["foreign-id"] }]),
  payload([{ ...exchange, createdAt: "invalid" }]),
  payload([exchange, exchange]),
  payload(Array.from({ length: 201 }, () => exchange)),
  { success: false },
])("rejects invalid or cross-analysis envelopes", async (body) => {
  respond(body);
  await expect(loadQaHistory("target-a", new AbortController().signal)).rejects.toThrow(
    "We couldn't load the Q&A history. Please try again.",
  );
});

it.each([403, 404, 500, 503])("hides diagnostics for status %s", async (status) => {
  respond({ error: { message: "PRIVATE_DATABASE_DETAILS" } }, status);
  await expect(loadQaHistory("target-a", new AbortController().signal)).rejects.toThrow(
    "We couldn't load the Q&A history. Please try again.",
  );
});

it("reports expired authentication", async () => {
  respond({}, 401);
  await expect(loadQaHistory("target-a", new AbortController().signal)).rejects.toMatchObject({
    code: "AUTHENTICATION_REQUIRED",
  });
});

it("handles unreadable JSON and network failures safely", async () => {
  mockFetch.mockRejectedValue(new Error("PRIVATE_NETWORK_DETAIL"));
  await expect(loadQaHistory("target-a", new AbortController().signal)).rejects.toThrow(
    "Please try again.",
  );
  mockFetch.mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => {
      throw new Error("PRIVATE_BODY");
    },
  });
  await expect(loadQaHistory("target-a", new AbortController().signal)).rejects.toThrow(
    "Please try again.",
  );
});
