import { ClearQaHistoryError, clearQaHistory } from "@/lib/api/clear-qa-history";

const TARGET = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const fetchMock = jest.fn();

function respond(status: number, body: unknown) {
  fetchMock.mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock;
});

it("sends a same-origin DELETE for the analysis and returns how many exchanges were removed", async () => {
  respond(200, { success: true, data: { targetId: TARGET, cleared: true, removed: 3 } });
  const signal = new AbortController().signal;

  await expect(clearQaHistory(TARGET, signal)).resolves.toBe(3);
  expect(fetchMock).toHaveBeenCalledWith(`/api/analysis-targets/${TARGET}/questions`, {
    method: "DELETE",
    credentials: "same-origin",
    cache: "no-store",
    signal,
  });
});

it.each([
  [401, {}, "AUTHENTICATION_REQUIRED"],
  [404, { success: false }, "TARGET_NOT_FOUND"],
  [403, { success: false }, "FAILED"],
  [500, { success: false, error: { message: "database detail" } }, "FAILED"],
  [200, { success: true, data: { targetId: "another", cleared: true, removed: 1 } }, "FAILED"],
  [200, { success: true, data: { targetId: TARGET, cleared: true, removed: -1 } }, "FAILED"],
  [200, { success: true, data: { targetId: TARGET, removed: 1 } }, "FAILED"],
  [200, null, "FAILED"],
])("maps status %i to %s without exposing server details", async (status, body, code) => {
  respond(status, body);
  const error = await clearQaHistory(TARGET, new AbortController().signal).catch(
    (cause: unknown) => cause,
  );
  expect(error).toBeInstanceOf(ClearQaHistoryError);
  expect(error).toMatchObject({ code });
  expect((error as Error).message).not.toContain("database detail");
});

it("fails safely on a network error or an unreadable body", async () => {
  fetchMock.mockRejectedValueOnce(new TypeError("network"));
  await expect(clearQaHistory(TARGET, new AbortController().signal)).rejects.toMatchObject({
    code: "FAILED",
  });
  fetchMock.mockResolvedValueOnce({
    ok: true,
    status: 200,
    json: async () => {
      throw new SyntaxError("bad json");
    },
  });
  await expect(clearQaHistory(TARGET, new AbortController().signal)).rejects.toMatchObject({
    code: "FAILED",
  });
});

it("lets an abort propagate as is", async () => {
  const controller = new AbortController();
  const abort = new DOMException("aborted", "AbortError");
  fetchMock.mockImplementation(async () => {
    controller.abort();
    throw abort;
  });
  await expect(clearQaHistory(TARGET, controller.signal)).rejects.toBe(abort);
});
